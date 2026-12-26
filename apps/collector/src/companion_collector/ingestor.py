from __future__ import annotations

import asyncio
from collections.abc import Callable
import contextlib
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import json
import logging
import time
from typing import Any
import uuid

from prometheus_client import Counter, Gauge
from sqlalchemy import delete, event, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from companion_db.models import (
    AuxEvent,
    CompanionSetting,
    ConfigurationRevision,
    Device,
    EmsDecision,
    EmsEvent,
    EmsStrategyInterval,
    EnergySample,
    ExternalInput,
    MqttMessage,
    SemComparison,
    SystemHealth,
    TelemetrySample,
)
from energy_domain import (
    AuxEventPayload,
    ConfigStatePayload,
    DecisionAuditPayload,
    DiagnosticsPayload,
    EnergyAccumulator,
    ExternalInputEnvelope,
    ManualStatePayload,
    ProcessResourceSampler,
    SemComparisonThresholds,
    SemSnapshotPayload,
    TelemetryPayload,
    compare_sem_and_esp,
)
from energy_domain.models import parse_utc_timestamp
from energy_domain.notifications import (
    EVENT_TYPE_TO_NOTIFICATION_KEY,
    NOTIFICATION_SETTINGS_KEY,
    format_telegram_event_message,
    normalize_notification_settings,
    send_telegram_message,
)

logger = logging.getLogger(__name__)

# A longer silence closes the strategy interval instead of stretching it over the hole.
INTERVAL_MAX_GAP = timedelta(minutes=10)
UNREACHABLE_STABLE_FOR = timedelta(seconds=60)

MQTT_MESSAGES_TOTAL = Counter(
    "companion_mqtt_messages_total",
    "Total MQTT messages processed by topic suffix and validity",
    ["suffix", "valid"],
)
TELEMETRY_LAST_TS = Gauge(
    "companion_telemetry_last_timestamp_seconds",
    "Unix timestamp of the last valid ingested telemetry sample",
)
COLLECTOR_GAPS_TOTAL = Counter(
    "companion_collector_sequence_gaps_total",
    "Detected ESP decision sequence gaps",
)
COLLECTOR_REBOOTS_TOTAL = Counter(
    "companion_collector_esp_reboots_total",
    "Detected ESP reboot / sequence resets",
)


@dataclass
class DeviceRuntimeState:
    last_mqtt_telemetry_at: float | None = None
    boot_id: str | None = None
    last_seq: int | None = None
    last_uptime_ms: int | None = None
    last_telemetry_ts: datetime | None = None
    last_telemetry_payload: TelemetryPayload | None = None
    last_decision_payload: DecisionAuditPayload | None = None
    #: Most recent decision by timestamp, which a reboot (seq restarts) or a backfill cannot confuse.
    latest_decision: DecisionAuditPayload | None = None
    latest_decision_ts: datetime | None = None
    last_strategy: str | None = None
    last_configured_strategy: str | None = None
    last_safety_reason: str | None = None
    last_soc_limit_emitted_at: datetime | None = None
    last_power_limit_emitted_at: datetime | None = None
    last_soc_ceiling_emitted_at: datetime | None = None
    last_ha_online: bool | None = None
    last_esp_online: bool | None = None
    pending_offline_since: datetime | None = None
    mqtt_offline_notified: bool = False
    last_config_revision: int | None = None
    last_operating_mode: str | None = None
    last_live_lock: str | None = None
    last_fault: bool | None = None
    last_sem_snapshot: SemSnapshotPayload | None = None
    active_interval_id: int | None = None
    active_interval_strategy: str | None = None
    active_interval_state: str | None = None
    active_interval_end: datetime | None = None
    unreachable_active: bool = False
    unreachable_changed_since: datetime | None = None
    needs_backfill: bool = False


#: The devices row is one live status: only the fields in DEVICE_URGENT_FIELDS are worth a write of their own.
DEVICE_WRITE_INTERVAL_S = 15.0
DEVICE_URGENT_FIELDS = ("current_boot_id", "operating_mode", "firmware_version")

#: The ESP32 repeats its Home Assistant inputs every few seconds: a row is stored when one changes,
#: and once per interval anyway, so that a period without changes still shows its inputs.
HA_INPUT_REFRESH_S = 3600.0
#: They move at every message, or count messages, without the input being a new one.
HA_INPUT_VOLATILE_FIELDS = frozenset({"age_s", "accepted", "rejected"})


@dataclass(frozen=True)
class HealthWritePolicy:
    """How long an unchanged component status may wait, and the details that never wait."""

    interval_s: float
    urgent: tuple[str, ...] = ()


#: Status changes are always written at once. A component that is not listed is written every time.
HEALTH_WRITE_POLICIES: dict[str, HealthWritePolicy] = {
    # The dashboard shows "N/D" when this status is older than 30 s: message, polling and one lost message must fit.
    "aux1": HealthWritePolicy(
        10.0,
        ("aux1", "operating_mode", "desired_mode", "runtime_state", "live_lock", "fault_count_15m",
         "last_aux_origin", "last_aux_action", "last_aux_reason", "physical_feedback"),
    ),
    # Stale after 60 s in the dashboard; a restart resumes its daily counters from the stored row.
    "water_heater": HealthWritePolicy(
        15.0,
        ("mode", "phase", "topic", "candidates", "available", "switch_on", "full", "command_failed", "override",
         "override_done", "thresholds"),
    ),
    # Resource gauges.
    "esp32": HealthWritePolicy(30.0, ("firmware", "mode", "reset_reason")),
    "collector": HealthWritePolicy(30.0),
    # Read for their status only, with no expiry.
    "home_assistant": HealthWritePolicy(60.0, ("forecast_solar", "forecast_ratio", "weather", "load_profile")),
    "esp32_sync": HealthWritePolicy(60.0, ("errors",)),
    "modbus": HealthWritePolicy(60.0, ("fault",)),
    "mqtt": HealthWritePolicy(60.0),
    "ntp": HealthWritePolicy(60.0),
    "database": HealthWritePolicy(60.0),
}


@dataclass
class SavedHealth:
    status: str
    urgent: dict[str, Any]
    saved_at: float


def _urgent_health_details(policy: HealthWritePolicy, detail: dict[str, Any]) -> dict[str, Any]:
    """The urgent details present in this message: the same component can be reported by partial messages."""
    found: dict[str, Any] = {}
    for key in policy.urgent:
        if key in detail:
            value = detail[key]
            if isinstance(value, dict) and "age_s" in value:  # a Home Assistant input
                value = {k: value.get(k) for k in ("status", "timestamp")}
            found[key] = value
    return found


def _ha_input_signature(entry: dict[str, Any]) -> str:
    ignored = set(HA_INPUT_VOLATILE_FIELDS)
    if entry.get("timestamp"):
        # MQTT carries a shortened copy of the data that REST returns in full: the timestamp identifies the input.
        ignored.add("data")
    return json.dumps({k: v for k, v in entry.items() if k not in ignored}, sort_keys=True, default=str)


def _after_commit(session: AsyncSession, callback: Callable[[], None]) -> None:
    """Runs the callback only if the session's transaction reaches the database."""
    event.listen(session.sync_session, "after_commit", lambda _session: callback(), once=True)


