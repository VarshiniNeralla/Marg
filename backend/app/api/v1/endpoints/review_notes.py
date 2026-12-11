"""Manager review notes on Virtual Tour photos.

A note is a comment ("Windows not yet installed") on one capture of a tour, optionally with shapes drawn on the
photo. Managers write, edit, resolve and delete notes; everyone who can open the tour can read them, so people see
what still needs doing. Notes never touch the capture itself, so no photo is ever changed or lost.
"""
from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Query, status
from loguru import logger

from app.api.v1.endpoints.workflow import (
    _assert_can_access_tour,
    _assert_doc_in_scope,
    _manager_project_ids,
    _resolve_project_id,
    _id_filter,
    _is_field_engineer,
    _now,
    _resolve_user_display_name,
)
from app.core.dependencies import CallerContext, DB
from app.core.exceptions import ForbiddenException, NotFoundException, ValidationException
from app.services.review_notes import clean_shapes, clean_text
from app.utils.pagination import success_response

router = APIRouter(tags=["Review notes"])

COLLECTION = "review_notes"
MAX_NOTES_PER_TOUR = 2000


def _is_manager(ctx: CallerContext) -> bool:
    return str(ctx.role or "") == "manager"


def _out(doc: dict[str, Any]) -> dict[str, Any]:
    out = dict(doc)
    out["id"] = str(out.pop("_id", out.get("id")))
    out.pop("orgId", None)
    return out


async def _load_tour(db: DB, ctx: CallerContext, tour_id: str) -> dict[str, Any]:
    tour = await db["tours"].find_one({"_id": _id_filter(tour_id), "orgId": ctx.org_id})
    if not tour:
        raise NotFoundException("tour", tour_id)
    await _assert_doc_in_scope(db, ctx, "tours", tour)  # a manager only reaches tours of their own project(s)
    if _is_field_engineer(ctx):
        name = await _resolve_user_display_name(db, ctx.user_id)
        _assert_can_access_tour(ctx, tour, name)
    return tour


def _require_manager(ctx: CallerContext) -> None:
    if not _is_manager(ctx):
        raise ForbiddenException("Only managers can add or change review notes")


def _text(doc: dict[str, Any], *keys: str) -> str:
    for key in keys:
        value = doc.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


