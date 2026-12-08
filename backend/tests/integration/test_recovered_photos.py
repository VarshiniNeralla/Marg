"""
Recovered photos: stored photos that no capture points to. They live in their own collection, so listing/importing
them must never change a capture, pin, tour or stitch job; only an explicit assignment creates a normal capture.
"""
import copy
from datetime import datetime

import pytest
from bson import ObjectId

from tests.conftest import ADMIN_USER_ID, ORG_ID, _make_user_doc, auth_headers, make_access_token

ROOM = "t6-f9-fx-predef-aaaaaa"


def _hdr(role="admin", user_id=ADMIN_USER_ID):
    return auth_headers(make_access_token(user_id, ORG_ID, role=role))


def _job(job_id, name, completed=True, url=None):
    base = url or f"/media/x/{name}.jpg"
    return {
        "_id": job_id,
        "orgId": ORG_ID,
        "status": "completed" if completed else "processing",
        "filename": f"IMG_20261204_113750_00_{name}.insp",
        "createdAt": datetime(2026, 12, 4, 7, 0, 0),
        "completedAt": datetime(2026, 12, 4, 7, 5, 0),
        "asset": {
            "original_url": f"{base}?exp=111",
            "processed_panorama_url": f"{base}?exp=111",
            "thumbnail_url": f"/media/x/{name}_t.jpg",
            "public_id": name,
            "processingStatus": "completed",
        },
    }


async def _snapshot_other_collections(mock_db):
    out = {}
    for name in ("captures", "capture_pins", "tours", "capture_stitch_jobs", "rooms"):
        out[name] = sorted(
            [copy.deepcopy(d) async for d in mock_db[name].find({})], key=lambda d: str(d["_id"])
        )
    return out


async def _seed(mock_db):
    await mock_db.capture_stitch_jobs.insert_many([
        _job("job-attached", "a"),          # a capture already points at this photo
        _job("job-orphan-1", "b"),
        _job("job-orphan-2", "c"),
        _job("job-running", "d", completed=False),     # not finished: ignored
    ])
    await mock_db.captures.insert_one({
        "_id": "c-existing", "id": "c-existing", "orgId": ORG_ID, "roomId": ROOM,
        "original_url": "/media/x/a.jpg?exp=999",      # same file, different signature
        "processedPanoramaUrl": "/media/x/a.jpg?exp=999",
    })
    await mock_db.projects.insert_one({"_id": "p6", "id": "p6", "orgId": ORG_ID, "name": "My Home Apas"})
    await mock_db.towers.insert_one({"_id": "t6", "id": "t6", "orgId": ORG_ID, "projectId": "p6", "name": "Tower 6"})
    await mock_db.floors.insert_one({"_id": "t6-f9-fx", "id": "t6-f9-fx", "orgId": ORG_ID, "towerId": "t6", "label": "Floor 9"})
    await mock_db.rooms.insert_one({
        "_id": ROOM, "id": ROOM, "orgId": ORG_ID, "name": "Drawing", "floorId": "t6-f9-fx",
        "towerId": "t6", "projectId": "p6",
    })
    await mock_db.capture_pins.insert_one({
        "_id": "pin-1", "id": "pin-1", "orgId": ORG_ID, "roomId": ROOM, "floorId": "t6-f9-fx",
        "towerId": "t6", "projectId": "p6", "floorPlanId": "fp-1", "roomName": "Drawing", "flatName": "Flat 01",
        "sequenceNumber": 1, "captureIds": ["c-existing"],
    })


@pytest.mark.asyncio
async def test_dry_run_reports_unattached_photos_and_writes_nothing(client, mock_db):
    await _seed(mock_db)
    before = await _snapshot_other_collections(mock_db)
    r = await client.post("/api/v1/recovered-photos/import", headers=_hdr())
    assert r.status_code == 200
    data = r.json()["data"]
    assert data == {"found": 2, "imported": 0, "dryRun": True}
    assert await mock_db.recovered_photos.count_documents({}) == 0
    assert await _snapshot_other_collections(mock_db) == before


