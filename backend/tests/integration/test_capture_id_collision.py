"""
Two devices can send the same capture id for two different photos (older app builds derive ids from a per-device
counter). The server used to store captures by that id and replace the first one, which left a point showing another
floor's photo. These tests pin the behaviour that nothing is overwritten, rejected or lost.
"""
import pytest

from tests.conftest import ADMIN_USER_ID, ORG_ID, auth_headers, make_access_token

ROOM_A = "t1-f1-fa-predef-aaaaaa"
ROOM_B = "t2-f2-fb-predef-bbbbbb"


def _hdr():
    return auth_headers(make_access_token(ADMIN_USER_ID, ORG_ID, role="admin"))


async def _seed_pins(mock_db):
    for pin_id, room, floor in (("pin-a", ROOM_A, "t1-f1-fa"), ("pin-b", ROOM_B, "t2-f2-fb")):
        await mock_db.capture_pins.insert_one(
            {"_id": pin_id, "id": pin_id, "orgId": ORG_ID, "roomId": room, "floorId": floor, "captureIds": []}
        )


def _asset(name):
    return {
        "original_url": f"/media/x/{name}.jpg",
        "processed_panorama_url": f"/media/x/{name}.jpg",
        "thumbnail_url": f"/media/x/{name}_t.jpg",
        "public_id": name,
        "processingStatus": "completed",
    }


async def _create(client, cap_id, room, name):
    return await client.post(
        "/api/v1/captures",
        headers=_hdr(),
        json={"id": cap_id, "roomId": room, "roomName": room, "mediaAssets": [_asset(name)]},
    )


@pytest.mark.asyncio
async def test_same_id_for_another_room_is_saved_under_a_new_id_and_nothing_is_overwritten(client, mock_db):
    await _seed_pins(mock_db)
    first = await _create(client, "c100", ROOM_A, "photo-a")
    assert first.status_code == 201
    # The other device's pin already lists the id it generated, before its photo reached the server.
    await mock_db.capture_pins.update_one({"_id": "pin-b"}, {"$set": {"captureIds": ["c100"]}})

    second = await _create(client, "c100", ROOM_B, "photo-b")
    assert second.status_code == 201
    new_id = second.json()["data"]["id"]
    assert new_id != "c100"

    original = await mock_db.captures.find_one({"_id": "c100"})
    assert original["roomId"] == ROOM_A
    assert "photo-a" in original["original_url"]            # first photo's room and media untouched
    saved = await mock_db.captures.find_one({"_id": new_id})
    assert saved["roomId"] == ROOM_B and "photo-b" in saved["original_url"]   # second photo kept in full

    pin_a = await mock_db.capture_pins.find_one({"_id": "pin-a"})
    pin_b = await mock_db.capture_pins.find_one({"_id": "pin-b"})
    assert "c100" in pin_a["captureIds"]
    assert new_id in pin_b["captureIds"] and "c100" not in pin_b["captureIds"]


@pytest.mark.asyncio
async def test_replay_of_the_same_capture_keeps_its_id(client, mock_db):
    await _seed_pins(mock_db)
    assert (await _create(client, "c200", ROOM_A, "photo-a")).status_code == 201
    again = await _create(client, "c200", ROOM_A, "photo-a")
    assert again.status_code == 201
    assert again.json()["data"]["id"] == "c200"
    assert await mock_db.captures.count_documents({"roomId": ROOM_A}) == 1


async def _assert_every_photo_on_its_own_point(mock_db, expected):
    """expected: {photo name: room}. Every photo exists exactly once and is listed by its own point only."""
    for name, room in expected.items():
        docs = await mock_db.captures.find({"original_url": f"/media/x/{name}.jpg"}).to_list(None)
        assert len(docs) == 1, f"{name} must exist exactly once"
        assert docs[0]["roomId"] == room
        owners = await mock_db.capture_pins.find({"captureIds": docs[0]["_id"]}).to_list(None)
        assert [o["roomId"] for o in owners] == [room], f"{name} must be listed only by its own point"


@pytest.mark.asyncio
@pytest.mark.parametrize("a_first", [True, False])
async def test_two_old_tablets_with_the_same_counter_ids_never_mix_up_photos(client, mock_db, a_first):
    """Same login on two tablets, each handing out c1..c20: every photo lands on its own point, in either order."""
    await _seed_pins(mock_db)
    expected = {}
    for n in range(1, 21):
        a = ("c%d" % n, ROOM_A, f"a{n}")
        b = ("c%d" % n, ROOM_B, f"b{n}")
        for cid, room, name in ((a, b) if a_first else (b, a)):
            # each tablet links its own pin the way old builds did: the pin update can arrive before the photo
            await client.put(
                "/api/v1/pins/" + ("pin-a" if room == ROOM_A else "pin-b"),
                headers=_hdr(), json={"captureIds": [cid]},
            )
            assert (await _create(client, cid, room, name)).status_code == 201
            expected[name] = room
    await _assert_every_photo_on_its_own_point(mock_db, expected)


@pytest.mark.asyncio
async def test_simultaneous_writes_of_the_same_id_from_two_tablets_lose_nothing(client, mock_db):
    import asyncio
    await _seed_pins(mock_db)
    results = await asyncio.gather(
        *[_create(client, "c7", ROOM_A if i % 2 == 0 else ROOM_B, f"{'a' if i % 2 == 0 else 'b'}{i}") for i in range(8)]
    )
    assert all(r.status_code == 201 for r in results)
    expected = {f"{'a' if i % 2 == 0 else 'b'}{i}": (ROOM_A if i % 2 == 0 else ROOM_B) for i in range(8)}
    await _assert_every_photo_on_its_own_point(mock_db, expected)


