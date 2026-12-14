"""Only flats someone marked on the floor plan are shown; labels the room map read off the drawing are not."""
from __future__ import annotations

from app.services.construction_progress_providers.progress_aggregation import COMMON_AREA_NAME
from app.services.construction_progress_service import drop_unmarked_flats, marked_flat_names


def _flat(name, captured=0):
    return {"flatName": name, "rooms": [{"roomName": "Living", "capturesCount": captured}]}


def _pin(flat, room="Living", x=10.0, y=10.0):
    return {"flatName": flat, "roomName": room, "x": x, "y": y, "reviewedFlatName": flat, "reviewedRoomName": room}


def test_marked_flat_names_uses_labelled_points():
    names = marked_flat_names([_pin("Flat 01"), _pin("Flat 02")], [])
    assert "Flat 01" in names and "Flat 02" in names


def test_marked_flat_names_skips_points_without_a_location():
    assert marked_flat_names([{"x": "bad", "y": None}], []) == []


def test_unmarked_flats_with_no_photos_are_dropped():
    flats = [_flat("Flat 01"), _flat("Flat D1"), _flat("Flat D1a"), _flat("Flat SD5")]
    removed = drop_unmarked_flats(flats, ["Flat 01"], [])
    assert removed == 3
    assert [f["flatName"] for f in flats] == ["Flat 01"]


def test_marked_flat_without_photos_is_kept():
    flats = [_flat("Flat 03"), _flat("Flat D1")]
    drop_unmarked_flats(flats, ["Flat 03"], [])
    assert [f["flatName"] for f in flats] == ["Flat 03"]


def test_flat_with_a_photographed_room_is_never_hidden_when_others_are_marked():
    flats = [_flat("Flat D1", captured=2), _flat("Flat SD5")]
    drop_unmarked_flats(flats, ["Flat 01"], [])
    assert [f["flatName"] for f in flats] == ["Flat D1"]


def test_common_area_is_kept():
    flats = [_flat(COMMON_AREA_NAME), _flat("Flat SD5")]
    drop_unmarked_flats(flats, ["Flat 01"], [])
    assert [f["flatName"] for f in flats] == [COMMON_AREA_NAME]


def test_captured_pin_in_a_flat_keeps_it():
    flats = [_flat("Flat 05"), _flat("Flat SD5")]
    assert drop_unmarked_flats(flats, [], [{"flatName": "Flat 05"}]) == 1


def test_nothing_is_hidden_when_no_point_information_exists():
    flats = [_flat("Flat 01"), _flat("Flat D1")]
    assert drop_unmarked_flats(flats, [], []) == 0
    assert len(flats) == 2
