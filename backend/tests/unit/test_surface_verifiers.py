"""Second look for shutters, dado, flooring, screed and punning: score, words and photos all come from the checks."""

import asyncio

import pytest

from app.services.construction_progress_providers import surface_verifiers as sv
from app.services.construction_progress_providers import vllm_provider as vp
from app.services.construction_progress_providers.activities import SCORING_ACTIVITIES
from app.services.construction_progress_providers.activity_rules import PROOF_INDICATORS


# --- helpers ---------------------------------------------------------------------------------------------
def doors(*classes, hinges="yes"):
    return {"doorways": [{"where": "w", "class": c, "hinges_or_gap_visible": hinges} for c in classes]}


def walls(*pairs):
    return {"walls": [{"where": "w", "class": c, "tiles_reach": r} for c, r in pairs]}


def floors(cls, share="100", key="tiled_share"):
    return {"floors": [{"where": "f", "class": cls, key: share}]}


def surfaces(*pairs):
    return {"surfaces": [{"where": "w", "class": c, "plastered_share": s} for c, s in pairs]}


def entry(pct=69.0, views=("wall_180",)):
    return {
        "completion_pct": pct, "confidence_pct": 90, "evidence": "model words", "explanation": "x",
        "indicators_found": ["shutter", "leaf", "hinge"], "indicators_missing": [], "views": list(views),
        "evidence_class": "", "state": "in_progress", "present": "yes", "gate": "",
    }


# --- share answers -----------------------------------------------------------------------------------------
@pytest.mark.parametrize("raw,want", [
    ("51-75", 63.0), ("100", 100.0), ("0", 0.0), (40, 40.0), ("about", None), (None, None), ("full", 100.0),
    ("30-50", 40.0), ("76-99", 88.0), (True, None),
])
def test_share_pct(raw, want):
    assert sv.share_pct(raw) == want


def test_junk_answers_are_ignored():
    assert sv.items_of(None, sv.SHUTTERS) == []
    assert sv.items_of({"doorways": ["x", {"class": "weird"}]}, sv.SHUTTERS) == []
    assert sv.items_of({"doorways": [{"class": "Leaf Fitted"}]}, sv.SHUTTERS)[0].cls == "leaf_fitted"


# --- Door Shutters -----------------------------------------------------------------------------------------
def test_open_frames_only_score_zero_with_no_photos():
    v = sv.evaluate_shutters([("wall_0", doors("open_frame", "open_frame")), ("wall_180", doors("leaning_or_stacked"))])
    assert v.pct == 0.0 and v.confirmed_views == [] and v.absent_seen


def test_a_leaf_without_hinges_or_gap_is_not_believed():
    v = sv.evaluate_shutters([("wall_0", doors("leaf_fitted", hinges="no"))])
    assert v.pct is None


def test_shutter_percent_is_leaves_over_doorways_and_only_leaf_views_are_evidence():
    v = sv.evaluate_shutters([("wall_0", doors("leaf_fitted", "open_frame")), ("wall_90", doors("open_frame")), ("wall_180", doors("leaf_fitted"))])
    assert v.pct == pytest.approx(50.0) and v.confirmed_views == ["wall_0", "wall_180"]


def test_every_doorway_fitted_is_complete():
    v = sv.evaluate_shutters([("wall_0", doors("leaf_fitted", "leaf_fitted"))])
    assert v.pct == 100.0


def test_unclear_doorways_are_left_out_not_counted_as_zero():
    v = sv.evaluate_shutters([("wall_0", doors("leaf_fitted", "unclear"))])
    assert v.pct == 100.0
    assert sv.evaluate_shutters([("wall_0", doors("unclear"))]).pct is None


# --- Toilet Dado -------------------------------------------------------------------------------------------
def test_four_full_height_walls_are_complete():
    v = sv.evaluate_dado([(f"wall_{a}", walls(("tiled_full", "just below door head"))) for a in (0, 90, 180, 270)])
    assert v.pct == 100.0 and len(v.confirmed_views) == 4


