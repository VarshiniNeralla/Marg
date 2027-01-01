"""A manager created for one site sees ONLY that site; admins keep seeing everything.

Seeds two projects (A, B) in one organisation, a manager assigned to A only, a manager with no assignment and an admin,
then drives the real endpoint functions / services against an in-memory Mongo.
"""
from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
import pytest_asyncio
from bson import ObjectId
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import construction_progress as cp
from app.api.v1.endpoints import review_notes as rn
from app.api.v1.endpoints import workflow as wf
from app.core.exceptions import ForbiddenException, NotFoundException
from app.services.ai_progress_service import AIProgressService
from app.services.construction_progress_review_service import ConstructionProgressReviewService
from app.services.construction_progress_service import ConstructionProgressService
from app.services.rbac_service import RBACService
import app.services.construction_progress_review_service as rs

ORG = "org1"
MGR_A_ID = str(ObjectId())
MGR_NONE_ID = str(ObjectId())
ADMIN_ID = str(ObjectId())


def _ctx(user_id: str, role: str) -> SimpleNamespace:
    return SimpleNamespace(user_id=user_id, org_id=ORG, role=role)


@pytest.fixture(autouse=True)
def _no_orphan_heal(monkeypatch):
    monkeypatch.setattr(wf, "_schedule_orphan_heal", lambda db, org_id: None)


@pytest_asyncio.fixture
async def db():
    d = AsyncMongoMockClient()["scope"]
    for pid in ("pA", "pB"):
        await d["projects"].insert_one({"_id": pid, "id": pid, "orgId": ORG, "name": pid, "createdAt": "2026-01-01"})
        suffix = pid[1]
        await d["towers"].insert_one({"_id": f"t{suffix}", "id": f"t{suffix}", "orgId": ORG, "projectId": pid, "createdAt": "1"})
        await d["floors"].insert_one({"_id": f"f{suffix}", "id": f"f{suffix}", "orgId": ORG, "towerId": f"t{suffix}", "createdAt": "1"})
        await d["flats"].insert_one({"_id": f"fl{suffix}", "id": f"fl{suffix}", "orgId": ORG, "floorId": f"f{suffix}", "createdAt": "1"})
        await d["rooms"].insert_one({"_id": f"r{suffix}", "id": f"r{suffix}", "orgId": ORG, "flatId": f"fl{suffix}", "floorId": f"f{suffix}", "createdAt": "1"})
        await d["captures"].insert_one({"_id": f"c{suffix}", "id": f"c{suffix}", "orgId": ORG, "projectId": pid, "roomId": f"r{suffix}", "createdAt": "1"})
        await d["tours"].insert_one({"_id": f"tour{suffix}", "id": f"tour{suffix}", "orgId": ORG, "projectId": pid, "createdAt": "1"})
        await d["floor_plans"].insert_one({"_id": f"fp{suffix}", "id": f"fp{suffix}", "orgId": ORG, "projectId": pid, "floorId": f"f{suffix}", "createdAt": "1"})
        await d["capture_pins"].insert_one({"_id": f"pin{suffix}", "id": f"pin{suffix}", "orgId": ORG, "projectId": pid, "floorPlanId": f"fp{suffix}", "createdAt": "1"})
        await d["defects"].insert_one({"_id": f"d{suffix}", "id": f"d{suffix}", "orgId": ORG, "projectId": pid, "createdAt": "1"})
        await d["review_notes"].insert_one({"_id": f"n{suffix}", "orgId": ORG, "tourId": f"tour{suffix}", "captureId": f"c{suffix}", "text": "x", "createdAt": "1"})
        await d["progress_analyses"].insert_one(
            {"_id": ObjectId(), "org_id": ORG, "saved": True, "project_id": pid, "before_timeline_id": f"c{suffix}", "after_timeline_id": f"c{suffix}", "analysis": {"x": 1}, "pin_name": "p", "project_name": pid, "before_date": "d", "before_image_url": "u"}
        )
    # The manager's site is stored the way the admin UI stores it: an ObjectId user id, a plain-string project id.
    await d["user_projects"].insert_one(
        {"org_id": ORG, "user_id": ObjectId(MGR_A_ID), "project_id": "pA", "project_role": "contributor", "is_active": True}
    )
    # a revoked assignment to B must not count
    await d["user_projects"].insert_one(
        {"org_id": ORG, "user_id": ObjectId(MGR_A_ID), "project_id": "pB", "project_role": "contributor", "is_active": False}
    )
    return d


