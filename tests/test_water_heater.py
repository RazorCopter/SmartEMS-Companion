from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import math

import pytest

from companion_collector.water_heater import WaterHeater, switch_candidates
from energy_domain.water_heater import Override, Reading, WaterHeaterConfig, heater_share, load_config, solar_part_w, surplus_w

NOON = datetime(2026, 6, 20, 10, 0, tzinfo=timezone.utc)  # 12:00 in Rome
TOPIC = "zigbee2mqtt/POW-HotWater"


class Plant:
    """A switch that obeys (or not) and a house with a given PV surplus, on a simulated clock."""

    def __init__(self, start: datetime = NOON, obeys: bool = True, **cfg) -> None:
        self.now = start
        self.obeys = obeys
        self.commands: list[tuple[datetime, bool]] = []
        self.heater = WaterHeater("Europe/Rome", "bridge/device")
        self.heater.cfg = WaterHeaterConfig(**{"mode": "auto", "topic": TOPIC, **cfg})
        self.heater.sync_topic()
        self.report("OFF", 0)

    def report(self, state: str, power: float) -> None:
        self.heater.on_message(TOPIC, json.dumps({"state": state, "power": power, "voltage": 230}).encode(), self.now)

    def run(self, minutes: float, surplus: float | None, soc: float = 100, watts: float = 1500) -> list[bool]:
        sent = []
        for _ in range(int(minutes * 12)):
            self.now += timedelta(seconds=5)
            net = None if surplus is None else surplus - self.heater.heater_w
            command = self.heater.tick(self.now, None if net is None else Reading(-net, 0, soc))
            if command is not None:
                sent.append(command)
                self.commands.append((self.now, command))
                if self.obeys:
                    self.report("ON" if command else "OFF", watts if command else 0)
        return sent


def test_surplus_ignores_the_heater_itself_and_counts_battery_charge():
    off = Reading(grid_w=-1700, battery_w=300, soc=96)
    on = Reading(grid_w=-200, battery_w=300, soc=96)
    assert surplus_w(off, 0) == surplus_w(on, 1500) == 2000
    assert solar_part_w(Reading(grid_w=400, battery_w=-100, soc=96), 1500) == 1000
    assert solar_part_w(Reading(grid_w=3000, battery_w=0, soc=96), 1500) == 0


def test_starts_after_the_delay_and_stops_when_the_surplus_ends():
    p = Plant()
    assert p.run(9, 2500) == []
    assert p.heater.verdict.phase == "CONFIRMING"
    assert p.run(2, 2500) == [True]
    assert p.run(20, 2500) == []
    assert p.heater.verdict.phase == "HEATING"
    assert p.run(4, 800) == []  # a cloud
    assert p.run(30, 2500) == []
    assert p.run(8, 800) == [False]
    assert [c["origin"] for c in p.heater.changes] == ["ems", "ems"]


def test_battery_has_priority_and_hysteresis():
    p = Plant()
    assert p.run(30, 3000, soc=94) == []
    assert p.heater.verdict.phase == "BATTERY_FIRST"
    assert p.run(11, 3000, soc=95) == [True]
    assert p.run(10, 3000, soc=86) == []
    assert p.run(1, 3000, soc=84) == [False]


DAY = datetime(2026, 7, 24, 6, 0, tzinfo=timezone.utc)  # 08:00 in Rome


def summer_day(peak_w: float, *, strategy: str = "TARGET_SOC", capacity_wh: float = 10240, **cfg) -> dict:
    """A July day with the battery at 35% at 08:00, charged by the EMS at the pace needed for 15:10.

    Same power split as the firmware: the battery gets min(request, PV - house - heater), the grid the rest.
    """
    p, soc, tank_wh, start, end = Plant(start=DAY, **cfg), 35.0, 0.0, None, None
    soc_at_deadline = None
    for step in range(11 * 720):  # until 19:00
        p.now += timedelta(seconds=5)
        hour = 8 + step / 720
        pv = max(0.0, peak_w * math.cos((hour - 13.2) / 7.3 * math.pi / 2))
        heating = bool(p.heater.switch_on) and tank_wh < 1650
        watts = 1490 if heating else 0
        if p.heater.switch_on and p.heater.heater_w != watts:
            p.report("ON", watts)
        surplus = pv - 400 - watts
        need_wh = (100 - soc) / 100 * capacity_wh / 0.9 * 1.15
        in_plan = hour < 15.5 and soc < 100
        request = max(200.0, min(1000.0, need_wh / max(0.25, 15.17 - hour))) if in_plan else None
        battery = min(request if request is not None else 2500.0, surplus) if soc < 100 else min(0.0, surplus)
        reading = Reading(battery - surplus, battery, soc, strategy if in_plan else "SELF_USE", request if in_plan else battery)
        command = p.heater.tick(p.now, reading)
        if command is not None:
            p.report("ON" if command else "OFF", 0)
            p.commands.append((p.now, command))
        soc = min(100.0, soc + battery * (0.9 if battery > 0 else 1) / 720 / capacity_wh * 100)
        if heating:
            start = start or hour
            tank_wh += watts / 720
            if tank_wh >= 1650:
                end = hour
        if soc_at_deadline is None and hour >= 15.5:
            soc_at_deadline = soc
    return {"start": start, "end": end, "soc": soc_at_deadline, "switches": len(p.commands)}