def test_full_height_on_too_few_walls_is_not_100():
    v = sv.evaluate_dado([("wall_0", walls(("tiled_full", "ceiling"))), ("wall_90", walls(("tiled_full", "ceiling")))])
    assert v.pct == sv.FULL_CAP_WITHOUT_ENOUGH


def test_tiles_that_stop_low_are_partial_even_if_called_full():
    v = sv.evaluate_dado([(f"wall_{a}", walls(("tiled_full", "waist"))) for a in (0, 90, 180)])
    assert v.pct == 55.0


def test_adhesive_only_and_bare_walls():
    assert sv.evaluate_dado([("wall_0", walls(("adhesive_only", "floor")))]).pct == 13.0
    v = sv.evaluate_dado([("wall_0", walls(("bare", "none"))), ("wall_90", walls(("bare", "none")))])
    assert v.pct == 0.0 and v.absent_seen and v.confirmed_views == []


def test_mixed_walls_average_and_keep_only_tiled_views():
    v = sv.evaluate_dado([("wall_0", walls(("tiled_full", "ceiling"))), ("wall_90", walls(("bare", "none"))), ("wall_180", walls(("tiled_full", "ceiling")))])
    assert v.pct == pytest.approx(66.7, abs=0.1) and v.confirmed_views == ["wall_0", "wall_180"]


# --- Flooring ----------------------------------------------------------------------------------------------
def test_blue_sheet_floor_is_complete_and_flagged():
    v = sv.evaluate_floor([("floor", floors("blue_sheet"))])
    assert v.pct == 100.0 and v.floor_state == "blue_sheet" and v.indicators == [sv.IND_SHEET]


def test_partly_tiled_floor_uses_the_share():
    v = sv.evaluate_floor([("floor", floors("being_laid", "26-50"))])
    assert v.pct == 38.0 and v.floor_state == "tiles"
    assert sv.evaluate_floor([("floor", floors("tiles_laid", "76-99"))]).pct == 88.0


def test_bare_screed_or_stored_tiles_are_zero_and_unclear_is_unknown():
    for cls in ("bare_screed", "waterproof_coat", "stored_material"):
        v = sv.evaluate_floor([("floor", floors(cls, "0"))])
        assert v.pct == 0.0 and v.confirmed_views == []
    assert sv.evaluate_floor([("floor", floors("unclear"))]).pct is None


# --- Screed ------------------------------------------------------------------------------------------------
def test_screed_layer_uses_its_share_and_is_direct():
    v = sv.evaluate_screed([("floor", floors("screed_layer", "51-75", key="screed_share"))])
    assert v.pct == 63.0 and v.floor_state == "" and v.indicators == ["levelled cement-sand screed layer"]


@pytest.mark.parametrize("cls,state,phrase", [
    ("tiles_laid", "tiles", sv.IND_TILES), ("being_laid", "tiles", sv.IND_TILES),
    ("blue_sheet", "blue_sheet", sv.IND_SHEET), ("waterproof_coat", "coat", sv.IND_COAT),
])
def test_tiles_sheet_or_coat_mean_screed_done(cls, state, phrase):
    v = sv.evaluate_screed([("floor", floors(cls, "0", key="screed_share"))])
    assert v.pct == 100.0 and v.floor_state == state and v.indicators == [phrase]


def test_bare_slab_is_zero_and_hidden_floor_is_unknown():
    v = sv.evaluate_screed([("floor", floors("bare_slab", "0", key="screed_share"))])
    assert v.pct == 0.0 and v.absent_seen
    assert sv.evaluate_screed([("floor", floors("stored_material", "0", key="screed_share"))]).pct is None


# --- Gypsum Punning ----------------------------------------------------------------------------------------
def test_four_plastered_walls_are_complete_and_paint_counts_as_plastered():
    v = sv.evaluate_punning([(f"wall_{a}", surfaces(("plastered", "100"))) for a in (0, 90, 180)] + [("wall_270", surfaces(("putty_or_paint", "100")))], walls=True)
    assert v.pct == 100.0 and len(v.confirmed_views) == 4


