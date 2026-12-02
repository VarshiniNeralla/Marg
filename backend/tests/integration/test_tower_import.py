"""Import all floor plans + capture points of one tower into another: additive only, never touches existing data."""
import pytest

from app.services import recycle_bin
from tests.conftest import ORG_ID, auth_headers  # noqa: F401  (ORG_ID used by the seeds)

API = "/api/v1"
ASSET = {"public_id": "org/plan-a", "original_url": "/media/x/plan-a.png", "format": "png", "pages": 1, "resource_type": "image"}


async def _tower(db, tid, project="p1", name=None):
    await db.towers.insert_one({"_id": tid, "id": tid, "orgId": ORG_ID, "projectId": project, "name": name or tid, "floors": 0})


async def _floor(db, fid, tower, number, label=None):
    await db.floors.insert_one({"_id": fid, "id": fid, "orgId": ORG_ID, "towerId": tower, "number": number, "label": label or f"Floor {number}"})


async def _plan(db, pid, tower, floor, label, asset=ASSET):
    await db.floor_plans.insert_one({
        "_id": pid, "id": pid, "orgId": ORG_ID, "projectId": "p1", "towerId": tower, "floorId": floor, "floorLabel": label,
        "mediaAssets": [asset], "file_url": asset["original_url"], "public_id": asset["public_id"],
    })


async def _pin(db, pin_id, plan, floor, tower, seq, flat="Flat 01", room="Kitchen", captures=()):
    await db.capture_pins.insert_one({
        "_id": pin_id, "id": pin_id, "orgId": ORG_ID, "floorPlanId": plan, "floorId": floor, "towerId": tower,
        "projectId": "p1", "sequenceNumber": seq, "x": 0.1 * seq, "y": 0.2, "flatName": flat, "roomName": room,
        "isPredefined": True, "captureIds": list(captures),
    })


async def _seed_source(db):
    await _tower(db, "t1")
    await _tower(db, "t4")
    for n in (1, 2):
        await _floor(db, f"t1-f{n}", "t1", n)
    await _plan(db, "fp-1", "t1", "t1-f1", "Floor 1")
    await _plan(db, "fp-2", "t1", "t1-f2", "Floor 2", asset={**ASSET, "public_id": "org/plan-b", "original_url": "/media/x/plan-b.png"})
    await _pin(db, "pin-1a", "fp-1", "t1-f1", "t1", 1, room="Kitchen")
    await _pin(db, "pin-1b", "fp-1", "t1-f1", "t1", 2, room="Master Bedroom")
    await _pin(db, "pin-2a", "fp-2", "t1-f2", "t1", 1, room="Living")