def test_summer_water_is_hot_well_before_the_battery_deadline():
    rich = summer_day(5000)
    assert rich["start"] < 11 and rich["end"] < 12.5  # only what the battery does not ask for
    tight = summer_day(2900)
    assert 12 <= tight["start"] < 12.4 and tight["end"] < 14  # the water's turn
    late = summer_day(2900, turn_minute=None)
    assert late["start"] is None or late["start"] > 14.5
    for day in (rich, tight):
        assert day["soc"] >= 94 and day["switches"] <= 6


def test_battery_keeps_its_share_until_it_is_the_turn_of_the_water():
    cfg = WaterHeaterConfig()
    share = lambda minute, soc=60.0, strategy="TARGET_SOC", hot=False: heater_share(
        cfg, minute, Reading(0, 0, soc, strategy, 900), switch_on=False, hot_today=hot)
    assert share(700) == ("PLAN", 900)
    assert share(720) == ("TURN", 0)
    assert share(720, hot=True) == share(720, soc=30) == share(720, strategy="CHARGE_FIRST") == ("PLAN", 900)
    assert share(720, strategy="SELF_USE") == (None, 0)
    assert share(700, soc=96) == ("SOC", 0)


def test_holiday_keeps_it_off_until_the_day_of_return():
    p = Plant()
    assert p.run(11, 3000) == [True]
    p.heater.cfg = p.heater.cfg.model_copy(update={"vacation_from": "2026-06-20", "vacation_until": "2026-06-22"})
    assert p.run(1, 3000) == [False]  # at once, the minimum run time does not apply
    assert p.heater.verdict.phase == "VACATION"
    p.now += timedelta(days=1)
    assert p.run(30, 3000) == []
    p.heater.override = Override(True, p.now + timedelta(minutes=30))
    assert p.run(29, 3000) == [True]
    assert p.run(2, 3000) == [False]
    p.now += timedelta(days=1)
    assert p.run(12, 3000) == [True]
    for bad in ({"vacation_until": "2026-06-22"}, {"vacation_from": "2026-06-22", "vacation_until": "2026-06-22"}, {"vacation_from": "domani"}):
        with pytest.raises(ValueError):
            WaterHeaterConfig(**bad)
    assert WaterHeaterConfig(vacation_from="2026-06-22").on_vacation(NOON.date()) is False


def test_heavy_import_stops_it_before_the_minimum_run_time():
    p = Plant(min_on_min=60)
    p.run(11, 3000)
    assert p.run(3, -2000) == [False]
    assert p.commands[-1][0] - p.commands[0][0] < timedelta(minutes=5)


def test_shadow_never_commands():
    p = Plant(mode="shadow")
    assert p.run(60, 4000) == []
    assert p.heater.verdict.phase == "SURPLUS_FOUND"


def test_outside_the_window_and_without_data_it_goes_off():
    p = Plant(start=NOON + timedelta(hours=6, minutes=40), end_minute=19 * 60)
    assert p.run(15, 3000) == [True]
    assert p.run(8, 3000) == [False]  # 19:00
    q = Plant()
    q.run(11, 3000)
    assert q.run(2.5, None) == []
    assert q.run(1, None) == [False]


