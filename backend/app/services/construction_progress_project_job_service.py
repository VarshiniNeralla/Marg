"""
Project-wide construction-progress analysis job.

ONE background job per project walks every floor that has photos, one after another, through the
existing single-floor machinery (``ConstructionProgressAnalyzeJobService`` + ``analyze_floor``), so
every floor uses its own activity scope, gets its own snapshot and its own floor-level job record.
Floors without captures are listed as skipped ("no photos"). When the job ends the requester and the
organisation's admins get one in-app notification.

Job document (``construction_progress_project_jobs``): state queued -> running -> completed | partial | failed.
"""
from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from loguru import logger
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.exceptions import AppException, BadRequestException, NotFoundException
from app.core.report_owner import own_reports
from app.services.construction_progress_analyze_job_service import (
    COLLECTION_NOTIFICATIONS,
    JOB_STATUS_COMPLETED,
    JOB_STATUS_FAILED,
    NOTIF_COMPLETE,
    NOTIF_FAILED,
    ConstructionProgressAnalyzeJobService,
)
from app.services.construction_progress_project_service import ConstructionProgressProjectService
from app.services.construction_progress_service import iso_utc

COLLECTION_PROJECT_JOBS = "construction_progress_project_jobs"

STATE_QUEUED = "queued"
STATE_RUNNING = "running"
STATE_COMPLETED = "completed"
STATE_FAILED = "failed"
STATE_PARTIAL = "partial"
STATE_CANCELLED = "cancelled"  # stopped by a user; floors finished before the stop keep their snapshots

_ACTIVE_STATES = (STATE_QUEUED, STATE_RUNNING)
_STALE_AFTER = timedelta(minutes=45)
# How long one floor may take before the project job gives up waiting for it.
_FLOOR_WAIT_LIMIT = timedelta(minutes=45)
_FLOOR_POLL_SECONDS = 2.0


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _present_current(current: Any) -> Any:
    """The floor a run is on, with when it started (UTC marker kept) so the UI can estimate progress within it."""
    if not isinstance(current, dict):
        return current
    return {**current, "startedAt": iso_utc(current.get("startedAt"))}


def serialize_project_job(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "jobId": str(doc["_id"]),
        "projectId": doc.get("projectId", ""),
        # Set when the run covers one tower only; "" for a whole-project run.
        "towerId": doc.get("towerId", "") or "",
        "towerName": doc.get("towerName", "") or "",
        "source": doc.get("source") or "captures",
        "state": doc.get("state", STATE_QUEUED),
        "createdAt": iso_utc(doc.get("createdAt")),
        "startedAt": iso_utc(doc.get("startedAt")),
        "finishedAt": iso_utc(doc.get("finishedAt")),
        # floorsTotal = every floor of the project; floorsQueued = the floors this job analyses
        # (progress = (floorsDone + floorsFailed) / floorsQueued); the rest had no photos.
        "floorsTotal": int(doc.get("floorsTotal") or 0),
        "floorsQueued": int(doc.get("floorsQueued") or 0),
        "floorsSkippedNoPhotos": int(doc.get("floorsSkippedNoPhotos") or 0),
        "floorsDone": int(doc.get("floorsDone") or 0),
        "floorsFailed": int(doc.get("floorsFailed") or 0),
        "current": _present_current(doc.get("current")),
        "errors": list(doc.get("errors") or []),
    }