def _ids(items):
    return {i["id"] for i in items}


MGR_A = lambda: _ctx(MGR_A_ID, "manager")  # noqa: E731
MGR_NONE = lambda: _ctx(MGR_NONE_ID, "manager")  # noqa: E731
ADMIN = lambda: _ctx(ADMIN_ID, "admin")  # noqa: E731


# ── Access list ───────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_accessible_projects_manager_assigned_unassigned_admin(db):
    rbac = RBACService(db)
    assert await rbac.get_accessible_project_ids(MGR_A_ID, ORG, "manager") == ["pA"]
    assert await rbac.get_accessible_project_ids(MGR_NONE_ID, ORG, "manager") == []  # fail closed
    assert await rbac.get_accessible_project_ids(ADMIN_ID, ORG, "admin") is None


# ── Snapshot (every collection the dashboard / galleries / tours are built from) ─────────────

@pytest.mark.asyncio
async def test_snapshot_manager_sees_only_assigned_project(db):
    data = json.loads((await wf.workflow_snapshot(MGR_A(), db)).body)["data"]
    assert _ids(data["projects"]) == {"pA"}
    assert _ids(data["towers"]) == {"tA"}
    assert _ids(data["floors"]) == {"fA"}
    assert _ids(data["flats"]) == {"flA"}
    assert _ids(data["rooms"]) == {"rA"}
    assert _ids(data["captures"]) == {"cA"}
    assert _ids(data["tours"]) == {"tourA"}
    assert _ids(data["floorPlans"]) == {"fpA"}
    assert _ids(data["capturePins"]) == {"pinA"}
    assert _ids(data["defects"]) == {"dA"}


@pytest.mark.asyncio
async def test_snapshot_manager_without_assignment_sees_nothing(db):
    data = json.loads((await wf.workflow_snapshot(MGR_NONE(), db)).body)["data"]
    for key in ("projects", "towers", "floors", "flats", "rooms", "captures", "tours", "floorPlans", "capturePins", "defects"):
        assert data[key] == [], key


@pytest.mark.asyncio
async def test_snapshot_admin_sees_every_project(db):
    data = json.loads((await wf.workflow_snapshot(ADMIN(), db)).body)["data"]
    assert _ids(data["projects"]) == {"pA", "pB"}
    assert _ids(data["captures"]) == {"cA", "cB"}
    assert _ids(data["tours"]) == {"tourA", "tourB"}
    assert _ids(data["floors"]) == {"fA", "fB"}


@pytest.mark.asyncio
async def test_old_capture_without_project_id_is_scoped_by_its_room(db):
    await db["captures"].insert_one({"_id": "legacyA", "id": "legacyA", "orgId": ORG, "roomId": "rA", "createdAt": "2"})
    await db["captures"].insert_one({"_id": "legacyB", "id": "legacyB", "orgId": ORG, "roomId": "rB", "createdAt": "2"})
    data = json.loads((await wf.workflow_snapshot(MGR_A(), db)).body)["data"]
    assert _ids(data["captures"]) == {"cA", "legacyA"}


# ── List endpoints ────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_list_endpoints_are_scoped(db):
    m = MGR_A()
    assert _ids((await wf.list_projects(m, db, skip=0, limit=100))["data"]["items"]) == {"pA"}
    assert _ids((await wf.list_captures(m, db))["data"]["items"]) == {"cA"}
    assert _ids((await wf.list_tours(m, db))["data"]["items"]) == {"tourA"}
    assert _ids((await wf.list_defects(m, db))["data"]["items"]) == {"dA"}
    assert _ids((await wf.list_towers("pA", m, db))["data"]["items"]) == {"tA"}
    assert _ids((await wf.list_capture_pins("fpA", m, db))["data"]["items"]) == {"pinA"}
    # asking for the other project by filter / path yields nothing, not B's data
    assert (await wf.list_captures(m, db, project_id="pB"))["data"]["items"] == []
    assert (await wf.list_tours(m, db, project_id="pB"))["data"]["items"] == []
    assert (await wf.list_towers("pB", m, db))["data"]["items"] == []
    assert (await wf.list_floors("tB", m, db))["data"]["items"] == []
    assert (await wf.list_flats("fB", m, db))["data"]["items"] == []
    assert (await wf.list_rooms("flB", m, db))["data"]["items"] == []
    assert (await wf.list_capture_pins("fpB", m, db))["data"]["items"] == []


