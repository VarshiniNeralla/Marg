"""Project-specific visual assessment rules: one Gypsum / Punning activity, false ceiling N/A, tiling-implies
waterproofing / screed, and the visual cues (blue protective sheet, workers, conduits, temporary shutters...)
being present in what the vision model is told."""
import asyncio
import copy

import pytest
from datetime import datetime, timezone

from app.services.construction_progress_providers import CORE_ACTIVITIES
from app.services.construction_progress_providers import activity_rules as ar
from app.services.construction_progress_providers.activities import (
    ALL_ACTIVITIES,
    CORE_COMMON_ACTIVITIES,
    CORE_FLAT_ACTIVITIES,
    CORE_IDS,
    NOT_APPLICABLE_IDS,
    RETIRED_HEADLINE_IDS,
    SCORING_ACTIVITIES,
    activities_as_dicts,
)
from app.services.construction_progress_providers.base import CaptureRef
from app.services.construction_progress_providers.vllm_provider import (
    VllmConstructionProgressProvider,
    _merge_components_per_unit,
    passes_proof_gate,
)
from app.services.construction_progress_service import (
    _is_legacy_activity_set,
    hide_retired_activities,
    recompute_flat_finishing_pcts,
)

MERGED = "flat.core_punning"
WALL_P = "flat.wall_punning_4"
CEIL_P = "flat.ceiling_punning_2"
GYPSUM = "flat.gypsum_41"
FCB = "flat.false_ceiling_boxing_24"


def _entry(pct, conf=60.0, cap="c"):
    return {"pct": pct, "conf": conf, "capture_id": cap, "evidence": "e"}


# -- 3. Gypsum / Punning is ONE activity ------------------------------------------------------------------

def test_gypsum_and_punning_are_one_activity_everywhere():
    flat_names = [a.name for a in CORE_FLAT_ACTIVITIES]
    common_names = [a.name for a in CORE_COMMON_ACTIVITIES]
    assert flat_names.count("Gypsum / Punning Works") == 1 and common_names.count("Gypsum / Punning Works") == 1
    assert not any(n in ("Punning Works", "Gypsum Works") for n in flat_names + common_names)
    assert GYPSUM not in CORE_IDS  # never a separate headline row
    rows = activities_as_dicts()
    assert [r["name"] for r in rows if r["core"] and "unning" in r["name"] or r["core"] and "ypsum" in r["name"]] == [
        "Gypsum / Punning Works", "Gypsum / Punning Works",
    ]


def test_merged_activity_keeps_its_old_id_so_history_lines_up():
    assert MERGED in CORE_IDS
    core = next(a for a in CORE_FLAT_ACTIVITIES if a.activity_id == MERGED)
    assert set(core.components) == {CEIL_P, WALL_P, GYPSUM}


def test_gypsum_and_wall_punning_are_alternatives_not_averaged():
    # A wall finished in gypsum (wall punning not used) must not be dragged down by the unused method.
    unit = ("Flat 1", "Living Room")
    best = {unit: {WALL_P: _entry(0.0), GYPSUM: _entry(80.0, cap="g"), CEIL_P: _entry(100.0, cap="c")}}
    _merge_components_per_unit(best, CORE_FLAT_ACTIVITIES)
    assert best[unit][MERGED]["pct"] == 90.0  # mean(best wall finish 80, ceiling 100)
    # And the other way round.
    best = {unit: {WALL_P: _entry(60.0), GYPSUM: _entry(0.0), CEIL_P: _entry(100.0)}}
    _merge_components_per_unit(best, CORE_FLAT_ACTIVITIES)
    assert best[unit][MERGED]["pct"] == 80.0
    # Gypsum alone, no ceiling reading.
    best = {unit: {GYPSUM: _entry(70.0)}}
    _merge_components_per_unit(best, CORE_FLAT_ACTIVITIES)
    assert best[unit][MERGED]["pct"] == 70.0
    assert set(best[unit]) == {MERGED}


def test_wall_finish_visual_cues_are_in_the_rules():
    for aid in (WALL_P, GYPSUM):
        rule = ar.RULES[aid]
        text = " ".join(rule.objects_to_find + rule.started_indicators + rule.complete_indicators).lower()
        assert "white" in text and "smooth" in text and "worker" in text
    # The proof gate accepts the combined activity's primary evidence.
    assert passes_proof_gate(WALL_P, 100.0, ["white smooth uniformly finished walls"])
    assert passes_proof_gate(GYPSUM, 40.0, ["workers applying gypsum"])


# -- 10. False ceiling is Not Applicable ------------------------------------------------------------------

