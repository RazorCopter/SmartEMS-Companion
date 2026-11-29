from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import logging
import re
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from companion_db.models import CompanionSetting, EnergySample
from energy_domain import EnergyTotals, compute_kpis

from .config import CollectorSettings

if TYPE_CHECKING:
    import aiomqtt

logger = logging.getLogger("companion.collector.mqtt_pub")

DEFAULT_MPPT_PV_CORRECTION_PCT = -9.0


@dataclass(frozen=True)
class EffectiveMqttConfig:
    enabled: bool
    host: str
    port: int
    tls: bool
    username: str
    password: str
    base_topic: str
    sem_topic_prefix: str
    publish_enabled: bool
    publish_prefix: str
    publish_interval_s: int
    ha_discovery_enabled: bool
    ha_discovery_prefix: str
    device_id: str
    timezone: str


def resolve_effective_mqtt_config(
    settings: CollectorSettings,
    stored: dict[str, Any] | None,
) -> EffectiveMqttConfig:
    s = stored if isinstance(stored, dict) else {}
    base = str(s.get("base_topic", settings.mqtt_base_topic) or settings.mqtt_base_topic).strip().strip("/")
    if not base:
        base = "afore/afore-ems/v1"
    return EffectiveMqttConfig(
        enabled=bool(s.get("enabled", settings.mqtt_enabled)),
        host=str(s.get("host", settings.mqtt_host) or "").strip(),
        port=int(s.get("port", settings.mqtt_port) or 1883),
        tls=bool(s.get("tls", settings.mqtt_tls)),
        username=str(s.get("username", settings.mqtt_user) or "").strip(),
        password=str(s.get("password", settings.mqtt_password) or ""),
        base_topic=base,
        sem_topic_prefix=f"{base}/sem",
        publish_enabled=bool(s.get("publish_enabled", settings.mqtt_publish_enabled)),
        publish_prefix=str(s.get("publish_prefix", settings.mqtt_publish_prefix) or "companion").strip().strip("/") or "companion",
        publish_interval_s=max(10, min(3600, int(s.get("publish_interval_s", settings.mqtt_publish_interval_s) or 20))),
        ha_discovery_enabled=bool(s.get("ha_discovery_enabled", settings.ha_discovery_enabled)),
        ha_discovery_prefix=str(s.get("ha_discovery_prefix", settings.ha_discovery_prefix) or "homeassistant").strip().strip("/") or "homeassistant",
        device_id=settings.device_id,
        timezone=settings.timezone,
    )


async def load_effective_mqtt_config(
    session_factory: async_sessionmaker[AsyncSession],
    settings: CollectorSettings,
) -> EffectiveMqttConfig:
    try:
        async with session_factory() as session:
            row = await session.get(CompanionSetting, "mqtt_config")
            return resolve_effective_mqtt_config(settings, row.value_json if row else None)
    except Exception as exc:
        logger.debug("Using env MQTT config fallback (DB read failed: %s)", exc)
        return resolve_effective_mqtt_config(settings, None)

# Home Assistant MQTT Discovery definitions for Companion daily energy & KPIs
HA_SENSOR_SPECS: tuple[dict[str, Any], ...] = (
    {
        "key": "pv_kwh",
        "name": "Produzione FV Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:solar-power",
        "precision": 2,
    },
    {
        "key": "load_kwh",
        "name": "Consumo Casa Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:home-lightning-bolt",
        "precision": 2,
    },
    {
        "key": "grid_import_kwh",
        "name": "Rete Import Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:transmission-tower-import",
        "precision": 2,
    },
    {
        "key": "grid_export_kwh",
        "name": "Rete Export Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:transmission-tower-export",
        "precision": 2,
    },
    {
        "key": "battery_charge_kwh",
        "name": "Batteria Carica Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:battery-charging",
        "precision": 2,
    },
    {
        "key": "battery_discharge_kwh",
        "name": "Batteria Scarica Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:battery-arrow-down",
        "precision": 2,
    },
    {
        "key": "self_consumed_pv_kwh",
        "name": "Autoconsumo FV Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:solar-power-variant",
        "precision": 2,
    },
    {
        "key": "losses_kwh",
        "name": "Perdite Inverter Oggi",
        "unit": "kWh",
        "device_class": "energy",
        "state_class": "total_increasing",
        "icon": "mdi:flash-alert",
        "precision": 2,
    },
    {
        "key": "self_consumption_pct",
        "name": "Autoconsumo",
        "unit": "%",
        "device_class": None,
        "state_class": "measurement",
        "icon": "mdi:percent",
        "precision": 1,
    },
    {
        "key": "self_sufficiency_pct",
        "name": "Autosufficienza",
        "unit": "%",
        "device_class": None,
        "state_class": "measurement",
        "icon": "mdi:shield-sun",
        "precision": 1,
    },
)


