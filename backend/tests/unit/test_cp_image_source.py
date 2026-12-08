"""Analyse from the capture gallery (default) or from the published virtual tours."""
from __future__ import annotations

import pytest
from mongomock_motor import AsyncMongoMockClient

from app.core.exceptions import BadRequestException
from app.services import construction_progress_analyze_job_service as floor_job_mod
from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService
from app.services.construction_progress_service import ConstructionProgressService
from tests.unit.test_cp_project_analysis import ORG, REQUESTER, _world


@pytest.fixture
def db():
    return AsyncMongoMockClient()["cp_source_test"]


def _tour(tid, floor_plan, tower, label, captures, status="published"):
    return {
        "_id": tid, "orgId": ORG, "status": status, "floorPlanId": floor_plan, "towerId": tower, "floorLabel": label,
        "steps": [{"pinId": f"pin-{c}", "captureId": c, "sequenceNumber": i + 1} for i, c in enumerate(captures)],
    }


@pytest.mark.asyncio
async def test_tour_capture_ids_are_only_the_published_tours_stops(db):
    await _world(db)
    await db["tours"].insert_many([
        _tour("t1", "", "tA", "Floor 1", ["cap-f1", "other"]),
        _tour("t2", "", "tA", "Floor 1", ["draft-only"], status="draft"),
        _tour("t3", "", "tB", "Floor 1", ["cap-f4"]),  # another tower, same label
    ])
    ids = await ConstructionProgressService(db).tour_capture_ids(ORG, "f1")
    assert ids == {"cap-f1", "other"}


@pytest.mark.asyncio
async def test_a_floor_plan_match_also_finds_the_tour(db):
    await _world(db)
    await db["floor_plans"].insert_one({"_id": "fp1", "orgId": ORG, "floorId": "f2"})
    await db["tours"].insert_one(_tour("t1", "fp1", "", "", ["cap-f2"]))
    assert await ConstructionProgressService(db).tour_capture_ids(ORG, "f2") == {"cap-f2"}


@pytest.mark.asyncio
async def test_a_floor_without_a_published_tour_has_no_tour_images(db):
    await _world(db)
    assert await ConstructionProgressService(db).tour_capture_ids(ORG, "f1") == set()


@pytest.mark.asyncio
async def test_a_tower_run_from_tours_covers_only_floors_that_have_a_tour(db, monkeypatch):
    await _world(db)
    await db["tours"].insert_one(_tour("t1", "", "tA", "Floor 1", ["cap-f1"]))  # f1 only; f2 has photos but no tour
    seen: list[tuple[str, str]] = []

    async def analyze_floor(self, org_id, floor_id, as_of=None, analyzed_by=None, source="captures"):
        seen.append((floor_id, source))
        return {"snapshotId": f"snap-{floor_id}", "projectName": "P", "floorName": floor_id, "overallProgressPct": 1.0}

    monkeypatch.setattr(floor_job_mod.ConstructionProgressService, "analyze_floor", analyze_floor)
    jobs = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(jobs, "_dispatch", lambda job_id: None)

    job = await jobs.start(org_id=ORG, project_id="p1", analyzed_by=REQUESTER, tower_id="tA", source="tours")
    assert job["source"] == "tours" and job["floorsQueued"] == 1
    await jobs.run_job(job["jobId"])
    assert seen == [("f1", "tours")]


@pytest.mark.asyncio
async def test_no_choice_means_the_capture_gallery(db, monkeypatch):
    await _world(db)
    seen: list[tuple[str, str]] = []

    async def analyze_floor(self, org_id, floor_id, as_of=None, analyzed_by=None, source="captures"):
        seen.append((floor_id, source))
        return {"snapshotId": "s", "projectName": "P", "floorName": floor_id, "overallProgressPct": 1.0}

    monkeypatch.setattr(floor_job_mod.ConstructionProgressService, "analyze_floor", analyze_floor)
    jobs = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(jobs, "_dispatch", lambda job_id: None)
    job = await jobs.start(org_id=ORG, project_id="p1", analyzed_by=REQUESTER, tower_id="tA")
    assert job["source"] == "captures" and job["floorsQueued"] == 2
    await jobs.run_job(job["jobId"])
    assert [s for _, s in seen] == ["captures", "captures"]


