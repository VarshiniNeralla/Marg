"""
Whose progress reports the current request may see.

A manager works only with the reports they ran themselves; administrators see every report. The owner is taken
from the signed-in caller (set by ``get_org_context``), so every report read filters the same way. Outside a
request (startup recovery, scripts) there is no owner and nothing is filtered.
"""
from __future__ import annotations

from contextvars import ContextVar
from typing import Any

_owner: ContextVar[str | None] = ContextVar("sitevision_report_owner", default=None)


def set_report_owner(role: str | None, user_id: Any) -> None:
    _owner.set(str(user_id) if role == "manager" else None)


def report_owner() -> str | None:
    """The only user whose reports may be read, or None when the caller is not restricted."""
    return _owner.get()


def own_reports(query: dict[str, Any], field: str = "analyzedBy") -> dict[str, Any]:
    """``query`` narrowed to the caller's own reports."""
    owner = _owner.get()
    return query if owner is None else {**query, field: owner}