def test_false_ceiling_is_not_applicable_and_never_scored_or_listed():
    assert FCB in NOT_APPLICABLE_IDS and "common.false_ceiling_works_2" in NOT_APPLICABLE_IDS
    assert not NOT_APPLICABLE_IDS & CORE_IDS
    assert not any("false ceiling" in a.name.lower() for a in CORE_ACTIVITIES)
    assert not NOT_APPLICABLE_IDS & {a.activity_id for a in SCORING_ACTIVITIES}
    # Old snapshots stay readable: the ids still exist in the legacy catalogue, flagged non-core.
    legacy_rows = {r["activityId"]: r for r in activities_as_dicts()}
    assert FCB in {a.activity_id for a in ALL_ACTIVITIES} and legacy_rows[FCB]["core"] is False


def test_the_model_is_never_asked_about_false_ceiling():
    provider = VllmConstructionProgressProvider()
    asked: dict[str, list[str]] = {}

    async def fake(capture, activities, **_):
        asked[capture.capture_id] = [a.activity_id for a in activities]
        return {}

    provider._assess_capture = fake  # type: ignore[method-assign]
    caps = [
        CaptureRef(capture_id="t", pin_id="t", room_name="Toilet", flat_name="Flat 1", captured_at=None, image_url="x"),
        CaptureRef(capture_id="l", pin_id="l", room_name="Lobby", flat_name="Common Area", captured_at=None, image_url="x"),
    ]
    asyncio.run(provider.assess_floor_progress(
        floor_id="f", activities=CORE_ACTIVITIES, captures=caps, as_of=datetime.now(timezone.utc),
        flat_room_rosters={"Flat 1": ["Toilet"], "Common Area": ["Lobby"]},
    ))
    for ids in asked.values():
        assert not NOT_APPLICABLE_IDS & set(ids)


def _room(room_name, *acts):
    return {"roomName": room_name, "capturesCount": 1, "pinNumbers": [1], "activities": list(acts)}


def _act(aid, pct, name=None):
    return {"activityId": aid, "activityName": name or aid, "completionPct": pct, "confidencePct": 70.0,
            "assessmentStatus": "completed" if pct >= 100 else "in_progress", "status": "in_progress"}


def test_not_applicable_activity_cannot_lower_or_pad_the_percentage():
    from app.services.construction_progress_providers.progress_aggregation import room_metrics

    base = [_act("flat.floor_screed_1", 100.0), _act("flat.paint_40", 100.0)]
    with_na = base + [_act(FCB, 0.0, "False Ceiling Boxing")]
    ids = ["flat.floor_screed_1", "flat.paint_40"]  # applicable ids never include N/A
    assert room_metrics(_room("Living Room", *base), ids)["progressPct"] == 100.0
    assert room_metrics(_room("Living Room", *with_na), ids)["progressPct"] == 100.0


def test_old_snapshot_with_false_ceiling_and_gypsum_rows_is_still_current_catalogue():
    flats = [{"flatName": "Flat 1", "roomsRequired": 1, "rooms": [
        _room("Living Room", _act("flat.floor_screed_1", 100.0), _act(FCB, 0.0), _act(GYPSUM, 50.0), _act(MERGED, 60.0)),
    ]}]
    assert RETIRED_HEADLINE_IDS >= {FCB, GYPSUM}
    assert not _is_legacy_activity_set(flats)
    assert _is_legacy_activity_set([{"rooms": [_room("X", _act("flat.something_unknown_99", 1.0))]}])
    before = copy.deepcopy(flats)
    recompute_flat_finishing_pcts(flats, None)
    room = flats[0]["rooms"][0]
    n_applicable = room["applicableActivities"]
    # Counted from the current catalogue only: N/A and the merged-away gypsum row add nothing.
    expected = (100.0 + 60.0) / n_applicable
    assert abs(room["progressPct"] - round(expected, 1)) < 0.11
    # Recompute did not delete stored rows.
    assert [a["activityId"] for a in room["activities"]] == [a["activityId"] for a in before[0]["rooms"][0]["activities"]]


def test_presentation_hides_false_ceiling_and_duplicate_gypsum_but_not_stored_data():
    stored = {
        "activities": [_act(FCB, 0.0), _act("flat.paint_40", 10.0)],
        "flatProgress": [{"flatName": "Flat 1", "rooms": [
            _room("Living Room", _act(MERGED, 60.0, "Punning Works"), _act(GYPSUM, 50.0), _act(FCB, 0.0)),
            _room("Bedroom", _act(GYPSUM, 40.0)),  # no merged row there: keep the stored gypsum value
        ]}],
    }
    shown = hide_retired_activities(copy.deepcopy(stored))
    assert [a["activityId"] for a in shown["activities"]] == ["flat.paint_40"]
    living, bedroom = shown["flatProgress"][0]["rooms"]
    assert [a["activityId"] for a in living["activities"]] == [MERGED]
    assert living["activities"][0]["activityName"] == "Gypsum / Punning Works"
    assert [a["activityId"] for a in bedroom["activities"]] == [GYPSUM]
    assert len(stored["flatProgress"][0]["rooms"][0]["activities"]) == 3  # original untouched