@pytest.mark.asyncio
async def test_a_tower_with_no_tours_is_refused_for_the_tour_choice(db, monkeypatch):
    await _world(db)
    jobs = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(jobs, "_dispatch", lambda job_id: None)
    with pytest.raises(BadRequestException):
        await jobs.start(org_id=ORG, project_id="p1", analyzed_by=REQUESTER, tower_id="tA", source="tours")


@pytest.mark.asyncio
async def test_a_tour_photo_whose_pin_link_was_lost_is_still_analysed(db):
    """Every photo published in the tour counts, even when the pin no longer lists it or the gallery files it under another floor."""
    await _world(db)
    await db["capture_pins"].update_one({"_id": "pin-f1"}, {"$set": {"captureIds": [], "roomId": "f1-room"}})
    await db["captures"].update_one({"_id": "cap-f1"}, {"$set": {"roomId": "f1-room", "processedPanoramaUrl": "/media/a.jpg"}})
    await db["captures"].insert_one({"_id": "cap-other", "orgId": ORG, "roomId": "f2-room", "processedPanoramaUrl": "/media/z.jpg"})
    await db["tours"].insert_one({
        "_id": "t1", "orgId": ORG, "status": "published", "towerId": "tA", "floorLabel": "Floor 1",
        "steps": [
            {"pinId": "pin-f1", "captureId": "cap-f1", "panoramaUrl": "/media/a.jpg"},
            {"pinId": "pin-f1", "captureId": "cap-other", "panoramaUrl": "/media/z.jpg"},   # stored under another floor
        ],
    })
    svc = ConstructionProgressService(db)
    refs = await svc._get_capture_refs(ORG, "f1", "", source="tours")
    assert sorted(r.capture_id for r in refs) == ["cap-f1", "cap-other"]
    # a stop whose capture record is gone is still analysed from the tour's own image
    await db["tours"].update_one({"_id": "t1"}, {"$push": {"steps": {"pinId": "pin-f1", "captureId": "cap-gone", "panoramaUrl": "/media/g.jpg"}}})
    refs = await svc._get_capture_refs(ORG, "f1", "", source="tours")
    assert sorted(r.capture_id for r in refs) == ["cap-f1", "cap-gone", "cap-other"]
    # the capture gallery choice is unchanged: it follows the pin's own list (now empty) plus the room's photos
    gallery = await svc._get_capture_refs(ORG, "f1", "", source="captures")
    assert "cap-other" not in [r.capture_id for r in gallery]


@pytest.mark.asyncio
async def test_only_the_ticked_floors_are_analysed(db, monkeypatch):
    await _world(db)
    seen: list[str] = []

    async def analyze_floor(self, org_id, floor_id, as_of=None, analyzed_by=None, source="captures"):
        seen.append(floor_id)
        return {"snapshotId": "s", "projectName": "P", "floorName": floor_id, "overallProgressPct": 1.0}

    monkeypatch.setattr(floor_job_mod.ConstructionProgressService, "analyze_floor", analyze_floor)
    jobs = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(jobs, "_dispatch", lambda job_id: None)
    job = await jobs.start(org_id=ORG, project_id="p1", analyzed_by=REQUESTER, floor_ids=["f2", "f4"])
    assert job["floorsQueued"] == 2
    await jobs.run_job(job["jobId"])
    assert sorted(seen) == ["f2", "f4"]


@pytest.mark.asyncio
async def test_a_floor_of_another_project_cannot_be_ticked(db, monkeypatch):
    await _world(db)
    jobs = ConstructionProgressProjectJobService(db)
    monkeypatch.setattr(jobs, "_dispatch", lambda job_id: None)
    with pytest.raises(BadRequestException):
        await jobs.start(org_id=ORG, project_id="p1", analyzed_by=REQUESTER, floor_ids=["f1", "fx"])
