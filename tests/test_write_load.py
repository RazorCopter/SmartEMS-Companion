"""How often the collector writes, against TimescaleDB: set TEST_DATABASE_URL to run them."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import delete, event, func, select, text

from companion_collector import ingestor as ingestor_module
from companion_collector.ingestor import IngestionEngine
from companion_db.models import Device, EmsDecision, EmsEvent, ExternalInput

from test_fixes_db import T0, db, decision, live  # noqa: F401  (db is a fixture)


@pytest.fixture
def clock(monkeypatch):
    class Clock:
        now = 1000.0

        def monotonic(self) -> float:
            return self.now

        def __getattr__(self, name):
            return getattr(__import__("time"), name)

    fake = Clock()
    monkeypatch.setattr(ingestor_module, "time", fake)
    return fake


@pytest.fixture
async def plant(db):  # noqa: F811
    factory, device = db
    writes = []

    def count(_conn, _cursor, statement, *_):
        if statement.startswith("INSERT INTO devices"):
            writes.append(statement)

    engine = factory.kw["bind"].sync_engine
    event.listen(engine, "before_cursor_execute", count)
    yield factory, device, writes
    event.remove(engine, "before_cursor_execute", count)
    async with factory() as session:
        for model in (Device, ExternalInput):
            await session.execute(delete(model).where(model.device_id == device))
        await session.commit()


async def stored_device(factory, device) -> Device:
    async with factory() as session:
        return await session.get(Device, device)


async def test_backfill_writes_the_device_once(plant, clock):
    factory, device, writes = plant
    ingestor = IngestionEngine(factory, device_id=device)
    await live(ingestor, decision(0, "SELF_USE"))
    writes.clear()
    clock.now += 31
    batch = [decision(seq, "SELF_USE") for seq in range(256)]
    assert await ingestor.ingest_rest_decisions(batch) == 255
    assert len(writes) == 1
    row = await stored_device(factory, device)
    assert (row.last_seq, row.last_uptime_ms, row.current_boot_id) == (255, 255_000, "b1")
    # The next poll re-reads the same buffer.
    clock.now += 5
    assert await ingestor.ingest_rest_decisions(batch) == 0
    assert len(writes) == 1


async def test_device_is_written_every_15_seconds_and_at_once_when_it_matters(plant, clock):
    factory, device, writes = plant
    ingestor = IngestionEngine(factory, device_id=device)
    for seq in range(60):
        await live(ingestor, decision(seq, "SELF_USE"))
        clock.now += 1
    assert len(writes) == 4
    await live(ingestor, decision(60, "SELF_USE"))
    writes.clear()

    await live(ingestor, decision(1, "SELF_USE", boot_id="b2"))
    row = await stored_device(factory, device)
    assert (row.current_boot_id, row.last_seq) == ("b2", 1)
    await ingestor.ingest_rest_health_bundle(health={"firmware": "5.4.0", "mode": "SHADOW"})
    await ingestor.ingest_rest_health_bundle(health={"firmware": "5.4.0", "mode": "SHADOW"})
    await ingestor.ingest_rest_health_bundle(health={"firmware": "5.4.0", "mode": "LIVE"})
    assert (await stored_device(factory, device)).operating_mode == "LIVE"
    assert len(writes) == 3


async def test_failed_write_is_retried(plant, clock):
    factory, device, writes = plant
    ingestor = IngestionEngine(factory, device_id=device)
    async with factory() as session:
        await ingestor._upsert_device(session, boot_id="b1", last_seq=7)
        await session.rollback()
    async with factory() as session:
        await ingestor._upsert_device(session)
        await session.commit()
    row = await stored_device(factory, device)
    assert (row.current_boot_id, row.last_seq) == ("b1", 7)


async def test_restart_resumes_from_the_stored_decisions(plant, clock):
    factory, device, _ = plant
    ingestor = IngestionEngine(factory, device_id=device)
    for seq in range(10):
        await live(ingestor, decision(seq, "SELF_USE"))
    assert (await stored_device(factory, device)).last_seq == 0

    restarted = IngestionEngine(factory, device_id=device)
    await restarted.bootstrap_from_db()
    assert (restarted.state.boot_id, restarted.state.last_seq, restarted.state.last_uptime_ms) == ("b1", 9, 9000)
    await live(restarted, decision(10, "SELF_USE"))
    # The ESP32 restarted while the collector was down.
    again = IngestionEngine(factory, device_id=device)
    await again.bootstrap_from_db()
    await live(again, {**decision(3, "SELF_USE", boot_id="b2"), "timestamp": (T0 + timedelta(minutes=5)).isoformat()})
    async with factory() as session:
        events = (await session.execute(select(EmsEvent.event_type).where(EmsEvent.device_id == device))).scalars().all()
    assert events.count("ESP_REBOOT") == 1 and "DECISION_GAP" not in events


async def test_ha_inputs_are_stored_when_they_change(plant, clock):
    factory, device, _ = plant
    ingestor = IngestionEngine(factory, device_id=device)

    def inputs(age: int, *, stamp: str = "2026-12-10T10:00:00+00:00", status: str = "valid", data=None, accepted=4) -> dict:
        return {"ha_online": True, "weather": {
            "status": status, "age_s": age, "used": True, "accepted": accepted, "rejected": 0, "last_rejection": None,
            "timestamp": stamp, "data": data, "quality": "good"}}

    async def send(payload: dict) -> int:
        await ingestor.ingest_rest_health_bundle(ha_inputs=payload)
        async with factory() as session:
            return (await session.execute(
                select(func.count()).select_from(ExternalInput).where(ExternalInput.device_id == device))).scalar_one()

    assert await send(inputs(1, data={"brief": 1})) == 1
    assert await send(inputs(6, data={"brief": 1, "full": [1, 2]})) == 1
    assert await send(inputs(1, stamp="2026-12-10T10:05:00+00:00", accepted=5)) == 2
    assert await send(inputs(900, stamp="2026-12-10T10:05:00+00:00", status="stale", accepted=5)) == 3
    clock.now += 3601
    assert await send(inputs(4500, stamp="2026-12-10T10:05:00+00:00", status="stale", accepted=5)) == 4


async def test_old_decisions_are_compressed_and_still_deduplicated(plant):
    factory, device, _ = plant
    async with factory() as session:
        config = (await session.execute(text(
            "SELECT config->>'compress_after' FROM timescaledb_information.jobs"
            " WHERE proc_name = 'policy_compression' AND hypertable_name = 'ems_decisions'"))).scalars().all()
    assert config == ["2 days"]
    ingestor = IngestionEngine(factory, device_id=device)
    batch = [decision(seq, "SELF_USE") for seq in range(20)]
    assert await ingestor.ingest_rest_decisions(batch) == 20
    compress = text(
        "SELECT compress_chunk(c, true) FROM show_chunks('ems_decisions', newer_than => CAST(:a AS timestamptz),"
        " older_than => CAST(:b AS timestamptz)) c")
    window = {"a": T0 - timedelta(days=8), "b": T0 + timedelta(days=8)}
    async with factory() as session:
        await session.execute(compress, window)
        await session.commit()
    assert await ingestor.ingest_rest_decisions(batch) == 0
    assert await ingestor.ingest_rest_decisions([decision(20, "SELF_USE")]) == 1
    async with factory() as session:
        stored = (await session.execute(
            select(func.count()).select_from(EmsDecision).where(EmsDecision.device_id == device))).scalar_one()
    assert stored == 21
