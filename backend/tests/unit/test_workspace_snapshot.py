"""Fast snapshot output: identical to the old one, totals that match the records, and project-only loading."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi.encoders import jsonable_encoder
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ForbiddenException
from app.services import workspace_snapshot as ws
from app.services.media_access import refresh_media_urls_in


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    monkeypatch.setattr(wf, "_schedule_orphan_heal", lambda *a: None)


def _ctx(role="admin"):
    return SimpleNamespace(org_id="o1", user_id="u1", role=role)


@pytest.mark.parametrize("auth", [True, False])
def test_render_signs_exactly_like_the_old_path(monkeypatch, auth):
    from app.services import media_access
    settings = SimpleNamespace(MEDIA_REQUIRE_AUTH=auth, MEDIA_URL_TTL_SECONDS=3600, JWT_SECRET="s" * 40)
    monkeypatch.setattr(media_access, "get_settings", lambda: settings)
    monkeypatch.setattr(ws, "get_settings", lambda: settings)
    monkeypatch.setattr(media_access.time, "time", lambda: 1_800_000_000)
    data = {
        "plain": "/media/a/b.webp", "stale": "/media/a/b.webp?exp=1&sig=zz", "abs": "https://x.test/media/c d.jpg?exp=1",
        "other": "https://res.cloudinary.com/media/x.png", "text": 'see "/media/a.jpg" and "/media/b.jpg"',
        "quoted": '/media/a"b.jpg', "slash": "/media/a\\b.jpg", "space": " /media/a.jpg", "frag": "/media/a.pdf#page=2",
        "uni": "/media/फ्लैट/é.jpg", "nested": [{"u": "/media/a/b.webp"}, None, 1.5, True], "not": "media/a.jpg",
        "/media/key.jpg": "v", "when": datetime(2026, 1, 2, 3, 4, tzinfo=timezone.utc), "empty": "",
    }
    expected = jsonable_encoder({"success": True, "data": refresh_media_urls_in(data)})
    assert json.loads(ws.render(data)) == expected


def test_totals_count_visits_by_the_callers_own_days():
    caps = [
        {"projectId": "p1", "towerName": "T1", "floorLabel": "Floor 1", "capturedAt": "2026-05-01T18:00:00Z"},
        {"projectId": "p1", "towerName": "T1", "floorLabel": "Floor 1", "capturedAt": "2026-05-01T19:00:00"},   # next day in India
        {"projectId": "p1", "towerName": "T1", "floorLabel": "Floor 1", "capturedAt": "", "uploadedAt": "Just now"},
        {"projectId": "p2", "towerName": "", "floorLabel": None, "uploadedAt": "2026-05-09T00:00:00Z"},
    ]
    now = ws.time_ms("2026-05-10T00:00:00Z")
    s = ws.workspace_stats(caps, [{"floorId": "f1"}, {"floorId": "gone"}], [{"projectId": "p1"}], {"f1": "p1"},
                           {"p1": "Renamed"}, tz_offset_minutes=330, now_ms=now)
    row = s["capturedFloors"][0]
    assert (row["captureCount"], row["visitCount"], row["projectName"]) == (3, 2, "Renamed")
    assert row["lastVisitMs"] - row["firstVisitMs"] == 3_600_000
    assert s["capturedFloors"][1]["towerName"] == "Unassigned"
    assert s["projects"]["p1"] == {"captures": 3, "capturesLast7Days": 0, "inReview": 0, "processed": 0, "galleryCards": 3,
                                       "rooms": 1, "pins": 1}
    assert s["projects"]["p2"]["capturesLast7Days"] == 1


def test_id_suffix_matches_the_client_rule():
    assert [ws.id_suffix(v) for v in ("pin12", "c-ab9-40", "x", None, "p" + "9" * 20)] == [12, 40, 0, 0, 0]


def test_gallery_cards_are_one_per_point_plus_photos_on_no_point():
    caps = [{"_id": i, "projectId": "p"} for i in ("v1", "v2", "loose")]
    s = ws.workspace_stats(caps, [], [{"projectId": "p", "captureIds": ["v1", "v2"]}], {}, {})
    assert s["projects"]["p"]["captures"] == 3 and s["projects"]["p"]["galleryCards"] == 2


def test_second_spellings_are_left_out_only_when_they_say_the_same():
    asset = {"thumbnailUrl": "/media/t", "thumbnail_url": "/media/t", "originalUrl": "/media/a", "original_url": "/media/b"}
    doc = {"id": "c", "mediaAssets": [asset], "media_assets": [dict(asset)], "fileUrl": None, "file_url": None, "raw_pdf_url": "x"}
    assert ws.without_twins(doc) == {
        "id": "c", "fileUrl": None, "raw_pdf_url": "x",
        "mediaAssets": [{"thumbnailUrl": "/media/t", "originalUrl": "/media/a", "original_url": "/media/b"}]}


async def _seed():
    db = AsyncMongoMockClient()["ws"]
    for p in ("a", "b"):
        o = {"orgId": "o1"}
        await db.projects.insert_one({"_id": p, "name": p.upper(), **o})
        await db.towers.insert_one({"_id": f"t{p}", "projectId": p, **o})
        await db.floors.insert_one({"_id": f"f{p}", "towerId": f"t{p}", **o})
        await db.flats.insert_one({"_id": f"fl{p}", "floorId": f"f{p}", **o})
        await db.rooms.insert_one({"_id": f"r{p}", "floorId": f"f{p}", "flatId": f"fl{p}", **o})
        await db.capture_pins.insert_one({"_id": f"pin{p}7", "projectId": p, "floorId": f"f{p}", **o})
        await db.captures.insert_one({"_id": f"c{p}", "projectId": p, "roomId": f"r{p}", **o})
        await db.captures.insert_one({"_id": f"old{p}90", "roomId": f"r{p}", **o})   # older capture without a project
        await db.tours.insert_one({"_id": f"w{p}", "projectId": p, "steps": [{"pinId": "x"}], "status": "published",
                                   "floorPlanId": f"fp{p}", **o})
        await db.floor_plans.insert_one({"_id": f"fp{p}", "projectId": p, "floorId": f"f{p}", **o})
    await db.captures.insert_one({"_id": "foreign", "projectId": "a", "orgId": "o2"})
    return db


@pytest.mark.asyncio
async def test_core_has_totals_but_no_records_and_projects_add_up_to_everything():
    db = await _seed()
    core = json.loads((await wf.workflow_snapshot(_ctx(), db, scope="core")).body)["data"]
    assert not {"rooms", "captures", "capturePins", "floorPlans"} & core.keys()
    assert "steps" not in core["tours"][0] and core["tours"][0]["stepsOmitted"] is True
    assert core["stats"]["maxIdSuffix"] == 90 and core["stats"]["projects"]["a"]["pins"] == 1
    await db.tours.insert_one({"_id": "bare", "projectId": "a", "steps": [{"pinId": "y"}], "orgId": "o1"})
    core = json.loads((await wf.workflow_snapshot(_ctx(), db, scope="core")).body)["data"]
    bare = next(t for t in core["tours"] if t["id"] == "bare")     # no floor plan: its steps decide if it is listed
    assert bare["steps"] and "stepsOmitted" not in bare
    full = json.loads((await wf.workflow_snapshot(_ctx(), db)).body)["data"]
    parts = [json.loads((await wf.workflow_snapshot(_ctx(), db, scope="project", project_id=p)).body)["data"] for p in ("a", "b")]
    for key in ("rooms", "captures", "capturePins", "floorPlans", "tours"):
        together = sorted((r for part in parts for r in part[key]), key=lambda r: r["id"])
        assert together == sorted(full[key], key=lambda r: r["id"]), key
    for key in ("projects", "towers", "floors", "flats"):
        assert core[key] == full[key]


@pytest.mark.asyncio
async def test_a_manager_cannot_load_or_count_another_project(monkeypatch):
    db = await _seed()

    async def only_a(_db, _ctx):
        return ["a"]
    monkeypatch.setattr(wf, "_manager_project_ids", only_a)
    other = json.loads((await wf.workflow_snapshot(_ctx("manager"), db, scope="project", project_id="b")).body)["data"]
    assert all(other[k] == [] for k in ("rooms", "captures", "capturePins", "floorPlans", "tours"))
    core = json.loads((await wf.workflow_snapshot(_ctx("manager"), db, scope="core")).body)["data"]
    assert [p["id"] for p in core["projects"]] == ["a"] and [t["id"] for t in core["tours"]] == ["wa"]
    assert set(core["stats"]["projects"]) <= {"a", ""}
    light = json.loads((await wf.workflow_snapshot(_ctx("manager"), db, scope="analytics")).body)["data"]
    assert {r["id"] for r in light["capturePins"]} == {"pina7"} and "cb" not in {c["id"] for c in light["captures"]}
    assert core["stats"]["maxIdSuffix"] == 90   # ids stay unique across projects the manager cannot see


@pytest.mark.asyncio
async def test_engineers_keep_the_complete_snapshot():
    db = await _seed()
    with pytest.raises(ForbiddenException):
        await wf.workflow_snapshot(_ctx("field_engineer"), db, scope="core")
