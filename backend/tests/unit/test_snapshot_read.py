"""The workspace snapshot read: complete, in createdAt order, and the orphan heal is throttled off the request path."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
from mongomock_motor import AsyncMongoMockClient

from app.api.v1.endpoints import workflow as wf


@pytest.mark.asyncio
async def test_reads_every_document_in_created_order_past_the_old_page_size():
    db = AsyncMongoMockClient()["snap"]
    docs = [{"_id": f"p{i:05d}", "orgId": "o1", "createdAt": f"2026-01-01T00:{i // 60:02d}:{i % 60:02d}"} for i in range(2500)]
    docs.reverse()  # stored out of order on purpose
    await db["capture_pins"].insert_many(docs)
    await db["capture_pins"].insert_one({"_id": "other-org", "orgId": "o2", "createdAt": "2026-01-01"})
    items = await wf._list_all_for_snapshot(db, "capture_pins", SimpleNamespace(org_id="o1"))
    assert len(items) == 2500
    assert items[0]["id"] == "p00000" and items[-1]["id"] == "p02499"
    assert all("orgId" not in i for i in items)


@pytest.mark.asyncio
async def test_orphan_heal_runs_once_per_cooldown_and_does_not_block(monkeypatch):
    calls: list[str] = []

    async def fake_heal(db, *, org_id):
        calls.append(org_id)
        return 0

    import app.services.pin_orphan_service as svc
    monkeypatch.setattr(svc, "restore_orphan_pins_for_org", fake_heal)
    wf._orphan_heal_last.clear()
    wf._orphan_heal_running.clear()
    wf._schedule_orphan_heal(object(), "o1")
    wf._schedule_orphan_heal(object(), "o1")   # already running / just ran: ignored
    import asyncio
    await asyncio.sleep(0.05)
    wf._schedule_orphan_heal(object(), "o1")   # inside the cooldown: ignored
    await asyncio.sleep(0.05)
    assert calls == ["o1"]
