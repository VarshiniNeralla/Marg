"""The project's visual cue guide, word for word, for the activities that are recorded.

This text is what the model reads for each activity. It is sent whole (never trimmed to a few bullets), because every
line of it is an instruction: what to look for, how to tell started / partial / completed apart, what must NOT be
mistaken for the work, and the project-specific rules. Edit the wording here, not in the structured rule fields.

``GUIDE_BY_ID`` maps each assessed activity id to its guide. Merged activities are assessed through their component
ids, so a component gets the whole guide plus one line saying which part of it that item scores.
"""
from __future__ import annotations

SCREED = """\
SCREED
What we are looking for: A grey cement-sand levelling layer applied over the structural floor slab.
Identify: Grey cement-sand surface, screed rails or strips, level pegs and a relatively even floor surface.
Just started: Screed rails are placed, or fresh grey screed patches are visible.
Partially completed: Some portions of the floor have been levelled, while other portions still show bare concrete.
Completed: The entire visible floor has a continuous, flat grey screed layer. Rails have been removed and joints filled.
Do not mistake these for screed:
- Cement or sand bags stored on the floor.
- Rough concrete slabs with debris or water accumulation.
- Dark waterproofing coating.
- A wet or dirty floor without an actual levelling layer.
Important: Measure the screeded floor area against the total visible room floor area.
Project-specific rules: Floor tiling already completed or in progress, tiles being laid on the floor, or a blue protective sheet covering the floor are visual indicators that screed work has been completed. If tiling is done in the whole floor then screed is 100% done."""

GYPSUM_PUNNING = """\
GYPSUM PUNNING WORKS (gypsum and punning are ONE activity; wall and ceiling are both part of it)
What we are looking for: A gypsum/cement/POP plaster layer covering rough concrete, brick or block surfaces to create a smooth surface, white, smooth, uniformly finished walls, even wall surfaces without rough patches, workers applying gypsum or wall punning, and extent of wall coverage across the room.
Wall punning:
- Smooth grey or off-white plaster on wall surfaces.
- Corners, reveals, columns and beam faces covered.
- No visible bare brick, block or rough concrete patches.
Ceiling punning:
- Smooth plaster layer on the underside of the slab.
- Shuttering marks, honeycombing and rough concrete patches covered.
- Smooth corners and beam edges.
Just started: First plaster patches, mortar bands or gauge strips are visible.
Partially completed: Some portions are smooth, while other portions remain rough or uncovered.
Completed: All visible wall or ceiling surfaces are uniformly smooth, with no major rough or bare patches.
Do not mistake these for punning:
- Putty or paint on walls.
- Tiles or wall cladding.
- Gypsum or false-ceiling boards.
- A bare concrete slab.
Important: Judge the actual plastered surface area. Do not reduce punning progress just because electrical wires, pipes or service openings are visible."""

WATERPROOFING = """\
WATERPROOFING WORKS
What we are looking for: A waterproof protective coating applied to wet-area floors (primarily applicable to toilets, balconies, utility, and sit-out areas) and turned up along the walls.
Identify: Grey, black, blue, green or cementitious dark/coloured waterproofing membranes applied using a brush or roller, with treatment around floor drains.
Look for: Coating on toilet, balcony, utility or sit-out floors.
Wall upturn: Coating extending approximately 150 mm or more up the walls.
Critical details: Sealed corners, pipe penetrations and floor-trap areas.
Additional evidence: Ponding-test water or water-test marks.
Just started: First coat or primer/slurry is visible around a drain or pipe penetration.
Partially completed: Floor is coated, but wall upturns, corners or other sections remain uncovered.
Completed: Continuous coating covers the floor, wall upturns and corners, with pipe penetrations sealed. Ponding-test water may also be visible.
Do not mistake these for waterproofing:
- Wet or dark patches on concrete.
- Dirt or dampness on screed.
- Bare grey screed.
- Tile adhesive or stacked tiles.
Important: Waterproofing is only assessed in wet areas. Once tiles cover it, assume waterproofing is done.
Project-specific rule: If bathroom tiling is completed, assume that the corresponding waterproofing is completed. Apply the same assumption to balconies when balcony tiling is completed. So in a toilet, balcony, utility or sit-out FIRST check whether the floor (or the toilet walls) is tiled: laid tiles, tiles being laid, or a blue protective sheet over tiles mean waterproofing is completed; name the tiles in indicators_found."""

