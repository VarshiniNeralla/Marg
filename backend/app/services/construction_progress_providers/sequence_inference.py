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
from app.services.construction_progress_providers.surface_verifiers import IND_COAT, IND_SHEET, IND_TILES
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
# Project visual-guide rules about tiles and the blue protective sheet
# ---------------------------------------------------------------------------------------------------------
# From the project guide:
#   * Floor tiling completed or in progress, tiles being laid, or a blue protective sheet over the floor all mean the
#     screed is done (the screed lies under every tile, so it cannot be missing once tiles are down).
#   * In a toilet, balcony, utility or sit-out, laid tiles mean the waterproofing was done: the coating is applied to the
#     whole floor before the first tile and then disappears under it.
#   * A blue protective sheet laid over the floor means the flooring is completed (toilet and vitrified). A loose,
#     generic or unidentifiable sheet is NOT that: it stays unknown.
# The generic graph edges only pass on the tiling PERCENTAGE (a half-tiled floor -> half the screed), which understates
# these the moment tiling starts, so these rules lift them to 100 and mark them as inferred. The direct reading is kept.

SCREED_ID = "flat.floor_screed_1"
WATERPROOFING_ID = "flat.waterproofing_8"
TOILET_FLOORING_ID = "flat.toilet_utility_balcony_flooring_14"
TOILET_DADO_ID = "flat.toilet_utility_dado_15"
VITRIFIED_ID = "flat.vitrified_flooring_16"
TOILET_TILING_IDS = (TOILET_FLOORING_ID, TOILET_DADO_ID)
FLOOR_TILING_IDS = (TOILET_FLOORING_ID, VITRIFIED_ID)
_TILE_SIGNAL_IDS = (SCREED_ID, WATERPROOFING_ID, TOILET_FLOORING_ID, VITRIFIED_ID)
# Wall punning / gypsum finished means the floor below it was screeded first (project rule).
PUNNING_IDS = ("flat.wall_punning_4", "flat.gypsum_41", "flat.core_punning")

_TILE_WORDS = ("tile", "tiling", "tiled", "grout", "protective sheet", "blue sheet")
# Tiles that are only stored, boxed or about to be used are not tiling work; adhesive alone is not a tile.
_NOT_LAID_WORDS = ("stack", "stored", "storage", "leaning", "boxes", "box of", "pile", "bundle", "packing", "adhesive")
_NEGATION_STARTS = ("no ", "not ", "without ", "absence of", "lack of", "missing", "none")
_NEGATION_ANYWHERE = ("no visible", "not visible", "not seen", "not laid", "not installed", "absent")
# A sheet that cannot be told apart from packaging or that is not lying on a finished floor proves nothing.
_NOT_A_PROTECTIVE_SHEET = ("loose", "unidentif", "generic", "packaging", "debris", "torn", "unverified", "not blue", "no blue", "cannot")


def _usable_indicators(indicators: Any) -> list[str]:
    out: list[str] = []
    for raw in indicators or ():
        text = str(raw or "").strip().lower()
        if not text or text.startswith(_NEGATION_STARTS) or any(m in text for m in _NEGATION_ANYWHERE):
            continue
        out.append(text)
    return out


def indicates_laid_tiles(indicators: Any) -> bool:
    """True when at least one non-negated indicator names tiles that are laid (not stacked, stored or leaning)."""
    for text in _usable_indicators(indicators):
        if any(w in text for w in _NOT_LAID_WORDS):
            continue
        if any(w in text for w in _TILE_WORDS):
            return True
    return False


def names_blue_protective_sheet(indicators: Any) -> bool:
    """True when an indicator names a BLUE protective sheet over the floor (not a loose / generic / unidentifiable one)."""
    for text in _usable_indicators(indicators):
        if "blue" in text and "sheet" in text and not any(w in text for w in _NOT_A_PROTECTIVE_SHEET):
            return True
    return False


def _evidence_of(entry: dict[str, Any]) -> list[str]:
    return list(entry.get("evidence_ids") or ([entry["capture_id"]] if entry.get("capture_id") else []))


def _credit_full(unit: dict[str, dict[str, Any]], target_id: str, driver: dict[str, Any], why: str, *, driver_id: str) -> None:
    """Set one activity of the room to 100 as INFERRED, keeping the directly observed reading in direct_pct."""
    ids = _evidence_of(driver)
    target = unit.get(target_id)
    if target is None:
        unit[target_id] = target = {"indicators_found": [], "indicators_missing": []}
    elif target.get("pct") is not None and target.get("detection") != DETECTION_INFERRED:
        target["direct_pct"] = float(target["pct"])
    target.update({
        "pct": 100.0,
        "conf": max(float(target.get("conf") or 0.0), min(max(float(driver.get("conf") or 0.0), 60.0), 70.0)),
        "status": status_for_pct(100.0),
        "detection": DETECTION_INFERRED,
        "inferred_from": driver_id,
        "evidence": why,
        "explanation": why,
        "evidence_ids": ids,
        "capture_id": ids[0] if ids else "",
        "views": list(driver.get("views") or []),
        "last_captured_at": driver.get("last_captured_at"),
        "review_required": False,
        "review_reason": "",
    })


