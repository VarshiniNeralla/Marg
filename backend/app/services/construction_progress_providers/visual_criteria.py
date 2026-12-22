"""DRAFT visual criteria for finishing activities — site engineer must review before shipping.

Reviewed by: (pending full sign-off)
Reviewed on: (pending)
Floor-1 calibration pass: 2026-08-11 — Flat 02 Bedroom-2 + Master Bedroom manual
reviews tightened wall punning, flooring, doors, windows, wiring, FC boxing,
putty, and modular switches criteria (see VISUAL_CRITERIA_REVIEW.md).
v4 evidence engine (2026-08-11): continuous scope %, no fill-forward; ceiling/
wall punning + FC framing/boxing criteria emphasize incomplete-area reductions.
v4.1 (2026-08-11): smooth/white/punned/concrete ceiling alone is NOT false ceiling.
v4.2 (2026-08-11): stage-aware putty/punning/wiring; combined window scope; evidence↔%.
v4.3 (2026-08-11): visual-scope evidence_class; white≠putty; room-looks-finished≠high %.
Every string below is DRAFT. Wrong criteria teach the model the wrong activity —
do not ship without a site-engineer pass (see VISUAL_CRITERIA_REVIEW.md).
"""
from __future__ import annotations

# Keys MUST match FROZEN_FLAT_IDS ∪ FROZEN_COMMON_IDS exactly (56 entries).
VISUAL_CRITERIA: dict[str, str] = {
    # ── Flat (0–38) ──────────────────────────────────────────────────────────
    "flat.corecutting_for_services_0": (
        "DRAFT. In progress: open circular/rectangular cut-outs in RCC walls or slabs "
        "with exposed rebar dust and temporary covers. Complete: cut-outs formed to "
        "service size, edges cleaned, ready for sleeve/pipe. Look at wall/slab penetrations "
        "near shafts and wet areas (often later concealed)."
    ),
    "flat.floor_screed_1": (
        "v4.5 core. Screed = the plain grey cement-sand levelling layer on the structural slab. "
        "Score ONLY the visible floor: % = screeded floor area / room floor area. Bare rough "
        "slab with rebar stubs, debris, ponding = 0-10. Screed rails/strips with patches laid = "
        "20-60. Continuous flat grey screed, no exposed slab = 90-100. Tiles, marble or any "
        "laid finish on top = screed is DONE (hidden beneath) - do not mark 0. Wet/dark floor "
        "PROJECT RULE: floor tiling completed or in progress, tiles being laid, or a BLUE PROTECTIVE SHEET covering the floor all mean the screed is completed (100). A wet/dark floor that is clearly waterproofing coating is NOT screed evidence by itself."
    ),
    "flat.ceiling_punning_2": (
        "DRAFT (v4.3). Score ceiling SURFACE punning only. Do NOT reduce for wires, "
        "pipes, service holes, or unfinished MEP. Reduce only for raw/unpunned/damaged "
        "ceiling surface. Smooth finished ceiling + hanging wires can be ~100% Ceiling "
        "Punning. Ordinary punned slab ≠ false ceiling."
    ),
    "flat.mep_ceiling_services_plumbing_fire_gas_3": (
        "v4.5 core (Service Lines - ceiling part). Score pipes/ducts run along the ceiling "
        "zone: PVC/GI drain and water lines, fire-fighting sprinkler lines, gas line, "
        "clamped to the slab or hangers. Pipes only stacked loose as material = 0. "
        "Short stubs/sleeves only = 10-25; some routes fixed but obvious gaps = 40-70; "
        "full runs clamped and aligned across the room = 85-100. Also count exposed plumbing pipes along walls and floors, PVC drainage and water supply pipes, visible pipe connections and service outlets, and electrical conduits embedded in walls or floors. "
        "Concealed lines can show work is nearing completion, but concealment alone is NOT proof of completion. "
        "A clean slab with no pipes = not visible (do not guess)."
    ),
    "flat.wall_punning_4": (
        "DRAFT (v4.3 visual-scope). % = completed punned visible wall area / total relevant "
        "visible wall area — NOT 'how finished the room looks'. Inspect lower/upper bands, "
        "corners, reveals, columns, grey/raw/rough patches. Anchors: 0–20 small; 25–40 "
        "limited; 45–60 ~half; 65–75 most with clear unfinished; 80–90 only if unfinished "
        "genuinely small; 100 all observable planes. Large unfinished region → not 90+. "
        "Clearly punned majority may be 80-90%. PROJECT RULE (Gypsum Punning is ONE activity): white, smooth, uniformly finished walls with even surfaces and no rough patches are the primary evidence of completed gypsum/punning; workers applying gypsum or punning mean it has started. Judge the extent of wall coverage across the room. Coloured paint with roller marks means this stage is complete beneath it."
    ),
    "flat.main_door_frame_5": (
        "DRAFT. In progress: main-entrance frame partially set, shims/foam, no shutter. "
        "Complete: main door wooden/metal frame fixed plumb in the opening. Look at the "
        "flat entrance door opening (frame only, not shutter)."
    ),
    "flat.false_ceiling_framing_6": (
        "DRAFT (v4.3 / v4.1 FC). Score ONLY visible GI/MS grid, channels, hangers, or "
        "clear board-support framework. Smooth/white/punned/concrete/slab curves/MEP ≠ FC "
        "(=0%). Localized frame in one opening while majority is punned slab → PARTIAL % "
        "only (scope ratio), never 100% of whole ceiling. Do NOT score boards here."
    ),
    "flat.plumbing_pvc_waterline_7": (
        "v4.5 core (Service Lines - wall part). Score PVC/CPVC/CP water supply lines and "
        "drain stubs visible in toilet/kitchen/utility walls and chases: pipes with "
        "elbows/tees reaching the fixture points (WC, basin, shower, sink), clamped and "
        "capped. Open chase with no pipe = 0-10; partial lines = 30-60; all fixture "
        "points fed with capped pipe stubs = 85-100. Once wall tiles/dado cover the wall "
        "this is not visible - leave to later-stage inference."
    ),
    "flat.waterproofing_8": (
        "v4.5 core. Wet areas only (toilet, utility, balcony, sit-out). Waterproofing = a "
        "continuous brush/roller-applied coating (grey, black, blue/green, or cementitious "
        "slurry) over the wet-area floor and turned up the walls (typically 150mm+), "
        "including corners and around pipe penetrations. % = coated floor+upturn area / "
        "wet-area floor+upturn area. Bare screed/slab = 0; coating on part of floor or no "
        "wall upturn = 30-60; fully coated with upturns and corners = 90-100. Ponding "
        "test water on a coated floor indicates completion. "
        "Also look for waterproofing around floor drains and dark or coloured membranes on balcony floors. PROJECT RULE: check the floor first. If tiles are laid (or being laid, or under a blue protective sheet) on a toilet, balcony, utility or sit-out floor, or on the toilet walls, the waterproofing there is completed (100): the coating is hidden under the tiles. Stacked or leaning tiles do not count. Dark dampness or dirt is NOT coating."
    ),
    "flat.toilet_door_frame_9": (
        "DRAFT. In progress: toilet door frame leaning/propped, gaps at wall. Complete: "
        "toilet door frame fixed in the wet-room opening. Look at toilet door openings "
        "(frame only)."
    ),
    "flat.plumbing_diverter_flush_valve_fixing_10": (
        "DRAFT. In progress: open wall boxes with valves loosely placed or missing trim. "
        "Complete: diverter/flush valve bodies fixed at correct height in toilet walls. "
        "Look at toilet wall plumbing points before/without final CP covers."
    ),
    "flat.ventilator_fixing_11": (
        "DRAFT. In progress: empty ventilator opening or unit sitting unfixed. Complete: "
        "ventilator/exhaust grille fixed in the wall opening. Look at high wall/window "
        "ventilator openings in toilets/kitchens."
    ),
    "flat.ledge_wall_12": (
        "DRAFT. In progress: partial masonry/block ledge or unfinished niche. Complete: "
        "ledge wall built to line and level, ready for finish. Look at kitchen/utility "
        "ledge or loft wall lines."
    ),
    "flat.ms_railing_for_utility_13": (
        "DRAFT. In progress: MS railing posts/frames loose or partially welded. Complete: "
        "MS utility railing fixed and aligned. Look at utility balcony/rail openings."
    ),
    "flat.toilet_utility_balcony_flooring_14": (
        "v4.5 core (Toilet Flooring Works). TOILET floor only. % = anti-skid/ceramic floor "
        "tiles fixed in place / toilet floor area. Bare screed or waterproofed floor = 0; "
        "tiles stacked or loose-laid without bedding = 0 (material only); a few tiles "
        "set = 10-30; most laid with obvious gaps = 50-80; every tile laid, level, "
        "slope to drain = 95-100. A BLUE PROTECTIVE SHEET covering the tiles means flooring is completed and being protected (95-100). Wall tiles are NOT floor evidence."
    ),
    "flat.toilet_utility_dado_15": (
        "v4.5 core (Toilet Dado Works). TOILET wall tiles only. % = tiled wall area / "
        "wall area to be tiled (typically to door-head/ceiling height). Bare plaster or "
        "waterproof walls = 0; tiles leaning on the wall or stacked = 0; lower rows only = "
        "20-50; most walls tiled with some panels or the upper band missing = 55-85; "
        "all walls tiled to full height = 95-100. Tile adhesive with exposed unfinished wall sections = partial; grouted joints support completion. Judge the actual extent of wall tiling. Floor tiles are NOT dado evidence."
    ),
    "flat.vitrified_flooring_16": (
        "DRAFT (Floor-1 calibrated). Credit ONLY tiles laid and fixed in place. Early: a "
        "few tiles or a small laid island; most floor still bare screed/debris. In progress: "
        "substantial laid area but large unfinished zones remain. Mostly complete: nearly "
        "full coverage with only small gaps. Complete: living/bedroom dry floors fully "
        "tiled with even joints. Do NOT inflate for debris, packing, or tiles stacked/"
        "leaning. Large-format tiles, even alignment and spacing and grouted joints support completion; a BLUE PROTECTIVE SHEET over tiles means the flooring is completed and protected (95-100). Look down at dry-room floor fields (not toilet anti-skid)."
    ),
    "flat.toilet_sitout_balcony_copings_17": (
        "DRAFT. In progress: coping stones missing or dry-set on parapet/sill. Complete: "
        "copings fixed on toilet/sit-out/balcony parapets or sills. Look at parapet tops "
        "and external sill edges."
    ),
    "flat.internal_door_frames_18": (
        "PROJECT GUIDE (v5). Rigid wooden, WPC or pressed-steel frames anchored flush into floor-to-lintel doorway openings. "
        "Look for a THREE-SIDED inverted-U: two continuous vertical jambs down to the floor/screed meeting a horizontal head rail "
        "(a window sits above a waist-high sill); dark timber, reddish primer or grey/black steel against white or grey walls; a recessed "
        "rebate lip on the jambs; grey mortar band, PU foam or packed plaster sealing the 10-25 mm perimeter gap; screw heads, plugs, "
        "holdfast lugs or diagonal bracing props. Started: frame standing with wedges, shims or props, or packing on one side only. "
        "Partial: at least one doorway framed while adjacent doorways are raw brick, bare blockwork or plastered reveals. Complete: every "
        "visible internal doorway has a plumb three-sided frame, gaps grouted or sealed, props removed. Do NOT count raw plastered reveals, "
        "frames lying or leaning, windows with a sill, shaft openings, shutters, cabinets, lift doors or enclosures. Count the floor-to-lintel "
        "doorways first, then how many hold a lined frame. Capture-level: one clear installed frame can be 100% for that opening; "
        "room/flat: % = installed frames / applicable openings; one frame plus bare openings is proportional."
    ),
    "flat.kitchen_bracket_fixing_granite_fixing_dado_19": (
        "DRAFT. In progress: kitchen brackets bare, granite slabs leaning, dado incomplete. "
        "Complete: kitchen brackets fixed, granite counter set, kitchen dado done. Look at "
        "kitchen counter wall and platform zone only."
    ),
    "flat.window_w3a_utility_door_sld_fixing_20": (
        "DRAFT (v4.3 COMBINED). Count W3A / utility door / SLD separately: INSTALLED only "
        "if fixed in opening. On floor / leaning / stacked / wrapped = MATERIAL_PRESENT_ONLY "
        "(0 for that component). 1 of 3 ≈ 33%; 2 of 3 ≈ 67%. One window ≠ 70–100% of activity."
    ),
    "flat.main_door_shutter_fixing_temporary_21": (
        "PROJECT GUIDE (v5). Main entrance: a flat vertical slab (raw plywood, flush wood, blockboard or laminated panel) hinged or fixed "
        "inside the frame, covering the full opening, temporary plywood acceptable. Cues: the doorway is blocked by a solid panel, raw "
        "plywood grain or stencil stamps, a thin 2-5 mm dark reveal line, butt hinges, battens or cleats, handles, bolts or locks. Started: "
        "leaf held or wedged with hinges partly screwed, or battens being fixed. Partial: crooked leaf without latch or hinge completion. "
        "Complete: leaf plumb, full opening covered, fasteners secure. Do NOT count empty frames you can see through, boards leaning or "
        "stacked (even beside the door), or a loose board propped without hinges or screws. A shutter counts only when a panel sits in the "
        "plane of a fixed frame with aligned edges."
    ),
    "flat.internal_door_shutter_fixing_with_hardware_22": (
        "PROJECT GUIDE (v5). Internal doors: flat vertical slabs (temporary plywood or permanent flush doors) hung or fixed inside the "
        "internal frames. Cues: opening blocked by a solid panel, raw plywood grain or ply edge, plastic-wrapped slabs fitted inside the "
        "jambs, thin 2-5 mm reveal line, butt hinges, battens or cleats, handles, tower bolts, aldrops, mortise locks. Started: leaf "
        "wedged in a frame with hinges partly screwed. Partial: some frames have a shutter while others are open pass-throughs, or a "
        "shutter hangs crooked without latch or hinge. Complete: every visible internal frame holds a fitted shutter with secure fasteners "
        "and even gaps. Do NOT count empty frames, leaning or stacked leaves, or a loose propped board. Seeing straight through an open "
        "frame means 0% for that opening; a frame alone is not shutter progress."
    ),
    "flat.electrical_wiring_23": (
        "DRAFT (v4.3). Boxes/conduits/loose wires/pulled conductors awaiting termination = "
        "RELATED_INFRASTRUCTURE / early rough-in — NOT high %. 'All boxes have wires' ≠ 100%. "
        "Score routed/installed wiring SCOPE. Anchors: 0–10 isolated; 10–25 early; 25–40 "
        "meaningful early; 40–60 substantial unfinished; 60–80 most; 80–100 nearly all. "
        "If completion cannot be confirmed → low/0, never mid/high."
    ),
    "flat.false_ceiling_boxing_24": (
        "DRAFT (v4.3 / v4.1 FC). Boards only. GI framing alone → Boxing 0%. Smooth slab ≠ "
        "boxing. Stored boards = 0%. Localized boards → proportional; no boards → 0%."
    ),
    "flat.putty_1st_coat_25": (
        "DRAFT (v4.3). White/smooth/pale/finished-looking alone = INSUFFICIENT_STAGE_EVIDENCE "
        "→ 0%. Allow partial ONLY with direct first-putty evidence explaining why it is 1st "
        "putty (not mere whiteness). Cannot distinguish punning vs 1st putty → 0%."
    ),
    "flat.putty_2nd_coat_26": (
        "DRAFT (v4.3 ABSOLUTE). Putty 2nd = 0% unless direct 2nd-coat evidence "
        "(denser/smoother/more opaque than 1st, still unpainted). Smooth/white/uniform NEVER "
        "enough. Cannot distinguish 1st vs 2nd → 0%."
    ),
    "flat.primer_1st_coat_paint_27": (
        "DRAFT. In progress: primer/first paint with missed corners and sheen variation. "
        "Complete: uniform primer or first paint colour (often flatter/lighter than final "
        "finish coat). Look at walls — do not call this final coat if colour looks undercoated."
    ),
    "flat.false_ceiling_in_toilets_sitouts_utilities_28": (
        "DRAFT (v4.1 strict FC). Wet-area false ceiling only with visible FC frame and/or "
        "boards. Smooth/white/punned/concrete wet-room ceiling alone = 0%. Look up in "
        "toilet/sit-out/utility only."
    ),
    "flat.normal_cleaning_29": (
        "DRAFT. In progress: construction dust, packing debris, smears still present. "
        "Complete: general broom/wipe clean — room usable for finishing checks but not "
        "handover-deep-clean. Look at floors and surfaces for everyday construction dirt "
        "(not deep-clean standard)."
    ),
    "flat.toilet_grouting_30": (
        "DRAFT. In progress: open tile joints, grout haze, or missing grout lines. "
        "Complete: toilet floor/wall tile joints filled and cleaned. Look at toilet tile "
        "joint lines only."
    ),
    "flat.modular_switches_sockets_signal_booster_fixing_31": (
        "DRAFT (Floor-1 calibrated). An empty gang box means the switch/socket installation "
        "has NOT happened — use not_started (never in_progress/complete for empty boxes). "
        "Early: a plate partly fitted or sitting loose at the box. In progress: some "
        "modular plates fixed, others empty. Complete: modular switch/socket plates and "
        "signal booster fixed on walls. Look at switch boards and booster locations."
    ),
    "flat.fa_fixing_32": (
        "DRAFT. In progress: FA device missing or hanging on cable. Complete: fire-alarm "
        "devices (MCP/hoter/detector as applicable) fixed on wall/ceiling. Look at FA "
        "points near exits/corridors inside the flat if present."
    ),
    "flat.gas_meter_fixing_33": (
        "DRAFT. In progress: gas point open or meter not mounted. Complete: gas meter "
        "fixed at the designated location. Look at the gas meter niche/utility wall."
    ),
    "flat.cp_fixtures_sanitary_fixtures_34": (
        "DRAFT. In progress: sanitaryware unboxed nearby or CP stubs open. Complete: "
        "WC/basin/CP fixtures installed. Look at toilet fixture positions."
    ),
    "flat.balcony_glass_railing_35": (
        "DRAFT. In progress: balcony railing posts without glass, or glass panels stacked. "
        "Complete: glass railing panels fixed on balcony edge. Look at balcony parapet/"
        "railing line."
    ),
    "flat.main_door_internal_door_polishing_36": (
        "DRAFT. In progress: raw/uneven door finish, polish patchy. Complete: main and "
        "internal door surfaces polished/finished uniformly. Look at door leaf faces and "
        "edges."
    ),
    "flat.final_coat_paint_37": (
        "DRAFT. In progress: final colour going on with cut-ins incomplete. Complete: "
        "finished top-coat paint with even colour and sheen (richer/more opaque than "
        "primer). Look at wall fields — distinguish from primer/1st coat."
    ),
    "flat.deep_cleaning_38": (
        "DRAFT. In progress: residual fine dust in corners, sticker residue, cloudy glass. "
        "Complete: handover-level clean — glass, floors, fixtures free of construction "
        "film. Look at glass, CP fixtures, and floor shine versus ordinary cleaning."
    ),
    # ── Flat, appended (scope/proof release) - DRAFT, site engineer to confirm ──
    "flat.putty_39": (
        "DRAFT (v5.0). Putty = any putty layer (1st or 2nd coat) on walls/ceilings, judged as "
        "'putty work done', coat-agnostic. % = puttied visible wall/ceiling area / visible "
        "wall/ceiling area. Credit ONLY with direct putty evidence (skim patches over grey "
        "plaster, trowel/blade marks, sanding dust, putty ridges). A white or smooth wall alone "
        "is NOT putty (paint, primer, POP and gypsum are look-alikes): unable_to_determine."
    ),
    "flat.paint_40": (
        "DRAFT (v5.0). Paint = primer or any paint coat on walls/ceilings, coat-agnostic. % = "
        "painted visible wall/ceiling area / visible wall/ceiling area. Credit ONLY with direct "
        "paint evidence (roller texture, cut-in lines, masked edges, paint splashes, a colour "
        "or sheen different from bare putty). Bare white putty alone is NOT paint. Paint cans or "
        "rollers stored in the room are material only (0)."
    ),
    "flat.gypsum_41": (
        "DRAFT (v5.0). Gypsum Punning is ONE combined activity (never scored twice). Gypsum = gypsum plaster or gypsum board lining on WALLS. "
        "% = finished visible wall area / visible wall area. Primary evidence: white, smooth, uniformly finished walls with even surfaces and no rough patches; also "
        "board joints, screw heads, jointing tape or workers applying gypsum. "
        "Boards stacked or leaning = 0. Ceiling boards are not part of this."
    ),
    "flat.railing_42": (
        "DRAFT (v5.0). Railing = MS or glass railing fixed at the balcony / sit-out / utility "
        "edge. % = fixed railing length / required edge length in view. Posts, glass panels "
        "or rails lying on the floor or leaning = 0. Parapet wall without a railing is not "
        "railing."
    ),
    "flat.windows_43": (
        "DRAFT (v5.0). Windows = window frames, glazing, window shutters or ventilator frames "
        "fixed in the wall opening, any room. 100% needs the frame AND glazing fitted in every "
        "visible opening; a fixed frame with no glass is at most 50% (never completed). A "
        "frame or glass stacked, leaning, on the floor or wrapped = 0. An empty opening (cutout) = 0."
    ),
    # ── Common area (0–9) ────────────────────────────────────────────────────
    "common.mep_works_fire_fighting_electrical_0": (
        "DRAFT. In progress: corridor/shaft MEP with open trays, fire pipes, loose "
        "cabling. Complete: common-area fire-fighting and electrical MEP runs installed "
        "before finishes close them. Look up/along corridor ceilings and shafts."
    ),
    "common.wall_punning_works_1": (
        "DRAFT. In progress: corridor walls with unfinished plaster patches. Complete: "
        "common-area walls uniformly punned/smooth. Look at corridor and lobby wall "
        "planes."
    ),
    "common.false_ceiling_works_2": (
        "DRAFT (v4.1 strict FC). Common-area FC only with visible metal grid and/or "
        "installed boards. Smooth/white/punned/painted corridor ceiling alone = 0%. "
        "Look up along corridors/lobbies."
    ),
    "common.corridor_flooring_3": (
        "DRAFT. In progress: corridor floor with open screed or partial tiles/stone. "
        "Complete: corridor flooring continuous and even. Look down the corridor floor."
    ),
    "common.putty_1st_coat_4": (
        "DRAFT. In progress: first putty patches on common walls/ceilings. Complete: "
        "first full putty coat on corridor surfaces. Look at corridor wall fields "
        "(thinner than 2nd coat)."
    ),
    "common.putty_2nd_coat_5": (
        "DRAFT. In progress: second putty build-up still uneven. Complete: smooth second "
        "putty ready for primer on common walls. Look at corridor wall fields."
    ),
    "common.primer_1st_coat_paint_6": (
        "DRAFT. In progress: primer/first paint incomplete at edges. Complete: uniform "
        "primer or first paint on common walls/ceilings. Look at corridor painted "
        "surfaces before final colour richness."
    ),
    "common.fire_doors_shaft_doors_7": (
        "DRAFT. In progress: fire/shaft door frames without leaves or leaves unhardwareed. "
        "Complete: fire doors and shaft doors hung and closable. Look at stair/shaft door "
        "openings."
    ),
    "common.staircase_flooring_8": (
        "DRAFT. In progress: stair treads/risers bare or partially tiled/stoned. Complete: "
        "staircase flooring finished on treads and landings. Look at stair flights and "
        "landings."
    ),
    "common.painting_2nd_coat_9": (
        "DRAFT. In progress: second/final common-area paint incomplete, patchy sheen. "
        "Complete: finished second coat with even colour on corridor walls/ceilings. "
        "Look at common painted fields versus primer-only surfaces."
    ),
    # ── Common area, appended (scope/proof release) ──────────────────────────
    "common.putty_10": (
        "DRAFT (v5.0). Common-area Putty = any putty layer on corridor/lobby walls and "
        "ceilings, coat-agnostic. Credit only with direct putty evidence (skim patches, "
        "trowel marks, sanding dust). A white or smooth wall alone is NOT putty."
    ),
    "common.paint_11": (
        "DRAFT (v5.0). Common-area Paint = primer or any paint coat on corridor/lobby walls "
        "and ceilings. Credit only with direct paint evidence (roller texture, cut-in lines, "
        "masked edges, splashes). Bare putty is NOT paint; stored cans are material only."
    ),
}
