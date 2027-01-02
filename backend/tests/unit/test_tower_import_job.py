"""Copying a tower in the background: nothing lost, nothing doubled, whatever interrupts it."""
from __future__ import annotations

import asyncio
from datetime import timedelta
from types import SimpleNamespace

import pytest
import pytest_asyncio
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ValidationException
from app.services import tower_import_service as tis

ORG = "o1"
UID = "6a3a28dd0915399ba5cb6923"
CTX = SimpleNamespace(org_id=ORG, user_id=UID, role="admin", email="a@b.c")
FLOORS, POINTS = 6, 7


async def _seed(d, tower, *, plans=True, points=POINTS):
    await d["towers"].insert_one({"_id": tower, "id": tower, "orgId": ORG, "projectId": "p", "name": tower.upper(), "floors": FLOORS})
    for n in range(FLOORS):
        f, fp = f"{tower}-f{n}", f"{tower}-fp{n}"
        await d["floors"].insert_one({"_id": f, "id": f, "orgId": ORG, "projectId": "p", "towerId": tower, "number": n, "label": f"Floor {n}"})
        if not plans:
            continue
        await d["floor_plans"].insert_one({
            "_id": fp, "id": fp, "orgId": ORG, "projectId": "p", "towerId": tower, "floorId": f, "floorLabel": f"Floor {n}",
            "fileUrl": f"/media/{n}.png", "public_id": f"plan{n}", "pageCount": 1})
        for k in range(points):
            await d["capture_pins"].insert_one({
                "_id": f"{fp}-{k}", "id": f"{fp}-{k}", "orgId": ORG, "projectId": "p", "floorPlanId": fp, "floorId": f, "towerId": tower,
                "roomId": f"r-{fp}-{k}", "sequenceNumber": k + 1, "x": 1.5 * k, "y": 2.25 * n, "flatName": f"Flat {k}", "roomName": "Kitchen",
                "label": f"L{k}", "captureIds": [f"photo-{k}"]})


@pytest_asyncio.fixture
async def db(monkeypatch):
    monkeypatch.setattr(tis, "RETRY_DELAYS", (0, 0))
    tis._tasks.clear()
    d = AsyncMongoMockClient()["tower_job"]
    await d["projects"].insert_one({"_id": "p", "id": "p", "orgId": ORG, "floors": 12})
    await _seed(d, "src")
    await _seed(d, "dst", plans=False)
    return d


async def _all(db, coll, **where):
    return await db[coll].find(where).sort("_id", 1).to_list(None)


async def _start(db, source="src", target="dst"):
    res = await wf.start_tower_import({"sourceTowerId": source, "targetTowerId": target}, CTX, db)
    return res["data"]


async def _drain():
    while tis._tasks:
        await asyncio.gather(*list(tis._tasks.values()), return_exceptions=True)
        await asyncio.sleep(0)


async def _jobs(db):
    return (await wf.list_tower_imports(CTX, db))["data"]


async def assert_exact_copy(db, points=POINTS):
    """Every floor of dst holds exactly the points of the same floor of src: same place, names and order."""
    def shape(p):
        return (p["sequenceNumber"], p["x"], p["y"], p["flatName"], p["roomName"], p["label"])
    for n in range(FLOORS):
        plans = await _all(db, "floor_plans", floorId=f"dst-f{n}")
        assert len(plans) == 1 and "importState" not in plans[0], n
        plan = plans[0]
        assert (plan["fileUrl"], plan["public_id"], plan["towerId"], plan["floorLabel"]) == (f"/media/{n}.png", f"plan{n}", "dst", f"Floor {n}")
        assert plan["pinLayoutStatus"] == ("ready" if points else "draft")
        assert (await db["floors"].find_one({"_id": f"dst-f{n}"}))["floorPlanId"] == plan["id"]
        src = sorted(shape(p) for p in await _all(db, "capture_pins", floorPlanId=f"src-fp{n}"))
        got = await _all(db, "capture_pins", floorId=f"dst-f{n}")
        assert sorted(shape(p) for p in got) == src and len(got) == points
        for p in got:
            assert p["floorPlanId"] == plan["id"] and p["captureIds"] == [] and p["towerId"] == "dst" and p["projectId"] == "p"
            room = await db["rooms"].find_one({"_id": p["roomId"]})
            assert room["name"] == p["roomName"] and room["floorId"] == p["floorId"]
        assert len({p["roomId"] for p in got}) == points
    assert await db["rooms"].count_documents({"towerId": "dst"}) == FLOORS * points


