"""Photos that were stitched and stored but are not attached to any capture.

Background: two tablets on one login could send the same capture id for two different photos, and the second write
replaced the first one's record. The first photo stayed in storage and its stitch job still says it finished, but no
capture points to it any more, so it never shows in the Capture Gallery.

This service lists those photos and keeps them in their OWN collection (`recovered_photos`). Nothing here reads or
writes `captures`, `capture_pins`, `tours` or the analysis data, so adding photos cannot change any existing number.
A photo only becomes a normal capture when a person assigns it to a capture point (see the endpoint).
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo.errors import BulkWriteError

RECOVERED = "recovered_photos"
_CAMERA_NAME = re.compile(r"IMG_(\d{8})_(\d{6})")
_MEDIA_FIELDS = ("original_url", "originalFileUrl", "processedPanoramaUrl", "processed_panorama_url")
_ASSET_URL_FIELDS = ("original_url", "original_file_url", "processed_panorama_url")


def _key(url: Any) -> str:
    """A media URL without its signature/expiry query, so the same file always compares equal."""
    return str(url or "").split("?")[0]


def camera_time(filename: Any) -> str | None:
    """`IMG_20261204_113750_00_259.insp` -> `2026-12-04T11:37:50` (the camera's own clock)."""
    m = _CAMERA_NAME.search(str(filename or ""))
    if not m:
        return None
    d, t = m.group(1), m.group(2)
    return f"{d[0:4]}-{d[4:6]}-{d[6:8]}T{t[0:2]}:{t[2:4]}:{t[4:6]}"


def _asset_keys(asset: dict[str, Any] | None) -> set[str]:
    keys = {_key((asset or {}).get(f)) for f in _ASSET_URL_FIELDS}
    keys.discard("")
    return keys


def _capture_keys(cap: dict[str, Any]) -> set[str]:
    keys = {_key(cap.get(f)) for f in _MEDIA_FIELDS}
    for a in cap.get("mediaAssets") or cap.get("media_assets") or []:
        if isinstance(a, dict):
            keys |= _asset_keys(a)
    keys.discard("")
    return keys


async def referenced_media_keys(db: AsyncIOMotorDatabase, org_id: str) -> set[str]:
    keys: set[str] = set()
    projection = {f: 1 for f in (*_MEDIA_FIELDS, "mediaAssets", "media_assets")}
    async for cap in db["captures"].find({"orgId": org_id}, projection):
        keys |= _capture_keys(cap)
    return keys


def _iso(value: Any) -> str | None:
    if isinstance(value, datetime):
        return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()
    return str(value) if value else None


async def find_unattached(db: AsyncIOMotorDatabase, org_id: str) -> list[dict[str, Any]]:
    """Finished stitch jobs whose photo no capture points to and that are not already recovered."""
    referenced = await referenced_media_keys(db, org_id)
    already = {
        str(d.get("stitchJobId"))
        async for d in db[RECOVERED].find({"orgId": org_id}, {"stitchJobId": 1})
    }
    found: list[dict[str, Any]] = []
    async for job in db["capture_stitch_jobs"].find({"orgId": org_id, "status": "completed"}):
        asset = job.get("asset") if isinstance(job.get("asset"), dict) else None
        keys = _asset_keys(asset)
        if not keys or keys & referenced or str(job["_id"]) in already:
            continue
        found.append(job)
    return found


def _doc_from_job(job: dict[str, Any], org_id: str) -> dict[str, Any]:
    asset = dict(job.get("asset") or {})
    asset["stitchJobId"] = str(job["_id"])
    rid = f"rec-{job['_id']}"
    return {
        "_id": rid,
        "id": rid,
        "orgId": org_id,
        "stitchJobId": str(job["_id"]),
        "filename": str(job.get("filename") or ""),
        "cameraTimeLocal": camera_time(job.get("filename")),
        "uploadedAt": _iso(job.get("createdAt")),
        "completedAt": _iso(job.get("completedAt")),
        "asset": asset,
        "status": "unassigned",
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }


async def import_unattached(db: AsyncIOMotorDatabase, org_id: str, *, apply: bool) -> dict[str, Any]:
    """Add every unattached photo to `recovered_photos`. Dry run (apply=False) writes nothing. Safe to run twice."""
    jobs = await find_unattached(db, org_id)
    result: dict[str, Any] = {"found": len(jobs), "imported": 0, "dryRun": not apply}
    if not apply or not jobs:
        return result
    docs = [_doc_from_job(j, org_id) for j in jobs]
    try:
        res = await db[RECOVERED].insert_many(docs, ordered=False)
        result["imported"] = len(res.inserted_ids)
    except BulkWriteError as exc:           # a photo that was added meanwhile is simply skipped
        result["imported"] = int(exc.details.get("nInserted", 0))
    return result


def public_view(doc: dict[str, Any]) -> dict[str, Any]:
    asset = doc.get("asset") or {}
    return {
        "id": doc["_id"],
        "filename": doc.get("filename"),
        "cameraTimeLocal": doc.get("cameraTimeLocal"),
        "uploadedAt": doc.get("uploadedAt"),
        "status": doc.get("status"),
        "captureId": doc.get("captureId"),
        "assignedToPinId": doc.get("assignedToPinId"),
        "originalUrl": asset.get("original_url") or asset.get("original_file_url"),
        "panoramaUrl": asset.get("processed_panorama_url") or asset.get("original_url"),
        "thumbnailUrl": asset.get("thumbnail_url") or asset.get("preview_url"),
    }
