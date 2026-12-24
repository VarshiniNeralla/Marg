"""The project's visual cue guide: it reaches the model whole, every scored activity has one, and the server-side tile /
blue-sheet rules from the guide behave as the guide says."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest

from app.services.construction_progress_providers import CORE_ACTIVITIES
from app.services.construction_progress_providers import activity_rules as ar
from app.services.construction_progress_providers.activities import SCORING_ACTIVITIES
from app.services.construction_progress_providers.base import CaptureRef
from app.services.construction_progress_providers.sequence_inference import (
    apply_blue_sheet_rule,
    apply_screed_tiling_rule,
    apply_tile_rules,
    apply_wet_area_tiling_rule,
    indicates_laid_tiles,
    names_blue_protective_sheet,
)
from app.services.construction_progress_providers.visual_guide import GUIDE_BY_ID, guide_text_for
from app.services.construction_progress_providers.vllm_provider import (
    VllmConstructionProgressProvider,
    _activities_checklist_text,
)

SCREED = "flat.floor_screed_1"
WPF = "flat.waterproofing_8"
TF = "flat.toilet_utility_balcony_flooring_14"
TD = "flat.toilet_utility_dado_15"
VF = "flat.vitrified_flooring_16"
WALL_P = "flat.wall_punning_4"
CEIL_P = "flat.ceiling_punning_2"
GYPSUM = "flat.gypsum_41"
FRAMES = "flat.internal_door_frames_18"
MAIN_SH = "flat.main_door_shutter_fixing_temporary_21"
INT_SH = "flat.internal_door_shutter_fixing_with_hardware_22"
WIN = "flat.windows_43"


def _norm(text: str) -> str:
    return " ".join(text.split())


# -- 1. the guide reaches the model whole -----------------------------------------------------------------------

def test_every_activity_the_model_is_asked_about_has_a_guide():
    asked = {a.activity_id for a in SCORING_ACTIVITIES}
    assert asked and asked <= set(GUIDE_BY_ID), f"no guide for: {sorted(asked - set(GUIDE_BY_ID))}"
    # ...and every core activity that is scored directly (not through components) has one too.
    assert {a.activity_id for a in CORE_ACTIVITIES if not a.components} <= set(GUIDE_BY_ID)


@pytest.mark.parametrize("aid", sorted(GUIDE_BY_ID))
def test_every_line_of_the_guide_is_in_the_rendered_block(aid):
    rendered = ar.render_rule_block(aid)
    assert "PROJECT VISUAL GUIDE" in rendered
    for line in guide_text_for(aid).splitlines():
        if line.strip():
            assert line.strip() in rendered, f"{aid}: guide line missing from the prompt: {line[:70]}"
    assert "Proof needed" in rendered and "Scope:" in rendered


# Distinctive sentences from the project guide. If someone edits the guide text these protect the ones that matter.
_MUST_SAY = {
    SCREED: (
        "Cement or sand bags stored on the floor",
        "Dark waterproofing coating",
        "a blue protective sheet covering the floor are visual indicators that screed work has been completed",
        "If tiling is done in the whole floor then screed is 100% done",
    ),
    WALL_P: (
        "white, smooth, uniformly finished walls",
        "workers applying gypsum or wall punning",
        "Do not reduce punning progress just because electrical wires, pipes or service openings are visible",
        "Putty or paint on walls",
    ),
    WPF: (
        "Once tiles cover it, assume waterproofing is done",
        "If bathroom tiling is completed, assume that the corresponding waterproofing is completed",
        "Apply the same assumption to balconies",
        "Tile adhesive or stacked tiles",
        "approximately 150 mm or more up the walls",
    ),
    TF: (
        "a blue protective sheet covering the tiles",
        "neat edge cuts or a blue protective sheet covering the floor are visual indicators",
        "Assess only the toilet floor",
        "Loose tiles placed on the floor without bedding",
    ),
    TD: (
        "Measure the tiled wall area against the total wall area that is supposed to receive tiles",
        "grouted tile joints",
        "Floor tiles",
    ),
    VF: (
        "A blue protective sheet covering the floor indicates completed vitrified flooring",
        "if unidentifiable or loose protective sheets obscure an unverified surface, mark it as unable to determine",
        "Generic plastic sheets, packaging material or debris",
        "Anti-skid toilet tiles",
    ),
    FRAMES: (
        "Three-sided inverted-U perimeter: Two continuous vertical jambs extending down to the finished floor/screed and meeting a horizontal head rail at the top",
        "Raw plastered reveals: Sharp white or grey plaster corners around a doorway opening with no separate wooden or metal frame profile attached",
        "Uninstalled frames: Timber or steel frame sections lying flat on the floor or leaning diagonally against a wall",
        "Windows & shafts: Openings with a bottom sill (windows) or service duct/shaft openings at mid-wall height",
        "Assessment Anchor: First count total floor-to-lintel doorway openings visible in the frame",
    ),
    MAIN_SH: (
        "Plane occlusion: The doorway opening is physically blocked (partially or fully) by a solid rectangular vertical panel",
        "Empty frames: A finished wooden/metal door frame where you can see straight through the doorway into the room or hallway behind it",
        "Stacked or leaning boards: Plywood sheets or door leaves leaning at an angle against a wall or stacked horizontally on the floor",
        "Loose barricade sheets: A loose plywood board or cardboard sheet merely propped against a doorway without hinges, screws, or frame alignment",
        "seeing straight through an open frame means shutter progress is 0% for that opening",
        "Solid or temporary plywood shutter is fitted plumb inside the main frame and covers the full opening",
    ),
    WIN: (
        "If protective sheets obscure the glazing, note that windows are fixed",
        "Protective plastic film covering frames where glazing or shutter installation cannot be verified",
        "Distinguish between outer frame installation only and full window installation",
        "UPVC, aluminium",
    ),
}


@pytest.mark.parametrize("aid", sorted(_MUST_SAY))
def test_the_important_sentences_of_the_guide_are_what_the_model_reads(aid):
    rendered = _norm(ar.render_rule_block(aid))
    missing = [s for s in _MUST_SAY[aid] if _norm(s) not in rendered]
    assert not missing, f"{aid}: not in the prompt: {missing}"


def test_components_of_a_merged_activity_say_which_part_they_score():
    assert "only the WALL" in guide_text_for(WALL_P) and "only the CEILING" not in guide_text_for(WALL_P)
    assert "only the CEILING" in guide_text_for(CEIL_P)
    assert "gypsum alternative" in guide_text_for(GYPSUM)
    assert "MAIN ENTRANCE" in guide_text_for(MAIN_SH) and "INTERNAL" in guide_text_for(INT_SH)
    # All three punning items still carry the same whole guide.
    for aid in (WALL_P, CEIL_P, GYPSUM):
        assert "Ceiling punning:" in guide_text_for(aid) and "Wall punning:" in guide_text_for(aid)


def test_a_floor_call_carries_the_whole_guide_of_every_floor_activity():
    floor = [a for a in SCORING_ACTIVITIES if a.surface_group == "floor"]
    text = _norm(_activities_checklist_text(floor, surface_group="floor"))
    ids = {a.activity_id for a in floor}
    assert {SCREED, WPF, TF, VF} <= ids
    for aid in ids & set(GUIDE_BY_ID):
        for sentence in _MUST_SAY.get(aid, ()):
            assert _norm(sentence) in text, f"{aid}: {sentence}"


# -- 2. what is sent with the photos does not contradict the guide ----------------------------------------------

def test_the_per_call_message_follows_the_guide_and_asks_for_state_and_band():
    provider = VllmConstructionProgressProvider()
    sent: dict = {}

    async def fake_chat(payload, **_):
        sent["payload"] = payload
        return {"assessments": []}

    provider._chat_completion = fake_chat  # type: ignore[method-assign]
    cap = CaptureRef(capture_id="c", pin_id="c", room_name="Toilet", flat_name="Flat 1", captured_at=None, image_url="x")
    acts = [a for a in SCORING_ACTIVITIES if a.activity_id in (SCREED, WPF)]
    asyncio.run(provider._call_surface_group(capture=cap, surface_group="floor", activities=acts, views=[], context=None))
    user_text = sent["payload"]["messages"][1]["content"][0]["text"]
    assert "PROJECT VISUAL GUIDE" in user_text and "Do not mistake these for screed" in user_text
    assert "Never score from a smooth or white surface alone" not in user_text      # contradicted the Gypsum Punning guide
    assert "Gypsum Punning Works" in user_text and "exception" in user_text
    assert "Return continuous completion_pct" not in user_text                       # contradicted the state + band output
    assert "scope_done_band" in user_text and "do not write a percentage" in user_text
    assert "blue protective sheet" in user_text                                       # the project rule is allowed through


# -- 3. server-side rules from the guide ------------------------------------------------------------------------

def _direct(pct, conf=80.0, found=(), cap="c"):
    return {"pct": pct, "conf": conf, "capture_id": cap, "evidence_ids": [cap], "evidence": "e", "detection": "direct",
            "views": [], "indicators_found": list(found), "indicators_missing": []}


def test_indicator_helpers():
    assert indicates_laid_tiles(["floor tiles laid", "tile joints"])
    assert indicates_laid_tiles(["no coating visible", "wall tiles up to dado height"])
    assert not indicates_laid_tiles(["tiles stacked in the corner", "boxes of tiles", "tiles leaning on wall", "no tiles laid", "tile adhesive"])
    assert not indicates_laid_tiles(["bare grey screed", "dark dampness"])
    assert names_blue_protective_sheet(["blue protective sheet over the tiles"])
    assert names_blue_protective_sheet(["Blue sheet covering floor"])
    assert not names_blue_protective_sheet(["loose blue plastic sheet", "unidentifiable protective sheet", "generic plastic sheet", "packaging sheet"])
    assert not names_blue_protective_sheet(["no blue sheet", "white sheet", "blue paint"])


# Screed ---------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("flooring", [VF, TF])
def test_tiles_laid_or_in_progress_mean_the_screed_is_done(flooring):
    unit = {flooring: _direct(30.0, found=["floor tiles laid"]), SCREED: _direct(20.0, found=["screed rails"])}
    assert apply_screed_tiling_rule(unit) is True
    s = unit[SCREED]
    assert s["pct"] == 100.0 and s["detection"] == "inferred" and s["direct_pct"] == 20.0 and s["inferred_from"] == flooring
    assert unit[flooring]["pct"] == 30.0                       # the flooring reading itself is untouched


def test_whole_floor_tiled_means_screed_100_even_when_screed_was_not_assessed():
    unit = {VF: _direct(100.0, found=["even tile joints"])}
    assert apply_screed_tiling_rule(unit) and unit[SCREED]["pct"] == 100.0 and unit[SCREED]["detection"] == "inferred"


def test_a_tile_cue_in_the_screed_reading_itself_is_enough():
    unit = {SCREED: _direct(15.0, found=["tiles laid on part of the floor"])}
    assert apply_screed_tiling_rule(unit) and unit[SCREED]["pct"] == 100.0


def test_blue_sheet_over_the_floor_means_screed_is_done():
    unit = {SCREED: _direct(0.0, found=["blue protective sheet covering the floor"])}
    assert apply_screed_tiling_rule(unit) and unit[SCREED]["pct"] == 100.0


@pytest.mark.parametrize("unit", [
    {VF: _direct(0.0, found=["tiles stacked in boxes"])},                       # material only
    {VF: _direct(40.0, conf=30.0)},                                              # unreliable reading
    {SCREED: _direct(40.0, found=["screed rails", "tile adhesive bags"])},       # adhesive is not a tile
    {SCREED: _direct(40.0, found=["loose blue plastic sheet"])},                 # not the protective sheet
    {SCREED: _direct(40.0, found=["grey screed", "bare slab"])},
    {},
])
def test_screed_is_not_credited_without_real_tile_evidence(unit):
    before = {k: dict(v) for k, v in unit.items()}
    assert apply_screed_tiling_rule(unit) is False
    assert unit == before


def test_complete_screed_is_left_alone():
    unit = {SCREED: _direct(100.0, found=["screed"]), VF: _direct(50.0)}
    assert apply_screed_tiling_rule(unit) is False and unit[SCREED]["detection"] == "direct"


# Blue protective sheet = flooring completed --------------------------------------------------------------------

@pytest.mark.parametrize("flooring", [VF, TF])
def test_blue_protective_sheet_means_the_flooring_is_completed(flooring):
    unit = {flooring: _direct(40.0, found=["blue protective sheet over finished tiles"])}
    assert apply_blue_sheet_rule(unit) is True
    e = unit[flooring]
    assert e["pct"] == 100.0 and e["direct_pct"] == 40.0 and "blue protective sheet" in e["evidence"].lower()


def test_blue_sheet_seen_in_the_screed_reading_also_completes_the_flooring_of_that_room():
    unit = {SCREED: _direct(10.0, found=["blue protective sheet"]), VF: _direct(0.0)}
    assert apply_blue_sheet_rule(unit) and unit[VF]["pct"] == 100.0


def test_a_loose_or_unidentifiable_sheet_does_not_complete_the_flooring():
    unit = {VF: _direct(40.0, found=["loose protective sheet", "unidentifiable blue sheet", "generic plastic sheet"])}
    assert apply_blue_sheet_rule(unit) is False and unit[VF]["pct"] == 40.0


def test_blue_sheet_rule_never_creates_a_flooring_row_the_room_does_not_have():
    unit = {SCREED: _direct(10.0, found=["blue protective sheet"])}
    apply_blue_sheet_rule(unit)
    assert VF not in unit and TF not in unit


# Waterproofing ------------------------------------------------------------------------------------------------

def test_toilet_tiling_of_either_kind_means_waterproofing_is_done():
    for driver in (TF, TD):
        unit = {driver: _direct(35.0, found=["tiles laid"])}
        assert apply_wet_area_tiling_rule(unit) and unit[WPF]["pct"] == 100.0 and unit[WPF]["inferred_from"] == driver


def test_balcony_utility_and_sit_out_are_credited_from_the_tiles_seen_there():
    unit = {WPF: _direct(30.0, found=["floor tiles laid on balcony"])}
    assert apply_wet_area_tiling_rule(unit) and unit[WPF]["pct"] == 100.0 and unit[WPF]["direct_pct"] == 30.0
    unit = {WPF: _direct(0.0, found=["blue protective sheet over tiles"])}
    assert apply_wet_area_tiling_rule(unit) and unit[WPF]["pct"] == 100.0


def test_tile_adhesive_or_stacked_tiles_do_not_credit_waterproofing():
    unit = {WPF: _direct(20.0, found=["brush coating near drain", "tile adhesive", "stacked tiles"])}
    assert apply_wet_area_tiling_rule(unit) is False and unit[WPF]["pct"] == 20.0


# The rules together --------------------------------------------------------------------------------------------

def test_in_a_toilet_one_blue_sheet_completes_flooring_screed_and_waterproofing():
    unit = {TF: _direct(40.0, found=["blue protective sheet over the tiles"])}
    apply_tile_rules(unit, wet_area=True)
    assert unit[TF]["pct"] == 100.0 and unit[SCREED]["pct"] == 100.0 and unit[WPF]["pct"] == 100.0


def test_a_dry_room_never_gets_waterproofing_from_tiles():
    unit = {VF: _direct(60.0, found=["large floor tiles"])}
    apply_tile_rules(unit, wet_area=False)
    assert unit[SCREED]["pct"] == 100.0 and WPF not in unit


def test_no_tile_evidence_changes_nothing():
    unit = {SCREED: _direct(40.0, found=["screed"]), WPF: _direct(0.0, found=[])}
    before = {k: dict(v) for k, v in unit.items()}
    apply_tile_rules(unit, wet_area=True)
    assert unit == before


def test_a_directly_seen_waterproofing_coat_means_the_screed_is_done_and_is_labelled_inferred():
    unit = {SCREED: _direct(40.0, found=["screed"]), WPF: _direct(30.0, found=["coating"], cap="w1")}
    apply_tile_rules(unit, wet_area=True)
    assert unit[SCREED]["pct"] == 100.0 and unit[SCREED]["detection"] == "inferred"
    assert unit[SCREED]["inferred_from"] == WPF and unit[SCREED]["evidence_ids"] == ["w1"]
    assert unit[SCREED]["direct_pct"] == 40.0


def test_a_verified_tiles_reading_on_the_screed_is_shown_as_inferred_with_its_photos():
    from app.services.construction_progress_providers.surface_verifiers import IND_TILES
    unit = {SCREED: _direct(100.0, found=[IND_TILES], cap="t1")}
    apply_tile_rules(unit, wet_area=False)
    assert unit[SCREED]["detection"] == "inferred" and unit[SCREED]["evidence_ids"] == ["t1"]
    assert unit[SCREED]["evidence"].startswith("Inferred from tiling")


def test_a_directly_seen_complete_screed_layer_stays_direct():
    unit = {SCREED: _direct(100.0, found=["levelled cement-sand screed layer"], cap="s1")}
    apply_tile_rules(unit, wet_area=False)
    assert unit[SCREED]["detection"] == "direct"


def test_adhesive_only_dado_does_not_make_waterproofing_done():
    unit = {"flat.toilet_utility_dado_15": _direct(13.0, found=["tile adhesive on toilet wall"])}
    apply_tile_rules(unit, wet_area=True)
    assert WPF not in unit


# -- 4. whole pipeline, stubbed vision call ----------------------------------------------------------------------

def _item(pct, found, conf=90.0):
    return {"completion_pct": pct, "confidence_pct": conf, "evidence": "e", "explanation": "e",
            "indicators_found": list(found), "indicators_missing": [], "views": [], "evidence_class": "CONFIRMED_INSTALLED"}


def test_pipeline_applies_the_guide_rules_per_room():
    provider = VllmConstructionProgressProvider()
    per_capture = {
        "living": {VF: _item(40.0, ["blue protective sheet over finished tiles"]), SCREED: _item(10.0, ["screed rails"])},
        "bedroom": {VF: _item(40.0, ["loose plastic sheet", "large floor tiles"]), SCREED: _item(10.0, ["screed rails"])},
        "toilet": {TF: _item(45.0, ["floor tiles laid", "tile joints"])},
        "balcony": {WPF: _item(25.0, ["tiles laid on balcony floor"]), SCREED: _item(0.0, ["bare slab"])},
    }

    async def fake(capture, activities, **_):
        return per_capture[capture.capture_id]

    provider._assess_capture = fake  # type: ignore[method-assign]
    rooms = (("living", "Living Room"), ("bedroom", "Bedroom-1"), ("toilet", "Toilet"), ("balcony", "Balcony"))
    caps = [CaptureRef(capture_id=k, pin_id=k, room_name=n, flat_name="Flat 1", captured_at=None, image_url="x") for k, n in rooms]
    result = asyncio.run(provider.assess_floor_progress(
        floor_id="f", activities=CORE_ACTIVITIES, captures=caps, as_of=datetime.now(timezone.utc),
        flat_room_rosters={"Flat 1": [n for _, n in rooms]},
    ))
    acts = {r.room_name: {a.activity_id: a for a in r.activities} for fp in result.flat_progress for r in fp.rooms}

    assert acts["Living Room"][VF].completion_pct == 100.0          # blue protective sheet: flooring completed
    assert acts["Living Room"][SCREED].completion_pct == 100.0      # ...and the screed beneath it
    assert acts["Bedroom-1"][VF].completion_pct == 40.0             # a loose plastic sheet proves nothing
    assert acts["Bedroom-1"][SCREED].completion_pct == 100.0        # but tiles are laid, so the screed is done
    assert acts["Toilet"][SCREED].completion_pct == 100.0 and acts["Toilet"][WPF].completion_pct == 100.0
    assert acts["Toilet"][TF].completion_pct == 45.0                # the tiling itself stays as read
    assert acts["Balcony"][WPF].completion_pct == 100.0 and acts["Balcony"][SCREED].completion_pct == 100.0
    assert WPF not in acts["Living Room"] and WPF not in acts["Bedroom-1"]
    assert acts["Living Room"][SCREED].detection_type == "inferred"


def _floor_card(per_capture, rooms, roster_extra=()):
    provider = VllmConstructionProgressProvider()

    async def fake(capture, activities, **_):
        return per_capture[capture.capture_id]

    provider._assess_capture = fake  # type: ignore[method-assign]
    caps = [CaptureRef(capture_id=k, pin_id=k, room_name=n, flat_name="Flat 1", captured_at=None, image_url="x") for k, n in rooms]
    result = asyncio.run(provider.assess_floor_progress(
        floor_id="f", activities=CORE_ACTIVITIES, captures=caps, as_of=datetime.now(timezone.utc),
        flat_room_rosters={"Flat 1": [n for _, n in rooms] + list(roster_extra)},
    ))
    return {a.activity.activity_id: a for a in result.activities}


def test_floor_screed_reads_100_when_tiling_is_seen_anywhere_on_the_floor():
    per_capture = {
        "living": {VF: _item(40.0, ["floor tiles laid"]), SCREED: _item(10.0, ["screed rails"])},
        "bedroom": {SCREED: _item(10.0, ["screed rails"])},
    }
    cards = _floor_card(per_capture, (("living", "Living Room"), ("bedroom", "Bedroom-1")), roster_extra=("Kitchen",))
    assert cards[SCREED].completion_pct == 100.0 and cards[SCREED].status == "completed"


def test_floor_screed_is_not_forced_to_100_without_tiling():
    per_capture = {
        "living": {SCREED: _item(40.0, ["screed rails"])},
        "bedroom": {SCREED: _item(10.0, ["screed rails"])},
    }
    cards = _floor_card(per_capture, (("living", "Living Room"), ("bedroom", "Bedroom-1")))
    assert cards[SCREED].completion_pct < 100.0


# ---- waterproofing verified from tiles is shown as inferred from tiling ----
def test_waterproofing_seen_as_tiles_is_labelled_inferred_with_photos():
    from app.services.construction_progress_providers import sequence_inference as seq
    from app.services.construction_progress_providers import surface_verifiers as svv
    unit = {
        "flat.waterproofing_8": {"pct": 100.0, "conf": 80.0, "detection": "direct", "indicators_found": [svv.IND_TILES],
                                  "evidence_ids": ["capA"], "capture_id": "capA", "views": ["floor"]},
    }
    assert seq.apply_wet_area_tiling_rule(unit) is True
    wp_entry = unit["flat.waterproofing_8"]
    assert wp_entry["detection"] == seq.DETECTION_INFERRED and wp_entry["pct"] == 100.0
    assert wp_entry["evidence_ids"] == ["capA"] and "tiling" in wp_entry["evidence"].lower()


def test_a_directly_seen_coat_stays_direct():
    from app.services.construction_progress_providers import sequence_inference as seq
    from app.services.construction_progress_providers import surface_verifiers as svv
    unit = {"flat.waterproofing_8": {"pct": 100.0, "conf": 80.0, "detection": "direct", "indicators_found": [svv.IND_COAT]}}
    assert seq.apply_wet_area_tiling_rule(unit) is False
    assert unit["flat.waterproofing_8"]["detection"] == "direct"
