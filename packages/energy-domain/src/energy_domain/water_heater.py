"""Water heater used as a thermal store for the PV surplus: settings and on/off rules, without I/O.

The heater keeps its own thermostat. The only actuator is the metering switch upstream of it.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

SETTINGS_KEY = "water_heater_config"
OVERRIDE_KEY = "water_heater_override"

#: Below this the thermostat is open: the switch is closed but nothing is being heated.
IDLE_W = 50.0
#: Averaging window, so that a kettle or a passing cloud does not restart the timers.
SMOOTHING_S = 60.0
#: Without a reading for this long, the rules no longer know whether there is surplus.
STALE_AFTER_S = 180.0
IMPORT_CUTOFF_S = 60.0


class WaterHeaterConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    #: shadow = rules are evaluated and shown, the switch is left alone.
    mode: Literal["shadow", "auto"] = "shadow"
    #: MQTT topic of the metering switch. Empty = look for it among the Zigbee2MQTT devices.
    topic: str = Field(default="", max_length=255, pattern=r"^[^+#\x00]*$")

    on_surplus_w: int = Field(default=1600, ge=100, le=10000)
    off_surplus_w: int = Field(default=1100, ge=-5000, le=10000)
    soc_on_pct: int = Field(default=95, ge=0, le=100)
    soc_off_pct: int = Field(default=85, ge=0, le=100)
    max_import_w: int = Field(default=800, ge=0, le=10000)

    on_delay_min: int = Field(default=10, ge=0, le=120)
    off_delay_min: int = Field(default=5, ge=0, le=120)
    min_on_min: int = Field(default=15, ge=0, le=240)
    min_off_min: int = Field(default=10, ge=0, le=240)
    start_minute: int = Field(default=8 * 60, ge=0, le=1439)
    end_minute: int = Field(default=19 * 60, ge=1, le=1440)

    #: Tank size, only to turn energy into degrees. None = not shown.
    liters: int | None = Field(default=None, ge=10, le=1000)

    @model_validator(mode="after")
    def _coherent(self) -> WaterHeaterConfig:
        if self.off_surplus_w >= self.on_surplus_w:
            raise ValueError("La soglia di spegnimento deve essere più bassa di quella di accensione")
        if self.soc_off_pct > self.soc_on_pct:
            raise ValueError("Il SOC di spegnimento non può superare quello di accensione")
        if self.end_minute <= self.start_minute:
            raise ValueError("La fascia oraria deve finire dopo l'inizio")
        return self


def load_config(stored: object) -> WaterHeaterConfig:
    """Stored settings, or the defaults (which never act on the switch) when they are not usable."""
    try:
        return WaterHeaterConfig.model_validate(stored if isinstance(stored, dict) else {})
    except ValueError:
        return WaterHeaterConfig()


@dataclass(frozen=True)
class Override:
    on: bool
    until: datetime


def load_override(stored: object) -> Override | None:
    if not isinstance(stored, dict) or not isinstance(stored.get("on"), bool):
        return None
    try:
        until = datetime.fromisoformat(str(stored.get("until")))
    except ValueError:
        return None
    return Override(stored["on"], until) if until.tzinfo else None


@dataclass(frozen=True)
class Reading:
    """Plant state. Signs as in the telemetry: grid + = import, battery + = charge."""

    grid_w: float
    battery_w: float
    soc: float


@dataclass(frozen=True)
class Verdict:
    #: True/False = the switch should be on/off now, None = leave it as it is.
    target: bool | None
    phase: str
    #: Seconds left on the timer that is running, if any.
    wait_s: int | None = None


def surplus_w(reading: Reading, heater_w: float) -> float:
    """PV power left once the house is served, as if the heater were off.

    Battery charge counts as available: the battery comes first through the SOC thresholds.
    """
    return -reading.grid_w + reading.battery_w + heater_w


def solar_part_w(reading: Reading, heater_w: float) -> float:
    """Share of the heater's power that is neither bought nor taken from the battery."""
    return min(heater_w, max(0.0, heater_w - max(0.0, reading.grid_w) - max(0.0, -reading.battery_w)))


class SurplusRules:
    """Timers and hysteresis around `surplus_w`."""

    def __init__(self) -> None:
        self.average_w: float | None = None
        self._at: datetime | None = None
        self._last_reading_at: datetime | None = None
        self._enough_since: datetime | None = None
        self._short_since: datetime | None = None
        self._import_since: datetime | None = None

    def _reset_timers(self) -> None:
        self._enough_since = self._short_since = self._import_since = None

    def decide(
        self,
        cfg: WaterHeaterConfig,
        now: datetime,
        minute_of_day: int,
        reading: Reading | None,
        *,
        switch_on: bool,
        heater_w: float,
        switched_at: datetime | None,
    ) -> Verdict:
        if reading is None:
            self._reset_timers()
            self.average_w = self._at = None
            if self._last_reading_at is None:
                self._last_reading_at = now
            stale_s = (now - self._last_reading_at).total_seconds()
            if switch_on and stale_s >= STALE_AFTER_S:
                return Verdict(False, "NO_DATA")
            return Verdict(None, "NO_DATA", max(0, math.ceil(STALE_AFTER_S - stale_s)) if switch_on else None)

        self._last_reading_at = now
        value = surplus_w(reading, heater_w if switch_on else 0.0)
        if self.average_w is None or self._at is None:
            self.average_w = value
        else:
            dt = max(0.0, (now - self._at).total_seconds())
            self.average_w += (value - self.average_w) * (1.0 - math.exp(-dt / SMOOTHING_S))
        self._at = now

        if not cfg.start_minute <= minute_of_day < cfg.end_minute:
            self._reset_timers()
            return Verdict(False if switch_on else None, "OUTSIDE_WINDOW")

        def running(since: datetime | None, minutes: float) -> int:
            return max(0, math.ceil(minutes * 60 - (now - since).total_seconds())) if since else 0

        if switch_on:
            self._enough_since = None
            if reading.soc < cfg.soc_off_pct:
                return Verdict(False, "BATTERY_FIRST")
            self._import_since = (self._import_since or now) if reading.grid_w > cfg.max_import_w else None
            if self._import_since and (now - self._import_since).total_seconds() >= IMPORT_CUTOFF_S:
                return Verdict(False, "GRID_IMPORT")
            if self.average_w >= cfg.off_surplus_w:
                self._short_since = None
                return Verdict(None, "HEATING")
            self._short_since = self._short_since or now
            left = max(running(self._short_since, cfg.off_delay_min), running(switched_at, cfg.min_on_min))
            return Verdict(None, "FADING", left) if left else Verdict(False, "SURPLUS_LOST")

        self._short_since = self._import_since = None
        if reading.soc < cfg.soc_on_pct:
            self._enough_since = None
            return Verdict(None, "BATTERY_FIRST")
        if self.average_w < cfg.on_surplus_w:
            self._enough_since = None
            return Verdict(None, "WAITING_SURPLUS")
        self._enough_since = self._enough_since or now
        left = max(running(self._enough_since, cfg.on_delay_min), running(switched_at, cfg.min_off_min))
        return Verdict(None, "CONFIRMING", left) if left else Verdict(True, "SURPLUS_FOUND")