TOILET_FLOORING = """\
TOILET FLOORING WORKS
What we are looking for: Anti-skid or ceramic floor tiles physically fixed on the toilet floor.
Identify: Fixed floor tiles, floor tiles being laid or already completed, partially tiled floor areas, completed tile surfaces, tile joints, spacers, adhesive or mortar bedding, and a blue protective sheet covering the tiles (indicating flooring is completed and tiles are being protected).
Look for: Slope towards the floor drain and neatly cut tiles around the WC point and drain.
Just started: First few tiles are fixed near the doorway or drain, or adhesive is spread over a section.
Partially completed: Some portions are tiled, while the remaining floor is still bare or waterproofed.
Completed: The entire toilet floor is tiled, with even joints, a visible slope towards the drain and neat edge cuts or a blue protective sheet covering the floor are visual indicators.
Do not mistake these for toilet flooring:
- Tiles stacked in boxes or leaning against walls.
- Loose tiles placed on the floor without bedding.
- Wall tiles or dado work.
- A waterproofed floor without tiles.
Important: Assess only the toilet floor, not bedroom or living-room flooring."""

TOILET_DADO = """\
TOILET DADO WORKS
What we are looking for: Ceramic or vitrified tiles fixed vertically on toilet walls.
Identify: Ceramic tiles fixed vertically on bathroom walls, wall tile rows, horizontal and vertical joints, grouted tile joints, spacers, and adhesive with exposed unfinished wall sections indicating work in progress.
Look for: Tile coverage extending to the specified dado height or ceiling (depending on project specification), including areas around niches, pipes and corners.
Just started: First few rows of wall tiles are fixed, usually near the bottom or a corner.
Partially completed: Lower portions are tiled, while upper portions or some walls remain uncovered.
Completed: All toilet walls are tiled to the required design height, with neat cuts around niches, pipes and corners.
Do not mistake these for toilet dado:
- Tiles stacked or leaning against the wall.
- Floor tiles.
- Bare plaster or waterproofing on walls.
Important: Measure the tiled wall area against the total wall area that is supposed to receive tiles."""

VITRIFIED = """\
VITRIFIED FLOORING WORKS
What we are looking for: Tiles fixed on dry-room floors such as living rooms, bedrooms and kitchens.
Identify: Large floor tiles, tile alignment and spacing, grouted tile joints, adhesive or mortar bedding, and a blue protective sheet covering completed flooring as a visual indicator of completed flooring.
Look for: Tile cuts near walls, door thresholds and skirting areas.
Just started: A few tiles are fixed near a corner or doorway, or bedding mortar is spread over a section.
Partially completed: A substantial portion is tiled, but large areas of screed are still exposed.
Completed: The entire dry-room floor is tiled, with even joints and neat cuts near walls and thresholds.
Do not mistake these for vitrified flooring:
- Tiles stored in boxes or stacked nearby.
- Generic plastic sheets, packaging material or debris (distinguish from blue protective sheets laid over finished tiles).
- Anti-skid toilet tiles.
- Bare grey screed.
Important: A blue protective sheet covering the floor indicates completed vitrified flooring. However, if unidentifiable or loose protective sheets obscure an unverified surface, mark it as unable to determine rather than assuming completion."""

DOOR_FRAMES = """\
INTERNAL DOOR FRAMES
What we are looking for: Wooden door frames physically fixed inside internal door openings.
Identify: Wooden or metal door frames fixed into wall openings, horizontal frame heads, and grouting/filling around frame edges.
Look for: Frames positioned in bedroom, toilet and kitchen openings.
Additional cues: Temporary supports, wedges, shims, foam, holdfasts, grouting, and frame alignment and anchoring.
Just started: Frame is placed inside the opening with temporary supports, or holdfasts/grouting are visible.
Partially completed: Some door openings have fixed frames, while other openings remain bare.
Completed: All visible required internal openings have frames fixed in position, properly aligned and with wall gaps packed or grouted.
Do not mistake these for completed frames:
- Door shutters without frames.
- Frames stacked or leaning against walls.
- Window frames, lift doors or cabinet frames.
Important: Assess progress based on the number of applicable door openings with installed frames. A frame lying loose inside an opening is not necessarily fixed; look for mechanical anchoring and edge grouting."""