# -- 5. Waterproofing assumed from tiling; 1/2/7 screed + flooring + blue sheet ---------------------------

def _infer(unit):
    from app.services.construction_progress_providers.sequence_inference import apply_sequence_inference

    apply_sequence_inference(unit)
    return unit


def _direct(pct):
    return {"pct": pct, "conf": 80.0, "capture_id": "c", "evidence_ids": ["c"], "evidence": "e",
            "detection": "direct", "views": []}


def test_completed_toilet_tiling_means_waterproofing_completed():
    unit = _infer({"flat.toilet_utility_balcony_flooring_14": _direct(100.0)})
    assert unit["flat.waterproofing_8"]["pct"] == 100.0
    assert unit["flat.waterproofing_8"]["detection"] == "inferred"
    # Concealed coating that was read low is raised, with the direct reading kept.
    unit = _infer({"flat.toilet_utility_balcony_flooring_14": _direct(100.0), "flat.waterproofing_8": _direct(0.0)})
    assert unit["flat.waterproofing_8"]["pct"] == 100.0 and unit["flat.waterproofing_8"]["direct_pct"] == 0.0


def test_completed_toilet_wall_tiling_also_implies_waterproofing():
    unit = _infer({"flat.toilet_utility_dado_15": _direct(100.0)})
    assert unit["flat.waterproofing_8"]["pct"] == 100.0


def test_waterproofing_is_not_invented_without_tiling_evidence():
    assert "flat.waterproofing_8" not in _infer({"flat.paint_40": _direct(100.0)})
    # Tiling at 0% proves nothing.
    assert "flat.waterproofing_8" not in _infer({"flat.toilet_utility_balcony_flooring_14": _direct(0.0)})


def test_floor_tiling_credits_the_screed_beneath_it():
    unit = _infer({"flat.vitrified_flooring_16": _direct(60.0)})
    assert unit["flat.floor_screed_1"]["pct"] == 60.0 and unit["flat.floor_screed_1"]["detection"] == "inferred"


def test_blue_protective_sheet_counts_as_proof_for_screed_and_flooring():
    for aid in ("flat.floor_screed_1", "flat.toilet_utility_balcony_flooring_14", "flat.vitrified_flooring_16"):
        assert passes_proof_gate(aid, 100.0, ["blue protective sheet covering the floor"]), aid
        rule = ar.RULES[aid]
        assert "blue protective sheet" in " ".join(rule.objects_to_find + rule.complete_indicators).lower(), aid


def test_dependency_graph_is_still_valid_and_acyclic():
    assert ar.validate_rules() == []


# -- remaining visual cues reach the prompt text ----------------------------------------------------------

def _rendered(aid):
    return ar.render_rule_block(aid).lower()


def test_visual_cues_are_rendered_for_the_model():
    assert "tiling" in _rendered("flat.floor_screed_1") and "blue" in _rendered("flat.floor_screed_1")
    assert "conduit" in _rendered("flat.mep_ceiling_services_plumbing_fire_gas_3")
    assert "concealment alone" in " ".join(ar.RULES["flat.mep_ceiling_services_plumbing_fire_gas_3"].insufficient_evidence).lower()
    assert "tiling" in _rendered("flat.waterproofing_8")
    assert "floor drains" in " ".join(ar.RULES["flat.waterproofing_8"].objects_to_find)
    assert "grout" in " ".join(ar.RULES["flat.toilet_utility_dado_15"].objects_to_find).lower()
    assert "grout" in " ".join(ar.RULES["flat.vitrified_flooring_16"].objects_to_find).lower()
    assert "head" in " ".join(ar.RULES["flat.internal_door_frames_18"].complete_indicators).lower()
    assert "plywood" in " ".join(ar.RULES["flat.main_door_shutter_fixing_temporary_21"].objects_to_find).lower()
    assert "plywood" in " ".join(ar.RULES["flat.internal_door_shutter_fixing_with_hardware_22"].objects_to_find).lower()


def test_visual_criteria_text_carries_the_project_rules():
    from app.services.construction_progress_providers.visual_criteria import VISUAL_CRITERIA as vc

    assert "BLUE PROTECTIVE SHEET" in vc["flat.floor_screed_1"]
    assert "PROJECT RULE" in vc["flat.waterproofing_8"] and "balcony" in vc["flat.waterproofing_8"].lower()
    assert "BLUE PROTECTIVE SHEET" in vc["flat.vitrified_flooring_16"]
    assert "BLUE PROTECTIVE SHEET" in vc["flat.toilet_utility_balcony_flooring_14"]
    assert "ONE" in vc[WALL_P] and "ONE" in vc[GYPSUM]
    assert "concealment alone" in vc["flat.mep_ceiling_services_plumbing_fire_gas_3"].lower()
    assert "jambs" in vc["flat.internal_door_frames_18"]


