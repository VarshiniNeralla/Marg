"""Reviews tab: what a manager writes and draws on a tour photo is readable, unchanged, by admins and the engineer."""
import pytest
from bson import ObjectId

from tests.conftest import ORG_ID, _make_user_doc, auth_headers, make_access_token

LIST = "/api/v1/review-notes"

# A drawing in 360-photo coordinates (degrees): it must come back exactly as it was saved.
SPHERE = {
    "space": "sphere",
    "focus": [42.5, -10.25],
    "shapes": [
        {"kind": "rect", "color": "#ef4444", "points": [[40.0, -12.0], [45.0, -12.0], [45.0, -8.5], [40.0, -8.5], [40.0, -12.0]]},
        {"kind": "arrow", "color": "#f59e0b", "points": [[10.5, 3.25], [20.75, -4.5]]},
    ],
}


async def _user(mock_db, role, email, name):
    uid = str(ObjectId())
    await mock_db.users.insert_one(_make_user_doc(uid, ORG_ID, role=role, email=email, name=name))
    if role == "manager":  # a manager only reaches the project an admin assigned to them (tours below are in "p1")
        await mock_db.user_projects.insert_one({
            "org_id": ObjectId(ORG_ID) if ObjectId.is_valid(ORG_ID) else ORG_ID, "user_id": ObjectId(uid),
            "project_id": "p1", "project_role": "contributor", "is_active": True,
        })
    return uid, auth_headers(make_access_token(uid, ORG_ID, role=role))


async def _tour(mock_db, tid, owner, room="Master Bedroom"):
    await mock_db.tours.insert_one({
        "_id": tid, "id": tid, "orgId": ORG_ID, "projectId": "p1", "roomName": room, "projectName": "Apas", "towerName": "Tower 1",
        "floorLabel": "Floor 3", "uploadedByUserId": owner, "status": "published",
    })