@pytest.mark.asyncio
async def test_apply_adds_only_unattached_photos_touches_nothing_else_and_is_idempotent(client, mock_db):
    await _seed(mock_db)
    before = await _snapshot_other_collections(mock_db)
    r = await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    assert r.json()["data"] == {"found": 2, "imported": 2, "dryRun": False}
    ids = sorted([d["_id"] async for d in mock_db.recovered_photos.find({})])
    assert ids == ["rec-job-orphan-1", "rec-job-orphan-2"]
    assert await _snapshot_other_collections(mock_db) == before        # captures, pins, tours, jobs: untouched
    again = await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    assert again.json()["data"]["found"] == 0 and again.json()["data"]["imported"] == 0
    assert await mock_db.recovered_photos.count_documents({}) == 2


@pytest.mark.asyncio
async def test_list_shows_unassigned_photos_with_camera_time(client, mock_db):
    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    r = await client.get("/api/v1/recovered-photos", headers=_hdr())
    body = r.json()["data"]
    assert body["total"] == 2
    item = body["items"][0]
    assert item["cameraTimeLocal"] == "2026-12-04T11:37:50"
    assert item["thumbnailUrl"] and item["panoramaUrl"]


@pytest.mark.asyncio
async def test_assigning_creates_a_normal_capture_on_the_point_and_cannot_be_done_twice(client, mock_db):
    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    r = await client.post("/api/v1/recovered-photos/rec-job-orphan-1/assign", headers=_hdr(), json={"pinId": "pin-1"})
    assert r.status_code == 200, r.text
    cap_id = r.json()["data"]["captureId"]
    cap = await mock_db.captures.find_one({"_id": cap_id})
    assert cap["roomId"] == ROOM and "/media/x/b.jpg" in cap["original_url"]
    assert cap["stitchJobId"] == "job-orphan-1"
    pin = await mock_db.capture_pins.find_one({"_id": "pin-1"})
    assert cap_id in pin["captureIds"] and "c-existing" in pin["captureIds"]     # existing photo stays linked
    assert (await mock_db.captures.find_one({"_id": "c-existing"}))["roomId"] == ROOM
    rec = await mock_db.recovered_photos.find_one({"_id": "rec-job-orphan-1"})
    assert rec["status"] == "assigned" and rec["captureId"] == cap_id

    again = await client.post("/api/v1/recovered-photos/rec-job-orphan-1/assign", headers=_hdr(), json={"pinId": "pin-1"})
    assert again.status_code == 404
    assert await mock_db.captures.count_documents({"roomId": ROOM}) == 2         # no duplicate capture was made

    # the photo is now referenced by a capture, so a new scan does not offer it again
    scan = await client.post("/api/v1/recovered-photos/import", headers=_hdr())
    assert scan.json()["data"]["found"] == 0


@pytest.mark.asyncio
async def test_assign_to_unknown_point_changes_nothing(client, mock_db):
    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    r = await client.post("/api/v1/recovered-photos/rec-job-orphan-1/assign", headers=_hdr(), json={"pinId": "nope"})
    assert r.status_code == 404
    rec = await mock_db.recovered_photos.find_one({"_id": "rec-job-orphan-1"})
    assert rec["status"] == "unassigned"


@pytest.mark.asyncio
async def test_dismiss_hides_the_photo_but_keeps_it(client, mock_db):
    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    r = await client.post("/api/v1/recovered-photos/rec-job-orphan-2/dismiss", headers=_hdr())
    assert r.status_code == 200
    assert (await mock_db.recovered_photos.find_one({"_id": "rec-job-orphan-2"}))["status"] == "dismissed"
    listed = (await client.get("/api/v1/recovered-photos", headers=_hdr())).json()["data"]
    assert [i["id"] for i in listed["items"]] == ["rec-job-orphan-1"]


@pytest.mark.asyncio
async def test_field_engineers_cannot_see_or_change_recovered_photos(client, mock_db):
    await _seed(mock_db)
    fe_id = str(ObjectId())
    await mock_db.users.insert_one(_make_user_doc(fe_id, ORG_ID, role="field_engineer", email="fe2@test.com", name="FE"))
    h = _hdr("field_engineer", fe_id)
    assert (await client.get("/api/v1/recovered-photos", headers=h)).status_code == 403
    assert (await client.post("/api/v1/recovered-photos/import?apply=true", headers=h)).status_code == 403
    assert (await client.post("/api/v1/recovered-photos/x/assign", headers=h, json={"pinId": "pin-1"})).status_code == 403
    assert await mock_db.recovered_photos.count_documents({}) == 0


