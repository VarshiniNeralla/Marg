"""Screed rules (punning, tiles, blue sheet), floor-level screed, rooms that nobody marked, and not-seen activity rows."""
from __future__ import annotations

from types import SimpleNamespace

from app.services.construction_progress_providers.sequence_inference import (
    SCREED_ID,
    VITRIFIED_ID,
    apply_screed_punning_rule,
    apply_tile_rules,
    screed_inferred_from_tiling,
)
from app.services.construction_progress_service import (
    drop_unmarked_heatmap_rooms,
    marked_room_bases,
    not_seen_activity_doc,
    prune_rosters_to_marked,
    resolved_pin_locations,
)
from app.services.room_map_service import _COMMON_AREA_FLAT

WALL = "flat.wall_punning_4"


def _entry(pct, conf=80.0, found=()):
    return {"pct": pct, "conf": conf, "status": "x", "detection": "direct", "indicators_found": list(found), "evidence_ids": ["c1"], "capture_id": "c1"}


def test_finished_punning_means_screed_is_done():
    unit = {WALL: _entry(100.0), SCREED_ID: _entry(10.0)}
    assert apply_screed_punning_rule(unit) is True
    assert unit[SCREED_ID]["pct"] == 100.0 and unit[SCREED_ID]["detection"] == "inferred"
    assert unit[SCREED_ID]["inferred_from"] == WALL


def test_partial_punning_does_not_complete_screed():
    unit = {WALL: _entry(60.0), SCREED_ID: _entry(10.0)}
    assert apply_screed_punning_rule(unit) is False
    assert unit[SCREED_ID]["pct"] == 10.0


def test_vitrified_flooring_done_means_screed_done():
    unit = {VITRIFIED_ID: _entry(100.0)}
    apply_tile_rules(unit, wet_area=False)
    assert unit[SCREED_ID]["pct"] == 100.0


def test_a_blue_sheet_anywhere_on_the_floor_makes_the_floor_screed_done():
    inferred = {"detection": "inferred", "inferred_from": VITRIFIED_ID, "pct": 100.0}
    assert screed_inferred_from_tiling([_entry(20.0), inferred]) is True
    assert screed_inferred_from_tiling([_entry(20.0), _entry(30.0)]) is False
    assert screed_inferred_from_tiling([]) is False


def test_screed_credited_from_punning_does_not_by_itself_set_the_floor_card():
    from_punning = {"detection": "inferred", "inferred_from": WALL, "pct": 100.0}
    assert screed_inferred_from_tiling([from_punning]) is False


# -- rooms nobody marked ------------------------------------------------------------------------------------

def _cap(flat, room):
    return SimpleNamespace(flat_name=flat, room_name=room)


def test_resolved_pin_locations_use_the_human_label():
    pin = {"x": 10.0, "y": 10.0, "flatName": "Flat 01", "roomName": "Master Bedroom", "reviewedFlatName": "Flat 01", "reviewedRoomName": "Master Bedroom"}
    locs = resolved_pin_locations([pin], [])
    assert {"flatName": "Flat 01", "roomName": "Master Bedroom"} in locs


def test_rooms_without_a_point_are_left_out_of_the_roster():
    rosters = {"Flat 01": ["Master Bedroom", "Kitchen", "Drawing Room", "Lobby"], "Flat D1": ["Kitchen"]}
    bases = marked_room_bases([{"flatName": "Flat 01", "roomName": "Master Bedroom"}, {"flatName": "Flat 01", "roomName": "Kitchen"}], [])
    flats, common = prune_rosters_to_marked(rosters, ["Flat 01", "Flat D1"], [], bases)
    assert rosters == {"Flat 01": ["Master Bedroom", "Kitchen"]}
    assert flats == ["Flat 01"] and common == []


def test_a_room_with_a_capture_is_kept_even_without_a_point_label():
    rosters = {"Flat 01": ["Master Bedroom", "Store"]}
    bases = marked_room_bases([{"flatName": "Flat 01", "roomName": "Master Bedroom"}], [_cap("Flat 01", "Store")])
    prune_rosters_to_marked(rosters, ["Flat 01"], [], bases)
    assert rosters["Flat 01"] == ["Master Bedroom", "Store"]


def test_common_area_keeps_only_marked_rooms():
    bases = marked_room_bases([{"flatName": _COMMON_AREA_FLAT, "roomName": "Corridor"}, {"flatName": "Flat 01", "roomName": "Kitchen"}], [])
    rosters = {"Flat 01": ["Kitchen"]}
    _, common = prune_rosters_to_marked(rosters, ["Flat 01"], ["Corridor", "Staircase"], bases)
    assert common == ["Corridor"]


def test_nothing_is_pruned_when_there_are_no_points_at_all():
    rosters = {"Flat 01": ["Kitchen", "Lobby"]}
    flats, common = prune_rosters_to_marked(rosters, ["Flat 01"], ["Corridor"], {})
    assert rosters == {"Flat 01": ["Kitchen", "Lobby"]} and flats == ["Flat 01"] and common == ["Corridor"]


def test_heatmap_drops_unmarked_rooms_but_keeps_captured_ones():
    heat = [
        {"flatName": "Flat 01", "roomName": "Kitchen", "capturesCount": 0},
        {"flatName": "Flat 01", "roomName": "Lobby", "capturesCount": 0},
        {"flatName": "Flat 01", "roomName": "Store", "capturesCount": 2},
        {"flatName": "Flat D1", "roomName": "Kitchen", "capturesCount": 0},
    ]
    bases = marked_room_bases([{"flatName": "Flat 01", "roomName": "Kitchen"}], [])
    kept = drop_unmarked_heatmap_rooms(heat, bases)
    assert [(r["flatName"], r["roomName"]) for r in kept] == [("Flat 01", "Kitchen"), ("Flat 01", "Store")]


def test_not_seen_row_is_unknown_not_zero():
    doc = not_seen_activity_doc("flat.windows_43", "Windows")
    assert doc["status"] == "not_assessed" and doc["assessmentStatus"] == "unable_to_determine"
    assert doc["evidenceCaptureIds"] == [] and "Not seen" in doc["explanation"]
