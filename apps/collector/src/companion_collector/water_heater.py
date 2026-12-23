"""Drives the water heater switch over MQTT: broker and Zigbee2MQTT only, no cloud and no Home Assistant."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
import math
import re
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from companion_db.models import CompanionSetting, SystemHealth
from energy_domain.water_heater import (
    IDLE_W,
    OVERRIDE_KEY,
    SETTINGS_KEY,
    Override,
    Reading,
    SurplusRules,
    Verdict,
    WaterHeaterConfig,
    load_config,
    load_override,
    solar_part_w,
    surplus_w,
)

if TYPE_CHECKING:
    import aiomqtt

    from .ingestor import IngestionEngine

logger = logging.getLogger("companion.collector.water_heater")

COMPONENT = "water_heater"
Z2M_DEVICES_TOPIC = "zigbee2mqtt/bridge/devices"
NAME_HINT = re.compile(r"hot.?water|scaldabagno|scaldacqua|water.?heater|boiler|velis", re.IGNORECASE)

TICK_S = 5.0
TELEMETRY_MAX_AGE_S = 60.0
#: Longer than for telemetry: the plan changes slowly, and losing it switches the heater off.
DECISION_MAX_AGE_S = 180.0
CONFIRM_S = 20.0
MAX_ATTEMPTS = 3
RETRY_AFTER_FAILURE_S = 300.0
FULL_AFTER_S = 300.0
KEEP_DAYS = 31
#: The Home Assistant bridge publishes every minute; Zigbee2MQTT reports only changes, so it has no such limit.
BRIDGE_MAX_AGE_S = 300.0


def switch_candidates(devices: Any) -> list[str]:
    """Topics of the Zigbee2MQTT devices that have both an on/off state and a power meter."""
    found = []
    for device in devices if isinstance(devices, list) else []:
        name = device.get("friendly_name") if isinstance(device, dict) else None
        exposes = ((device.get("definition") or {}).get("exposes") or []) if name else []
        flat = [f for e in exposes if isinstance(e, dict) for f in (e, *(e.get("features") or [])) if isinstance(f, dict)]
        properties = {f.get("property") for f in flat}
        if {"state", "power"} <= properties:
            found.append(f"zigbee2mqtt/{name}")
    return sorted(found)


class WaterHeater:
    def __init__(self, tz_name: str, bridge_topic: str) -> None:
        self.tz = ZoneInfo(tz_name)
        #: Same protocol as Zigbee2MQTT, published by deploy/ha/afore_water_heater.yaml for other switches.
        self.bridge_topic = bridge_topic
        self.cfg = WaterHeaterConfig()
        self.override: Override | None = None
        self.override_done: str | None = None
        self.rules = SurplusRules()
        self.verdict = Verdict(None, "NO_SWITCH")

        self.candidates: list[str] = []
        self.bridge_seen = False
        self.switch_on: bool | None = None
        self.switched_at: datetime | None = None
        self.available = True
        self.meter: dict[str, float] = {}
        self.meter_at: datetime | None = None
        self.rated_w: float | None = None
        self.idle_since: datetime | None = None
        self.full = False
        self.full_at: datetime | None = None

        self.command: bool | None = None
        self.command_at: datetime | None = None
        self.command_reason: str | None = None
        self.attempts = 0
        self.failure_reported = False
        self.changes: list[dict[str, Any]] = []

        self.days: dict[str, dict[str, float]] = {}
        self._energy_at: datetime | None = None
        self._topic: str | None = None

    # -- topic -----------------------------------------------------------------------------------

    @property
    def topic(self) -> str | None:
        """Configured topic, else the first metering switch named like a water heater, else the HA bridge."""
        if self.cfg.topic.strip():
            return self.cfg.topic.strip().strip("/")
        named = [t for t in self.candidates if NAME_HINT.search(t)]
        return named[0] if named else self.bridge_topic if self.bridge_seen else None

    def sync_topic(self) -> str | None:
        """Forgets the readings of the previous switch; returns the topic when it has just changed."""
        if self.topic == self._topic:
            return None
        self._topic = self.topic
        self.switch_on = self.switched_at = self.meter_at = None
        self.command = self.command_at = None
        self.attempts = 0
        self.available = True
        self.meter = {}
        return self._topic

    # -- inbound ---------------------------------------------------------------------------------

    def on_message(self, topic: str, raw: bytes, now: datetime) -> bool:
        """True when the message belongs to the heater and should be stored as a reading."""
        if topic == Z2M_DEVICES_TOPIC:
            try:
                self.candidates = switch_candidates(json.loads(raw))
            except ValueError:
                logger.warning("Zigbee2MQTT device list is not valid JSON")
            return False
        if topic == self.bridge_topic:
            self.bridge_seen = True
        current = self._topic or self.topic
        if current is None or not topic.startswith(current):
            return False
        if topic == f"{current}/availability":
            text = raw.decode("utf-8", errors="ignore")
            self.available = "offline" not in text
            return False
        if topic != current:
            return False
        try:
            data = json.loads(raw)
        except ValueError:
            return False
        if not isinstance(data, dict):
            return False
        for key in ("power", "voltage", "current", "energy"):
            value = data.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
                self.meter[key] = float(value)
        self.meter_at = now
        self.available = True
        state = str(data.get("state") or "").upper()
        if state in ("ON", "OFF"):
            self._on_state(state == "ON", now)
        return True

    def _on_state(self, on: bool, now: datetime) -> None:
        previous, self.switch_on = self.switch_on, on
        if self.command is on:
            origin, reason = "ems", self.command_reason
            self.command, self.attempts, self.failure_reported = None, 0, False
        else:
            origin, reason = "external", None
        if previous is None or previous is on:
            return
        self.switched_at = now
        self.idle_since = None
        if on:
            self.full = False
        self.changes.append({"on": on, "origin": origin, "reason": reason, "at": now})

    # -- decision --------------------------------------------------------------------------------

    @property
    def heater_w(self) -> float:
        return self.meter.get("power", 0.0) if self.switch_on else 0.0

    def tick(self, now: datetime, reading: Reading | None) -> bool | None:
        """Updates energy and verdict. Returns the state to command now, or None."""
        self._add_energy(now, reading)
        if self.topic is None:
            self.verdict = Verdict(None, "NO_SWITCH")
            return None
        if self._topic == self.bridge_topic and self.meter_at and (now - self.meter_at).total_seconds() > BRIDGE_MAX_AGE_S:
            self.available = False
        if self.switch_on is None or not self.available:
            self.verdict = Verdict(None, "SWITCH_OFFLINE")
            return None

        local = now.astimezone(self.tz)
        self.verdict = self.rules.decide(
            self.cfg, now, local.hour * 60 + local.minute, reading,
            switch_on=self.switch_on, heater_w=self.heater_w, switched_at=self.switched_at,
            hot_today=self.full_at is not None and self.full_at.astimezone(self.tz).date() == local.date(),
            vacation=self.cfg.on_vacation(local.date()),
        )
        target = self.verdict.target if self.cfg.mode == "auto" else None
        if self.override:
            until = self.override.until.isoformat()
            if now < self.override.until:
                target = self.override.on
                left = math.ceil((self.override.until - now).total_seconds())
                self.verdict = Verdict(target, "MANUAL_ON" if target else "MANUAL_OFF", left)
            elif self.override_done != until:
                # In auto the rules take over from here; in shadow nobody else would end a timed "on".
                if self.cfg.mode == "auto" or not self.override.on or not self.switch_on:
                    self.override_done = until
                else:
                    target = False
                    self.verdict = Verdict(False, "MANUAL_END")
        return self._command(target, now)

    def _command(self, target: bool | None, now: datetime) -> bool | None:
        if target is None or target is self.switch_on:
            # A command just sent may still be confirmed: it must not look like someone else's.
            if self.command_at is None or (now - self.command_at).total_seconds() >= CONFIRM_S:
                self.command, self.attempts = None, 0
            return None
        if self.command is target and self.command_at is not None:
            pause = CONFIRM_S if self.attempts < MAX_ATTEMPTS else RETRY_AFTER_FAILURE_S
            if (now - self.command_at).total_seconds() < pause:
                return None
        elif self.command is not target:
            self.attempts = 0
        self.command, self.command_at, self.command_reason = target, now, self.verdict.phase
        self.attempts += 1
        return target

    @property
    def command_failed(self) -> bool:
        return self.command is not None and self.attempts >= MAX_ATTEMPTS

    # -- energy ----------------------------------------------------------------------------------

    def _add_energy(self, now: datetime, reading: Reading | None) -> None:
        step_s = min(60.0, max(0.0, (now - self._energy_at).total_seconds())) if self._energy_at else 0.0
        self._energy_at = now
        day = self.days.setdefault(now.astimezone(self.tz).date().isoformat(), {"kwh": 0.0, "solar_kwh": 0.0, "on_s": 0.0})
        for old in sorted(self.days)[:-KEEP_DAYS]:
            del self.days[old]
        if not self.switch_on or not self.available:
            self.idle_since = None
            return
        watts = self.heater_w
        if watts >= IDLE_W:
            self.idle_since, self.full = None, False
            day["on_s"] += step_s
            if self.switched_at is None or (now - self.switched_at).total_seconds() >= 60:
                self.rated_w = watts
        elif "power" in self.meter:
            self.idle_since = self.idle_since or now
            if not self.full and (now - self.idle_since).total_seconds() >= FULL_AFTER_S:
                self.full, self.full_at = True, now
        day["kwh"] += watts * step_s / 3_600_000
        if reading is not None:
            day["solar_kwh"] += solar_part_w(reading, watts) * step_s / 3_600_000

    # -- outbound --------------------------------------------------------------------------------

    def detail(self, now: datetime, reading: Reading | None) -> dict[str, Any]:
        def iso(at: datetime | None) -> str | None:
            return at.isoformat() if at else None

        today = self.days.get(now.astimezone(self.tz).date().isoformat(), {})
        manual = self.override if self.override and now < self.override.until else None
        return {
            "mode": self.cfg.mode,
            "phase": self.verdict.phase,
            "wait_s": self.verdict.wait_s,
            "topic": self.topic,
            "candidates": self.candidates,
            "available": self.available,
            "switch_on": self.switch_on,
            "switched_at": iso(self.switched_at),
            "power_w": self.meter.get("power"),
            "voltage_v": self.meter.get("voltage"),
            "current_a": self.meter.get("current"),
            "meter_at": iso(self.meter_at),
            "rated_w": self.rated_w,
            "full": self.full,
            "full_at": iso(self.full_at),
            "surplus_w": None if reading is None else round(surplus_w(reading, self.heater_w)),
            "surplus_avg_w": None if self.rules.average_w is None else round(self.rules.average_w),
            "share": self.rules.share,
            "reserved_w": round(self.rules.reserved_w),
            "soc": None if reading is None else reading.soc,
            "command_failed": self.command_failed,
            "override": {"on": manual.on, "until": iso(manual.until)} if manual else None,
            "override_done": self.override_done,
            "today": {k: round(v, 4) for k, v in today.items()},
            "days": {d: {k: round(v, 4) for k, v in values.items()} for d, values in self.days.items()},
            "thresholds": self.cfg.model_dump(exclude={"mode", "topic"}),
        }

    async def restore(self, session_factory: async_sessionmaker[AsyncSession], device_id: str) -> None:
        async with session_factory() as session:
            row = (
                await session.execute(
                    select(SystemHealth).where(SystemHealth.device_id == device_id, SystemHealth.component == COMPONENT)
                )
            ).scalar_one_or_none()
        stored = (row.detail_json or {}) if row else {}
        for day, values in (stored.get("days") or {}).items():
            self.days[str(day)] = {k: float(values.get(k) or 0.0) for k in ("kwh", "solar_kwh", "on_s")}
        self.rated_w = stored.get("rated_w")
        self.override_done = stored.get("override_done")
        self.full = bool(stored.get("full"))
        if stored.get("full_at"):
            self.full_at = datetime.fromisoformat(stored["full_at"])


EVENT_REASONS = {
    "SURPLUS_FOUND": "surplus solare sopra la soglia",
    "SURPLUS_LOST": "surplus solare finito",
    "BATTERY_FIRST": "batteria sotto la soglia: ha la precedenza",
    "GRID_IMPORT": "prelievo dalla rete oltre il limite",
    "OUTSIDE_WINDOW": "fuori dalla fascia oraria",
    "VACATION": "modalità vacanza",
    "NO_DATA": "misure dell'impianto non disponibili",
    "MANUAL_ON": "comando manuale",
    "MANUAL_OFF": "comando manuale",
    "MANUAL_END": "fine dell'accensione manuale",
}


def current_reading(engine: IngestionEngine, now: datetime) -> Reading | None:
    tel, at = engine.state.last_telemetry_payload, engine.state.last_telemetry_ts
    if tel is None or at is None or abs((now - at).total_seconds()) > TELEMETRY_MAX_AGE_S or tel.fault:
        return None
    if tel.telemetry_valid is False or tel.grid_w is None or tel.battery_w is None or tel.soc is None:
        return None
    dec, dec_at = engine.state.latest_decision, engine.state.latest_decision_ts
    if dec is None or dec_at is None or abs((now - dec_at).total_seconds()) > DECISION_MAX_AGE_S:
        return Reading(float(tel.grid_w), float(tel.battery_w), float(tel.soc))
    return Reading(float(tel.grid_w), float(tel.battery_w), float(tel.soc), dec.strategy, dec.candidate_w)


async def water_heater_loop(
    client: aiomqtt.Client,
    heater: WaterHeater,
    engine: IngestionEngine,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    heater._topic = None  # a new connection has no subscriptions yet
    discovering = False
    subscribed: str | None = None
    while True:
        try:
            if not discovering:
                await client.subscribe(Z2M_DEVICES_TOPIC, qos=0)
                await client.subscribe(heater.bridge_topic, qos=1)
                discovering = True
            async with session_factory() as session:
                cfg_row = await session.get(CompanionSetting, SETTINGS_KEY)
                override_row = await session.get(CompanionSetting, OVERRIDE_KEY)
                heater.cfg = load_config(cfg_row.value_json if cfg_row else None)
                heater.override = load_override(override_row.value_json if override_row else None)

            topic = heater.sync_topic()
            if topic:
                if subscribed:
                    await client.unsubscribe(subscribed)
                    await client.unsubscribe(f"{subscribed}/availability")
                await client.subscribe(topic, qos=1)
                await client.subscribe(f"{topic}/availability", qos=1)
                # The last state is not always retained: ask for it.
                await client.publish(f"{topic}/get", json.dumps({"state": ""}), qos=1)
                subscribed = topic

            now = datetime.now(timezone.utc)
            reading = current_reading(engine, now)
            target = heater.tick(now, reading)
            if target is not None:
                logger.info("Water heater %s (%s)", "ON" if target else "OFF", heater.command_reason)
                await client.publish(f"{heater.topic}/set", json.dumps({"state": "ON" if target else "OFF"}), qos=1)

            changes, heater.changes = heater.changes, []
            for change in changes:
                await engine.record_event(
                    occurred_at=change["at"],
                    event_type="WATER_HEATER_ON" if change["on"] else "WATER_HEATER_OFF",
                    title=f"Scaldabagno {'acceso' if change['on'] else 'spento'}",
                    detail=EVENT_REASONS.get(change["reason"] or "", "comandato fuori dal Companion"),
                    metadata={"origin": change["origin"], "reason": change["reason"]},
                )
            if heater.command_failed and not heater.failure_reported:
                heater.failure_reported = True
                await engine.record_event(
                    occurred_at=now, event_type="WATER_HEATER_COMMAND_FAILED", severity="warning",
                    title="Scaldabagno: comando non eseguito",
                    detail=f"L'interruttore non ha confermato {'l’accensione' if heater.command else 'lo spegnimento'} "
                           f"dopo {MAX_ATTEMPTS} tentativi: si riprova ogni 5 minuti",
                    metadata={"command": heater.command, "topic": heater.topic},
                )
            status = "offline" if heater.verdict.phase in ("NO_SWITCH", "SWITCH_OFFLINE") else (
                "degraded" if heater.command_failed or reading is None else "online"
            )
            await engine.update_component_health(COMPONENT, status, heater.detail(now, reading))
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            # Never stops the ingestion: a lost connection is handled by mqtt_loop, which restarts this one.
            logger.warning("Water heater cycle failed: %s", exc)
        await asyncio.sleep(TICK_S)