def _fake_exists(present):
    def check(asset):
        return any(p in str((asset or {}).get("processed_panorama_url")) for p in present)
    return check


@pytest.mark.asyncio
async def test_photos_without_an_image_file_are_hidden_until_asked_for(client, mock_db, monkeypatch):
    from app.services import recovered_photos_service as svc

    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    before = await _snapshot_other_collections(mock_db)
    monkeypatch.setattr(svc, "panorama_file_exists", _fake_exists(["/b.jpg"]))   # b is there, c is gone

    # before any check nothing is hidden, but the page is told how many are unchecked
    first = (await client.get("/api/v1/recovered-photos", headers=_hdr())).json()["data"]
    assert first["total"] == 2 and first["uncheckedTotal"] == 2 and first["hiddenTotal"] == 0

    res = await client.post("/api/v1/recovered-photos/check-files", headers=_hdr())
    assert res.json()["data"] == {"checked": 2, "ok": 1, "missing": 1, "remaining": 0}

    shown = (await client.get("/api/v1/recovered-photos", headers=_hdr())).json()["data"]
    assert [i["id"] for i in shown["items"]] == ["rec-job-orphan-1"] and shown["total"] == 1
    assert shown["hiddenTotal"] == 1 and shown["uncheckedTotal"] == 0
    hidden = (await client.get("/api/v1/recovered-photos?files=missing", headers=_hdr())).json()["data"]
    assert [i["id"] for i in hidden["items"]] == ["rec-job-orphan-2"] and hidden["items"][0]["fileStatus"] == "missing"
    assert await _snapshot_other_collections(mock_db) == before     # only recovered_photos was written


@pytest.mark.asyncio
async def test_a_photo_with_a_missing_file_cannot_be_assigned(client, mock_db, monkeypatch):
    from app.services import recovered_photos_service as svc

    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    monkeypatch.setattr(svc, "panorama_file_exists", _fake_exists(["/b.jpg"]))
    await client.post("/api/v1/recovered-photos/check-files", headers=_hdr())
    r = await client.post("/api/v1/recovered-photos/rec-job-orphan-2/assign", headers=_hdr(), json={"pinId": "pin-1"})
    assert r.status_code in (400, 422)
    assert (await mock_db.recovered_photos.find_one({"_id": "rec-job-orphan-2"}))["status"] == "unassigned"
    assert await mock_db.captures.count_documents({"roomId": ROOM}) == 1


@pytest.mark.asyncio
async def test_recheck_brings_a_restored_photo_back_and_batches_report_what_is_left(client, mock_db, monkeypatch):
    from app.services import recovered_photos_service as svc

    await _seed(mock_db)
    await client.post("/api/v1/recovered-photos/import?apply=true", headers=_hdr())
    monkeypatch.setattr(svc, "panorama_file_exists", _fake_exists([]))            # nothing there yet
    await client.post("/api/v1/recovered-photos/check-files", headers=_hdr())
    assert (await client.get("/api/v1/recovered-photos", headers=_hdr())).json()["data"]["total"] == 0

    monkeypatch.setattr(svc, "panorama_file_exists", _fake_exists(["/b.jpg", "/c.jpg"]))   # files restored
    again = await client.post("/api/v1/recovered-photos/check-files?recheck=true", headers=_hdr())
    assert again.json()["data"]["ok"] == 2 and again.json()["data"]["remaining"] == 0
    assert (await client.get("/api/v1/recovered-photos", headers=_hdr())).json()["data"]["total"] == 2


@pytest.mark.asyncio
async def test_field_engineers_cannot_check_files(client, mock_db):
    r = await client.post("/api/v1/recovered-photos/check-files", headers=_hdr(role="field_engineer", user_id=str(ObjectId())))
    assert r.status_code in (401, 403)