async def _snapshot(db):
    return [await _all(db, c, towerId="src") for c in ("floors", "floor_plans", "capture_pins")]


@pytest.mark.asyncio
async def test_copies_everything_reports_real_progress_and_leaves_the_source_alone(db):
    before = await _snapshot(db)
    started = await _start(db)
    assert (started["state"], started["floorsTotal"], started["floorsDone"]) == ("queued", FLOORS, 0)
    await _drain()
    await assert_exact_copy(db)
    assert await _snapshot(db) == before
    job, = await _jobs(db)
    assert (job["state"], job["floorsDone"], job["floorsCopied"], job["pinsCopied"]) == ("completed", FLOORS, FLOORS, FLOORS * POINTS)
    assert job["skipped"] == job["failed"] == [] and job["pinsLeftOut"] == 0
    bell = await _all(db, "notifications")
    assert [(b["type"], b["userId"]) for b in bell] == [("tower_import_complete", UID)]
    assert f"{FLOORS * POINTS} points" in bell[0]["body"]
    # Running it again changes nothing at all.
    now = [await _all(db, c) for c in ("floor_plans", "capture_pins", "rooms")]
    await _start(db)
    await _drain()
    assert [await _all(db, c) for c in ("floor_plans", "capture_pins", "rooms")] == now


@pytest.mark.asyncio
@pytest.mark.parametrize("stop_at", range(1, 52))
async def test_a_restart_at_any_moment_loses_and_doubles_nothing(db, monkeypatch, stop_at):
    """Kill the server at the Nth write of the run, start it again, and compare the towers."""
    class Killed(BaseException):
        pass
    writes = {"n": 0}
    real = {}

    class Coll:
        def __init__(self, inner):
            self._i = inner

        def __getattr__(self, name):
            attr = getattr(self._i, name)
            if name not in ("insert_one", "update_one", "bulk_write", "delete_many"):
                return attr

            async def write(*a, **k):
                writes["n"] += 1
                if writes["n"] == stop_at:
                    if name == "bulk_write":  # the server dies with only part of the floor saved
                        await attr(a[0][:3], **k)
                    raise Killed()
                return await attr(*a, **k)
            return write

    class Dying:
        def __getitem__(self, name):
            return real.setdefault(name, Coll(db[name]))

    created = await _start(db)
    for t in list(tis._tasks.values()):
        t.cancel()
    await _drain()
    with pytest.raises(Killed):
        await tis.TowerImportService(Dying())._run(created["jobId"])
        raise Killed()  # fewer writes than stop_at: simply finished
    await tis.TowerImportService(db).recover_orphaned_jobs()
    await _drain()
    await assert_exact_copy(db)
    job, = await _jobs(db)
    assert (job["state"], job["floorsCopied"], job["pinsCopied"], job["skipped"]) == ("completed", FLOORS, FLOORS * POINTS, [])
    assert await db["notifications"].count_documents({}) == 1


@pytest.mark.asyncio
async def test_a_short_database_failure_is_retried(db, monkeypatch):
    real, calls = tis._write_points, {"n": 0}

    async def flaky(*a, **k):
        calls["n"] += 1
        if calls["n"] in (2, 5):
            raise ConnectionError("gone")
        return await real(*a, **k)
    monkeypatch.setattr(tis, "_write_points", flaky)
    await _start(db)
    await _drain()
    await assert_exact_copy(db)


