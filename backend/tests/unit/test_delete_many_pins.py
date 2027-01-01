"""Deleting many capture points at once, and renumbering what is left without touching real room names."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
import pytest_asyncio
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ValidationException
from app.services.pin_orphan_service import resequence_pins_on_plan

ORG = "o1"
CTX = SimpleNamespace(org_id=ORG, user_id="6a3a28dd0915399ba5cb6923", role="admin", email="a@b.c")


@pytest_asyncio.fixture
async def db():
    d = AsyncMongoMockClient()["delete_many"]
    await d["floor_plans"].insert_many([
        {"_id": "fp1", "orgId": ORG, "floorId": "f1", "projectId": "p"},
        {"_id": "fp2", "orgId": ORG, "floorId": "f2", "projectId": "p"},
    ])
    names = {1: "Lobby", 2: "Pin 2", 3: "Pin 3", 4: "Kitchen"}
    for plan, floor in (("fp1", "f1"), ("fp2", "f2")):
        for n, name in names.items():
            k = f"{plan}-{n}"
            await d["rooms"].insert_one({"_id": f"r-{k}", "orgId": ORG, "name": name})
            caps = [f"c-{k}"] if n >= 3 else []
            await d["capture_pins"].insert_one({
                "_id": k, "id": k, "orgId": ORG, "projectId": "p", "floorPlanId": plan, "floorId": floor,
                "roomId": f"r-{k}", "sequenceNumber": n, "captureIds": caps})
            for c in caps:
                await d["captures"].insert_one({"_id": c, "id": c, "orgId": ORG, "projectId": "p", "roomId": f"r-{k}", "roomName": name})
    return d


async def _ids(db, coll):
    return sorted(str(x["_id"]) for x in await db[coll].find({}).to_list(None))


ALL = [f"fp1-{n}" for n in range(1, 5)]


@pytest.mark.asyncio
async def test_points_with_photos_are_kept_unless_asked(db):
    out = (await wf.delete_capture_pins("fp1", {"pinIds": ALL}, CTX, db))["data"]
    assert out["deletedCount"] == 2 and sorted(out["keptPinIds"]) == ["fp1-3", "fp1-4"]
    assert await _ids(db, "capture_pins") == ["fp1-3", "fp1-4", "fp2-1", "fp2-2", "fp2-3", "fp2-4"]
    assert await db["captures"].count_documents({}) == 4
    left = await db["capture_pins"].find({"floorPlanId": "fp1"}).sort("sequenceNumber", 1).to_list(None)
    assert [(p["_id"], p["sequenceNumber"]) for p in left] == [("fp1-3", 1), ("fp1-4", 2)]
    # The automatic name follows the number; the real one is untouched, on the room and on its photo.
    assert (await db["rooms"].find_one({"_id": "r-fp1-3"}))["name"] == "Pin 1"
    assert (await db["captures"].find_one({"_id": "c-fp1-3"}))["roomName"] == "Pin 1"
    assert (await db["rooms"].find_one({"_id": "r-fp1-4"}))["name"] == "Kitchen"
    assert (await db["captures"].find_one({"_id": "c-fp1-4"}))["roomName"] == "Kitchen"


@pytest.mark.asyncio
async def test_everything_goes_to_the_bin_first_and_other_floors_are_untouched(db):
    before = await db["capture_pins"].find({"floorPlanId": "fp2"}).to_list(None)
    out = (await wf.delete_capture_pins("fp1", {"pinIds": ALL + ["fp2-1"], "includeCaptured": True}, CTX, db))["data"]
    assert out == {"deletedCount": 4, "keptPinIds": []}
    assert await db["capture_pins"].find({"floorPlanId": "fp2"}).to_list(None) == before  # fp2-1 is on another floor
    assert await _ids(db, "captures") == ["c-fp2-3", "c-fp2-4"]
    assert await _ids(db, "rooms") == [f"r-fp2-{n}" for n in range(1, 5)]
    binned = await db["deleted_items"].find({}).to_list(None)
    assert sorted(b["docId"] for b in binned) == sorted(ALL + ["c-fp1-3", "c-fp1-4"])
    assert {b["docId"]: b["pinIds"] for b in binned if b["kind"] == "capture"} == {"c-fp1-3": ["fp1-3"], "c-fp1-4": ["fp1-4"]}
    again = (await wf.delete_capture_pins("fp1", {"pinIds": ALL, "includeCaptured": True}, CTX, db))["data"]
    assert again["deletedCount"] == 0


@pytest.mark.asyncio
async def test_a_photo_found_only_through_the_room_also_protects_its_point(db):
    await db["captures"].insert_one({"_id": "late", "orgId": ORG, "projectId": "p", "roomId": "r-fp1-1"})
    out = (await wf.delete_capture_pins("fp1", {"pinIds": ["fp1-1", "fp1-2"]}, CTX, db))["data"]
    assert out == {"deletedCount": 1, "keptPinIds": ["fp1-1"]}
    assert await db["rooms"].find_one({"_id": "r-fp1-1"})


@pytest.mark.asyncio
async def test_an_empty_list_is_refused(db):
    with pytest.raises(ValidationException):
        await wf.delete_capture_pins("fp1", {"pinIds": []}, CTX, db)


@pytest.mark.asyncio
async def test_renumbering_uses_one_write_per_collection(db):
    for i in range(5, 90):
        await db["capture_pins"].insert_one({"_id": f"x{i}", "orgId": ORG, "floorPlanId": "fp1", "roomId": f"rx{i}", "sequenceNumber": i + 1})
    await resequence_pins_on_plan(db, org_id=ORG, floor_plan_id="fp1")
    pins = await db["capture_pins"].find({"floorPlanId": "fp1"}).sort("sequenceNumber", 1).to_list(None)
    assert [p["sequenceNumber"] for p in pins] == list(range(1, 90))
