"""Second look for Door Shutters, Toilet Dado, Toilet and Vitrified Flooring, Screed and Gypsum Punning.

Why this exists
---------------
The first pass reads a whole room at once and answers in the words of the checklist. That produced readings such as
"a fitted plywood shutter with visible hinges" for a doorway with no leaf, a wall called plastered because it was white
and smooth, and scores that came from one photo while the sentence and the pictures came from another.

So, like Windows and Internal Door Frames, every reading above 0 is re-checked here, one photo at a time, with a
forced-choice question. The PERCENTAGE then comes from what those checks found (counted doorways, walls or floor share),
the sentence is written from those same findings, and only photos where the work was actually seen are kept as evidence.

Rules shared by every check
---------------------------
* A photo the check cannot read ("unclear") is left out of the score. It is never counted as 0.
* Nothing clear at all means unknown (no score, no evidence), not progress.
* Something clearly NOT done and nothing done anywhere: 0% and no evidence photos.
* 100% needs every clear photo to show the work finished, and (walls) at least three clear wall photos.

Pure (no I/O). The provider calls the model and passes the answers in.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

# --- which check belongs to which activity -----------------------------------------------------------------
SHUTTERS = "shutters"
DADO = "dado"
FLOOR = "floor"
SCREED = "screed"
PUNNING_WALLS = "punning_walls"
PUNNING_CEILING = "punning_ceiling"
WATERPROOF = "waterproof"

KIND_BY_ACTIVITY: dict[str, str] = {
    "flat.main_door_shutter_fixing_temporary_21": SHUTTERS,
    "flat.internal_door_shutter_fixing_with_hardware_22": SHUTTERS,
    "flat.toilet_utility_dado_15": DADO,
    "flat.toilet_utility_balcony_flooring_14": FLOOR,
    "flat.vitrified_flooring_16": FLOOR,
    "flat.floor_screed_1": SCREED,
    "flat.wall_punning_4": PUNNING_WALLS,
    "flat.gypsum_41": PUNNING_WALLS,
    "common.wall_punning_works_1": PUNNING_WALLS,
    "flat.ceiling_punning_2": PUNNING_CEILING,
    "flat.waterproofing_8": WATERPROOF,
}

# Every view of the group is checked (not only the ones the first pass cited): a wall the first pass left out
# must still count against "all walls finished".
MAX_VIEWS = {SHUTTERS: 4, DADO: 4, FLOOR: 2, SCREED: 2, PUNNING_WALLS: 4, PUNNING_CEILING: 2, WATERPROOF: 2}
MIN_WALLS_FOR_FULL = 3          # 100% on a wall activity needs this many clear wall photos
FULL_CAP_WITHOUT_ENOUGH = 90.0  # ...otherwise it stays at most this

# Indicator phrases the checks write, so the sequence rules (tiling / sheet / coat => screed done) read what was SEEN.
IND_TILES = "tiles laid on the floor"
IND_SHEET = "blue protective sheet over the floor"
IND_COAT = "waterproofing coat over the floor"

# --- percent bands the model answers in; the server turns them into numbers ---------------------------------
BAND_PROMPT = "0|1-25|26-50|51-75|76-99|100"
_BAND_MID = {"0": 0.0, "1-25": 13.0, "26-50": 38.0, "51-75": 63.0, "76-99": 88.0, "100": 100.0}


def share_pct(value: Any) -> float | None:
    """A share answer ("51-75", "100", 40, "about half") as a percentage; None when it cannot be read."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return max(0.0, min(100.0, float(value)))
    text = str(value).strip().lower().replace("%", "").replace(" ", "")
    if text in _BAND_MID:
        return _BAND_MID[text]
    if text in ("full", "complete", "all", "whole"):
        return 100.0
    if text in ("none", "nil"):
        return 0.0
    m = re.fullmatch(r"(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)", text)
    if m:
        return max(0.0, min(100.0, (float(m.group(1)) + float(m.group(2))) / 2))
    try:
        return max(0.0, min(100.0, float(text)))
    except ValueError:
        return None


# --- prompts ------------------------------------------------------------------------------------------------
_HEAD = "You are checking ONE photo from a building under construction. "