class TestImport:
    @pytest.mark.asyncio
    async def test_copies_floors_plans_and_points_in_order(self, client, mock_db, admin_token):
        await _seed_source(mock_db)
        resp = await client.post(f"{API}/towers/t4/import-from/t1", headers=auth_headers(admin_token))
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert data["floorsCreated"] == 2 and data["skipped"] == []
        assert sorted(i["floor"] for i in data["imported"]) == ["Floor 1", "Floor 2"]

        floors = await mock_db.floors.find({"towerId": "t4"}).to_list(length=10)
        assert sorted(f["number"] for f in floors) == [1, 2]
        by_floor = {f["number"]: f for f in floors}
        for number, src_plan, n_pins in ((1, "fp-1", 2), (2, "fp-2", 1)):
            fl = by_floor[number]
            plan = await mock_db.floor_plans.find_one({"floorId": fl["id"]})
            assert plan["towerId"] == "t4" and plan["id"] != src_plan and fl["floorPlanId"] == plan["id"]
            assert plan["public_id"] == (await mock_db.floor_plans.find_one({"id": src_plan}))["public_id"]  # same drawing file
            assert plan["copiedFromFloorPlanId"] == src_plan and plan["pinLayoutStatus"] == "ready"
            pins = await mock_db.capture_pins.find({"floorPlanId": plan["id"]}).sort("sequenceNumber", 1).to_list(length=10)
            assert len(pins) == n_pins and [p["sequenceNumber"] for p in pins] == list(range(1, n_pins + 1))
            assert all(p["towerId"] == "t4" and p["floorId"] == fl["id"] and p["captureIds"] == [] for p in pins)
        kitchen = await mock_db.capture_pins.find_one({"floorId": by_floor[1]["id"], "roomName": "Kitchen"})
        assert (kitchen["x"], kitchen["y"]) == (0.1, 0.2)
        assert (await mock_db.towers.find_one({"_id": "t4"}))["floors"] == 2

    @pytest.mark.asyncio
    async def test_existing_target_data_is_never_touched_and_a_rerun_adds_nothing(self, client, mock_db, admin_token):
        await _seed_source(mock_db)
        # Floor 1 of the target already has its own plan and a captured point; floor 2 does not exist yet.
        await _floor(mock_db, "t4-f1", "t4", 1)
        await _plan(mock_db, "fp-own", "t4", "t4-f1", "Floor 1", asset={**ASSET, "public_id": "org/own", "original_url": "/media/x/own.png"})
        await _pin(mock_db, "pin-own", "fp-own", "t4-f1", "t4", 1, flat="Flat 03", room="Study", captures=["cap-1"])
        before_plan = await mock_db.floor_plans.find_one({"id": "fp-own"})
        before_pin = await mock_db.capture_pins.find_one({"id": "pin-own"})

        resp = await client.post(f"{API}/towers/t4/import-from/t1", headers=auth_headers(admin_token))
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert data["skipped"] == [{"floor": "Floor 1", "reason": "already has a floor plan"}]
        assert [i["floor"] for i in data["imported"]] == ["Floor 2"]

        assert await mock_db.floor_plans.find_one({"id": "fp-own"}) == before_plan
        assert await mock_db.capture_pins.find_one({"id": "pin-own"}) == before_pin
        assert await mock_db.capture_pins.count_documents({"floorId": "t4-f1"}) == 1
        assert await mock_db.floor_plans.count_documents({"floorId": "t4-f1"}) == 1

        again = (await client.post(f"{API}/towers/t4/import-from/t1", headers=auth_headers(admin_token))).json()["data"]
        assert again["imported"] == [] and len(again["skipped"]) == 2 and again["floorsCreated"] == 0
        assert await mock_db.floor_plans.count_documents({"towerId": "t4"}) == 2

    @pytest.mark.asyncio
    async def test_a_target_floor_with_only_points_is_left_alone(self, client, mock_db, admin_token):
        await _seed_source(mock_db)
        await _floor(mock_db, "t4-f2", "t4", 2)
        await _pin(mock_db, "pin-lone", "no-plan", "t4-f2", "t4", 1, captures=["cap-9"])
        data = (await client.post(f"{API}/towers/t4/import-from/t1", headers=auth_headers(admin_token))).json()["data"]
        assert {"floor": "Floor 2", "reason": "already has capture points"} in data["skipped"]
        assert await mock_db.floor_plans.count_documents({"floorId": "t4-f2"}) == 0

    @pytest.mark.asyncio
    async def test_rejects_same_tower_other_project_and_unknown_tower(self, client, mock_db, admin_token):
        await _seed_source(mock_db)
        await _tower(mock_db, "other", project="p2")
        h = auth_headers(admin_token)
        assert (await client.post(f"{API}/towers/t1/import-from/t1", headers=h)).status_code == 422
        assert (await client.post(f"{API}/towers/other/import-from/t1", headers=h)).status_code == 422
        assert (await client.post(f"{API}/towers/nope/import-from/t1", headers=h)).status_code == 404
        assert await mock_db.floor_plans.count_documents({"towerId": "other"}) == 0


class TestSharedDrawingFile:
    @pytest.mark.asyncio
    async def test_a_file_used_by_another_floor_plan_is_not_destroyed(self, mock_db):
        await _plan(mock_db, "fp-live", "t4", "f-live", "Floor 1")
        # Same public_id as the plan that is being purged: still in use by fp-live.
        assert await recycle_bin._asset_still_used(mock_db, ORG_ID, ASSET["public_id"], skip_entry_id="x") is True
        assert await recycle_bin._asset_still_used(mock_db, ORG_ID, "org/unused", skip_entry_id="x") is False


class TestImportInBatches:
    @pytest.mark.asyncio
    async def test_only_the_requested_floors_are_imported_and_batches_add_up(self, client, mock_db, admin_token):
        await _seed_source(mock_db)
        h = auth_headers(admin_token)
        first = (await client.post(f"{API}/towers/t4/import-from/t1", json={"floorNumbers": [1]}, headers=h)).json()["data"]
        assert [i["floor"] for i in first["imported"]] == ["Floor 1"]
        assert await mock_db.floor_plans.count_documents({"towerId": "t4"}) == 1
        second = (await client.post(f"{API}/towers/t4/import-from/t1", json={"floorNumbers": [1, 2]}, headers=h)).json()["data"]
        # Floor 1 is already there (a retried batch): left alone, only floor 2 is new.
        assert [i["floor"] for i in second["imported"]] == ["Floor 2"]
        assert second["skipped"] == [{"floor": "Floor 1", "reason": "already has a floor plan"}]
        assert await mock_db.floor_plans.count_documents({"towerId": "t4"}) == 2