def test_manual_command_and_its_end():
    p = Plant(mode="shadow")
    p.heater.override = Override(True, p.now + timedelta(minutes=30))
    assert p.run(29, -500) == [True]
    assert p.run(2, -500) == [False]
    assert p.run(30, -500) == []
    # Afterwards someone else may switch it on: a finished command no longer applies.
    p.report("ON", 1500)
    assert p.run(5, -500) == []
    assert p.heater.changes[-1]["origin"] == "external"

    q = Plant()
    q.run(11, 3000)
    q.heater.override = Override(False, q.now + timedelta(minutes=60))
    assert q.run(59, 3000) == [False]
    assert q.run(12, 3000) == [True]


def test_unconfirmed_commands_are_retried_and_reported():
    p = Plant(obeys=False)
    assert p.run(12, 3000) == [True, True, True]
    assert p.heater.command_failed
    assert p.run(10, 3000) == [True, True]


def test_full_tank_and_energy():
    p = Plant()
    p.run(11, 3000)
    p.run(59, 3000)
    today = p.heater.detail(p.now, None)["today"]
    assert today["kwh"] == pytest.approx(1.5, abs=0.05)
    assert today["solar_kwh"] == pytest.approx(today["kwh"], abs=0.01)
    assert not p.heater.full
    p.report("ON", 1)
    p.run(6, 3000)
    assert p.heater.full and p.heater.switch_on
    p.report("ON", 1500)
    p.run(1, 3000)
    assert not p.heater.full


def test_finds_the_switch_by_itself():
    metering = {"exposes": [{"type": "switch", "features": [{"property": "state"}]}, {"property": "power"}]}
    devices = [
        {"friendly_name": "Coordinator", "definition": None},
        {"friendly_name": "POW-Generale", "definition": metering},
        {"friendly_name": "POW-HotWater", "definition": metering},
        {"friendly_name": "Boiler-Temp", "definition": {"exposes": [{"property": "temperature"}]}},
    ]
    assert switch_candidates(devices) == ["zigbee2mqtt/POW-Generale", TOPIC]
    heater = WaterHeater("Europe/Rome", "bridge/device")
    assert heater.tick(NOON, None) is None and heater.verdict.phase == "NO_SWITCH"
    heater.on_message("bridge/device", b'{"state": "OFF", "power": 0}', NOON)
    assert heater.topic == "bridge/device"
    heater.sync_topic()
    heater.on_message("bridge/device", b'{"state": "ON", "power": 1500}', NOON)
    heater.tick(NOON + timedelta(minutes=6), None)  # Home Assistant no longer publishes
    assert heater.verdict.phase == "SWITCH_OFFLINE"
    heater.on_message("zigbee2mqtt/bridge/devices", json.dumps(devices).encode(), NOON)
    assert heater.sync_topic() == TOPIC
    assert heater.switch_on is None


def test_settings_reject_contradictions_and_wildcards():
    for bad in ({"on_surplus_w": 1000, "off_surplus_w": 1000}, {"soc_on_pct": 50, "soc_off_pct": 60},
                {"start_minute": 900, "end_minute": 800}, {"topic": "zigbee2mqtt/#"}):
        with pytest.raises(ValueError):
            WaterHeaterConfig(**bad)
    assert load_config({"mode": "auto", "on_surplus_w": 1, "off_surplus_w": 5}).mode == "shadow"


@pytest.mark.asyncio
async def test_day_series_holds_the_last_reading_between_reports():
    import os
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from companion_api.queries import water_heater_day
    from companion_db.models import MqttMessage, TelemetrySample

    dsn = os.getenv("TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("Set TEST_DATABASE_URL to run DB integration tests")
    engine = create_async_engine(dsn)
    topic = "test/heater-day"
    try:
        async with async_sessionmaker(engine)() as session:
            for minute, payload in ((-30, {"state": "OFF", "power": 3}), (5, {"state": "ON", "power": 1500}), (12, {"state": "OFF", "power": 0})):
                session.add(MqttMessage(received_at=NOON + timedelta(minutes=minute), topic=topic, payload_json=payload))
            session.add(TelemetrySample(source_timestamp=NOON + timedelta(minutes=6), device_id=topic, uptime_ms=1, grid_w=-300, battery_w=200, soc=97))
            await session.flush()
            rows = await water_heater_day(session, topic, topic, NOON, NOON + timedelta(minutes=20))
            await session.rollback()
        assert [r["heater_w"] for r in rows] == [0, 1500, 600, 0]
        assert [r["surplus_w"] for r in rows] == [None, 2000, None, None]
    finally:
        await engine.dispose()