def _already_complete(entry: dict[str, Any] | None) -> bool:
    return entry is not None and entry.get("pct") is not None and float(entry["pct"]) >= 100.0


def apply_blue_sheet_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """A blue protective sheet over the floor means the toilet / vitrified flooring is completed. In place."""
    sheet_driver_id = next(
        (aid for aid in _TILE_SIGNAL_IDS if unit.get(aid) is not None and names_blue_protective_sheet(unit[aid].get("indicators_found"))),
        None,
    )
    if sheet_driver_id is None:
        return False
    driver = unit[sheet_driver_id]
    changed = False
    for aid in FLOOR_TILING_IDS:
        entry = unit.get(aid)
        if entry is None or _already_complete(entry):
            continue
        entry_ids = _evidence_of(entry) or _evidence_of(driver)
        if entry.get("pct") is not None and entry.get("detection") != DETECTION_INFERRED:
            entry["direct_pct"] = float(entry["pct"])
        why = "A blue protective sheet covers the finished floor, so the flooring is completed (project rule)."
        entry.update({
            "pct": 100.0, "status": status_for_pct(100.0), "evidence": why, "explanation": why,
            "conf": max(float(entry.get("conf") or 0.0), 60.0), "evidence_ids": entry_ids,
            "capture_id": entry_ids[0] if entry_ids else "", "review_required": False, "review_reason": "",
        })
        changed = True
    return changed


def _floor_tile_driver(unit: dict[str, dict[str, Any]]) -> tuple[str, dict[str, Any]] | None:
    """The activity that shows tiles on the floor of this room: a reliable flooring reading above 0, or a reading whose
    own indicators name laid tiles or a blue protective sheet."""
    for aid in FLOOR_TILING_IDS:
        entry = unit.get(aid)
        if entry is not None and _driver_ok(entry, allow_inferred=False):
            return aid, entry
    for aid in _TILE_SIGNAL_IDS:
        entry = unit.get(aid)
        if entry is not None and (indicates_laid_tiles(entry.get("indicators_found")) or names_blue_protective_sheet(entry.get("indicators_found"))):
            return aid, entry
    return None


_FLOOR_COVER_WHY = {
    IND_TILES: "tiles are laid or being laid on this floor",
    IND_SHEET: "a blue protective sheet covers this floor",
    IND_COAT: "a waterproofing coat covers this floor",
}


def _verified_floor_cover(entry: dict[str, Any] | None) -> str | None:
    """The phrase the screed check wrote when it SAW tiles, a blue sheet or a coat on the floor (else None)."""
    for text in (entry or {}).get("indicators_found") or ():
        if text in _FLOOR_COVER_WHY:
            return text
    return None


def apply_screed_tiling_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """Floor tiles laid, being laid, or a blue protective sheet over the floor mean the screed is completed. In place.

    A screed reading the second look verified as "tiles / sheet / coat on the floor" is shown as inferred (with the
    photos of that floor) instead of as a directly seen screed layer.
    """
    existing = unit.get(SCREED_ID)
    if _already_complete(existing):
        cover = _verified_floor_cover(existing)
        if cover is None or existing.get("detection") == DETECTION_INFERRED:
            return False
        kind = "tiling" if cover == IND_TILES else ("the blue protective sheet" if cover == IND_SHEET else "the waterproofing coat")
        why = f"Inferred from {kind}: {_FLOOR_COVER_WHY[cover]}, so the screed beneath is completed (project rule)."
        _credit_full(unit, SCREED_ID, existing, why, driver_id=SCREED_ID if cover != IND_COAT else WATERPROOFING_ID)
        return True
    found = _floor_tile_driver(unit)
    if found is None:
        return False
    driver_id, driver = found
    why = (
        f"Inferred from {_label(driver_id)}: tiles are laid or being laid on this floor (or a blue protective sheet covers it), "
        "so the screed beneath is completed (project rule)."
    )
    _credit_full(unit, SCREED_ID, driver, why, driver_id=driver_id)
    return True