@pytest.mark.asyncio
async def test_a_floor_that_keeps_failing_is_reported_and_the_next_run_finishes_it(db, monkeypatch):
    real = tis._write_points

    async def broken(d, **k):
        if k["plan"]["floorId"] == "dst-f2":
            await real(d, **{**k, "source": k["source"][:3]})
            raise ConnectionError("gone")
        return await real(d, **k)
    monkeypatch.setattr(tis, "_write_points", broken)
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "partial" and [f["floor"] for f in job["failed"]] == ["Floor 2"] and job["floorsCopied"] == FLOORS - 1
    assert (await _all(db, "notifications"))[0]["type"] == "tower_import_failed"
    monkeypatch.setattr(tis, "_write_points", real)
    await _start(db)
    await _drain()
    await assert_exact_copy(db)


@pytest.mark.asyncio
async def test_points_that_did_not_arrive_are_never_reported_as_copied(db, monkeypatch):
    async def lossy(d, collection, org, ids):
        return len(ids) - 1
    monkeypatch.setattr(tis, "_count_ids", lossy)
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "failed" and job["floorsCopied"] == 0 and len(job["failed"]) == FLOORS


@pytest.mark.asyncio
async def test_floors_with_their_own_data_are_untouched(db):
    await db["floor_plans"].insert_one({"_id": "own", "id": "own", "orgId": ORG, "towerId": "dst", "floorId": "dst-f1", "fileUrl": "mine"})
    await db["capture_pins"].insert_one({"_id": "mine", "orgId": ORG, "floorId": "dst-f3", "floorPlanId": "x", "captureIds": ["c"]})
    before = [await db["floor_plans"].find_one({"_id": "own"}), await db["capture_pins"].find_one({"_id": "mine"})]
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert {(s["floor"], s["reason"]) for s in job["skipped"]} == {
        ("Floor 1", "already has a floor plan"), ("Floor 3", "already has capture points")}
    assert [await db["floor_plans"].find_one({"_id": "own"}), await db["capture_pins"].find_one({"_id": "mine"})] == before
    assert await db["capture_pins"].count_documents({"floorId": {"$in": ["dst-f1", "dst-f3"]}}) == 1


@pytest.mark.asyncio
async def test_more_than_500_points_and_unnamed_ones_are_accounted_for(db):
    await db["capture_pins"].insert_many([{
        "_id": f"big{i}", "orgId": ORG, "floorPlanId": "src-fp0", "floorId": "src-f0", "sequenceNumber": 100 + i,
        "x": i / 10, "y": 50, "flatName": "Flat 9", "roomName": f"R{i}"} for i in range(1200)])
    await db["capture_pins"].insert_one({"_id": "noname", "orgId": ORG, "floorPlanId": "src-fp0", "floorId": "src-f0", "sequenceNumber": 9999, "x": 1, "y": 1})
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert await db["capture_pins"].count_documents({"floorId": "dst-f0"}) == POINTS + 1200
    assert job["pinsLeftOut"] == 1


@pytest.mark.asyncio
async def test_double_click_runs_once_and_conflicting_work_waits(db, monkeypatch):
    real, gate = tis.copy_floor, asyncio.Event()

    async def held(*a, **k):
        await gate.wait()
        return await real(*a, **k)
    monkeypatch.setattr(tis, "copy_floor", held)
    await _seed(db, "third", plans=False)
    a, b = await asyncio.gather(_start(db), _start(db))
    assert a["jobId"] == b["jobId"] and await db[tis.COLLECTION].count_documents({}) == 1
    with pytest.raises(ValidationException):  # dst is not complete yet, so it cannot be a source
        await _start(db, "dst", "third")
    for tower in ("src", "dst"):
        with pytest.raises(ValidationException):
            await wf.remove_tower_floor_plans(tower, {"floorPlanIds": [f"{tower}-fp0"]}, CTX, db)
    with pytest.raises(ValidationException):
        await wf.import_tower_layout("dst", "src", CTX, db, None)
    await _start(db, "src", "third")  # two towers may be filled from one source at the same time
    gate.set()
    await _drain()
    await assert_exact_copy(db)
    assert await db["capture_pins"].count_documents({"towerId": "third"}) == FLOORS * POINTS


