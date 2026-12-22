"""Windows evidence: only a framed AND glazed window survives the second look."""

import asyncio

import pytest

from app.services.construction_progress_providers import vllm_provider as vp
from app.services.construction_progress_providers.window_verifier import (
    NOT_CONFIRMED_TEXT,
    WINDOWS_ID,
    apply_window_verdict,
    opening_classes,
    parse_verifier_json,
    view_confirms_window,
)


def _entry(pct=63.0, views=("wall_0", "wall_90")):
    return {
        "completion_pct": pct, "confidence_pct": 80, "evidence": "frame with sealant", "explanation": "x",
        "indicators_found": ["frame"], "indicators_missing": [], "views": list(views),
        "evidence_class": "", "state": "in_progress", "present": "yes", "gate": "",
    }


def _ops(*classes):
    return {"openings": [{"where": "centre", "edge": "e", "class": c, "frame_colour": "black"} for c in classes]}


def test_only_frame_and_glass_confirms():
    assert view_confirms_window(_ops("frame_and_glass"))
    assert view_confirms_window(_ops("bare_opening", "frame_and_glass"))
    for c in ("bare_opening", "frame_only", "unclear"):
        assert not view_confirms_window(_ops(c))
    assert not view_confirms_window({"openings": []})
    assert not view_confirms_window({})
    assert not view_confirms_window(None)
    assert not view_confirms_window({"openings": ["junk", {"class": "weird"}]})


def test_class_text_is_normalised():
    assert opening_classes({"openings": [{"class": "Frame And Glass"}]}) == ["frame_and_glass"]


def test_parse_verifier_json():
    assert parse_verifier_json('noise {"openings": []} tail') == {"openings": []}
    assert parse_verifier_json("no json") == {}
    assert parse_verifier_json("[1,2]") == {}


def test_unconfirmed_window_becomes_zero_with_no_evidence_views():
    out = apply_window_verdict(_entry(), [], verified=True)
    assert out["completion_pct"] == 0.0
    assert out["views"] == []
    assert out["state"] == "not_started"
    assert out["evidence"] == NOT_CONFIRMED_TEXT
    assert out["indicators_found"] == []


def test_confirmed_window_keeps_score_and_only_confirmed_views():
    out = apply_window_verdict(_entry(), ["wall_90"], verified=True)
    assert out["completion_pct"] == 63.0
    assert out["views"] == ["wall_90"]


def test_failed_check_is_unknown_not_progress():
    out = apply_window_verdict(_entry(), [], verified=False)
    assert out["completion_pct"] is None
    assert out["views"] == []


def test_zero_reading_is_left_alone():
    e = _entry(pct=0.0)
    assert apply_window_verdict(e, [], verified=True) == e


class _View:
    def __init__(self, name):
        self.name = name
        self.surface = "walls"
        self.yaw_deg = 0.0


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


class _Cap:
    capture_id = "cap1"


def _run(p, entry, names):
    views = [(_View(n), b"jpg") for n in names]
    return asyncio.run(p._verify_windows(_Cap(), entry, views))


def test_verify_keeps_only_glazed_view():
    p = _provider([_ops("bare_opening"), _ops("frame_and_glass")])
    out = _run(p, _entry(), ["wall_0", "wall_90", "wall_180"])
    assert out["completion_pct"] == 63.0 and out["views"] == ["wall_90"]
    assert len(p._calls) == 2  # only the two cited views were re-checked


def test_verify_bare_cutout_everywhere_scores_zero():
    p = _provider([_ops("bare_opening"), _ops("frame_only")])
    out = _run(p, _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] == 0.0 and out["views"] == []


def test_verify_all_calls_fail_is_unknown():
    p = _provider([RuntimeError("x"), RuntimeError("y")])
    out = _run(p, _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] is None


def test_verify_one_call_fails_other_confirms():
    p = _provider([RuntimeError("x"), _ops("frame_and_glass")])
    out = _run(p, _entry(), ["wall_0", "wall_90"])
    assert out["completion_pct"] == 63.0 and out["views"] == ["wall_90"]


def test_verify_without_cited_views_checks_the_group_views():
    p = _provider([_ops("frame_and_glass")])
    out = _run(p, _entry(views=()), ["wall_0"])
    assert out["views"] == ["wall_0"]


def test_windows_id_matches_rules():
    assert WINDOWS_ID == "flat.windows_43"
