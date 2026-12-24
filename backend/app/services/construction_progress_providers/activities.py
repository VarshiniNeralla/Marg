"""
Finishing-activity catalogue for AI Construction Progress Monitoring.

Two layers live here:

  CORE catalogue (what a new analysis scores and what the UI shows): 14 flat activities and
  4 common-area activities (CORE_FLAT_ACTIVITIES / CORE_COMMON_ACTIVITIES). Gypsum and Punning are
  ONE merged activity ("Gypsum Punning Works", flat.core_punning); Service Lines and Door Shutters
  are also merged headline activities computed from `components`. False Ceiling is Not Applicable
  for the whole project (NOT_APPLICABLE_IDS): never scored, counted or shown as pending.

  Frozen id tables (FROZEN_FLAT_IDS / FROZEN_COMMON_IDS, 56 ids): the full historical id space.
  They name the scoring-level components of the merged core activities and let older stored
  snapshots, reviews and the scope diff still be read. They are NOT what a new analysis asks about.

Both the mock provider and the frontend (GET /construction-progress/activities) read from here, so
there is no second copy to keep in sync. `sequence_index` is the real on-site construction order.

Activity IDs are FROZEN literals. Never renumber or regenerate from list index - add new ids at
the end without renaming any existing one, or stored snapshots orphan.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from app.services.construction_progress_providers.visual_criteria import VISUAL_CRITERIA


@dataclass(frozen=True)
class ActivityDef:
    activity_id: str
    name: str
    section: str  # "flat" | "common"
    sequence_index: int
    observability: str = "observable"  # observable | concealed | document_only
    surface_group: str = "walls"  # ceiling|walls|floor|openings|fixtures|cleanliness
    applicable_rooms: frozenset[str] = frozenset()  # empty = all rooms
    visual_criteria: str = ""
    confusable_with: tuple[str, ...] = ()
    weight: float = 1.0
    # Rooms where this activity is never scored (applicable_rooms is a whitelist,
    # this is the blacklist - e.g. vitrified flooring is not a toilet activity).
    excluded_rooms: frozenset[str] = frozenset()
    # Core-catalog only: the scoring-level activity ids this headline activity is
    # computed from (empty = scored directly under its own id).
    components: tuple[str, ...] = ()
    # Core-catalog only: components that are ALTERNATIVE ways of doing the same job (e.g. gypsum
    # or punning on a wall). Only the best-evidenced one counts; the others are not averaged in.
    best_of: tuple[str, ...] = ()


# ── Frozen ID tables - do not renumber ──────────────────────────────────────
# The complete historical id space (44 flat + 12 common). Only a subset is in the core catalogue
# (see _CORE_FLAT_SPEC / _CORE_COMMON_SPEC below); the rest is kept so old snapshots stay readable.
# Exact set asserted by tests/unit/test_activity_ids_frozen.py

FROZEN_FLAT_IDS: tuple[str, ...] = (
    "flat.corecutting_for_services_0",
    "flat.floor_screed_1",
    "flat.ceiling_punning_2",
    "flat.mep_ceiling_services_plumbing_fire_gas_3",
    "flat.wall_punning_4",
    "flat.main_door_frame_5",
    "flat.false_ceiling_framing_6",
    "flat.plumbing_pvc_waterline_7",
    "flat.waterproofing_8",
    "flat.toilet_door_frame_9",
    "flat.plumbing_diverter_flush_valve_fixing_10",
    "flat.ventilator_fixing_11",
    "flat.ledge_wall_12",
    "flat.ms_railing_for_utility_13",
    "flat.toilet_utility_balcony_flooring_14",
    "flat.toilet_utility_dado_15",
    "flat.vitrified_flooring_16",
    "flat.toilet_sitout_balcony_copings_17",
    "flat.internal_door_frames_18",
    "flat.kitchen_bracket_fixing_granite_fixing_dado_19",
    "flat.window_w3a_utility_door_sld_fixing_20",
    "flat.main_door_shutter_fixing_temporary_21",
    "flat.internal_door_shutter_fixing_with_hardware_22",
    "flat.electrical_wiring_23",
    "flat.false_ceiling_boxing_24",
    "flat.putty_1st_coat_25",
    "flat.putty_2nd_coat_26",
    "flat.primer_1st_coat_paint_27",
    "flat.false_ceiling_in_toilets_sitouts_utilities_28",
    "flat.normal_cleaning_29",
    "flat.toilet_grouting_30",
    "flat.modular_switches_sockets_signal_booster_fixing_31",
    "flat.fa_fixing_32",
    "flat.gas_meter_fixing_33",
    "flat.cp_fixtures_sanitary_fixtures_34",
    "flat.balcony_glass_railing_35",
    "flat.main_door_internal_door_polishing_36",
    "flat.final_coat_paint_37",
    "flat.deep_cleaning_38",
    # Appended later: single coat-agnostic putty and paint (these replaced the 1st/2nd coat and
    # primer ids above), plus gypsum, railing and windows. Never renumber the ids above.
    "flat.putty_39",
    "flat.paint_40",
    "flat.gypsum_41",
    "flat.railing_42",
    "flat.windows_43",
)

FROZEN_COMMON_IDS: tuple[str, ...] = (
    "common.mep_works_fire_fighting_electrical_0",
    "common.wall_punning_works_1",
    "common.false_ceiling_works_2",
    "common.corridor_flooring_3",
    "common.putty_1st_coat_4",
    "common.putty_2nd_coat_5",
    "common.primer_1st_coat_paint_6",
    "common.fire_doors_shaft_doors_7",
    "common.staircase_flooring_8",
    "common.painting_2nd_coat_9",
    "common.putty_10",
    "common.paint_11",
)

FROZEN_ALL_IDS: frozenset[str] = frozenset(FROZEN_FLAT_IDS) | frozenset(FROZEN_COMMON_IDS)

_FLAT_ACTIVITY_NAMES = [
    "Corecutting for Services",
    "Floor Screed",
    "Ceiling Punning",
    "MEP Ceiling Services (Plumbing, Fire, Gas)",
    "Wall Punning",
    "Main Door Frame",
    "False Ceiling Framing",
    "Plumbing (PVC & Waterline)",
    "Waterproofing",
    "Toilet Door Frame",
    "Plumbing Diverter & Flush Valve Fixing",
    "Ventilator Fixing",
    "Ledge Wall",
    "MS Railing for Utility",
    "Toilet, Utility & Balcony Flooring",
    "Toilet & Utility Dado",
    "Vitrified Flooring",
    "Toilet, Sitout & Balcony Copings",
    "Internal Door Frames",
    "Kitchen Bracket Fixing, Granite Fixing & Dado",
    "Window W3A, Utility Door & SLD Fixing",
    "Main Door Shutter Fixing (Temporary)",
    "Internal Door Shutter Fixing with Hardware",
    "Electrical Wiring",
    "False Ceiling Boxing",
    "Putty 1st Coat",
    "Putty 2nd Coat",
    "Primer & 1st Coat Paint",
    "False Ceiling in Toilets, Sitouts & Utilities",
    "Normal Cleaning",
    "Toilet Grouting",
    "Modular Switches & Sockets, Signal Booster Fixing",
    "FA Fixing",
    "Gas Meter Fixing",
    "CP Fixtures & Sanitary Fixtures",
    "Balcony Glass Railing",
    "Main Door & Internal Door Polishing",
    "Final Coat Paint",
    "Deep Cleaning",
    "Putty",
    "Paint",
    "Gypsum Works",
    "Railing",
    "Windows",
]

_COMMON_AREA_ACTIVITY_NAMES = [
    "MEP Works (Fire Fighting, Electrical)",
    "Wall Punning Works",
    "False Ceiling Works",
    "Corridor Flooring",
    "Putty 1st Coat",
    "Putty 2nd Coat",
    "Primer & 1st Coat Paint",
    "Fire Doors & Shaft Doors",
    "Staircase Flooring",
    "Painting 2nd Coat",
    "Putty",
    "Paint",
]

# Observability. Screed, service lines and waterproofing ARE visible while they are being done (before
# tiles / false ceiling cover them), so they are scored from photos. Once covered, the
# later-stage inference in precedence.py credits them from the finish that hides them.
_CONCEALED_IDS = frozenset({
    "flat.corecutting_for_services_0",
})

# Surface groups used by surface-group calls.
_SURFACE_BY_ID: dict[str, str] = {
    "flat.corecutting_for_services_0": "walls",
    "flat.floor_screed_1": "floor",
    "flat.ceiling_punning_2": "ceiling",
    "flat.mep_ceiling_services_plumbing_fire_gas_3": "ceiling",
    "flat.wall_punning_4": "walls",
    "flat.main_door_frame_5": "openings",
    "flat.false_ceiling_framing_6": "ceiling",
    "flat.plumbing_pvc_waterline_7": "walls",
    "flat.waterproofing_8": "floor",
    "flat.toilet_door_frame_9": "openings",
    "flat.plumbing_diverter_flush_valve_fixing_10": "fixtures",
    "flat.ventilator_fixing_11": "openings",
    "flat.ledge_wall_12": "walls",
    "flat.ms_railing_for_utility_13": "fixtures",
    "flat.toilet_utility_balcony_flooring_14": "floor",
    "flat.toilet_utility_dado_15": "walls",
    "flat.vitrified_flooring_16": "floor",
    "flat.toilet_sitout_balcony_copings_17": "walls",
    "flat.internal_door_frames_18": "openings",
    "flat.kitchen_bracket_fixing_granite_fixing_dado_19": "walls",
    "flat.window_w3a_utility_door_sld_fixing_20": "openings",
    "flat.main_door_shutter_fixing_temporary_21": "openings",
    "flat.internal_door_shutter_fixing_with_hardware_22": "openings",
    "flat.electrical_wiring_23": "walls",
    "flat.false_ceiling_boxing_24": "ceiling",
    "flat.putty_1st_coat_25": "walls",
    "flat.putty_2nd_coat_26": "walls",
    "flat.primer_1st_coat_paint_27": "walls",
    "flat.false_ceiling_in_toilets_sitouts_utilities_28": "ceiling",
    "flat.normal_cleaning_29": "cleanliness",
    "flat.toilet_grouting_30": "floor",
    "flat.modular_switches_sockets_signal_booster_fixing_31": "fixtures",
    "flat.fa_fixing_32": "fixtures",
    "flat.gas_meter_fixing_33": "fixtures",
    "flat.cp_fixtures_sanitary_fixtures_34": "fixtures",
    "flat.balcony_glass_railing_35": "fixtures",
    "flat.main_door_internal_door_polishing_36": "openings",
    "flat.final_coat_paint_37": "walls",
    "flat.deep_cleaning_38": "cleanliness",
    "flat.putty_39": "walls",
    "flat.paint_40": "walls",
    "flat.gypsum_41": "walls",
    "flat.railing_42": "fixtures",
    "flat.windows_43": "openings",
    "common.mep_works_fire_fighting_electrical_0": "ceiling",
    "common.wall_punning_works_1": "walls",
    "common.false_ceiling_works_2": "ceiling",
    "common.corridor_flooring_3": "floor",
    "common.putty_1st_coat_4": "walls",
    "common.putty_2nd_coat_5": "walls",
    "common.primer_1st_coat_paint_6": "walls",
    "common.fire_doors_shaft_doors_7": "openings",
    "common.staircase_flooring_8": "floor",
    "common.painting_2nd_coat_9": "walls",
    "common.putty_10": "walls",
    "common.paint_11": "walls",
}

# Room-type tokens derived from flat_finishing_rosters layouts.
_ROOMS_TOILET = frozenset({"toilet", "m. toilet", "toilet-1", "toilet-2", "toilet-3", "bathroom", "bath", "washroom", "wc"})
_ROOMS_KITCHEN = frozenset({"kitchen"})
_ROOMS_BALCONY = frozenset({"balcony", "sit-out", "sitout"})
_ROOMS_UTILITY = frozenset({"utility", "wash"})
_ROOMS_WET = _ROOMS_TOILET | _ROOMS_UTILITY | _ROOMS_BALCONY
_ROOMS_MAIN_ENTRANCE = frozenset({"drawing", "entrance", "foyer", "main entrance"})
# Common-area room tokens (matched via substring/token overlap in vllm_provider).
_ROOMS_CORRIDOR = frozenset({"corridor", "passage", "common passage", "common corridor"})
_ROOMS_STAIRCASE = frozenset({"staircase", "stair", "stairs", "stairwell"})
_ROOMS_LOBBY_SHAFT = frozenset({
    "lobby",
    "lift lobby",
    "entrance lobby",
    "common lobby",
    "shaft",
    "fire shaft",
    "electrical shaft",
    "duct",
    "corridor",
    "passage",
})

_APPLICABLE_BY_ID: dict[str, frozenset[str]] = {
    "flat.toilet_grouting_30": _ROOMS_TOILET,
    "flat.kitchen_bracket_fixing_granite_fixing_dado_19": _ROOMS_KITCHEN,
    "flat.balcony_glass_railing_35": _ROOMS_BALCONY,
    "flat.ms_railing_for_utility_13": _ROOMS_UTILITY,
    "flat.toilet_utility_dado_15": _ROOMS_TOILET,
    "flat.toilet_utility_balcony_flooring_14": _ROOMS_TOILET,
    # The main entrance is in the Drawing room (project answer); elsewhere that part of Door Shutters is "unknown", not 0.
    "flat.main_door_shutter_fixing_temporary_21": _ROOMS_MAIN_ENTRANCE,
    "flat.waterproofing_8": _ROOMS_WET,
    "flat.plumbing_pvc_waterline_7": _ROOMS_TOILET | _ROOMS_KITCHEN | _ROOMS_UTILITY,
    "flat.toilet_door_frame_9": _ROOMS_TOILET,
    "flat.plumbing_diverter_flush_valve_fixing_10": _ROOMS_TOILET,
    "flat.cp_fixtures_sanitary_fixtures_34": _ROOMS_TOILET,
    "flat.ventilator_fixing_11": _ROOMS_TOILET,
    "flat.toilet_sitout_balcony_copings_17": _ROOMS_WET,
    "flat.false_ceiling_in_toilets_sitouts_utilities_28": _ROOMS_WET,
    # Railing sits on open edges only (balcony and utility).
    "flat.railing_42": _ROOMS_BALCONY | _ROOMS_UTILITY,
    "common.corridor_flooring_3": _ROOMS_CORRIDOR,
    "common.staircase_flooring_8": _ROOMS_STAIRCASE,
    "common.fire_doors_shaft_doors_7": _ROOMS_LOBBY_SHAFT,
}

# Dry-room finish: toilets, utility and balconies get their own wet-area flooring.
_EXCLUDED_BY_ID: dict[str, frozenset[str]] = {
    "flat.vitrified_flooring_16": _ROOMS_WET,
}

_CONFUSABLE: dict[str, tuple[str, ...]] = {
    "flat.putty_1st_coat_25": ("flat.putty_2nd_coat_26",),
    "flat.putty_2nd_coat_26": ("flat.putty_1st_coat_25",),
    "flat.primer_1st_coat_paint_27": ("flat.final_coat_paint_37",),
    "flat.final_coat_paint_37": ("flat.primer_1st_coat_paint_27",),
    "flat.putty_39": ("flat.paint_40", "flat.gypsum_41"),
    "flat.paint_40": ("flat.putty_39",),
    "flat.gypsum_41": ("flat.putty_39", "flat.false_ceiling_boxing_24"),
    "flat.windows_43": ("flat.internal_door_frames_18",),
    "flat.railing_42": ("flat.balcony_glass_railing_35", "flat.ms_railing_for_utility_13"),
    "flat.normal_cleaning_29": ("flat.deep_cleaning_38",),
    "flat.deep_cleaning_38": ("flat.normal_cleaning_29",),
}


def _build(section: str, names: list[str], ids: tuple[str, ...]) -> list[ActivityDef]:
    if len(names) != len(ids):
        raise RuntimeError(f"{section} name/id length mismatch: {len(names)} vs {len(ids)}")
    out: list[ActivityDef] = []
    for i, (name, aid) in enumerate(zip(names, ids)):
        out.append(ActivityDef(
            activity_id=aid,
            name=name,
            section=section,
            sequence_index=i,
            observability="concealed" if aid in _CONCEALED_IDS else "observable",
            surface_group=_SURFACE_BY_ID.get(aid, "walls"),
            applicable_rooms=_APPLICABLE_BY_ID.get(aid, frozenset()),
            excluded_rooms=_EXCLUDED_BY_ID.get(aid, frozenset()),
            visual_criteria=VISUAL_CRITERIA.get(aid, ""),
            confusable_with=_CONFUSABLE.get(aid, ()),
            weight=1.0,
        ))
    return out


FLAT_ACTIVITIES: list[ActivityDef] = _build("flat", _FLAT_ACTIVITY_NAMES, FROZEN_FLAT_IDS)
COMMON_AREA_ACTIVITIES: list[ActivityDef] = _build("common", _COMMON_AREA_ACTIVITY_NAMES, FROZEN_COMMON_IDS)
ALL_ACTIVITIES: list[ActivityDef] = FLAT_ACTIVITIES + COMMON_AREA_ACTIVITIES
# Full historical catalogue (56 ids): kept so stored snapshots / reviews stay readable and so merged
# core activities can look up their components. It is NOT what a new analysis lists - see
# CORE_ACTIVITIES below.
_ALL_BY_ID: dict[str, ActivityDef] = {a.activity_id: a for a in ALL_ACTIVITIES}


# ── Core catalog: the activities the product actually tracks ────────────────
# The headline activities (14 flat + 4 common, site order). An id that already exists in the frozen
# tables is reused (so history lines up); a headline activity that merges several
# scoring-level ones (Service Lines, Gypsum Punning, Door Shutters) gets a new id and is computed
# from its `components`.

_CORE_PUNNING_CRITERIA = (
    "Gypsum Punning Works is ONE combined activity (never scored twice). It covers gypsum or "
    "cement/POP punning on WALLS (whichever is used is what counts) and punning on CEILINGS, scored "
    "as the average of the wall finish and the ceiling. Primary evidence: white, smooth, uniformly "
    "finished walls with even surfaces and no rough patches; workers applying gypsum or punning; "
    "assess how much of the room's wall area is covered."
)
_CORE_SERVICE_LINES_CRITERIA = (
    "Service Lines = ceiling MEP runs (plumbing, fire, gas) plus PVC/CPVC water supply "
    "lines in wet walls. Scored as the average of the components that are visible. "
    "Exposed pipes/conduits fixed with clamps in place count; pipe lying on the floor "
    "or unfixed material does not."
)
_CORE_DOOR_SHUTTERS_CRITERIA = (
    "Door Shutters = the main-entrance shutter and internal door shutters "
    "hung in their frames (temporary leaves acceptable). A shutter leaning against a "
    "wall, lying on the floor or still wrapped is NOT fixed (0%). A door frame that is in view "
    "with no leaf fitted in it (you can see straight through) is a clear 0%, not unknown."
)

# (activity_id, display name, component ids - empty = scored directly under its own id)
# 9 flat activities in site order. Gypsum and Punning are ONE activity (best-of wall punning and
# gypsum, plus ceiling punning); false ceiling is Not Applicable and not listed. Putty and Paint are
# single coat-agnostic activities that replaced 1st/2nd coat putty and Primer & 1st Coat Paint (those
# ids stay only in the frozen id tables).
_CORE_FLAT_SPEC: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("flat.floor_screed_1", "Screed Works", ()),
    ("flat.core_punning", "Gypsum Punning Works", ("flat.ceiling_punning_2", "flat.wall_punning_4", "flat.gypsum_41")),
    ("flat.waterproofing_8", "Waterproofing Works", ()),
    ("flat.toilet_utility_balcony_flooring_14", "Toilet Flooring Works", ()),
    ("flat.toilet_utility_dado_15", "Toilet Dado Works", ()),
    ("flat.vitrified_flooring_16", "Vitrified Flooring Works", ()),
    ("flat.internal_door_frames_18", "Internal Door Frames", ()),
    (
        "flat.core_door_shutters_temporary", "Door Shutters",
        (
            "flat.main_door_shutter_fixing_temporary_21",
            "flat.internal_door_shutter_fixing_with_hardware_22",
        ),
    ),
    ("flat.windows_43", "Windows", ()),
)

# Common areas only have the one activity that is recorded in a corridor / lobby.
_CORE_COMMON_SPEC: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("common.wall_punning_works_1", "Gypsum Punning Works", ()),
)

# Alternatives inside a merged activity: gypsum and wall punning are two ways to finish the same wall.
_CORE_BEST_OF: dict[str, tuple[str, ...]] = {
    "flat.core_punning": ("flat.wall_punning_4", "flat.gypsum_41"),
}

_CORE_MERGED_CRITERIA: dict[str, str] = {
    "flat.core_punning": _CORE_PUNNING_CRITERIA,
    "flat.core_service_lines": _CORE_SERVICE_LINES_CRITERIA,
    "flat.core_door_shutters_temporary": _CORE_DOOR_SHUTTERS_CRITERIA,
}


def _build_core(section: str, spec: tuple[tuple[str, str, tuple[str, ...]], ...]) -> list[ActivityDef]:
    out: list[ActivityDef] = []
    for i, (aid, name, components) in enumerate(spec):
        if components:
            first = _ALL_BY_ID[components[0]]
            out.append(ActivityDef(
                activity_id=aid,
                name=name,
                section=section,
                sequence_index=i,
                observability="observable",
                surface_group=first.surface_group,
                visual_criteria=_CORE_MERGED_CRITERIA[aid],
                components=components,
                best_of=_CORE_BEST_OF.get(aid, ()),
            ))
        else:
            base = _ALL_BY_ID[aid]
            out.append(ActivityDef(
                activity_id=aid,
                name=name,
                section=section,
                sequence_index=i,
                observability=base.observability,
                surface_group=base.surface_group,
                applicable_rooms=base.applicable_rooms,
                excluded_rooms=base.excluded_rooms,
                visual_criteria=base.visual_criteria,
                confusable_with=base.confusable_with,
                weight=base.weight,
            ))
    return out


CORE_FLAT_ACTIVITIES: list[ActivityDef] = _build_core("flat", _CORE_FLAT_SPEC)
CORE_COMMON_ACTIVITIES: list[ActivityDef] = _build_core("common", _CORE_COMMON_SPEC)
CORE_ACTIVITIES: list[ActivityDef] = CORE_FLAT_ACTIVITIES + CORE_COMMON_ACTIVITIES
CORE_IDS: frozenset[str] = frozenset(a.activity_id for a in CORE_ACTIVITIES)
FROZEN_CORE_FLAT_IDS: tuple[str, ...] = tuple(s[0] for s in _CORE_FLAT_SPEC)
FROZEN_CORE_COMMON_IDS: tuple[str, ...] = tuple(s[0] for s in _CORE_COMMON_SPEC)

# Project rule: False Ceiling is Not Applicable for the whole project, and Railing is not recorded (no
# percentage is wanted for it), so neither is tracked as an activity anywhere. Not Applicable activities are never scored, never counted in any percentage and
# never shown as pending. (Their ids stay in the frozen tables so older stored snapshots can be read.)
NOT_APPLICABLE_IDS: frozenset[str] = frozenset({
    "flat.false_ceiling_framing_6",
    "flat.false_ceiling_boxing_24",
    "flat.false_ceiling_in_toilets_sitouts_utilities_28",
    "common.false_ceiling_works_2",
    # Removed from the checklist on request: never asked of the model, never scored or counted, never shown.
    # Railing, Service Lines, Putty, Paint and Electrical Wiring (flat and common-area headline ids).
    "flat.railing_42",
    "flat.core_service_lines",
    "flat.electrical_wiring_23",
    "flat.putty_39",
    "flat.paint_40",
    "common.mep_works_fire_fighting_electrical_0",
    "common.putty_10",
    "common.paint_11",
})

# Ids a stored snapshot may legitimately contain although they are no longer headline activities:
# the Not Applicable ones above, and Gypsum (now merged into Gypsum Punning Works). A snapshot made
# with only these extra ids is still a current-catalogue snapshot, not a "legacy" one.
RETIRED_HEADLINE_IDS: frozenset[str] = NOT_APPLICABLE_IDS | frozenset({"flat.gypsum_41"})


def scope_filtered_core(ids: Iterable[str] | None) -> list[ActivityDef]:
    """CORE activities for a set of selected ids, in core order. ``None`` = all core activities.

    Ids that are not core activities (legacy ids, typos) are ignored, never raised on: a stored
    scope may predate a catalogue change.
    """
    if ids is None:
        return list(CORE_ACTIVITIES)
    wanted = {str(i) for i in ids}
    return [a for a in CORE_ACTIVITIES if a.activity_id in wanted]


def _scoring_set() -> list[ActivityDef]:
    """What the vision model is actually asked about: each core activity, or its components."""
    seen: set[str] = set()
    out: list[ActivityDef] = []
    for core in CORE_ACTIVITIES:
        for aid in (core.components or (core.activity_id,)):
            if aid not in seen:
                seen.add(aid)
                out.append(_ALL_BY_ID[aid])
    return out


# Scoring-level activities (components expanded). The engine scores these, then
# merges components back into their core activity.
SCORING_ACTIVITIES: list[ActivityDef] = _scoring_set()


def activities_as_dicts() -> list[dict]:
    """Serialisable form for the GET /construction-progress/activities endpoint.

    Core activities come first (the ones a new analysis scores). The remaining frozen ids
    follow with core=False so old snapshots and reviews can still be named.
    Existing keys are preserved; new fields are additive only.
    """
    def row(a: ActivityDef, core: bool) -> dict:
        return {
            "activityId": a.activity_id,
            "name": a.name,
            "section": a.section,
            "sequenceIndex": a.sequence_index,
            "observability": a.observability,
            "surfaceGroup": a.surface_group,
            "applicableRooms": sorted(a.applicable_rooms),
            "excludedRooms": sorted(a.excluded_rooms),
            "visualCriteria": a.visual_criteria,
            "confusableWith": list(a.confusable_with),
            "weight": a.weight,
            "core": core,
            "components": list(a.components),
        }

    legacy = [a for a in ALL_ACTIVITIES if a.activity_id not in CORE_IDS]
    return [row(a, True) for a in CORE_ACTIVITIES] + [row(a, False) for a in legacy]
