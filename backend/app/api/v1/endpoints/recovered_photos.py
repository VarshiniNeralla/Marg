"""Recovered photos: stored photos that no capture points to (see app.services.recovered_photos_service)."""
from __future__ import annotations

import time
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from loguru import logger
from pymongo import ReturnDocument

from app.api.v1.endpoints.workflow import _id_filter, _now, create_capture
from app.core.dependencies import CallerContext, DB, require_admin, require_manager_or_admin
from app.core.exceptions import NotFoundException, ValidationException
from app.services import recovered_photos_service as svc
from app.utils.pagination import success_response

router = APIRouter(tags=["Recovered photos"])


@router.get("/recovered-photos", summary="List photos not attached to any capture")
async def list_recovered_photos(
    ctx: CallerContext,
    db: DB,
    _=Depends(require_manager_or_admin),
    status: str = Query("unassigned", pattern="^(unassigned|assigned|dismissed)$"),
    files: str = Query("ok", pattern="^(ok|missing)$", description="ok: photos whose image file is there (or not checked yet); missing: photos whose file is gone"),
    skip: int = Query(0, ge=0),
    limit: int = Query(60, ge=1, le=200),
):
    base = {"orgId": ctx.org_id, "status": status}
    query = {**base, "fileStatus": "missing"} if files == "missing" else {**base, "fileStatus": {"$ne": "missing"}}
    total = await db[svc.RECOVERED].count_documents(query)
    hidden_total = await db[svc.RECOVERED].count_documents({**base, "fileStatus": "missing"})
    unchecked_total = await db[svc.RECOVERED].count_documents({**base, "fileStatus": {"$exists": False}})
    docs = (
        await db[svc.RECOVERED]
        .find(query)
        .sort([("cameraTimeLocal", -1), ("_id", 1)])
        .skip(skip)
        .limit(limit)
        .to_list(length=limit)
    )
    return success_response(data={
        "items": [svc.public_view(d) for d in docs],
        "total": total,
        "hiddenTotal": hidden_total,
        "uncheckedTotal": unchecked_total,
    })


@router.post("/recovered-photos/check-files", summary="Mark which unassigned photos have their image file (a batch per call)")
async def check_recovered_files(
    ctx: CallerContext,
    db: DB,
    _=Depends(require_manager_or_admin),
    recheck: bool = Query(False, description="Forget earlier 'missing' marks first (use after files were restored)"),
):
    result = await svc.check_files(db, ctx.org_id, recheck_missing=recheck)
    return success_response(data=result)


@router.post("/recovered-photos/import", summary="Find unattached photos and add them here (dry run unless apply=true)")
async def import_recovered_photos(
    ctx: CallerContext,
    db: DB,
    _=Depends(require_admin),
    apply: bool = Query(False),
):
    result = await svc.import_unattached(db, ctx.org_id, apply=apply)
    logger.info("[recovered-photos] org={} apply={} -> {}", ctx.org_id, apply, result)
    return success_response(data=result)


@router.post("/recovered-photos/{photo_id}/assign", summary="Turn a recovered photo into a capture at a capture point")
async def assign_recovered_photo(
    photo_id: str,
    payload: dict[str, Any],
    ctx: CallerContext,
    db: DB,
    _=Depends(require_manager_or_admin),
):
    pin_id = str((payload or {}).get("pinId") or "").strip()
    if not pin_id:
        raise ValidationException("pinId is required")
    pin = await db["capture_pins"].find_one({"_id": _id_filter(pin_id), "orgId": ctx.org_id})
    if not pin or not pin.get("roomId"):
        raise NotFoundException("capture pin", pin_id)

    # Claim the photo first so two people cannot assign it twice.
    existing = await db[svc.RECOVERED].find_one({"_id": photo_id, "orgId": ctx.org_id, "status": "unassigned"})
    if existing and existing.get("fileStatus") == "missing":
        raise ValidationException("This photo's image file is missing, so it cannot be added to a capture point")
    claimed = await db[svc.RECOVERED].find_one_and_update(
        {"_id": photo_id, "orgId": ctx.org_id, "status": "unassigned"},
        {"$set": {"status": "assigning", "updatedAt": _now()}},
        return_document=ReturnDocument.AFTER,
    )
    if not claimed:
        raise NotFoundException("unassigned recovered photo", photo_id)

    try:
        asset = dict(claimed.get("asset") or {})
        asset["stitchJobId"] = claimed.get("stitchJobId")
        label = pin.get("roomName") or pin.get("label") or f"Pin {pin.get('sequenceNumber', '')}".strip()
        capture_payload = {
            "id": f"c-{uuid.uuid4().hex[:12]}-{int(time.time())}",
            "roomId": pin["roomId"],
            "roomName": label,
            "pinId": str(pin.get("_id") or pin.get("id")),
            "floorPlanId": pin.get("floorPlanId"),
            "stitchJobId": claimed.get("stitchJobId"),
            "mediaAssets": [asset],
            "status": "review",
            "reviewStatus": "uploaded",
            "capturedAt": claimed.get("uploadedAt") or claimed.get("completedAt"),
            "recoveredFrom": photo_id,
        }
        created = await create_capture(capture_payload, ctx, db, None)
        capture = (created or {}).get("data") or {}
        await db[svc.RECOVERED].update_one(
            {"_id": photo_id, "orgId": ctx.org_id},
            {"$set": {
                "status": "assigned",
                "captureId": capture.get("id"),
                "assignedToPinId": str(pin.get("_id") or pin.get("id")),
                "assignedBy": ctx.user_id,
                "assignedAt": _now(),
                "updatedAt": _now(),
            }},
        )
        return success_response(data={"captureId": capture.get("id")}, message="Photo added to the capture point")
    except Exception:
        # Put it back so nothing is ever stuck in "assigning" and the photo can be tried again.
        await db[svc.RECOVERED].update_one(
            {"_id": photo_id, "orgId": ctx.org_id, "status": "assigning"},
            {"$set": {"status": "unassigned", "updatedAt": _now()}},
        )
        raise


@router.post("/recovered-photos/{photo_id}/dismiss", summary="Hide a recovered photo (kept, not deleted)")
async def dismiss_recovered_photo(
    photo_id: str,
    ctx: CallerContext,
    db: DB,
    _=Depends(require_manager_or_admin),
):
    res = await db[svc.RECOVERED].update_one(
        {"_id": photo_id, "orgId": ctx.org_id, "status": "unassigned"},
        {"$set": {"status": "dismissed", "updatedAt": _now()}},
    )
    if not res.matched_count:
        raise NotFoundException("unassigned recovered photo", photo_id)
    return success_response(data={"id": photo_id}, message="Photo hidden")