DOOR_SHUTTERS = """\
DOOR SHUTTERS (TEMPORARY)
What we are looking for: Door leaves or temporary plywood/wooden shutters physically fitted to door frames or door panels visible in openings.
This includes: the main entrance shutter and the internal door shutters.
Identify:
- Door leaf or temporary plywood/wooden shutter attached to the frame.
- Hinges or temporary fixing arrangements fixed to both frame and shutter.
- Handles, latches, bolts or other visible hardware for internal shutters.
Just started: A shutter is being positioned inside the frame, or hinge fixing has started.
Partially completed: Some shutters are hung, while other openings still have only frames. A loosely hung or misaligned shutter is also incomplete.
Completed:
- Main entrance shutter is hung and aligned in its frame. A temporary shutter is acceptable.
- Internal shutters are hung in all visible required frames, with hardware fitted and reasonably even gaps.
Do not mistake these for completed shutters:
- Shutters leaning against walls.
- Shutters stacked or wrapped in plastic.
- Door frames without leaves.
- A shutter merely placed in the opening without being fixed.
Important: Assess progress based on the number of applicable openings where temporary shutters are installed. A hung shutter is also evidence that its frame is fixed. However, the presence of a frame alone does not prove that shutter work has started."""

WINDOWS = """\
WINDOWS
What we are looking for: UPVC, aluminium, glazed shutters/panels, and hardware physically installed in external or internal window openings.
Identify: Outer window frames, mullions/transoms, sliding tracks or casement hinges, glass panes, weatherstripping/gaskets, and locking handles.
Look for: Frames fixed plumb and level in window openings, silicone/PU foam sealing along perimeter gaps, and installed glazing panels.
Just started: Window outer frames are positioned in openings with temporary wedges, screws, or perimeter foam/sealant.
Partially completed: Outer frames are fixed, or some windows are glazed, while other openings lack shutters, glass panes, or perimeter sealing.
Completed: All visible required window openings have frames fixed and sealed, glazed shutters/panels installed, and handles/locks fitted with smooth operation.
Do not mistake these for completed windows:
- Window frames or glazed shutters stacked or leaning against walls.
- Empty plastered window openings or granite/marble sills without frames.
- Frames placed loosely in openings without mechanical fixing or perimeter sealing.
- Protective plastic film covering frames where glazing or shutter installation cannot be verified.
Important: Distinguish between outer frame installation only and full window installation (frame + glazed shutter). If protective sheets obscure the glazing, note that windows are fixed."""

_PUNNING_WALL = "In THIS item score only the WALL surfaces (gypsum or cement/POP wall plaster). The ceiling has its own item."
_PUNNING_CEILING = "In THIS item score only the CEILING underside. The walls have their own item."
_PUNNING_GYPSUM = (
    "In THIS item score the gypsum alternative on WALLS (gypsum / POP skim or boards, board joints, screw heads, tape). "
    "Gypsum and wall punning finish the same wall, so score this only where gypsum is what finishes the wall."
)
_SHUTTER_MAIN = "In THIS item score only the MAIN ENTRANCE shutter."
_SHUTTER_INTERNAL = "In THIS item score only the INTERNAL door shutters (hardware fitted)."

# activity id -> (guide text, one line saying which part of the guide this item scores or "")
GUIDE_BY_ID: dict[str, tuple[str, str]] = {
    "flat.floor_screed_1": (SCREED, ""),
    "flat.wall_punning_4": (GYPSUM_PUNNING, _PUNNING_WALL),
    "flat.ceiling_punning_2": (GYPSUM_PUNNING, _PUNNING_CEILING),
    "flat.gypsum_41": (GYPSUM_PUNNING, _PUNNING_GYPSUM),
    "common.wall_punning_works_1": (GYPSUM_PUNNING, _PUNNING_WALL),
    "flat.waterproofing_8": (WATERPROOFING, ""),
    "flat.toilet_utility_balcony_flooring_14": (TOILET_FLOORING, ""),
    "flat.toilet_utility_dado_15": (TOILET_DADO, ""),
    "flat.vitrified_flooring_16": (VITRIFIED, ""),
    "flat.internal_door_frames_18": (DOOR_FRAMES, ""),
    "flat.main_door_shutter_fixing_temporary_21": (DOOR_SHUTTERS, _SHUTTER_MAIN),
    "flat.internal_door_shutter_fixing_with_hardware_22": (DOOR_SHUTTERS, _SHUTTER_INTERNAL),
    "flat.windows_43": (WINDOWS, ""),
}


def guide_text_for(activity_id: str) -> str:
    """The full guide for an activity, with its one-line scope note first when it has one. '' if it has no guide."""
    entry = GUIDE_BY_ID.get(activity_id)
    if entry is None:
        return ""
    text, focus = entry
    return f"{focus}\n{text}" if focus else text