def test_one_bare_wall_lowers_the_score_and_is_not_evidence():
    v = sv.evaluate_punning([("wall_0", surfaces(("plastered", "100"))), ("wall_90", surfaces(("bare_masonry", "0"))),
                             ("wall_180", surfaces(("plastered", "100"))), ("wall_270", surfaces(("plastered", "100")))], walls=True)
    assert v.pct == 75.0 and "wall_90" not in v.confirmed_views


def test_white_cladding_and_unclear_walls_are_not_scored():
    v = sv.evaluate_punning([("wall_0", surfaces(("cladding_or_boards", "0"))), ("wall_90", surfaces(("unclear", "0")))], walls=True)
    assert v.pct is None


def test_two_clear_walls_cannot_reach_100():
    v = sv.evaluate_punning([("wall_0", surfaces(("plastered", "100"))), ("wall_90", surfaces(("plastered", "100")))], walls=True)
    assert v.pct == sv.FULL_CAP_WITHOUT_ENOUGH


def test_ceiling_is_judged_alone_and_bare_ceiling_is_zero():
    assert sv.evaluate_punning([("ceiling", surfaces(("plastered", "100")))], walls=False).pct == 100.0
    v = sv.evaluate_punning([("ceiling", surfaces(("bare_masonry", "0")))], walls=False)
    assert v.pct == 0.0 and v.absent_seen


# --- applying a verdict ------------------------------------------------------------------------------------
def test_zero_reading_is_left_alone():
    e = entry(pct=0.0)
    assert sv.apply_verdict(e, sv.Verdict(50.0), sv.SHUTTERS) == e


def test_failed_check_or_nothing_clear_is_unknown():
    for v in (sv.Verdict(None, verified=False), sv.Verdict(None)):
        out = sv.apply_verdict(entry(), v, sv.SHUTTERS)
        assert out["completion_pct"] is None and out["views"] == [] and out["state"] == "unable_to_determine"


def test_zero_verdict_clears_words_and_photos():
    out = sv.apply_verdict(entry(), sv.evaluate_shutters([("wall_180", doors("open_frame"))]), sv.SHUTTERS)
    assert out["completion_pct"] == 0.0 and out["views"] == [] and out["indicators_found"] == []
    assert out["evidence"] == sv.NOT_CONFIRMED_TEXT[sv.SHUTTERS] and out["state"] == "not_started"


def test_positive_verdict_replaces_score_words_indicators_and_views_together():
    v = sv.evaluate_punning([("wall_0", surfaces(("plastered", "100"))), ("wall_90", surfaces(("bare_masonry", "0"))),
                             ("wall_180", surfaces(("plastered", "100")))], walls=True)
    out = sv.apply_verdict(entry(pct=100.0, views=("wall_0", "wall_90", "wall_180", "wall_270")), v, sv.PUNNING_WALLS)
    assert out["completion_pct"] == pytest.approx(66.7, abs=0.1) and out["state"] == "in_progress"
    assert out["views"] == ["wall_0", "wall_180"]
    assert "2 of 3" in out["evidence"] and out["evidence"] == out["explanation"]
    assert out["indicators_found"] == ["plaster layer on walls"]


# --- the provider runs the checks --------------------------------------------------------------------------
class _View:
    def __init__(self, name):
        self.name, self.surface, self.yaw_deg = name, "walls", 0.0


class _Cap:
    capture_id = "cap1"


ALL_VIEWS = ["wall_0", "wall_90", "wall_180", "wall_270", "ceiling", "floor"]


def _provider(reply_for):
    p = vp.VllmConstructionProgressProvider.__new__(vp.VllmConstructionProgressProvider)
    p._model = "m"
    p._calls = []

    async def fake(payload, *, log_label, usage_out=None):
        p._calls.append(log_label)
        return reply_for(log_label)

    p._chat_completion = fake
    return p


def _verify(p, parsed, names=ALL_VIEWS):
    return asyncio.run(p._verify_surfaces(_Cap(), parsed, [(_View(n), b"jpg") for n in names]))