class ConstructionProgressProjectJobService:
    def __init__(self, db: AsyncIOMotorDatabase) -> None:
        self._db = db
        self._projects = ConstructionProgressProjectService(db)
        self._floor_jobs = ConstructionProgressAnalyzeJobService(db)

    # ── Stop ──────────────────────────────────────────────────────────────

    async def cancel(
        self, *, org_id: str, project_id: str, cancelled_by: str | None, job_id: str | None = None,
    ) -> dict[str, Any]:
        """Stop the project's running (or queued) analysis.

        The run task is cancelled, which also cancels the floor analysis it is awaiting, so the model calls
        stop. Floors that already finished keep their snapshots. If this process is not the one running the
        job (e.g. after a restart handed it elsewhere) the job is marked cancelled and its loop stops at the
        next floor boundary.
        """
        query: dict[str, Any] = {"orgId": org_id, "projectId": project_id, "state": {"$in": list(_ACTIVE_STATES)}}
        if job_id:
            query["_id"] = job_id
        doc = await self._db[COLLECTION_PROJECT_JOBS].find_one(own_reports(query), sort=[("createdAt", -1)])
        if not doc:
            raise AppException(
                status_code=409,
                error_code="NO_ANALYSIS_RUNNING",
                message="There is no running analysis to stop for this project",
            )
        jid = str(doc["_id"])
        now = _utcnow()
        await self._db[COLLECTION_PROJECT_JOBS].update_one(
            {"_id": jid, "state": {"$in": list(_ACTIVE_STATES)}},
            {"$set": {"cancelRequested": True, "cancelledBy": cancelled_by, "updatedAt": now}},
        )
        task = ConstructionProgressProjectJobService._job_tasks.get(jid)
        if task is not None and not task.done():
            task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout=10)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
            except Exception:
                pass
        # Not running here (or still winding down): make sure the record says stopped.
        await self._mark_cancelled(jid)
        logger.info("[cp-project-job] cancelled job={} by={}", jid, cancelled_by)
        latest = await self._db[COLLECTION_PROJECT_JOBS].find_one({"_id": jid})
        return serialize_project_job(latest or doc)

    async def _mark_cancelled(self, job_id: str) -> None:
        now = _utcnow()
        await self._db[COLLECTION_PROJECT_JOBS].update_one(
            {"_id": job_id, "state": {"$in": list(_ACTIVE_STATES)}},
            {"$set": {"state": STATE_CANCELLED, "finishedAt": now, "updatedAt": now, "current": None}},
        )

    async def _is_cancel_requested(self, job_id: str) -> bool:
        doc = await self._db[COLLECTION_PROJECT_JOBS].find_one(
            {"_id": job_id}, {"cancelRequested": 1, "state": 1},
        )
        return bool(doc and (doc.get("cancelRequested") or doc.get("state") == STATE_CANCELLED))

    # ── Start / read ──────────────────────────────────────────────────────

    async def start(
        self, *, org_id: str, project_id: str, analyzed_by: str | None, tower_id: str | None = None,
        source: str = "captures",
        floor_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        """Start one background job over the project's floors that have photos.

        ``tower_id`` narrows it to the floors of that one tower (the "all floors in this tower" choice).
        There is still only ONE active job per project, tower run or not.
        """
        project = await self._projects.get_project(org_id, project_id)
        if project is None:
            raise NotFoundException("Project", project_id)

        await self._fail_stale_jobs(org_id, project_id)
        running = await self._active_doc(org_id, project_id)
        if running:
            raise AppException(
                status_code=409,
                error_code="ANALYSIS_ALREADY_RUNNING",
                message="A whole-project analysis is already running for this project",
                detail={"job": serialize_project_job(running)},
            )

        with_photos, without_photos = await self._projects.floors_with_photos(org_id, project_id)
        tower_name = ""
        if tower_id:
            in_tower = [f for f in with_photos + without_photos if f.get("towerId") == tower_id]
            if not in_tower:
                raise BadRequestException("That tower does not belong to this project")
            tower_name = str(in_tower[0].get("towerName") or "")
            with_photos = [f for f in with_photos if f.get("towerId") == tower_id]
            without_photos = [f for f in without_photos if f.get("towerId") == tower_id]
        if floor_ids is not None:
            # Only the ticked floors (a ticked tower is sent as all of its floors). Each must belong to this project.
            known = {f["floorId"] for f in with_photos + without_photos}
            wanted = set(floor_ids)
            if not wanted <= known:
                raise BadRequestException("One of the selected floors does not belong to this project")
            with_photos = [f for f in with_photos if f["floorId"] in wanted]
            without_photos = [f for f in without_photos if f["floorId"] in wanted]
        source = "tours" if source == "tours" else "captures"
        if source == "tours":
            # Only floors that have a published virtual tour can be analysed from tours.
            with_tours = await self._floors_with_published_tours(org_id, with_photos)
            without_photos = without_photos + [f for f in with_photos if f["floorId"] not in with_tours]
            with_photos = [f for f in with_photos if f["floorId"] in with_tours]
            if not with_photos:
                raise BadRequestException(
                    "This tower has no floors with a published virtual tour to analyse" if tower_id
                    else "This project has no floors with a published virtual tour to analyse"
                )
        if not with_photos:
            raise BadRequestException(
                "This tower has no floors with photos to analyse" if tower_id
                else "This project has no floors with photos to analyse"
            )

        job_id = str(uuid.uuid4())
        now = _utcnow()
        doc = {
            "_id": job_id,
            "orgId": org_id,
            "projectId": project_id,
            "projectName": str(project.get("name") or ""),
            "towerId": tower_id or "",
            "towerName": tower_name,
            "analyzedBy": analyzed_by,
            "source": source,
            "state": STATE_QUEUED,
            "createdAt": now,
            "startedAt": None,
            "finishedAt": None,
            "updatedAt": now,
            "heartbeatAt": now,
            "floorsTotal": len(with_photos) + len(without_photos),
            "floorsQueued": len(with_photos),
            "floorsSkippedNoPhotos": len(without_photos),
            "queue": [{"floorId": f["floorId"], "floorName": f["floorName"]} for f in with_photos],
            "skippedFloorIds": [f["floorId"] for f in without_photos],
            "doneFloorIds": [],
            "failedFloorIds": [],
            "floorsDone": 0,
            "floorsFailed": 0,
            "current": None,
            "errors": [],
            "notifiedAt": None,
        }
        await self._db[COLLECTION_PROJECT_JOBS].insert_one(doc)
        logger.info(
            "[cp-project-job] queued job={} project={} floors={} skipped={}",
            job_id, project_id, len(with_photos), len(without_photos),
        )
        self._dispatch(job_id)
        return serialize_project_job(doc)

    async def get_status(
        self, *, org_id: str, project_id: str, job_id: str | None = None,
    ) -> Optional[dict[str, Any]]:
        """A specific job, or (no job_id) the active job, else the most recent one. None if there never was one."""
        await self._fail_stale_jobs(org_id, project_id)
        if job_id:
            doc = await self._db[COLLECTION_PROJECT_JOBS].find_one(
                own_reports({"_id": job_id, "orgId": org_id, "projectId": project_id})
            )
        else:
            doc = await self._active_doc(org_id, project_id) or await self._latest_doc(org_id, project_id)
        return serialize_project_job(doc) if doc else None

    async def list_background_jobs(
        self, *, org_id: str, finished_within: timedelta = timedelta(hours=2), limit: int = 20,
    ) -> list[dict[str, Any]]:
        """Project runs for the app-wide indicator: everything still running plus whatever finished recently,
        newest first. A run is always a background run: it lives on the server whether or not the page is open."""
        active = await self._db[COLLECTION_PROJECT_JOBS].find(
            {"orgId": org_id, "state": {"$in": list(_ACTIVE_STATES)}}, {"projectId": 1},
        ).to_list(length=100)
        for project_id in {d.get("projectId") for d in active if d.get("projectId")}:
            await self._fail_stale_jobs(org_id, project_id)

        cutoff = _utcnow() - finished_within
        docs = await self._db[COLLECTION_PROJECT_JOBS].find(
            own_reports({
                "orgId": org_id,
                "$or": [
                    {"state": {"$in": list(_ACTIVE_STATES)}},
                    {"finishedAt": {"$gte": cutoff}, "state": {"$ne": STATE_CANCELLED}},
                ],
            })
        ).sort("createdAt", -1).to_list(length=limit)

        out = []
        for d in docs:
            item = serialize_project_job(d)
            item["projectName"] = str(d.get("projectName") or "")
            item["analyzedBy"] = str(d.get("analyzedBy") or "")
            out.append(item)
        return out

    async def _active_doc(self, org_id: str, project_id: str) -> Optional[dict[str, Any]]:
        return await self._db[COLLECTION_PROJECT_JOBS].find_one(
            own_reports({"orgId": org_id, "projectId": project_id, "state": {"$in": list(_ACTIVE_STATES)}}),
            sort=[("createdAt", -1)],
        )

    async def _latest_doc(self, org_id: str, project_id: str) -> Optional[dict[str, Any]]:
        return await self._db[COLLECTION_PROJECT_JOBS].find_one(
            own_reports({"orgId": org_id, "projectId": project_id}), sort=[("createdAt", -1)],
        )

    # ── Running ───────────────────────────────────────────────────────────

    _tasks: set = set()
    _job_tasks: dict[str, "asyncio.Task[None]"] = {}

    def _dispatch(self, job_id: str) -> None:
        task = asyncio.create_task(self.run_job(job_id))
        ConstructionProgressProjectJobService._tasks.add(task)
        ConstructionProgressProjectJobService._job_tasks[job_id] = task
        task.add_done_callback(ConstructionProgressProjectJobService._tasks.discard)
        task.add_done_callback(lambda _t, _id=job_id: ConstructionProgressProjectJobService._job_tasks.pop(_id, None))

    async def run_job(self, job_id: str) -> None:
        now = _utcnow()
        claimed = await self._db[COLLECTION_PROJECT_JOBS].find_one_and_update(
            {"_id": job_id, "state": STATE_QUEUED},
            {"$set": {"state": STATE_RUNNING, "startedAt": now, "updatedAt": now, "heartbeatAt": now}},
        )
        if not claimed:
            return

        async def _heartbeat_loop() -> None:
            while True:
                await asyncio.sleep(30)
                try:
                    await self._db[COLLECTION_PROJECT_JOBS].update_one(
                        {"_id": job_id, "state": STATE_RUNNING},
                        {"$set": {"heartbeatAt": _utcnow(), "updatedAt": _utcnow()}},
                    )
                except Exception as exc:
                    logger.warning("[cp-project-job] heartbeat failed job={}: {!r}", job_id, exc)
                    return

        heartbeat = asyncio.create_task(_heartbeat_loop())
        try:
            await self._run_floors(claimed)
            await self._finish(job_id)
        except asyncio.CancelledError:
            # A user stopped the run. Record it, then let the cancellation continue; no notification.
            await self._mark_cancelled(job_id)
            raise
        except Exception as exc:  # the loop itself broke (not one floor): fail the job
            logger.exception("[cp-project-job] crashed job={}", job_id)
            await self._db[COLLECTION_PROJECT_JOBS].update_one(
                {"_id": job_id},
                {
                    "$set": {"state": STATE_FAILED, "finishedAt": _utcnow(), "updatedAt": _utcnow(), "current": None},
                    "$push": {"errors": {"floorId": "", "message": str(exc)[:500]}},
                },
            )
        finally:
            heartbeat.cancel()
            try:
                await heartbeat
            except asyncio.CancelledError:
                pass
        await self._notify(job_id)

    async def _run_floors(self, job: dict[str, Any]) -> None:
        job_id = str(job["_id"])
        org_id = job["orgId"]
        finished = set(job.get("doneFloorIds") or []) | set(job.get("failedFloorIds") or [])
        for entry in job.get("queue") or []:
            floor_id = entry["floorId"]
            if floor_id in finished:  # resumed after a restart
                continue
            if await self._is_cancel_requested(job_id):
                return
            await self._db[COLLECTION_PROJECT_JOBS].update_one(
                {"_id": job_id},
                {"$set": {
                    "current": {"floorId": floor_id, "floorName": entry.get("floorName", ""), "startedAt": _utcnow()},
                    "heartbeatAt": _utcnow(), "updatedAt": _utcnow(),
                }},
            )
            error = await self._analyse_one_floor(
                org_id, floor_id, job.get("analyzedBy"), source=job.get("source") or "captures",
            )
            if error is None:
                update: dict[str, Any] = {"$inc": {"floorsDone": 1}, "$push": {"doneFloorIds": floor_id}}
            else:
                update = {
                    "$inc": {"floorsFailed": 1},
                    "$push": {
                        "failedFloorIds": floor_id,
                        "errors": {"floorId": floor_id, "message": error[:500]},
                    },
                }
            update.setdefault("$set", {}).update({"heartbeatAt": _utcnow(), "updatedAt": _utcnow()})
            await self._db[COLLECTION_PROJECT_JOBS].update_one({"_id": job_id}, update)

    async def _floors_with_published_tours(self, org_id: str, floors: list[dict[str, Any]]) -> set[str]:
        """Ids of the given floors that have at least one published tour with a photo."""
        from app.services.construction_progress_service import ConstructionProgressService

        service = ConstructionProgressService(self._db)
        found: set[str] = set()
        for f in floors:
            if await service.tour_capture_ids(org_id, f["floorId"]):
                found.add(f["floorId"])
        return found

    async def _analyse_one_floor(
        self, org_id: str, floor_id: str, analyzed_by: str | None, source: str = "captures",
    ) -> str | None:
        """Analyse one floor through the single-floor job machinery. Returns an error message, or None on success."""
        try:
            floor_job = await self._floor_jobs.start_analyze(
                org_id=org_id, floor_id=floor_id, analyzed_by=analyzed_by, background=False, dispatch=False,
                source=source,
            )
            await self._floor_jobs.run_job(floor_job["jobId"])  # no-op when someone else already runs it
            deadline = _utcnow() + _FLOOR_WAIT_LIMIT
            while True:
                current = await self._floor_jobs.get_job(org_id=org_id, job_id=floor_job["jobId"])
                if current is None:
                    return "Floor analysis job disappeared"
                if current["status"] == JOB_STATUS_COMPLETED:
                    return None
                if current["status"] == JOB_STATUS_FAILED:
                    return str(current.get("error") or "Floor analysis failed")
                if _utcnow() > deadline:
                    return "Floor analysis did not finish in time"
                await asyncio.sleep(_FLOOR_POLL_SECONDS)
        except Exception as exc:
            logger.exception("[cp-project-job] floor failed floor={}", floor_id)
            return str(exc) or exc.__class__.__name__

    async def _finish(self, job_id: str) -> None:
        doc = await self._db[COLLECTION_PROJECT_JOBS].find_one({"_id": job_id}) or {}
        if doc.get("cancelRequested") or doc.get("state") == STATE_CANCELLED:
            await self._mark_cancelled(job_id)  # stopped at a floor boundary: never report it as finished
            return
        done = int(doc.get("floorsDone") or 0)
        failed = int(doc.get("floorsFailed") or 0)
        state = STATE_COMPLETED if failed == 0 else STATE_FAILED if done == 0 else STATE_PARTIAL
        now = _utcnow()
        await self._db[COLLECTION_PROJECT_JOBS].update_one(
            {"_id": job_id, "state": {"$in": list(_ACTIVE_STATES)}},
            {"$set": {"state": state, "finishedAt": now, "updatedAt": now, "heartbeatAt": now, "current": None}},
        )
        logger.info("[cp-project-job] finished job={} state={} done={} failed={}", job_id, state, done, failed)

    # ── Recovery / stale ──────────────────────────────────────────────────

    async def recover_orphaned_jobs(self) -> None:
        """Re-dispatch project jobs that were running when the process restarted; finished floors are skipped."""
        try:
            orphans = await self._db[COLLECTION_PROJECT_JOBS].find(
                {"state": {"$in": list(_ACTIVE_STATES)}}
            ).to_list(length=100)
        except Exception as exc:
            logger.warning("[cp-project-job] orphan recovery query failed: {!r}", exc)
            return
        for job in orphans:
            now = _utcnow()
            await self._db[COLLECTION_PROJECT_JOBS].update_one(
                {"_id": job["_id"]},
                {"$set": {"state": STATE_QUEUED, "startedAt": None, "heartbeatAt": now, "updatedAt": now}},
            )
            logger.info("[cp-project-job] re-dispatching orphaned job={}", job["_id"])
            self._dispatch(str(job["_id"]))

    async def _fail_stale_jobs(self, org_id: str, project_id: str) -> None:
        cutoff = _utcnow() - _STALE_AFTER
        stale = [
            d["_id"] async for d in self._db[COLLECTION_PROJECT_JOBS].find(
                {
                    "orgId": org_id, "projectId": project_id,
                    "state": {"$in": list(_ACTIVE_STATES)}, "heartbeatAt": {"$lt": cutoff},
                },
                {"_id": 1},
            )
        ]
        if not stale:
            return
        now = _utcnow()
        await self._db[COLLECTION_PROJECT_JOBS].update_many(
            {"_id": {"$in": stale}, "state": {"$in": list(_ACTIVE_STATES)}},
            {
                "$set": {"state": STATE_FAILED, "finishedAt": now, "updatedAt": now, "current": None},
                "$push": {"errors": {"floorId": "", "message": "Analysis timed out (no progress heartbeat). Please try again."}},
            },
        )
        for job_id in stale:
            await self._notify(str(job_id))

    # ── Notification ──────────────────────────────────────────────────────

    async def _notify(self, job_id: str) -> None:
        """One in-app notification per user (requester + org admins), exactly once per job. Never raises."""
        try:
            job = await self._db[COLLECTION_PROJECT_JOBS].find_one_and_update(
                {"_id": job_id, "notifiedAt": None, "state": {"$in": [STATE_COMPLETED, STATE_PARTIAL, STATE_FAILED]}},
                {"$set": {"notifiedAt": _utcnow()}},
            )
            if not job:
                return
            org_id = job["orgId"]
            project_id = job["projectId"]
            label = job.get("projectName") or "the project"
            tower_name = str(job.get("towerName") or "")
            # A tower run only covers one tower; say so instead of calling it whole-project.
            kind = "tower" if job.get("towerId") else "whole-project"
            if job.get("towerId"):
                label = f"{tower_name or 'the tower'} in {label}"
            done, failed = int(job.get("floorsDone") or 0), int(job.get("floorsFailed") or 0)
            if job["state"] == STATE_COMPLETED:
                ntype, title = NOTIF_COMPLETE, "Project analysis ready for review"
                body = f"The {kind} progress analysis for {label} is complete ({done} floor(s) analysed)."
            elif job["state"] == STATE_PARTIAL:
                ntype, title = NOTIF_COMPLETE, "Project analysis finished with some failures"
                body = f"The progress analysis for {label} finished: {done} floor(s) analysed, {failed} failed."
            else:
                ntype, title = NOTIF_FAILED, "Project analysis failed"
                body = f"The {kind} progress analysis for {label} could not be completed."
            recipients = await self._floor_jobs._recipient_ids(org_id, job.get("analyzedBy"))
            now = _utcnow()
            docs = []
            for uid in recipients:
                nid = str(uuid.uuid4())
                docs.append({
                    "_id": nid, "id": nid,
                    "orgId": org_id, "org_id": org_id,
                    "recipientUserId": uid, "recipient_user_id": uid, "userId": uid, "user_id": uid,
                    "type": ntype, "title": title, "body": body,
                    "link": f"/construction-progress/project-analysis?project={project_id}",
                    "read": False,
                    "createdAt": now, "created_at": now, "updatedAt": now, "updated_at": now,
                })
            if docs:
                await self._db[COLLECTION_NOTIFICATIONS].insert_many(docs)
        except Exception as exc:
            logger.warning("[cp-project-job] could not notify for job={}: {!r}", job_id, exc)