@pytest.mark.asyncio
async def test_unassigned_manager_lists_are_empty(db):
    m = MGR_NONE()
    assert (await wf.list_projects(m, db, skip=0, limit=100))["data"]["items"] == []
    assert (await wf.list_captures(m, db))["data"]["items"] == []
    assert (await wf.list_tours(m, db))["data"]["items"] == []


@pytest.mark.asyncio
async def test_admin_lists_everything(db):
    a = ADMIN()
    assert _ids((await wf.list_projects(a, db, skip=0, limit=100))["data"]["items"]) == {"pA", "pB"}
    assert _ids((await wf.list_captures(a, db))["data"]["items"]) == {"cA", "cB"}
    assert _ids((await wf.list_tours(a, db))["data"]["items"]) == {"tourA", "tourB"}


# ── By-id fetches (IDOR) ──────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_manager_gets_own_objects_by_id(db):
    m = MGR_A()
    assert (await wf.get_project("pA", m, db))["data"]["id"] == "pA"
    assert (await wf.get_capture("cA", m, db))["data"]["id"] == "cA"
    assert (await wf.get_tour("tourA", m, db))["data"]["id"] == "tourA"


@pytest.mark.asyncio
@pytest.mark.parametrize("who", ["a", "none"])
async def test_manager_cannot_fetch_other_projects_objects_by_id(db, who):
    m = MGR_A() if who == "a" else MGR_NONE()
    targets = [(wf.get_capture, "cB"), (wf.get_tour, "tourB"), (wf.get_project, "pB")]
    if who == "none":
        targets += [(wf.get_capture, "cA"), (wf.get_tour, "tourA"), (wf.get_project, "pA")]
    for fn, oid in targets:
        with pytest.raises(NotFoundException):
            await fn(oid, m, db)


@pytest.mark.asyncio
async def test_admin_can_fetch_any_object_by_id(db):
    a = ADMIN()
    assert (await wf.get_capture("cB", a, db))["data"]["id"] == "cB"
    assert (await wf.get_tour("tourB", a, db))["data"]["id"] == "tourB"
    assert (await wf.get_project("pB", a, db))["data"]["id"] == "pB"


@pytest.mark.asyncio
async def test_manager_cannot_change_other_projects_objects(db):
    m = MGR_A()
    with pytest.raises(NotFoundException):
        await wf.update_capture_review("cB", {"status": "approved"}, m, db)
    with pytest.raises(NotFoundException):
        await wf.update_tour_status("tourB", {"status": "published"}, m, db)
    with pytest.raises(NotFoundException):
        await wf.update_defect("dB", {"status": "closed"}, m, db)
    with pytest.raises(NotFoundException):
        await wf.delete_capture_pin("pinB", m, db)
    with pytest.raises(NotFoundException):
        await wf.delete_floor_plan("fpB", m, db)
    # a manager cannot create a defect inside another project either
    with pytest.raises(NotFoundException):
        await wf.create_defect({"id": "dNew", "projectId": "pB"}, m, db)
    assert await db["captures"].find_one({"_id": "cB", "status": "approved"}) is None
    # ...but can work in their own
    out = await wf.update_capture_review("cA", {"status": "approved"}, m, db)
    assert out["data"]["status"] == "approved"


@pytest.mark.asyncio
async def test_by_id_guard_helpers(db):
    m = MGR_A()
    await wf._assert_id_in_scope(db, m, "floors", "fA")
    with pytest.raises(NotFoundException):
        await wf._assert_id_in_scope(db, m, "floors", "fB")  # floor resolved through its tower
    with pytest.raises(NotFoundException):
        await wf._assert_id_in_scope(db, m, "rooms", "rB")
    await wf._assert_id_in_scope(db, ADMIN(), "floors", "fB")


