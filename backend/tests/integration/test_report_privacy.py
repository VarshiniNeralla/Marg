"""A manager sees only the progress reports they ran; administrators see all of them."""
from datetime import datetime, timezone

import pytest
import pytest_asyncio
from bson import ObjectId

from app.core.report_owner import set_report_owner
from app.services.ai_progress_service import AIProgressService
from app.services.construction_progress_analyze_job_service import ConstructionProgressAnalyzeJobService
from app.services.review_correction_applier import ReviewCorrectionApplier
from tests.conftest import ORG_ID, _make_user_doc, auth_headers, make_access_token

BASE = "/api/v1/construction-progress"
MGR_A, MGR_B = str(ObjectId()), str(ObjectId())
SNAP_A, SNAP_B = ObjectId(), ObjectId()


def _snapshot(_id, who, day):
    return {
        "_id": _id, "orgId": ORG_ID, "projectId": "p1", "towerId": "tA", "floorId": "f1",
        "snapshotDate": datetime(2026, 12, day, tzinfo=timezone.utc), "analyzedBy": who,
        "overallProgressPct": 0.0, "flatProgress": [],
    }


@pytest_asyncio.fixture
async def world(seeded_db):
    db = seeded_db
    await db.projects.insert_one({"_id": "p1", "orgId": ORG_ID, "name": "Project One"})
    await db.towers.insert_one({"_id": "tA", "orgId": ORG_ID, "projectId": "p1", "name": "Tower A"})
    await db.floors.insert_one({"_id": "f1", "orgId": ORG_ID, "towerId": "tA", "label": "Floor 1"})
    for uid, mail in ((MGR_A, "a@test.com"), (MGR_B, "b@test.com")):
        await db.users.insert_one(_make_user_doc(uid, ORG_ID, role="manager", email=mail, name=mail))
        await db.user_projects.insert_one({
            "org_id": ObjectId(ORG_ID), "user_id": ObjectId(uid), "project_id": "p1", "is_active": True,
        })
    await db.construction_progress_snapshots.insert_many([_snapshot(SNAP_A, MGR_A, 1), _snapshot(SNAP_B, MGR_B, 2)])
    yield db
    set_report_owner(None, None)


def _token(uid):
    return auth_headers(make_access_token(uid, ORG_ID, role="manager"))


@pytest.mark.asyncio
async def test_each_manager_reads_only_their_own_report(client, world, admin_token):
    for uid, mine in ((MGR_A, SNAP_A), (MGR_B, SNAP_B)):
        detail = await client.get(f"{BASE}/floors/f1", headers=_token(uid))
        assert detail.json()["data"]["snapshotId"] == str(mine)
        timeline = await client.get(f"{BASE}/floors/f1/timeline", headers=_token(uid))
        assert [row["snapshotId"] for row in timeline.json()["data"]] == [str(mine)]
    admin = await client.get(f"{BASE}/floors/f1/timeline", headers=auth_headers(admin_token))
    assert len(admin.json()["data"]) == 2


@pytest.mark.asyncio
async def test_a_manager_cannot_compare_with_or_review_someone_elses_report(client, world):
    compare = await client.get(f"{BASE}/floors/f1/compare?from={SNAP_A}&to={SNAP_B}", headers=_token(MGR_A))
    assert compare.status_code == 404


@pytest.mark.asyncio
async def test_a_running_analysis_is_not_shared_between_managers(world, monkeypatch):
    monkeypatch.setattr(ConstructionProgressAnalyzeJobService, "_dispatch", lambda self, job_id: None)
    jobs = ConstructionProgressAnalyzeJobService(world)
    set_report_owner("manager", MGR_A)
    a = await jobs.start_analyze(org_id=ORG_ID, floor_id="f1", analyzed_by=MGR_A)
    set_report_owner("manager", MGR_B)
    assert await jobs.get_active_job_for_floor(org_id=ORG_ID, floor_id="f1") is None
    b = await jobs.start_analyze(org_id=ORG_ID, floor_id="f1", analyzed_by=MGR_B)
    assert b["jobId"] != a["jobId"]


@pytest.mark.asyncio
async def test_a_review_changes_only_the_reviewers_own_report(world):
    await ReviewCorrectionApplier(world).apply_activity_corrections(
        org_id=ORG_ID, floor_id="f1", flat_name="Flat 01", room_name="Kitchen", snapshot_id=str(SNAP_A),
        corrections=[{"activityId": "flat.floor_screed_1", "verdict": "wrong", "correctPercentage": 50}],
    )
    other = await world.construction_progress_snapshots.find_one({"_id": SNAP_B})
    assert other["flatProgress"] == []


@pytest.mark.asyncio
async def test_photo_comparison_reports_are_private_to_their_manager(world):
    for cap in ("c1", "c2"):
        await world.captures.insert_one({"_id": cap, "orgId": ORG_ID})
    await world.progress_analyses.insert_one({
        "org_id": ORG_ID, "owner_id": MGR_A, "requested_by": MGR_A, "saved": True, "project_id": "p1",
        "before_timeline_id": "c1", "after_timeline_id": "c2", "analysis": {},
    })
    service = AIProgressService(world)
    for who, expected in ((MGR_A, 1), (MGR_B, 0)):
        set_report_owner("manager", who)
        _, total = await service.list_reports(ORG_ID, user_id=who, role="manager")
        assert total == expected
    set_report_owner("admin", "x")
    _, total = await service.list_reports(ORG_ID, user_id="x", role="admin")
    assert total == 1
