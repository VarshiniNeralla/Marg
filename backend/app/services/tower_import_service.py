"""
Copying every floor plan and its capture points from one tower into another, as a job that runs on the server.

The job lives in the database (``tower_import_jobs``), not in the browser: closing the page, signing out or a restart
of the server does not lose it. ``recover_orphaned_jobs`` continues unfinished jobs when the server starts.

How a floor can never end up half copied without anyone noticing:
  1. the new plan is saved first, marked ``importState: "copying"``;
  2. its points are written in bulk under ids derived from (new plan, source point), so repeating the step after an
     interruption adds only what is missing and can never add a point twice;
  3. the mark is removed only after the points were read back and every expected one is there.
A plan that still carries the mark is finished by the next run instead of being skipped as "already has a floor plan".

Before the job is called finished, and before anyone is told so, every copied floor is checked once more (``_recheck``).

Additive only: a floor that has its own plan or points is left exactly as it is.

The same job also copies the points of ONE floor onto other floors of its tower ("Copy Capture Points",
``kind: "points"``, see ``fill_floor``).
"""
from __future__ import annotations

import asyncio
import hashlib
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Awaitable, Callable, Optional

from bson import ObjectId
from loguru import logger
from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo import UpdateOne

from app.core.exceptions import ValidationException

COLLECTION = "tower_import_jobs"
QUEUED, RUNNING = "queued", "running"
COMPLETED, PARTIAL, FAILED = "completed", "partial", "failed"
ACTIVE = (QUEUED, RUNNING)
COPYING = "copying"
TOWER, POINTS = "tower", "points"
# The saved source points are only needed by the copy itself.
_LIGHT = {"sourcePoints": 0}

RETRY_DELAYS = (1.0, 4.0, 15.0, 40.0)
_WRITE_CHUNK = 500
# A running job refreshes its heartbeat at least once per floor; this long without one means nobody is working on it.
_ABANDONED_AFTER = timedelta(minutes=5)
_LIST_FINISHED_FOR = timedelta(hours=24)

_tasks: dict[str, "asyncio.Task[None]"] = {}
_tower_locks: dict[str, asyncio.Lock] = {}
_start_lock = asyncio.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: Any) -> Optional[datetime]:
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _iso(value: Any) -> Optional[str]:
    moment = _aware(value)
    return moment.isoformat() if moment else None


def _key(doc: dict[str, Any]) -> str:
    return str(doc.get("id") or doc.get("_id") or "")


def _ids(doc: dict[str, Any]) -> list[str]:
    return list({str(doc.get("_id") or ""), str(doc.get("id") or "")} - {""})


def _match_id(value: str) -> dict[str, Any]:
    ids: list[Any] = [value, ObjectId(value)] if ObjectId.is_valid(value) else [value]
    return {"$in": ids}


def floor_number(floor: dict[str, Any]) -> Optional[int]:
    try:
        return int(floor.get("number"))
    except (TypeError, ValueError):
        return None


def _names(pin: dict[str, Any]) -> tuple[str, str]:
    flat = str(pin.get("flatName") or pin.get("flat_name") or "").strip()
    room = str(pin.get("roomName") or pin.get("room_name") or "").strip()
    return flat, room


def _position(pin: dict[str, Any]) -> Optional[tuple[float, float]]:
    try:
        return float(pin["x"]), float(pin["y"])
    except (KeyError, TypeError, ValueError):
        return None