SHUTTER_PROMPT = _HEAD + """Look only at DOORWAY openings (floor-to-lintel openings between rooms, to bathrooms, kitchen, utility, and the entrance door). Ignore windows, lift openings, shafts and balcony openings.

For EVERY doorway you can see, decide what is INSIDE the frame:
- "leaf_fitted": a flat door leaf (plywood, flush door, blockboard or laminated panel; raw brown or tan, painted, or wrapped in plastic) sits INSIDE the frame, in the same plane as the frame, with straight edges and a thin dark gap or hinges along its edge. It blocks the view through the doorway.
- "open_frame": there is no leaf. You see straight through the opening to another room, a wall, a floor, daylight or darkness. A pale wall, a floor or a window seen THROUGH the opening is not a leaf. If the floor, the skirting or another room's wall continues through the bottom of the opening, it is empty: a leaf reaches the floor and hides everything behind it. A dark area with a lit window in it is a dark room seen through an empty frame, not a glazed door.
- "leaning_or_stacked": a leaf or board leans against a wall, lies on the floor or is stacked near the doorway, but is not hung in it.
- "unclear": too small, too far, too dark or too blurry to tell.
A frame on its own never counts as a leaf. Answer "leaf_fitted" only if you can see the leaf sitting in the frame with hinges or a perimeter gap; otherwise answer "open_frame" or "unclear".

Return ONLY JSON: {"doorways":[{"where":"<position in the image>","what_is_inside_the_frame":"<what you see within the frame>","class":"leaf_fitted|open_frame|leaning_or_stacked|unclear","hinges_or_gap_visible":"yes|no|unsure","box":[<left>,<top>,<right>,<bottom>]}]} where box is the whole doorway, each number from 0 to 1000 across the image. If there is no doorway return {"doorways":[]}."""

# A claimed leaf is looked at again on a zoomed crop of just that doorway (small doorways fool the full view).
CONFIRM_LEAF_PROMPT = _HEAD + """A previous check claimed that a DOOR LEAF (shutter) is hung in the doorway shown. Be sceptical: that check is often wrong, especially when the doorway is small.
A door leaf is a flat door slab (plywood, wood, flush door, laminate or plastic-wrapped) attached to the frame by hinges. It may be CLOSED in the frame, or swung OPEN or ajar: in that case you see the slab itself standing at an angle with its hinge side on the frame.
It is NOT a leaf if all you see is: an empty opening with the floor, skirting, walls, ceiling, window or doorway of another room beyond it; daylight; a dark room with a lit window in it; a pale wall, a notice or a window seen through the opening; scaffolding.
Answer only from what you can see in THIS crop. Say "yes" only if you can see the slab itself and its hinges or a clear gap along its edge.
Return ONLY JSON: {"door_slab_present":"yes|no","hinges_or_edge_gap_visible":"yes|no","just_an_empty_opening":"yes|no","what_it_is":"<one short phrase>"}"""

DADO_PROMPT = _HEAD + """This is a TOILET (bathroom). Look only at the WALLS above floor level. Ignore floor tiles, the ceiling, and tiles that are stacked or leaning.
For EACH wall you can see, decide:
- "tiled_full": ceramic wall tiles are fixed in neat rows with joints from the floor up to a little below the door head (about 2 m) or higher, with no bare band of plaster above them that is lower than that.
- "tiled_partial": wall tiles are fixed but stop clearly lower (knee, waist, chest or shoulder height), or only part of the wall's width is tiled.
- "adhesive_only": tile adhesive or mortar is combed on the wall, or only the first row or two at the bottom is fixed.
- "bare": plaster, brick, concrete, paint or a waterproofing coat; no wall tiles.
- "unclear": too small, dark or blurry to tell.
Return ONLY JSON: {"walls":[{"where":"<position in the image>","class":"tiled_full|tiled_partial|adhesive_only|bare|unclear","tiles_reach":"none|floor|knee|waist|chest|shoulder|just below door head|ceiling"}]}. If no wall is visible return {"walls":[]}."""

FLOOR_PROMPT = _HEAD + """This photo looks DOWN at the floor. Judge only the floor surface. Tiles on a wall at the edge of the picture do not count.
For the floor you can see, decide:
- "tiles_laid": floor tiles are fixed in place with joints or grout lines between them.
- "being_laid": some tiles are fixed and part of the floor is still bare screed or bedding mortar.
- "blue_sheet": a smooth BLUE plastic protective sheet lies flat over a finished floor. A loose, torn, white, grey or unidentifiable sheet is NOT this: answer "unclear".
- "bare_screed": grey cement-sand screed or bare concrete with no tiles.
- "waterproof_coat": a dark, black, grey, blue or green brush- or roller-applied coating on the floor.
- "stored_material": tiles in boxes or stacks, bags, packing or debris with no fixed tiles.
- "covered": the floor is hidden under cardboard, boards, plywood, tarpaulin, a loose or torn sheet, or other cover, so the surface underneath cannot be seen. Do NOT guess what is under a cover.
- "unclear": too dark or blurry to tell.
"tiled_share" is the share of the visible floor covered by FIXED tiles: one of 0|1-25|26-50|51-75|76-99|100.
Return ONLY JSON: {"floors":[{"where":"<position in the image>","class":"tiles_laid|being_laid|blue_sheet|bare_screed|waterproof_coat|stored_material|covered|unclear","tiled_share":"%s"}]}. If the floor is not visible return {"floors":[]}.""" % BAND_PROMPT

