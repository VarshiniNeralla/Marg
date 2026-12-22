"""Windows need glazing for 100%, a bare cutout is not proof, and an empty door frame is a scored 0% (not a missing row)."""
from app.services.construction_progress_providers import activity_rules as ar
from app.services.construction_progress_providers.activities import CORE_FLAT_ACTIVITIES
from app.services.construction_progress_providers.vllm_provider import (
    WINDOW_FRAME_ONLY_CAP,
    _merge_components_per_unit,
    cap_unglazed_windows,
    parse_assessment_items,
    passes_proof_gate,
)

WIN = "flat.windows_43"
MAIN = "flat.main_door_shutter_fixing_temporary_21"
INTERNAL = "flat.internal_door_shutter_fixing_with_hardware_22"


def parse(aid, **fields):
    item = {"activity_id": aid, "present": "yes", "state": "completed", "confidence": "high",
            "evidence_class": "CONFIRMED_INSTALLED", "indicators_found": [], "explanation": "x"}
    item.update(fields)
    return parse_assessment_items({"assessments": [item]}, valid_ids={aid}).get(aid)


# -- windows: what counts as proof -------------------------------------------------------------------------

def test_a_bare_opening_or_a_sealed_gap_is_not_proof_of_a_window():
    for entry in ("window opening", "window", "sealant", "pu foam", "handle", "lock", "sliding track"):
        assert not passes_proof_gate(WIN, 40.0, [entry]), entry


def test_a_frame_or_glazing_is_proof_of_a_window():
    for entry in ("window frame", "upvc frame", "glass pane", "glazed shutter", "aluminium sliding frame"):
        assert passes_proof_gate(WIN, 40.0, [entry]), entry


def test_a_negated_frame_is_not_proof():
    assert not passes_proof_gate(WIN, 40.0, ["no window frame"])


# -- windows: glazing is needed for 100% -------------------------------------------------------------------

def test_frame_only_is_capped_below_completed():
    assert cap_unglazed_windows(WIN, 100.0, ["window frame"]) == WINDOW_FRAME_ONLY_CAP
    assert cap_unglazed_windows(WIN, 100.0, ["window frame", "no glazing"]) == WINDOW_FRAME_ONLY_CAP


def test_frame_with_glazing_keeps_its_score():
    assert cap_unglazed_windows(WIN, 100.0, ["window frame", "glazing"]) == 100.0
    assert cap_unglazed_windows(WIN, 100.0, ["aluminium frame", "glass pane"]) == 100.0


def test_protective_film_does_not_lower_a_window_it_hides_the_glass_not_removes_it():
    assert cap_unglazed_windows(WIN, 100.0, ["window frame", "protective film"]) == 100.0


def test_the_cap_only_lowers_and_only_for_windows():
    assert cap_unglazed_windows(WIN, 30.0, ["window frame"]) == 30.0
    assert cap_unglazed_windows(WIN, None, []) is None
    assert cap_unglazed_windows(MAIN, 100.0, ["plywood shutter"]) == 100.0


def test_parsed_frame_only_window_is_not_completed():
    out = parse(WIN, indicators_found=["window frame"])
    assert out["completion_pct"] == WINDOW_FRAME_ONLY_CAP
    assert out["state"] == "in_progress"


def test_parsed_glazed_window_can_be_completed():
    out = parse(WIN, indicators_found=["window frame", "glazing"])
    assert out["completion_pct"] == 100.0 and out["state"] == "completed"


def test_parsed_bare_cutout_is_a_scored_zero():
    out = parse(WIN, state="not_started", present="no", evidence_class="RELATED_INFRASTRUCTURE_ONLY",
                indicators_found=[])
    assert out["completion_pct"] == 0.0 and out["gate"] == ""


# -- door shutters: an empty frame is 0, not a missing row ---------------------------------------------------

def test_empty_door_frame_is_kept_as_zero_percent():
    for aid in (MAIN, INTERNAL):
        out = parse(aid, state="not_started", present="no", evidence_class="RELATED_INFRASTRUCTURE_ONLY",
                    indicators_found=["empty door frame"])
        assert out is not None and out["completion_pct"] == 0.0, aid


def test_cannot_tell_is_still_unknown_so_the_prompt_must_not_steer_empty_frames_there():
    out = parse(MAIN, state="not_started", present="no", evidence_class="INSUFFICIENT_STAGE_EVIDENCE")
    assert out["completion_pct"] is None   # dropped: this is what the prompt now tells the model NOT to answer for an empty frame


def test_a_zero_shutter_still_produces_a_door_shutters_row():
    unit = ("Flat 1", "Bedroom")
    best = {unit: {
        MAIN: {"pct": 0.0, "conf": 90.0, "capture_id": "c", "evidence": "empty frame"},
        INTERNAL: {"pct": 0.0, "conf": 90.0, "capture_id": "c", "evidence": "empty frame"},
    }}
    _merge_components_per_unit(best, CORE_FLAT_ACTIVITIES)
    assert best[unit]["flat.core_door_shutters_temporary"]["pct"] == 0.0


# -- what the model is told ----------------------------------------------------------------------------------

def test_shutter_prompt_says_empty_frame_is_a_confident_zero():
    for aid in (MAIN, INTERNAL):
        block = ar.render_rule_block(aid)
        assert "Absent rule:" in block
        assert "Do NOT answer unable_to_determine" in block
        assert "RELATED_INFRASTRUCTURE_ONLY" in block
        assert "confident 0%" in block


def test_window_prompt_requires_glazing_and_scores_a_cutout_zero():
    block = ar.render_rule_block(WIN)
    assert "AND glazing" in block
    assert "at most 50%" in block
    assert "bare window opening (cutout)" in block
    assert "never completed" in block


def test_window_proof_line_no_longer_leads_with_the_opening():
    block = ar.render_rule_block(WIN)
    proof = next(ln for ln in block.splitlines() if "Proof needed" in ln)
    assert "window," not in proof and "sealant" not in proof and "handle" not in proof
    assert "frame" in proof and "glazing" in proof
