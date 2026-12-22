"""Internal Door Frames evidence: only a doorway with a separate fitted frame survives the second look."""

import asyncio

from app.services.construction_progress_providers import vllm_provider as vp
from app.services.construction_progress_providers.activity_rules import ABSENT_IS_ZERO
from app.services.construction_progress_providers.door_frame_verifier import (
    DOOR_FRAMES_ID,
    NOT_CONFIRMED_TEXT,
    apply_door_frame_verdict,
    door_classes,
    view_confirms_door_frame,
    view_shows_bare_door,
)


def _entry(pct=100.0, views=("wall_0", "wall_90")):
    return {
        "completion_pct": pct, "confidence_pct": 80, "evidence": "frames fixed", "explanation": "x",
        "indicators_found": ["frame"], "indicators_missing": [], "views": list(views),
        "evidence_class": "", "state": "completed", "present": "yes", "gate": "",
    }


def _ops(*classes):
    return {"openings": [{"where": "centre", "edge": "e", "class": c, "frame_colour": "dark grey"} for c in classes]}


def test_only_frame_fixed_confirms():
    assert view_confirms_door_frame(_ops("frame_fixed"))
    assert view_confirms_door_frame(_ops("bare_opening", "frame_fixed"))
    for c in ("bare_opening", "unclear"):
        assert not view_confirms_door_frame(_ops(c))
    for junk in ({"openings": []}, {}, None, {"openings": ["x", {"class": "weird"}]}):
        assert not view_confirms_door_frame(junk)


def test_bare_detection_and_class_normalising():
    assert view_shows_bare_door(_ops("bare_opening"))
    assert not view_shows_bare_door(_ops("unclear"))
    assert door_classes({"openings": [{"class": "Frame Fixed"}]}) == ["frame_fixed"]


def test_confirmed_view_keeps_score_and_only_confirmed_views():
    out = apply_door_frame_verdict(_entry(), ["wall_90"], bare_seen=True, verified=True)
    assert out["completion_pct"] == 100.0 and out["views"] == ["wall_90"]


def test_bare_doorways_only_scores_zero_with_no_evidence():
    out = apply_door_frame_verdict(_entry(), [], bare_seen=True, verified=True)
    assert out["completion_pct"] == 0.0 and out["views"] == [] and out["state"] == "not_started"
    assert out["evidence"] == NOT_CONFIRMED_TEXT and out["indicators_found"] == []


def test_nothing_clear_or_failed_check_is_unknown_not_progress():
    for kw in ({"bare_seen": False, "verified": True}, {"bare_seen": True, "verified": False}):
        out = apply_door_frame_verdict(_entry(), [], **kw)
        assert out["completion_pct"] is None and out["views"] == []


def test_zero_reading_is_left_alone():
    e = _entry(pct=0.0)
    assert apply_door_frame_verdict(e, [], bare_seen=True, verified=True) == e


class _View:
    def __init__(self, name):
        self.name, self.surface, self.yaw_deg = name, "walls", 0.0


class _Cap:
    capture_id = "cap1"


def _provider(replies):
    p = vp.VllmConstructionProgressProvider.__new__(vp.VllmConstructionProgressProvider)
    p._model = "m"
    calls = []

    async def fake(payload, *, log_label, usage_out=None):
        calls.append(log_label)
        r = replies[len(calls) - 1]
        if isinstance(r, Exception):
            raise r
        return r

    p._chat_completion = fake
    p._calls = calls
    return p


def _run(p, entry, names):
    return asyncio.run(p._verify_door_frames(_Cap(), entry, [(_View(n), b"jpg") for n in names]))


def test_provider_keeps_only_the_framed_view():
    p = _provider([_ops("bare_opening"), _ops("frame_fixed")])
    out = _run(p, _entry(), ["wall_0", "wall_90", "wall_180"])
    assert out["completion_pct"] == 100.0 and out["views"] == ["wall_90"] and len(p._calls) == 2


def test_provider_bare_everywhere_scores_zero():
    out = _run(_provider([_ops("bare_opening"), _ops("bare_opening", "unclear")]), _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] == 0.0 and out["views"] == []


def test_provider_unclear_everywhere_is_unknown():
    out = _run(_provider([_ops("unclear"), {"openings": []}]), _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] is None


def test_provider_all_calls_fail_is_unknown():
    out = _run(_provider([RuntimeError("a"), RuntimeError("b")]), _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] is None


def test_provider_one_failure_other_confirms():
    out = _run(_provider([RuntimeError("a"), _ops("frame_fixed")]), _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] == 100.0 and out["views"] == ["wall_90"]


def test_windows_check_still_uses_the_shared_helper():
    p = _provider([_ops("frame_and_glass")])
    entry = _entry(pct=63.0, views=("wall_0",))
    out = asyncio.run(p._verify_windows(_Cap(), entry, [(_View("wall_0"), b"jpg")]))
    assert out["completion_pct"] == 63.0 and out["views"] == ["wall_0"]


def test_prompt_rules_say_what_a_bare_doorway_is():
    assert DOOR_FRAMES_ID in ABSENT_IS_ZERO
    text = ABSENT_IS_ZERO[DOOR_FRAMES_ID]
    assert "BARE" in text and "plaster reveal" in text and "indicators_found" in text


def test_generic_words_no_longer_prove_a_frame():
    from app.services.construction_progress_providers.activity_rules import PROOF_INDICATORS
    words = PROOF_INDICATORS[DOOR_FRAMES_ID]
    for generic in ("head", "grout", "foam", "plug", "prop", "anchor", "lintel", "rebate"):
        assert generic not in words
    assert "frame" in words and "jamb" in words
    assert vp.passes_proof_gate(DOOR_FRAMES_ID, 50.0, ["dark grey steel frame"])
    assert not vp.passes_proof_gate(DOOR_FRAMES_ID, 50.0, ["plaster head", "grout line", "pu foam"])