SCREED_PROMPT = _HEAD + """This photo looks DOWN at the floor. Judge only the floor surface.
For the floor you can see, decide:
- "screed_layer": a continuous, flat, grey cement-sand levelling layer (fine sandy texture, trowel or float marks, rails, strips or level pegs).
- "bare_slab": rough bare concrete, rebar stubs, debris, honeycombing, ponding or low patches; no levelling layer.
- "tiles_laid": floor tiles are fixed in place.
- "being_laid": some tiles are fixed and part of the floor is still bare.
- "blue_sheet": a smooth BLUE plastic protective sheet lies flat over the floor (a loose, torn or unidentifiable sheet is NOT this: answer "unclear").
- "waterproof_coat": a dark, black, grey, blue or green brush- or roller-applied coating on the floor.
- "stored_material": bags, stacked material or debris cover the floor so the surface cannot be judged.
- "covered": the floor is hidden under cardboard, boards, plywood, tarpaulin, a loose or torn sheet, or other cover, so the surface underneath cannot be seen. Do NOT guess what is under a cover.
- "unclear": too dark, blurry or hidden to tell.
A wet or dirty floor without a levelled layer is "bare_slab". "screed_share" is the share of the visible floor covered by the screed layer: one of 0|1-25|26-50|51-75|76-99|100.
Return ONLY JSON: {"floors":[{"where":"<position in the image>","class":"screed_layer|bare_slab|tiles_laid|being_laid|blue_sheet|waterproof_coat|stored_material|covered|unclear","screed_share":"%s"}]}. If the floor is not visible return {"floors":[]}.""" % BAND_PROMPT

WATERPROOF_PROMPT = _HEAD + """This photo looks DOWN at the floor of a toilet, balcony, utility or sit-out. Judge only what is on the floor surface.
For the floor you can see, decide:
- "tiles_laid": floor tiles are fixed in place with joints or grout lines (waterproofing is always done before tiling, so tiles mean it is done).
- "being_laid": some tiles are fixed and part of the floor is still bare or has bedding mortar.
- "blue_sheet": a smooth BLUE plastic protective sheet lies flat over a finished floor (a loose, torn, white or unidentifiable sheet is NOT this: answer "covered").
- "coat_complete": a continuous brush- or roller-applied waterproofing coat (grey, black, blue, green or cementitious slurry) covers the whole floor including corners and around the drain and pipes.
- "coat_floor_only": the floor is coated but corners, the wall upturn or the drain surround are not coated.
- "ponding_test": water stands on a coated floor (a water-tightness test).
- "primer_or_slurry_only": only a primer or a patch of slurry is on part of the floor, for example around the drain or pipes.
- "bare_screed": plain grey cement-sand screed, bare concrete or bare mortar with no coating and no tiles.
- "stored_material": bags, boxes, tile stacks or debris cover the floor so it cannot be judged.
- "covered": the floor is hidden under cardboard, boards, tarpaulin, a loose or torn sheet or other cover. Do NOT guess what is under a cover.
- "unclear": too dark or blurry to tell.
A wet or dirty screed with no coat is "bare_screed". A dark stain, shadow or damp patch is not a coat.
"upturn_visible" says whether the coat is seen turned up the wall at the edge of the picture: yes|no|unsure.
Return ONLY JSON: {"floors":[{"where":"<position in the image>","class":"tiles_laid|being_laid|blue_sheet|coat_complete|coat_floor_only|ponding_test|primer_or_slurry_only|bare_screed|stored_material|covered|unclear","upturn_visible":"yes|no|unsure"}]}. If the floor is not visible return {"floors":[]}."""

PUNNING_WALLS_PROMPT = _HEAD + """Look only at the WALL surfaces. Ignore wires, pipes, openings, windows, doors, the ceiling and the floor.
For EACH wall surface you can see, decide:
- "plastered": a smooth plaster or gypsum/POP skim layer (grey or off-white) covers the wall with no bare brick, block or concrete patches, and straight corners.
- "partly_plastered": some of the wall is smooth plaster and some is still rough or bare ("plastered_share" says how much).
- "bare_masonry": brick, block or raw concrete is showing (formwork marks, honeycombing, rough or uneven patches), not yet plastered.
- "putty_or_paint": the wall has a putty skim or coloured paint (a later coat over plaster: counts as plastered).
- "cladding_or_boards": tiles, stone, wall panels or boards; not judged here.
- "unclear": too dark, blurry or hidden (scaffold, stored material) to tell.
A wall is not "plastered" just because it is white or grey: look for bare patches, brick joints and rough texture. "plastered_share" is the share of the wall's visible area that is plastered: one of 0|1-25|26-50|51-75|76-99|100.
Return ONLY JSON: {"surfaces":[{"where":"<position in the image>","class":"plastered|partly_plastered|bare_masonry|putty_or_paint|cladding_or_boards|unclear","plastered_share":"%s"}]}. If no wall is visible return {"surfaces":[]}.""" % BAND_PROMPT