def _sanitize_node_id(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw.strip()).strip("_").lower()
    return cleaned or "afore_ems"


def build_discovery_messages(cfg: EffectiveMqttConfig) -> list[tuple[str, dict[str, Any]]]:
    base = cfg.base_topic.rstrip("/")
    prefix = cfg.publish_prefix.strip("/") or "companion"
    ha_prefix = cfg.ha_discovery_prefix.strip("/") or "homeassistant"
    node_id = _sanitize_node_id(cfg.device_id)

    state_topic = f"{base}/{prefix}/energy/today"
    avail_topic = f"{base}/{prefix}/availability"

    device_block = {
        "identifiers": [f"{node_id}_{prefix}"],
        "name": "Afore EMS Companion",
        "manufacturer": "Afore EMS",
        "model": "Companion TimescaleDB",
    }

    messages: list[tuple[str, dict[str, Any]]] = []
    for spec in HA_SENSOR_SPECS:
        key = spec["key"]
        uid = f"{node_id}_{prefix}_{key}"
        config_topic = f"{ha_prefix}/sensor/{uid}/config"
        payload: dict[str, Any] = {
            "name": spec["name"],
            "unique_id": uid,
            "object_id": uid,
            "state_topic": state_topic,
            "availability_topic": avail_topic,
            "payload_available": "online",
            "payload_not_available": "offline",
            "value_template": f"{{{{ value_json.{key} }}}}",
            "unit_of_measurement": spec["unit"],
            "state_class": spec["state_class"],
            "icon": spec["icon"],
            "suggested_display_precision": spec["precision"],
            "device": device_block,
        }
        if spec["device_class"]:
            payload["device_class"] = spec["device_class"]
        messages.append((config_topic, payload))
    return messages


async def _load_mppt_correction_pct(session: AsyncSession) -> float:
    row = await session.get(CompanionSetting, "mppt_pv_correction_pct")
    if row is not None and isinstance(row.value_json, dict):
        raw_val = row.value_json.get("value")
        if isinstance(raw_val, (int, float)):
            return max(-30.0, min(15.0, float(raw_val)))
    return DEFAULT_MPPT_PV_CORRECTION_PCT


