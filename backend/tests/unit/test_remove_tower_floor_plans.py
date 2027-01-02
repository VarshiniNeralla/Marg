"""Removing every floor plan of a tower: nothing with photos goes unasked, and other towers are never touched."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
import pytest_asyncio
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ValidationException

ORG = "o1"
CTX = SimpleNamespace(org_id=ORG, user_id="6a3a28dd0915399ba5cb6923", role="admin", email="a@b.c")


@pytest_asyncio.fixture
async def db():
    d = AsyncMongoMockClient()["remove_plans"]
    await d["towers"].insert_many([{"_id": t, "id": t, "orgId": ORG, "projectId": "p"} for t in ("t1", "t2")])
    for tower in ("t1", "t2"):
        for n in (1, 2, 3):
            f, fp = f"{tower}-f{n}", f"{tower}-fp{n}"
            await d["floors"].insert_one({"_id": f, "id": f, "orgId": ORG, "towerId": tower, "number": n})
            await d["floor_plans"].insert_one({"_id": fp, "id": fp, "orgId": ORG, "projectId": "p", "towerId": tower, "floorId": f})
            if n == 1:
                continue  # a plan without points
            caps = [f"c-{fp}"] if n == 3 else []
            for k in ("a", "b"):
                await d["capture_pins"].insert_one({
                    "_id": f"{fp}-{k}", "orgId": ORG, "projectId": "p", "floorPlanId": fp, "floorId": f,
                    "roomId": f"r-{fp}-{k}", "sequenceNumber": 1, "captureIds": caps if k == "a" else []})
            for c in caps:
                await d["captures"].insert_one({"_id": c, "id": c, "orgId": ORG, "projectId": "p", "roomId": f"r-{fp}-a"})
    return d


async def _ids(db, coll):
    return sorted(str(x["_id"]) for x in await db[coll].find({}).to_list(None))


ALL = ["t1-fp1", "t1-fp2", "t1-fp3"]


@pytest.mark.asyncio
async def test_a_plan_with_photos_is_left_whole_unless_asked(db):
    out = (await wf.remove_tower_floor_plans("t1", {"floorPlanIds": ALL}, CTX, db))["data"]
    assert out == {"removedPlanIds": ["t1-fp1", "t1-fp2"], "keptPlanIds": ["t1-fp3"], "removedPinIds": ["t1-fp2-a", "t1-fp2-b"]}
    assert await _ids(db, "floor_plans") == ["t1-fp3", "t2-fp1", "t2-fp2", "t2-fp3"]
    assert await db["capture_pins"].count_documents({"floorPlanId": "t1-fp3"}) == 2  # the empty point stays too
    assert await db["captures"].count_documents({}) == 2
    assert await db["floors"].count_documents({}) == 6


@pytest.mark.asyncio
async def test_with_photos_everything_is_binned_and_the_other_tower_is_untouched(db):
    before = [await db[c].find({"_id": {"$regex": "t2"}}).to_list(None) for c in ("floor_plans", "capture_pins", "captures")]
    out = (await wf.remove_tower_floor_plans("t1", {"floorPlanIds": ALL, "includeCaptured": True}, CTX, db))["data"]
    assert out["removedPlanIds"] == ALL and out["keptPlanIds"] == []
    assert [await db[c].find({"_id": {"$regex": "t2"}}).to_list(None) for c in ("floor_plans", "capture_pins", "captures")] == before
    assert await db["floor_plans"].count_documents({"towerId": "t1"}) == 0
    kinds = [b["kind"] for b in await db["deleted_items"].find({}).to_list(None)]
    assert (kinds.count("floor_plan"), kinds.count("capture"), len(kinds)) == (3, 1, 8)
    again = (await wf.remove_tower_floor_plans("t1", {"floorPlanIds": ALL}, CTX, db))["data"]
    assert again["removedPlanIds"] == ALL


@pytest.mark.asyncio
async def test_a_plan_of_another_tower_is_refused(db):
    with pytest.raises(ValidationException):
        await wf.remove_tower_floor_plans("t1", {"floorPlanIds": ["t2-fp1"]}, CTX, db)
    assert await db["floor_plans"].count_documents({}) == 6


@pytest.mark.asyncio
async def test_leftover_points_go_and_the_tower_can_then_be_imported(db):
    await db["capture_pins"].insert_one({"_id": "old", "orgId": ORG, "projectId": "p", "floorPlanId": "gone", "floorId": "t1-f1"})
    await db["capture_pins"].update_many({"floorPlanId": "t2-fp2"}, {"$set": {"flatName": "Flat 01", "roomName": "Kitchen", "x": 1, "y": 2}})
    blocked = (await wf.import_tower_layout("t1", "t2", CTX, db, None))["data"]
    assert blocked["imported"] == [] and len(blocked["skipped"]) == 3
    await wf.remove_tower_floor_plans("t1", {"floorPlanIds": ALL, "includeCaptured": True}, CTX, db)
    done = (await wf.import_tower_layout("t1", "t2", CTX, db, None))["data"]
    assert len(done["imported"]) == 3 and done["skipped"] == []