PUNNING_CEILING_PROMPT = _HEAD + """Look only at the CEILING (the underside of the slab). Ignore wires, pipes and service openings.
Decide for the ceiling:
- "plastered": a smooth plaster or POP layer covers the ceiling with no shuttering marks, honeycombing or rough patches.
- "partly_plastered": some of the ceiling is smooth and some is still rough or shuttering-marked ("plastered_share" says how much).
- "bare_masonry": bare concrete with shuttering marks, honeycombing or rough patches; not yet plastered.
- "putty_or_paint": putty skim or paint over plaster (counts as plastered).
- "cladding_or_boards": false-ceiling boards, panels or grid; not judged here.
- "unclear": not visible, too dark or blurry.
"plastered_share" is one of 0|1-25|26-50|51-75|76-99|100.
Return ONLY JSON: {"surfaces":[{"where":"ceiling","class":"plastered|partly_plastered|bare_masonry|putty_or_paint|cladding_or_boards|unclear","plastered_share":"%s"}]}. If the ceiling is not visible return {"surfaces":[]}.""" % BAND_PROMPT

PROMPTS = {
    SHUTTERS: SHUTTER_PROMPT, DADO: DADO_PROMPT, FLOOR: FLOOR_PROMPT, SCREED: SCREED_PROMPT,
    PUNNING_WALLS: PUNNING_WALLS_PROMPT, PUNNING_CEILING: PUNNING_CEILING_PROMPT, WATERPROOF: WATERPROOF_PROMPT,
}

NOT_CONFIRMED_TEXT = {
    SHUTTERS: "No door shutter is fitted in the doorways seen: they are open frames (you can see through them) or the leaf is only leaning nearby.",
    DADO: "No wall tiling was seen on the toilet walls in the photos.",
    FLOOR: "No fixed floor tiles or protective sheet were seen on the floor in the photos.",
    SCREED: "No levelled screed layer was seen: the floor is bare slab in the photos.",
    PUNNING_WALLS: "The walls in the photos are bare brick, block or concrete: no plaster layer was seen.",
    PUNNING_CEILING: "The ceiling in the photo is bare concrete: no plaster layer was seen.",
    WATERPROOF: "No waterproofing coat and no floor tiles were seen on the wet-area floor in the photos: it is still bare screed.",
}

_ITEM_KEY = {
    SHUTTERS: "doorways", DADO: "walls", FLOOR: "floors", SCREED: "floors",
    PUNNING_WALLS: "surfaces", PUNNING_CEILING: "surfaces", WATERPROOF: "floors",
}
_CLASSES = {
    SHUTTERS: {"leaf_fitted", "open_frame", "leaning_or_stacked", "unclear"},
    DADO: {"tiled_full", "tiled_partial", "adhesive_only", "bare", "unclear"},
    FLOOR: {"tiles_laid", "being_laid", "blue_sheet", "bare_screed", "waterproof_coat", "stored_material", "covered", "unclear"},
    SCREED: {"screed_layer", "bare_slab", "tiles_laid", "being_laid", "blue_sheet", "waterproof_coat", "stored_material", "covered", "unclear"},
    PUNNING_WALLS: {"plastered", "partly_plastered", "bare_masonry", "putty_or_paint", "cladding_or_boards", "unclear"},
    PUNNING_CEILING: {"plastered", "partly_plastered", "bare_masonry", "putty_or_paint", "cladding_or_boards", "unclear"},
    WATERPROOF: {"tiles_laid", "being_laid", "blue_sheet", "coat_complete", "coat_floor_only", "ponding_test",
                 "primer_or_slurry_only", "bare_screed", "stored_material", "covered", "unclear"},
}
_SHARE_KEY = {FLOOR: "tiled_share", SCREED: "screed_share", PUNNING_WALLS: "plastered_share", PUNNING_CEILING: "plastered_share"}
_LOW_TILE_REACH = {"none", "floor", "knee", "waist", "chest", "shoulder"}


@dataclass
class Verdict:
    """What the second look established for one activity in one capture."""

    pct: float | None                       # None = could not be established
    confirmed_views: list[str] = field(default_factory=list)
    verified: bool = True                   # False = the check itself failed (treated as unknown)
    absent_seen: bool = False               # something clearly not done was seen, and nothing done
    indicators: list[str] = field(default_factory=list)
    summary: str = ""
    floor_state: str = ""                   # "tiles" | "blue_sheet" | "coat" | "" (used by the screed / tiling rules)


@dataclass(frozen=True)
class Item:
    cls: str
    share: float | None
    raw: dict[str, Any]


def items_of(raw: Any, kind: str) -> list[Item]:
    """The recognised items one view's answer lists ([] when unparseable). Unknown classes are dropped."""
    if not isinstance(raw, dict):
        return []
    out: list[Item] = []
    share_key = _SHARE_KEY.get(kind)
    for it in raw.get(_ITEM_KEY[kind]) or []:
        if not isinstance(it, dict):
            continue
        cls = str(it.get("class") or "").strip().lower().replace(" ", "_")
        if cls not in _CLASSES[kind]:
            continue
        out.append(Item(cls, share_pct(it.get(share_key)) if share_key else None, it))
    return out


