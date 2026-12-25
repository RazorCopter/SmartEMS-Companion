"""Records the moments when the BMS rewrites the SOC without the energy to explain it.

The SOC can jump when the BMS recalibrates, typically near full charge. A jump is a change of
at least ``MIN_JUMP`` points that the measured battery power does not account for. Jumps in the
same direction close to each other are one event.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from companion_db.models import EmsEvent

logger = logging.getLogger(__name__)

EVENT_TYPE = "BMS_CALIBRATION"
MIN_JUMP = 3.0
MAX_SAMPLE_GAP = timedelta(minutes=10)
EPISODE_GAP = timedelta(hours=3)
RESCAN = timedelta(hours=48)
CAPACITY_WH = 10240.0
LOCAL_TZ = ZoneInfo("Europe/Rome")

# Readings of 0% are Modbus glitches, so they are skipped rather than counted as jumps.
_JUMPS_SQL = text(
    """
    WITH s AS (
        SELECT source_timestamp AS t, soc, battery_w,
               LAG(source_timestamp) OVER w AS prev_t,
               LAG(soc) OVER w AS prev_soc,
               LAG(battery_w) OVER w AS prev_w
        FROM telemetry_samples
        WHERE device_id = :dev AND source_timestamp >= :since AND soc > 0
        WINDOW w AS (ORDER BY source_timestamp)
    )
    SELECT prev_t, t, prev_soc, soc, prev_w, battery_w
    FROM s
    WHERE ABS(soc - prev_soc) >= :min_jump
    ORDER BY t
    """
)


@dataclass
class Episode:
    start: datetime
    end: datetime
    soc_from: float
    soc_to: float
    jumps: int = 1

    @property
    def rising(self) -> bool:
        return self.soc_to > self.soc_from


def is_unexplained(prev_t: datetime, t: datetime, prev_soc: float, soc: float,
                   prev_w: float | None, w: float | None, capacity_wh: float = CAPACITY_WH) -> bool:
    if t - prev_t > MAX_SAMPLE_GAP:
        return False
    watts = [v for v in (prev_w, w) if v is not None]
    mean_w = sum(watts) / len(watts) if watts else 0.0
    measured = mean_w * (t - prev_t).total_seconds() / 3600.0 / capacity_wh * 100.0
    return abs((soc - prev_soc) - measured) >= MIN_JUMP


def find_episodes(rows) -> list[Episode]:
    """``rows`` are (prev_t, t, prev_soc, soc, prev_w, w) tuples ordered by time."""
    episodes: list[Episode] = []
    for prev_t, t, prev_soc, soc, prev_w, w in rows:
        if not is_unexplained(prev_t, t, prev_soc, soc, prev_w, w):
            continue
        last = episodes[-1] if episodes else None
        if last and t - last.end <= EPISODE_GAP and last.rising == (soc > prev_soc):
            last.end, last.soc_to, last.jumps = t, soc, last.jumps + 1
        else:
            episodes.append(Episode(start=t, end=t, soc_from=prev_soc, soc_to=soc))
    return episodes


def describe(ep: Episode) -> tuple[str, str]:
    title = f"Calibrazione BMS: SOC da {ep.soc_from:.0f}% a {ep.soc_to:.0f}%"
    start, end = ep.start.astimezone(LOCAL_TZ), ep.end.astimezone(LOCAL_TZ)
    when = f"alle {start:%H:%M}" if start == end else f"tra le {start:%H:%M} e le {end:%H:%M}"
    steps = "uno scatto" if ep.jumps == 1 else f"{ep.jumps} scatti"
    detail = (f"Il BMS ha corretto il SOC di {ep.soc_to - ep.soc_from:+.0f} punti in {steps} {when}, "
              "senza energia misurata che lo spieghi.")
    return title, detail


def _overlaps(stored: dict, ep: Episode) -> bool:
    start = datetime.fromisoformat(stored["started_at"])
    end = datetime.fromisoformat(stored["ended_at"])
    return ep.start <= end and ep.end >= start


async def sync_calibration_events(session: AsyncSession, device_id: str, since: datetime) -> int:
    """Creates or extends the events for the jumps found from ``since``. Safe to run again."""
    stored = list((await session.execute(
        select(EmsEvent).where(
            EmsEvent.device_id == device_id,
            EmsEvent.event_type == EVENT_TYPE,
            EmsEvent.occurred_at >= since - RESCAN,
        ))).scalars())
    # An event still open at ``since`` is read again from its own start, so it is rebuilt whole.
    for event in stored:
        if datetime.fromisoformat(event.metadata_json["ended_at"]) >= since - EPISODE_GAP:
            since = min(since, datetime.fromisoformat(event.metadata_json["started_at"]) - MAX_SAMPLE_GAP)
    rows = (await session.execute(
        _JUMPS_SQL, {"dev": device_id, "since": since, "min_jump": MIN_JUMP})).fetchall()
    episodes = find_episodes(rows)
    created = 0
    for ep in episodes:
        event = next((e for e in stored if _overlaps(e.metadata_json, ep)), None)
        if not event:
            event = EmsEvent(device_id=device_id, event_type=EVENT_TYPE, severity="info")
            session.add(event)
            stored.append(event)
            created += 1
        event.occurred_at = ep.start
        event.title, event.detail = describe(ep)
        event.metadata_json = {"started_at": ep.start.isoformat(), "ended_at": ep.end.isoformat(),
                               "soc_from": ep.soc_from, "soc_to": ep.soc_to, "jumps": ep.jumps}
    return created


async def bms_calibration_loop(session_factory: async_sessionmaker[AsyncSession], device_id: str,
                               interval_s: float = 300.0) -> None:
    since = datetime(2000, 1, 1, tzinfo=timezone.utc)  # first pass covers the whole history
    while True:
        try:
            async with session_factory() as session:
                created = await sync_calibration_events(session, device_id, since)
                await session.commit()
            if created:
                logger.info("Recorded %d BMS calibration event(s)", created)
            since = datetime.now(timezone.utc) - RESCAN
        except Exception as exc:
            logger.warning("BMS calibration scan failed: %s", exc)
        await asyncio.sleep(interval_s)
