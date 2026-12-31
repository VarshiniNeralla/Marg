"""
Orchestrates AI Construction Progress Monitoring: joins real floor/capture/
room-map data with a ConstructionProgressProvider (a real vLLM vision model)
and persists the result as an immutable snapshot per floor per day — the
source of truth for the progress dashboard, timeline, heatmap, and
comparison views.
"""
from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Any, Iterable

from loguru import logger
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.report_owner import own_reports
from app.services.construction_progress_providers import (
    CORE_ACTIVITIES,
    COMPLETE_THRESHOLD,
    CaptureRef,
    ConstructionProgressProvider,
    VllmConstructionProgressProvider,
)
from app.services.predefined_pins_service import pick_location_from_pin
from app.services.flat_finishing_rosters import _base, _norm, complete_common_area_roster, complete_flat_room_roster
from app.services.pin_orphan_service import restore_orphan_pins_for_floor
from app.services.room_map_service import (
    RoomMapService,
    _COMMON_AREA_FLAT,
    _canonical_flat_label,
    _point_in_polygon,
    locate_pin,
)

_COLLECTION = "construction_progress_snapshots"
_PIN_HALO_HALF = 2.5  # % of floor-plan width/height for per-pin fallback boxes
# Grow room AABBs just enough to enclose pins that locate_pin already attributed
# via its edge-tolerance (pins often sit 1–3% outside coarse AI grid boxes).
_ROOM_EXPAND_PAD = 0.75
# Room AABBs thinner than this (full-image %) are treated as degenerate — expand
# so the UI wash is actually visible (Floor-1 Living strips after Puja carve).
_MIN_VISIBLE_ROOM_SPAN = 3.0


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_polygon(polygon: list[Any]) -> list[dict[str, float]]:
    pts: list[dict[str, float]] = []
    for p in polygon or []:
        if isinstance(p, dict) and "x" in p and "y" in p:
            pts.append({"x": float(p["x"]), "y": float(p["y"])})
        elif isinstance(p, (list, tuple)) and len(p) >= 2:
            pts.append({"x": float(p[0]), "y": float(p[1])})
    return pts


def _room_key(flat: str, room: str) -> tuple[str, str]:
    return _canonical_flat_label(flat), str(room or "").strip().lower()


def _pin_label_matches_room(
    pin_room: str,
    card_room: str,
    *,
    pin_xy: tuple[float, float] | None = None,
    card_polys: list[list[dict[str, float]]] | None = None,
) -> bool:
    """True when a heatmap pin's attributed room belongs on this roster card.

    Exact label wins. Plain labels like \"Dress\" may match \"Dress (Master Bedroom)\"
    only when the pin tip falls inside that card's own polygon — never by
    borrowing a Master Bedroom / Living pin that merely overlaps a neighbour
    AABB (that was falsely marking Puja / Dress as photographed).
    """
    pr = str(pin_room or "").strip()
    cr = str(card_room or "").strip()
    if not pr or not cr:
        return False
    if _norm(pr) == _norm(cr):
        return True
    if _base(pr) != _base(cr):
        return False
    # Labeled pin for a different disambiguator (Dress (Bedroom-2) vs Master).
    if "(" in pr and _norm(pr) != _norm(cr):
        return False
    # Plain pin label → only the Dress/Sit-Out/Balcony slot whose polygon
    # actually contains the tip.
    if "(" not in pr and card_polys and pin_xy is not None:
        px, py = pin_xy
        return any(_point_in_polygon(px, py, poly) for poly in card_polys if poly)
    return False


def heal_flat_progress_coverage(
    flat_progress: list[dict[str, Any]],
    heatmap_pins: list[dict[str, Any]],
) -> bool:
    """Clear phantom \"1 capture mapped\" on rooms with no attributed pin.

    Older snapshots set capturesCount from overlapping room AABBs (or kept the
    count after pinNumbers were cleared). Coverage must follow heatmapPins'
    labeled room only — matching Capture History / admin annotation.
    """
    changed = False
    pins = list(heatmap_pins or [])
    for fp in flat_progress or []:
        fname = _canonical_flat_label(str(fp.get("flatName") or ""))
        flat_rooms = list(fp.get("rooms") or [])
        flat_pins = [
            p for p in pins
            if _canonical_flat_label(str(p.get("flatName") or "")) == fname
        ]
        # How many roster slots share each base name (Dress ×2/×3).
        base_counts: dict[str, int] = {}
        for room in flat_rooms:
            b = _base(str(room.get("roomName") or ""))
            base_counts[b] = base_counts.get(b, 0) + 1

        for room in flat_rooms:
            rname = str(room.get("roomName") or "")
            matched: list[dict[str, Any]] = []
            for p in flat_pins:
                try:
                    xy = (float(p["x"]), float(p["y"]))
                except (TypeError, ValueError, KeyError):
                    xy = None
                pin_room = str(p.get("roomName") or "")
                if _pin_label_matches_room(
                    pin_room,
                    rname,
                    pin_xy=xy,
                    card_polys=None,
                ):
                    matched.append(p)
                    continue
                # Plain annotated \"Dress\" → sole Dress roster slot on this flat
                # (or already-disambiguated heatmap label from a later analyze).
                if (
                    "(" not in pin_room
                    and _base(pin_room) == _base(rname)
                    and base_counts.get(_base(rname), 0) == 1
                ):
                    matched.append(p)
            pin_nums = sorted({
                int(p["sequenceNumber"])
                for p in matched
                if int(p.get("sequenceNumber") or 0)
            })
            # Photographed pins attributed to this label only — never keep a
            # stale capturesCount when pinNumbers are empty (Dress/Puja bug).
            new_caps = sum(int(p.get("capturesCount") or 0) for p in matched)
            has_acts = bool(room.get("activities") or [])
            if room.get("pinNumbers") != pin_nums:
                room["pinNumbers"] = pin_nums
                changed = True
            prev_caps = room.get("capturesCount")
            if prev_caps is None or int(prev_caps or 0) != int(new_caps):
                room["capturesCount"] = int(new_caps)
                changed = True
            if int(new_caps) <= 0 and not has_acts and room.get("isComplete"):
                room["isComplete"] = False
                changed = True
    return changed


def _core_applicable_ids(
    flat_name: str, room_name: str, scope_ids: Iterable[str] | None = None,
) -> list[str]:
    """Applicable core activity ids for one room (Common Area regions use the common catalogue).

    ``scope_ids`` is the floor's selected activity list: an unselected activity is never
    applicable, so it never sits in a denominator. ``None`` means every core activity.
    """
    from app.services.construction_progress_providers.activities import (
        CORE_COMMON_ACTIVITIES,
        CORE_FLAT_ACTIVITIES,
    )
    from app.services.construction_progress_providers.vllm_provider import _activity_applies_to_room

    catalogue = CORE_COMMON_ACTIVITIES if flat_name == _COMMON_AREA_FLAT else CORE_FLAT_ACTIVITIES
    selected = None if scope_ids is None else set(scope_ids)
    return [
        a.activity_id for a in catalogue
        if (selected is None or a.activity_id in selected) and _activity_applies_to_room(a, room_name)
    ]


def _core_activity_name(activity_id: str) -> str:
    from app.services.construction_progress_providers.activities import CORE_COMMON_ACTIVITIES, CORE_FLAT_ACTIVITIES

    for a in (*CORE_FLAT_ACTIVITIES, *CORE_COMMON_ACTIVITIES):
        if a.activity_id == activity_id:
            return str(a.activity_name)
    return activity_id


def _is_legacy_activity_set(flat_progress: list[dict[str, Any]]) -> bool:
    """Snapshots made before the 14-activity catalogue list activities we cannot rebuild denominators for."""
    from app.services.construction_progress_providers.activities import CORE_IDS, RETIRED_HEADLINE_IDS

    known = CORE_IDS | RETIRED_HEADLINE_IDS
    for fp in flat_progress or []:
        for room in fp.get("rooms") or []:
            for act in room.get("activities") or []:
                if str(act.get("activityId") or "") not in known:
                    return True
    return False


def recompute_flat_finishing_pcts(
    flat_progress: list[dict[str, Any]], scope_ids: Iterable[str] | None = None,
) -> bool:
    """Recalculate every room / flat number in place via progress_aggregation (the one calculation).

    ``scope_ids`` is the snapshot's ``activityScope`` (None = every core activity). Older snapshots that
    contain non-core activities keep their observed-only denominators regardless of scope.

    Counted progress treats work nobody could verify as not yet counted (never as proof of no work), and
    coverage is reported next to it. See progress_aggregation's module docstring for the methodology.
    """
    from app.services.construction_progress_providers.progress_aggregation import recompute_flat_progress

    if _is_legacy_activity_set(flat_progress):
        return recompute_flat_progress(flat_progress, None)
    scope = None if scope_ids is None else list(scope_ids)

    def applicable(flat_name: str, room_name: str) -> list[str]:
        return _core_applicable_ids(flat_name, room_name, scope)

    return recompute_flat_progress(flat_progress, applicable)


def marked_flat_names(pins: list[dict[str, Any]], flats: list[dict[str, Any]]) -> list[str]:
    """Flats that have at least one capture point placed on the floor plan.

    The room map reads every flat label off the drawing (some are not real flats for this floor);
    a flat only counts when someone has marked a point inside it.
    """
    out: set[str] = set()
    for pin in pins or []:
        picked = pick_location_from_pin(pin)
        name = picked[0] if picked else None
        if name is None:
            try:
                x, y = float(pin.get("x")), float(pin.get("y"))
            except (TypeError, ValueError):
                continue
            located = locate_pin(flats, x, y)
            name = located[0] if located else None
        label = _canonical_flat_label(str(name or ""))
        if label:
            out.add(label)
    return sorted(out)


def resolved_pin_locations(pins: list[dict[str, Any]], flats: list[dict[str, Any]]) -> list[dict[str, str]]:
    """(flat, room) for every capture point on the floor plan, captured or not, resolved the same way the heat map does."""
    out: list[dict[str, str]] = []
    for pin in pins or []:
        try:
            x, y = float(pin.get("x")), float(pin.get("y"))
        except (TypeError, ValueError):
            x = y = None
        picked = pick_location_from_pin(pin)
        if picked:
            flat, room = _canonical_flat_label(picked[0]), str(picked[1])
        elif x is not None:
            located = locate_pin(flats, x, y)
            if not located:
                continue
            flat, room = _canonical_flat_label(located[0]), str(located[1])
        else:
            continue
        if x is not None:
            room = _disambiguate_room_label(flat, room, x, y, flats)
        if flat and room:
            out.append({"flatName": flat, "roomName": room})
    return out