def leaf_claims(raw: Any) -> list[tuple[int, list[float]]]:
    """(index, [left, top, right, bottom] as 0-1 fractions) of each doorway the first check called a fitted leaf.

    A claimed leaf with no usable box cannot be looked at again, so it is returned with box [] and is not believed.
    """
    out: list[tuple[int, list[float]]] = []
    if not isinstance(raw, dict):
        return out
    for i, it in enumerate(raw.get("doorways") or []):
        if not isinstance(it, dict) or str(it.get("class") or "").strip().lower() != "leaf_fitted":
            continue
        box = it.get("box")
        nums: list[float] = []
        if isinstance(box, (list, tuple)) and len(box) == 4:
            try:
                nums = [float(v) for v in box]
            except (TypeError, ValueError):
                nums = []
        if nums:
            scale = 1000.0 if max(nums) > 1.5 else 1.0
            l, t, r, b = (max(0.0, min(1.0, v / scale)) for v in nums)
            nums = [min(l, r), min(t, b), max(l, r), max(t, b)] if (r - l) > 0.005 and (b - t) > 0.005 else []
        out.append((i, nums))
    return out


def leaf_confirmed(raw: Any) -> bool:
    """True only when the zoomed look sees the door slab itself (closed or swung open) with hinges or an edge gap."""
    if not isinstance(raw, dict):
        return False
    said = lambda k: str(raw.get(k) or "").strip().lower()  # noqa: E731
    return said("door_slab_present") == "yes" and said("hinges_or_edge_gap_visible") == "yes" and said("just_an_empty_opening") != "yes"


def downgrade_leaves(raw: Any, new_class: dict[int, str]) -> Any:
    """The first check's answer with the listed 'leaf_fitted' doorways changed to the given class.

    'open_frame' when the zoomed look saw no slab; 'unclear' when it could not be run (nothing is then claimed either way).
    """
    if not isinstance(raw, dict):
        return raw
    out = dict(raw)
    items = []
    for i, it in enumerate(raw.get("doorways") or []):
        if isinstance(it, dict) and i in new_class:
            it = {**it, "class": new_class[i], "hinges_or_gap_visible": "no"}
        items.append(it)
    out["doorways"] = items
    return out


