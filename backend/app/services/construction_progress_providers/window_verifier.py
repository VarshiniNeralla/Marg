"""Second look at the Windows activity before it can count as progress or as evidence.

The main assessment reads a whole room at once and tends to call a bare window
cutout (rough concrete or plaster reveal, scaffold poles behind it) an installed
"frame". So when the first pass gives Windows a reading above 0, each cited view is
re-checked on its own with a forced-choice question, and only a view where a frame
AND glazing are both seen is kept.

Checked against real captures: every "frame and glass" answer was a real fitted
window, while "frame only" answers were bare cutouts, railings and reveals, so
"frame only" is treated as NOT confirmed. Pure (no I/O) except where noted.
"""

from __future__ import annotations

import json
import re
from typing import Any

WINDOWS_ID = "flat.windows_43"
MAX_VIEWS_VERIFIED = 4

CONFIRMED_CLASS = "frame_and_glass"
KNOWN_CLASSES = frozenset({"bare_opening", "frame_only", "frame_and_glass", "unclear"})

NOT_CONFIRMED_TEXT = (
    "No window with a fitted frame and glazing could be confirmed in the photos "
    "(an opening, reveal or loose frame is not an installed window)."
)

VERIFIER_PROMPT = """You are checking ONE photo from a building under construction. Ignore doors, doorways, lift openings, railings and large floor-to-ceiling balcony openings. Look only at WINDOW openings (an opening in an outer wall that lets in light).

For EVERY window opening you can see, say what is at the EDGE of the opening and classify it:
- "bare_opening": a rough cut in concrete, blockwork or plaster, with or without a plaster return. The wall material (grey concrete, white plaster, tile) runs right up to the edge. You see sky, outside, scaffold or darkness through it with NO separate frame band and NO glass.
- "frame_only": a separate window frame (aluminium, UPVC or steel; a distinct band of different material, often with mullions or crossbars) is fitted in the opening, but you see NO glass: open air or scaffold is visible straight through.
- "frame_and_glass": a frame is fitted AND glass or glazed panels fill the opening (reflections, tint, glazing beads, sliding sash, protective film).
- "unclear": too small, too dark, or too blurry to tell.
Default to "bare_opening" or "unclear" unless you can name the frame's colour and where you see it. A white or plastered border around an opening is a reveal, not a frame. Iron bars, grilles, scaffold poles and railings are not frames.

Return ONLY JSON: {"openings":[{"where":"<position in the image>","edge":"<what material is at the edge of the opening>","class":"bare_opening|frame_only|frame_and_glass|unclear","frame_colour":"<colour or none>"}]}. If there is no window opening in the photo return {"openings":[]}."""


def opening_classes(raw: Any) -> list[str]:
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


def view_confirms_window(raw: Any) -> bool:
    """True only when at least one opening in the view has a frame AND glazing."""
    return CONFIRMED_CLASS in opening_classes(raw)


def parse_verifier_json(text: str) -> dict[str, Any]:
    """Pull the JSON object out of a model reply; {} when it can't be parsed."""
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return {}
    try:
        data = json.loads(m.group(0))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def apply_window_verdict(
    entry: dict[str, Any],
    confirmed_views: list[str],
    *,
    verified: bool,
) -> dict[str, Any]:
    """Return the windows result after verification.

    verified=False means the check could not run (error): the reading becomes
    unknown so it is neither scored nor shown as evidence.
    """
    if (entry.get("completion_pct") or 0) <= 0:
        return entry
    out = dict(entry)
    if not verified:
        out.update(completion_pct=None, state="unable_to_determine", views=[], gate="verify")
        return out
    if confirmed_views:
        out["views"] = confirmed_views
        return out
    out.update(
        completion_pct=0.0,
        state="not_started",
        evidence=NOT_CONFIRMED_TEXT,
        explanation=NOT_CONFIRMED_TEXT,
        views=[],
        indicators_found=[],
        gate="window_unconfirmed",
    )
    return out
