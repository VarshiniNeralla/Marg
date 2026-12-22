"""Stopping a running analysis: the run really stops, finished floors keep their results, nothing is notified."""
from __future__ import annotations

import asyncio

import pytest
from bson import ObjectId
from mongomock_motor import AsyncMongoMockClient

from app.core.exceptions import AppException
from app.services import construction_progress_analyze_job_service as floor_job_mod
from app.services.construction_progress_analyze_job_service import (
    STOPPED_BY_USER,
    ConstructionProgressAnalyzeJobService,
)
from app.services.construction_progress_project_job_service import (
    COLLECTION_PROJECT_JOBS,
    STATE_CANCELLED,
    ConstructionProgressProjectJobService,
)

ORG = str(ObjectId())
USER = "user-1"


@pytest.fixture
def db():
    return AsyncMongoMockClient()["cp_stop_test"]


async def _world(db):
    await db["projects"].insert_one({"_id": "p1", "orgId": ORG, "name": "Project One"})
    await db["towers"].insert_one({"_id": "tA", "orgId": ORG, "projectId": "p1", "name": "Tower A"})
    await db["floors"].insert_many([
        {"_id": f, "orgId": ORG, "towerId": "tA", "label": f"Floor {i}", "number": i}
        for i, f in enumerate(("f1", "f2", "f3"), start=1)
    ])
    for f in ("f1", "f2", "f3"):
        await db["captures"].insert_one({"_id": f"cap-{f}", "orgId": ORG})
        await db["capture_pins"].insert_one({"_id": f"pin-{f}", "orgId": ORG, "floorId": f, "captureIds": [f"cap-{f}"]})


class _Slow:
    """analyze_floor stand-in: f1 finishes at once, every other floor hangs until cancelled."""

    def __init__(self, monkeypatch, hang_on=("f2",)):
        self.started: list[str] = []
        self.finished: list[str] = []
        self.cancelled: list[str] = []
        self.hang_on = set(hang_on)
        outer = self

        async def analyze_floor(self, org_id, floor_id, as_of=None, analyzed_by=None, source="captures"):
            outer.started.append(floor_id)
            try:
                if floor_id in outer.hang_on:
                    await asyncio.Event().wait()
            except asyncio.CancelledError:
                outer.cancelled.append(floor_id)
                raise
            outer.finished.append(floor_id)
            return {"snapshotId": f"snap-{floor_id}", "projectName": "P", "floorName": floor_id, "overallProgressPct": 5.0}

        monkeypatch.setattr(floor_job_mod.ConstructionProgressService, "analyze_floor", analyze_floor)


async def _until(predicate, timeout=5.0):
    end = asyncio.get_event_loop().time() + timeout
    while not predicate():
        assert asyncio.get_event_loop().time() < end, "timed out waiting"
        await asyncio.sleep(0.01)


@pytest.mark.asyncio
async def test_stop_cancels_the_floor_in_progress_and_skips_the_rest(db, monkeypatch):
    await _world(db)
    slow = _Slow(monkeypatch)
    svc = ConstructionProgressProjectJobService(db)
    job = await svc.start(org_id=ORG, project_id="p1", analyzed_by=USER)  # dispatches for real
    await _until(lambda: "f2" in slow.started)

    stopped = await svc.cancel(org_id=ORG, project_id="p1", cancelled_by=USER)

    assert stopped["state"] == STATE_CANCELLED
    assert slow.cancelled == ["f2"]                 # the AI work for the floor in progress was cancelled
    assert slow.started == ["f1", "f2"]             # f3 never began
    doc = await db[COLLECTION_PROJECT_JOBS].find_one({"_id": job["jobId"]})
    assert doc["state"] == STATE_CANCELLED and doc["floorsDone"] == 1 and doc["current"] is None
    assert doc["finishedAt"] is not None and doc["cancelledBy"] == USER
    # f1 finished before the stop, so its floor job stays completed; f2's job is closed as a user stop.
    floor_jobs = {j["floorId"]: j async for j in db["construction_progress_analyze_jobs"].find({})}
    assert floor_jobs["f1"]["status"] == "completed"
    assert floor_jobs["f2"]["status"] == "failed" and floor_jobs["f2"]["error"] == STOPPED_BY_USER
    assert "f3" not in floor_jobs
    # Nobody is told "analysis ready" or "failed" for a run they stopped themselves.
    assert await db["notifications"].count_documents({}) == 0
    # It leaves the background list, and a new run may start straight away.
    assert await svc.list_background_jobs(org_id=ORG) == []
    slow.hang_on.clear()
    again = await svc.start(org_id=ORG, project_id="p1", analyzed_by=USER)
    await _until(lambda: svc._job_tasks.get(again["jobId"]) is None)
    done = await db[COLLECTION_PROJECT_JOBS].find_one({"_id": again["jobId"]})
    assert done["state"] == "completed"