@pytest.mark.asyncio
async def test_old_and_new_way_at_the_same_moment_do_not_double_a_floor(db):
    src = await db["floors"].find_one({"_id": "src-f0"})
    args = dict(org_id=ORG, source_floor=src, target_tower_id="dst", project_id="p", created_by=UID, display_name="A")
    done = await asyncio.gather(*(tis.copy_floor(db, **args) for _ in range(4)))
    assert sorted(d["status"] for d in done) == ["copied", "skipped", "skipped", "skipped"]
    assert await db["capture_pins"].count_documents({"floorId": "dst-f0"}) == POINTS


@pytest.mark.asyncio
async def test_plan_deleted_during_the_copy_leaves_no_stray_points(db, monkeypatch):
    real = tis._count_ids

    async def delete_then_count(d, *a):
        await d["floor_plans"].delete_many({"floorId": "dst-f4"})
        return await real(d, *a)
    monkeypatch.setattr(tis, "_count_ids", delete_then_count)
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert [s["floor"] for s in job["skipped"]] == ["Floor 4"]
    assert await db["capture_pins"].count_documents({"floorId": "dst-f4"}) == 0
    assert await db["rooms"].count_documents({"floorId": "dst-f4"}) == 0


@pytest.mark.asyncio
async def test_deleting_the_target_tower_stops_the_copy(db):
    await _start(db)
    await db["towers"].delete_one({"_id": "dst"})
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "failed" and "was deleted" in job["error"]


@pytest.mark.asyncio
async def test_an_abandoned_job_is_picked_up_when_the_list_is_read(db):
    await _start(db)
    for t in list(tis._tasks.values()):
        t.cancel()
    await _drain()
    await _jobs(db)
    assert not tis._tasks  # fresh heartbeat: not abandoned
    await db[tis.COLLECTION].update_many({}, {"$set": {"heartbeatAt": tis._now() - timedelta(minutes=6)}})
    await _jobs(db)
    await _drain()
    await assert_exact_copy(db)


@pytest.mark.asyncio
async def test_a_manager_sees_only_their_projects(db, monkeypatch):
    await _start(db)
    await _drain()
    for ids, count in ((["other"], 0), (["p"], 1)):
        async def scope(*_a, _ids=ids):
            return _ids
        monkeypatch.setattr(wf, "_manager_project_ids", scope)
        assert len(await _jobs(db)) == count


@pytest.mark.asyncio
@pytest.mark.parametrize("damage", ["points", "plan"])
async def test_success_is_announced_only_if_every_copied_floor_is_still_complete(db, monkeypatch, damage):
    """Something taken away from a finished floor while later floors are copied must not end in "finished"."""
    real = tis.copy_floor

    async def then_damage(d, **k):
        result = await real(d, **k)
        if k["source_floor"]["id"] == "src-f5":
            assert await d["notifications"].count_documents({}) == 0   # nothing is announced while it runs
            if damage == "points":
                await d["capture_pins"].delete_one({"floorId": "dst-f1"})
            else:
                await d["floor_plans"].delete_one({"floorId": "dst-f1"})
        return result
    monkeypatch.setattr(tis, "copy_floor", then_damage)
    await _start(db)
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "partial" and [c["floor"] for c in job["changed"]] == ["Floor 1"]
    bell, = await _all(db, "notifications")
    assert bell["type"] == "tower_import_failed" and "Please check Floor 1" in bell["body"]
