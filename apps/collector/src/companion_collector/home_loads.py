from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from companion_db.models import SystemHealth

MAX_STEP_S = 300.0


class HomeLoadsEnergy:
    """Daily kWh of each home load, integrated from its power and restored after a restart."""

    def __init__(self) -> None:
        self.day: str | None = None
        self.last_at: datetime | None = None
        self.kwh: dict[str, float] = {}

    async def restore(self, session_factory: async_sessionmaker[AsyncSession], device_id: str) -> None:
        async with session_factory() as session:
            row = (
                await session.execute(
                    select(SystemHealth).where(
                        SystemHealth.device_id == device_id, SystemHealth.component == "home_loads"
                    )
                )
            ).scalar_one_or_none()
        stored = (row.detail_json or {}).get("daily_kwh") if row else None
        if isinstance(stored, dict):
            self.day = _local_day(row.recorded_at)
            self.last_at = row.recorded_at
            self.kwh = {str(k): float(v) for k, v in stored.items() if isinstance(v, (int, float))}

    def add(self, watts: dict[str, Any], now: datetime) -> dict[str, float]:
        today = _local_day(now)
        if today != self.day:
            self.day = today
            self.last_at = None
            self.kwh = {}
        if self.last_at is not None:
            step_s = max(0.0, min(MAX_STEP_S, (now - self.last_at).total_seconds()))
            for key, value in watts.items():
                if isinstance(value, (int, float)) and value > 0:
                    self.kwh[key] = self.kwh.get(key, 0.0) + value * step_s / 3_600_000.0
        self.last_at = now
        return {key: round(value, 6) for key, value in self.kwh.items()}


def _local_day(at: datetime) -> str:
    return at.astimezone().date().isoformat()