def test_provider_open_frames_remove_the_false_shutter_reading_and_its_photo():
    p = _provider(lambda label: doors("open_frame"))
    parsed = {
        "flat.main_door_shutter_fixing_temporary_21": entry(100.0),
        "flat.internal_door_shutter_fixing_with_hardware_22": entry(38.0),
    }
    out = _verify(p, parsed)
    for aid in parsed:
        assert out[aid]["completion_pct"] == 0.0 and out[aid]["views"] == []
    assert len(p._calls) == 4           # one check shared by both shutter activities, all four walls looked at


def test_provider_checks_every_wall_not_only_the_cited_one_and_shares_one_check_for_wall_activities():
    p = _provider(lambda label: surfaces(("bare_masonry", "0")) if "wall_90" in label else surfaces(("plastered", "100")))
    parsed = {"flat.wall_punning_4": entry(100.0, views=("wall_0",)), "flat.gypsum_41": entry(100.0, views=("wall_0",))}
    out = _verify(p, parsed)
    assert len(p._calls) == 4
    assert out["flat.wall_punning_4"]["completion_pct"] == 75.0
    assert out["flat.gypsum_41"]["views"] == ["wall_0", "wall_180", "wall_270"]


def test_provider_floor_and_screed_look_only_at_the_floor_view_and_ceiling_only_at_the_ceiling():
    def reply(label):
        if "floor" in label:
            return floors("tiles_laid", "100", key="tiled_share")
        return surfaces(("plastered", "100"))
    p = _provider(reply)
    parsed = {"flat.vitrified_flooring_16": entry(63.0, views=("floor",)), "flat.ceiling_punning_2": entry(63.0, views=("ceiling",))}
    out = _verify(p, parsed)
    assert sorted(c.split("check=")[-1] for c in p._calls) == ["ceiling", "floor"]
    assert out["flat.vitrified_flooring_16"]["completion_pct"] == 100.0
    assert out["flat.ceiling_punning_2"]["completion_pct"] == 100.0


def test_provider_screed_on_tiles_is_complete_and_marked_so_the_rule_can_label_it_inferred():
    p = _provider(lambda label: floors("tiles_laid", "0", key="screed_share"))
    out = _verify(p, {"flat.floor_screed_1": entry(38.0, views=("floor",))})
    e = out["flat.floor_screed_1"]
    assert e["completion_pct"] == 100.0 and e["indicators_found"] == [sv.IND_TILES] and e["views"] == ["floor"]


def test_provider_failed_calls_leave_the_reading_unknown_and_missing_view_too():
    def boom(label):
        raise RuntimeError("down")
    out = _verify(_provider(boom), {"flat.toilet_utility_dado_15": entry(100.0)})
    assert out["flat.toilet_utility_dado_15"]["completion_pct"] is None
    out2 = _verify(_provider(lambda l: {}), {"flat.floor_screed_1": entry(63.0)}, names=["wall_0"])
    assert out2["flat.floor_screed_1"]["completion_pct"] is None


def test_provider_leaves_zero_readings_and_other_activities_alone_without_calling_the_model():
    p = _provider(lambda label: {})
    parsed = {"flat.floor_screed_1": entry(0.0), "flat.windows_43": entry(63.0)}
    out = _verify(p, parsed)
    assert out == parsed and p._calls == []


# --- rules around the checks -------------------------------------------------------------------------------
def test_main_entrance_shutter_only_applies_in_the_drawing_room():
    act = next(a for a in SCORING_ACTIVITIES if a.activity_id == "flat.main_door_shutter_fixing_temporary_21")
    assert vp._activity_applies_to_room(act, "Drawing")
    for room in ("Puja", "Living / Dining", "Master Bedroom", "Kitchen", "M. Toilet"):
        assert not vp._activity_applies_to_room(act, room)
    internal = next(a for a in SCORING_ACTIVITIES if a.activity_id == "flat.internal_door_shutter_fixing_with_hardware_22")
    assert vp._activity_applies_to_room(internal, "Puja")


