from fastapi import APIRouter, Body, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.dependencies import CallerContext, DB, ManagerOrAdminUser, AdminUser
from app.core.exceptions import ForbiddenException, NotFoundException
from app.services.construction_progress_providers import activities_as_dicts
from app.services.construction_progress_review_service import ConstructionProgressReviewService
from app.services.construction_progress_service import ConstructionProgressService
from app.services.rbac_service import RBACService
from app.utils.pagination import success_response

router = APIRouter(prefix="/construction-progress", tags=["Construction Progress"])


async def _assert_floor_access(ctx: CallerContext, db: DB, service: ConstructionProgressService, floor_id: str) -> None:
    """Per-floor RBAC boundary mirroring drishti.py's `_assert_project_access`
    — a project-scoped manager/field-engineer must not reach a floor outside
    their assignment by calling its floor-scoped route directly, even though
    `list_floor_summaries` already hides it from the picker list."""
    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    if accessible is None:
        return
    project_id = await service.get_floor_project_id(ctx.org_id, floor_id)
    if project_id is None:
        raise NotFoundException("Floor", floor_id)
    if project_id not in accessible:
        raise ForbiddenException("You do not have access to this floor's project")


async def _scoped_floor_ids(ctx: CallerContext, db: DB) -> list[str] | None:
    """None for admins; for a project-scoped manager the ids of every floor inside their projects (may be empty)."""
    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    if accessible is None:
        return None
    towers = await db["towers"].find({"orgId": ctx.org_id, "projectId": {"$in": list(accessible)}}, {"_id": 1, "id": 1}).to_list(length=None)
    tower_ids = list({str(t.get("id") or t["_id"]) for t in towers} | {str(t["_id"]) for t in towers})
    floors = await db["floors"].find({"orgId": ctx.org_id, "towerId": {"$in": tower_ids}}, {"_id": 1, "id": 1}).to_list(length=None)
    return list({str(f["_id"]) for f in floors} | {str(f["id"]) for f in floors if f.get("id")})


async def _assert_project_access(ctx: CallerContext, db: DB, project_id: str) -> None:
    """Project-level RBAC boundary (same rule as the floor routes and Drishti): a project-scoped
    manager / field engineer only reaches projects they are assigned to; archived projects do not exist."""
    from app.services.construction_progress_project_service import ConstructionProgressProjectService

    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    if accessible is not None and project_id not in accessible:
        raise ForbiddenException("You do not have access to this project")
    if await ConstructionProgressProjectService(db).get_project(ctx.org_id, project_id) is None:
        raise NotFoundException("Project", project_id)


class ScopeIn(BaseModel):
    activityIds: list[str]
    applyTo: str = "floor"  # "floor" | "tower" | "project"


class ActivityCorrectionIn(BaseModel):
    activityId: str
    verdict: str  # "correct" | "wrong"
    correctPercentage: float | None = None
    note: str | None = None
    # Optional short tag for WHY the AI was wrong (e.g. ai_misread, not_enough_photos, wrong_room, not_visible, other);
    # lets the reviews be grouped by kind of mistake.
    reasonCode: str | None = Field(default=None, max_length=40, pattern=r"^[a-z_]*$")


class PinRoomVerdictIn(BaseModel):
    pinNumber: int
    roomCorrect: str  # "yes" | "no"
    actualRoom: str | None = None


class ProgressReviewIn(BaseModel):
    snapshotId: str
    floorId: str
    flatName: str
    roomName: str
    pinNumbers: list[int] = Field(default_factory=list)
    roomCorrect: str  # "yes" | "no" — rollup when pinRoomVerdicts present
    actualRoom: str | None = None
    pinRoomVerdicts: list[PinRoomVerdictIn] = Field(default_factory=list)
    progressVerdict: str  # "correct" | "mostly_correct" | "wrong"
    activityCorrections: list[ActivityCorrectionIn] = Field(default_factory=list)
    note: str | None = None