def crop_for_confirm(jpeg: bytes, box: list[float], out_w: int = 900) -> bytes | None:
    """JPEG of just the claimed doorway (plus margin), enlarged, ready for the zoomed look. None if it cannot be made."""
    import cv2
    import numpy as np

    img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    if img is None or not box:
        return None
    left, top, right, bottom = crop_window(box)
    h, w = img.shape[:2]
    crop = img[int(top * h):int(bottom * h), int(left * w):int(right * w)]
    if crop.size == 0:
        return None
    crop = cv2.resize(crop, (out_w, max(1, int(out_w * crop.shape[0] / crop.shape[1]))), interpolation=cv2.INTER_CUBIC)
    ok, buf = cv2.imencode(".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    return buf.tobytes() if ok else None


def crop_window(box: list[float], margin: float = 0.5, min_size: float = 0.3) -> tuple[float, float, float, float]:
    """The part of the view to zoom on: the claimed doorway plus a margin, never smaller than min_size of the view."""
    l, t, r, b = box
    w, h = r - l, b - t
    cx, cy = (l + r) / 2, (t + b) / 2
    w2, h2 = max(w * (1 + margin), min_size), max(h * (1 + margin), min_size)
    left, top = max(0.0, cx - w2 / 2), max(0.0, cy - h2 / 2)
    return left, top, min(1.0, left + w2), min(1.0, top + h2)


def _state(pct: float) -> str:
    if pct <= 0:
        return "not_started"
    return "completed" if pct >= 100 else "in_progress"


def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


def _all_failed(results: list[tuple[str, Any]]) -> bool:
    return not results or all(raw is None for _, raw in results)


WALL_HFOV = 90.0          # the wall views are rendered 90 degrees wide, a quarter turn apart
SAME_DOORWAY_DEG = 20.0   # two readings this close in compass direction are the same doorway
CUT_DOORWAY_DEG = 35.0    # ...a little more when one of them is cut off by the edge of its view
MIN_DOORWAY_HEIGHT = 150  # boxes shorter than this (of 1000) are too small to be a floor-to-lintel doorway


@dataclass
class _Doorway:
    view: str
    cls: str
    hinges: str
    yaw: float | None
    cut: bool
    area: float

    @property
    def fitted(self) -> bool:
        # A leaf is only believed when its hinges or perimeter gap were seen.
        return self.cls == "leaf_fitted" and self.hinges != "no"


def _view_yaw(view: str) -> float | None:
    try:
        return float(view.rsplit("_", 1)[1])
    except (IndexError, ValueError):
        return None


def _doorway_from(view: str, it: "Item") -> "_Doorway | None":
    """One reading as a doorway with its compass direction; None when it is too small to be a doorway."""
    box = it.raw.get("box")
    yaw = None
    cut = False
    area = 0.0
    nums: list[float] = []
    if isinstance(box, (list, tuple)) and len(box) == 4:
        try:
            nums = [float(v) for v in box]
        except (TypeError, ValueError):
            nums = []
    if nums:
        left, top, right, bottom = nums
        if bottom - top < MIN_DOORWAY_HEIGHT:
            return None
        base = _view_yaw(view)
        if base is not None:
            yaw = (base + ((left + right) / 2000.0 - 0.5) * WALL_HFOV) % 360.0
        cut = left <= 15 or right >= 985
        area = max(0.0, right - left) * max(0.0, bottom - top)
    return _Doorway(view, it.cls, str(it.raw.get("hinges_or_gap_visible") or "").strip().lower(), yaw, cut, area)


def _gap(a: float, b: float) -> float:
    d = abs(a - b) % 360.0
    return min(d, 360.0 - d)


def _one_per_doorway(found: list[_Doorway]) -> list[_Doorway]:
    """Merge readings of the same physical doorway seen in two neighbouring views.

    Readings without a direction cannot be matched and stay as they are. In a merged pair the whole, un-cut and
    fitted reading is kept, because a doorway cut by the edge of a view is often misread.
    """
    ranked = sorted(found, key=lambda d: (not (d.fitted and not d.cut), d.cut, -d.area))
    kept: list[_Doorway] = []
    for d in ranked:
        if d.yaw is not None and any(
            k.yaw is not None and _gap(k.yaw, d.yaw) <= (CUT_DOORWAY_DEG if (k.cut or d.cut) else SAME_DOORWAY_DEG)
            for k in kept
        ):
            continue
        kept.append(d)
    return kept


def evaluate_shutters(results: list[tuple[str, Any]]) -> Verdict:
    if _all_failed(results):
        return Verdict(None, verified=False)
    found: list[_Doorway] = []
    for name, raw in results:
        for it in items_of(raw, SHUTTERS):
            if it.cls in ("leaf_fitted", "open_frame", "leaning_or_stacked"):
                d = _doorway_from(name, it)
                if d is not None:
                    found.append(d)
    doorways = _one_per_doorway(found)
    fitted = [d for d in doorways if d.fitted]
    blocked = [d for d in doorways if not d.fitted and d.cls in ("open_frame", "leaning_or_stacked")]
    total = len(fitted) + len(blocked)
    if total == 0:
        return Verdict(None, summary="No doorway could be read clearly.")
    if not fitted:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[SHUTTERS])
    pct = 100.0 if not blocked else min(round(100.0 * len(fitted) / total, 1), 95.0)
    confirmed = list(dict.fromkeys(d.view for d in fitted))
    return Verdict(
        pct, confirmed,
        indicators=["door shutter leaf fitted inside the frame with hinges or an edge gap"],
        summary=f"Checked doorway by doorway: {len(fitted)} of {total} doorways seen have a shutter leaf fitted in the frame; "
                f"{len(blocked)} are still open frames or have the leaf only leaning nearby.",
    )


def evaluate_dado(results: list[tuple[str, Any]]) -> Verdict:
    """Toilet / utility wall tiling (dado). Judged wall by wall; 100 needs enough clear walls."""
    if _all_failed(results):
        return Verdict(None, verified=False)
    scores: list[float] = []
    confirmed: list[str] = []
    tiled = adhesive = 0
    for name, raw in results:
        for it in items_of(raw, DADO):
            if it.cls == "unclear":
                continue
            reach = str(it.raw.get("tiles_reach") or "").strip().lower()
            if it.cls == "tiled_full":
                # Tiles that stop at the knee, waist, chest or shoulder are only partly done, whatever the label says.
                score = 55.0 if reach in _LOW_TILE_REACH else 100.0
                tiled += 1
            elif it.cls == "tiled_partial":
                score = 55.0; tiled += 1
            elif it.cls == "adhesive_only":
                score = 13.0; adhesive += 1
            else:  # bare
                score = 0.0
            scores.append(score)
            if score > 0 and name not in confirmed:
                confirmed.append(name)
    if not scores:
        return Verdict(None, summary="The toilet walls could not be read clearly.")
    if not confirmed:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[DADO])
    pct = _mean(scores)
    if pct >= 100.0 and len(scores) < MIN_WALLS_FOR_FULL:
        pct = FULL_CAP_WITHOUT_ENOUGH
    if tiled:
        indicators = ["wall tiles fixed in rows with joints on the toilet walls"]
        what = f"wall tiles are fixed on {tiled} of {len(scores)} walls seen"
    else:
        indicators = ["adhesive or mortar combed on the wall, no wall tiles fixed yet"]
        what = f"only tile adhesive or the first row is on the walls ({adhesive} of {len(scores)} walls seen)"
    return Verdict(
        round(pct, 1), confirmed, indicators=indicators,
        summary=f"Checked the toilet walls: {what}; about {round(pct)}% of the dado is done.",
    )