# -- full assessment pipeline (stubbed vision call) -------------------------------------------------------

def _e(pct, conf=70.0):
    return {"completion_pct": pct, "confidence_pct": conf, "evidence": f"{pct}"}


def test_pipeline_gypsum_room_toilet_dado_and_no_false_ceiling_in_the_report():
    provider = VllmConstructionProgressProvider()
    per_capture = {
        # Living room finished in gypsum (wall punning not used) with a punned ceiling, tiles under blue sheet.
        "living": {GYPSUM: _e(80.0), CEIL_P: _e(100.0), "flat.vitrified_flooring_16": _e(100.0)},
        # Toilet: wall tiling (dado) completed, nothing said about waterproofing (it is hidden).
        "toilet": {"flat.toilet_utility_dado_15": _e(100.0)},
    }

    async def fake(capture, activities, **_):
        return per_capture[capture.capture_id]

    provider._assess_capture = fake  # type: ignore[method-assign]
    caps = [
        CaptureRef(capture_id="living", pin_id="living", room_name="Living Room", flat_name="Flat 1", captured_at=None, image_url="x"),
        CaptureRef(capture_id="toilet", pin_id="toilet", room_name="Toilet", flat_name="Flat 1", captured_at=None, image_url="x"),
    ]
    result = asyncio.run(provider.assess_floor_progress(
        floor_id="f", activities=CORE_ACTIVITIES, captures=caps, as_of=datetime.now(timezone.utc),
        flat_room_rosters={"Flat 1": ["Living Room", "Toilet"]},
    ))
    living = next(r for fp in result.flat_progress for r in fp.rooms if r.room_name == "Living Room")
    toilet = next(r for fp in result.flat_progress for r in fp.rooms if r.room_name == "Toilet")
    by = {a.activity_id: a for a in living.activities}
    assert by[MERGED].completion_pct == 90.0               # mean(gypsum 80, ceiling 100): one activity, one number
    assert by["flat.floor_screed_1"].completion_pct == 100.0  # tiles/blue sheet credit the screed beneath
    t = {a.activity_id: a for a in toilet.activities}
    assert t["flat.waterproofing_8"].completion_pct == 100.0   # project rule: bathroom tiling done => waterproofing done
    # One Gypsum / Punning row, no false ceiling, no standalone Gypsum row anywhere in the report.
    for room in (living, toilet):
        ids = [a.activity_id for a in room.activities]
        assert len(ids) == len(set(ids))
        assert GYPSUM not in ids and not NOT_APPLICABLE_IDS & set(ids)
    assert not NOT_APPLICABLE_IDS & {a.activity.activity_id for a in result.activities}
    assert {a.activity_name for r in (living, toilet) for a in r.activities if a.activity_id == MERGED} <= {"Gypsum / Punning Works"}


# -- the full per-activity visual guide reaches the prompt ------------------------------------------------

_GUIDE_CUES = {
    "flat.floor_screed_1": ("blue protective sheet", "tiling", "rails removed"),
    "flat.mep_ceiling_services_plumbing_fire_gas_3": ("below the ceiling slab", "conduit", "outlet", "concealment alone"),
    "flat.wall_punning_4": ("white", "smooth", "worker", "putty", "bare block"),
    "flat.waterproofing_8": ("tiling", "drain"),
    "flat.toilet_utility_balcony_flooring_14": ("blue protective sheet", "slope"),
    "flat.toilet_utility_dado_15": ("grout", "adhesive"),
    "flat.vitrified_flooring_16": ("blue protective sheet", "grout", "plastic sheets", "unidentifiable"),
    "flat.internal_door_frames_18": ("jamb", "grout", "anchoring"),
    "flat.main_door_shutter_fixing_temporary_21": ("temporary", "plywood"),
    "flat.internal_door_shutter_fixing_with_hardware_22": ("hardware", "misaligned"),
    "flat.windows_43": ("upvc", "protective plastic film", "gasket"),
    "flat.railing_42": ("stainless", "barricade", "anchor"),
    "flat.electrical_wiring_23": ("chase", "conduit"),
    "flat.putty_39": ("first coat", "second coat"),
    "flat.paint_40": ("roller", "cut-in", "primer"),
}


@pytest.mark.parametrize("aid", sorted(_GUIDE_CUES))
def test_activity_guide_cues_survive_prompt_trimming(aid):
    text = _rendered(aid)
    missing = [c for c in _GUIDE_CUES[aid] if c not in text]
    assert not missing, f"{aid} lost cues in the rendered block: {missing}"