class TestBulkCopyPoints:
    async def _setup(self, db):
        await _tower(db, "t1")
        for n in (1, 2, 3, 4):
            await _floor(db, f"t1-f{n}", "t1", n)
        await _plan(db, "fp-1", "t1", "t1-f1", "Floor 1")
        await _pin(db, "src-a", "fp-1", "t1-f1", "t1", 1, room="Kitchen")
        await _pin(db, "src-b", "fp-1", "t1-f1", "t1", 2, room="Living")
        await _plan(db, "fp-2", "t1", "t1-f2", "Floor 2")
        await _plan(db, "fp-3", "t1", "t1-f3", "Floor 3")
        await _pin(db, "own-3", "fp-3", "t1-f3", "t1", 1, flat="Flat 09", room="Study", captures=["cap-1"])
        # Floor 4 has no plan at all.

    @pytest.mark.asyncio
    async def test_copies_to_empty_floors_and_leaves_the_rest_untouched(self, client, mock_db, admin_token):
        await self._setup(mock_db)
        before = await mock_db.capture_pins.find_one({"id": "own-3"})
        resp = await client.post(f"{API}/floor-pins/bulk-copy", headers=auth_headers(admin_token), json={
            "sourceFloorId": "t1-f1", "sourceFloorPlanId": "fp-1", "targetFloorIds": ["t1-f2", "t1-f3", "t1-f4", "t1-f1"],
        })
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert [c["floor"] for c in data["copied"]] == ["Floor 2"] and data["copied"][0]["pins"] == 2
        reasons = {s["floor"]: s["reason"] for s in data["skipped"]}
        assert reasons == {"Floor 3": "already has capture points", "Floor 4": "no floor plan uploaded", "Floor 1": "it is the source floor"}
        assert await mock_db.capture_pins.count_documents({"floorId": "t1-f2"}) == 2
        assert await mock_db.capture_pins.find_one({"id": "own-3"}) == before
        assert await mock_db.capture_pins.count_documents({"floorId": "t1-f3"}) == 1
        assert await mock_db.capture_pins.count_documents({"floorId": "t1-f1"}) == 2

        again = (await client.post(f"{API}/floor-pins/bulk-copy", headers=auth_headers(admin_token), json={
            "sourceFloorId": "t1-f1", "sourceFloorPlanId": "fp-1", "targetFloorIds": ["t1-f2"],
        })).json()["data"]
        assert again["copied"] == [] and await mock_db.capture_pins.count_documents({"floorId": "t1-f2"}) == 2

    @pytest.mark.asyncio
    async def test_replace_swaps_empty_points_keeps_photo_points_and_backs_up(self, client, mock_db, admin_token):
        await self._setup(mock_db)
        await _floor(mock_db, "t1-f5", "t1", 5)
        await _plan(mock_db, "fp-5", "t1", "t1-f5", "Floor 5")
        await _pin(mock_db, "empty-5", "fp-5", "t1-f5", "t1", 1, flat="Flat 07", room="Old Room")
        resp = await client.post(f"{API}/floor-pins/bulk-copy", headers=auth_headers(admin_token), json={
            "sourceFloorId": "t1-f1", "sourceFloorPlanId": "fp-1", "targetFloorIds": ["t1-f3", "t1-f5"], "replaceExisting": True,
        })
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        by_floor = {c["floor"]: c for c in data["copied"]}
        assert by_floor["Floor 5"]["replaced"] == 1 and by_floor["Floor 5"]["keptWithPhotos"] == 0
        assert by_floor["Floor 3"]["keptWithPhotos"] == 1
        # The empty point was replaced by the two copied ones; the point holding a photo is untouched.
        assert await mock_db.capture_pins.find_one({"id": "empty-5"}) is None
        assert await mock_db.capture_pins.count_documents({"floorId": "t1-f5"}) == 2
        kept = await mock_db.capture_pins.find_one({"id": "own-3"})
        assert kept is not None and kept["captureIds"] == ["cap-1"]
        # Everything that was on the floor before is saved whole, so it can be restored.
        backup = await mock_db.capture_pin_backups.find_one({"floorId": "t1-f5"})
        assert [p["id"] for p in backup["pins"]] == ["empty-5"]
        assert await mock_db.capture_pin_backups.count_documents({"floorId": "t1-f3"}) == 1