@router.get("/review-notes", summary="Review remarks across tours (the Reviews tab)")
async def list_all_review_notes(
    ctx: CallerContext,
    db: DB,
    state: str = Query("all", alias="status", pattern="^(all|open|resolved)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50, alias="pageSize"),
):
    """What managers wrote and drew, for admins and field engineers to read in one place.

    Admins and managers see every note of the organisation. A field engineer sees the notes on their own tours only
    (the same rule as opening the tour). Read-only: notes are only ever written from the tour itself, and nothing here
    changes a tour or a photo."""
    base: dict[str, Any] = {"orgId": ctx.org_id}
    notes = await db[COLLECTION].find(base).sort("createdAt", -1).to_list(length=MAX_NOTES_PER_TOUR * 5)

    tour_ids = list({str(n.get("tourId")) for n in notes if n.get("tourId")})
    tours = await db["tours"].find(
        {"orgId": ctx.org_id, "$or": [{"_id": {"$in": tour_ids}}, {"id": {"$in": tour_ids}}]}
    ).to_list(length=len(tour_ids) + 1) if tour_ids else []
    tour_by_id = {str(t.get("id") or t["_id"]): t for t in tours}
    for t in tours:
        tour_by_id.setdefault(str(t["_id"]), t)

    allowed: dict[str, dict[str, Any]] = {}
    name = await _resolve_user_display_name(db, ctx.user_id) if _is_field_engineer(ctx) else ""
    scope_ids = await _manager_project_ids(db, ctx)
    for tid, tour in tour_by_id.items():
        if scope_ids is not None and str(await _resolve_project_id(db, ctx, "tours", tour) or "") not in scope_ids:
            continue
        try:
            _assert_can_access_tour(ctx, tour, name)
        except ForbiddenException:
            continue
        allowed[tid] = tour

    visible = [n for n in notes if str(n.get("tourId")) in allowed]
    counts = {
        "all": len(visible),
        "open": sum(1 for n in visible if not n.get("resolved")),
        "resolved": sum(1 for n in visible if n.get("resolved")),
    }
    if state == "open":
        visible = [n for n in visible if not n.get("resolved")]
    elif state == "resolved":
        visible = [n for n in visible if n.get("resolved")]

    total = len(visible)
    pages = max(1, -(-total // page_size))
    page = min(page, pages)
    chunk = visible[(page - 1) * page_size: page * page_size]

    cap_ids = list({str(n.get("captureId")) for n in chunk if n.get("captureId")})
    caps = await db["captures"].find(
        {"orgId": ctx.org_id, "$or": [{"_id": {"$in": cap_ids}}, {"id": {"$in": cap_ids}}]},
        {"roomName": 1, "uploadedAt": 1, "capturedAt": 1, "createdAt": 1, "id": 1},
    ).to_list(length=len(cap_ids) + 1) if cap_ids else []
    cap_by_id: dict[str, dict[str, Any]] = {}
    for c in caps:
        cap_by_id[str(c["_id"])] = c
        if c.get("id"):
            cap_by_id[str(c["id"])] = c

    items = []
    for n in chunk:
        tour = allowed[str(n.get("tourId"))]
        cap = cap_by_id.get(str(n.get("captureId"))) or {}
        out = _out(n)
        annotation = out.get("annotation") or None
        out["annotation"] = annotation
        out["shapeCount"] = len((annotation or {}).get("shapes") or [])
        out["tour"] = {
            "id": str(tour.get("id") or tour["_id"]),
            "roomName": _text(tour, "roomName", "room_name", "title", "name") or "Walkthrough",
            "towerName": _text(tour, "towerName", "tower_name"),
            "projectName": _text(tour, "projectName", "project_name"),
            "floorLabel": _text(tour, "floorLabel", "floor_label"),
        }
        out["capturedAt"] = cap.get("capturedAt") or cap.get("uploadedAt") or cap.get("createdAt")
        items.append(out)

    return success_response(data={
        "items": items, "total": total, "page": page, "pageSize": page_size, "pages": pages, "counts": counts,
    })


@router.get("/tours/{tour_id}/review-notes", summary="List review notes on a tour")
async def list_review_notes(tour_id: str, ctx: CallerContext, db: DB, capture_id: Optional[str] = None):
    await _load_tour(db, ctx, tour_id)
    query: dict[str, Any] = {"orgId": ctx.org_id, "tourId": tour_id}
    if capture_id:
        query["captureId"] = capture_id
    docs = await db[COLLECTION].find(query).sort("createdAt", 1).to_list(length=MAX_NOTES_PER_TOUR)
    return success_response(data=[_out(d) for d in docs])


@router.post("/tours/{tour_id}/review-notes", status_code=status.HTTP_201_CREATED, summary="Add a review note")
async def create_review_note(tour_id: str, payload: dict[str, Any], ctx: CallerContext, db: DB):
    _require_manager(ctx)
    await _load_tour(db, ctx, tour_id)
    capture_id = str(payload.get("captureId") or "").strip()
    if not capture_id:
        raise ValidationException("Choose the photo this note is about")
    annotation = clean_shapes(payload.get("annotation"))
    # A drawing may stand alone, but a plain comment needs words.
    text = clean_text(payload.get("text"), required=annotation is None)

    if await db[COLLECTION].count_documents({"orgId": ctx.org_id, "tourId": tour_id}) >= MAX_NOTES_PER_TOUR:
        raise ValidationException("This tour has reached its limit of review notes")

    now = _now()
    doc = {
        "orgId": ctx.org_id,
        "tourId": tour_id,
        "captureId": capture_id,
        "text": text,
        "annotation": annotation,
        "resolved": False,
        "createdBy": str(ctx.user_id),
        "createdByName": await _resolve_user_display_name(db, ctx.user_id),
        "createdAt": now,
        "updatedAt": now,
    }
    res = await db[COLLECTION].insert_one(doc)
    doc["_id"] = res.inserted_id
    logger.info(f"[review-notes] created {res.inserted_id} on tour {tour_id} capture {capture_id}")
    return success_response(data=_out(doc), message="Note added")


async def _find_note(db: DB, ctx: CallerContext, note_id: str) -> dict[str, Any]:
    doc = await db[COLLECTION].find_one({"_id": _id_filter(note_id), "orgId": ctx.org_id})
    if not doc:
        raise NotFoundException("note", note_id)
    # A manager may only touch notes on tours of their own project(s).
    if await _manager_project_ids(db, ctx) is not None:
        tour = await db["tours"].find_one({"_id": _id_filter(str(doc.get("tourId") or "")), "orgId": ctx.org_id})
        if not tour:
            raise NotFoundException("note", note_id)
        await _assert_doc_in_scope(db, ctx, "tours", tour, "note")
    return doc


@router.put("/review-notes/{note_id}", summary="Edit a review note or mark it resolved")
async def update_review_note(note_id: str, payload: dict[str, Any], ctx: CallerContext, db: DB):
    _require_manager(ctx)
    doc = await _find_note(db, ctx, note_id)
    changes: dict[str, Any] = {}
    # A manager can take the drawing off a note and keep the comment ("removeAnnotation"). Only the drawing goes; the
    # photo itself is never touched.
    remove_drawing = bool(payload.get("removeAnnotation")) and bool(doc.get("annotation"))
    keeps_drawing = bool(doc.get("annotation")) and not remove_drawing
    if "text" in payload or remove_drawing:
        text_in = payload.get("text") if "text" in payload else doc.get("text")
        if remove_drawing and not str(text_in or "").strip():
            raise ValidationException("This note has no comment. Delete the note instead, or write a comment first.")
        # a drawing keeps its note valid even when the words are cleared; without one, words are needed
        changes["text"] = clean_text(text_in, required=not keeps_drawing)
    if remove_drawing:
        changes["annotation"] = None
    if "resolved" in payload:
        changes["resolved"] = bool(payload.get("resolved"))
    if not changes:
        raise ValidationException("Nothing to change")
    changes["updatedAt"] = _now()
    await db[COLLECTION].update_one({"_id": doc["_id"], "orgId": ctx.org_id}, {"$set": changes})
    return success_response(data=_out({**doc, **changes}), message="Note updated")


@router.delete("/review-notes/{note_id}", summary="Delete a review note")
async def delete_review_note(note_id: str, ctx: CallerContext, db: DB):
    _require_manager(ctx)
    doc = await _find_note(db, ctx, note_id)
    await db[COLLECTION].delete_one({"_id": doc["_id"], "orgId": ctx.org_id})
    return success_response(data={"id": str(doc["_id"])}, message="Note deleted")