def evaluate_waterproof(results: list[tuple[str, Any]]) -> Verdict:
    """Waterproofing of a toilet, balcony, utility or sit-out, judged on the floor.

    Project rule: tiles laid or being laid, or a blue protective sheet, mean the waterproofing beneath is done
    (it is always applied before tiling). Otherwise the coat itself is judged.
    """
    if _all_failed(results):
        return Verdict(None, verified=False)
    scores: list[float] = []
    confirmed: list[str] = []
    state = ""
    for name, raw in results:
        for it in items_of(raw, WATERPROOF):
            if it.cls in ("unclear", "covered", "stored_material"):
                continue  # the floor cannot be judged here: neither done nor not done
            if it.cls in ("tiles_laid", "being_laid"):
                score = 100.0; state = state or "tiles"
            elif it.cls == "blue_sheet":
                score = 100.0; state = state or "blue_sheet"
            elif it.cls == "ponding_test":
                score = 100.0; state = state or "coat"
            elif it.cls == "coat_complete":
                upturn = str(it.raw.get("upturn_visible") or "").strip().lower()
                score = 88.0 if upturn == "no" else 100.0   # a coat that stops at the floor edge is not finished
                state = state or "coat"
            elif it.cls == "coat_floor_only":
                score = 63.0; state = state or "coat"
            elif it.cls == "primer_or_slurry_only":
                score = 13.0; state = state or "coat"
            else:  # bare_screed
                scores.append(0.0)
                continue
            scores.append(score)
            if name not in confirmed:
                confirmed.append(name)
    if not scores:
        return Verdict(None, summary="The wet-area floor could not be read clearly (it is covered or hidden in the photos).")
    if not confirmed:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[WATERPROOF])
    pct = _mean(scores)
    if state == "tiles":
        text, ind = "tiles are laid or being laid on this floor, so the waterproofing beneath is done", [IND_TILES]
    elif state == "blue_sheet":
        text, ind = "a blue protective sheet covers the finished floor, so the waterproofing beneath is done", [IND_SHEET]
    else:
        text, ind = "a waterproofing coat is seen on the floor", [IND_COAT]
    return Verdict(
        round(pct, 1), confirmed, indicators=ind, floor_state=state,
        summary=f"Checked the wet-area floor: {text}; about {round(pct)}% of the waterproofing is done.",
    )


def _floor_scores(results: list[tuple[str, Any]], kind: str):
    """Shared walk over floor photos. Yields (view, item) for readable items."""
    for name, raw in results:
        for it in items_of(raw, kind):
            if it.cls != "unclear":
                yield name, it


def evaluate_floor(results: list[tuple[str, Any]]) -> Verdict:
    """Toilet Flooring and Vitrified Flooring."""
    if _all_failed(results):
        return Verdict(None, verified=False)
    scores: list[float] = []
    confirmed: list[str] = []
    state = ""
    for name, it in _floor_scores(results, FLOOR):
        if it.cls == "covered":
            continue  # a cover hides the floor: neither done nor not done, so it adds no reading
        if it.cls == "blue_sheet":
            scores.append(100.0); state = state or "blue_sheet"
        elif it.cls == "tiles_laid":
            scores.append(it.share if it.share is not None else 63.0); state = state or "tiles"
        elif it.cls == "being_laid":
            scores.append(min(it.share if it.share is not None else 38.0, 88.0)); state = state or "tiles"
        else:  # bare_screed, waterproof_coat, stored_material
            scores.append(0.0)
            continue
        if name not in confirmed:
            confirmed.append(name)
    if not scores:
        return Verdict(None, summary="The floor could not be read clearly (it is covered or hidden in the photos).")
    if not confirmed:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[FLOOR])
    pct = _mean(scores)
    word = "blue protective sheet over the finished floor" if state == "blue_sheet" else "fixed floor tiles"
    return Verdict(
        round(pct, 1), confirmed,
        indicators=[IND_SHEET if state == "blue_sheet" else IND_TILES],
        summary=f"Checked the floor photo: {word} seen, about {round(pct)}% of the visible floor is done.",
        floor_state=state,
    )