class IngestionEngine:
    """Stateless-friendly, idempotent ingestion pipeline for MQTT and REST snapshots."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        device_id: str = "afore-ems",
        base_topic: str = "afore/afore-ems/v1",
        sem_prefix: str = "afore/afore-ems/v1/sem",
        max_energy_gap_s: float = 60.0,
        mqtt_offline_grace_s: float = 180.0,
        sem_thresholds: SemComparisonThresholds | None = None,
    ) -> None:
        self.session_factory = session_factory
        self.device_id = device_id
        self.base_topic = base_topic.rstrip("/")
        self.sem_prefix = sem_prefix.rstrip("/")
        self.max_energy_gap_s = max_energy_gap_s
        self.mqtt_offline_grace_s = max(0.0, mqtt_offline_grace_s)
        self._pending_offline_task: asyncio.Task[None] | None = None
        self.sem_thresholds = sem_thresholds or SemComparisonThresholds()
        self.state = DeviceRuntimeState()
        self.resource_sampler = ProcessResourceSampler("/")
        self._esp32_diag_cache: dict[str, Any] = {}
        self._notif_cache: dict[str, Any] | None = None
        self._notif_cache_ts: float = 0.0
        # MQTT and REST feed decisions concurrently: strategy intervals need one writer at a time.
        self._decision_lock = asyncio.Lock()
        self._backfilled_at: list[datetime] = []
        self._device_pending: dict[str, Any] = {}
        self._device_saved: dict[str, Any] = {}
        self._device_saved_at: float | None = None
        self._ha_inputs_saved: dict[str, tuple[str, float]] = {}
        self._health_saved: dict[str, SavedHealth] = {}

    async def bootstrap_from_db(self) -> None:
        """Restores last known boot_id, seq, and uptime_ms on collector restart."""
        async with self.session_factory() as session:
            dev = await session.get(Device, self.device_id)
            if dev:
                self.state.boot_id = dev.current_boot_id
                self.state.last_seq = dev.last_seq
                self.state.last_uptime_ms = dev.last_uptime_ms
                await self._resume_from_stored_decisions(session)

            last_tel = (
                await session.execute(
                    select(TelemetrySample)
                    .where(TelemetrySample.device_id == self.device_id)
                    .order_by(TelemetrySample.source_timestamp.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if last_tel:
                self.state.last_telemetry_ts = last_tel.source_timestamp

            self._track_interval(
                (
                    await session.execute(
                        select(EmsStrategyInterval)
                        .where(EmsStrategyInterval.device_id == self.device_id)
                        .order_by(EmsStrategyInterval.started_at.desc())
                        .limit(1)
                    )
                ).scalar_one_or_none()
            )
            last_unreachable = (
                await session.execute(
                    select(EmsEvent.event_type)
                    .where(
                        EmsEvent.device_id == self.device_id,
                        EmsEvent.event_type.in_(["TARGET_UNREACHABLE", "TARGET_UNREACHABLE_END"]),
                    )
                    .order_by(EmsEvent.occurred_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            self.state.unreachable_active = last_unreachable == "TARGET_UNREACHABLE"

    async def _resume_from_stored_decisions(self, session: AsyncSession) -> None:
        """The devices row is written every few seconds: the decisions of the same boot may be ahead of it."""
        if self.state.boot_id is None:
            return
        latest = (
            await session.execute(
                select(EmsDecision.seq, EmsDecision.uptime_ms, EmsDecision.boot_id)
                .where(EmsDecision.device_id == self.device_id)
                .order_by(EmsDecision.source_timestamp.desc(), EmsDecision.seq.desc())
                .limit(1)
            )
        ).first()
        if latest and latest.boot_id == self.state.boot_id and latest.seq > (self.state.last_seq or 0):
            self.state.last_seq = latest.seq
            self.state.last_uptime_ms = latest.uptime_ms

    def _topic_suffix(self, topic: str) -> str:
        prefix = f"{self.base_topic}/"
        if topic.startswith(prefix):
            return topic[len(prefix) :]
        return topic

    async def ingest_mqtt_message(
        self,
        topic: str,
        payload_bytes: bytes,
        *,
        qos: int = 0,
        retain: bool = False,
        received_at: datetime | None = None,
    ) -> None:
        suffix = self._topic_suffix(topic)
        lock = self._decision_lock if suffix in {"ems/decision", "ems/state"} else contextlib.nullcontext()
        async with lock:
            await self._ingest_mqtt_message(topic, suffix, payload_bytes, qos=qos, retain=retain, received_at=received_at)
        await self._notify_live(suffix)

    async def _ingest_mqtt_message(
        self,
        topic: str,
        suffix: str,
        payload_bytes: bytes,
        *,
        qos: int,
        retain: bool,
        received_at: datetime | None,
    ) -> None:
        now = received_at or datetime.now(timezone.utc)
        raw_text = payload_bytes.decode("utf-8", errors="replace")
        parsed_json: dict[str, Any] | None = None
        schema_valid = True
        validation_error: str | None = None

        if suffix == "availability":
            parsed_json = {"availability": raw_text.strip()}
        else:
            try:
                loaded = json.loads(raw_text)
                if isinstance(loaded, dict):
                    parsed_json = loaded
                else:
                    parsed_json = {"value": loaded}
            except Exception as exc:
                schema_valid = False
                validation_error = f"JSON_DECODE_ERROR: {exc}"[:250]

        async with self.session_factory() as session:
            raw_msg = MqttMessage(
                received_at=now,
                topic=topic,
                qos=qos,
                retain=retain,
                payload_bytes=len(payload_bytes),
                payload_json=parsed_json,
                raw_text=raw_text if not schema_valid else None,
                schema_valid=schema_valid,
                validation_error=validation_error,
            )
            session.add(raw_msg)
            await session.flush()

            if not schema_valid or parsed_json is None:
                MQTT_MESSAGES_TOTAL.labels(suffix=suffix, valid="false").inc()
                await session.commit()
                return

            try:
                if suffix == "availability":
                    await self._handle_availability(session, raw_text.strip(), now)
                elif suffix == "telemetry":
                    await self._handle_telemetry(
                        session, parsed_json, now, provenance="mqtt", source_topic=topic, raw_msg_id=raw_msg.id
                    )
                    if not retain:
                        self.state.last_mqtt_telemetry_at = time.monotonic()
                elif suffix in {"ems/decision", "ems/state"}:
                    await self._handle_decision(session, parsed_json, now)
                elif suffix == "ems/ack":
                    await self._handle_ack(session, parsed_json, now)
                elif suffix == "config/state":
                    await self._handle_config_state(session, parsed_json, now, source="mqtt_config_state")
                elif suffix == "diagnostics":
                    await self._handle_diagnostics(session, parsed_json, now)
                elif suffix == "system/manual":
                    await self._handle_manual(session, parsed_json, now)
                elif suffix == "system/ha_inputs":
                    await self._handle_ha_inputs(session, parsed_json, now)
                elif suffix.startswith("input/") or suffix == "forecast/solar":
                    kind = suffix.split("/", 1)[1] if suffix.startswith("input/") else "forecast_solar"
                    await self._handle_external_input(session, kind, parsed_json, now, retain=retain)
                elif topic.startswith(self.sem_prefix):
                    await self._handle_sem_mqtt(session, suffix, parsed_json, now)

                MQTT_MESSAGES_TOTAL.labels(suffix=suffix, valid="true").inc()
            except Exception as exc:
                logger.warning("Schema validation/ingestion warning for %s: %s", suffix, exc)
                raw_msg.schema_valid = False
                raw_msg.validation_error = str(exc)[:250]
                MQTT_MESSAGES_TOTAL.labels(suffix=suffix, valid="false").inc()

            await session.commit()

    async def ingest_rest_telemetry(self, data: dict[str, Any], received_at: datetime | None = None) -> None:
        now = received_at or datetime.now(timezone.utc)
        async with self.session_factory() as session:
            await self._handle_telemetry(
                session,
                data,
                now,
                provenance="rest_bootstrap",
                source_topic="rest:/api/v1/telemetry",
                raw_msg_id=None,
            )
            await session.commit()
        await self._notify_live("telemetry")

    async def ingest_rest_decisions(self, items: list[dict[str, Any]], received_at: datetime | None = None) -> int:
        now = received_at or datetime.now(timezone.utc)
        inserted = 0
        async with self._decision_lock, self.session_factory() as session:
            self._backfilled_at.clear()
            for item in sorted(items, key=lambda r: int(r.get("seq", 0))):
                if await self._handle_decision(session, item, now, from_backfill=True):
                    inserted += 1
            await self._rebuild_strategy_intervals(session, self._backfilled_at)
            if items:
                await self._save_decision_position(session, self.state.boot_id, now)
            await session.commit()
        if inserted:
            await self._notify_live("ems/decision")
        return inserted

    def _merge_esp32_detail(self, raw: dict[str, Any]) -> dict[str, Any]:
        """Merges partial REST /health and MQTT diagnostics payloads for ESP32 resource monitoring."""
        keys = (
            "firmware",
            "mode",
            "uptime_ms",
            "reset_reason",
            "rssi_dbm",
            "ota_slot",
            "ota_state",
            "heap",
            "heap_total",
            "heap_min",
            "heap_max_alloc",
            "heap_used_pct",
            "psram",
            "psram_free",
            "psram_min",
            "psram_used_pct",
            "cpu_pct",
            "cpu0_pct",
            "cpu1_pct",
            "cpu_mhz",
            "task_count",
            "min_task_stack_free_b",
            "min_task_stack_name",
            "min_application_stack_free_b",
            "min_application_stack_name",
            "mqtt_reconnect_count",
            "tasks",
            "nvs_used_entries",
            "nvs_free_entries",
            "nvs_total_entries",
            "nvs_used_pct",
            "flash_size",
            "sketch_size",
            "sketch_free",
            "reads",
            "errors",
            "executed",
            "modbus_write_count",
        )
        for k in keys:
            val = raw.get(k)
            if val is not None:
                self._esp32_diag_cache[k] = val
        return dict(self._esp32_diag_cache)

    async def ingest_rest_health_bundle(
        self,
        *,
        health: dict[str, Any] | None = None,
        config: dict[str, Any] | None = None,
        manual: dict[str, Any] | None = None,
        ha_inputs: dict[str, Any] | None = None,
        time_info: dict[str, Any] | None = None,
    ) -> None:
        now = datetime.now(timezone.utc)
        async with self.session_factory() as session:
            if health is not None:
                normalized = dict(health)
                if "min_heap" in normalized and "heap_min" not in normalized:
                    normalized["heap_min"] = normalized["min_heap"]
                await self._upsert_health(
                    session,
                    "esp32",
                    "online",
                    self._merge_esp32_detail(normalized),
                    now,
                )
                await self._upsert_device(
                    session,
                    firmware=health.get("firmware"),
                    mode=health.get("mode"),
                    seen_at=now,
                )
            if time_info is not None:
                ntp_status = "online" if time_info.get("time_valid") else "degraded"
                await self._upsert_health(session, "ntp", ntp_status, time_info, now)
            if config is not None:
                await self._handle_config_state(session, config, now, source="rest_ems_config")
            if manual is not None:
                await self._handle_manual(session, manual, now)
            if ha_inputs is not None:
                await self._handle_ha_inputs(session, ha_inputs, now)

            await self._upsert_health(
                session,
                "collector",
                "online",
                {"device_id": self.device_id, **self.resource_sampler.sample()},
                now,
            )
            await self._upsert_health(session, "database", "online", {"engine": "timescaledb"}, now)
            await session.commit()

    async def update_component_health(self, component: str, status: str, detail: dict[str, Any]) -> None:
        now = datetime.now(timezone.utc)
        async with self.session_factory() as session:
            await self._upsert_health(session, component, status, detail, now)
            await session.commit()

    async def record_event(self, *, occurred_at: datetime, event_type: str, title: str, detail: str,
                           metadata: dict[str, Any], severity: str = "info") -> None:
        async with self.session_factory() as session:
            await self._emit_event(session, occurred_at=occurred_at, event_type=event_type, severity=severity,
                                   title=title, detail=detail, metadata=metadata)
            await session.commit()

    async def ingest_sem_snapshot(self, data: dict[str, Any], received_at: datetime | None = None) -> None:
        now = received_at or datetime.now(timezone.utc)
        async with self.session_factory() as session:
            await self._handle_sem_mqtt(session, "sem/snapshot", data, now)
            await session.commit()
        await self._notify_live("sem")

    async def _notify_live(self, event_kind: str) -> None:
        try:
            async with self.session_factory() as session:
                payload = json.dumps({"kind": event_kind, "device_id": self.device_id})
                await session.execute(text("SELECT pg_notify('afore_live', :p)"), {"p": payload})
                await session.commit()
        except Exception as exc:
            logger.debug("NOTIFY afore_live skipped: %s", exc)

    def _resolve_boot_id(
        self,
        *,
        explicit_boot_id: str | None,
        seq: int,
        uptime_ms: int,
        ts: datetime,
        from_backfill: bool = False,
    ) -> tuple[str, bool]:
        """Determines active boot_id and detects ESP reboots / sequence resets."""
        if explicit_boot_id:
            rebooted = (not from_backfill) and self.state.boot_id is not None and explicit_boot_id != self.state.boot_id
            if not from_backfill:
                self.state.boot_id = explicit_boot_id
            return explicit_boot_id, rebooted

        if from_backfill and self.state.boot_id is not None:
            return self.state.boot_id, False

        rebooted = False
        if self.state.boot_id is None:
            boot_epoch = int(ts.timestamp() - (uptime_ms / 1000.0))
            self.state.boot_id = f"boot-{boot_epoch}-{uuid.uuid4().hex[:6]}"
        elif (
            (self.state.last_uptime_ms is not None and uptime_ms + 5000 < self.state.last_uptime_ms and uptime_ms < 180_000)
            or (
                self.state.last_uptime_ms is None
                and self.state.last_seq is not None
                and seq < self.state.last_seq
                and uptime_ms < 120_000
            )
        ):
            rebooted = True
            boot_epoch = int(ts.timestamp() - (uptime_ms / 1000.0))
            self.state.boot_id = f"boot-{boot_epoch}-{uuid.uuid4().hex[:6]}"
        return self.state.boot_id, rebooted

    async def _upsert_device(
        self,
        session: AsyncSession,
        *,
        firmware: str | None = None,
        mode: str | None = None,
        boot_id: str | None = None,
        last_seq: int | None = None,
        last_uptime_ms: int | None = None,
        seen_at: datetime | None = None,
    ) -> None:
        values: dict[str, Any] = {
            "device_id": self.device_id,
            "last_seen_at": seen_at or datetime.now(timezone.utc),
        }
        if mode:
            values["operating_mode"] = mode
        if firmware:
            values["firmware_version"] = firmware
        if boot_id:
            values["current_boot_id"] = boot_id
        if last_seq is not None:
            values["last_seq"] = last_seq
        if last_uptime_ms is not None:
            values["last_uptime_ms"] = last_uptime_ms

        self._device_pending.update(values)
        urgent = any(
            key in values and values[key] != self._device_saved.get(key) for key in DEVICE_URGENT_FIELDS
        )
        now_mono = time.monotonic()
        if (
            not urgent
            and self._device_saved_at is not None
            and now_mono - self._device_saved_at < DEVICE_WRITE_INTERVAL_S
        ):
            return

        row = dict(self._device_pending)
        stmt = insert(Device).values(**row)
        update_cols = {k: v for k, v in row.items() if k != "device_id"}
        await session.execute(stmt.on_conflict_do_update(index_elements=["device_id"], set_=update_cols))

        def saved() -> None:
            self._device_saved = row
            self._device_saved_at = now_mono

        _after_commit(session, saved)

    async def _save_decision_position(self, session: AsyncSession, boot_id: str | None, now: datetime) -> None:
        await self._upsert_device(
            session,
            boot_id=boot_id,
            last_seq=self.state.last_seq,
            last_uptime_ms=self.state.last_uptime_ms,
            seen_at=now,
        )

    async def _upsert_health(
        self, session: AsyncSession, component: str, status: str, detail: dict[str, Any], recorded_at: datetime
    ) -> None:
        policy = HEALTH_WRITE_POLICIES.get(component)
        if policy is not None:
            urgent = _urgent_health_details(policy, detail)
            saved = self._health_saved.get(component)
            now_mono = time.monotonic()
            if (
                saved is not None
                and saved.status == status
                and now_mono - saved.saved_at < policy.interval_s
                and all(key in saved.urgent and saved.urgent[key] == value for key, value in urgent.items())
            ):
                return
            entry = SavedHealth(status, {**(saved.urgent if saved else {}), **urgent}, now_mono)
            _after_commit(session, lambda: self._health_saved.update({component: entry}))

        stmt = insert(SystemHealth).values(
            device_id=self.device_id,
            component=component,
            status=status,
            detail_json=detail,
            recorded_at=recorded_at,
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_sys_health_dev_comp",
            set_={"status": status, "detail_json": detail, "recorded_at": recorded_at},
        )
        await session.execute(stmt)

    async def _dispatch_telegram_notification(
        self,
        *,
        occurred_at: datetime,
        event_type: str,
        severity: str,
        title: str,
        detail: str | None,
    ) -> None:
        notif_key = EVENT_TYPE_TO_NOTIFICATION_KEY.get(event_type)
        if not notif_key:
            return
        try:
            now_mono = time.monotonic()
            if self._notif_cache is None or (now_mono - self._notif_cache_ts) > 15.0:
                async with self.session_factory() as session:
                    row = await session.get(CompanionSetting, NOTIFICATION_SETTINGS_KEY)
                    self._notif_cache = normalize_notification_settings(row.value_json if row else None)
                    self._notif_cache_ts = now_mono
            cfg = self._notif_cache
            if not cfg or not cfg["enabled"]:
                return
            if not cfg["events"].get(notif_key, False):
                return
            if not cfg["bot_token"] or not cfg["chat_id"]:
                return
            text_msg = format_telegram_event_message(
                event_type=event_type,
                severity=severity,
                title=title,
                detail=detail,
                occurred_at=occurred_at,
            )
            ok, msg_err = await send_telegram_message(cfg["bot_token"], cfg["chat_id"], text_msg)
            if not ok:
                logger.warning("Telegram notification failed for %s: %s", event_type, msg_err)
        except Exception as exc:
            logger.warning("Telegram notification dispatch error for %s: %s", event_type, exc)

    async def _emit_event(
        self,
        session: AsyncSession,
        *,
        occurred_at: datetime,
        event_type: str,
        severity: str,
        title: str,
        detail: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        session.add(
            EmsEvent(
                occurred_at=occurred_at,
                device_id=self.device_id,
                boot_id=self.state.boot_id,
                event_type=event_type,
                severity=severity,
                title=title,
                detail=detail,
                metadata_json=metadata or {},
            )
        )
        if EVENT_TYPE_TO_NOTIFICATION_KEY.get(event_type):
            try:
                loop = asyncio.get_running_loop()
                loop.create_task(
                    self._dispatch_telegram_notification(
                        occurred_at=occurred_at,
                        event_type=event_type,
                        severity=severity,
                        title=title,
                        detail=detail,
                    )
                )
            except RuntimeError:
                pass

    async def _emit_deferred_mqtt_offline(self, offline_since: datetime) -> None:
        try:
            await asyncio.sleep(self.mqtt_offline_grace_s)
        except asyncio.CancelledError:
            return
        if self.state.last_esp_online is not False or self.state.mqtt_offline_notified:
            return
        self.state.mqtt_offline_notified = True
        self.state.pending_offline_since = None
        grace_min = max(1, round(self.mqtt_offline_grace_s / 60))
        async with self.session_factory() as session:
            await self._emit_event(
                session,
                occurred_at=datetime.now(timezone.utc),
                event_type="MQTT_OFFLINE",
                severity="warning",
                title="ESP32 availability: offline",
                detail=f"ESP32 offline su MQTT da oltre {grace_min} min (dalle {offline_since.astimezone().strftime('%H:%M:%S')})",
            )
            await session.commit()

    async def _handle_availability(self, session: AsyncSession, status_text: str, now: datetime) -> None:
        online = status_text.lower() == "online"
        await self._upsert_health(
            session,
            "esp32",
            "online" if online else "offline",
            {"availability": status_text},
            now,
        )
        if not online:
            if self.state.last_esp_online is not False and not self.state.mqtt_offline_notified:
                self.state.pending_offline_since = now
                if self._pending_offline_task is not None and not self._pending_offline_task.done():
                    self._pending_offline_task.cancel()
                try:
                    loop = asyncio.get_running_loop()
                    self._pending_offline_task = loop.create_task(self._emit_deferred_mqtt_offline(now))
                except RuntimeError:
                    pass
        else:
            if self._pending_offline_task is not None and not self._pending_offline_task.done():
                self._pending_offline_task.cancel()
            self._pending_offline_task = None
            self.state.pending_offline_since = None
            if self.state.mqtt_offline_notified:
                self.state.mqtt_offline_notified = False
                await self._emit_event(
                    session,
                    occurred_at=now,
                    event_type="MQTT_ONLINE",
                    severity="info",
                    title=f"ESP32 availability: {status_text}",
                    detail=f"LWT/availability topic reported '{status_text}'",
                )
        self.state.last_esp_online = online

    async def _handle_telemetry(
        self,
        session: AsyncSession,
        data: dict[str, Any],
        now: datetime,
        *,
        provenance: str,
        source_topic: str,
        raw_msg_id: int | None,
    ) -> None:
        tel = TelemetryPayload.model_validate(data)
        src_ts = tel.timestamp if (tel.timestamp and tel.time_valid is not False) else now
        uptime_ms = tel.uptime_ms or 0
        if "shadow" in tel.model_fields_set and tel.shadow is not None:
            shadow = tel.shadow
        else:
            shadow = self.state.last_operating_mode != "LIVE"

        stmt = (
            insert(TelemetrySample)
            .values(
                source_timestamp=src_ts,
                device_id=self.device_id,
                uptime_ms=uptime_ms,
                received_at=now,
                boot_id=self.state.boot_id or "unknown",
                time_source=tel.time_source or "UNSYNCED",
                time_valid=bool(tel.time_valid),
                soc=tel.soc,
                battery_w=tel.battery_w,
                battery_v=tel.battery_v,
                battery_a=tel.battery_a,
                pv_w=tel.pv_w,
                pv1_v=tel.pv1_v,
                pv1_a=tel.pv1_a,
                pv1_w=tel.pv1_w,
                pv2_v=tel.pv2_v,
                pv2_a=tel.pv2_a,
                pv2_w=tel.pv2_w,
                grid_w=tel.grid_w,
                grid_v=tel.grid_v,
                hz=tel.hz,
                load_w=tel.load_w,
                inverter_w=tel.inverter_w,
                temp_c=tel.temp_c,
                reads=tel.reads,
                errors=tel.errors,
                fault=tel.fault,
                telemetry_valid=tel.telemetry_valid,
                shadow=shadow,
                aux1=tel.aux1,
                modbus_write_count=tel.modbus_write_count,
                mqtt_connected=tel.mqtt,
                quality_json={k: v.model_dump() for k, v in tel.quality.items()},
                provenance=provenance,
                source_topic=source_topic,
                raw_message_id=raw_msg_id,
            )
            .on_conflict_do_nothing(index_elements=["source_timestamp", "device_id", "uptime_ms"])
        )
        res = await session.execute(stmt)

        fault_now = bool(tel.fault)
        if self.state.last_fault is not None and fault_now and not self.state.last_fault:
            await self._emit_event(
                session,
                occurred_at=src_ts,
                event_type="INVERTER_FAULT",
                severity="error",
                title="Fault telemetria / inverter rilevato",
                detail=f"SOC {tel.soc}% · PV {tel.pv_w} W · Grid {tel.grid_w} W",
                metadata={"provenance": provenance},
            )
        self.state.last_fault = fault_now

        if res.rowcount and self.state.last_telemetry_ts and src_ts > self.state.last_telemetry_ts:
            dt = (src_ts - self.state.last_telemetry_ts).total_seconds()
            acc = EnergyAccumulator(max_gap_s=self.max_energy_gap_s)
            acc.add_interval(
                dt,
                pv_w=tel.pv_w,
                load_w=tel.load_w,
                grid_w=tel.grid_w,
                battery_w=tel.battery_w,
            )
            totals = acc.totals()
            await session.execute(
                insert(EnergySample)
                .values(
                    bucket_start=self.state.last_telemetry_ts,
                    device_id=self.device_id,
                    bucket_end=src_ts,
                    pv_wh=totals.pv_wh,
                    load_wh=totals.load_wh,
                    grid_import_wh=totals.grid_import_wh,
                    grid_export_wh=totals.grid_export_wh,
                    battery_charge_wh=totals.battery_charge_wh,
                    battery_discharge_wh=totals.battery_discharge_wh,
                    self_consumed_pv_wh=totals.self_consumed_pv_wh,
                    valid_seconds=totals.valid_seconds,
                    gap_seconds=totals.gap_seconds,
                    provenance="derived",
                )
                .on_conflict_do_nothing()
            )

        if self.state.last_telemetry_ts is None or src_ts >= self.state.last_telemetry_ts:
            self.state.last_telemetry_ts = src_ts
            self.state.last_telemetry_payload = tel
            TELEMETRY_LAST_TS.set(src_ts.timestamp())

        modbus_status = "degraded" if tel.fault else ("online" if tel.telemetry_valid else "degraded")
        await self._upsert_health(
            session,
            "modbus",
            modbus_status,
            {"reads": tel.reads, "errors": tel.errors, "fault": tel.fault,
             "modbus_write_count": tel.modbus_write_count},
            now,
        )
        await self._upsert_health(
            session,
            "mqtt",
            "online" if tel.mqtt is not False else "offline",
            {"broker_connected": tel.mqtt},
            now,
        )
        await self._upsert_health(
            session,
            "ntp",
            "online" if tel.time_valid else "degraded",
            {"time_source": tel.time_source, "time_valid": tel.time_valid},
            now,
        )
        await self._upsert_device(session, seen_at=now)

    async def _handle_decision(
        self,
        session: AsyncSession,
        data: dict[str, Any],
        now: datetime,
        *,
        from_backfill: bool = False,
    ) -> bool:
        dec = DecisionAuditPayload.model_validate(data)
        src_ts = dec.timestamp if (dec.timestamp and dec.time_valid) else now
        boot_id, rebooted = self._resolve_boot_id(
            explicit_boot_id=dec.boot_id,
            seq=dec.seq,
            uptime_ms=dec.uptime_ms,
            ts=src_ts,
            from_backfill=from_backfill,
        )

        if rebooted:
            COLLECTOR_REBOOTS_TOTAL.inc()
            await self._emit_event(
                session,
                occurred_at=src_ts,
                event_type="ESP_REBOOT",
                severity="warning",
                title="Riavvio ESP32 rilevato",
                detail=f"Nuova sessione boot {boot_id} (seq {dec.seq}, uptime {dec.uptime_ms} ms)",
                metadata={"boot_id": boot_id, "seq": dec.seq, "uptime_ms": dec.uptime_ms},
            )
            self.state.last_seq = None

        if not from_backfill and self.state.last_seq is not None and dec.seq > self.state.last_seq + 1:
            missing = dec.seq - self.state.last_seq - 1
            # ESP32 ticks at 1 Hz while MQTT telemetry_s publishes every 5-30s;
            # sync intermediate records silently via bounded REST backfill unless
            # the jump exceeds the 256-slot PSRAM ring buffer (unrecoverable gap).
            if missing <= 250:
                self.state.needs_backfill = True
            if missing > 250:
                COLLECTOR_GAPS_TOTAL.inc()
                await self._emit_event(
                    session,
                    occurred_at=src_ts,
                    event_type="DECISION_GAP",
                    severity="warning",
                    title=f"Gap sequenza decisioni ({missing} record)",
                    detail=f"Sequenza passata da #{self.state.last_seq} a #{dec.seq} oltre il ring PSRAM",
                    metadata={"prev_seq": self.state.last_seq, "curr_seq": dec.seq, "missing": missing},
                )

        stmt = (
            insert(EmsDecision)
            .values(
                source_timestamp=src_ts,
                device_id=self.device_id,
                boot_id=boot_id,
                seq=dec.seq,
                received_at=now,
                uptime_ms=dec.uptime_ms,
                time_source=dec.time_source,
                time_valid=dec.time_valid,
                data_source=dec.source,
                strategy=dec.strategy,
                configured_strategy=dec.configured,
                previous_strategy=dec.previous,
                state=dec.state,
                transition=dec.transition,
                soc=dec.soc,
                grid_w=dec.grid_w,
                battery_w=dec.battery_w,
                load_w=dec.load_w,
                pv_w=dec.pv_w,
                candidate_w=dec.candidate_w,
                limited_w=dec.limited_w,
                simulated_w=dec.simulated_w,
                safety_min_w=dec.safety_min_w,
                safety_max_w=dec.safety_max_w,
                missing_wh=dec.missing_wh,
                average_w=dec.average_w,
                unreachable=dec.unreachable,
                safety_reason=dec.safety_reason,
                reason=dec.reason,
                executed=dec.executed,
                applied=str(dec.applied) if type(dec.applied) in (float, int) else None,
                aux1=dec.aux1,
                modbus_write_count=dec.modbus_write_count,
                quality_json=dec.quality,
                ha_inputs_json=dec.ha_inputs.model_dump(mode="json") if dec.ha_inputs else None,
                raw_payload_json=data,
            )
            .on_conflict_do_nothing(index_elements=["source_timestamp", "device_id", "boot_id", "seq"])
        )
        res = await session.execute(stmt)
        inserted = bool(res.rowcount)

        if inserted:
            if from_backfill:
                # The caller rebuilds the intervals once, after the whole batch.
                self._backfilled_at.append(src_ts)
            elif self.state.active_interval_end is not None and src_ts < self.state.active_interval_end:
                await self._rebuild_strategy_intervals(session, [src_ts])
            else:
                await self._update_strategy_interval(session, dec, boot_id, src_ts)
            if not from_backfill:
                await self._detect_decision_events(session, dec, src_ts)

        if self.state.last_seq is None or dec.seq > self.state.last_seq:
            self.state.last_seq = dec.seq
            self.state.last_uptime_ms = dec.uptime_ms
            self.state.last_decision_payload = dec
        if self.state.latest_decision_ts is None or src_ts >= self.state.latest_decision_ts:
            self.state.latest_decision, self.state.latest_decision_ts = dec, src_ts

        if not from_backfill:
            # A backfill saves its position once, after the whole batch.
            await self._save_decision_position(session, boot_id, now)

        # If we already have a recent SEM snapshot, emit comparison point
        if inserted and not from_backfill and self.state.last_sem_snapshot is not None:
            await self._record_sem_comparison(session, src_ts, dec, self.state.last_sem_snapshot)

        return inserted

    async def _update_strategy_interval(
        self, session: AsyncSession, dec: DecisionAuditPayload, boot_id: str, ts: datetime
    ) -> None:
        if (
            self.state.active_interval_id is not None
            and self.state.active_interval_strategy == dec.strategy
            and self.state.active_interval_state == dec.state
            and self.state.active_interval_end is not None
            and ts - self.state.active_interval_end <= INTERVAL_MAX_GAP
        ):
            interval = await session.get(EmsStrategyInterval, self.state.active_interval_id)
            if interval:
                interval.ended_at = ts
                interval.duration_s = max(0, int((ts - interval.started_at).total_seconds()))
                interval.decision_count += 1
                self.state.active_interval_end = ts
                return

        interval = EmsStrategyInterval(
            device_id=self.device_id,
            boot_id=boot_id,
            strategy=dec.strategy,
            configured_strategy=dec.configured,
            state=dec.state,
            started_at=ts,
            ended_at=ts,
            duration_s=0,
            decision_count=1,
        )
        session.add(interval)
        await session.flush()
        self._track_interval(interval)

    def _track_interval(self, interval: EmsStrategyInterval | None) -> None:
        self.state.active_interval_id = interval.id if interval else None
        self.state.active_interval_strategy = interval.strategy if interval else None
        self.state.active_interval_state = interval.state if interval else None
        self.state.active_interval_end = interval.ended_at if interval else None

    async def _rebuild_strategy_intervals(self, session: AsyncSession, inserted_at: list[datetime]) -> None:
        """Recomputes, in time order, the intervals touched by decisions that arrived late.

        Appending them to the open interval would reopen strategies that had already ended.
        """
        if not inserted_at:
            return
        window_start = min(inserted_at)
        await session.flush()
        islands = (
            await session.execute(
                text(
                    """
                    WITH d AS (
                        SELECT source_timestamp AS ts, seq, boot_id, strategy, configured_strategy, state,
                               CASE WHEN strategy = LAG(strategy) OVER w AND state = LAG(state) OVER w
                                     AND source_timestamp - LAG(source_timestamp) OVER w <= :max_gap
                                    THEN 0 ELSE 1 END AS starts
                        FROM ems_decisions
                        WHERE device_id = :dev AND source_timestamp >= :s
                        WINDOW w AS (ORDER BY source_timestamp, seq)
                    ), g AS (
                        SELECT d.*, SUM(starts) OVER (ORDER BY ts, seq) AS grp FROM d
                    )
                    SELECT MIN(ts) AS started_at, MAX(ts) AS ended_at, COUNT(*) AS n,
                           (ARRAY_AGG(boot_id ORDER BY ts, seq))[1] AS boot_id,
                           MIN(strategy) AS strategy, MIN(state) AS state,
                           (ARRAY_AGG(configured_strategy ORDER BY ts, seq))[1] AS configured_strategy
                    FROM g
                    GROUP BY grp
                    ORDER BY 1
                    """
                ),
                {"dev": self.device_id, "s": window_start, "max_gap": INTERVAL_MAX_GAP},
            )
        ).all()

        previous = (
            await session.execute(
                select(EmsStrategyInterval)
                .where(EmsStrategyInterval.device_id == self.device_id, EmsStrategyInterval.started_at < window_start)
                .order_by(EmsStrategyInterval.started_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if previous is not None and previous.ended_at >= window_start:
            # Cut the interval at the last decision before the window; the islands cover the rest.
            already_counted = (
                await session.execute(
                    select(func.count())
                    .select_from(EmsDecision)
                    .where(
                        EmsDecision.device_id == self.device_id,
                        EmsDecision.source_timestamp >= window_start,
                        EmsDecision.source_timestamp <= previous.ended_at,
                    )
                )
            ).scalar_one() - sum(1 for ts in inserted_at if ts <= previous.ended_at)
            last_before = (
                await session.execute(
                    select(EmsDecision.source_timestamp)
                    .where(EmsDecision.device_id == self.device_id, EmsDecision.source_timestamp < window_start)
                    .order_by(EmsDecision.source_timestamp.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            previous.ended_at = max(previous.started_at, last_before or previous.started_at)
            previous.decision_count = max(1, previous.decision_count - already_counted)
        await session.execute(
            delete(EmsStrategyInterval).where(
                EmsStrategyInterval.device_id == self.device_id, EmsStrategyInterval.started_at >= window_start
            )
        )

        last = previous
        for index, island in enumerate(islands):
            continues = (
                index == 0
                and previous is not None
                and (previous.strategy, previous.state) == (island.strategy, island.state)
                and island.started_at - previous.ended_at <= INTERVAL_MAX_GAP
            )
            if continues:
                previous.ended_at = island.ended_at
                previous.decision_count += island.n
                continue
            last = EmsStrategyInterval(
                device_id=self.device_id,
                boot_id=island.boot_id,
                strategy=island.strategy,
                configured_strategy=island.configured_strategy,
                state=island.state,
                started_at=island.started_at,
                ended_at=island.ended_at,
                duration_s=int((island.ended_at - island.started_at).total_seconds()),
                decision_count=island.n,
            )
            session.add(last)
        if previous is not None:
            previous.duration_s = max(0, int((previous.ended_at - previous.started_at).total_seconds()))
        await session.flush()
        self._track_interval(last)

    async def _detect_decision_events(
        self, session: AsyncSession, dec: DecisionAuditPayload, ts: datetime
    ) -> None:
        if self.state.last_strategy is not None and dec.strategy != self.state.last_strategy:
            await self._emit_event(
                session,
                occurred_at=ts,
                event_type="STRATEGY_CHANGE",
                severity="info",
                title=f"Strategia: {self.state.last_strategy} -> {dec.strategy}",
                detail=f"Transizione: {dec.transition} · Motivo: {dec.reason}",
                metadata={"from": self.state.last_strategy, "to": dec.strategy, "seq": dec.seq},
            )
        self.state.last_strategy = dec.strategy

        if dec.transition in {"TARGET_REACHED", "DEADLINE_EXPIRED", "MAINTENANCE_COMPLETE", "MAINTENANCE_FAULT_ABORT"}:
            await self._emit_event(
                session,
                occurred_at=ts,
                event_type=dec.transition,
                severity="warning" if "ABORT" in dec.transition or "EXPIRED" in dec.transition else "info",
                title=f"Sessione {dec.configured}: {dec.transition}",
                detail=f"Ritorno a {dec.strategy} (SOC {dec.soc}%)",
                metadata={"seq": dec.seq, "soc": dec.soc},
            )

        await self._detect_unreachable(session, dec, ts)

        if dec.safety_reason != self.state.last_safety_reason:
            if dec.safety_reason == "SOC_RESERVE":
                if (
                    self.state.last_soc_limit_emitted_at is None
                    or (ts - self.state.last_soc_limit_emitted_at).total_seconds() >= 900
                ):
                    self.state.last_soc_limit_emitted_at = ts
                    await self._emit_event(
                        session,
                        occurred_at=ts,
                        event_type="SOC_LIMIT",
                        severity="warning",
                        title=f"Intervento Safety: {dec.safety_reason}",
                        detail=f"SOC {dec.soc}% · Candidato {dec.candidate_w} W -> Simulato {dec.simulated_w} W",
                        metadata={"seq": dec.seq, "safety_reason": dec.safety_reason},
                    )
            elif dec.safety_reason == "SOC_CEILING":
                if (
                    self.state.last_soc_ceiling_emitted_at is None
                    or (ts - self.state.last_soc_ceiling_emitted_at).total_seconds() >= 900
                ):
                    self.state.last_soc_ceiling_emitted_at = ts
                    await self._emit_event(
                        session,
                        occurred_at=ts,
                        event_type="SOC_CEILING",
                        severity="info",
                        title="Batteria piena: SOC_CEILING",
                        detail=f"SOC {dec.soc}% · Candidato {dec.candidate_w} W -> Simulato {dec.simulated_w} W",
                        metadata={"seq": dec.seq, "safety_reason": dec.safety_reason},
                    )
            elif dec.safety_reason == "VOLTAGE_LIMIT":
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="POWER_LIMIT",
                    severity="warning",
                    title=f"Limite Safety applicato: {dec.safety_reason}",
                    detail=f"Candidato {dec.candidate_w} W -> Limitato {dec.limited_w} W",
                    metadata={"seq": dec.seq, "safety_reason": dec.safety_reason},
                )
            elif dec.safety_reason == "POWER_LIMIT":
                cand_w = dec.candidate_w if dec.candidate_w is not None else 0.0
                lim_w = dec.limited_w if dec.limited_w is not None else 0.0
                disp = getattr(dec, "disposition", None) or ""
                non_safety_disp = disp in {
                    "NO_PV_SURPLUS",
                    "PARTIAL_PV_SURPLUS",
                    "GRID_CHARGE_DISABLED",
                    "RAMP_OR_DEADBAND",
                }
                meaningful_clamp = abs(cand_w - lim_w) >= 5.0 and not non_safety_disp
                cooldown_ok = (
                    self.state.last_power_limit_emitted_at is None
                    or (ts - self.state.last_power_limit_emitted_at).total_seconds() >= 900
                )
                if meaningful_clamp and cooldown_ok:
                    self.state.last_power_limit_emitted_at = ts
                    disp_suffix = f" · {disp}" if disp else ""
                    await self._emit_event(
                        session,
                        occurred_at=ts,
                        event_type="POWER_LIMIT",
                        severity="warning",
                        title=f"Limite Safety applicato: {dec.safety_reason}",
                        detail=f"Candidato {dec.candidate_w} W -> Limitato {dec.limited_w} W{disp_suffix}",
                        metadata={"seq": dec.seq, "safety_reason": dec.safety_reason, "disposition": disp},
                    )
            elif dec.safety_reason == "STALE_TELEMETRY":
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="TELEMETRY_STALE",
                    severity="error",
                    title="Telemetria scaduta -> SAFE_MODE",
                    detail="Ingresso automatico in SAFE_MODE per stale telemetry",
                    metadata={"seq": dec.seq},
                )
            self.state.last_safety_reason = dec.safety_reason

        if dec.ha_inputs is not None:
            ha_on = dec.ha_inputs.ha_online
            if self.state.last_ha_online is not None and ha_on != self.state.last_ha_online:
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="HA_ONLINE" if ha_on else "HA_OFFLINE",
                    severity="info" if ha_on else "warning",
                    title="Home Assistant Online" if ha_on else "Home Assistant Offline",
                    detail="Stato heartbeat HA visto dall'ESP32",
                )
            self.state.last_ha_online = ha_on

    async def _detect_unreachable(self, session: AsyncSession, dec: DecisionAuditPayload, ts: datetime) -> None:
        """One event when the target becomes unreachable and one when it ends, both after a stable minute."""
        if bool(dec.unreachable) == self.state.unreachable_active:
            self.state.unreachable_changed_since = None
            return
        if self.state.unreachable_changed_since is None:
            self.state.unreachable_changed_since = ts
        if ts - self.state.unreachable_changed_since < UNREACHABLE_STABLE_FOR:
            return
        since = self.state.unreachable_changed_since
        self.state.unreachable_active = bool(dec.unreachable)
        self.state.unreachable_changed_since = None
        if dec.unreachable:
            await self._emit_event(
                session,
                occurred_at=since,
                event_type="TARGET_UNREACHABLE",
                severity="warning",
                title="Target SOC irraggiungibile con i limiti attuali",
                detail=f"Richiesti {dec.average_w} W medi, limite {dec.safety_max_w} W",
                metadata={"seq": dec.seq, "average_w": dec.average_w, "safety_max_w": dec.safety_max_w},
            )
        else:
            await self._emit_event(
                session,
                occurred_at=since,
                event_type="TARGET_UNREACHABLE_END",
                severity="info",
                title="Target SOC di nuovo raggiungibile o sessione terminata",
                detail=f"Strategia {dec.strategy} · SOC {dec.soc}%",
                metadata={"seq": dec.seq, "soc": dec.soc},
            )

    async def _handle_ack(self, session: AsyncSession, data: dict[str, Any], now: datetime) -> None:
        ack = AuxEventPayload.model_validate(data)
        ts = ack.timestamp or now
        if ack.aux1 is not None or "aux" in str(ack.message_id or "").lower():
            session.add(
                AuxEvent(
                    occurred_at=ts,
                    device_id=self.device_id,
                    origin="MQTT",
                    action=ack.message_id,
                    outcome=ack.reason,
                    aux_state=ack.aux1,
                    physical_feedback=None,
                    raw_json=data,
                )
            )
            await self._emit_event(
                session,
                occurred_at=ts,
                event_type="AUX_COMMAND",
                severity="info" if ack.accepted else "warning",
                title=f"Comando AUX / MQTT ACK: {ack.reason}",
                detail=f"AUX1={ack.aux1} · accepted={ack.accepted}",
                metadata=data,
            )

    async def _handle_config_state(
        self, session: AsyncSession, data: dict[str, Any], now: datetime, *, source: str
    ) -> None:
        cfg = ConfigStatePayload.model_validate(data)
        if cfg.revision is not None and cfg.revision != self.state.last_config_revision:
            session.add(
                ConfigurationRevision(
                    recorded_at=now,
                    device_id=self.device_id,
                    source=source,
                    revision=cfg.revision,
                    strategy_name=cfg.strategy_name,
                    config_json=data,
                )
            )
            if self.state.last_config_revision is not None:
                await self._emit_event(
                    session,
                    occurred_at=now,
                    event_type="CONFIG_CHANGE",
                    severity="info",
                    title=f"Configurazione ESP aggiornata (rev {cfg.revision})",
                    detail=f"Strategia configurata: {cfg.strategy_name or cfg.strategy}",
                    metadata={"revision": cfg.revision, "source": source},
                )
            self.state.last_config_revision = cfg.revision

    async def _handle_diagnostics(self, session: AsyncSession, data: dict[str, Any], now: datetime) -> None:
        diag = DiagnosticsPayload.model_validate(data)
        raw = diag.model_dump(mode="json", exclude_none=True)
        raw["rssi_dbm"] = diag.rssi
        await self._upsert_health(
            session,
            "esp32",
            "online",
            self._merge_esp32_detail(raw),
            now,
        )
        await self._upsert_device(session, firmware=diag.firmware, seen_at=now)

    async def _handle_manual(self, session: AsyncSession, data: dict[str, Any], now: datetime) -> None:
        man = ManualStatePayload.model_validate(data)
        await self._upsert_health(
            session,
            "aux1",
            "online" if man.aux1 == "ON" else "off",
            man.model_dump(mode="json"),
            now,
        )
        mode_now = man.operating_mode
        if mode_now and self.state.last_operating_mode and mode_now != self.state.last_operating_mode:
            ts = man.timestamp or now
            meta = {
                "from": self.state.last_operating_mode,
                "to": mode_now,
                "live_lock": man.live_lock,
                "desired_mode": man.desired_mode,
                "runtime_state": man.runtime_state,
                "fault_count_15m": man.fault_count_15m,
            }
            requested_shadow = man.desired_mode == "SHADOW" and man.runtime_state != "LIVE_FAILSAFE_HOLD"
            if self.state.last_operating_mode == "LIVE" and mode_now == "SHADOW" and requested_shadow:
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="MODE_SHADOW_REQUESTED",
                    severity="info",
                    title="Passaggio a SHADOW richiesto",
                    detail="Controllo rilasciato all'inverter su richiesta dell'utente",
                    metadata=meta,
                )
            elif self.state.last_operating_mode == "LIVE" and mode_now == "SHADOW":
                is_hold = man.runtime_state == "LIVE_FAILSAFE_HOLD"
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="MODE_FALLBACK_SHADOW",
                    severity="warning" if is_hold else "error",
                    title=(
                        "Failsafe temporaneo: LIVE → Failsafe Hold (auto-recovery attivo)"
                        if is_hold
                        else "Cambio modalità inatteso: LIVE → SHADOW"
                    ),
                    detail=f"Motivo ESP32: {man.live_lock or man.runtime_state or 'N/D'}",
                    metadata=meta,
                )
            elif self.state.last_operating_mode == "SHADOW" and mode_now == "LIVE":
                await self._emit_event(
                    session,
                    occurred_at=ts,
                    event_type="MODE_LIVE_ACTIVE",
                    severity="info",
                    title="Modalità LIVE attivata",
                    detail=f"Stato: {man.runtime_state or man.live_lock or 'LIVE'}",
                    metadata=meta,
                )
        if mode_now:
            self.state.last_operating_mode = mode_now
            self.state.last_live_lock = man.live_lock

    async def _handle_ha_inputs(self, session: AsyncSession, data: dict[str, Any], now: datetime) -> None:
        ha_online = bool(data.get("ha_online"))
        await self._upsert_health(
            session,
            "home_assistant",
            "online" if ha_online else "offline",
            data,
            now,
        )
        for kind in ("forecast_solar", "forecast_ratio", "weather", "load_profile", "heartbeat"):
            entry = data.get(kind)
            if isinstance(entry, dict) and self._ha_input_is_new(session, kind, entry):
                session.add(
                    ExternalInput(
                        received_at=now,
                        source_timestamp=parse_utc_timestamp(entry.get("timestamp")),
                        valid_until=parse_utc_timestamp(entry.get("expires_at") or entry.get("valid_until")),
                        device_id=self.device_id,
                        input_kind=kind,
                        status=str(entry.get("status", "unavailable")),
                        age_s=entry.get("age_s"),
                        used=bool(entry.get("used", False)),
                        quality=entry.get("quality"),
                        payload_json=entry,
                    )
                )

    def _ha_input_is_new(self, session: AsyncSession, kind: str, entry: dict[str, Any]) -> bool:
        signature = _ha_input_signature(entry)
        now_mono = time.monotonic()
        saved = self._ha_inputs_saved.get(kind)
        if saved is not None and saved[0] == signature and now_mono - saved[1] < HA_INPUT_REFRESH_S:
            return False
        _after_commit(session, lambda: self._ha_inputs_saved.update({kind: (signature, now_mono)}))
        return True

    async def _handle_external_input(
        self, session: AsyncSession, kind: str, data: dict[str, Any], now: datetime, *, retain: bool
    ) -> None:
        env = ExternalInputEnvelope.model_validate(data)
        session.add(
            ExternalInput(
                received_at=now,
                source_timestamp=env.timestamp,
                valid_until=env.valid_until,
                device_id=self.device_id,
                input_kind=kind,
                status="retained_ignored" if retain else "valid",
                used=False,
                quality=env.quality,
                payload_json=env.payload or env.data or data,
            )
        )

    async def _handle_sem_mqtt(
        self, session: AsyncSession, suffix: str, data: dict[str, Any], now: datetime
    ) -> None:
        sem = SemSnapshotPayload.model_validate(data)
        self.state.last_sem_snapshot = sem
        ts = sem.timestamp or now
        session.add(
            ExternalInput(
                received_at=now,
                source_timestamp=ts,
                device_id=self.device_id,
                input_kind=f"sem:{suffix.split('/')[-1]}",
                status="valid",
                used=False,
                quality="observed",
                payload_json=data,
            )
        )
        if self.state.last_decision_payload is not None:
            await self._record_sem_comparison(session, ts, self.state.last_decision_payload, sem)

    async def _record_sem_comparison(
        self,
        session: AsyncSession,
        ts: datetime,
        dec: DecisionAuditPayload,
        sem: SemSnapshotPayload,
    ) -> None:
        batt_v = self.state.last_telemetry_payload.battery_v if self.state.last_telemetry_payload else None
        pt = compare_sem_and_esp(
            compared_at=ts,
            sem_decision=sem.sem_decision,
            sem_amps=sem.sem_amps,
            solarman_mode=sem.solarman_mode,
            esp_strategy=dec.strategy,
            esp_simulated_w=dec.simulated_w,
            actual_battery_w=dec.battery_w,
            actual_grid_w=dec.grid_w,
            actual_soc=dec.soc,
            battery_voltage_v=batt_v,
            thresholds=self.sem_thresholds,
        )
        stmt = (
            insert(SemComparison)
            .values(
                compared_at=pt.compared_at,
                device_id=self.device_id,
                sem_decision=pt.sem_decision,
                sem_mapped_strategy=pt.sem_mapped_strategy,
                sem_amps=pt.sem_amps,
                sem_target_w=pt.sem_target_w,
                esp_strategy=pt.esp_strategy,
                esp_simulated_w=pt.esp_simulated_w,
                actual_battery_w=pt.actual_battery_w,
                actual_grid_w=pt.actual_grid_w,
                actual_soc=pt.actual_soc,
                comparable=pt.comparable,
                concordant=pt.concordant,
                direction_match=pt.direction_match,
                strategy_match=pt.strategy_match,
                watt_diff=pt.watt_diff,
                reason=pt.reason,
            )
            .on_conflict_do_nothing()
        )
        await session.execute(stmt)
