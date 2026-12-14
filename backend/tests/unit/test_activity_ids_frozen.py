"""T6 — activity IDs are frozen literals, not regenerated from enumerate(slug)."""
from __future__ import annotations

from app.services.construction_progress_providers.activities import (
    ALL_ACTIVITIES,
    FROZEN_ALL_IDS,
    FROZEN_COMMON_IDS,
    FROZEN_FLAT_IDS,
    ActivityDef,
    _build,
    activities_as_dicts,
)


def test_all_activities_count_is_56():
    assert len(ALL_ACTIVITIES) == 56
    assert len(FROZEN_FLAT_IDS) == 44
    assert len(FROZEN_COMMON_IDS) == 12
    assert len(FROZEN_ALL_IDS) == 56


def test_activity_id_set_matches_frozen_all_ids():
    assert {a.activity_id for a in ALL_ACTIVITIES} == FROZEN_ALL_IDS


def test_ids_come_from_frozen_tuples_not_enumerate_slug():
    """IDs are zip'd from FROZEN_* literals — appending must not renumber existing ones."""
    flat = [a for a in ALL_ACTIVITIES if a.section == "flat"]
    common = [a for a in ALL_ACTIVITIES if a.section == "common"]
    assert tuple(a.activity_id for a in flat) == FROZEN_FLAT_IDS
    assert tuple(a.activity_id for a in common) == FROZEN_COMMON_IDS

    # Historic suffixes stay tied to the frozen table, not list length / position drift.
    assert FROZEN_FLAT_IDS[25] == "flat.putty_1st_coat_25"
    assert FROZEN_FLAT_IDS[37] == "flat.final_coat_paint_37"
    assert FROZEN_COMMON_IDS[9] == "common.painting_2nd_coat_9"
    # Appended in the scope/proof release, never renumbering what was there.
    assert FROZEN_FLAT_IDS[38] == "flat.deep_cleaning_38"
    assert FROZEN_FLAT_IDS[39:] == (
        "flat.putty_39", "flat.paint_40", "flat.gypsum_41", "flat.railing_42", "flat.windows_43",
    )
    assert FROZEN_COMMON_IDS[10:] == ("common.putty_10", "common.paint_11")

    # Simulate appending a new activity: existing frozen IDs are unchanged.
    extended_ids = FROZEN_FLAT_IDS + ("flat.new_activity_99",)
    extended_names = [a.name for a in flat] + ["New Activity"]
    rebuilt = _build("flat", extended_names, extended_ids)
    assert [a.activity_id for a in rebuilt[:-1]] == list(FROZEN_FLAT_IDS)
    assert rebuilt[-1].activity_id == "flat.new_activity_99"
    assert isinstance(rebuilt[-1], ActivityDef)


def test_activities_as_dicts_keeps_core_keys():
    rows = activities_as_dicts()
    assert len(rows) == 58  # 56 catalogue ids + 2 merged core activities (Service Lines is no longer recorded)
    for row in rows:
        assert "activityId" in row
        assert "name" in row
        assert "section" in row
        assert "sequenceIndex" in row