def _copyable(pins: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """The points to copy, and how many cannot be (no flat or room name, or no position). An exact repeat of a point
    (same place, same names) is copied once."""
    seen: set[tuple[Any, ...]] = set()
    good: list[dict[str, Any]] = []
    left_out = 0
    for pin in pins:
        flat, room = _names(pin)
        place = _position(pin)
        if not flat or not room or place is None:
            left_out += 1
            continue
        same = (round(place[0], 3), round(place[1], 3), flat, room)
        if same in seen:
            continue
        seen.add(same)
        good.append(pin)
    return good, left_out


async def _pins_of(db: AsyncIOMotorDatabase, org_id: str, where: dict[str, Any]) -> list[dict[str, Any]]:
    return await db["capture_pins"].find({"orgId": org_id, **where}).sort(
        [("sequenceNumber", 1), ("_id", 1)]
    ).to_list(length=None)


async def _write_points(
    db: AsyncIOMotorDatabase, *, org_id: str, plan: dict[str, Any], source: list[dict[str, Any]], created_by: str,
    first_seq: int = 1, copy_job_id: str = "",
) -> list[str]:
    """Write a copy of every point in ``source`` onto ``plan``; returns their ids. Repeating it changes nothing.

    ``copy_job_id`` makes the ids belong to one copy: a plan that is emptied and filled again must get new ids, because
    browsers remember the ids of deleted points and would keep hiding them."""
    from app.services.predefined_pins_service import room_upsert_update

    plan_id, floor_id = _key(plan), plan.get("floorId")
    now = _now()
    rooms: list[UpdateOne] = []
    pins: list[UpdateOne] = []
    pin_ids: list[str] = []
    for seq, src in enumerate(source, start=first_seq):
        flat, room = _names(src)
        x, y = _position(src) or (0.0, 0.0)
        pin_id = hashlib.sha256(f"{plan_id}:{copy_job_id}:{_key(src)}".encode()).hexdigest()[:24]
        room_id = f"{floor_id}-predef-{pin_id[:12]}"
        fields = room_upsert_update(plan, room_id=room_id, org_id=org_id, room_name=room, seq=seq, now=now)
        room_doc = {**fields["$setOnInsert"], **fields["$set"]}
        room_doc.pop("_id")
        rooms.append(UpdateOne({"_id": room_id}, {"$setOnInsert": room_doc}, upsert=True))
        pins.append(UpdateOne({"_id": pin_id}, {"$setOnInsert": {
            "id": pin_id, "orgId": org_id, "floorPlanId": plan_id, "floorId": floor_id,
            "towerId": plan.get("towerId"), "projectId": plan.get("projectId"), "roomId": room_id,
            "sequenceNumber": seq, "x": x, "y": y, "flatName": flat, "roomName": room,
            "label": str(src.get("label") or room).strip(), "source": "copied", "isPredefined": True,
            "captureIds": [], "copiedFromPinId": _key(src), "createdBy": created_by or "system",
            "createdAt": now, "updatedAt": now, **({"copyJobId": copy_job_id} if copy_job_id else {}),
        }}, upsert=True))
        pin_ids.append(pin_id)
    # Rooms first: a point must never exist without its room.
    for coll, ops in (("rooms", rooms), ("capture_pins", pins)):
        for i in range(0, len(ops), _WRITE_CHUNK):
            await db[coll].bulk_write(ops[i:i + _WRITE_CHUNK], ordered=False)
    return pin_ids


async def _count_ids(db: AsyncIOMotorDatabase, collection: str, org_id: str, ids: list[str]) -> int:
    total = 0
    for i in range(0, len(ids), _WRITE_CHUNK):
        total += await db[collection].count_documents({"orgId": org_id, "_id": {"$in": ids[i:i + _WRITE_CHUNK]}})
    return total


async def copy_floor(
    db: AsyncIOMotorDatabase,
    *,
    org_id: str,
    source_floor: dict[str, Any],
    target_tower_id: str,
    project_id: str,
    created_by: str,
    display_name: str,
    job_id: str = "",
) -> dict[str, Any]:
    """Copy one floor. ``status`` is "copied", "skipped" (with ``reason``) or "empty" (the source has no plan)."""
    lock = _tower_locks.setdefault(target_tower_id, asyncio.Lock())
    async with lock:  # two requests for the same tower must never both decide that a floor is free
        return await _copy_floor_locked(
            db, org_id=org_id, source_floor=source_floor, target_tower_id=target_tower_id, project_id=project_id,
            created_by=created_by, display_name=display_name, job_id=job_id,
        )


async def _copy_floor_locked(
    db: AsyncIOMotorDatabase, *, org_id: str, source_floor: dict[str, Any], target_tower_id: str, project_id: str,
    created_by: str, display_name: str, job_id: str,
) -> dict[str, Any]:
    from app.api.v1.endpoints.workflow import _PLAN_IDENTITY_FIELDS, _stamp_uploader, _with_tenant

    ctx: Any = SimpleNamespace(org_id=org_id)
    number = floor_number(source_floor)
    label = str(source_floor.get("label") or (f"Floor {number}" if number is not None else "Floor"))
    out: dict[str, Any] = {"floor": label, "number": number, "pins": 0, "leftOut": 0, "floorCreated": False}
    if number is None:
        return {**out, "status": "skipped", "reason": "it has no floor number"}

    source_plans = await db["floor_plans"].find(
        {"orgId": org_id, "floorId": {"$in": _ids(source_floor)}}
    ).sort("createdAt", -1).to_list(length=None)
    if not source_plans:
        return {**out, "status": "empty"}

    target_floor = await db["floors"].find_one({"orgId": org_id, "towerId": target_tower_id, "number": number})
    plan: Optional[dict[str, Any]] = None
    if target_floor:
        there = await db["floor_plans"].find({"orgId": org_id, "floorId": {"$in": _ids(target_floor)}}).to_list(length=None)
        unfinished = [p for p in there if p.get("importState") == COPYING]
        if job_id and len(there) == 1 and not unfinished and there[0].get("importJobId") == job_id:
            # Finished by this very job just before it was interrupted: report it, do not call it "skipped".
            done = await db["capture_pins"].count_documents({"orgId": org_id, "floorPlanId": {"$in": _ids(there[0])}})
            return {**out, "status": "copied", "pins": done, "plan": there[0], "floorDoc": target_floor}
        if len(there) != len(unfinished) or len(unfinished) > 1:
            return {**out, "status": "skipped", "reason": "already has a floor plan"}
        if unfinished:
            plan = unfinished[0]
            source_ids = {i for p in source_plans for i in _ids(p)}
            if str(plan.get("copiedFromFloorPlanId") or "") not in source_ids:
                return {**out, "status": "skipped", "reason": "partly copied from another tower; remove its floor plan first"}
        elif await db["capture_pins"].find_one({"orgId": org_id, "floorId": {"$in": _ids(target_floor)}}, {"_id": 1}):
            return {**out, "status": "skipped", "reason": "already has capture points"}

    # Which plan of the source floor: when it was uploaded again, the points may still sit on the older record.
    if plan:
        source_plan = next(p for p in source_plans if str(plan["copiedFromFloorPlanId"]) in _ids(p))
        raw = await _pins_of(db, org_id, {"floorPlanId": {"$in": _ids(source_plan)}})
    else:
        source_plan, raw = source_plans[0], []
        for candidate in source_plans:
            found = await _pins_of(db, org_id, {"floorPlanId": {"$in": _ids(candidate)}})
            if len(_copyable(found)[0]) > len(_copyable(raw)[0]):
                source_plan, raw = candidate, found
        if not raw:
            raw = await _pins_of(db, org_id, {"floorPlanId": {"$in": _ids(source_plan)}})
    if not _copyable(raw)[0]:
        # Points that kept the id of a plan that no longer exists.
        raw = await _pins_of(db, org_id, {"floorId": {"$in": _ids(source_floor)}}) or raw
    points, left_out = _copyable(raw)

    if not target_floor:
        floor_id = f"{target_tower_id}-f{number}-{ObjectId()}"
        target_floor = _with_tenant({
            "id": floor_id, "towerId": target_tower_id, "number": number, "label": label,
            **({"projectId": project_id} if project_id else {}),
        }, ctx)
        await db["floors"].insert_one(target_floor)
        await db["towers"].update_one({"_id": _match_id(target_tower_id), "orgId": org_id}, {"$inc": {"floors": 1}})
        if project_id:
            await db["projects"].update_one({"_id": _match_id(project_id), "orgId": org_id}, {"$inc": {"floors": 1}})
        out["floorCreated"] = True

    if not plan:
        fields = {k: v for k, v in source_plan.items() if k not in _PLAN_IDENTITY_FIELDS and k not in ("importState", "importJobId", "pointsCopyJobId")}
        fields.update({
            "id": str(ObjectId()), "towerId": target_tower_id, "floorId": _key(target_floor),
            "floorLabel": str(target_floor.get("label") or label), "pinsVisible": True, "pinLayoutStatus": "draft",
            "needsReannotate": False, "copiedFromFloorPlanId": _key(source_plan), "importState": COPYING,
            **({"importJobId": job_id} if job_id else {}),
        })
        owner_project = project_id or source_plan.get("projectId")
        if owner_project:
            fields["projectId"] = owner_project
        _stamp_uploader(fields, display_name)
        plan = _with_tenant(fields, ctx)
        await db["floor_plans"].insert_one(plan)

    plan_id = _key(plan)
    pin_ids = await _write_points(db, org_id=org_id, plan=plan, source=points, created_by=created_by)
    await db["floors"].update_one(
        {"orgId": org_id, "_id": target_floor["_id"]}, {"$set": {"floorPlanId": plan_id, "updatedAt": _now()}})

    # Read back what is stored before calling the floor done.
    saved = await _count_ids(db, "capture_pins", org_id, pin_ids)
    if saved != len(pin_ids):
        raise RuntimeError(f"only {saved} of {len(pin_ids)} points were saved")
    finished = await db["floor_plans"].update_one(
        {"_id": plan["_id"], "orgId": org_id},
        {"$set": {
            "pinLayoutStatus": "ready" if pin_ids else "draft", "updatedAt": _now(),
            **({"importJobId": job_id} if job_id else {}),
        }, "$unset": {"importState": ""}},
    )
    if not finished.matched_count:
        # Someone deleted the new plan while its points were being written: take back what was just added.
        mine = {"orgId": org_id, "_id": {"$in": pin_ids}, "captureIds": []}
        room_ids = [p["roomId"] async for p in db["capture_pins"].find(mine, {"roomId": 1})]
        await db["capture_pins"].delete_many(mine)
        await db["rooms"].delete_many({"orgId": org_id, "_id": {"$in": room_ids}})
        return {**out, "status": "skipped", "reason": "its new floor plan was deleted during the copy"}
    return {
        **out, "status": "copied", "pins": len(pin_ids), "leftOut": left_out, "pinIds": pin_ids,
        "plan": await db["floor_plans"].find_one({"_id": plan["_id"]}),
        "floorDoc": await db["floors"].find_one({"_id": target_floor["_id"]}),
    }


async def floor_layout(
    db: AsyncIOMotorDatabase, org_id: str, floor: dict[str, Any], plan_id: str = "",
) -> tuple[list[dict[str, Any]], int]:
    """The points of ``floor`` to copy (only what a copy needs), and how many have no flat or room name."""
    plans = await db["floor_plans"].find(
        {"orgId": org_id, "floorId": {"$in": _ids(floor)}}).sort("createdAt", -1).to_list(length=None)
    plans.sort(key=lambda p: plan_id not in _ids(p))   # the plan that was asked for first, then the newest
    best, left_out = [], 0
    for plan in plans:
        found, without = _copyable(await _pins_of(db, org_id, {"floorPlanId": {"$in": _ids(plan)}}))
        if len(found) > len(best):
            best, left_out = found, without
        if best and plan_id in _ids(plan):
            break
    if not best:   # points that kept the id of a plan that no longer exists
        best, left_out = _copyable(await _pins_of(db, org_id, {"floorId": {"$in": _ids(floor)}}))
    layout = []
    for pin in best:
        flat, room = _names(pin)
        x, y = _position(pin) or (0.0, 0.0)
        layout.append({"id": _key(pin), "x": x, "y": y, "flatName": flat, "roomName": room, "label": str(pin.get("label") or room)})
    return layout, left_out


# "No photos", in a form that can only err on the safe side: what does not clearly match is kept.
_NO_PHOTOS = {"$and": [{"$or": [{f: []}, {f: None}]} for f in ("captureIds", "capture_ids")]}


def _backup_id(job_id: str, floor_id: str) -> str:
    return f"points-{job_id}-{floor_id}"


async def fill_floor(
    db: AsyncIOMotorDatabase, *, org_id: str, target_floor: dict[str, Any], source: list[dict[str, Any]], replace: bool,
    created_by: str, job_id: str,
) -> dict[str, Any]:
    """Put the points of ``source`` on one floor. Safe to repeat with the same ``job_id`` after an interruption.

    Without ``replace`` a floor that has any point is left exactly as it is. With it, the order is: save the old points
    whole (``capture_pin_backups``), write the new ones, count them, and only then remove the old empty ones. A point
    with photos is never removed, also when the photo arrives while this runs."""
    async with _tower_locks.setdefault(str(target_floor.get("towerId") or ""), asyncio.Lock()):
        return await _fill_floor_locked(
            db, org_id=org_id, target_floor=target_floor, source=source, replace=replace, created_by=created_by, job_id=job_id)


async def _fill_floor_locked(
    db: AsyncIOMotorDatabase, *, org_id: str, target_floor: dict[str, Any], source: list[dict[str, Any]], replace: bool,
    created_by: str, job_id: str,
) -> dict[str, Any]:
    from app.services.pin_integrity import is_covered_by_captured_pin, names_to_fill_from_layout

    pins_c, plans_c = db["capture_pins"], db["floor_plans"]
    out: dict[str, Any] = {"floor": str(target_floor.get("label") or "Floor"), "pins": 0, "replaced": 0, "kept": 0}
    plans = await plans_c.find(
        {"orgId": org_id, "floorId": {"$in": _ids(target_floor)}}).sort("createdAt", -1).to_list(length=None)
    if not plans:
        return {**out, "status": "skipped", "reason": "no floor plan uploaded"}
    for plan in plans:
        stale = plan.get("pointsCopyJobId")
        if stale and stale != job_id:
            # An earlier copy gave up in the middle of this floor: take back only what that copy added.
            await pins_c.delete_many({"orgId": org_id, "floorPlanId": {"$in": _ids(plan)}, "copyJobId": stale, **_NO_PHOTOS})
            await plans_c.update_one({"_id": plan["_id"], "orgId": org_id}, {"$unset": {"pointsCopyJobId": ""}})

    plan_ids = [i for p in plans for i in _ids(p)]
    here = await _pins_of(db, org_id, {"$or": [{"floorId": {"$in": _ids(target_floor)}}, {"floorPlanId": {"$in": plan_ids}}]})
    mine = [p for p in here if p.get("copyJobId") == job_id]
    others = [p for p in here if p.get("copyJobId") != job_id]
    if others and not replace and not mine:
        await plans_c.update_many({"orgId": org_id, "pointsCopyJobId": job_id, "_id": {"$in": [p["_id"] for p in plans]}},
                                  {"$unset": {"pointsCopyJobId": ""}})
        return {**out, "status": "skipped", "reason": "already has capture points"}
    # The plan that holds the floor's points: after a new upload they can still sit on the older record.
    owned = [sum(1 for p in (mine or others) if p.get("floorPlanId") in _ids(plan)) for plan in plans]
    plan = plans[owned.index(max(owned))]
    plan_id = _key(plan)

    backup_id = _backup_id(job_id, _key(target_floor))
    old: dict[str, dict[str, Any]] = {}   # the floor as it was before this copy, by point id
    if replace and others:
        # Saved once, before the first change; a repeated attempt must not overwrite it with a half replaced floor.
        await db["capture_pin_backups"].update_one({"_id": backup_id}, {"$setOnInsert": {
            "orgId": org_id, "floorId": _key(target_floor), "floorPlanId": plan_id, "reason": "bulk replace", "jobId": job_id,
            "pins": others, "removedPinIds": [], "createdBy": created_by, "createdAt": _now(),
        }}, upsert=True)
        saved = await db["capture_pin_backups"].find_one({"_id": backup_id})
        old = {str(p.get("_id")): p for p in (saved or {}).get("pins") or []}
    rooms = list({str(p.get("roomId") or p.get("room_id") or "") for p in others} - {""})
    photographed = {str(r) for r in await db["captures"].distinct("roomId", {"orgId": org_id, "roomId": {"$in": rooms}})} if rooms else set()

    def has_photos(pin: dict[str, Any]) -> bool:
        return bool(pin.get("captureIds") or pin.get("capture_ids")) or str(pin.get("roomId") or pin.get("room_id") or "") in photographed

    kept = [p for p in others if has_photos(p)]
    # Every old point without photos goes, also one without a name: uploading a new plan clears the names of the points
    # on it, and leaving those behind would mix two layouts. What was added after the backup was saved stays.
    going = [p for p in others if str(p["_id"]) in old and not has_photos(p)]
    leaving = {str(p["_id"]) for p in going}
    staying = [p for p in others if str(p["_id"]) not in leaving]
    fills: list[tuple[Any, dict[str, str]]] = []
    for pin in staying if replace else []:   # only ever fills a missing name, from the layout that is being copied
        fill = names_to_fill_from_layout(pin, source)
        if fill:
            fills.append((pin["_id"], fill))
            pin.update(fill)
    named = {_names(p) for p in staying if all(_names(p))}
    wanted = [p for p in source if _names(p) not in named and not is_covered_by_captured_pin(p["x"], p["y"], kept)] if replace else source

    await plans_c.update_one({"_id": plan["_id"], "orgId": org_id}, {"$set": {"pointsCopyJobId": job_id}})
    last_seq = max([int(p.get("sequenceNumber") or 0) for p in staying], default=0) if replace else 0
    pin_ids = await _write_points(
        db, org_id=org_id, plan=plan, source=wanted, created_by=created_by, first_seq=last_seq + 1, copy_job_id=job_id)
    saved_count = await _count_ids(db, "capture_pins", org_id, pin_ids)
    if saved_count != len(pin_ids):
        raise RuntimeError(f"only {saved_count} of {len(pin_ids)} points were saved")

    # The new points are all there. Now the old empty ones can go.
    for pin_id, fill in fills:
        await pins_c.update_one(
            {"_id": pin_id, "orgId": org_id}, {"$set": {**fill, "labelsFilledFromImport": True, "updatedAt": _now()}})
    extra = [p["_id"] for p in mine if str(p["_id"]) not in set(pin_ids)]
    if extra:
        await pins_c.delete_many({"orgId": org_id, "_id": {"$in": extra}, **_NO_PHOTOS})
    late = 0
    if going:
        ids = [p["_id"] for p in going]
        # Noted first: if this stops right after the removal, the repeat no longer finds these points.
        await db["capture_pin_backups"].update_one({"_id": backup_id}, {"$addToSet": {"removedPinIds": {"$each": [str(i) for i in ids]}}})
        await pins_c.delete_many({"orgId": org_id, "_id": {"$in": ids}, **_NO_PHOTOS})
        left = await pins_c.find({"orgId": org_id, "_id": {"$in": ids}}).to_list(length=None)
        if stuck := [p for p in left if not has_photos(p)]:   # only a photo that has just arrived may keep a point
            raise RuntimeError(f"{len(stuck)} of its old points could not be removed")
        still = [str(p["_id"]) for p in left]
        late = len(still)
        if still:
            await db["capture_pin_backups"].update_one({"_id": backup_id}, {"$pull": {"removedPinIds": {"$in": still}}})
    if old:
        saved = await db["capture_pin_backups"].find_one({"_id": backup_id}, {"removedPinIds": 1})
        out["replaced"] = len((saved or {}).get("removedPinIds") or [])
    finished = await plans_c.update_one({"_id": plan["_id"], "orgId": org_id}, {"$set": {
        "pinLayoutStatus": "ready", "needsReannotate": False, "pinsVisible": True, "updatedAt": _now(),
    }, "$unset": {"pointsCopyJobId": ""}})
    if not finished.matched_count:
        await pins_c.delete_many({"orgId": org_id, "_id": {"$in": pin_ids}, **_NO_PHOTOS})
        return {**out, "status": "skipped", "reason": "its floor plan was deleted during the copy"}
    return {**out, "status": "copied", "pins": len(pin_ids), "kept": len(kept) + late, "plan": plan}


def busy_message(job: dict[str, Any], then: str) -> str:
    what = (f"Points are still being copied in {job['targetTowerName']}." if job.get("kind") == POINTS
            else f"{job['sourceTowerName']} is still being copied into {job['targetTowerName']}.")
    return f"{what} {then}"


def serialize_job(job: dict[str, Any]) -> dict[str, Any]:
    results = job.get("results") or []

    def listed(status: str) -> list[dict[str, str]]:
        return [{"floor": r.get("floor", ""), "reason": r.get("reason", "")} for r in results if r.get("status") == status]

    return {
        "jobId": str(job["_id"]),
        "kind": job.get("kind") or TOWER,
        "sourceFloor": job.get("sourceFloorLabel") or "",
        "floorsReplaced": sum(1 for r in results if r.get("replaced")),
        "pinsKept": sum(int(r.get("kept") or 0) for r in results),
        "projectId": job.get("projectId", ""),
        "targetTowerId": job.get("targetTowerId", ""),
        "targetTowerName": job.get("targetTowerName", ""),
        "sourceTowerId": job.get("sourceTowerId", ""),
        "sourceTowerName": job.get("sourceTowerName", ""),
        "state": job.get("state", QUEUED),
        "floorsTotal": len(job.get("floorIds") or []),
        "floorsDone": len(results),
        "floorsCopied": sum(1 for r in results if r.get("status") == "copied"),
        "pinsCopied": sum(int(r.get("pins") or 0) for r in results if r.get("status") == "copied"),
        "pinsLeftOut": int(job.get("sourceLeftOut") or 0) + sum(int(r.get("leftOut") or 0) for r in results),
        "skipped": listed("skipped"),
        "failed": listed("failed"),
        "changed": [{"floor": c.get("floor", ""), "reason": c.get("reason", "")} for c in job.get("changed") or []],
        "currentFloor": job.get("currentFloor") or "",
        "error": job.get("error") or "",
        "startedById": job.get("createdBy") or "",
        "startedByName": job.get("createdByName") or "",
        "createdAt": _iso(job.get("createdAt")),
        "finishedAt": _iso(job.get("finishedAt")),
    }


async def active_job_touching(db: AsyncIOMotorDatabase, org_id: str, *tower_ids: str) -> Optional[dict[str, Any]]:
    return await db[COLLECTION].find_one({
        "orgId": org_id, "state": {"$in": list(ACTIVE)},
        "$or": [{"targetTowerId": {"$in": list(tower_ids)}}, {"sourceTowerId": {"$in": list(tower_ids)}}],
    }, _LIGHT)


class TowerImportService:
    def __init__(self, db: AsyncIOMotorDatabase):
        self._db = db
        self._jobs = db[COLLECTION]

    async def start(
        self, *, org_id: str, project_id: str, source: dict[str, Any], target: dict[str, Any], user_id: str, user_name: str,
    ) -> dict[str, Any]:
        """Save the job and start it. Asking again for the same copy while it runs returns the running one."""
        source_id, target_id = _key(source), _key(target)
        async with _start_lock:
            async for job in self._jobs.find({"orgId": org_id, "state": {"$in": list(ACTIVE)}}, _LIGHT):
                if job.get("kind") != POINTS and job["targetTowerId"] == target_id and job["sourceTowerId"] == source_id:
                    self._ensure_running(job)
                    return job
                busy = {job["targetTowerId"], job["sourceTowerId"]}
                # Several towers may read from the same source at once; anything else would copy unfinished floors.
                if target_id in busy or source_id == job["targetTowerId"]:
                    raise ValidationException(busy_message(job, "Wait for that to finish, then try again."))
            floors = await self._db["floors"].find({"orgId": org_id, "towerId": source_id}).to_list(length=None)
            with_plan = set(await self._db["floor_plans"].distinct(
                "floorId", {"orgId": org_id, "floorId": {"$in": [i for f in floors for i in _ids(f)]}}))
            todo = sorted(
                (f for f in floors if with_plan & set(_ids(f))),
                key=lambda f: (floor_number(f) is None, floor_number(f) or 0),
            )
            if not todo:
                raise ValidationException(f"{source.get('name') or 'That tower'} has no floor plans to copy")
            job = self._new_job(org_id, project_id, source, target, [_key(f) for f in todo], user_id, user_name)
            await self._jobs.insert_one(job)
        self._dispatch(job["_id"])
        return job

    @staticmethod
    def _new_job(
        org_id: str, project_id: str, source: dict[str, Any], target: dict[str, Any], floor_ids: list[str],
        user_id: str, user_name: str, **more: Any,
    ) -> dict[str, Any]:
        now = _now()
        return {
            "_id": str(uuid.uuid4()), "kind": TOWER, "orgId": org_id, "projectId": project_id,
            "targetTowerId": _key(target), "targetTowerName": str(target.get("name") or "this tower"),
            "sourceTowerId": _key(source), "sourceTowerName": str(source.get("name") or "another tower"),
            "state": QUEUED, "floorIds": floor_ids, "results": [], "currentFloor": "", "error": "",
            "createdBy": str(user_id or ""), "createdByName": user_name, "createdAt": now, "updatedAt": now,
            "heartbeatAt": now, "finishedAt": None, "notifiedAt": None, **more,
        }

    async def start_points(
        self, *, org_id: str, project_id: str, tower: dict[str, Any], source_floor: dict[str, Any], source_plan_id: str,
        floor_ids: list[str], replace: bool, user_id: str, user_name: str,
    ) -> dict[str, Any]:
        """Copy the points of one floor onto other floors of its tower. The points are saved with the job, so that every
        floor gets the same ones, whatever happens to the source floor meanwhile."""
        tower_id, source_id = _key(tower), _key(source_floor)
        async with _start_lock:
            if job := await active_job_touching(self._db, org_id, tower_id):
                if (job.get("kind") == POINTS and job["sourceFloorId"] == source_id and bool(job["replace"]) == replace
                        and set(job["floorIds"]) == set(floor_ids)):
                    self._ensure_running(job)
                    return job
                raise ValidationException(busy_message(job, "Wait for that to finish, then try again."))
            layout, left_out = await floor_layout(self._db, org_id, source_floor, source_plan_id)
            if not layout:
                raise ValidationException(
                    f"{source_floor.get('label') or 'That floor'} has no points with a flat and room name to copy")
            job = self._new_job(
                org_id, project_id, tower, tower, floor_ids, user_id, user_name, kind=POINTS, replace=replace,
                sourceFloorId=source_id, sourceFloorLabel=str(source_floor.get("label") or "a floor"),
                sourcePoints=layout, sourceLeftOut=left_out,
            )
            await self._jobs.insert_one(job)
        self._dispatch(job["_id"])
        return job

    async def removed_points(self, org_id: str, job_id: str) -> list[str]:
        """The old points a "replace" took off its floors, so that the browser drops exactly those."""
        saved = await self._db["capture_pin_backups"].find(
            {"orgId": org_id, "jobId": job_id}, {"removedPinIds": 1}).to_list(length=None)
        return [i for b in saved for i in b.get("removedPinIds") or []]

    async def list(self, org_id: str, project_ids: Optional[list[str]] = None) -> list[dict[str, Any]]:
        """Running jobs, and those that ended in the last day. ``project_ids`` limits it to a manager's projects."""
        query: dict[str, Any] = {"orgId": org_id, "$or": [
            {"state": {"$in": list(ACTIVE)}}, {"finishedAt": {"$gte": _now() - _LIST_FINISHED_FOR}},
        ]}
        if project_ids is not None:
            query["projectId"] = {"$in": project_ids}
        jobs = await self._jobs.find(query, _LIGHT).sort("createdAt", -1).to_list(length=50)
        for job in jobs:
            self._ensure_running(job)
        return jobs

    def _ensure_running(self, job: dict[str, Any]) -> None:
        """Pick up a job that is marked as running although nobody works on it any more."""
        beat = _aware(job.get("heartbeatAt"))
        if job["state"] in ACTIVE and job["_id"] not in _tasks and (not beat or _now() - beat > _ABANDONED_AFTER):
            logger.warning("[tower-import] continuing abandoned job={}", job["_id"])
            self._dispatch(job["_id"])

    def _dispatch(self, job_id: str) -> None:
        if job_id in _tasks:
            return
        task = asyncio.create_task(self.run(job_id))
        _tasks[job_id] = task
        task.add_done_callback(lambda _t: _tasks.pop(job_id, None))

    async def recover_orphaned_jobs(self) -> None:
        """Called once when the server starts: continue what was running, and tell users about what ended unannounced."""
        async for job in self._jobs.find({"state": {"$in": list(ACTIVE)}}, _LIGHT):
            logger.info("[tower-import] continuing job={} after a restart", job["_id"])
            self._dispatch(job["_id"])
        async for job in self._jobs.find({
            "state": {"$in": [COMPLETED, PARTIAL, FAILED]}, "notifiedAt": None, "finishedAt": {"$gte": _now() - _LIST_FINISHED_FOR},
        }, _LIGHT):
            await self._notify(job["_id"])

    async def _retrying(self, what: str, call: Callable[[], Awaitable[Any]]) -> Any:
        for delay in (*RETRY_DELAYS, None):
            try:
                return await call()
            except Exception as exc:
                if delay is None:
                    raise
                logger.warning("[tower-import] {} failed, trying again in {}s: {!r}", what, delay, exc)
                await asyncio.sleep(delay)

    async def run(self, job_id: str) -> None:
        try:
            await self._run(job_id)
        except Exception as exc:
            logger.exception("[tower-import] job={} stopped", job_id)
            try:
                await self._finish(job_id, FAILED, f"The copy stopped unexpectedly ({type(exc).__name__}).")
            except Exception:
                # The database itself is away. The job stays marked as running and is continued later.
                logger.error("[tower-import] job={} could not be closed; it will be continued", job_id)

    async def _run(self, job_id: str) -> None:
        job = await self._retrying("reading the job", lambda: self._jobs.find_one({"_id": job_id}))
        if not job or job["state"] not in ACTIVE:
            return
        org_id, points = job["orgId"], job.get("kind") == POINTS
        finished = {r["floorId"] for r in job.get("results") or []}
        for floor_id in job["floorIds"]:
            if floor_id in finished:
                continue
            floor = await self._retrying("reading a floor", lambda: self._db["floors"].find_one(
                {"orgId": org_id, "$or": [{"_id": _match_id(floor_id)}, {"id": floor_id}]}))
            tower = await self._retrying("reading the tower", lambda: self._db["towers"].find_one(
                {"orgId": org_id, "_id": _match_id(job["targetTowerId"])}, {"_id": 1}))
            if not tower:
                await self._finish(job_id, FAILED, f"{job['targetTowerName']} was deleted while the copy was running.")
                return
            label = str((floor or {}).get("label") or "A floor")
            await self._retrying("saving progress", lambda: self._jobs.update_one(
                {"_id": job_id}, {"$set": {"state": RUNNING, "currentFloor": label, "heartbeatAt": _now(), "updatedAt": _now()}}))
            if floor is None:
                result: dict[str, Any] = {"floor": label, "status": "skipped", "reason": "it was deleted" if points else "it was deleted from the source tower"}
            else:
                try:
                    result = await self._retrying(f"copying {label}", lambda: fill_floor(
                        self._db, org_id=org_id, target_floor=floor, source=job["sourcePoints"], replace=bool(job["replace"]),
                        created_by=job["createdBy"], job_id=job_id,
                    ) if points else copy_floor(
                        self._db, org_id=org_id, source_floor=floor, target_tower_id=job["targetTowerId"],
                        project_id=job["projectId"], created_by=job["createdBy"], display_name=job["createdByName"], job_id=job_id,
                    ))
                except Exception as exc:  # one floor failing must not stop the others
                    logger.exception("[tower-import] job={} floor {} failed", job_id, label)
                    result = {"floor": label, "status": "failed", "reason": str(exc)[:200] or type(exc).__name__}
            entry = {"floorId": floor_id, **{k: result[k] for k in ("floor", "status", "reason", "pins", "leftOut", "replaced", "kept") if k in result}}
            if result.get("plan"):
                entry["planId"] = _key(result["plan"])
            await self._retrying("saving progress", lambda: self._jobs.update_one(
                {"_id": job_id, "results.floorId": {"$ne": floor_id}},
                {"$push": {"results": entry}, "$set": {"heartbeatAt": _now(), "updatedAt": _now()}}))
        job = await self._retrying("reading the job", lambda: self._jobs.find_one({"_id": job_id}))
        failed = [r for r in job["results"] if r["status"] == "failed"]
        copied = [r for r in job["results"] if r["status"] == "copied"]
        changed = await self._retrying("checking the copied floors", lambda: self._recheck(org_id, copied, job_id if points else ""))
        await self._finish(job_id, COMPLETED if not failed and not changed else PARTIAL if copied else FAILED,
                           "" if copied or not failed else "None of the floors could be copied.", changed)

    async def _recheck(self, org_id: str, copied: list[dict[str, Any]], copy_job_id: str = "") -> list[dict[str, str]]:
        """The copied floors that do not hold their plan and all their points any more. Normally none."""
        changed = []
        for r in copied:
            plan = await self._db["floor_plans"].find_one({"orgId": org_id, "_id": _match_id(r["planId"])}) if r.get("planId") else None
            if not plan or plan.get("importState"):
                changed.append({"floor": r["floor"], "reason": "its floor plan is not there any more"})
                continue
            there = await self._db["capture_pins"].count_documents({
                "orgId": org_id, "floorPlanId": {"$in": _ids(plan)}, **({"copyJobId": copy_job_id} if copy_job_id else {})})
            if there < int(r.get("pins") or 0):
                changed.append({"floor": r["floor"], "reason": f"{there} of its {r['pins']} points are there"})
                continue
            before = await self._db["capture_pin_backups"].find_one(
                {"_id": _backup_id(copy_job_id, r["floorId"]), "orgId": org_id}, {"pins._id": 1}) if copy_job_id else None
            old = [p["_id"] for p in (before or {}).get("pins") or []]
            extra = (await _count_ids(self._db, "capture_pins", org_id, old) if old else 0) - int(r.get("kept") or 0)
            if extra > 0:
                changed.append({"floor": r["floor"], "reason": f"{extra} of its old points are still there"})
        return changed

    async def _finish(self, job_id: str, state: str, error: str = "", changed: Optional[list[dict[str, str]]] = None) -> None:
        now = _now()
        await self._retrying("closing the job", lambda: self._jobs.update_one(
            {"_id": job_id, "state": {"$in": list(ACTIVE)}},
            {"$set": {"state": state, "error": error, "changed": changed or [], "currentFloor": "", "finishedAt": now, "updatedAt": now, "heartbeatAt": now}}))
        await self._notify(job_id)

    async def _notify(self, job_id: str) -> None:
        """One bell notification to the person who started it, once. Never raises."""
        try:
            job = await self._jobs.find_one(
                {"_id": job_id, "notifiedAt": None, "state": {"$in": [COMPLETED, PARTIAL, FAILED]}}, _LIGHT)
            if not job or not job.get("createdBy"):
                return
            s = serialize_job(job)
            points = s["kind"] == POINTS
            if points:
                body = f"{s['pinsCopied']} points copied from {s['sourceFloor']} to {s['floorsCopied']} floors of {s['targetTowerName']}."
            else:
                body = (f"{s['floorsCopied']} floor plans and {s['pinsCopied']} points copied "
                        f"from {s['sourceTowerName']} to {s['targetTowerName']}.")
            if points and s["floorsCopied"]:
                await self._log_activity(job, s)
            if s["skipped"]:
                body += f" {len(s['skipped'])} floors were left as they were."
            if s["failed"]:
                body += f" {len(s['failed'])} floors could not be copied; {'copy' if points else 'import'} again to finish them."
            if s["changed"]:
                body += f" Please check {', '.join(c['floor'] for c in s['changed'][:5])}: not everything that was copied is still there."
            if s["error"]:
                body += f" {s['error']}"
            ok = s["state"] == COMPLETED
            now, uid, org_id = _now(), job["createdBy"], job["orgId"]
            nid = f"tower-import-{job_id}"  # one id per job, so an interrupted attempt can be repeated without a second message
            await self._db["notifications"].update_one({"_id": nid}, {"$setOnInsert": {
                "id": nid, "orgId": org_id, "org_id": org_id,
                "recipientUserId": uid, "recipient_user_id": uid, "userId": uid, "user_id": uid,
                "type": "tower_import_complete" if ok else "tower_import_failed",
                "title": f"{'Point' if points else 'Tower'} copy {'finished' if ok else 'needs attention'}", "body": body,
                "link": f"/projects/{s['projectId']}/towers/{s['targetTowerId']}", "read": False,
                "createdAt": now, "created_at": now, "updatedAt": now, "updated_at": now,
            }}, upsert=True)
            await self._jobs.update_one({"_id": job_id}, {"$set": {"notifiedAt": now}})
        except Exception as exc:
            logger.warning("[tower-import] could not notify for job={}: {!r}", job_id, exc)

    async def _log_activity(self, job: dict[str, Any], s: dict[str, Any]) -> None:
        """The same line in the activity feed that copying points has always left."""
        floors = s["floorsCopied"]
        aid, when = f"points-copy-{job['_id']}", _now().isoformat()
        await self._db["audit_logs"].update_one({"_id": aid}, {"$setOnInsert": {
            "id": aid, "orgId": job["orgId"], "org_id": job["orgId"], "projectId": job["projectId"],
            "actorId": job["createdBy"], "actorName": job["createdByName"], "eventType": "floor_plan_uploaded",
            "entityType": "floor_plan", "entityId": job["sourceFloorId"], "entityName": job["sourceFloorLabel"],
            "description": f"Copied capture points from {job['sourceFloorLabel']} to {floors} other floor{'' if floors == 1 else 's'}",
            "createdAt": when, "created_at": when,
        }}, upsert=True)
