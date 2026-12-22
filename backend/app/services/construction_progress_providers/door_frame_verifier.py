"""Second look at the Internal Door Frames activity before it can count as progress or as evidence.

The main assessment reads a whole room at once and tends to call a bare doorway (plastered
reveal, no separate frame) an "installed frame", then attaches that photo as evidence. So when
Internal Door Frames scores above 0, each cited view is re-checked on its own with a
forced-choice question, and only a view where a separate frame is seen lining the doorway is kept.

Checked against real captures: every "frame fixed" answer was a real dark-steel or timber frame
and every clearly bare doorway was called bare. Pure (no I/O).
"""

from __future__ import annotations

from typing import Any

DOOR_FRAMES_ID = "flat.internal_door_frames_18"
MAX_VIEWS_VERIFIED = 4

CONFIRMED_CLASS = "frame_fixed"
BARE_CLASS = "bare_opening"
KNOWN_CLASSES = frozenset({BARE_CLASS, CONFIRMED_CLASS, "unclear"})

NOT_CONFIRMED_TEXT = (
    "No fitted internal door frame could be confirmed: the doorways in the photos are bare plastered "
    "or concrete openings (a plaster reveal is not a frame)."
)

VERIFIER_PROMPT = """You are checking ONE photo from a building under construction. Look only at INTERNAL DOORWAY openings (floor-to-lintel openings between rooms, to bathrooms, kitchen, utility, dress areas). Ignore windows, lift doors, shafts, balcony openings and the main entrance.

For EVERY internal doorway you can see, decide whether a separate DOOR FRAME is fitted in it:
- "frame_fixed": a separate frame lines the opening along BOTH side jambs and the head. On this site frames look like one of these:
   (a) a DARK GREY or BLACK steel frame: a dark band, a few centimetres wide, hugging the inside edge of the opening, clearly darker than the white wall, usually with rough grey mortar or sealant where it meets the wall;
   (b) a BROWN timber or WPC frame, often with yellow or white PU foam or packed mortar along the gap between frame and wall;
   (c) a grey painted frame band with a crisp straight inner edge, clearly different in colour from the white plaster around it.
- "bare_opening": the plaster, concrete, brick or blockwork of the wall itself forms the edge of the opening. The edge is plaster-white or raw concrete-grey with rounded or ragged corners and NO distinct band of different material along the jambs and head. A shadow, dirt or a patch of rough cement on the reveal is NOT a frame.
- "unclear": too small, too far, too dark or hidden to tell.
Decide per doorway from the edge itself. If you can see a distinct dark, brown or grey band along both jambs and the head, answer "frame_fixed". If the wall material runs straight to the edge, answer "bare_opening". A door leaf hung in the opening is not required.

Return ONLY JSON: {"openings":[{"where":"<position in the image>","edge":"<what is at the edge: e.g. dark steel band, brown timber, white plaster>","class":"bare_opening|frame_fixed|unclear","frame_colour":"<colour or none>","jambs_and_head":"<yes|no|unsure>"}]}. If there is no internal doorway in the photo return {"openings":[]}."""


def door_classes(raw: Any) -> list[str]:
    """Classes the verifier reported for one view ([] if none or unparseable)."""
    if not isinstance(raw, dict):
        return []
    out: list[str] = []
    for op in raw.get("openings") or []:
        if not isinstance(op, dict):
            continue
        cls = str(op.get("class") or "").strip().lower().replace(" ", "_")
        if cls in KNOWN_CLASSES:
            out.append(cls)
    return out


def view_confirms_door_frame(raw: Any) -> bool:
    """True only when at least one doorway in the view has a separate frame lining it."""
    return CONFIRMED_CLASS in door_classes(raw)


def view_shows_bare_door(raw: Any) -> bool:
    return BARE_CLASS in door_classes(raw)


def apply_door_frame_verdict(
    entry: dict[str, Any],
    confirmed_views: list[str],
    *,
    bare_seen: bool,
    verified: bool,
) -> dict[str, Any]:
    """Return the Internal Door Frames result after verification.

    - confirmed view(s): keep the reading, evidence limited to those views.
    - none confirmed but bare doorways seen: 0% and no evidence photos.
    - none confirmed and nothing clearly bare (unclear / no doorway) or the check failed: unknown,
      so it is neither scored nor shown as evidence.
    """
    if (entry.get("completion_pct") or 0) <= 0:
        return entry
    out = dict(entry)
    if verified and confirmed_views:
        out["views"] = confirmed_views
        return out
    if verified and bare_seen:
        out.update(
            completion_pct=0.0,
            state="not_started",
            evidence=NOT_CONFIRMED_TEXT,
            explanation=NOT_CONFIRMED_TEXT,
            views=[],
            indicators_found=[],
            gate="door_frame_unconfirmed",
        )
        return out
    out.update(completion_pct=None, state="unable_to_determine", views=[], gate="verify")
    return out