async def compute_today_mqtt_payload(
    session: AsyncSession,
    device_id: str,
    tz_name: str = "Europe/Rome",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    now = now_utc or datetime.now(timezone.utc)
    tz = ZoneInfo(tz_name)
    local_now = now.astimezone(tz)
    today_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)

    row = (
        await session.execute(
            select(
                func.sum(EnergySample.pv_wh).label("pv_wh"),
                func.sum(EnergySample.load_wh).label("load_wh"),
                func.sum(EnergySample.grid_import_wh).label("grid_import_wh"),
                func.sum(EnergySample.grid_export_wh).label("grid_export_wh"),
                func.sum(EnergySample.battery_charge_wh).label("battery_charge_wh"),
                func.sum(EnergySample.battery_discharge_wh).label("battery_discharge_wh"),
                func.sum(EnergySample.self_consumed_pv_wh).label("self_consumed_pv_wh"),
                func.sum(EnergySample.valid_seconds).label("valid_seconds"),
                func.sum(EnergySample.gap_seconds).label("gap_seconds"),
            ).where(
                EnergySample.device_id == device_id,
                EnergySample.bucket_start >= today_start,
                EnergySample.bucket_start < now,
            )
        )
    ).one()

    corr_pct = await _load_mppt_correction_pct(session)
    cal_factor = max(0.5, min(1.2, 1.0 + corr_pct / 100.0))

    pv_wh = float(row.pv_wh) * cal_factor if row.pv_wh is not None else 0.0
    load_wh = float(row.load_wh) if row.load_wh is not None else 0.0
    imp_wh = float(row.grid_import_wh) if row.grid_import_wh is not None else 0.0
    exp_wh = float(row.grid_export_wh) if row.grid_export_wh is not None else 0.0
    chg_wh = float(row.battery_charge_wh) if row.battery_charge_wh is not None else 0.0
    dis_wh = float(row.battery_discharge_wh) if row.battery_discharge_wh is not None else 0.0
    raw_sc_wh = float(row.self_consumed_pv_wh) * cal_factor if row.self_consumed_pv_wh is not None else 0.0
    sc_wh = min(raw_sc_wh, pv_wh)

    inflow = pv_wh + imp_wh + dis_wh
    outflow = load_wh + exp_wh + chg_wh
    losses_wh = max(0.0, inflow - outflow)

    kpi = compute_kpis(
        EnergyTotals(
            pv_wh=pv_wh if row.pv_wh is not None else None,
            load_wh=load_wh if row.load_wh is not None else None,
            grid_import_wh=imp_wh if row.grid_import_wh is not None else None,
            grid_export_wh=exp_wh if row.grid_export_wh is not None else None,
            battery_charge_wh=chg_wh if row.battery_charge_wh is not None else None,
            battery_discharge_wh=dis_wh if row.battery_discharge_wh is not None else None,
            self_consumed_pv_wh=sc_wh if row.self_consumed_pv_wh is not None else None,
            estimated_losses_wh=losses_wh,
            valid_seconds=float(row.valid_seconds or 0.0),
            gap_seconds=float(row.gap_seconds or 0.0),
        ),
        expected_window_seconds=max(1.0, (now - today_start).total_seconds()),
    )

    return {
        "pv_kwh": round(pv_wh / 1000.0, 3),
        "load_kwh": round(load_wh / 1000.0, 3),
        "grid_import_kwh": round(imp_wh / 1000.0, 3),
        "grid_export_kwh": round(exp_wh / 1000.0, 3),
        "battery_charge_kwh": round(chg_wh / 1000.0, 3),
        "battery_discharge_kwh": round(dis_wh / 1000.0, 3),
        "self_consumed_pv_kwh": round(sc_wh / 1000.0, 3),
        "losses_kwh": round(losses_wh / 1000.0, 3),
        "self_consumption_pct": kpi.self_consumption_pct,
        "self_sufficiency_pct": kpi.self_sufficiency_pct,
        "coverage_pct": kpi.data_availability_pct,
        "mppt_correction_pct": round(corr_pct, 1),
        "day": local_now.strftime("%Y-%m-%d"),
        "updated_at": now.isoformat(),
    }


async def publish_ha_discovery(client: aiomqtt.Client, cfg: EffectiveMqttConfig) -> None:
    base = cfg.base_topic.rstrip("/")
    prefix = cfg.publish_prefix.strip("/") or "companion"
    await client.publish(f"{base}/{prefix}/availability", "online", qos=1, retain=True)
    if not cfg.ha_discovery_enabled:
        return
    messages = build_discovery_messages(cfg)
    for topic, payload in messages:
        await client.publish(topic, json.dumps(payload, ensure_ascii=False), qos=1, retain=True)
    logger.info(
        "Published %d Home Assistant MQTT discovery sensors under %s/%s/energy/today",
        len(messages),
        base,
        prefix,
    )


async def companion_mqtt_publish_loop(
    client: aiomqtt.Client,
    cfg: EffectiveMqttConfig,
    session_factory: async_sessionmaker[AsyncSession],
) -> None:
    base = cfg.base_topic.rstrip("/")
    prefix = cfg.publish_prefix.strip("/") or "companion"
    state_topic = f"{base}/{prefix}/energy/today"
    interval = max(10, int(cfg.publish_interval_s))

    await publish_ha_discovery(client, cfg)

    while True:
        try:
            async with session_factory() as session:
                payload = await compute_today_mqtt_payload(
                    session,
                    cfg.device_id,
                    tz_name=cfg.timezone,
                )
            await client.publish(state_topic, json.dumps(payload, ensure_ascii=False), qos=0, retain=True)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Failed to publish Companion energy summary to MQTT: %s", exc)
        await asyncio.sleep(interval)