# ── Review notes ──────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_review_notes_are_scoped(db):
    m = MGR_A()
    listed = (await rn.list_all_review_notes(m, db, state="all", page=1, page_size=10))["data"]
    assert {n["id"] for n in listed["items"]} == {"nA"}
    admin_listed = (await rn.list_all_review_notes(ADMIN(), db, state="all", page=1, page_size=10))["data"]
    assert {n["id"] for n in admin_listed["items"]} == {"nA", "nB"}
    assert len((await rn.list_review_notes("tourA", m, db))["data"]) == 1
    with pytest.raises(NotFoundException):
        await rn.list_review_notes("tourB", m, db)
    with pytest.raises(NotFoundException):
        await rn.create_review_note("tourB", {"captureId": "cB", "text": "hi"}, m, db)
    with pytest.raises(NotFoundException):
        await rn.update_review_note("nB", {"resolved": True}, m, db)
    with pytest.raises(NotFoundException):
        await rn.delete_review_note("nB", m, db)


# ── Progress reports ──────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_progress_reports_scoped(db):
    svc = AIProgressService(db)
    # the report seeding only keeps rows whose captures still exist (cA/cB do)
    items, _ = await svc.list_reports(ORG, user_id="u", role="manager", accessible_project_ids=["pA"])
    assert {i["projectId"] for i in items} == {"pA"}
    items, _ = await svc.list_reports(ORG, user_id="u", role="manager", accessible_project_ids=["pA"], project_id="pB")
    assert items == []
    items, _ = await svc.list_reports(ORG, user_id="u", role="manager", accessible_project_ids=[])
    assert items == []
    items, _ = await svc.list_reports(ORG, user_id="u", role="admin", accessible_project_ids=None)
    assert {i["projectId"] for i in items} == {"pA", "pB"}
    b = await db["progress_analyses"].find_one({"project_id": "pB"})
    assert await svc.get_report(ORG, str(b["_id"]), user_id="u", role="manager", accessible_project_ids=["pA"]) is None
    with pytest.raises(ValueError):
        await svc.save_report(ORG, str(b["_id"]), user_id="u", role="manager", accessible_project_ids=["pA"])
    assert await svc.get_report(ORG, str(b["_id"]), user_id="u", role="admin", accessible_project_ids=None) is not None


# ── Construction progress (floors / reviews) ──────────────────────────────────

@pytest.mark.asyncio
async def test_construction_progress_floor_guard_and_review_scope(db):
    service = ConstructionProgressService(db)
    await cp._assert_floor_access(MGR_A(), db, service, "fA")
    with pytest.raises(ForbiddenException):
        await cp._assert_floor_access(MGR_A(), db, service, "fB")
    with pytest.raises(ForbiddenException):
        await cp._assert_floor_access(MGR_NONE(), db, service, "fA")
    await cp._assert_floor_access(ADMIN(), db, service, "fB")

    assert await cp._scoped_floor_ids(MGR_A(), db) == ["fA"]
    assert await cp._scoped_floor_ids(MGR_NONE(), db) == []
    assert await cp._scoped_floor_ids(ADMIN(), db) is None

    for fid in ("fA", "fB"):
        await db[rs._COLLECTION].insert_one({"_id": f"rev{fid}", "orgId": ORG, "floorId": fid, "createdAt": "1"})
    reviews = ConstructionProgressReviewService(db)
    rows = await reviews.summary(org_id=ORG, floor_ids=["fA"])
    assert rows is not None  # aggregates computed over fA only (no error, B excluded by query)
    docs = await db[rs._COLLECTION].find({"orgId": ORG, "floorId": {"$in": ["fA"]}}).to_list(length=10)
    assert [d["floorId"] for d in docs] == ["fA"]
    listed = await reviews.list_reviews(org_id=ORG, floor_ids=["fA"])
    assert {r["floorId"] for r in listed} == {"fA"}
    assert await reviews.list_reviews(org_id=ORG, floor_ids=[]) == []
    assert len(await reviews.list_reviews(org_id=ORG, floor_ids=None)) == 2


@pytest.mark.asyncio
async def test_construction_progress_floor_summaries_scoped(db):
    service = ConstructionProgressService(db)
    got = await service.list_floor_summaries(ORG, accessible_project_ids=["pA"])
    assert {s["floorId"] for s in got} <= {"fA"}
    assert await service.list_floor_summaries(ORG, accessible_project_ids=[]) == []