def test_loose_proof_words_are_gone():
    for aid, gone in {
        "flat.internal_door_shutter_fixing_with_hardware_22": ("panel", "slab", "flush", "temporary", "handle", "bolt"),
        "flat.main_door_shutter_fixing_temporary_21": ("panel", "slab", "bolt", "lock"),
        "flat.toilet_utility_dado_15": ("dado", "joint", "adhesive"),
        "flat.vitrified_flooring_16": ("joint", "alignment", "threshold", "bedding", "skirting"),
        "flat.toilet_utility_balcony_flooring_14": ("joint", "slope", "bedding", "adhesive"),
        "flat.wall_punning_4": ("grey", "cement", "worker"),
    }.items():
        for word in gone:
            assert word not in PROOF_INDICATORS[aid], (aid, word)


# ---- zoomed confirm of claimed door leaves ----

def _doorways(*specs):
    return {"doorways": [{"class": c, "hinges_or_gap_visible": "yes", "box": b} for c, b in specs]}


def test_leaf_claims_lists_only_fitted_leaves_with_their_boxes():
    raw = _doorways(("open_frame", [0, 0, 100, 100]), ("leaf_fitted", [100, 200, 300, 800]))
    claims = sv.leaf_claims(raw)
    assert [i for i, _ in claims] == [1]
    assert all(0.0 <= v <= 1.0 for v in claims[0][1])


def test_leaf_confirmed_needs_slab_and_hinges_and_not_empty():
    ok = {"door_slab_present": "yes", "hinges_or_edge_gap_visible": "yes", "just_an_empty_opening": "no"}
    assert sv.leaf_confirmed(ok)
    assert not sv.leaf_confirmed({**ok, "door_slab_present": "no"})
    assert not sv.leaf_confirmed({**ok, "hinges_or_edge_gap_visible": "no"})
    assert not sv.leaf_confirmed({**ok, "just_an_empty_opening": "yes"})
    assert not sv.leaf_confirmed(None)


def test_downgrade_leaves_changes_only_the_listed_doorways():
    raw = _doorways(("leaf_fitted", [0, 0, 100, 100]), ("leaf_fitted", [200, 0, 300, 100]))
    out = sv.downgrade_leaves(raw, {1: "open_frame"})
    assert [d["class"] for d in out["doorways"]] == ["leaf_fitted", "open_frame"]
    assert raw["doorways"][1]["class"] == "leaf_fitted"  # input untouched


def test_crop_window_stays_inside_the_picture_and_has_a_minimum_size():
    left, top, right, bottom = sv.crop_window([0.66, 0.45, 0.74, 0.64])
    assert 0.0 <= left < right <= 1.0 and 0.0 <= top < bottom <= 1.0
    assert right - left >= 0.3 - 1e-9 and bottom - top >= 0.3 - 1e-9


def test_crop_for_confirm_returns_a_jpeg_or_none():
    import cv2
    import numpy as np

    ok, buf = cv2.imencode(".jpg", np.full((400, 800, 3), 128, np.uint8))
    out = sv.crop_for_confirm(buf.tobytes(), [0.4, 0.4, 0.6, 0.8])
    assert out and out[:2] == b"\xff\xd8"
    assert sv.crop_for_confirm(b"not an image", [0.4, 0.4, 0.6, 0.8]) is None


# ---- covered floors and one count per physical doorway ----

def test_a_covered_floor_is_unknown_not_zero_for_floor_and_screed():
    assert sv.evaluate_floor([("floor", floors("covered"))]).pct is None
    assert sv.evaluate_screed([("floor", floors("covered", key="screed_share"))]).pct is None


def test_a_covered_part_does_not_pull_down_a_tiled_part():
    got = sv.evaluate_floor([("floor", {"floors": [
        {"class": "covered"}, {"class": "tiles_laid", "tiled_share": "100"}]})])
    assert got.pct == 100.0


def _door(view_cls, box, hinges="yes"):
    return {"class": view_cls, "hinges_or_gap_visible": hinges, "box": box}


