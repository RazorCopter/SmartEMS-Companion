from datetime import datetime, timedelta, timezone

from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from companion_api.main import app, get_db, require_viewer
from companion_api.queries import decision_runtime, decision_step, query_decision_series, resolve_window
from companion_db.models import EmsDecision


def test_runtime_preserves_original_confirmed_zero_and_missing_weather():
    row = EmsDecision(executed=False, applied=None, modbus_write_count=0, raw_payload_json={
        "season": "WINTER", "executed": True, "applied": 0, "modbus_write_count": 13,
        "hold_remaining_s": 273, "expected_surplus_wh": 0, "live_delegated_native": False,
    })
    decision = decision_runtime(row)
    assert decision["executed"] and decision["applied"] == 0
    assert decision["modbus_write_count"] == 13
    assert decision["season"] == "WINTER" and decision["hold_remaining_s"] == 273
    assert decision["expected_surplus_wh"] == 0 and decision["fog_active"] is None
    assert decision["live_delegated_native"] is False
    row.raw_payload_json = {}
    assert decision_runtime(row)["applied"] is None


def test_decision_resolution():
    for period, step in [("15m", 1), ("1h", 5), ("today", 60), ("yesterday", 60),
                         ("3d", 180), ("7d", 300)]:
        start, end, _ = resolve_window(period)
        assert decision_step((end - start).total_seconds(), period) == step
    assert decision_step(365 * 86400, "custom") >= 365 * 86400 / 2100


@pytest.mark.asyncio
async def test_decision_series_full_window_peaks_gaps_and_filters(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite://")
    start = datetime(2026, 12, 10, 10, tzinfo=timezone.utc)
    end = start + timedelta(days=7)
    async with engine.begin() as conn:
        await conn.run_sync(EmsDecision.__table__.create)
    async with AsyncSession(engine) as db:
        for i in range(302):
            db.add(EmsDecision(
                source_timestamp=start + timedelta(seconds=i) if i < 301 else end - timedelta(seconds=1),
                received_at=start, device_id="test", boot_id="a", seq=i, uptime_ms=i * 1000, state="OK",
                strategy="SELF_USE" if i < 301 else "CHARGE_FIRST", previous_strategy="SELF_USE",
                configured_strategy="SELF_USE", transition="NONE", soc=20,
                safety_reason="SOC_LIMIT" if i == 1 else "NONE", limited_w=0,
                safety_min_w=-300, safety_max_w=2000 if i == 1 else 0,
                candidate_w=-45 if i == 1 else 0, battery_w=None, grid_w=496,
            ))
        await db.flush()
        result = await query_decision_series(db, "test", start, end, "7d")
        first, second, last = result["points"]
        assert first["count"] == 300 and second["count"] == last["count"] == 1
        assert first["candidate_w_min"] == -45 and first["safety_max_w_max"] == 2000
        assert first["battery_w"] is None and first["limited_w"] == 0
        assert first["safety_reason"] == "MIXED"
        assert last["strategy"] == "CHARGE_FIRST"
        limited = await query_decision_series(db, "test", start, end, "7d", "SELF_USE", True)
        assert [p["safety_reason"] for p in limited["points"]] == ["SOC_LIMIT"]
        detail = await query_decision_series(db, "test", start, start + timedelta(minutes=15), "custom")
        assert len(detail["points"]) == 301
        assert detail["points"][1]["id"] == "a:1"
        assert not (await query_decision_series(db, "other", start, end, "7d"))["points"]
        # Exercise FastAPI routing and serialization without starting the live collectors.
        monkeypatch.setattr(app.state, "settings", SimpleNamespace(
            device_id="test", companion_timezone="Europe/Rome",
        ), raising=False)
        async def use_test_db():
            return db

        monkeypatch.setitem(app.dependency_overrides, get_db, use_test_db)
        monkeypatch.setitem(app.dependency_overrides, require_viewer, lambda: object())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            path = "/api/v1/decisions/series"
            params = {"range": "custom", "start": start.isoformat(), "end": end.isoformat()}
            response = await client.get(path, params=params)
            assert response.status_code == 200
            assert response.json()["points"][0]["grid_w"] == 496
            assert response.json()["step"] == 300
            assert (await client.get(path, params={"range": "custom"})).status_code == 422
            params["end"] = params["start"]
            assert (await client.get(path, params=params)).status_code == 422
            for period in ("1h", "15m", "7d"):
                assert (await client.get(path, params={"range": period})).status_code == 200
    await engine.dispose()