async def _note(client, headers, tour_id, text="Windows not yet installed", annotation=None, capture="cap1"):
    resp = await client.post(
        f"/api/v1/tours/{tour_id}/review-notes", headers=headers,
        json={"captureId": capture, "text": text, "annotation": annotation},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


async def _list(client, headers, **params):
    resp = await client.get(LIST, headers=headers, params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]


class TestReviewRemarks:
    @pytest.mark.asyncio
    async def test_admin_and_the_owning_engineer_see_the_managers_remarks_and_drawings_exactly_as_saved(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        fe_id, fe = await _user(mock_db, "field_engineer", "fe@t.com", "Field Eng")
        await _tour(mock_db, "t1", fe_id)
        await mock_db.captures.insert_one({"_id": "cap1", "id": "cap1", "orgId": ORG_ID, "capturedAt": "2026-11-21T11:44:00Z"})
        saved = await _note(client, mgr, "t1", "Crack above the window", SPHERE)

        for who in (admin, fe, mgr):
            data = await _list(client, who)
            assert data["total"] == 1 and data["counts"] == {"all": 1, "open": 1, "resolved": 0}
            item = data["items"][0]
            assert item["id"] == saved["id"] and item["text"] == "Crack above the window"
            assert item["createdByName"] == "Krishna" and item["resolved"] is False
            # The drawing is where the manager put it: same space, same focus, same points.
            assert item["annotation"]["space"] == "sphere"
            assert item["annotation"]["focus"] == [42.5, -10.25]
            assert item["annotation"]["shapes"] == SPHERE["shapes"]
            assert item["shapeCount"] == 2
            assert item["tour"] == {"id": "t1", "roomName": "Master Bedroom", "towerName": "Tower 1", "projectName": "Apas", "floorLabel": "Floor 3"}
            assert item["captureId"] == "cap1" and item["capturedAt"] == "2026-11-21T11:44:00Z"

    @pytest.mark.asyncio
    async def test_an_engineer_does_not_see_remarks_on_someone_elses_tour(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        me_id, me = await _user(mock_db, "field_engineer", "me@t.com", "Me")
        other_id, _ = await _user(mock_db, "field_engineer", "o@t.com", "Other")
        await _tour(mock_db, "mine", me_id, room="Kitchen")
        await _tour(mock_db, "theirs", other_id, room="Balcony")
        await _note(client, mgr, "mine", "Tiles missing")
        await _note(client, mgr, "theirs", "Railing missing")
        data = await _list(client, me)
        assert [i["text"] for i in data["items"]] == ["Tiles missing"]
        assert data["counts"]["all"] == 1

    @pytest.mark.asyncio
    async def test_resolved_filter_counts_and_pages(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        await _tour(mock_db, "t1", "someone")
        ids = [(await _note(client, mgr, "t1", f"Note {i}"))["id"] for i in range(5)]
        assert (await client.put(f"/api/v1/review-notes/{ids[0]}", headers=mgr, json={"resolved": True})).status_code == 200
        assert (await _list(client, admin))["counts"] == {"all": 5, "open": 4, "resolved": 1}
        assert (await _list(client, admin, status="resolved"))["total"] == 1
        open_page = await _list(client, admin, status="open", pageSize=3)
        assert open_page["total"] == 4 and open_page["pages"] == 2 and len(open_page["items"]) == 3
        assert len((await _list(client, admin, status="open", pageSize=3, page=2))["items"]) == 1
        assert (await _list(client, admin, status="open", pageSize=3, page=9))["page"] == 2  # out of range -> last page

    @pytest.mark.asyncio
    async def test_the_list_is_read_only_and_leaves_the_tour_alone(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        await _tour(mock_db, "t1", "someone")
        await _note(client, mgr, "t1")
        before = await mock_db.tours.find_one({"_id": "t1"})
        await _list(client, admin)
        assert await mock_db.tours.find_one({"_id": "t1"}) == before
        # An admin reads remarks but cannot write or change them.
        assert (await client.post("/api/v1/tours/t1/review-notes", headers=admin, json={"captureId": "cap1", "text": "x"})).status_code == 403

    @pytest.mark.asyncio
    async def test_another_organisations_remarks_never_appear(self, client, mock_db):
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        await mock_db.tours.insert_one({"_id": "tx", "id": "tx", "orgId": "other-org", "roomName": "Foreign"})
        await mock_db.review_notes.insert_one({"orgId": "other-org", "tourId": "tx", "captureId": "c", "text": "secret", "annotation": None, "resolved": False, "createdAt": "2026-11-01T00:00:00Z"})
        assert (await _list(client, admin))["total"] == 0


class TestManagerChangesNotesAfterAdding:
    @pytest.mark.asyncio
    async def test_manager_can_delete_a_note_and_its_drawing_after_adding_it(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        await _tour(mock_db, "t1", "someone")
        note = await _note(client, mgr, "t1", "Crack above the window", SPHERE)
        assert (await _list(client, admin))["total"] == 1
        resp = await client.delete(f"/api/v1/review-notes/{note['id']}", headers=mgr)
        assert resp.status_code == 200
        assert (await _list(client, admin))["total"] == 0
        assert await mock_db.review_notes.count_documents({}) == 0
        # the tour itself is untouched
        assert await mock_db.tours.find_one({"_id": "t1"}) is not None

    @pytest.mark.asyncio
    async def test_manager_can_remove_just_the_drawing_and_keep_the_comment(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        await _tour(mock_db, "t1", "someone")
        note = await _note(client, mgr, "t1", "Crack above the window", SPHERE)
        resp = await client.put(f"/api/v1/review-notes/{note['id']}", headers=mgr, json={"removeAnnotation": True})
        assert resp.status_code == 200
        data = resp.json()["data"]
        assert data["annotation"] is None and data["text"] == "Crack above the window"
        stored = await mock_db.review_notes.find_one({})
        assert stored["annotation"] is None and stored["text"] == "Crack above the window"

    @pytest.mark.asyncio
    async def test_removing_the_drawing_from_a_note_with_no_comment_is_refused(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        await _tour(mock_db, "t1", "someone")
        note = await _note(client, mgr, "t1", "", SPHERE)  # a drawing on its own
        resp = await client.put(f"/api/v1/review-notes/{note['id']}", headers=mgr, json={"removeAnnotation": True})
        assert resp.status_code == 422 or resp.status_code == 400
        assert (await mock_db.review_notes.find_one({}))["annotation"] is not None  # nothing was lost

    @pytest.mark.asyncio
    async def test_manager_can_edit_the_comment_but_not_blank_a_plain_note(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        await _tour(mock_db, "t1", "someone")
        plain = await _note(client, mgr, "t1", "Tiles missing")
        drawn = await _note(client, mgr, "t1", "Crack", SPHERE, capture="cap2")
        ok = await client.put(f"/api/v1/review-notes/{plain['id']}", headers=mgr, json={"text": "Tiles missing in the corner"})
        assert ok.status_code == 200 and ok.json()["data"]["text"] == "Tiles missing in the corner"
        assert (await client.put(f"/api/v1/review-notes/{plain['id']}", headers=mgr, json={"text": "  "})).status_code in (400, 422)
        # a drawing keeps its note valid even when the words are cleared
        cleared = await client.put(f"/api/v1/review-notes/{drawn['id']}", headers=mgr, json={"text": ""})
        assert cleared.status_code == 200 and cleared.json()["data"]["annotation"]["shapes"] == SPHERE["shapes"]

    @pytest.mark.asyncio
    async def test_only_managers_change_or_delete_notes(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        fe_id, fe = await _user(mock_db, "field_engineer", "fe@t.com", "Field Eng")
        await _tour(mock_db, "t1", fe_id)
        note = await _note(client, mgr, "t1", "Crack", SPHERE)
        for who in (admin, fe):
            assert (await client.put(f"/api/v1/review-notes/{note['id']}", headers=who, json={"removeAnnotation": True})).status_code == 403
            assert (await client.delete(f"/api/v1/review-notes/{note['id']}", headers=who)).status_code == 403
        assert (await mock_db.review_notes.find_one({}))["annotation"] is not None


IMAGE_FRAME = {
    "space": "sphere",
    "frame": "image",
    "focus": [0.42, 0.55],
    "shapes": [{"kind": "rect", "color": "#ef4444", "points": [[0.40, 0.50], [0.46, 0.50], [0.46, 0.60], [0.40, 0.60], [0.40, 0.50]]}],
}


class TestDrawingsStayOnTheSameSpotOfThePhoto:
    @pytest.mark.asyncio
    async def test_a_drawing_saved_on_the_picture_is_read_back_identically_by_every_role(self, client, mock_db):
        _, mgr = await _user(mock_db, "manager", "m@t.com", "Krishna")
        _, admin = await _user(mock_db, "admin", "a@t.com", "Admin")
        fe_id, fe = await _user(mock_db, "field_engineer", "fe@t.com", "Field Eng")
        await _tour(mock_db, "t1", fe_id)
        await _note(client, mgr, "t1", "Window not yet installed", IMAGE_FRAME)
        for who in (mgr, admin, fe):
            item = (await _list(client, who))["items"][0]
            assert item["annotation"]["frame"] == "image"
            assert item["annotation"]["focus"] == [0.42, 0.55]
            assert item["annotation"]["shapes"] == IMAGE_FRAME["shapes"]
        # the per-tour list (what the tour viewer loads) carries the same frame
        rows = (await client.get("/api/v1/tours/t1/review-notes", headers=admin)).json()["data"]
        assert rows[0]["annotation"]["frame"] == "image" and rows[0]["annotation"]["shapes"] == IMAGE_FRAME["shapes"]