def marked_room_bases(pin_locations: list[dict[str, str]], captures: list[Any]) -> dict[str, set[str]]:
    """flat -> base names of the rooms someone marked a point in (or that already have a capture)."""
    out: dict[str, set[str]] = {}
    for loc in pin_locations or []:
        out.setdefault(loc["flatName"], set()).add(_base(str(loc["roomName"])))
    for cap in captures or []:
        flat = _canonical_flat_label(str(getattr(cap, "flat_name", "") or ""))
        room = str(getattr(cap, "room_name", "") or "").strip()
        if flat and room and flat != "Unknown":
            out.setdefault(flat, set()).add(_base(room))
    return out


def prune_rosters_to_marked(
    flat_room_rosters: dict[str, list[str]],
    flat_units: list[str],
    common_area_units: list[str],
    bases_by_flat: dict[str, set[str]],
) -> tuple[list[str], list[str]]:
    """Keep only rooms (and flats) that have a marked point or a capture. Rooms the roster template adds, such as a
    Drawing Room or Lobby nobody put a point in, are left out so they cannot show as "No photos" or count as 0%.

    Changes flat_room_rosters in place and returns (flat_units, common_area_units). Does nothing when no point
    information exists.
    """
    if not bases_by_flat:
        return flat_units, common_area_units
    for fname in list(flat_room_rosters.keys()):
        if fname == _COMMON_AREA_FLAT:
            continue
        marked = bases_by_flat.get(fname)
        if not marked:
            flat_room_rosters.pop(fname, None)
            continue
        flat_room_rosters[fname] = [r for r in flat_room_rosters[fname] if _base(r) in marked]
    kept_flats = [f for f in flat_units if f in flat_room_rosters]
    marked_common = bases_by_flat.get(_COMMON_AREA_FLAT) or set()
    kept_common = [r for r in common_area_units if _base(r) in marked_common]
    return kept_flats, kept_common


def drop_unmarked_heatmap_rooms(room_heatmap: list[dict[str, Any]], bases_by_flat: dict[str, set[str]]) -> list[dict[str, Any]]:
    """Floor-plan rooms with no marked point and no capture are left out of the heat map and the room counts."""
    if not bases_by_flat:
        return room_heatmap
    kept: list[dict[str, Any]] = []
    for r in room_heatmap:
        flat = _canonical_flat_label(str(r.get("flatName") or ""))
        if int(r.get("capturesCount") or 0) > 0 or _base(str(r.get("roomName") or "")) in bases_by_flat.get(flat, set()):
            kept.append(r)
    return kept


def not_seen_activity_doc(activity_id: str, activity_name: str) -> dict[str, Any]:
    """An applicable activity the model did not see in this photographed room. Unknown, never counted as 0%."""
    return {
        "activityId": activity_id, "activityName": activity_name,
        "completionPct": 0.0, "confidencePct": 0.0,
        "evidenceCaptureIds": [], "evidence": "",
        "assessmentStatus": "unable_to_determine", "detectionType": "direct",
        "visualIndicatorsFound": [], "visualIndicatorsMissing": [],
        "explanation": "Not seen in the photos taken in this room yet.",
        "reviewRequired": False, "reviewReason": "",
        "evidenceDetails": [], "inferredFrom": "", "lastCapturedAt": None,
        "status": "not_assessed",
    }


def drop_unmarked_flats(
    flat_progress: list[dict[str, Any]],
    marked: Iterable[str],
    heatmap_pins: list[dict[str, Any]],
) -> int:
    """Remove flats nobody marked on the floor plan. Returns how many were removed (in place).

    Kept: the common area, any flat with a marked point, any flat with a captured pin, and any flat with a
    photographed room (so a report never hides work that was actually measured).
    """
    from app.services.construction_progress_providers.progress_aggregation import COMMON_AREA_NAME as _COMMON

    if not list(marked or []) and not list(heatmap_pins or []):
        return 0  # nothing says which flats were marked (older report): hide nothing
    keep_names = {_canonical_flat_label(str(m)) for m in marked or [] if m}
    keep_names |= {_canonical_flat_label(str(p.get("flatName") or "")) for p in heatmap_pins or []}
    kept: list[dict[str, Any]] = []
    for fp in flat_progress or []:
        name = str(fp.get("flatName") or "")
        has_photos = any(int(r.get("capturesCount") or 0) > 0 for r in fp.get("rooms") or [])
        if name == _COMMON or _canonical_flat_label(name) in keep_names or has_photos:
            kept.append(fp)
    removed = len(flat_progress or []) - len(kept)
    if removed:
        flat_progress[:] = kept
    return removed


def finishing_summaries(flat_progress: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any], float]:
    """(flat finishing summary, common-area summary, blended floor %) from recomputed flat docs."""
    from app.services.construction_progress_providers.progress_aggregation import (
        COMMON_AREA_NAME,
        blended_floor_pct,
        floor_finishing_summary,
    )

    flats = [fp for fp in flat_progress or [] if str(fp.get("flatName") or "") != COMMON_AREA_NAME]
    common = [fp for fp in flat_progress or [] if str(fp.get("flatName") or "") == COMMON_AREA_NAME]
    flat_summary = floor_finishing_summary(flats)
    common_summary = floor_finishing_summary(common)
    return flat_summary, common_summary, blended_floor_pct(flat_summary, common_summary)


def hide_retired_activities(payload: dict[str, Any]) -> dict[str, Any]:
    """Presentation-only: drop activities that are no longer tracked from an in-memory snapshot copy.

    * Not Applicable activities (false ceiling) are never shown, so an older snapshot can never display
      them as pending work.
    * A stored Gypsum row is hidden when the same list already has the merged Gypsum Punning Works row,
      so the one combined activity is never shown twice.
    Stored documents are not touched; callers pass a copy.
    """
    from app.services.construction_progress_providers.activities import NOT_APPLICABLE_IDS

    merged_id = "flat.core_punning"
    gypsum_id = "flat.gypsum_41"

    def keep(rows: list[Any]) -> list[Any]:
        has_merged = any(isinstance(a, dict) and a.get("activityId") == merged_id for a in rows)
        out: list[Any] = []
        for a in rows:
            aid = a.get("activityId") if isinstance(a, dict) else None
            if aid in (merged_id, "common.wall_punning_works_1") and isinstance(a, dict) and a.get("activityName") != "Gypsum Punning Works":
                a["activityName"] = "Gypsum Punning Works"
            if aid in NOT_APPLICABLE_IDS or (has_merged and aid == gypsum_id):
                continue
            out.append(a)
        return out

    if isinstance(payload.get("activities"), list):
        payload["activities"] = keep(payload["activities"])
    for fp in payload.get("flatProgress") or []:
        for room in (fp.get("rooms") or []) if isinstance(fp, dict) else []:
            if isinstance(room, dict) and isinstance(room.get("activities"), list):
                room["activities"] = keep(room["activities"])
    return payload


def present_snapshot_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """In-memory copy of a stored snapshot with the current calculation applied and UTC dates.

    Same recalculation the dashboard read path performs, but without persisting, so callers that read many
    snapshots at once (Drishti's project/tower rollups) agree with the dashboard on every number.
    """
    out = copy.deepcopy(doc)
    flats = list(out.get("flatProgress") or [])
    heal_flat_progress_coverage(flats, list(out.get("heatmapPins") or []))
    recompute_flat_finishing_pcts(flats, out.get("activityScope"))
    # Flats nobody marked on the floor plan are left out, the same as on the dashboard.
    drop_unmarked_flats(flats, out.get("markedFlats") or [], list(out.get("heatmapPins") or []))
    flat_summary, common_summary, overall = finishing_summaries(flats)
    out["flatProgress"] = flats
    out["flatFinishing"] = flat_summary
    out["commonFinishing"] = common_summary
    if flats:
        out["overallProgressPct"] = overall
    return hide_retired_activities(iso_utc_walk(out))


_DISAMBIGUATE_BASES = frozenset({"dress", "sit-out", "balcony"})


def _disambiguate_room_label(
    flat_name: str,
    room_name: str,
    x: float,
    y: float,
    flats: list[dict[str, Any]],
) -> str:
    """Map plain admin labels (Dress) onto roster names (Dress (Master Bedroom)).

    Uses the room-map polygon that contains the pin tip among same-base rooms.
    """
    name = str(room_name or "").strip()
    if not name or "(" in name:
        return name
    if _base(name) not in _DISAMBIGUATE_BASES:
        return name
    fname = _canonical_flat_label(flat_name)
    candidates: list[tuple[str, list[dict[str, float]]]] = []
    for flat_entry in flats or []:
        if _canonical_flat_label(str(flat_entry.get("flat") or "")) != fname:
            continue
        for r in flat_entry.get("rooms") or []:
            n = str(r.get("name") or "").strip()
            if not n or _base(n) != _base(name):
                continue
            poly = _normalize_polygon(r.get("polygon") or [])
            if poly:
                candidates.append((n, poly))
    if not candidates:
        return name
    # Prefer already-labeled extract names when present.
    labeled = [(n, p) for n, p in candidates if "(" in n]
    pool = labeled or candidates
    for n, poly in pool:
        if _point_in_polygon(x, y, poly):
            return n
    # Nearest AABB center among same-base rooms.
    def _centroid(poly: list[dict[str, float]]) -> tuple[float, float]:
        return (
            sum(pt["x"] for pt in poly) / len(poly),
            sum(pt["y"] for pt in poly) / len(poly),
        )

    best_n, best_d = name, float("inf")
    for n, poly in pool:
        cx, cy = _centroid(poly)
        d = (cx - x) ** 2 + (cy - y) ** 2
        if d < best_d:
            best_d = d
            best_n = n
    return best_n


def _aabb_polygon(x0: float, x1: float, y0: float, y1: float) -> list[dict[str, float]]:
    x0 = max(0.0, min(100.0, x0))
    x1 = max(0.0, min(100.0, x1))
    y0 = max(0.0, min(100.0, y0))
    y1 = max(0.0, min(100.0, y1))
    return [
        {"x": x0, "y": y0},
        {"x": x1, "y": y0},
        {"x": x1, "y": y1},
        {"x": x0, "y": y1},
    ]


def _expand_polygon_to_include(
    polygon: list[dict[str, float]],
    points: list[tuple[float, float]],
    *,
    pad: float = _ROOM_EXPAND_PAD,
) -> list[dict[str, float]]:
    """Expand a room AABB so every attributed pin tip falls inside the drawn box."""
    if not polygon:
        return polygon
    xs = [p["x"] for p in polygon]
    ys = [p["y"] for p in polygon]
    for x, y in points:
        xs.append(x)
        ys.append(y)
    return _aabb_polygon(min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad)


def _pin_halo_polygon(x: float, y: float, half: float = _PIN_HALO_HALF) -> list[dict[str, float]]:
    return _aabb_polygon(x - half, x + half, y - half, y + half)


