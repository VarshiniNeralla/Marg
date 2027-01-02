"""Copy Capture Points in the background: nothing lost, nothing doubled, photos never touched."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
import pytest_asyncio
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ValidationException
from app.services import tower_import_service as tis
from app.services.predefined_pins_service import PredefinedPinsService
from tests.unit.test_tower_import_job import _all, _drain, _jobs

ORG = "o1"
CTX = SimpleNamespace(org_id=ORG, user_id="6a3a28dd0915399ba5cb6923", role="admin", email="a@b.c")
POINTS, FLOORS = 7, 5
EMPTY = [f"f{n}" for n in range(1, FLOORS)]


def _pin(pin_id, plan, floor, seq, x, flat="Flat 1", room="Kitchen", **more):
    return {"_id": pin_id, "id": pin_id, "orgId": ORG, "projectId": "p", "towerId": "t", "floorPlanId": plan, "floorId": floor,
            "roomId": f"r-{pin_id}", "sequenceNumber": seq, "x": x, "y": 50.0, "flatName": flat, "roomName": room, "label": room,
            "isPredefined": True, "captureIds": [], **more}


@pytest_asyncio.fixture
async def db(monkeypatch):
    monkeypatch.setattr(tis, "RETRY_DELAYS", (0, 0))
    tis._tasks.clear()
    d = AsyncMongoMockClient()["points_job"]
    await d["projects"].insert_one({"_id": "p", "id": "p", "orgId": ORG})
    await d["towers"].insert_one({"_id": "t", "id": "t", "orgId": ORG, "projectId": "p", "name": "Tower 4"})
    for n in range(FLOORS):
        await d["floors"].insert_one({"_id": f"f{n}", "id": f"f{n}", "orgId": ORG, "projectId": "p", "towerId": "t", "number": n, "label": f"Floor {n}"})
        await d["floor_plans"].insert_one({"_id": f"fp{n}", "id": f"fp{n}", "orgId": ORG, "projectId": "p", "towerId": "t", "floorId": f"f{n}", "fileUrl": f"/{n}.png"})
    await d["capture_pins"].insert_many([_pin(f"s{k}", "fp0", "f0", k + 1, 10.0 * k + 1, flat=f"Flat {k}", room=f"Room {k}") for k in range(POINTS)])
    await d["capture_pins"].insert_one(_pin("s-none", "fp0", "f0", 99, 95.0, flat="", room=""))
    return d


async def _start(db, targets, replace=False):
    return (await wf.start_points_copy({"sourceFloorId": "f0", "sourceFloorPlanId": "fp0", "targetFloorIds": targets, "replaceExisting": replace}, CTX, db))["data"]


def _shape(p):
    return (p["sequenceNumber"], p["x"], p["y"], p["flatName"], p["roomName"], p["label"])


async def assert_filled(db, floors):
    want = sorted(_shape(p) for p in await _all(db, "capture_pins", floorId="f0") if p["flatName"])
    for f in floors:
        got = await _all(db, "capture_pins", floorId=f)
        assert sorted(_shape(p) for p in got) == want, f
        assert len({p["roomId"] for p in got}) == POINTS and all(p["floorPlanId"] == f"fp{f[1:]}" and p["captureIds"] == [] for p in got)
        for p in got:
            assert (await db["rooms"].find_one({"_id": p["roomId"]}))["name"] == p["roomName"]
        plan = await db["floor_plans"].find_one({"_id": f"fp{f[1:]}"})
        assert "pointsCopyJobId" not in plan and plan["pinLayoutStatus"] == "ready"


@pytest.mark.asyncio
async def test_fills_every_floor_and_reports_it(db):
    before = await _all(db, "capture_pins", floorId="f0")
    started = await _start(db, EMPTY)
    assert (started["kind"], started["state"], started["floorsTotal"], started["sourceFloor"]) == ("points", "queued", 4, "Floor 0")
    await _drain()
    job, = await _jobs(db)
    assert (job["state"], job["floorsCopied"], job["pinsCopied"], job["pinsLeftOut"]) == ("completed", 4, 4 * POINTS, 1)
    await assert_filled(db, EMPTY)
    assert await _all(db, "capture_pins", floorId="f0") == before
    bell, = await _all(db, "notifications")
    assert bell["title"] == "Point copy finished" and "28 points copied from Floor 0 to 4 floors of Tower 4" in bell["body"]
    assert (await _all(db, "audit_logs"))[0]["description"] == "Copied capture points from Floor 0 to 4 other floors"


async def _busy_floor(db):
    """Floor 1: two old empty points, one with a photo, one whose photo is only known through its room, one unnamed."""
    await db["capture_pins"].insert_many([
        _pin("old1", "fp1", "f1", 1, 33.0, room="Old A"), _pin("old2", "fp1", "f1", 2, 44.0, room="Old B"),
        _pin("photo", "fp1", "f1", 3, 1.2, flat="Flat X", room="Study", captureIds=["c1"]),
        _pin("roomphoto", "fp1", "f1", 4, 77.0, flat="Flat 5", room="Room 5"),
        _pin("blank", "fp1", "f1", 5, 21.3, flat="", room="", isPredefined=False),
    ])
    await db["captures"].insert_one({"_id": "c2", "orgId": ORG, "roomId": "r-roomphoto"})


async def assert_replaced(db):
    here = {p["id"]: p for p in await _all(db, "capture_pins", floorId="f1")}
    assert not {"old1", "old2"} & set(here) and {"photo", "roomphoto"} <= set(here) and "blank" not in here
    assert here["photo"]["captureIds"] == ["c1"] and (here["photo"]["flatName"], here["photo"]["roomName"]) == ("Flat X", "Study")
    # Point 0 lies under "photo" and point 5 is "roomphoto": neither gets a second copy.
    assert sorted(p["roomName"] for p in here.values() if p.get("copyJobId")) == ["Room 1", "Room 2", "Room 3", "Room 4", "Room 6"]
    backup, = await _all(db, "capture_pin_backups")
    assert sorted(p["id"] for p in backup["pins"]) == ["blank", "old1", "old2", "photo", "roomphoto"]
    assert next(p for p in backup["pins"] if p["id"] == "blank")["roomName"] == ""
    assert sorted(backup["removedPinIds"]) == ["blank", "old1", "old2"]


@pytest.mark.asyncio
async def test_import_leaves_floors_with_points_alone(db):
    await _busy_floor(db)
    before = await _all(db, "capture_pins", floorId="f1")
    await _start(db, EMPTY)
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "completed" and job["skipped"] == [{"floor": "Floor 1", "reason": "already has capture points"}]
    assert await _all(db, "capture_pins", floorId="f1") == before
    await assert_filled(db, ["f2", "f3", "f4"])


@pytest.mark.asyncio
async def test_replace_keeps_photos_and_backs_up(db):
    await _busy_floor(db)
    started = await _start(db, ["f1", "f2"], replace=True)
    await _drain()
    job, = await _jobs(db)
    assert (job["state"], job["floorsReplaced"], job["pinsKept"]) == ("completed", 1, 2)
    await assert_replaced(db)
    await assert_filled(db, ["f2"])
    assert sorted((await wf.points_copy_removed(started["jobId"], CTX, db))["data"]) == ["blank", "old1", "old2"]


class Killed(BaseException):
    pass


@pytest.mark.asyncio
@pytest.mark.parametrize("replace", [False, True])
async def test_a_stop_before_or_after_any_write_loses_and_doubles_nothing(db, monkeypatch, replace):
    """Runs the copy again and again, each time stopped one write later, and continues it like a server restart does."""
    names = ["insert_one", "update_one", "update_many", "delete_many", "bulk_write"]
    tables = ("projects", "towers", "floors", "floor_plans", "capture_pins")
    if replace:
        await _busy_floor(db)
    seed = {t: await db[t].find({}).to_list(None) for t in (*tables, "captures")}
    every = (*seed, "rooms", "notifications", "audit_logs", "capture_pin_backups", tis.COLLECTION)
    targets = ["f1", "f2"]
    stops, at = 0, 0
    while True:
        at += 1
        for t in every:
            await db[t].delete_many({})
            if seed.get(t):
                await db[t].insert_many(seed[t])
        count, hit = {"n": 0}, {"v": False}
        service = tis.TowerImportService(db)
        monkeypatch.setattr(tis.TowerImportService, "_dispatch", lambda *_a: None)
        job = await _start(db, targets, replace)

        class Proxy:
            def __init__(self, d):
                self.d, self.seen = d, {}

            def __getitem__(self, name):
                if name not in self.seen:
                    inner = self.d[name]
                    holder = SimpleNamespace()
                    for attr in ("find", "find_one", "count_documents", "distinct"):
                        setattr(holder, attr, getattr(inner, attr))
                    for n in names:
                        setattr(holder, n, self._stop(getattr(inner, n)))
                    self.seen[name] = holder
                return self.seen[name]

            @staticmethod
            def _stop(fn):
                async def call(*a, **k):
                    count["n"] += 1
                    if count["n"] == at:
                        hit["v"] = True
                        if stop_after:
                            await fn(*a, **k)
                        raise Killed()
                    return await fn(*a, **k)
                return call

        stop_after = bool(stops % 2)
        try:
            await tis.TowerImportService(Proxy(db)).run(job["jobId"])
        except Killed:
            pass
        await service.run(job["jobId"])
        await service._notify(job["jobId"])
        done, = await _jobs(db)
        assert done["state"] == "completed" and not done["changed"], at
        if replace:
            await assert_replaced(db)
            await assert_filled(db, ["f2"])
            assert done["floorsReplaced"] == 1
        else:
            await assert_filled(db, targets)
        assert await db["notifications"].count_documents({}) == 1 and await db["audit_logs"].count_documents({}) == 1
        if not hit["v"]:
            break
        stops += 1
    assert stops > 15


@pytest.mark.asyncio
async def test_a_photo_that_arrives_during_a_replace_saves_its_point(db, monkeypatch):
    await _busy_floor(db)
    real = tis._count_ids

    async def photo_arrives(d, *a):
        await d["capture_pins"].update_one({"_id": "old2"}, {"$set": {"captureIds": ["new-photo"]}})
        return await real(d, *a)
    monkeypatch.setattr(tis, "_count_ids", photo_arrives)
    started = await _start(db, ["f1"], replace=True)
    await _drain()
    assert (await db["capture_pins"].find_one({"_id": "old2"}))["captureIds"] == ["new-photo"]
    assert sorted((await wf.points_copy_removed(started["jobId"], CTX, db))["data"]) == ["blank", "old1"]


@pytest.mark.asyncio
@pytest.mark.parametrize("replace", [False, True])
async def test_points_that_do_not_arrive_are_reported_and_the_old_layout_stays(db, monkeypatch, replace):
    await _busy_floor(db)
    old = {p["id"] for p in await _all(db, "capture_pins", floorId="f1")}
    real = tis._count_ids

    async def lossy(d, collection, org, ids):
        return len(ids) - 1
    monkeypatch.setattr(tis, "_count_ids", lossy)
    await _start(db, ["f1", "f2"], replace)
    await _drain()
    job, = await _jobs(db)
    assert job["state"] == "failed" and "Floor 2" in [f["floor"] for f in job["failed"]]
    assert old <= {p["id"] for p in await _all(db, "capture_pins", floorId="f1")}
    # Copying again takes back the unfinished attempt and completes it, without doubling.
    monkeypatch.setattr(tis, "_count_ids", real)
    await _start(db, ["f1", "f2"], replace)
    await _drain()
    await assert_filled(db, ["f2"])
    if replace:
        assert len([p for p in await _all(db, "capture_pins", floorId="f1") if p.get("copyJobId")]) == 5


@pytest.mark.asyncio
async def test_one_copy_at_a_time_and_only_within_the_tower(db):
    first = await _start(db, EMPTY)
    assert (await _start(db, list(reversed(EMPTY))))["jobId"] == first["jobId"]   # a double click or a repeated request
    with pytest.raises(ValidationException, match="Points are still being copied in Tower 4"):
        await _start(db, ["f1"])
    with pytest.raises(ValidationException, match="still being copied"):
        await wf.remove_tower_floor_plans("t", {"floorPlanIds": ["fp1"]}, CTX, db)
    res = (await wf.bulk_copy_pins_to_floors({"sourceFloorId": "f0", "targetFloorIds": ["f1"]}, CTX, db))["data"]
    assert res["copied"] == [] and "running" in res["skipped"][0]["reason"]
    await _drain()
    await assert_filled(db, EMPTY)
    with pytest.raises(ValidationException, match="other floors"):
        await _start(db, ["f0"])
    await db["floors"].insert_one({"_id": "x1", "id": "x1", "orgId": ORG, "towerId": "other", "number": 1})
    with pytest.raises(ValidationException, match="same tower"):
        await _start(db, ["x1"])


@pytest.mark.asyncio
async def test_a_change_of_the_source_during_the_copy_does_not_mix_layouts(db):
    want = sorted(_shape(p) for p in await _all(db, "capture_pins", floorId="f0") if p["flatName"])
    await _start(db, EMPTY)
    await db["capture_pins"].delete_many({"floorId": "f0", "sequenceNumber": {"$gt": 2}})
    await _drain()
    for f in EMPTY:
        assert sorted(_shape(p) for p in await _all(db, "capture_pins", floorId=f)) == want


@pytest.mark.asyncio
async def test_emptying_a_floor_and_copying_again_gives_new_ids(db):
    await _start(db, ["f1"])
    await _drain()
    old = {p["id"] for p in await _all(db, "capture_pins", floorId="f1")}
    await db["capture_pins"].delete_many({"floorId": "f1"})
    await _start(db, ["f1"])
    await _drain()
    assert not old & {p["id"] for p in await _all(db, "capture_pins", floorId="f1")}
    await assert_filled(db, ["f1"])


async def _first_layout_then_new_plan(db):
    """What happened in Tower 3: points were copied, every plan was uploaded again, then the source was annotated anew."""
    await _start(db, EMPTY)
    await _drain()
    await db["capture_pins"].update_one({"floorId": "f2", "roomName": "Room 3"}, {"$set": {"captureIds": ["c9"]}})
    for f in EMPTY:
        await PredefinedPinsService(db).mark_plan_needs_reannotate(org_id=ORG, floor_plan_id=f"fp{f[1:]}")
    await db["capture_pins"].delete_many({"floorId": "f0"})
    await db["capture_pins"].insert_many(
        [_pin(f"n{k}", "fp0", "f0", k + 1, 10.0 * k + 4, flat=f"Flat {k}", room=f"Room {k}") for k in range(POINTS)])


@pytest.mark.asyncio
async def test_replace_after_a_new_plan_leaves_only_the_new_layout(db):
    await _first_layout_then_new_plan(db)
    assert not any(p.get("roomName") for p in await _all(db, "capture_pins", floorId="f1"))   # the new plan cleared the names
    await _start(db, EMPTY, replace=True)
    await _drain()
    job = (await _jobs(db))[0]
    assert (job["state"], job["floorsReplaced"], job["pinsKept"]) == ("completed", 4, 1)
    await assert_filled(db, ["f1", "f3", "f4"])
    there = await _all(db, "capture_pins", floorId="f2")   # the point with a photo stays, and its room is not added twice
    assert sorted(p["roomName"] for p in there) == [f"Room {k}" for k in range(POINTS)]
    assert [p["captureIds"] for p in there if p["roomName"] == "Room 3"] == [["c9"]]


@pytest.mark.asyncio
async def test_old_points_left_behind_are_never_called_finished(db, monkeypatch):
    await _first_layout_then_new_plan(db)
    monkeypatch.setattr(tis, "_NO_PHOTOS", {"_id": "matches nothing"})   # the removal silently removes nothing
    await _start(db, ["f1"], replace=True)
    await _drain()
    job = (await _jobs(db))[0]
    assert job["state"] != "completed" and "Floor 1" in str(job["changed"]) + str(job["failed"])


@pytest.mark.asyncio
async def test_import_annotations_after_a_new_plan_leaves_only_the_new_layout(db):
    await _first_layout_then_new_plan(db)
    await db["capture_pins"].insert_one(_pin("tapped", "fp1", "f1", 50, 97.0, flat="", room="", isPredefined=False))
    await PredefinedPinsService(db).copy_pins_from_floor(org_id=ORG, target_floor_id="f1", source_floor_id="f0", created_by="u")
    there = {p["id"]: p for p in await _all(db, "capture_pins", floorId="f1")}
    assert there.pop("tapped")   # an unnamed point someone added by hand may be waiting for its photo
    assert sorted((p["x"], p["roomName"]) for p in there.values()) == [(10.0 * k + 4, f"Room {k}") for k in range(POINTS)]