@router.get("/activities", summary="List predefined finishing activities")
async def list_activities(_manager_or_admin: ManagerOrAdminUser):
    """Static checklist definitions (name/section/sequence) — single source
    of truth shared with the mock (and later real) scoring engine."""
    return success_response(data=activities_as_dicts())


@router.get("/floors", summary="List floors with progress summary")
async def list_floors(ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    service = ConstructionProgressService(db)
    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    summaries = await service.list_floor_summaries(ctx.org_id, accessible_project_ids=accessible)
    return success_response(data=summaries)


@router.get("/floors/{floor_id}", summary="Get latest progress snapshot for a floor")
async def get_floor_detail(floor_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    """Return the latest snapshot, or null when the floor has never been analyzed.

    Historically this raised 404 for "not analyzed yet", which the UI treated as
    a normal empty state but browsers still logged as Failed to load resource —
    noisy during analyze polling and easy to confuse with a real missing floor.
    """
    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    snapshot = await service.get_latest_snapshot(ctx.org_id, floor_id)
    if not snapshot:
        return success_response(
            data=None,
            message="This floor has not been analyzed yet. Run analyze to generate its first report.",
        )
    return success_response(data=snapshot)


@router.post(
    "/floors/{floor_id}/analyze",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start a background progress analysis job for a floor",
)
async def analyze_floor(
    floor_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    background: bool = Query(
        False,
        description="Run in background: notify the requester and org admins when the analysis finishes.",
    ),
    source: str = Query("captures", pattern="^(captures|tours)$", description="Photos to analyse: the capture gallery (default) or the published virtual tours."),
):
    """Enqueue analyze work and return a pollable job.

    Inline POST used to hold the HTTP connection for many minutes; tunnel /
    browser aborts cancelled the coroutine and left no snapshot. Work now runs
    in a background task (see ConstructionProgressAnalyzeJobService).
    """
    from app.services.construction_progress_analyze_job_service import (
        ConstructionProgressAnalyzeJobService,
    )

    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    job = await ConstructionProgressAnalyzeJobService(db).start_analyze(
        org_id=ctx.org_id,
        floor_id=floor_id,
        analyzed_by=ctx.user_id,
        background=background,
        source=source,
    )
    return success_response(data=job, message="Progress analysis started")


@router.put(
    "/floors/{floor_id}/analyze/jobs/{job_id}/background",
    summary="Continue a running analysis in the background (notify when done)",
)
async def continue_analyze_in_background(
    floor_id: str,
    job_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_analyze_job_service import (
        ConstructionProgressAnalyzeJobService,
    )

    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    job = await ConstructionProgressAnalyzeJobService(db).mark_background(
        org_id=ctx.org_id, floor_id=floor_id, job_id=job_id,
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analysis job not found")
    return success_response(data=job, message="Analysis will continue in the background")


@router.get(
    "/analyze/background",
    summary="Background analyses that are running or recently finished",
)
async def list_background_analyses(ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    """Feeds the app-wide "analysis running / ready to open" indicator.

    Admins see every background analysis in their organisation. Managers scoped to
    specific projects only see runs on floors inside those projects, the same boundary
    `_assert_floor_access` enforces for the floor routes.
    """
    from app.services.construction_progress_analyze_job_service import (
        ConstructionProgressAnalyzeJobService,
    )

    jobs = await ConstructionProgressAnalyzeJobService(db).list_background_jobs(org_id=ctx.org_id)
    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    if accessible is not None:
        service = ConstructionProgressService(db)
        allowed = set(accessible)
        visible = []
        for job in jobs:
            project_id = await service.get_floor_project_id(ctx.org_id, job.get("floorId", ""))
            if project_id is not None and project_id in allowed:
                visible.append(job)
        jobs = visible
    return success_response(data=jobs)


@router.get(
    "/floors/{floor_id}/analyze/jobs/{job_id}",
    summary="Poll a floor progress analysis job",
)
async def get_analyze_job(
    floor_id: str,
    job_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_analyze_job_service import (
        ConstructionProgressAnalyzeJobService,
    )

    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    job = await ConstructionProgressAnalyzeJobService(db).get_job(org_id=ctx.org_id, job_id=job_id)
    if not job or job.get("floorId") != floor_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analysis job not found")
    return success_response(data=job)


@router.get(
    "/floors/{floor_id}/analyze/active",
    summary="Get the active analyze job for a floor, if any",
)
async def get_active_analyze_job(
    floor_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_analyze_job_service import (
        ConstructionProgressAnalyzeJobService,
    )

    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    job = await ConstructionProgressAnalyzeJobService(db).get_active_job_for_floor(
        org_id=ctx.org_id, floor_id=floor_id,
    )
    return success_response(data=job)


@router.get(
    "/floors/{floor_id}/scope",
    summary="Which core activities the AI assesses on this floor",
)
async def get_floor_scope(floor_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    from app.services.construction_progress_scope_service import ConstructionProgressScopeService

    await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    return success_response(data=await ConstructionProgressScopeService(db).get_scope_view(ctx.org_id, floor_id))


@router.put(
    "/floors/{floor_id}/scope",
    summary="Choose which core activities the AI assesses (floor, whole tower or whole project)",
)
async def put_floor_scope(
    floor_id: str,
    body: ScopeIn,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
):
    """Saves the selection only: it does not re-run the AI. The newest snapshot of every affected floor is
    flagged `scopeChangedSinceAnalysis`. Same role as starting an analysis (manager or admin)."""
    from app.services.construction_progress_scope_service import ConstructionProgressScopeService

    await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    view = await ConstructionProgressScopeService(db).set_scope(
        ctx.org_id,
        floor_id,
        body.activityIds,
        updated_by=ctx.user_id,
        apply_to=body.applyTo,
    )
    return success_response(data=view, message="Activity selection saved")


@router.post(
    "/projects/{project_id}/analyze",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start ONE background analysis of every floor of a project that has photos",
)
async def analyze_project(
    project_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    tower_id: str | None = Query(default=None, alias="towerId", description="Only analyse the floors of this tower"),
    source: str = Query("captures", pattern="^(captures|tours)$", description="Photos to analyse: the capture gallery (default) or the published virtual tours."),
    body: dict | None = Body(default=None, description='Optional {"floorIds": [...]}: analyse only these floors (ticked floors, or every floor of ticked towers).'),
):
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService

    raw_ids = (body or {}).get("floorIds")
    floor_ids = [str(f) for f in raw_ids if f] if isinstance(raw_ids, list) else None
    if isinstance(raw_ids, list) and not floor_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select at least one floor to analyse")

    await _assert_project_access(ctx, db, project_id)
    job = await ConstructionProgressProjectJobService(db).start(
        org_id=ctx.org_id, project_id=project_id, analyzed_by=ctx.user_id, tower_id=tower_id or None, source=source,
        floor_ids=floor_ids,
    )
    return success_response(data=job, message="Project analysis started")


@router.get(
    "/analyze/background/projects",
    summary="Whole-project analyses that are running or recently finished (for the app-wide indicator)",
)
async def list_background_project_analyses(ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    """Same boundary as the floor list: admins see the whole organisation, scoped managers only their projects."""
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService

    jobs = await ConstructionProgressProjectJobService(db).list_background_jobs(org_id=ctx.org_id)
    accessible = await RBACService(db).get_accessible_project_ids(ctx.user_id, ctx.org_id, ctx.role)
    if accessible is not None:
        allowed = set(accessible)
        jobs = [j for j in jobs if j.get("projectId") in allowed]
    return success_response(data=jobs)


@router.post(
    "/projects/{project_id}/analyze/cancel",
    summary="Stop the running whole-project analysis",
)
async def cancel_project_analysis(
    project_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser,
):
    """Stops the run now: the AI calls for the floor in progress are cancelled. Floors that already finished
    keep their results. Same access as starting a run (manager or admin on that project)."""
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService

    await _assert_project_access(ctx, db, project_id)
    job = await ConstructionProgressProjectJobService(db).cancel(
        org_id=ctx.org_id, project_id=project_id, cancelled_by=ctx.user_id,
    )
    return success_response(data=job, message="Analysis stopped")


@router.post(
    "/floors/{floor_id}/analyze/jobs/{job_id}/cancel",
    summary="Stop a running floor analysis",
)
async def cancel_floor_analysis(
    floor_id: str, job_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_analyze_job_service import ConstructionProgressAnalyzeJobService

    await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    job = await ConstructionProgressAnalyzeJobService(db).cancel_job(
        org_id=ctx.org_id, floor_id=floor_id, job_id=job_id,
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That analysis is not running")
    return success_response(data=job, message="Analysis stopped")


@router.get(
    "/projects/{project_id}/analyze/status",
    summary="Status of the running (else latest) whole-project analysis",
)
async def get_project_analyze_status(
    project_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService

    await _assert_project_access(ctx, db, project_id)
    job = await ConstructionProgressProjectJobService(db).get_status(org_id=ctx.org_id, project_id=project_id)
    return success_response(data=job)


@router.get(
    "/projects/{project_id}/analyze/status/{job_id}",
    summary="Status of one whole-project analysis job",
)
async def get_project_analyze_job_status(
    project_id: str, job_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser,
):
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService

    await _assert_project_access(ctx, db, project_id)
    job = await ConstructionProgressProjectJobService(db).get_status(
        org_id=ctx.org_id, project_id=project_id, job_id=job_id,
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analysis job not found")
    return success_response(data=job)


@router.get(
    "/projects/{project_id}/overview",
    summary="Everything the Project Analysis page needs, in one read-only call",
)
async def get_project_overview(project_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    from app.services.construction_progress_project_job_service import ConstructionProgressProjectJobService
    from app.services.construction_progress_project_service import ConstructionProgressProjectService

    await _assert_project_access(ctx, db, project_id)
    last_run = await ConstructionProgressProjectJobService(db).get_status(org_id=ctx.org_id, project_id=project_id)
    overview = await ConstructionProgressProjectService(db).get_overview(
        ctx.org_id, project_id, last_run=last_run,
    )
    if overview is None:
        raise NotFoundException("Project", project_id)
    return success_response(data=overview)


@router.get("/floors/{floor_id}/timeline", summary="Progress trend over time for a floor")
async def get_floor_timeline(floor_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    timeline = await service.get_timeline(ctx.org_id, floor_id)
    return success_response(data=timeline)


@router.get("/floors/{floor_id}/heatmap", summary="Room-level heatmap for a floor's latest snapshot")
async def get_floor_heatmap(floor_id: str, ctx: CallerContext, db: DB, _manager_or_admin: ManagerOrAdminUser):
    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    heatmap = await service.get_heatmap(ctx.org_id, floor_id)
    return success_response(data=heatmap)


@router.delete("/floors/{floor_id}", summary="Delete all progress reports for a floor")
async def delete_floor_reports(floor_id: str, ctx: CallerContext, db: DB, _admin: AdminUser):
    service = ConstructionProgressService(db)
    deleted_count = await service.delete_floor_reports(ctx.org_id, floor_id)
    if deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No reports found for this floor.")
    return success_response(data={"deletedCount": deleted_count}, message="Progress reports deleted")


@router.get("/floors/{floor_id}/compare", summary="Compare two snapshots for a floor")
async def compare_floor_snapshots(
    floor_id: str,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    from_snapshot_id: str = Query(..., alias="from"),
    to_snapshot_id: str = Query(..., alias="to"),
):
    service = ConstructionProgressService(db)
    await _assert_floor_access(ctx, db, service, floor_id)
    try:
        comparison = await service.compare(ctx.org_id, floor_id, from_snapshot_id, to_snapshot_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return success_response(data=comparison)


@router.post(
    "/reviews",
    status_code=status.HTTP_201_CREATED,
    summary="Submit a human accuracy review for one room in a snapshot",
)
async def create_progress_review(
    body: ProgressReviewIn,
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
):
    await _assert_floor_access(ctx, db, ConstructionProgressService(db), body.floorId)
    if body.roomCorrect not in ("yes", "no"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="roomCorrect must be yes|no")
    if body.progressVerdict not in ("correct", "mostly_correct", "wrong"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="progressVerdict must be correct|mostly_correct|wrong",
        )
    if body.pinRoomVerdicts:
        for verdict in body.pinRoomVerdicts:
            if verdict.roomCorrect not in ("yes", "no"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="pinRoomVerdicts.roomCorrect must be yes|no",
                )
            if verdict.roomCorrect == "no" and not (verdict.actualRoom or "").strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"actualRoom is required when Pin {verdict.pinNumber} roomCorrect is no",
                )
    elif body.roomCorrect == "no" and not (body.actualRoom or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="actualRoom is required when roomCorrect is no",
        )
    for corr in body.activityCorrections:
        if corr.verdict not in ("correct", "wrong"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="activityCorrections.verdict must be correct|wrong",
            )
        if corr.correctPercentage is not None and not (0 <= corr.correctPercentage <= 100):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="activityCorrections.correctPercentage must be between 0 and 100",
            )
    service = ConstructionProgressReviewService(db)
    try:
        review = await service.create_review(
            org_id=ctx.org_id,
            reviewed_by=ctx.user_id,
            payload=body.model_dump(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return success_response(data=review, message="Review recorded")


@router.get("/reviews", summary="List progress reviews")
async def list_progress_reviews(
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    floor_id: str | None = Query(None, alias="floorId"),
    snapshot_id: str | None = Query(None, alias="snapshotId"),
):
    service = ConstructionProgressReviewService(db)
    if floor_id:
        await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    reviews = await service.list_reviews(
        org_id=ctx.org_id, floor_id=floor_id, snapshot_id=snapshot_id, floor_ids=await _scoped_floor_ids(ctx, db),
    )
    return success_response(data=reviews)


@router.get("/reviews/export", summary="Every reviewed activity as one row: AI value, human value, reason, evidence")
async def export_progress_reviews(
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    floor_id: str | None = Query(None, alias="floorId"),
    format: str = Query("json", pattern="^(json|csv)$"),
):
    """The labelled data set behind the reviews, for improving the prompts, criteria and evaluations."""
    from fastapi.responses import Response

    from app.services.construction_progress_review_service import rows_to_csv

    if floor_id:
        await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    rows = await ConstructionProgressReviewService(db).export_rows(
        org_id=ctx.org_id, floor_id=floor_id, floor_ids=await _scoped_floor_ids(ctx, db),
    )
    if format == "csv":
        return Response(
            content=rows_to_csv(rows), media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="progress-reviews.csv"'},
        )
    return success_response(data=rows)


@router.get("/reviews/summary", summary="Accuracy summary grouped by prompt/rig version")
async def summarize_progress_reviews(
    ctx: CallerContext,
    db: DB,
    _manager_or_admin: ManagerOrAdminUser,
    floor_id: str | None = Query(None, alias="floorId"),
):
    service = ConstructionProgressReviewService(db)
    if floor_id:
        await _assert_floor_access(ctx, db, ConstructionProgressService(db), floor_id)
    summary = await service.summary(org_id=ctx.org_id, floor_id=floor_id, floor_ids=await _scoped_floor_ids(ctx, db))
    return success_response(data=summary)