def evaluate_screed(results: list[tuple[str, Any]]) -> Verdict:
    if _all_failed(results):
        return Verdict(None, verified=False)
    scores: list[float] = []
    confirmed: list[str] = []
    state = ""
    for name, it in _floor_scores(results, SCREED):
        if it.cls == "screed_layer":
            scores.append(it.share if it.share is not None else 63.0)
        elif it.cls in ("tiles_laid", "being_laid", "blue_sheet"):
            # Project rule: tiles laid or being laid, or a blue protective sheet, mean the screed beneath is done.
            scores.append(100.0); state = "blue_sheet" if it.cls == "blue_sheet" else (state or "tiles")
        elif it.cls == "waterproof_coat":
            scores.append(100.0); state = state or "coat"   # project rule: a waterproofing coat means the screed is done
        elif it.cls == "bare_slab":
            scores.append(0.0)
            continue
        else:  # stored_material, covered: the surface cannot be judged
            continue
        if name not in confirmed:
            confirmed.append(name)
    if not scores:
        return Verdict(None, summary="The floor could not be read clearly (it is covered or hidden in the photos).")
    if not confirmed:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[SCREED])
    pct = _mean(scores)
    indicators = {
        "blue_sheet": [IND_SHEET],
        "tiles": [IND_TILES],
        "coat": [IND_COAT],
    }.get(state, ["levelled cement-sand screed layer"])
    why = {
        "blue_sheet": "a blue protective sheet covers the floor, so the screed beneath is done",
        "tiles": "tiles are laid or being laid, so the screed beneath is done",
        "coat": "a waterproofing coat covers the floor, so the screed beneath is done",
    }.get(state, "a levelled grey cement-sand layer is seen")
    return Verdict(
        round(pct, 1), confirmed, indicators=indicators, floor_state=state,
        summary=f"Checked the floor photo: {why}; about {round(pct)}% of the visible floor is done.",
    )


def evaluate_punning(results: list[tuple[str, Any]], *, walls: bool) -> Verdict:
    kind = PUNNING_WALLS if walls else PUNNING_CEILING
    if _all_failed(results):
        return Verdict(None, verified=False)
    scores: list[float] = []
    confirmed: list[str] = []
    done = partly = bare = 0
    for name, raw in results:
        seen = False
        for it in items_of(raw, kind):
            if it.cls in ("unclear", "cladding_or_boards"):
                continue
            if it.cls in ("plastered", "putty_or_paint"):
                scores.append(100.0); done += 1; seen = True
            elif it.cls == "partly_plastered":
                scores.append(min(it.share if it.share is not None else 50.0, 88.0)); partly += 1; seen = True
            else:
                scores.append(0.0); bare += 1
        if seen:
            confirmed.append(name)
    if not scores:
        return Verdict(None, summary="The surface could not be read clearly.")
    if not confirmed:
        return Verdict(0.0, absent_seen=True, summary=NOT_CONFIRMED_TEXT[kind])
    pct = _mean(scores)
    if walls and pct >= 99.5 and len(scores) < MIN_WALLS_FOR_FULL:
        pct = FULL_CAP_WITHOUT_ENOUGH
    thing = "wall surfaces" if walls else "ceiling"
    return Verdict(
        round(pct, 1), confirmed,
        indicators=["plaster layer on walls" if walls else "plaster layer on the ceiling"],
        summary=f"Checked photo by photo: {done} of {len(scores)} {thing} are plastered or finished, {partly} partly, {bare} still bare.",
    )


def evaluate(kind: str, results: list[tuple[str, Any]]) -> Verdict:
    if kind == SHUTTERS:
        return evaluate_shutters(results)
    if kind == DADO:
        return evaluate_dado(results)
    if kind == FLOOR:
        return evaluate_floor(results)
    if kind == SCREED:
        return evaluate_screed(results)
    if kind == WATERPROOF:
        return evaluate_waterproof(results)
    if kind == PUNNING_WALLS:
        return evaluate_punning(results, walls=True)
    if kind == PUNNING_CEILING:
        return evaluate_punning(results, walls=False)
    raise ValueError(f"unknown check: {kind}")


def apply_verdict(entry: dict[str, Any], verdict: Verdict, kind: str) -> dict[str, Any]:
    """The activity's result after the second look.

    Only readings above 0 are re-checked (a 0 stays 0: nothing is being claimed). The percentage, the sentence, the
    indicators and the evidence views all come from the checks, so score, words and pictures always agree.
    """
    if (entry.get("completion_pct") or 0) <= 0:
        return entry
    out = dict(entry)
    if not verdict.verified or verdict.pct is None:
        out.update(completion_pct=None, state="unable_to_determine", views=[], gate="verify")
        return out
    if verdict.pct <= 0:
        text = verdict.summary or NOT_CONFIRMED_TEXT[kind]
        out.update(
            completion_pct=0.0, state="not_started", evidence=text, explanation=text,
            views=[], indicators_found=[], gate=f"{kind}_unconfirmed",
        )
        return out
    out.update(
        completion_pct=round(verdict.pct, 1), state=_state(verdict.pct), evidence=verdict.summary,
        explanation=verdict.summary, views=list(verdict.confirmed_views),
        indicators_found=list(verdict.indicators), gate="", present="yes",
    )
    if verdict.floor_state:
        out["floor_state"] = verdict.floor_state
    return out