@pytest.mark.asyncio
async def test_stop_with_nothing_running_is_a_409(db):
    await _world(db)
    with pytest.raises(AppException) as err:
        await ConstructionProgressProjectJobService(db).cancel(org_id=ORG, project_id="p1", cancelled_by=USER)
    assert err.value.status_code == 409 and err.value.error_code == "NO_ANALYSIS_RUNNING"


@pytest.mark.asyncio
async def test_a_stop_requested_before_a_floor_begins_is_honoured_without_a_local_task(db, monkeypatch):
    """Another process (or a restart) owns the task: the flag alone must stop the loop at the next floor."""
    await _world(db)
    slow = _Slow(monkeypatch, hang_on=())
    svc = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(svc, "_dispatch", lambda job_id: None)
    job = await svc.start(org_id=ORG, project_id="p1", analyzed_by=USER)
    await db[COLLECTION_PROJECT_JOBS].update_one({"_id": job["jobId"]}, {"$set": {"cancelRequested": True}})

    await svc.run_job(job["jobId"])

    doc = await db[COLLECTION_PROJECT_JOBS].find_one({"_id": job["jobId"]})
    assert doc["state"] == STATE_CANCELLED
    assert slow.started == [] and await db["notifications"].count_documents({}) == 0


@pytest.mark.asyncio
async def test_stopping_a_queued_run_marks_it_cancelled(db, monkeypatch):
    await _world(db)
    svc = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(svc, "_dispatch", lambda job_id: None)
    job = await svc.start(org_id=ORG, project_id="p1", analyzed_by=USER)
    out = await svc.cancel(org_id=ORG, project_id="p1", cancelled_by=USER, job_id=job["jobId"])
    assert out["state"] == STATE_CANCELLED
    # Running it afterwards is a no-op: it was already closed.
    slow = _Slow(monkeypatch, hang_on=())
    await svc.run_job(job["jobId"])
    assert slow.started == []


@pytest.mark.asyncio
async def test_stop_a_floor_analysis(db, monkeypatch):
    await _world(db)
    slow = _Slow(monkeypatch, hang_on=("f1",))
    svc = ConstructionProgressAnalyzeJobService(db)
    job = await svc.start_analyze(org_id=ORG, floor_id="f1", analyzed_by=USER, background=True)
    await _until(lambda: "f1" in slow.started)
    assert [j["jobId"] for j in await svc.list_background_jobs(org_id=ORG)] == [job["jobId"]]

    out = await svc.cancel_job(org_id=ORG, floor_id="f1", job_id=job["jobId"])

    assert out["status"] == "failed" and out["error"] == STOPPED_BY_USER
    assert slow.cancelled == ["f1"]
    assert await svc.list_background_jobs(org_id=ORG) == []
    assert await svc.cancel_job(org_id=ORG, floor_id="f1", job_id=job["jobId"]) is None  # already stopped
    assert await svc.cancel_job(org_id=ORG, floor_id="f2", job_id=job["jobId"]) is None  # wrong floor
    assert await db["notifications"].count_documents({}) == 0
