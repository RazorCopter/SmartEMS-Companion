"""Integration tests against TimescaleDB: set TEST_DATABASE_URL to run them."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
import uuid

import pytest
import pytest_asyncio
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from companion_api.main import apply_retention_days, read_retention_days
from companion_api.queries import (
    query_battery_summary,
    query_blocked_discharge,
    query_comparison_summary,
    query_energy_kpi,
    query_history,
    query_operating_mode,
    set_mppt_pv_correction_pct,
)
from companion_collector.home_loads import HomeLoadsEnergy
from companion_collector.ingestor import IngestionEngine
from companion_db.models import (
    EmsDecision,
    EmsEvent,
    EmsStrategyInterval,
    EnergySample,
    SemComparison,
    SystemHealth,
    TelemetrySample,
)

T0 = datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc)


@pytest_asyncio.fixture
async def db():
    dsn = os.getenv("TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("Set TEST_DATABASE_URL (e.g. postgresql+asyncpg://...) to run DB integration tests")
    engine = create_async_engine(dsn)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    device = f"test-{uuid.uuid4().hex[:8]}"
    yield factory, device
    async with factory() as session:
        for model in (EmsDecision, EmsEvent, EmsStrategyInterval, EnergySample, SemComparison, SystemHealth, TelemetrySample):
            await session.execute(delete(model).where(model.device_id == device))
        await session.commit()
    await engine.dispose()


def decision(seq: int, strategy: str, **extra) -> dict:
    return {
        "schema": 1, "source": "MEASURED", "seq": seq, "boot_id": "b1",
        "timestamp": (T0 + timedelta(seconds=seq)).isoformat(), "uptime_ms": seq * 1000,
        "time_source": "NTP", "time_valid": True, "strategy": strategy, "configured": strategy,
        "previous": strategy, "state": "RUN", "transition": "UNCHANGED", "soc": 50, "simulated_w": 0,
        "safety_reason": "NONE", "reason": "GRID_BALANCE", **extra,
    }


async def live(ingestor: IngestionEngine, payload: dict) -> None:
    async with ingestor.session_factory() as session:
        await ingestor._handle_decision(session, payload, datetime.fromisoformat(payload["timestamp"]))
        await session.commit()


@pytest.mark.asyncio
async def test_backfill_rebuilds_intervals_without_reopening_ended_strategies(db):
    factory, device = db
    ingestor = IngestionEngine(factory, device_id=device)
    # MQTT sees one decision out of ten, REST later delivers all of them.
    for seq in (0, 10, 20):
        await live(ingestor, decision(seq, "CHARGE_FIRST"))
    for seq in (30, 40):
        await live(ingestor, decision(seq, "SELF_USE"))
    ring = [decision(s, "CHARGE_FIRST" if s < 25 else "SELF_USE") for s in range(5, 41)]
    assert await ingestor.ingest_rest_decisions(ring) == 32
    assert await ingestor.ingest_rest_decisions(ring) == 0
    await live(ingestor, decision(41, "SELF_USE"))

    async with factory() as session:
        rows = (await session.execute(
            select(EmsStrategyInterval).where(EmsStrategyInterval.device_id == device)
            .order_by(EmsStrategyInterval.started_at)
        )).scalars().all()
    assert [(r.strategy, (r.started_at - T0).seconds, (r.ended_at - T0).seconds, r.decision_count) for r in rows] == [
        ("CHARGE_FIRST", 0, 24, 21), ("SELF_USE", 25, 41, 17),
    ]
    assert [r.duration_s for r in rows] == [24, 16]


@pytest.mark.asyncio
async def test_unreachable_target_emits_one_start_and_one_end(db):
    factory, device = db
    ingestor = IngestionEngine(factory, device_id=device)
    for seq in range(0, 400, 5):
        await live(ingestor, decision(seq, "TARGET_SOC", unreachable=50 <= seq < 250))
    # A short flicker is ignored.
    await live(ingestor, decision(401, "TARGET_SOC", unreachable=True))
    await live(ingestor, decision(402, "TARGET_SOC", unreachable=False))
    async with factory() as session:
        types = (await session.execute(
            select(EmsEvent.event_type).where(EmsEvent.device_id == device, EmsEvent.event_type.like("TARGET_UNR%"))
            .order_by(EmsEvent.occurred_at)
        )).scalars().all()
    assert types == ["TARGET_UNREACHABLE", "TARGET_UNREACHABLE_END"]


@pytest.mark.asyncio
async def test_requested_shadow_is_not_reported_as_fallback(db):
    factory, device = db
    ingestor = IngestionEngine(factory, device_id=device)

    async def manual(mode: str, desired: str) -> None:
        async with factory() as session:
            await ingestor._handle_manual(session, {"operating_mode": mode, "desired_mode": desired}, T0)
            await session.commit()

    await manual("LIVE", "LIVE")
    await manual("SHADOW", "SHADOW")
    await manual("LIVE", "LIVE")
    await manual("SHADOW", "LIVE")
    async with factory() as session:
        types = (await session.execute(
            select(EmsEvent.event_type).where(EmsEvent.device_id == device).order_by(EmsEvent.id)
        )).scalars().all()
    assert types == ["MODE_SHADOW_REQUESTED", "MODE_LIVE_ACTIVE", "MODE_FALLBACK_SHADOW"]


@pytest.mark.asyncio
async def test_operating_mode_is_recorded_over_time(db):
    factory, device = db
    ingestor = IngestionEngine(factory, device_id=device)
    for i, shadow in enumerate((True, False, False, False)):
        await ingestor.ingest_rest_telemetry({
            "soc": 50, "pv_w": 100, "shadow": shadow, "modbus_write_count": i, "telemetry_valid": True,
            "timestamp": (T0 + timedelta(seconds=10 * i)).isoformat(), "uptime_ms": 1000 * i, "time_valid": True,
        })
    async with factory() as session:
        assert await query_operating_mode(session, device, T0, T0 + timedelta(minutes=1)) == {"mode": "MISTA", "live_pct": 75.0}
        assert (await query_operating_mode(session, device, T0 + timedelta(seconds=5), T0 + timedelta(minutes=1)))["mode"] == "LIVE"
        assert (await query_operating_mode(session, device, T0 - timedelta(days=9), T0 - timedelta(days=8)))["mode"] is None
        hist = await query_history(session, device, T0, T0 + timedelta(minutes=2), "1m")
    assert hist["series"][0]["operating_mode"] == "LIVE" and hist["series"][1]["operating_mode"] is None


@pytest.mark.asyncio
async def test_self_consumption_subtracts_export_from_calibrated_production(db):
    factory, device = db
    set_mppt_pv_correction_pct(-9.0)
    async with factory() as session:
        session.add(EnergySample(
            bucket_start=T0, bucket_end=T0 + timedelta(hours=1), device_id=device, pv_wh=22000, load_wh=8000,
            grid_import_wh=0, grid_export_wh=10000, battery_charge_wh=0, battery_discharge_wh=0,
            self_consumed_pv_wh=12000, valid_seconds=3600, gap_seconds=0,
        ))
        await session.commit()
        kpi = await query_energy_kpi(session, device, T0, T0 + timedelta(hours=1))
    assert kpi["pv_kwh"] == 20.02 and kpi["self_consumed_pv_kwh"] == 10.02
    assert kpi["self_consumption_pct"] == 50.0


@pytest.mark.asyncio
async def test_long_history_survives_raw_sample_expiry(db):
    factory, device = db
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    old = now - timedelta(days=200)
    async with factory() as session:
        for base, pv in ((old, 1000.0), (now - timedelta(hours=1), 2000.0)):
            for m in range(0, 60, 10):
                session.add(TelemetrySample(
                    source_timestamp=base + timedelta(minutes=m), received_at=base, device_id=device, uptime_ms=m,
                    boot_id="b", time_source="NTP", time_valid=True, soc=40, pv_w=pv, load_w=300, battery_w=0,
                    grid_w=0, telemetry_valid=True, shadow=True, provenance="mqtt",
                ))
        await session.commit()
    async with factory.kw["bind"].execution_options(isolation_level="AUTOCOMMIT").connect() as conn:
        await conn.execute(
            text("CALL refresh_continuous_aggregate('telemetry_1h', CAST(:a AS timestamptz), CAST(:b AS timestamptz))"),
            {"a": old - timedelta(hours=1), "b": old + timedelta(hours=2)},
        )
    async with factory() as session:
        # What the retention policy does after 90 days.
        await session.execute(delete(TelemetrySample).where(
            TelemetrySample.device_id == device, TelemetrySample.source_timestamp < now - timedelta(days=90)))
        await session.commit()
        year = await query_history(session, device, now - timedelta(days=365), now, "1d")
        week = await query_history(session, device, old - timedelta(days=2), old + timedelta(days=2), "15m")
        battery = await query_battery_summary(session, device, now - timedelta(days=365), now)
    filled = [p for p in year["series"] if p["quality"] == "valid"]
    assert len(filled) == 2 and filled[0]["load_w"] == 300 and filled[1]["pv_w"] > filled[0]["pv_w"] > 0
    assert year["source"] == "telemetry_1h"
    assert week["bucket"] == "1h" and any(p["quality"] == "valid" for p in week["series"])
    assert battery["stats"]["soc_min"] == 40 and battery["history"][0]["soc"] == 40


@pytest.mark.asyncio
async def test_comparison_and_churn_are_computed_by_the_database(db):
    factory, device = db
    async with factory() as session:
        for i, watts in enumerate((0, 500, 520, 0, None, 0)):
            session.add(EmsDecision(
                source_timestamp=T0 + timedelta(minutes=12 * i), received_at=T0, device_id=device, boot_id="b", seq=i,
                uptime_ms=i, time_source="NTP", time_valid=True, data_source="MEASURED", strategy="SELF_USE",
                configured_strategy="SELF_USE", previous_strategy="SELF_USE", state="RUN", transition="UNCHANGED",
                simulated_w=watts, safety_reason="NONE", reason="X",
            ))
        for i, diff in enumerate((10.0, 50.0, 300.0, None)):
            session.add(SemComparison(
                compared_at=T0 + timedelta(minutes=i), device_id=device, comparable=diff is not None,
                concordant=None if diff is None else False, strategy_match=True, direction_match=True, watt_diff=diff,
                sem_mapped_strategy="SELF_USE", esp_strategy="SELF_USE" if i else "TARGET_SOC", reason="X",
            ))
        await session.commit()
        out = await query_comparison_summary(session, device, T0, T0 + timedelta(hours=1), watt_threshold=100)
    kpi = out["kpi"]
    assert kpi["setpoint_oscillations_per_hour"] == 2.0
    assert (kpi["total_points"], kpi["comparable_points"], kpi["concordant_points"], kpi["divergent_points"]) == (4, 3, 2, 1)
    assert kpi["mean_watt_diff"] == 120.0 and kpi["p95_watt_diff"] == 300.0
    assert kpi["strategy_share"] == {"SELF_USE": 3, "TARGET_SOC": 1}
    assert [p["concordant"] for p in out["series"]] == [True, True, False, None]


@pytest.mark.asyncio
async def test_retention_settings_change_the_real_policies(db):
    factory, _device = db
    async with factory() as session:
        before = await read_retention_days(session)
        assert set(before) == {"retention_raw_mqtt_days", "retention_telemetry_days", "retention_agg_1m_days"}
        wanted = {"retention_raw_mqtt_days": 12, "retention_telemetry_days": 45, "retention_agg_1m_days": 400}
        await apply_retention_days(session, wanted)
        assert await read_retention_days(session) == wanted
        await session.rollback()
        assert await read_retention_days(session) == before


@pytest.mark.asyncio
async def test_home_loads_energy_survives_a_restart(db):
    factory, device = db
    now = datetime.now(timezone.utc)
    first = HomeLoadsEnergy()
    first.add({"frigo": 1200}, now - timedelta(seconds=60))
    daily = first.add({"frigo": 1200}, now)
    assert daily == {"frigo": 0.02}
    await IngestionEngine(factory, device_id=device).update_component_health("home_loads", "online", {"daily_kwh": daily})
    second = HomeLoadsEnergy()
    await second.restore(factory, device)
    assert second.add({"frigo": 1200}, second.last_at + timedelta(seconds=60)) == {"frigo": 0.04}
    assert second.add({"frigo": 1200}, second.last_at + timedelta(days=1)) == {}


@pytest.mark.asyncio
async def test_blocked_discharge_reports_duration_and_bought_energy(db):
    factory, device = db
    now = datetime.now(timezone.utc).replace(second=30, microsecond=0)
    async with factory() as session:
        for m in range(60, -1, -1):
            session.add(TelemetrySample(
                source_timestamp=now - timedelta(minutes=m), received_at=now, device_id=device, uptime_ms=m,
                boot_id="b", time_source="NTP", time_valid=True, soc=60, pv_w=0, load_w=600,
                battery_w=-600 if m > 30 else 0, grid_w=0 if m > 30 else 600, telemetry_valid=True, shadow=False,
                provenance="mqtt",
            ))
        await session.commit()
        blocked = await query_blocked_discharge(session, device, 20, now)
        at_reserve = await query_blocked_discharge(session, device, 59, now)
    assert blocked and 1800 <= blocked["duration_s"] <= 1860 and blocked["imported_kwh"] == 0.31
    assert at_reserve is None