def apply_screed_punning_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """Gypsum / wall punning that is finished means the screed under it is completed. In place."""
    if _already_complete(unit.get(SCREED_ID)):
        return False
    for pid in PUNNING_IDS:
        entry = unit.get(pid)
        if entry is not None and _driver_ok(entry, allow_inferred=False) and float(entry.get("pct") or 0.0) >= 100.0:
            why = f"Inferred from {_label(pid)}: the walls are finished, so the screed beneath is completed (project rule)."
            _credit_full(unit, SCREED_ID, entry, why, driver_id=pid)
            return True
    return False


def apply_screed_waterproofing_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """A waterproofing coat on the floor means the screed under it is completed (project rule). In place.

    Needs a DIRECTLY seen coat (a waterproofing reading above 0 that is not itself inferred from tiling).
    """
    if _already_complete(unit.get(SCREED_ID)):
        return False
    entry = unit.get(WATERPROOFING_ID)
    if entry is None or not _driver_ok(entry, allow_inferred=False):
        return False
    why = "Inferred from Waterproofing Works: a waterproofing coat covers the floor, so the screed beneath is completed (project rule)."
    _credit_full(unit, SCREED_ID, entry, why, driver_id=WATERPROOFING_ID)
    return True


def screed_inferred_from_tiling(entries: Any) -> bool:
    """True when any room's screed was credited because tiles are laid / being laid or a blue protective sheet is seen.

    The floor-level Screed Works card then reads 100%: tiling anywhere on the floor shows the screed is done.
    """
    tile_drivers = set(_TILE_SIGNAL_IDS) | set(FLOOR_TILING_IDS)
    for entry in entries or []:
        if entry and entry.get("detection") == DETECTION_INFERRED and entry.get("inferred_from") in tile_drivers:
            return True
    return False


def apply_wet_area_tiling_rule(unit: dict[str, dict[str, Any]]) -> bool:
    """Credit the waterproofing of ONE wet room as completed when tiles are laid there. In place.

    The room must already be known to be a wet area (the caller checks the activity applies to it). Evidence, any of:
      * toilet floor tiling or toilet wall tiling directly detected above 0% with reliable confidence;
      * a reading in this room whose indicators name laid tiles or a blue protective sheet (the only signal a balcony,
        utility or sit-out has, as they have no tiling activity of their own).
    Returns True when the waterproofing entry was raised.
    """
    existing = unit.get(WATERPROOFING_ID)
    if _already_complete(existing):
        # A waterproofing reading the second look verified as "tiles / blue sheet on this floor" is tiling-based, not a
        # coat seen directly: show it as inferred from tiling (with the photos of that floor).
        cover = _verified_floor_cover(existing)
        if cover in (IND_TILES, IND_SHEET) and existing.get("detection") != DETECTION_INFERRED:
            why = (
                "Inferred from the tiles laid on this wet-area floor: tiling means waterproofing was completed beneath it (project rule)."
                if cover == IND_TILES
                else "Inferred from the blue protective sheet over this wet-area floor: the floor is finished, so the waterproofing beneath is completed (project rule)."
            )
            _credit_full(unit, WATERPROOFING_ID, existing, why, driver_id=TOILET_FLOORING_ID)
            return True
        return False
    driver_id: str | None = next(
        (
            aid for aid in TOILET_TILING_IDS
            if unit.get(aid) is not None and _driver_ok(unit[aid], allow_inferred=False)
            # Tile adhesive alone (or tiles only stacked) is not tiling: when the reading names what it saw, it must be laid tiles.
            and (not unit[aid].get("indicators_found") or indicates_laid_tiles(unit[aid].get("indicators_found")))
        ),
        None,
    )
    driver = unit[driver_id] if driver_id else None
    if driver is None:
        found = _floor_tile_driver(unit)
        if found is None:
            return False
        driver_id, driver = found
    why = (
        f"Inferred from {_label(driver_id)}: tiling means waterproofing was completed beneath it (project rule)."
        if driver_id in TOILET_TILING_IDS
        else "Inferred from the tiles laid on this wet-area floor: tiling means waterproofing was completed beneath it (project rule)."
    )
    _credit_full(unit, WATERPROOFING_ID, driver, why, driver_id=driver_id)
    return True


def apply_tile_rules(unit: dict[str, dict[str, Any]], *, wet_area: bool) -> None:
    """All of the project's tile / blue-sheet rules for one room, in the order that lets each feed the next."""
    apply_blue_sheet_rule(unit)
    if not apply_screed_tiling_rule(unit):
        if not apply_screed_waterproofing_rule(unit):
            apply_screed_punning_rule(unit)
    if wet_area:
        apply_wet_area_tiling_rule(unit)