def _align_heatmap_to_pins(
    room_heatmap: list[dict[str, Any]],
    *,
    pins: list[dict[str, Any]],
    captures: list[CaptureRef],
    flats: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Lock pin labels to locate_pin; keep room-map polygons unexpanded.

    Expanding AABBs so every attributed pin sits inside caused heavy overlap
    (one pin inside neighbour boxes grew several rooms at once). Drawn boxes
    stay as the room map extracted them; pin→room identity lives on
    ``heatmapPins`` (used by the UI when a pin is clicked).
    """
    caps_by_pin: dict[str, list[CaptureRef]] = {}
    for cap in captures:
        if cap.pin_id:
            caps_by_pin.setdefault(cap.pin_id, []).append(cap)

    state_by_room: dict[tuple[str, str], str] = {
        _room_key(str(r.get("flatName") or ""), str(r.get("roomName") or "")): str(
            r.get("state") or "no_images"
        )
        for r in room_heatmap
    }

    heatmap_pins: list[dict[str, Any]] = []
    for pin in pins:
        pin_id = str(pin.get("_id") or pin.get("id") or "")
        pin_caps = caps_by_pin.get(pin_id) or []
        if not pin_caps:
            continue
        try:
            x = float(pin.get("x"))
            y = float(pin.get("y"))
        except (TypeError, ValueError):
            continue
        # Start from capture attribution (same locate pass used for scoring),
        # then re-resolve against the current room map so labels stay in sync.
        # Human review override always wins (Floor-1 pin room corrections).
        flat_name = pin_caps[0].flat_name
        room_name = pin_caps[0].room_name
        resolved = True
        picked = pick_location_from_pin(pin)
        if picked:
            flat_name = _canonical_flat_label(picked[0])
            room_name = picked[1]
        else:
            located = locate_pin(flats, x, y)
            resolved = located is not None
            if located:
                flat_name, room_name = located[0], located[1]
                flat_name = _canonical_flat_label(flat_name)
        # Plain admin labels (Dress) → roster names (Dress (Master Bedroom)).
        room_name = _disambiguate_room_label(flat_name, room_name, x, y, flats)
        state = state_by_room.get(_room_key(flat_name, room_name), "in_progress")
        if state in ("no_images", "uploaded"):
            state = "in_progress"
        human_attributed = pick_location_from_pin(pin) is not None
        heatmap_pins.append({
            "pinId": pin_id,
            "sequenceNumber": int(pin.get("sequenceNumber") or pin.get("sequence_number") or 0),
            "x": x,
            "y": y,
            "flatName": flat_name,
            "roomName": room_name,
            "state": state,
            "capturesCount": len(pin_caps),
            "resolved": resolved,
            "humanAttributed": human_attributed,
            # Temporary sort key — upload order (earliest capture), not layout stop #.
            "_uploadAt": min(
                (c.captured_at for c in pin_caps if c.captured_at),
                default=None,
            ),
        })

    pins_by_room: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for p in heatmap_pins:
        pins_by_room.setdefault(_room_key(p["flatName"], p["roomName"]), []).append(p)

    aligned: list[dict[str, Any]] = []
    covered_pin_ids: set[str] = set()
    for room in room_heatmap:
        state = str(room.get("state") or "no_images")
        if state == "uploaded":
            state = "in_progress"
        flat_name = str(room.get("flatName") or "")
        room_name = str(room.get("roomName") or "")
        key = _room_key(flat_name, room_name)
        if state == "no_images":
            aligned.append({**room, "state": state})
            continue
        poly = _normalize_polygon(room.get("polygon") or [])
        if not poly:
            continue
        room_pins = pins_by_room.get(key) or []
        pins_inside = [
            p for p in room_pins
            if _point_in_polygon(float(p["x"]), float(p["y"]), poly)
        ]
        human_pins = [p for p in room_pins if p.get("humanAttributed")]
        # Human room overrides may place the tip in a neighbour polygon (e.g. Puja
        # tip labelled Living / Dining). Still draw this room's wash for those pins.
        if room_pins and not pins_inside and not human_pins:
            continue
        if not room_pins:
            continue
        draw_pins = room_pins if human_pins else pins_inside
        captures_count = max(
            int(room.get("capturesCount") or 0),
            sum(int(p["capturesCount"]) for p in room_pins),
        )
        # Keep original room polygons for data/PDF consumers that still read them;
        # the UI no longer paints bounding-box washes.
        aligned.append({
            **room,
            "polygon": poly,
            "state": state,
            "capturesCount": captures_count,
            "pinNumbers": sorted(
                {int(p["sequenceNumber"]) for p in draw_pins if p.get("sequenceNumber")}
            ),
        })
        for p in draw_pins:
            covered_pin_ids.add(p["pinId"])

    # locate_pin miss (or name not on the room-map roster): keep pin identity
    # without inventing a halo bounding box for the UI.
    for p in heatmap_pins:
        if p["pinId"] in covered_pin_ids:
            continue
        aligned.append({
            "flatName": p["flatName"],
            "roomName": p["roomName"],
            "polygon": [],
            "state": p["state"],
            "capturesCount": p["capturesCount"],
            "pinNumbers": [int(p["sequenceNumber"])] if p.get("sequenceNumber") else [],
        })

    # Renumber markers 1..N by engineer upload/capture order (matches Capture Workflow).
    def _upload_sort_key(p: dict[str, Any]) -> tuple[int, float, int]:
        at = p.get("_uploadAt")
        if isinstance(at, datetime):
            if at.tzinfo is None:
                at = at.replace(tzinfo=timezone.utc)
            return (0, at.timestamp(), int(p.get("sequenceNumber") or 0))
        return (1, 0.0, int(p.get("sequenceNumber") or 0))

    heatmap_pins.sort(key=_upload_sort_key)
    for i, p in enumerate(heatmap_pins, start=1):
        p["sequenceNumber"] = i
        p.pop("_uploadAt", None)
        p.pop("resolved", None)
        p.pop("humanAttributed", None)

    # Refresh pinNumbers on rooms to the new upload-order ids.
    pin_num_by_id = {p["pinId"]: p["sequenceNumber"] for p in heatmap_pins}
    for room in aligned:
        ids = [
            hp["pinId"]
            for hp in heatmap_pins
            if _room_key(hp["flatName"], hp["roomName"])
            == _room_key(str(room.get("flatName") or ""), str(room.get("roomName") or ""))
        ]
        if ids:
            room["pinNumbers"] = sorted(pin_num_by_id[i] for i in ids if i in pin_num_by_id)

    return aligned, heatmap_pins


def _parse_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def get_construction_progress_provider(
    db: AsyncIOMotorDatabase | None = None,
) -> ConstructionProgressProvider:
    """Factory — settings-driven (T11).

    CONSTRUCTION_PROGRESS_PROVIDER:
      vllm     — local Gemma only (default; fully restores prior behaviour)
      hybrid   — local first, Claude escalation hooks available
      anthropic — Claude-only (requires ANTHROPIC_API_KEY + anthropic package)
    """
    from app.core.config import get_settings

    settings = get_settings()
    kind = (settings.CONSTRUCTION_PROGRESS_PROVIDER or "vllm").strip().lower()
    if kind == "hybrid":
        from app.services.construction_progress_providers.hybrid_provider import (
            HybridConstructionProgressProvider,
        )
        return HybridConstructionProgressProvider(settings, db=db)
    if kind == "anthropic":
        from app.services.construction_progress_providers.anthropic_provider import (
            AnthropicConstructionProgressProvider,
        )
        return AnthropicConstructionProgressProvider(settings, db=db)
    return VllmConstructionProgressProvider(db=db)


class ConstructionProgressService:
    def __init__(
        self,
        db: AsyncIOMotorDatabase,
        *,
        provider: ConstructionProgressProvider | None = None,
    ) -> None:
        self._db = db
        # Provider gets `db` so it can reuse cached derived rig views instead
        # of reprojecting every panorama on every analyze run.
        self._provider = provider or get_construction_progress_provider(db)
        self._room_maps = RoomMapService(db)

    # ── Floor + capture resolution ────────────────────────────────────────────

    async def get_floor_project_id(self, org_id: str, floor_id: str) -> str | None:
        """Resolves floor -> tower -> projectId, for the per-floor RBAC guard
        in the endpoint layer (a manager scoped to specific projects must not
        reach a floor outside them by guessing/reusing its floor_id, even
        though `list_floor_summaries` already hides it from the picker)."""
        floor = await self._db["floors"].find_one({"_id": floor_id, "orgId": org_id}) \
            or await self._db["floors"].find_one({"id": floor_id, "orgId": org_id})
        if not floor:
            return None
        tower = await self._db["towers"].find_one({"_id": floor.get("towerId"), "orgId": org_id}) \
            or await self._db["towers"].find_one({"id": floor.get("towerId"), "orgId": org_id})
        project_id = (tower or {}).get("projectId")
        return str(project_id) if project_id else None

    async def _get_floor_context(self, org_id: str, floor_id: str) -> dict[str, Any] | None:
        floor = await self._db["floors"].find_one({"_id": floor_id, "orgId": org_id}) \
            or await self._db["floors"].find_one({"id": floor_id, "orgId": org_id})
        if not floor:
            return None
        tower = await self._db["towers"].find_one({"_id": floor.get("towerId"), "orgId": org_id}) \
            or await self._db["towers"].find_one({"id": floor.get("towerId"), "orgId": org_id})
        project_id = tower.get("projectId") if tower else None
        project = None
        if project_id:
            project = await self._db["projects"].find_one({"_id": project_id, "orgId": org_id}) \
                or await self._db["projects"].find_one({"id": project_id, "orgId": org_id})
        floor_plan = await self._db["floor_plans"].find_one(
            {"floorId": floor_id, "orgId": org_id}, sort=[("createdAt", -1)]
        )
        return {
            "floorId": floor_id,
            "floorLabel": floor.get("label") or "",
            "towerId": floor.get("towerId") or "",
            "towerName": (tower or {}).get("name") or "",
            "projectId": project_id or "",
            "projectName": (project or {}).get("name") or "",
            "floorPlanId": (floor_plan or {}).get("_id") or (floor_plan or {}).get("id") or "",
            "floorPlanImageUrl": str((floor_plan or {}).get("fileUrl") or (floor_plan or {}).get("file_url") or ""),
        }

    async def tour_capture_ids(self, org_id: str, floor_id: str, floor_plan_id: str = "") -> set[str]:
        return set(await self.tour_steps(org_id, floor_id, floor_plan_id))

    async def tour_steps(self, org_id: str, floor_id: str, floor_plan_id: str = "") -> dict[str, dict[str, Any]]:
        """Capture ids that appear as stops in the floor's published virtual tours.

        A tour is the series of 360 panoramas a person walks through (one stop per capture point), so these are the
        photos the "analyse from virtual tours" choice looks at. Only published tours count.
        """
        ctx = await self._get_floor_context(org_id, floor_id) or {}
        plan_id = floor_plan_id or ctx.get("floorPlanId") or ""
        match: list[dict[str, Any]] = []
        if plan_id:
            match.append({"floorPlanId": plan_id})
        if ctx.get("towerId") and ctx.get("floorLabel"):
            match.append({"towerId": ctx["towerId"], "floorLabel": ctx["floorLabel"]})
        if not match:
            return {}
        tours = await self._db["tours"].find(
            {"orgId": org_id, "status": "published", "$or": match},
            {"captureId": 1, "capture_id": 1, "steps": 1},
        ).to_list(length=500)
        found: dict[str, dict[str, Any]] = {}
        for tour in tours:
            steps = tour.get("steps") or []
            for step in steps:
                if not isinstance(step, dict):
                    continue
                cid = step.get("captureId") or step.get("capture_id")
                if cid:
                    found.setdefault(str(cid), {
                        "pinId": step.get("pinId") or step.get("pin_id"),
                        "panoramaUrl": step.get("panoramaUrl") or step.get("panorama_url"),
                    })
            if not steps:
                cid = tour.get("captureId") or tour.get("capture_id")
                if cid:
                    found.setdefault(str(cid), {"pinId": None, "panoramaUrl": None})
        return found

    async def _get_capture_refs(
        self, org_id: str, floor_id: str, floor_plan_id: str, *, source: str = "captures",
    ) -> list[CaptureRef]:
        """Floor -> capture_pins -> captures (by captureIds AND by pin roomId).

        Captures don't reliably carry floorId, so pins are the join key. Linking
        used to require pin.captureIds only — when createCapture landed without
        updateCapturePin(captureIds), the photo stayed in the gallery as an
        orphan and never entered analysis. We also pull captures whose roomId
        matches a pin's backing room and self-heal captureIds so the undercount
        cannot recur.
        """
        pins = await self._db["capture_pins"].find({"orgId": org_id, "floorId": floor_id}).to_list(length=1000)
        # Pull floor-prefixed captures even when no pin exists yet — restore may
        # have just recreated pins, but also covers mid-flight orphans.
        if not pins:
            # Last-chance restore when every pin was wiped but captures remain.
            await restore_orphan_pins_for_floor(
                self._db,
                org_id=org_id,
                floor_id=floor_id,
                floor_plan_id=floor_plan_id or None,
                resequence=True,
            )
            pins = await self._db["capture_pins"].find({"orgId": org_id, "floorId": floor_id}).to_list(length=1000)
        if not pins:
            return []

        # Refine sparse room maps with pin positions BEFORE locating each pin
        # (Floor-1 Flat 02 extracts often miss Bedroom-3/4 / balconies / toilets).
        pin_hints: list[tuple[float, float]] = []
        for pin in pins:
            try:
                pin_hints.append((float(pin["x"]), float(pin["y"])))
            except (KeyError, TypeError, ValueError):
                continue
        if floor_plan_id and pin_hints:
            await self._room_maps.get_sanitized_flats(
                floor_plan_id, org_id, pin_hints=pin_hints,
            )

        capture_ids: list[str] = []
        pin_by_capture: dict[str, dict[str, Any]] = {}
        pin_by_room: dict[str, dict[str, Any]] = {}
        room_ids: list[str] = []
        for pin in pins:
            room_id = str(pin.get("roomId") or pin.get("room_id") or "")
            if room_id:
                pin_by_room[room_id] = pin
                room_ids.append(room_id)
            for cid in pin.get("captureIds") or pin.get("capture_ids") or []:
                if not cid:
                    continue
                cid_s = str(cid)
                capture_ids.append(cid_s)
                pin_by_capture[cid_s] = pin

        # Room-owned captures (may be missing from captureIds after a sync race).
        room_captures: list[dict[str, Any]] = []
        if room_ids:
            room_captures = await self._db["captures"].find(
                {
                    "orgId": org_id,
                    "$or": [
                        {"roomId": {"$in": room_ids}},
                        {"room_id": {"$in": room_ids}},
                    ],
                }
            ).to_list(length=2000)

        for cap in room_captures:
            cap_id = str(cap.get("id") or cap.get("_id") or "")
            if not cap_id:
                continue
            room_id = str(cap.get("roomId") or cap.get("room_id") or "")
            pin = pin_by_room.get(room_id)
            if not pin:
                continue
            if cap_id not in pin_by_capture:
                # Self-heal: persist the missing link so gallery/analysis/pins converge.
                pin_key = pin.get("_id") or pin.get("id")
                if pin_key:
                    await self._db["capture_pins"].update_one(
                        {"_id": pin_key, "orgId": org_id},
                        {"$addToSet": {"captureIds": cap_id}},
                    )
                    logger.info(
                        "[construction-progress] healed orphan capture={} onto pin={} via roomId={}",
                        cap_id, pin_key, room_id,
                    )
                pin_by_capture[cap_id] = pin
                capture_ids.append(cap_id)

        tour_steps: dict[str, dict[str, Any]] = {}
        if source == "tours":
            # Every photo published in the floor's tours is analysed. The tour is the source of truth, so a stop
            # counts even when its pin link was lost or the capture is filed under another floor in the gallery
            # (old capture-id collision). The stop names the pin; with no pin the photo gets the fallback location.
            tour_steps = await self.tour_steps(org_id, floor_id, floor_plan_id)
            pins_by_id = {str(p.get("_id") or p.get("id")): p for p in pins}
            for cid, step in tour_steps.items():
                pin = pins_by_id.get(str(step.get("pinId") or ""))
                if pin:
                    pin_by_capture[cid] = pin  # the tour's own pin wins over a stale link elsewhere
                capture_ids.append(cid)

        if not capture_ids:
            return []

        # Deduplicate ids while keeping order.
        seen_ids: set[str] = set()
        unique_ids: list[str] = []
        for cid in capture_ids:
            if cid in seen_ids:
                continue
            seen_ids.add(cid)
            unique_ids.append(cid)

        captures = await self._db["captures"].find(
            {"orgId": org_id, "$or": [{"_id": {"$in": unique_ids}}, {"id": {"$in": unique_ids}}]}
        ).to_list(length=2000)

        flats_for_labels: list[dict[str, Any]] = []
        if floor_plan_id:
            try:
                flats_for_labels = await self._room_maps.get_sanitized_flats(
                    floor_plan_id, org_id,
                )
            except Exception:
                flats_for_labels = []

        refs: list[CaptureRef] = []
        for cap in captures:
            cap_id = str(cap.get("id") or cap.get("_id") or "")
            pin = pin_by_capture.get(cap_id)
            # Defence-in-depth against stale/corrupted pin<->capture links: a
            # capture's own roomId is stamped from the pin that created it, so
            # it must start with that pin's floorId. Without this check, a
            # leftover captureId on the wrong pin (confirmed to happen from old
            # seed/demo data) would silently pull a DIFFERENT floor's photo
            # into this floor's analysis — evidence for one floor showing up
            # under another floor's activities.
            if pin and not (source == "tours" and cap_id in tour_steps):
                pin_floor = str(pin.get("floorId") or "")
                cap_room = str(cap.get("roomId") or cap.get("room_id") or "")
                if pin_floor and cap_room and not cap_room.startswith(pin_floor):
                    logger.warning(
                        "[construction-progress] skipping capture={} — belongs to roomId={} "
                        "but is linked from a pin on floorId={} (stale pin<->capture link)",
                        cap_id, cap_room, pin_floor,
                    )
                    continue
            flat_name, room_name = _FALLBACK_LOCATION
            if pin and floor_plan_id:
                # 1) Human review override
                # 2) Predefined / copied / freeplace-inherited labels on the pin
                # 3) AI room-map geometry (fallback)
                picked = pick_location_from_pin(pin)
                if picked:
                    flat_name, room_name = picked
                else:
                    flat_name, room_name = await self._room_maps.resolve_pin_location(
                        floor_plan_id=floor_plan_id,
                        org_id=org_id,
                        pin_x=pin.get("x"),
                        pin_y=pin.get("y"),
                        fallback_pin_name=cap.get("roomName") or f"Pin {pin.get('sequenceNumber', '?')}",
                    )
                try:
                    px, py = float(pin.get("x")), float(pin.get("y"))
                    room_name = _disambiguate_room_label(
                        flat_name, room_name, px, py, flats_for_labels,
                    )
                except (TypeError, ValueError):
                    pass
            image_url = str(
                cap.get("processedPanoramaUrl")
                or cap.get("original_url")
                or cap.get("originalFileUrl")
                or cap.get("thumbnailUrl")
                or (tour_steps.get(cap_id) or {}).get("panoramaUrl")
                or ""
            )
            captured_at = (
                _parse_dt(cap.get("capturedAt"))
                or _parse_dt(cap.get("captured_at"))
                or _parse_dt(cap.get("createdAt"))
                or _parse_dt(cap.get("uploadedAt"))
            )
            refs.append(
                CaptureRef(
                    capture_id=cap_id,
                    pin_id=str((pin or {}).get("_id") or (pin or {}).get("id") or ""),
                    room_name=room_name,
                    flat_name=flat_name,
                    captured_at=captured_at,
                    image_url=image_url,
                )
            )
        if source == "tours":
            # Only the photos that are stops in a published tour of this floor.
            refs = [r for r in refs if r.capture_id in tour_steps]
            # A published stop whose capture record is gone is still a real photo: use the tour's own image.
            have = {r.capture_id for r in refs}
            for cid, step in tour_steps.items():
                url = str(step.get("panoramaUrl") or "")
                if cid in have or not url:
                    continue
                pin = pins_by_id.get(str(step.get("pinId") or "")) or {}
                flat_name, room_name = _FALLBACK_LOCATION
                picked = pick_location_from_pin(pin) if pin else None
                if picked:
                    flat_name, room_name = picked
                refs.append(CaptureRef(
                    capture_id=cid,
                    pin_id=str(pin.get("_id") or pin.get("id") or ""),
                    room_name=room_name,
                    flat_name=flat_name,
                    captured_at=None,
                    image_url=url,
                ))
        return refs

    async def _get_room_heatmap(
        self,
        org_id: str,
        floor_plan_id: str,
        activities_by_room: dict[tuple[str, str], list[float]],
        captures_by_room: dict[tuple[str, str], int],
    ) -> list[dict[str, Any]]:
        """Colors every room the floor plan's room-map knows about.

        "no_images" vs the rest is driven by REAL capture presence
        (`captures_by_room`, built directly from resolved pin->room captures)
        — NOT by whether the AI found confirmable activity evidence there.
        Those are different questions: a room can have real uploaded photos
        that the model simply couldn't match to any checklist activity. Product
        rule: any photographed room is "in_progress" (field capture implies
        work is underway) — never a separate "uploaded / unconfirmed" state.
        Only rooms with zero captures stay "no_images".
        """
        if not floor_plan_id:
            return []
        cached = await self._room_maps.get_cached(floor_plan_id, org_id)
        flats = await self._room_maps.get_sanitized_flats(
            floor_plan_id, org_id, cached=cached,
        )

        heatmap: list[dict[str, Any]] = []
        for flat_entry in flats:
            flat_name = _canonical_flat_label(str(flat_entry.get("flat") or ""))
            for room in flat_entry.get("rooms") or []:
                room_name = room.get("name") or ""
                polygon = room.get("polygon") or []
                key = (flat_name, room_name)
                # Case-insensitive + legacy A/B/C flat labels so status isn't lost.
                legacy_keys = [
                    k for k in captures_by_room
                    if str(k[1]).strip().lower() == str(room_name).strip().lower()
                    and _canonical_flat_label(k[0]) == flat_name
                ]
                captures_count = captures_by_room.get(key, 0)
                if not captures_count:
                    captures_count = sum(captures_by_room.get(k, 0) for k in legacy_keys)
                pcts = list(activities_by_room.get(key, []))
                if not pcts:
                    for k in activities_by_room:
                        if (
                            str(k[1]).strip().lower() == str(room_name).strip().lower()
                            and _canonical_flat_label(k[0]) == flat_name
                        ):
                            pcts.extend(activities_by_room.get(k, []))
                if captures_count == 0:
                    state = "no_images"
                elif pcts and all(p >= COMPLETE_THRESHOLD for p in pcts):
                    state = "completed"
                else:
                    # Captured = work in progress, whether or not the model
                    # returned activity percentages yet.
                    state = "in_progress"
                heatmap.append({
                    "flatName": flat_name,
                    "roomName": room_name,
                    "polygon": polygon,
                    "state": state,
                    "capturesCount": captures_count,
                })
        return heatmap

    # ── Snapshot generation ────────────────────────────────────────────────────

    async def analyze_floor(
        self,
        org_id: str,
        floor_id: str,
        *,
        as_of: datetime | None = None,
        analyzed_by: str | None = None,
        source: str = "captures",
    ) -> dict[str, Any]:
        source = "tours" if source == "tours" else "captures"
        context = await self._get_floor_context(org_id, floor_id)
        if not context:
            raise ValueError("Floor not found")

        as_of = as_of or _utcnow()
        floor_plan_id = context.get("floorPlanId") or ""
        # Upgrade / rebuild stale room maps (schema v2 drops Flat 01 (A)/(B)
        # phantoms) before resolving pins, so capture assignment and heatmap
        # share the same canonical flat list.
        if floor_plan_id and context.get("floorPlanImageUrl"):
            await self._room_maps.ensure_room_map(
                floor_plan_id=floor_plan_id,
                org_id=org_id,
                image_url=str(context["floorPlanImageUrl"]),
                force=False,
            )
        # Recreate pins for captures whose backing pin/room was deleted in a
        # sync race — otherwise Images Analyzed undercounts and Pin N vanishes
        # from the plan while still appearing in the gallery.
        restored = await restore_orphan_pins_for_floor(
            self._db,
            org_id=org_id,
            floor_id=floor_id,
            floor_plan_id=floor_plan_id or None,
            resequence=True,
        )
        if restored:
            logger.info(
                "[construction-progress] restored {} orphan pin(s) before analyze floor={}",
                restored, floor_id,
            )
        # Which core activities this floor is assessed for (default: all of them).
        from app.services.construction_progress_scope_service import (
            ConstructionProgressScopeService,
            scope_filtered_core,
        )

        scope_ids = await ConstructionProgressScopeService(self._db).get_effective_ids(org_id, floor_id)
        scoped_activities = scope_filtered_core(scope_ids)
        scope_set = {a.activity_id for a in scoped_activities}
        captures = await self._get_capture_refs(org_id, floor_id, floor_plan_id, source=source)
        if source == "tours" and not captures:
            raise ValueError(
                "This floor has no published virtual tour with photos to analyse. "
                "Publish a tour, or choose the Capture Gallery images instead."
            )
        tour_stops_total = len(await self.tour_steps(org_id, floor_id, floor_plan_id)) if source == "tours" else None
        tour_stops_used = len(captures) if source == "tours" else None
        # Defence-in-depth: never leave A/B/C on capture refs even if a stale
        # map briefly resolved them that way.
        captures = [
            CaptureRef(
                capture_id=c.capture_id,
                pin_id=c.pin_id,
                room_name=c.room_name,
                flat_name=_canonical_flat_label(c.flat_name),
                captured_at=c.captured_at,
                image_url=c.image_url,
            )
            for c in captures
        ]
        capture_lookup = {c.capture_id: c for c in captures}

        # "Flat Finishing Works" must reach 100% only once EVERY ROOM in every
        # physical flat confirms an activity, not just one photographed room
        # in that flat — so the provider needs the full roster of rooms per
        # flat (and per common-area) from the room map, not just the ones
        # that happen to have a capture yet. A room with zero evidence still
        # occupies a denominator slot (it contributes 0%), which is what
        # makes "2 of 40 rooms done" read as 5%, not 100%.
        flat_units: list[str] = []
        common_area_units: list[str] = []
        flat_room_rosters: dict[str, list[str]] = {}
        sanitized_flats: list[dict[str, Any]] = []
        if floor_plan_id:
            cached_room_map = await self._room_maps.get_cached(floor_plan_id, org_id)
            sanitized_flats = await self._room_maps.get_sanitized_flats(
                floor_plan_id, org_id, cached=cached_room_map,
            )
            for flat_entry in sanitized_flats:
                flat_name = _canonical_flat_label(str(flat_entry.get("flat") or ""))
                if not flat_name:
                    continue
                # Preserve every room polygon on this flat (including duplicate
                # Dress/Sit-Out after disambiguation). Order is stable for UI.
                room_names = [
                    str(r.get("name") or "").strip()
                    for r in (flat_entry.get("rooms") or [])
                    if str(r.get("name") or "").strip()
                ]
                if flat_name == _COMMON_AREA_FLAT:
                    common_area_units = complete_common_area_roster(room_names)
                else:
                    flat_units.append(flat_name)
                    # Guarantee every functional room on the floor plan appears
                    # in Flat Finishing (extract/sanitize often omit Kitchen,
                    # Multi-Purpose, labeled Dress/Balcony, etc.).
                    flat_room_rosters[flat_name] = complete_flat_room_roster(
                        flat_name, room_names,
                    )

        # Any pin-attributed room must appear in Flat Finishing even if the
        # room-map roster briefly omitted it (name drift / late sanitize).
        for cap in captures:
            fname = _canonical_flat_label(cap.flat_name)
            rname = str(cap.room_name or "").strip()
            if not fname or not rname or fname == "Unknown":
                continue
            if fname == _COMMON_AREA_FLAT:
                if rname not in common_area_units:
                    common_area_units.append(rname)
                continue
            roster = flat_room_rosters.setdefault(fname, [])
            if fname not in flat_units:
                flat_units.append(fname)
            if rname not in roster:
                roster.append(rname)

        # Re-complete after capture union so templates still fill gaps.
        for fname in list(flat_room_rosters.keys()):
            if fname == _COMMON_AREA_FLAT:
                continue
            flat_room_rosters[fname] = complete_flat_room_roster(
                fname, flat_room_rosters[fname],
            )
        common_area_units = complete_common_area_roster(common_area_units)

        # Only rooms that have a point marked on the floor plan (or a capture) are part of the report.
        _all_pins = await self._db["capture_pins"].find({"orgId": org_id, "floorId": floor_id}).to_list(length=1000)
        _pin_locations = resolved_pin_locations(_all_pins, sanitized_flats)
        marked_bases = marked_room_bases(_pin_locations, captures)
        flat_units, common_area_units = prune_rosters_to_marked(
            flat_room_rosters, flat_units, common_area_units, marked_bases,
        )

        # Factual site metadata — rendered into the vision prompt as facts
        # (not instructions) so the model treats project/tower/floor as
        # provenance context without letting it inflate confidence. T7e.
        provider_context: dict[str, str] = {
            "org_id": org_id,
            "project_name": str(context.get("projectName") or ""),
            "tower_name": str(context.get("towerName") or ""),
            "floor_label": str(context.get("floorLabel") or ""),
            "captured_at": as_of.isoformat() if as_of else "",
        }
        usage_meta: dict[str, Any] = dict(
            org_id=org_id,
            source="construction_progress",
            project_id=str(context.get("projectId") or ""),
            project_name=str(context.get("projectName") or ""),
            tower=str(context.get("towerName") or ""),
            floor=str(context.get("floorLabel") or ""),
            requested_by=analyzed_by,
            entity_id=floor_id,
        )
        # Every token billed for this analysis is recorded - including a run that fails half-way.
        from app.services.llm_usage_context import capture_usage
        from app.services.llm_usage_service import LLMUsageService

        with capture_usage() as usage_cap:
            try:
                result = await self._provider.assess_floor_progress(
                    floor_id=floor_id,
                    activities=scoped_activities,
                    captures=captures,
                    as_of=as_of,
                    flat_units=flat_units or None,
                    common_area_units=common_area_units or None,
                    flat_room_rosters=flat_room_rosters or None,
                    context=provider_context,
                )
            except BaseException:
                await LLMUsageService(self._db).record_capture(usage_cap, ok=False, **usage_meta)
                raise
        await LLMUsageService(self._db).record_capture(usage_cap, ok=True, **usage_meta)

        # Built from each capture's OWN raw per-activity results, not from
        # which capture "won" an activity's flat-level best-evidence
        # comparison. A room's heatmap status must reflect what its own
        # photo showed — a sibling room in the same flat scoring higher on
        # the same activities must never make THIS room look untouched, even
        # though only one of them can be the flat-level "winner" for the
        # activity card. Falls back to the old evidence-id-based behaviour
        # for a provider that doesn't populate per_capture_completion.
        activities_by_room: dict[tuple[str, str], list[float]] = {}
        if result.per_capture_completion:
            for cap_id, pcts in result.per_capture_completion.items():
                cap = capture_lookup.get(cap_id)
                if cap:
                    activities_by_room.setdefault((cap.flat_name, cap.room_name), []).extend(pcts)
        else:
            for a in result.activities:
                for cid in a.evidence_capture_ids:
                    cap = capture_lookup.get(cid)
                    if cap:
                        activities_by_room.setdefault((cap.flat_name, cap.room_name), []).append(a.completion_pct)

        activity_docs = []
        for a in result.activities:
            if a.activity.activity_id not in scope_set:
                continue  # never trust the model with an activity nobody selected
            activity_docs.append({
                "activityId": a.activity.activity_id,
                "name": a.activity.name,
                "section": a.activity.section,
                "sequenceIndex": a.activity.sequence_index,
                "status": a.status,
                "completionPct": a.completion_pct,
                "confidencePct": a.confidence_pct,
                "evidenceCaptureIds": a.evidence_capture_ids,
                "assessmentStatus": a.assessment_status,
                "detectionType": a.detection_type,
                "coveragePct": a.coverage_pct,
                "reviewRequired": a.review_required,
                "reviewReason": a.review_reason,
                "evidenceDetails": a.evidence_details,
            })

        captures_by_room: dict[tuple[str, str], int] = {}
        for cap in captures:
            key = (cap.flat_name, cap.room_name)
            captures_by_room[key] = captures_by_room.get(key, 0) + 1

        room_heatmap = await self._get_room_heatmap(
            org_id, context["floorPlanId"], activities_by_room, captures_by_room
        )

        pins_for_align = await self._db["capture_pins"].find(
            {"orgId": org_id, "floorId": floor_id}
        ).to_list(length=1000)
        flats_for_align: list[dict[str, Any]] = []
        if floor_plan_id:
            cached_for_align = await self._room_maps.get_cached(floor_plan_id, org_id)
            flats_for_align = await self._room_maps.get_sanitized_flats(
                floor_plan_id, org_id, cached=cached_for_align,
            )
        room_heatmap, heatmap_pins = _align_heatmap_to_pins(
            room_heatmap,
            pins=pins_for_align,
            captures=captures,
            flats=flats_for_align,
        )

        room_heatmap = drop_unmarked_heatmap_rooms(room_heatmap, marked_bases)

        # Three honest buckets, not two: lumping "actively being worked on,
        # with real photos" together with "never photographed at all" under
        # one "pending" number is what made a floor with visible in-progress
        # rooms still read as "0 completed / 54 pending" — indistinguishable
        # from a floor nobody has touched yet.
        rooms_completed = sum(1 for r in room_heatmap if r["state"] == "completed")
        rooms_in_progress = sum(1 for r in room_heatmap if r["state"] in ("uploaded", "in_progress"))
        # Legacy snapshots may still carry "uploaded"; treat as in_progress for counts.
        rooms_not_started = sum(1 for r in room_heatmap if r["state"] == "no_images")
        # Activity status buckets (v4.4):
        activities_completed = sum(1 for a in activity_docs if a["status"] == "completed")
        activities_in_progress = sum(1 for a in activity_docs if a["status"] == "in_progress")
        activities_not_assessed = sum(1 for a in activity_docs if a["status"] == "not_assessed")
        activities_not_observable = sum(1 for a in activity_docs if a["status"] == "not_observable")
        # Legacy "no_evidence" (should be rare after evidence-aware status) counts
        # with not_assessed for summary totals.
        activities_no_evidence = sum(1 for a in activity_docs if a["status"] == "no_evidence")
        activities_not_started = activities_not_assessed + activities_not_observable + activities_no_evidence
        confident_docs = [a for a in activity_docs if a["confidencePct"] > 0]
        avg_confidence = (
            round(sum(a["confidencePct"] for a in confident_docs) / len(confident_docs), 1)
            if confident_docs else 0.0
        )
        last_inspection = max((c.captured_at for c in captures if c.captured_at), default=None)

        # Floor-level status: "Completed" only if EVERY scorable activity is
        # "completed". not_observable is excluded (cannot finish from photos).
        # not_assessed still blocks "Completed" — required areas without
        # photos must not let the floor read as done.
        scorable_activity_docs = [
            a for a in activity_docs if a["status"] != "not_observable"
        ]
        overall_status = (
            "completed"
            if scorable_activity_docs and all(a["status"] == "completed" for a in scorable_activity_docs)
            else "in_progress"
        )

        flat_progress_docs = [
            {
                "flatName": fp.flat_name,
                "completionPct": fp.completion_pct,
                "roomsComplete": fp.rooms_complete,
                "roomsTotal": fp.rooms_total,
                "roomsRequired": getattr(fp, "rooms_required", fp.rooms_total),
                "roomsPhotographed": getattr(fp, "rooms_photographed", fp.rooms_total),
                "isFullyComplete": getattr(fp, "is_fully_complete", False),
                "rooms": [
                    {
                        "roomName": r.room_name,
                        "isComplete": r.is_complete,
                        "activities": [
                            {
                                "activityId": a.activity_id,
                                "activityName": a.activity_name,
                                "completionPct": a.completion_pct,
                                "confidencePct": a.confidence_pct,
                                "evidenceCaptureIds": a.evidence_capture_ids,
                                "evidence": a.evidence or "",
                                "assessmentStatus": a.assessment_status,
                                "detectionType": a.detection_type,
                                "visualIndicatorsFound": a.visual_indicators_found,
                                "visualIndicatorsMissing": a.visual_indicators_missing,
                                "explanation": a.explanation,
                                "reviewRequired": a.review_required,
                                "reviewReason": a.review_reason,
                                "evidenceDetails": a.evidence_details,
                                "inferredFrom": a.inferred_from,
                                "lastCapturedAt": a.last_captured_at,
                                "status": (
                                    getattr(a, "status", None)
                                    or (
                                        "completed" if a.completion_pct >= 100.0
                                        else "in_progress" if (
                                            a.completion_pct > 0 or a.evidence_capture_ids
                                        )
                                        else "no_evidence"
                                    )
                                ),
                            }
                            for a in r.activities
                        ],
                    }
                    for r in fp.rooms
                ],
            }
            for fp in result.flat_progress
        ]

        # Server-side gate: an assessment for an unselected or room-inapplicable activity is dropped
        # even if the model returned it, so it can never reach a number.
        for _fp in flat_progress_docs:
            _fname = _canonical_flat_label(str(_fp["flatName"]))
            for _room in _fp["rooms"]:
                _allowed = set(_core_applicable_ids(_fname, str(_room["roomName"]), scope_ids))
                _room["activities"] = [
                    a for a in _room["activities"] if str(a.get("activityId") or "") in _allowed
                ]
                # Every applicable activity is listed for a photographed room; one the model did not see is shown as
                # not seen (unknown), never silently left out and never counted as 0%.
                if int(_room.get("capturesCount") or 0) > 0:
                    _have = {str(a.get("activityId") or "") for a in _room["activities"]}
                    for _aid in _core_applicable_ids(_fname, str(_room["roomName"]), scope_ids):
                        if _aid not in _have:
                            _room["activities"].append(not_seen_activity_doc(_aid, _core_activity_name(_aid)))

        # Guarantee every flat's full room-map roster is present in Flat
        # Finishing Works (provider may omit empty rooms on some paths).
        by_flat_doc = {
            _canonical_flat_label(str(d["flatName"])): d for d in flat_progress_docs
        }
        roster_for_heal = dict(flat_room_rosters)
        if common_area_units:
            roster_for_heal[_COMMON_AREA_FLAT] = list(common_area_units)
        for flat_name, room_names in roster_for_heal.items():
            doc_fp = by_flat_doc.get(flat_name)
            if doc_fp is None:
                doc_fp = {
                    "flatName": flat_name,
                    "completionPct": 0.0,
                    "roomsComplete": 0,
                    "roomsTotal": len(room_names),
                    "rooms": [],
                }
                flat_progress_docs.append(doc_fp)
                by_flat_doc[flat_name] = doc_fp
            existing = {str(r.get("roomName") or "") for r in doc_fp["rooms"]}
            for room_name in room_names:
                if room_name in existing:
                    continue
                doc_fp["rooms"].append({
                    "roomName": room_name,
                    "isComplete": False,
                    "activities": [],
                    "pinNumbers": [],
                    "capturesCount": 0,
                })
                existing.add(room_name)
            # Stable alphabetical order so every flat reads consistently.
            doc_fp["rooms"].sort(key=lambda r: str(r.get("roomName") or "").lower())

        # Attach pin numbers + capture counts so Flat Finishing Works can show
        # every roster room with accurate coverage (not "No Photos Yet" when
        # pins/captures exist under that room name).
        # Prefer attributed pin→room from heatmapPins (human label / locate_pin).
        # Do NOT reassign pins by "tip inside room AABB" — overlapping Dress /
        # Puja / Living boxes falsely marked unphotographed rooms as captured.
        # Also fold pin rooms into roster (same guarantee as captures above).
        for p in heatmap_pins:
            fname = _canonical_flat_label(str(p.get("flatName") or ""))
            rname = str(p.get("roomName") or "").strip()
            if not fname or not rname or fname in (_COMMON_AREA_FLAT, "Unknown"):
                continue
            doc_fp = by_flat_doc.get(fname)
            if doc_fp is None:
                continue
            if not any(str(r.get("roomName") or "") == rname for r in doc_fp["rooms"]):
                doc_fp["rooms"].append({
                    "roomName": rname,
                    "isComplete": False,
                    "activities": [],
                    "pinNumbers": [],
                    "capturesCount": 0,
                })
                doc_fp["rooms"].sort(key=lambda r: str(r.get("roomName") or "").lower())

        caps_by_room_key = {
            _room_key(flat, room): count
            for (flat, room), count in captures_by_room.items()
        }
        # Polygons only disambiguate plain labels (Dress → Dress (Master Bedroom)).
        room_poly_by_flat: dict[str, list[tuple[str, list[dict[str, float]]]]] = {}
        for flat_entry in flats_for_align:
            fname = _canonical_flat_label(str(flat_entry.get("flat") or ""))
            for r in flat_entry.get("rooms") or []:
                poly = _normalize_polygon(r.get("polygon") or [])
                if poly:
                    room_poly_by_flat.setdefault(fname, []).append(
                        (str(r.get("name") or ""), poly)
                    )

        for fp in flat_progress_docs:
            fname = _canonical_flat_label(str(fp["flatName"]))
            flat_pins = [
                p for p in heatmap_pins
                if _canonical_flat_label(str(p.get("flatName") or "")) == fname
            ]
            flat_polys = room_poly_by_flat.get(fname, [])
            for room in fp["rooms"]:
                rname = str(room["roomName"])
                key = _room_key(fname, rname)
                card_polys = [poly for n, poly in flat_polys if _norm(n) == _norm(rname)]
                matched: list[dict[str, Any]] = []
                for p in flat_pins:
                    try:
                        xy = (float(p["x"]), float(p["y"]))
                    except (TypeError, ValueError):
                        xy = None
                    if _pin_label_matches_room(
                        str(p.get("roomName") or ""),
                        rname,
                        pin_xy=xy,
                        card_polys=card_polys,
                    ):
                        matched.append(p)
                pin_nums = sorted({
                    int(p["sequenceNumber"])
                    for p in matched
                    if int(p.get("sequenceNumber") or 0)
                })
                # Exact capture-key hits only — never invent coverage from a
                # neighbour pin tip or a stale captures_by_room geometry label.
                caps = int(caps_by_room_key.get(key, 0) or 0)
                pin_caps = sum(int(p.get("capturesCount") or 0) for p in matched)
                room["pinNumbers"] = pin_nums
                # Prefer attributed heatmap pins. If pins match but caps_by_room
                # used a different spelling, keep the pin count. If nothing
                # matched, force 0 even when caps_by_room has a phantom key.
                if matched:
                    room["capturesCount"] = max(caps, pin_caps)
                else:
                    room["capturesCount"] = 0
                if int(room["capturesCount"] or 0) <= 0 and not room.get("activities"):
                    room["isComplete"] = False

            # Recomputed below across the FULL roster (uncaptured = 0%).

        # Prefer residential flats first in the Flat Finishing dropdown.
        flat_progress_docs.sort(
            key=lambda d: (
                0 if str(d.get("flatName") or "").lower().startswith("flat") else 1,
                str(d.get("flatName") or ""),
            )
        )

        # Coverage + full-roster % (uncaptured rooms = 0%).
        heal_flat_progress_coverage(flat_progress_docs, heatmap_pins)
        recompute_flat_finishing_pcts(flat_progress_docs, scope_ids)

        # Only flats someone marked on the floor plan count; labels the room map read off the drawing that have no point
        # (and no photos) are dropped so they cannot show up as 0% flats.
        marked_flats = marked_flat_names(pins_for_align, flats_for_align)
        drop_unmarked_flats(flat_progress_docs, marked_flats, heatmap_pins)
        flat_summary, common_summary, overall_finishing_pct = finishing_summaries(flat_progress_docs)
        # The floor is only "Completed" when every flat AND every common region is - not when a few
        # floor-level activity averages happen to read 100 %.
        overall_status = (
            "completed"
            if flat_summary["total"] > 0
            and flat_summary["completed"] == flat_summary["total"]
            and common_summary["completed"] == common_summary["total"]
            else "in_progress"
        )

        # Coverage ≠ progress: rooms with ≥1 usable capture ÷ roster rooms.
        roster_room_count = sum(len(fp.get("rooms") or []) for fp in flat_progress_docs)
        photographed_room_count = sum(
            1
            for fp in flat_progress_docs
            for r in (fp.get("rooms") or [])
            if int(r.get("capturesCount") or 0) >= 1
        )
        coverage_pct = (
            round((photographed_room_count / roster_room_count) * 100, 1)
            if roster_room_count
            else 0.0
        )

        doc = {
            "orgId": org_id,
            "projectId": context["projectId"],
            "towerId": context["towerId"],
            "floorId": floor_id,
            "projectName": context["projectName"],
            "towerName": context["towerName"],
            "floorName": context["floorLabel"],
            "floorPlanId": context["floorPlanId"],
            "floorPlanImageUrl": context["floorPlanImageUrl"],
            "snapshotDate": as_of,
            "overallProgressPct": overall_finishing_pct,
            "overallConfidencePct": result.overall_confidence_pct,
            "overallStatus": overall_status,
            "imagesAnalyzedCount": len(result.scored_capture_ids) or len(captures),
            "imageSource": source,
            # Tour runs: how many photos the published tours hold, and how many of them were analysed (a photo
            # that belongs to another floor is left out).
            "tourStops": tour_stops_total,
            "tourStopsAnalysed": tour_stops_used,
            "activities": activity_docs,
            "roomHeatmap": room_heatmap,
            "heatmapPins": heatmap_pins,
            "flatProgress": flat_progress_docs,
            "markedFlats": marked_flats,
            "flatFinishing": flat_summary,
            "commonFinishing": common_summary,
            "activityScope": list(scope_ids),
            "analysedActivityScope": list(scope_ids),
            "scopeChangedSinceAnalysis": False,
            "summaryCards": {
                "roomsCompleted": rooms_completed,
                "roomsInProgress": rooms_in_progress,
                "roomsNotStarted": rooms_not_started,
                "activitiesCompleted": activities_completed,
                "activitiesInProgress": activities_in_progress,
                "activitiesNotStarted": activities_not_started,
                "activitiesNotAssessed": activities_not_assessed,
                "activitiesNotObservable": activities_not_observable,
                "imagesAnalyzed": len(result.scored_capture_ids) or len(captures),
                # Newest capture date among the photos that were actually scored (not the analysis date).
                "lastInspection": result.last_inspection or last_inspection,
                "analysedAt": as_of,
                "avgConfidencePct": avg_confidence,
                "coveragePct": coverage_pct,
            },
            "executiveSummary": result.executive_summary,
            "model": result.model,
            "analyzedBy": analyzed_by,
            "promptVersion": _prompt_version(),
            "rigVersion": _rig_version(),
            "createdAt": _utcnow(),
        }
        insert_result = await self._db[_COLLECTION].insert_one(doc)
        doc["_id"] = insert_result.inserted_id
        logger.info(
            "Construction progress snapshot created floor_id={} org_id={} overall={}%",
            floor_id, org_id, overall_finishing_pct,
        )
        # Re-apply human pin + activity corrections onto the new snapshot so a
        # fresh analyze does not wipe Floor-1 (and later) review fixes.
        try:
            from app.services.review_correction_applier import ReviewCorrectionApplier
            applied = await ReviewCorrectionApplier(self._db).backfill_floor(
                org_id=org_id, floor_id=floor_id, owner=analyzed_by,
            )
            logger.info("Re-applied review corrections after analyze: {}", applied)
            # Reload so API response includes human-corrected flatProgress.
            refreshed = await self._db[_COLLECTION].find_one({"_id": doc["_id"]})
            if refreshed:
                doc = refreshed
        except Exception as exc:
            logger.warning("Post-analyze review correction apply failed: {}", exc)
        return _serialize_snapshot(doc)

    # ── Reads ──────────────────────────────────────────────────────────────────

    async def get_latest_snapshot(self, org_id: str, floor_id: str) -> dict[str, Any] | None:
        # Prefer exact floorId; also accept legacy docs that stored id under floor_id.
        doc = await self._db[_COLLECTION].find_one(
            own_reports({"orgId": org_id, "floorId": floor_id}), sort=[("snapshotDate", -1)]
        )
        if not doc:
            doc = await self._db[_COLLECTION].find_one(
                own_reports({"orgId": org_id, "floor_id": floor_id}), sort=[("snapshotDate", -1)]
            )
        if not doc:
            return None
        flats = list(doc.get("flatProgress") or [])
        pins = list(doc.get("heatmapPins") or [])
        healed = heal_flat_progress_coverage(flats, pins)
        recomputed = recompute_flat_finishing_pcts(flats, doc.get("activityScope"))
        flat_summary, common_summary, overall = finishing_summaries(flats)
        # What is returned leaves out flats nobody marked on the floor plan. The stored report is not changed.
        shown = list(flats)
        drop_unmarked_flats(shown, doc.get("markedFlats") or [], pins)
        if len(shown) != len(flats):
            flat_summary, common_summary, overall = finishing_summaries(shown)
        doc["flatProgress"] = shown
        doc["flatFinishing"] = flat_summary
        doc["commonFinishing"] = common_summary
        if healed or recomputed or abs(float(doc.get("overallProgressPct") or 0.0) - overall) > 0.05:
            doc["overallProgressPct"] = overall
            try:
                await self._db[_COLLECTION].update_one(
                    {"_id": doc["_id"]},
                    {
                        "$set": {
                            "flatProgress": flats,
                            "flatFinishing": flat_summary,
                            "commonFinishing": common_summary,
                            "overallProgressPct": overall,
                            "updatedAt": _utcnow(),
                        }
                    },
                )
            except Exception as exc:
                logger.warning("Failed to persist flatProgress coverage/pct heal: {}", exc)
        return _serialize_snapshot(doc)

    async def delete_floor_reports(self, org_id: str, floor_id: str) -> int:
        """Delete every progress snapshot for a floor, resetting it back to 'not analyzed'."""
        result = await self._db[_COLLECTION].delete_many({"orgId": org_id, "floorId": floor_id})
        return result.deleted_count

    async def purge_snapshots_citing_capture(self, org_id: str, capture_id: str) -> int:
        """
        Delete every stored snapshot whose per-activity evidence cites a capture
        that has just been deleted.

        Snapshots are computed once by analyze_floor and persisted as an
        immutable record ("one snapshot per floor per day" — see this module's
        docstring); nothing previously invalidated them when their SOURCE
        captures were deleted elsewhere (a pin delete, a capture cleanup, the
        old-Cloudinary-account migration). Confirmed in production: two other
        projects' floors kept reporting a stale non-zero overallProgressPct
        (e.g. 4.1%, 3.0%) sourced entirely from evidenceCaptureIds that no
        longer existed in the captures collection, with ZERO real captures
        left on those floors — indistinguishable from genuine progress to
        anyone reading the dashboard/Drishti summary. A snapshot whose
        evidence has been deleted is not stale-but-close-enough; it is
        describing captures that no longer exist, so it is deleted outright
        rather than patched, and the floor reverts to "not yet analyzed"
        until it is genuinely re-analyzed against real, current captures.
        """
        cid = str(capture_id or "").strip()
        if not cid:
            return 0
        match = {"orgId": org_id, "flatProgress.rooms.activities.evidenceCaptureIds": cid}
        stale_ids = [
            doc["_id"]
            async for doc in self._db[_COLLECTION].find(match, {"_id": 1})
        ]
        if not stale_ids:
            return 0
        result = await self._db[_COLLECTION].delete_many({"_id": {"$in": stale_ids}})
        if result.deleted_count:
            logger.warning(
                "Purged {} stale construction-progress snapshot(s) citing deleted capture={} org_id={}",
                result.deleted_count, cid, org_id,
            )
        return result.deleted_count

    async def list_floor_summaries(
        self, org_id: str, *, accessible_project_ids: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """One row per floor — the picker list for the Construction Progress
        overview page. Floors never analyzed show progress=None so the UI can
        offer "Analyze now". Batches all lookups (towers/projects/latest
        snapshots) instead of one round trip per floor — with 100+ floors per
        org, the naive per-floor version took 15+ seconds; this is a handful
        of queries regardless of floor count.

        `accessible_project_ids=None` means no project filter (system admins
        — RBACService's sentinel for "all projects"); an explicit list is the
        hard boundary for a project-scoped manager/field-engineer, same
        contract as RBACService.get_accessible_project_ids."""
        # No length cap on floors/towers/projects: this used to stop at 1000 floors, so once an org held more than
        # that (two big projects plus imported towers) whole projects silently dropped out of the picker.
        floors = await self._db["floors"].find({"orgId": org_id}).to_list(length=None)
        if not floors:
            return []

        tower_ids = {str(f.get("towerId")) for f in floors if f.get("towerId")}
        towers = await self._db["towers"].find(
            {"orgId": org_id, "$or": [{"_id": {"$in": list(tower_ids)}}, {"id": {"$in": list(tower_ids)}}]}
        ).to_list(length=None)
        tower_by_id = {str(t.get("id") or t.get("_id")): t for t in towers}

        project_ids = {str(t.get("projectId")) for t in towers if t.get("projectId")}
        projects = await self._db["projects"].find(
            {"orgId": org_id, "$or": [{"_id": {"$in": list(project_ids)}}, {"id": {"$in": list(project_ids)}}]}
        ).to_list(length=None)
        project_by_id = {str(p.get("id") or p.get("_id")): p for p in projects}

        # Latest snapshot per floor via a single aggregation instead of N finds.
        latest_by_floor: dict[str, dict[str, Any]] = {}
        pipeline = [
            {"$match": own_reports({"orgId": org_id})},
            {"$sort": {"snapshotDate": -1}},
            {"$group": {"_id": "$floorId", "doc": {"$first": "$$ROOT"}}},
        ]
        async for row in self._db[_COLLECTION].aggregate(pipeline):
            latest_by_floor[str(row["_id"])] = row["doc"]

        # A floor counts as having captures if any pin on it links a real capture
        # via captureIds OR owns a capture through its backing roomId (orphans
        # healed at analyze time still need to make the floor listable).
        # Read EVERY pin (only the three fields used). This used to stop at the first 5000 pins: a tower of 46
        # floors with ~110 points each is already ~5000, so once towers were imported the floors that really had
        # captures fell outside the window and this list came back empty.
        pins = await self._db["capture_pins"].find(
            {"orgId": org_id},
            {"floorId": 1, "roomId": 1, "room_id": 1, "captureIds": 1, "capture_ids": 1},
        ).to_list(length=None)
        candidate_capture_ids: set[str] = set()
        room_ids_by_floor: dict[str, list[str]] = {}
        pin_ids_by_floor: dict[str, list[str]] = {}
        for pin in pins:
            fid = str(pin.get("floorId") or "")
            if not fid:
                continue
            room_id = str(pin.get("roomId") or pin.get("room_id") or "")
            if room_id:
                room_ids_by_floor.setdefault(fid, []).append(room_id)
            ids = [str(cid) for cid in (pin.get("captureIds") or pin.get("capture_ids") or []) if cid]
            if ids:
                pin_ids_by_floor.setdefault(fid, []).extend(ids)
                candidate_capture_ids.update(ids)

        existing_capture_ids: set[str] = set()
        if candidate_capture_ids:
            cursor = self._db["captures"].find(
                {
                    "orgId": org_id,
                    "$or": [
                        {"_id": {"$in": list(candidate_capture_ids)}},
                        {"id": {"$in": list(candidate_capture_ids)}},
                    ],
                },
                {"_id": 1, "id": 1},
            )
            async for doc in cursor:
                existing_capture_ids.add(str(doc.get("id") or doc.get("_id") or ""))

        floors_with_room_captures: set[str] = set()
        # room id -> floors owning it, so each capture is one dict lookup (was a scan of every floor's room list).
        # First owner only, exactly as before.
        floors_by_room: dict[str, str] = {}
        for _fid, _rids in room_ids_by_floor.items():
            for _rid in _rids:
                floors_by_room.setdefault(_rid, _fid)
        all_room_ids = list(floors_by_room)
        if all_room_ids:
            async for doc in self._db["captures"].find(
                {
                    "orgId": org_id,
                    "$or": [
                        {"roomId": {"$in": all_room_ids}},
                        {"room_id": {"$in": all_room_ids}},
                    ],
                },
                {"roomId": 1, "room_id": 1},
            ):
                rid = str(doc.get("roomId") or doc.get("room_id") or "")
                if rid in floors_by_room:
                    floors_with_room_captures.add(floors_by_room[rid])

        floors_with_captures = {
            fid for fid, cids in pin_ids_by_floor.items()
            if any(cid in existing_capture_ids for cid in cids)
        } | floors_with_room_captures

        accessible_set = set(accessible_project_ids) if accessible_project_ids is not None else None

        summaries: list[dict[str, Any]] = []
        for floor in floors:
            floor_id = str(floor.get("id") or floor.get("_id"))
            if floor_id not in floors_with_captures:
                continue
            tower = tower_by_id.get(str(floor.get("towerId")))
            floor_project_id = str((tower or {}).get("projectId") or "")
            if accessible_set is not None and floor_project_id not in accessible_set:
                continue
            project = project_by_id.get(str(tower.get("projectId"))) if tower else None
            # Archived (removed) projects are not part of the Projects page, so their floors are not listed either.
            if project is not None and project.get("archived") is True:
                continue
            latest = latest_by_floor.get(floor_id)
            overall_for_list = latest.get("overallProgressPct") if latest else None
            if latest and latest.get("flatProgress"):
                # Same single calculation as the floor dashboard, so the list and the detail never disagree.
                _flats = list(latest.get("flatProgress") or [])
                drop_unmarked_flats(_flats, latest.get("markedFlats") or [], list(latest.get("heatmapPins") or []))
                recompute_flat_finishing_pcts(_flats, latest.get("activityScope"))
                overall_for_list = finishing_summaries(_flats)[2]
            summaries.append({
                "floorId": floor_id,
                "projectId": floor_project_id,
                "projectName": str((project or {}).get("name") or ""),
                "towerId": str(floor.get("towerId") or ""),
                "towerName": str((tower or {}).get("name") or ""),
                "floorName": str(floor.get("label") or ""),
                "overallProgressPct": overall_for_list,
                "overallStatus": latest.get("overallStatus", "in_progress") if latest else None,
                "lastInspection": iso_utc((latest.get("summaryCards") or {}).get("lastInspection")) if latest else None,
                "analysedAt": iso_utc(latest.get("snapshotDate")) if latest else None,
                "analyzed": latest is not None,
            })
        return summaries

    async def get_timeline(self, org_id: str, floor_id: str) -> list[dict[str, Any]]:
        docs = await self._db[_COLLECTION].find(
            own_reports({"orgId": org_id, "floorId": floor_id})
        ).sort("snapshotDate", 1).to_list(length=1000)
        return [
            {
                "snapshotId": str(d["_id"]),
                "snapshotDate": iso_utc(d.get("snapshotDate")),
                "overallProgressPct": d.get("overallProgressPct", 0.0),
            }
            for d in docs
        ]

    async def compare(self, org_id: str, floor_id: str, from_id: str, to_id: str) -> dict[str, Any]:
        from bson import ObjectId

        def _oid(v: str):
            return ObjectId(v) if ObjectId.is_valid(v) else v

        before = await self._db[_COLLECTION].find_one(own_reports({"_id": _oid(from_id), "orgId": org_id, "floorId": floor_id}))
        after = await self._db[_COLLECTION].find_one(own_reports({"_id": _oid(to_id), "orgId": org_id, "floorId": floor_id}))
        if not before or not after:
            raise ValueError("Snapshot not found")

        before_by_id = {a["activityId"]: a for a in before.get("activities", [])}
        newly_completed = []
        for a in after.get("activities", []):
            prev = before_by_id.get(a["activityId"])
            if a["status"] == "completed" and (not prev or prev["status"] != "completed"):
                newly_completed.append(a["name"])

        return {
            "before": _serialize_snapshot(before),
            "after": _serialize_snapshot(after),
            "progressDelta": round(after.get("overallProgressPct", 0) - before.get("overallProgressPct", 0), 1),
            "newlyCompletedActivities": newly_completed,
        }

    async def get_heatmap(self, org_id: str, floor_id: str) -> list[dict[str, Any]]:
        latest = await self._db[_COLLECTION].find_one(
            own_reports({"orgId": org_id, "floorId": floor_id}), sort=[("snapshotDate", -1)]
        )
        return (latest or {}).get("roomHeatmap", [])


_FALLBACK_LOCATION = ("Unknown", "Unknown")


def _serialize_snapshot(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if not doc:
        return None
    from app.services.media_access import refresh_media_urls_in

    payload = {
        "snapshotId": str(doc["_id"]),
        "projectId": doc.get("projectId", ""),
        "projectName": doc.get("projectName", ""),
        "towerId": doc.get("towerId", ""),
        "towerName": doc.get("towerName", ""),
        "floorId": doc.get("floorId", ""),
        "floorName": doc.get("floorName", ""),
        "floorPlanId": doc.get("floorPlanId", ""),
        "floorPlanImageUrl": doc.get("floorPlanImageUrl", ""),
        "snapshotDate": doc.get("snapshotDate"),
        "overallProgressPct": doc.get("overallProgressPct", 0.0),
        "overallConfidencePct": doc.get("overallConfidencePct", 0.0),
        "overallStatus": doc.get("overallStatus", "in_progress"),
        "imagesAnalyzedCount": doc.get("imagesAnalyzedCount", 0),
        "imageSource": doc.get("imageSource") or "captures",
        "tourStops": doc.get("tourStops"),
        "tourStopsAnalysed": doc.get("tourStopsAnalysed"),
        "activities": doc.get("activities", []),
        "roomHeatmap": doc.get("roomHeatmap", []),
        "heatmapPins": doc.get("heatmapPins", []),
        "flatProgress": doc.get("flatProgress", []),
        "flatFinishing": doc.get("flatFinishing") or {},
        "commonFinishing": doc.get("commonFinishing") or {},
        "summaryCards": doc.get("summaryCards", {}),
        "activityScope": doc.get("activityScope"),
        "scopeChangedSinceAnalysis": bool(doc.get("scopeChangedSinceAnalysis")),
        "executiveSummary": doc.get("executiveSummary", ""),
        "model": doc.get("model", ""),
        "analyzedBy": doc.get("analyzedBy") or doc.get("analyzed_by"),
        "promptVersion": doc.get("promptVersion") or doc.get("prompt_version"),
        "rigVersion": doc.get("rigVersion") if doc.get("rigVersion") is not None else doc.get("rig_version"),
        "createdAt": doc.get("createdAt"),
    }
    return hide_retired_activities(iso_utc_walk(refresh_media_urls_in(payload)))


def iso_utc(value: Any) -> Any:
    """datetime -> ISO-8601 string that ALWAYS carries the UTC marker.

    MongoDB hands back naive datetimes; serialised as-is they have no timezone, so a browser reads them as
    LOCAL time and shows the wrong day/time (the date inconsistencies seen on the dashboard and reports).
    """
    if isinstance(value, datetime):
        dt = value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return value


def iso_utc_walk(value: Any) -> Any:
    if isinstance(value, datetime):
        return iso_utc(value)
    if isinstance(value, dict):
        return {k: iso_utc_walk(v) for k, v in value.items()}
    if isinstance(value, list):
        return [iso_utc_walk(v) for v in value]
    return value


def _prompt_version() -> str:
    from app.services.construction_progress_providers.vllm_provider import PROMPT_VERSION
    return PROMPT_VERSION


def _rig_version() -> int:
    from app.services.panorama_views import RIG_VERSION
    return RIG_VERSION
