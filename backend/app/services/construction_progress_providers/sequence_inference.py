"""Construction-sequence inference over the configurable dependency graph (activity_rules.DEPENDENCIES).

Replaces the hard-coded finish chains and the "block-backward zeroing" / MEP-door gate in precedence.py for
the live engine. Principles (from the product spec):

* A later activity that was DIRECTLY detected may prove an earlier one was done. The result is stored with
  ``detection = "inferred"`` and never as a direct detection. The directly observed value (if any) is kept.
* Only dependencies configured with infer = "full" or "cap" are used. "none" edges are ordering only, so
  unrelated activities and the quality of concealed services are never inferred.
* Inference never invents progress from the assumed order alone: it needs a driver with real evidence.
* When the earlier stage is still visible and was directly observed as clearly less complete than the later
  one, the two CONFLICT. Nothing is overridden: both are kept and flagged for manager review. When the
  earlier stage is hidden by the later one (``concealed_when_finished``) a low direct reading is not
  trustworthy, so it is raised and marked as inferred (the direct reading is kept in ``direct_pct``).
"""
from __future__ import annotations

from typing import Any

from app.services.construction_progress_providers.activity_rules import (
    DEPENDENCIES,
    rule_for,
)
from app.services.construction_progress_providers.progress_aggregation import (
    DETECTION_DIRECT,
    DETECTION_INFERRED,
    status_for_pct,
)

RELIABLE_DRIVER_CONFIDENCE = 50.0
CONFLICT_MARGIN_PCT = 30.0

_INFERRING = tuple(d for d in DEPENDENCIES if d.infer in ("full", "cap"))

# Each wall-finish coat is physically covered by the next one, so once the next coat is directly seen a
# low direct reading of the covered coat is not trustworthy (same reasoning as concealed_when_finished).
COVERED_BY_NEXT_COAT = frozenset({
    "flat.ceiling_punning_2", "flat.wall_punning_4", "flat.putty_39",
    "common.wall_punning_works_1", "common.putty_10",
})


def _label(activity_id: str) -> str:
    rule = rule_for(activity_id)
    return rule.label if rule else activity_id


def _driver_ok(entry: dict[str, Any], allow_inferred: bool) -> bool:
    if entry.get("pct") is None or float(entry["pct"]) <= 0:
        return False
    if entry.get("detection") == DETECTION_INFERRED:
        return allow_inferred
    return float(entry.get("conf") or 0.0) >= RELIABLE_DRIVER_CONFIDENCE


def apply_sequence_inference(unit: dict[str, dict[str, Any]]) -> list[str]:
    """Infer earlier activities of one room from its later ones, in place. Returns ids that were inferred."""
    inferred_ids: list[str] = []
    # Repeat so a chain (primer -> putty 2nd -> putty 1st -> punning) resolves regardless of dict order.
    for _ in range(len(_INFERRING) + 1):
        progressed = False
        for dep in _INFERRING:
            driver = unit.get(dep.later)
            if driver is None or not _driver_ok(driver, allow_inferred=(dep.infer == "full")):
                continue
            cap = float(driver["pct"])
            target = unit.get(dep.earlier)
            later_name, earlier_name = _label(dep.later), _label(dep.earlier)
            driver_ids = list(driver.get("evidence_ids") or ([driver["capture_id"]] if driver.get("capture_id") else []))

            if target is None or target.get("pct") is None:
                unit[dep.earlier] = {
                    "pct": cap,
                    "conf": min(float(driver.get("conf") or 0.0), 70.0),
                    "capture_id": driver_ids[0] if driver_ids else "",
                    "evidence": f"Inferred from {later_name} ({cap:.0f}% directly observed); {earlier_name} is not directly visible.",
                    "evidence_ids": driver_ids,
                    "status": status_for_pct(cap),
                    "detection": DETECTION_INFERRED,
                    "inferred_from": dep.later,
                    "indicators_found": [],
                    "indicators_missing": [],
                    "explanation": dep.note,
                    "views": list(driver.get("views") or []),
                    "review_required": False,
                    "review_reason": "",
                    "last_captured_at": driver.get("last_captured_at"),
                }
                inferred_ids.append(dep.earlier)
                progressed = True
                continue

            current = float(target["pct"])
            if current >= cap:
                continue
            rule = rule_for(dep.earlier)
            hidden = bool(rule and rule.concealed_when_finished) or dep.earlier in COVERED_BY_NEXT_COAT or target.get("detection") == DETECTION_INFERRED
            if hidden:
                if target.get("detection") != DETECTION_INFERRED:
                    target["direct_pct"] = current
                target.update({
                    "pct": cap,
                    "status": status_for_pct(cap),
                    "detection": DETECTION_INFERRED,
                    "inferred_from": dep.later,
                    "evidence": f"Inferred from {later_name} ({cap:.0f}% directly observed); {earlier_name} is covered by it.",
                    "evidence_ids": driver_ids,
                    "capture_id": driver_ids[0] if driver_ids else target.get("capture_id", ""),
                    "conf": max(float(target.get("conf") or 0.0), min(float(driver.get("conf") or 0.0), 70.0)),
                })
                if target["evidence_ids"] != driver_ids:
                    target["evidence_ids"] = driver_ids
                if dep.earlier not in inferred_ids:
                    inferred_ids.append(dep.earlier)
                progressed = True
            elif target.get("detection", DETECTION_DIRECT) == DETECTION_DIRECT and cap - current >= CONFLICT_MARGIN_PCT:
                reason = (
                    f"{earlier_name} was directly seen at {current:.0f}% but {later_name}, which normally follows it, "
                    f"is at {cap:.0f}%. Sequence conflict - please review."
                )
                for entry in (target, driver):
                    if not entry.get("review_required"):
                        entry["review_required"] = True
                        entry["review_reason"] = reason
        if not progressed:
            break
    return inferred_ids