def test_the_same_doorway_seen_in_two_neighbouring_views_counts_once():
    # wall_0's right edge and wall_90's left edge are the same compass direction (about 45 degrees).
    a = {"doorways": [_door("open_frame", [900, 100, 1000, 900])]}
    b = {"doorways": [_door("leaf_fitted", [0, 100, 120, 900])]}
    got = sv.evaluate_shutters([("wall_0", a), ("wall_90", b)])
    assert got.pct == 100.0
    assert "1 of 1" in got.summary


def test_different_doorways_are_not_merged():
    a = {"doorways": [_door("leaf_fitted", [100, 100, 300, 900]), _door("open_frame", [600, 100, 800, 900])]}
    got = sv.evaluate_shutters([("wall_0", a)])
    assert got.pct == 50.0


def test_tiny_boxes_are_not_doorways():
    a = {"doorways": [_door("open_frame", [100, 400, 200, 500]), _door("leaf_fitted", [600, 100, 800, 900])]}
    got = sv.evaluate_shutters([("wall_0", a)])
    assert got.pct == 100.0


def test_readings_without_a_box_still_count():
    got = sv.evaluate_shutters([("wall_0", doors("leaf_fitted", "open_frame"))])
    assert got.pct == 50.0


# ---- waterproofing of wet areas ----

def wp(cls, upturn="unsure"):
    return {"floors": [{"where": "f", "class": cls, "upturn_visible": upturn}]}


@pytest.mark.parametrize("cls,state,ind", [
    ("tiles_laid", "tiles", sv.IND_TILES), ("being_laid", "tiles", sv.IND_TILES), ("blue_sheet", "blue_sheet", sv.IND_SHEET),
    ("ponding_test", "coat", sv.IND_COAT),
])
def test_tiles_sheet_or_a_water_test_mean_waterproofing_done(cls, state, ind):
    v = sv.evaluate_waterproof([("floor", wp(cls))])
    assert v.pct == 100.0 and v.floor_state == state and v.indicators == [ind] and v.confirmed_views == ["floor"]


def test_a_coat_is_judged_on_its_own():
    assert sv.evaluate_waterproof([("floor", wp("coat_complete", "yes"))]).pct == 100.0
    assert sv.evaluate_waterproof([("floor", wp("coat_complete", "no"))]).pct == 88.0   # upturn missing
    assert sv.evaluate_waterproof([("floor", wp("coat_floor_only"))]).pct == 63.0
    assert sv.evaluate_waterproof([("floor", wp("primer_or_slurry_only"))]).pct == 13.0


def test_bare_screed_is_zero_and_covered_or_stored_is_unknown():
    v = sv.evaluate_waterproof([("floor", wp("bare_screed"))])
    assert v.pct == 0.0 and v.absent_seen and v.confirmed_views == []
    assert sv.evaluate_waterproof([("floor", wp("covered"))]).pct is None
    assert sv.evaluate_waterproof([("floor", wp("stored_material"))]).pct is None
    assert sv.evaluate_waterproof([("floor", None)]).verified is False


def test_waterproofing_is_checked_with_the_floor_view_only():
    assert sv.KIND_BY_ACTIVITY["flat.waterproofing_8"] == sv.WATERPROOF
    assert sv.evaluate(sv.WATERPROOF, [("floor", wp("tiles_laid"))]).pct == 100.0


@pytest.mark.parametrize("room,applies", [
    ("Toilet", True), ("M. Toilet", True), ("Toilet-04", True), ("Master Toilet", True), ("Bathroom", True), ("WC", True),
    ("Balcony", True), ("Balcony (Bedroom-4 side)", True), ("Sit-out", True), ("Sitout", True), ("Utility", True),
    ("Wash Area", True), ("Kitchen", False), ("Bedroom-2", False), ("Drawing", False), ("Common Area", False),
])
def test_waterproofing_applies_to_every_wet_room_and_nothing_else(room, applies):
    from app.services.construction_progress_providers.activities import _ALL_BY_ID
    assert vp._activity_applies_to_room(_ALL_BY_ID["flat.waterproofing_8"], room) is applies