@pytest.mark.asyncio
async def test_atomic_guard_alone_saves_the_photo_when_the_pre_check_is_raced(client, mock_db, monkeypatch):
    """Another device writes between the id check and the write: the write itself must refuse to replace it."""
    from app.api.v1.endpoints import workflow as wf
    await _seed_pins(mock_db)
    assert (await _create(client, "c9", ROOM_A, "photo-a")).status_code == 201
    monkeypatch.setattr(wf, "_keep_capture_id_unique_per_room", lambda *a, **k: _noop())
    second = await _create(client, "c9", ROOM_B, "photo-b")
    assert second.status_code == 201
    await _assert_every_photo_on_its_own_point(mock_db, {"photo-a": ROOM_A, "photo-b": ROOM_B})


async def _noop():
    return None


@pytest.mark.asyncio
async def test_a_different_photo_for_the_same_point_under_the_same_id_does_not_replace_the_first(client, mock_db):
    await _seed_pins(mock_db)
    r1 = await client.post("/api/v1/captures", headers=_hdr(), json={
        "id": "c50", "roomId": ROOM_A, "stitchJobId": "job-1", "mediaAssets": [_asset("first")]})
    r2 = await client.post("/api/v1/captures", headers=_hdr(), json={
        "id": "c50", "roomId": ROOM_A, "stitchJobId": "job-2", "mediaAssets": [_asset("second")]})
    assert r1.status_code == 201 and r2.status_code == 201
    await _assert_every_photo_on_its_own_point(mock_db, {"first": ROOM_A, "second": ROOM_A})


@pytest.mark.asyncio
async def test_stitch_placeholder_then_completed_replay_is_one_capture_and_remapped_capture_still_gets_its_panorama(
    client, mock_db,
):
    await _seed_pins(mock_db)
    pending = {"processingStatus": "processing", "stitchJobId": "job-A"}
    # Tablet 1: placeholder while the stitch runs
    r1 = await client.post("/api/v1/captures", headers=_hdr(), json={
        "id": "c60", "roomId": ROOM_A, "stitchJobId": "job-A", "mediaAssets": [pending]})
    assert r1.status_code == 201 and r1.json()["data"]["id"] == "c60"
    # Tablet 2 collides on the id while its own stitch is running: kept in full, under a new id
    pending_b = {"processingStatus": "processing", "stitchJobId": "job-B"}
    r2 = await client.post("/api/v1/captures", headers=_hdr(), json={
        "id": "c60", "roomId": ROOM_B, "stitchJobId": "job-B", "mediaAssets": [pending_b]})
    new_id = r2.json()["data"]["id"]
    assert r2.status_code == 201 and new_id != "c60"
    # The stitch service finishes job-B: it finds the capture by stitchJobId, not by the (remapped) id
    await mock_db.captures.update_one(
        {"stitchJobId": "job-B"},
        {"$set": {"original_url": "/media/x/b-done.jpg", "processedPanoramaUrl": "/media/x/b-done.jpg",
                  "public_id": "b-done", "processingStatus": "completed"}},
    )
    assert (await mock_db.captures.find_one({"_id": new_id}))["public_id"] == "b-done"
    assert (await mock_db.captures.find_one({"_id": "c60"})).get("public_id") in (None, "")
    # Tablet 1's late replay now carries the finished asset for ITS job: same capture, not a new one
    done_a = {**_asset("a-done"), "stitchJobId": "job-A"}
    r3 = await client.post("/api/v1/captures", headers=_hdr(), json={
        "id": "c60", "roomId": ROOM_A, "stitchJobId": "job-A", "mediaAssets": [done_a]})
    assert r3.status_code == 201 and r3.json()["data"]["id"] == "c60"
    assert await mock_db.captures.count_documents({"roomId": ROOM_A}) == 1
    assert await mock_db.captures.count_documents({"roomId": ROOM_B}) == 1


@pytest.mark.asyncio
async def test_pin_update_does_not_newly_link_a_photo_stored_for_another_room(client, mock_db):
    await _seed_pins(mock_db)
    assert (await _create(client, "c300", ROOM_A, "photo-a")).status_code == 201

    resp = await client.put("/api/v1/pins/pin-b", headers=_hdr(), json={"captureIds": ["c300"]})
    assert resp.status_code == 200
    pin_b = await mock_db.capture_pins.find_one({"_id": "pin-b"})
    assert "c300" not in (pin_b.get("captureIds") or [])
    assert await mock_db.captures.find_one({"_id": "c300"})     # the photo itself is untouched


@pytest.mark.asyncio
async def test_pin_update_still_links_a_photo_that_is_not_stored_yet_and_one_of_its_own_room(client, mock_db):
    await _seed_pins(mock_db)
    assert (await _create(client, "c400", ROOM_A, "photo-a")).status_code == 201

    resp = await client.put("/api/v1/pins/pin-a", headers=_hdr(), json={"captureIds": ["c400", "c-not-yet"]})
    assert resp.status_code == 200
    pin_a = await mock_db.capture_pins.find_one({"_id": "pin-a"})
    assert "c400" in pin_a["captureIds"] and "c-not-yet" in pin_a["captureIds"]