# ---------------------------------------------------------------------------------------------------------
# Project rule: tiling in a wet area means its waterproofing was done
# ---------------------------------------------------------------------------------------------------------
# Waterproofing is applied to the WHOLE wet-room floor (and turned up the walls) before the first tile is laid,
# and it disappears under the tiles. So once tiles are on the floor of a toilet, balcony, utility or sit-out
# (or on the toilet walls), the coating cannot be seen any more and its absence from the photo means nothing.
# The generic graph edge only passes on the tiling PERCENTAGE (a half-tiled floor -> half-waterproofed), which
# understates waterproofing the moment tiling starts. This rule lifts it to 100 and marks it as inferred.

WATERPROOFING_ID = "flat.waterproofing_8"
TOILET_TILING_IDS = ("flat.toilet_utility_balcony_flooring_14", "flat.toilet_utility_dado_15")

_TILE_WORDS = ("tile", "tiling", "tiled", "grout", "protective sheet")
# Tiles that are only stored or about to be used are not tiling work.
_NOT_LAID_WORDS = ("stack", "stored", "storage", "leaning", "boxes", "box of", "pile", "bundle", "packing", "adhesive only")


def indicates_laid_tiles(indicators: Any) -> bool:
    """True when at least one non-negated indicator names tiles that are laid (not stacked, stored or leaning)."""
    for raw in indicators or ():
        text = str(raw or "").strip().lower()
        if not text or text.startswith(("no ", "not ", "without ", "absence of", "lack of", "missing", "none")):
            continue
        if any(m in text for m in ("no visible", "not visible", "not seen", "not laid", "not installed", "absent")):
            continue
        if any(w in text for w in _NOT_LAID_WORDS):
            continue
        if any(w in text for w in _TILE_WORDS):
            return True
    return False


def apply_wet_area_tiling_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """Credit the waterproofing of ONE wet room as completed when tiles are laid there. In place.

    The room must already be known to be a wet area (the caller checks the activity applies to it). Evidence, any of:
      * toilet floor tiling or toilet wall tiling directly detected above 0% with reliable confidence;
      * a waterproofing reading whose indicators name laid tiles (this is the only signal for a balcony, utility
        or sit-out, which have no tiling activity of their own).
    Returns True when the waterproofing entry was raised.
    """
    driver_ids = [
        aid for aid in TOILET_TILING_IDS
        if unit.get(aid) is not None and _driver_ok(unit[aid], allow_inferred=False)
    ]
    target = unit.get(WATERPROOFING_ID)
    tile_signal = target is not None and indicates_laid_tiles(target.get("indicators_found"))
    if not driver_ids and not tile_signal:
        return False
    if target is not None and target.get("pct") is not None and float(target["pct"]) >= 100.0:
        return False

    if driver_ids:
        driver = unit[driver_ids[0]]
        driver_ids_list = list(driver.get("evidence_ids") or ([driver["capture_id"]] if driver.get("capture_id") else []))
        why = f"Inferred from {_label(driver_ids[0])}: tiling means waterproofing was completed beneath it (project rule)."
        conf = min(float(driver.get("conf") or 0.0), 70.0)
        views = list(driver.get("views") or [])
        captured = driver.get("last_captured_at")
    else:
        driver_ids_list = list(target.get("evidence_ids") or ([target["capture_id"]] if target.get("capture_id") else []))
        why = "Inferred from the tiles laid on this wet-area floor: tiling means waterproofing was completed beneath it (project rule)."
        conf = max(float(target.get("conf") or 0.0), 60.0)
        views = list(target.get("views") or [])
        captured = target.get("last_captured_at")

    if target is None:
        unit[WATERPROOFING_ID] = target = {
            "indicators_found": [], "indicators_missing": [], "review_required": False, "review_reason": "",
        }
    elif target.get("pct") is not None and target.get("detection") != DETECTION_INFERRED:
        target["direct_pct"] = float(target["pct"])
    target.update({
        "pct": 100.0,
        "conf": conf,
        "status": status_for_pct(100.0),
        "detection": DETECTION_INFERRED,
        "inferred_from": driver_ids[0] if driver_ids else WATERPROOFING_ID,
        "evidence": why,
        "explanation": why,
        "evidence_ids": driver_ids_list,
        "capture_id": driver_ids_list[0] if driver_ids_list else "",
        "views": views,
        "last_captured_at": captured,
        "review_required": False,
        "review_reason": "",
    })
    return True
