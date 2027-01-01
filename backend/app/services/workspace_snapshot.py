"""
Fast building blocks for GET /workflow/snapshot.

The snapshot used to walk every value of every record in Python twice (once to re-sign /media links, once in FastAPI's
jsonable_encoder): about 32 of its 40 seconds on a workspace with 47,000 captures, all on the event loop, so every
other request waited too. Here the records are turned into JSON once and the links are signed in that text.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Optional

from app.core.config import get_settings
from app.services.media_access import _signing_secret, refresh_media_url

# A whole JSON string value that is a /media link, relative or absolute (the lookbehind skips quotes inside a string,
# the lookahead skips object keys).
_MEDIA_STRING = re.compile(r'(?<!\\)"(\s*(?:[A-Za-z][A-Za-z0-9+.\-]*:)?(?://[^"/\\]*)?/media/(?:[^"\\]|\\.)*)"(?!\s*:)')
_TRAILING_DIGITS = re.compile(r"(\d+)$")
_ISO_LIKE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}")
_MAX_SAFE_INTEGER = 2**53 - 1


def shape(doc: dict[str, Any]) -> dict[str, Any]:
    """A stored record as the client sees it, before its links are signed."""
    out = dict(doc)
    raw_id = out.pop("_id", None)
    out["id"] = str(out.get("id") or raw_id)
    out.pop("orgId", None)
    return out


# The same value is stored under both spellings. For a project load only the first is sent and the app puts the second
# back (TWIN_FIELDS in workflowApiService.ts), which halves the download.
TWIN_FIELDS = (
    ("mediaAssets", "media_assets"), ("thumbnailUrl", "thumbnail_url"), ("previewUrl", "preview_url"),
    ("processedPanoramaUrl", "processed_panorama_url"), ("originalUrl", "original_url"),
    ("originalFileUrl", "original_file_url"), ("fileUrl", "file_url"), ("rawPdfUrl", "raw_pdf_url"),
    ("panoramaUrls", "panorama_urls"),
)


def without_twins(doc: dict[str, Any]) -> dict[str, Any]:
    """The record without second spellings that say exactly the same; one that differs is kept."""
    drop = {b for a, b in TWIN_FIELDS if a in doc and b in doc and doc[a] == doc[b]}
    out = {k: v for k, v in doc.items() if k not in drop}
    for key in ("mediaAssets", "media_assets"):
        if isinstance(out.get(key), list):
            out[key] = [without_twins(a) if isinstance(a, dict) else a for a in out[key]]
    return out


def _default(value: Any) -> Any:
    return value.isoformat() if isinstance(value, (datetime, date)) else str(value)


def sign_media_in_json(text: str) -> str:
    """Same result as refresh_media_urls_in() on the parsed value, in one pass and signing each distinct link once."""
    settings = get_settings()
    if settings.MEDIA_REQUIRE_AUTH:
        exp = int(time.time()) + max(60, int(settings.MEDIA_URL_TTL_SECONDS))
        secret = _signing_secret()
    done: dict[str, str] = {}

    def one(m: re.Match[str]) -> str:
        raw = m.group(1)
        hit = done.get(raw)
        if hit is None:
            if raw[0].isspace() or "\\" in raw or "#" in raw:      # rare shapes: the original, slower function
                hit = json.dumps(refresh_media_url(json.loads(f'"{raw}"')), ensure_ascii=False)
            else:
                clean = raw.split("?", 1)[0]
                if settings.MEDIA_REQUIRE_AUTH:
                    path = clean[clean.index("/media/"):]
                    sig = hmac.new(secret, f"{path}:{exp}".encode("utf-8"), hashlib.sha256).hexdigest()[:32]
                    clean = f"{clean}?exp={exp}&sig={sig}"
                hit = f'"{clean}"'
            done[raw] = hit
        return hit

    return _MEDIA_STRING.sub(one, text)


def render(data: Any) -> bytes:
    """The success envelope as JSON bytes with every /media link signed. CPU work: call it in a worker thread."""
    text = json.dumps({"success": True, "data": data}, default=_default, ensure_ascii=False, allow_nan=False,
                      separators=(",", ":"))
    return sign_media_in_json(text).encode("utf-8")


# ── workspace totals ─────────────────────────────────────────────────────────

def id_suffix(value: Any) -> int:
    """The trailing number of an id (pin123 -> 123); new ids must be numbered above every existing one."""
    m = _TRAILING_DIGITS.search(str(value or ""))
    n = int(m.group(1)) if m else 0
    return n if n <= _MAX_SAFE_INTEGER else 0


def time_ms(*values: Any) -> int:
    """The first usable time as epoch ms (a bare timestamp is UTC, as in the client), 0 when there is none."""
    for value in values:
        if isinstance(value, datetime):
            dt = value
        elif isinstance(value, str) and _ISO_LIKE.match(value):
            try:
                dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                continue
        else:
            continue
        return int((dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp() * 1000)
    return 0


def workspace_stats(
    captures: Iterable[dict[str, Any]],
    rooms: Iterable[dict[str, Any]],
    pins: Iterable[dict[str, Any]],
    project_of_floor: dict[str, str],
    project_names: dict[str, str],
    *,
    tz_offset_minutes: int = 0,
    now_ms: Optional[int] = None,
) -> dict[str, Any]:
    """Counts per project and one row per captured floor, so the overview never needs the records themselves."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    week_ago = now_ms - 7 * 24 * 3600 * 1000
    projects: dict[str, dict[str, int]] = defaultdict(
        lambda: {"captures": 0, "capturesLast7Days": 0, "inReview": 0, "processed": 0, "galleryCards": 0,
                 "rooms": 0, "pins": 0})
    rows: dict[tuple[str, str, str], dict[str, Any]] = {}
    days: dict[tuple[str, str, str], set[int]] = defaultdict(set)
    shift = timedelta(minutes=tz_offset_minutes) // timedelta(milliseconds=1)

    # The Capture Gallery shows one card per point, its latest photo; earlier visits are on the point's timeline.
    on_points: set[str] = set()
    latest: set[str] = set()
    for p in pins:
        projects[str(p.get("projectId") or "")]["pins"] += 1
        ids = [str(i) for i in p.get("captureIds") or []]
        on_points.update(ids)
        latest.update(ids[-1:])
    earlier = on_points - latest

    for c in captures:
        pid = str(c.get("projectId") or "")
        ms = time_ms(c.get("capturedAt"), c.get("uploadedAt"))
        p = projects[pid]
        p["captures"] += 1
        if str(c.get("_id") or c.get("id")) not in earlier:
            p["galleryCards"] += 1
        if ms and ms >= week_ago:
            p["capturesLast7Days"] += 1
        if c.get("status") == "review":
            p["inReview"] += 1
        elif c.get("status") == "processed":
            p["processed"] += 1
        tower = str(c.get("towerName") or "").strip() or "Unassigned"
        floor = str(c.get("floorLabel") or "").strip() or "Unassigned"
        key = (pid, tower, floor)
        row = rows.get(key)
        if row is None:
            row = rows[key] = {
                "key": "\u0001".join(key), "projectId": pid, "towerName": tower, "floorLabel": floor,
                "projectName": project_names.get(pid) or str(c.get("projectName") or ""),
                "captureCount": 0, "visitCount": 0, "lastVisitMs": 0, "firstVisitMs": 0,
            }
        row["captureCount"] += 1
        if ms:
            days[key].add((ms + shift) // 86_400_000)
            row["lastVisitMs"] = max(row["lastVisitMs"], ms)
            row["firstVisitMs"] = min(row["firstVisitMs"] or ms, ms)
    for key, seen in days.items():
        rows[key]["visitCount"] = len(seen)
    for r in rooms:
        projects[project_of_floor.get(str(r.get("floorId") or ""), "")]["rooms"] += 1
    return {"projects": dict(projects), "capturedFloors": list(rows.values())}
