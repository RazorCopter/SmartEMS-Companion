import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plug, Settings2 } from "lucide-react";
import { apiFetch, type AuthUser } from "../lib/api";
import { fmtTime } from "../lib/format";
import { HelpTip } from "../components/HelpTip";
import { PageHeader } from "../components/shared/PageHeader";
import { HomeLoadsSettingsPanel } from "../components/settings/HomeLoadsSettingsPanel";
import { useTheme } from "../theme/useTheme";

interface Props {
  user: AuthUser;
}

export function SettingsPage({ user }: Props) {
  const { resolvedScheme } = useTheme();
  const qc = useQueryClient();
  const [settingsTab, setSettingsTab] = useState<"system" | "home_loads">("system");
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiFetch<any>("/api/v1/settings"),
  });

  const [thresholdW, setThresholdW] = useState(100);
  const [mpptCorrectionPct, setMpptCorrectionPct] = useState(-9);
  const [timezone, setTimezone] = useState("Europe/Rome");
  const [unitsPower, setUnitsPower] = useState("kW");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importEurKwh, setImportEurKwh] = useState(0.28);
  const [exportEurKwh, setExportEurKwh] = useState(0.10);
  const [tariffFeedback, setTariffFeedback] = useState<string | null>(null);

  const tariffsQuery = useQuery({
    queryKey: ["settings-tariffs"],
    queryFn: () => apiFetch<{ import_eur_kwh: number; export_eur_kwh: number; currency: string }>("/api/v1/settings/tariffs"),
  });

  useEffect(() => {
    if (tariffsQuery.data) {
      setImportEurKwh(Number(tariffsQuery.data.import_eur_kwh ?? 0.28));
      setExportEurKwh(Number(tariffsQuery.data.export_eur_kwh ?? 0.10));
    }
  }, [tariffsQuery.data]);

  const tariffsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean }>("/api/v1/settings/tariffs", {
        method: "POST",
        body: JSON.stringify({ import_eur_kwh: importEurKwh, export_eur_kwh: exportEurKwh, currency: "EUR" }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings-tariffs"] });
      setTariffFeedback("Tariffe energia salvate.");
    },
    onError: (err) => {
      setTariffFeedback(err instanceof Error ? err.message : "Errore salvataggio tariffe");
    },
  });
  const [testResult, setTestResult] = useState<string | null>(null);
  const [auxAutoOffMin, setAuxAutoOffMin] = useState(60);
  const [auxFeedback, setAuxFeedback] = useState<string | null>(null);

  const [mqttEnabled, setMqttEnabled] = useState(true);
  const [mqttHost, setMqttHost] = useState("");
  const [mqttPort, setMqttPort] = useState(1883);
  const [mqttTls, setMqttTls] = useState(false);
  const [mqttUsername, setMqttUsername] = useState("");
  const [mqttPassword, setMqttPassword] = useState("");
  const [mqttClearPassword, setMqttClearPassword] = useState(false);
  const [mqttPasswordConfigured, setMqttPasswordConfigured] = useState(false);
  const [mqttBaseTopic, setMqttBaseTopic] = useState("afore/afore-ems/v1");
  const [mqttPublishEnabled, setMqttPublishEnabled] = useState(true);
  const [mqttPublishPrefix, setMqttPublishPrefix] = useState("companion");
  const [mqttPublishInterval, setMqttPublishInterval] = useState(20);
  const [haDiscoveryEnabled, setHaDiscoveryEnabled] = useState(true);
  const [haDiscoveryPrefix, setHaDiscoveryPrefix] = useState("homeassistant");
  const [mqttFeedback, setMqttFeedback] = useState<string | null>(null);

  const mqttQuery = useQuery({
    queryKey: ["settings-mqtt"],
    queryFn: () => apiFetch<Record<string, any>>("/api/v1/settings/mqtt"),
  });

  useEffect(() => {
    const m = mqttQuery.data;
    if (!m) return;
    setMqttEnabled(Boolean(m.enabled ?? true));
    setMqttHost(String(m.host ?? ""));
    setMqttPort(Number(m.port ?? 1883));
    setMqttTls(Boolean(m.tls ?? false));
    setMqttUsername(String(m.username ?? ""));
    setMqttPassword("");
    setMqttClearPassword(false);
    setMqttPasswordConfigured(Boolean(m.password_configured));
    setMqttBaseTopic(String(m.base_topic ?? "afore/afore-ems/v1"));
    setMqttPublishEnabled(Boolean(m.publish_enabled ?? true));
    setMqttPublishPrefix(String(m.publish_prefix ?? "companion"));
    setMqttPublishInterval(Number(m.publish_interval_s ?? 20));
    setHaDiscoveryEnabled(Boolean(m.ha_discovery_enabled ?? true));
    setHaDiscoveryPrefix(String(m.ha_discovery_prefix ?? "homeassistant"));
  }, [mqttQuery.data]);

  const mqttMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ ok: boolean; config: Record<string, any> }>("/api/v1/settings/mqtt", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["settings-mqtt"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
      setMqttPassword("");
      setMqttClearPassword(false);
      setMqttPasswordConfigured(Boolean(res.config?.password_configured));
      setMqttFeedback("Configurazione MQTT salvata. Il collector si riconnetterà automaticamente entro pochi secondi.");
    },
    onError: (err) => {
      setMqttFeedback(err instanceof Error ? err.message : "Errore salvataggio configurazione MQTT");
    },
  });

  function onSaveMqtt(e: FormEvent) {
    e.preventDefault();
    setMqttFeedback(null);
    mqttMutation.mutate({
      enabled: mqttEnabled,
      host: mqttHost.trim(),
      port: mqttPort,
      tls: mqttTls,
      username: mqttUsername.trim(),
      password: mqttPassword.length > 0 ? mqttPassword : null,
      clear_password: mqttClearPassword,
      base_topic: mqttBaseTopic.trim(),
      publish_enabled: mqttPublishEnabled,
      publish_prefix: mqttPublishPrefix.trim(),
      publish_interval_s: mqttPublishInterval,
      ha_discovery_enabled: haDiscoveryEnabled,
      ha_discovery_prefix: haDiscoveryPrefix.trim(),
    });
  }

  const auxQuery = useQuery({
    queryKey: ["esp32-ems-policy"],
    queryFn: () => apiFetch<{ policy: Record<string, any>; manual: Record<string, any> }>("/api/v1/ems/policy"),
    refetchInterval: 10000,
    retry: false,
  });

  const auxMutation = useMutation({
    mutationFn: (payload: { on: boolean; auto_off_s: number }) =>
      apiFetch<{ ok: boolean; aux1: string }>("/api/v1/ems/aux1", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["esp32-ems-policy"] });
      qc.invalidateQueries({ queryKey: ["live"] });
      setAuxFeedback(res.aux1 === "ON" ? "Relè AUX1 attivato." : "Relè AUX1 spento.");
    },
    onError: (err) => {
      setAuxFeedback(err instanceof Error ? err.message : "Errore comando AUX1");
    },
  });

  useEffect(() => {
    if (data?.companion) {
      setThresholdW(Number(data.companion.sem_concordance_watt_threshold ?? 100));
      setMpptCorrectionPct(Number(data.companion.mppt_pv_correction_pct ?? -9));
      setTimezone(String(data.companion.timezone ?? "Europe/Rome"));
      setUnitsPower(String(data.companion.units_power ?? "kW"));
    }
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch("/api/v1/settings", { method: "PATCH", body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["live"] });
      qc.invalidateQueries({ queryKey: ["history-live-compact"] });
      setFeedback("Impostazioni Companion salvate.");
    },
    onError: (err) => {
      setFeedback(err instanceof Error ? err.message : "Errore salvataggio");
    },
  });

  async function runConnectionTest(target: "esp32" | "database") {
    setTestResult("Verifica connessione in corso...");
    try {
      const res = await apiFetch<any>(`/api/v1/settings/test-connection?target=${target}`, { method: "POST" });
      setTestResult(
        res.ok
          ? `${target.toUpperCase()}: Connessione riuscita (${res.firmware || res.detail || "OK"})`
          : `${target.toUpperCase()}: Errore - ${res.detail}`
      );
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : "Test fallito");
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    saveMutation.mutate({
      sem_concordance_watt_threshold: thresholdW,
      mppt_pv_correction_pct: mpptCorrectionPct,
      timezone,
      units_power: unitsPower,
      theme: resolvedScheme,
    });
  }

  const isAdmin = user.role === "admin";
  const integ = data?.integrations ?? {};
  const ret = data?.retention ?? {};
  const auxManual = auxQuery.data?.manual;
  const auxIsOn = auxManual?.aux1 === "ON";
  const auxAutoOffMs = Number(auxManual?.aux_auto_off_ms ?? 0);

  return (
    <>
      <PageHeader
        title="Impostazioni Companion"
        subtitle={`Ruolo attivo: ${user.role} · Nessun segreto o password viene esposto dalle API`}
        badges={<span className="chip shadow">Gestione Companion &amp; Relè AUX1</span>}
      />

      <nav className="ems-tabs-bar" role="tablist" aria-label="Sezioni Impostazioni Companion" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginBottom: 16 }}>
        <button
          type="button"
          role="tab"
          aria-selected={settingsTab === "system"}
          className={`ems-tab-btn ${settingsTab === "system" ? "active" : ""}`}
          onClick={() => setSettingsTab("system")}
        >
          <span className="ems-tab-icon"><Settings2 size={17} /></span>
          <span className="ems-tab-text">
            <strong>Sistema, MQTT &amp; AUX1</strong>
            <small>Connessione ESP32, Broker MQTT, Preferenze &amp; Diagnostica</small>
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={settingsTab === "home_loads"}
          className={`ems-tab-btn ${settingsTab === "home_loads" ? "active" : ""}`}
          onClick={() => setSettingsTab("home_loads")}
        >
          <span className="ems-tab-icon"><Plug size={17} /></span>
          <span className="ems-tab-text">
            <strong>Utenze Casa (MQTT HA)</strong>
            <small>Configura nomi, chiavi sensore, icone e soglie Watt</small>
          </span>
        </button>
      </nav>

      {settingsTab === "home_loads" ? (
        <HomeLoadsSettingsPanel isAdmin={isAdmin} />
      ) : (
        <>
      {isLoading || !data ? (
        <div className="card">Caricamento configurazione...</div>
      ) : (
        <section className="grid-2">
          <article className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Relè AUX1 (ESP32 · GPIO47)</h2>
                <p className="card-sub">Comando diretto del contatto ausiliario sull’ESP32</p>
              </div>
              <span className={`badge ${auxIsOn ? "measured" : "simulated"}`}>
                {auxManual ? (auxIsOn ? "ACCESO" : "SPENTO") : "N/D"}
              </span>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 14,
                padding: "12px 14px",
                borderRadius: 10,
                background: "var(--bg-inset, rgba(255,255,255,0.03))",
                border: "1px solid var(--border-subtle, rgba(255,255,255,0.08))",
                marginBottom: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {auxIsOn ? "Relè AUX1 attivo" : "Relè AUX1 disattivo"}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                  {auxIsOn && auxAutoOffMs > 0
                    ? `Spegnimento automatico tra ~${Math.ceil(auxAutoOffMs / 60000)} min`
                    : auxManual?.last_aux_origin
                    ? `Ultimo comando: ${auxManual.last_aux_origin}`
                    : "Stato comandato via REST sull’ESP32"}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={auxIsOn}
                aria-label={auxIsOn ? "Spegni relè AUX1" : "Attiva relè AUX1"}
                disabled={!isAdmin || auxMutation.isPending || !auxManual}
                onClick={() => {
                  setAuxFeedback(null);
                  auxMutation.mutate({
                    on: !auxIsOn,
                    auto_off_s: !auxIsOn ? auxAutoOffMin * 60 : 0,
                  });
                }}
                style={{
                  position: "relative",
                  width: 54,
                  height: 30,
                  borderRadius: 999,
                  border: `1px solid ${auxIsOn ? "rgba(52,211,153,0.65)" : "var(--border-strong, rgba(255,255,255,0.2))"}`,
                  background: auxIsOn ? "rgba(52,211,153,0.28)" : "rgba(148,163,184,0.16)",
                  cursor: !isAdmin || auxMutation.isPending || !auxManual ? "not-allowed" : "pointer",
                  transition: "background 0.2s ease, border-color 0.2s ease",
                  flexShrink: 0,
                  padding: 0,
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    top: 3,
                    left: auxIsOn ? 27 : 3,
                    width: 22,
                    height: 22,
                    borderRadius: "50%",
                    background: auxIsOn ? "#34d399" : "#94a3b8",
                    boxShadow: auxIsOn ? "0 0 10px rgba(52,211,153,0.65)" : "none",
                    transition: "left 0.2s ease, background 0.2s ease",
                  }}
                />
              </button>
            </div>

            <div className="kv-row" style={{ alignItems: "center" }}>
              <span className="kv-label">Timer auto-spegnimento all’accensione</span>
              <select
                value={auxAutoOffMin}
                onChange={(e) => setAuxAutoOffMin(Number(e.target.value))}
                disabled={!isAdmin || auxMutation.isPending}
                style={{ maxWidth: 160 }}
              >
                <option value={15}>15 minuti</option>
                <option value={30}>30 minuti</option>
                <option value={60}>60 minuti</option>
                <option value={120}>120 minuti</option>
                <option value={0}>Resta acceso (nessuno spegnimento)</option>
              </select>
            </div>

            {auxFeedback && (
              <p className="card-sub" style={{ marginTop: 10, color: auxMutation.isError ? "var(--fault-red, #f87171)" : "var(--battery-color, #34d399)" }}>
                {auxFeedback}
              </p>
            )}
            {!isAdmin && (
              <p className="card-sub" style={{ marginTop: 8 }}>
                Solo gli amministratori possono pilotare il relè AUX1.
              </p>
            )}
          </article>
          <article className="card">
            <div className="card-header">
              <h2 className="card-title">Stato Integrazioni (Sola Lettura)</h2>
              <span className="badge measured">Segreti redatti</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">MQTT Broker</span>
              <span className="kv-val">
                {integ.mqtt?.host}:{integ.mqtt?.port} · pwd configured={String(Boolean(integ.mqtt?.password_configured))} ·{" "}
                <strong>{integ.mqtt?.status}</strong>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">ESP32 REST (Bootstrap/Backfill)</span>
              <span className="kv-val">
                {integ.esp32?.url} · pwd configured={String(Boolean(integ.esp32?.password_configured))} ·{" "}
                <strong>{integ.esp32?.status}</strong>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Home Assistant</span>
              <span className="kv-val">
                MQTT push: {integ.home_assistant?.status} · REST fallback: {String(Boolean(integ.home_assistant?.rest_fallback_enabled))}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Ultimo collegamento MQTT / ESP32</span>
              <span className="kv-val">{fmtTime(integ.mqtt?.last_connected_at || integ.esp32?.last_connected_at)}</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Retention TimescaleDB / Backup</span>
              <span className="kv-val">
                Raw {ret.raw_mqtt_days}g · 5s {ret.telemetry_days}g · Decisioni {ret.decisions_days ?? 180}g · 1m {ret.agg_1m_days}g · Backup{" "}
                {ret.backup_retention_days}g
              </span>
            </div>

            {isAdmin && (
              <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                <button type="button" className="btn" onClick={() => runConnectionTest("database")}>
                  Test Database
                </button>
                <button type="button" className="btn" onClick={() => runConnectionTest("esp32")}>
                  Test ESP32
                </button>
              </div>
            )}
            {testResult && (
              <p role="status" style={{ marginTop: 10, fontSize: 12.5, color: "var(--accent-teal)" }}>
                {testResult}
              </p>
            )}
          </article>

          <article className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Broker MQTT &amp; Home Assistant Discovery</h2>
                <p className="card-sub">
                  Connessione del collector al broker MQTT e pubblicazione dei kWh/KPI su Home Assistant (hot-reload automatico).
                </p>
              </div>
              {!isAdmin && <span className="badge unavailable">Solo Admin modificabile</span>}
            </div>
            <form onSubmit={onSaveMqtt} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: isAdmin ? "pointer" : "default" }}>
                  <input
                    type="checkbox"
                    checked={mqttEnabled}
                    onChange={(e) => setMqttEnabled(e.target.checked)}
                    disabled={!isAdmin}
                  />
                  MQTT attivo
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: isAdmin ? "pointer" : "default" }}>
                  <input
                    type="checkbox"
                    checked={mqttTls}
                    onChange={(e) => setMqttTls(e.target.checked)}
                    disabled={!isAdmin}
                  />
                  TLS/SSL
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: isAdmin ? "pointer" : "default" }}>
                  <input
                    type="checkbox"
                    checked={mqttPublishEnabled}
                    onChange={(e) => setMqttPublishEnabled(e.target.checked)}
                    disabled={!isAdmin}
                  />
                  Pubblica energia/KPI
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: isAdmin ? "pointer" : "default" }}>
                  <input
                    type="checkbox"
                    checked={haDiscoveryEnabled}
                    onChange={(e) => setHaDiscoveryEnabled(e.target.checked)}
                    disabled={!isAdmin || !mqttPublishEnabled}
                  />
                  HA Auto-Discovery
                </label>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Host Broker MQTT
                  <input
                    type="text"
                    className="input-field"
                    placeholder="es. 10.0.10.10"
                    value={mqttHost}
                    onChange={(e) => setMqttHost(e.target.value)}
                    disabled={!isAdmin}
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Porta
                  <input
                    type="number"
                    className="input-field"
                    min={1}
                    max={65535}
                    value={mqttPort}
                    onChange={(e) => setMqttPort(Number(e.target.value))}
                    disabled={!isAdmin}
                  />
                </label>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Username (opzionale)
                  <input
                    type="text"
                    className="input-field"
                    autoComplete="off"
                    value={mqttUsername}
                    onChange={(e) => setMqttUsername(e.target.value)}
                    disabled={!isAdmin}
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Password {mqttPasswordConfigured ? "(configurata)" : "(non impostata)"}
                  <input
                    type="password"
                    className="input-field"
                    autoComplete="new-password"
                    placeholder={mqttPasswordConfigured ? "•••••••• (vuoto = invariata)" : "Inserisci password"}
                    value={mqttPassword}
                    onChange={(e) => {
                      setMqttPassword(e.target.value);
                      if (e.target.value) setMqttClearPassword(false);
                    }}
                    disabled={!isAdmin}
                  />
                </label>
              </div>

              {isAdmin && mqttPasswordConfigured && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-muted)" }}>
                  <input
                    type="checkbox"
                    checked={mqttClearPassword}
                    onChange={(e) => {
                      setMqttClearPassword(e.target.checked);
                      if (e.target.checked) setMqttPassword("");
                    }}
                  />
                  Rimuovi password salvata al prossimo salvataggio
                </label>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Base topic ESP32
                  <input
                    type="text"
                    className="input-field"
                    value={mqttBaseTopic}
                    onChange={(e) => setMqttBaseTopic(e.target.value)}
                    disabled={!isAdmin}
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Prefisso Companion
                  <input
                    type="text"
                    className="input-field"
                    value={mqttPublishPrefix}
                    onChange={(e) => setMqttPublishPrefix(e.target.value)}
                    disabled={!isAdmin || !mqttPublishEnabled}
                  />
                </label>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Intervallo pubblicazione (s)
                  <input
                    type="number"
                    className="input-field"
                    min={10}
                    max={3600}
                    value={mqttPublishInterval}
                    onChange={(e) => setMqttPublishInterval(Number(e.target.value))}
                    disabled={!isAdmin || !mqttPublishEnabled}
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12.5, color: "var(--text-secondary)" }}>
                  Prefisso HA Discovery
                  <input
                    type="text"
                    className="input-field"
                    value={haDiscoveryPrefix}
                    onChange={(e) => setHaDiscoveryPrefix(e.target.value)}
                    disabled={!isAdmin || !mqttPublishEnabled || !haDiscoveryEnabled}
                  />
                </label>
              </div>

              <p className="card-sub" style={{ margin: "2px 0 0" }}>
                Topic pubblicato:{" "}
                <code className="mono">
                  {(mqttBaseTopic.trim().replace(/\/+$/, "") || "afore/afore-ems/v1")}/
                  {(mqttPublishPrefix.trim().replace(/^\/+|\/+$/g, "") || "companion")}/energy/today
                </code>
              </p>

              {isAdmin && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                  <button type="submit" className="btn btn-primary" disabled={mqttMutation.isPending}>
                    {mqttMutation.isPending ? "Salvataggio..." : "Salva configurazione MQTT"}
                  </button>
                </div>
              )}
              {mqttFeedback && (
                <p
                  role="status"
                  className="card-sub"
                  style={{
                    margin: 0,
                    color: mqttMutation.isError ? "var(--fault-red, #f87171)" : "var(--battery-color, #34d399)",
                  }}
                >
                  {mqttFeedback}
                </p>
              )}
            </form>
          </article>

          <article className="card">
            <div className="card-header">
              <h2 className="card-title">Preferenze UI &amp; Calibrazione FV</h2>
              {!isAdmin && <span className="badge unavailable">Solo Admin modificabile</span>}
            </div>
            <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label style={{ display: "grid", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                <span>
                  Correzione sensori DC MPPT (%)
                  <span style={{ marginLeft: 6, fontSize: 11, color: "var(--text-muted)" }}>
                    (es. -9% = ×0,91 · 0% = grezzo)
                  </span>
                </span>
                <input
                  type="number"
                  className="input-field"
                  min={-30}
                  max={15}
                  step={0.5}
                  value={mpptCorrectionPct}
                  onChange={(e) => setMpptCorrectionPct(Number(e.target.value))}
                  disabled={!isAdmin}
                />
              </label>

              <label style={{ display: "grid", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                Timezone
                <input
                  type="text"
                  className="input-field"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  disabled={!isAdmin}
                />
              </label>

              <label style={{ display: "grid", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                Unità potenza predefinita
                <select
                  className="input-field"
                  value={unitsPower}
                  onChange={(e) => setUnitsPower(e.target.value)}
                  disabled={!isAdmin}
                >
                  <option value="kW">kW (kilowatt)</option>
                  <option value="W">W (watt)</option>
                </select>
              </label>

              <p className="card-sub" style={{ margin: 0 }}>
                Lo schema colore Chiaro/Scuro è selezionabile direttamente dal pulsante in fondo alla barra laterale.
              </p>

              {isAdmin && (
                <button type="submit" className="btn primary" disabled={saveMutation.isPending}>
                  {saveMutation.isPending ? "Salvataggio..." : "Salva impostazioni"}
                </button>
              )}
              {feedback && (
                <p role="status" style={{ fontSize: 12.5, color: "var(--accent-teal)" }}>
                  {feedback}
                </p>
              )}
            </form>
          </article>

          <article className="card">
            <div className="card-header">
              <h2 className="card-title">Tariffe Energia (€/kWh)</h2>
              {!isAdmin && <span className="badge unavailable">Solo Admin modificabile</span>}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setTariffFeedback(null);
                tariffsMutation.mutate();
              }}
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <label style={{ display: "grid", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                Prezzo acquisto rete (€/kWh)
                <input
                  type="number"
                  className="input-field"
                  min={0}
                  max={5}
                  step={0.005}
                  value={importEurKwh}
                  onChange={(e) => setImportEurKwh(Number(e.target.value))}
                  disabled={!isAdmin}
                />
              </label>
              <label style={{ display: "grid", gap: 5, fontSize: 12.5, color: "var(--text-secondary)" }}>
                Valore immissione / SSP (€/kWh)
                <input
                  type="number"
                  className="input-field"
                  min={0}
                  max={5}
                  step={0.005}
                  value={exportEurKwh}
                  onChange={(e) => setExportEurKwh(Number(e.target.value))}
                  disabled={!isAdmin}
                />
              </label>
              {isAdmin && (
                <button type="submit" className="btn primary" disabled={tariffsMutation.isPending}>
                  {tariffsMutation.isPending ? "Salvataggio..." : "Salva tariffe"}
                </button>
              )}
              {tariffFeedback && (
                <p role="status" style={{ fontSize: 12.5, color: "var(--accent-teal)" }}>
                  {tariffFeedback}
                </p>
              )}
            </form>
          </article>
        </section>
      )}

      {!isLoading && data?.resources && (() => {
        const esp = data.resources.esp32 ?? {};
        const api = data.resources.containers?.api ?? {};
        const coll = data.resources.containers?.collector ?? {};
        const db = data.resources.database ?? {};
        const fmtKb = (b: unknown) => (typeof b === "number" ? `${Math.round(b / 1024)} KB` : "N/D");
        const fmtMb = (b: unknown) => (typeof b === "number" ? `${(b / (1024 * 1024)).toFixed(2)} MB` : "N/D");
        return (
          <section className="grid-2" style={{ marginTop: 16 }}>
            <article className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Diagnostica Risorse ESP32 ({esp.ota_slot || "app"})</h2>
                  <p className="card-sub">CPU FreeRTOS, SRAM interna, PSRAM ring buffer e Flash NVS</p>
                </div>
                <span className="badge measured">{esp.firmware || "v5.1"}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">
                  Utilizzo CPU media (Core 0 / Core 1)
                  <HelpTip id="tip-set-esp-cpu" title="CPU ESP32" text="Calcolata via FreeRTOS uxTaskGetSystemState (timer hardware microsecondi)." align="left" />
                </span>
                <span className="kv-val">
                  {typeof esp.cpu_pct === "number"
                    ? `${esp.cpu_pct.toFixed(1)}% (C0 ${esp.cpu0_pct?.toFixed(1) ?? "?"}% · C1 ${esp.cpu1_pct?.toFixed(1) ?? "?"}%) @ ${esp.cpu_mhz ?? 240} MHz`
                    : "In attesa campione"}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">SRAM interna (occupata / libera)</span>
                <span className="kv-val">
                  {typeof esp.heap_used_pct === "number" ? `${esp.heap_used_pct.toFixed(1)}%` : "N/D"} · libera {fmtKb(esp.heap_free)} / {fmtKb(esp.heap_total)}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Minimo storico SRAM / Blocco contiguo max</span>
                <span className="kv-val">
                  min {fmtKb(esp.heap_min)} · max block {fmtKb(esp.heap_max_alloc)}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">PSRAM (8 MB, incl. ring 256 decisioni)</span>
                <span className="kv-val">
                  {typeof esp.psram_used_pct === "number" ? `${esp.psram_used_pct.toFixed(1)}% usata` : "N/D"} · libera {fmtMb(esp.psram_free)} / {fmtMb(esp.psram_total)}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Flash NVS &amp; Sketch</span>
                <span className="kv-val">
                  NVS {esp.nvs_used_entries ?? "?"}/{esp.nvs_total_entries ?? "?"} ({esp.nvs_used_pct ?? "?"}%) · Sketch {fmtMb(esp.sketch_size)} / {fmtMb(esp.sketch_free)}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Task attivi / Stack app min / Wi-Fi RSSI</span>
                <span className="kv-val">
                  {esp.task_count ?? "?"} task · min stack app {esp.min_application_stack_free_b ?? esp.min_task_stack_free_b ?? "?"} B ({esp.min_application_stack_name ?? "IDLE0"}) · {esp.rssi_dbm ?? "?"} dBm
                </span>
              </div>
            </article>

            <article className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Risorse Container, TimescaleDB &amp; Disco</h2>
                  <p className="card-sub">Protezione anti-saturazione disco e consumo container LXC</p>
                </div>
                <span className="badge measured">{typeof db.db_size_mb === "number" ? `${db.db_size_mb.toFixed(1)} MB DB` : "TimescaleDB"}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Container API (CPU / RAM RSS / cgroup)</span>
                <span className="kv-val">
                  CPU {api.cpu_pct ?? "?"}% · RSS {api.process_rss_mb ?? "?"} MB · cgroup {api.cgroup_mem_mb ?? "?"} MB
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Container Collector (CPU / RAM RSS / cgroup)</span>
                <span className="kv-val">
                  CPU {coll.cpu_pct ?? "?"}% · RSS {coll.process_rss_mb ?? "?"} MB · cgroup {coll.cgroup_mem_mb ?? "?"} MB
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Filesystem LXC (/ host volume)</span>
                <span className="kv-val">
                  {api.disk_used_gb ?? "?"} / {api.disk_total_gb ?? "?"} GB ({api.disk_used_pct ?? "?"}% · {api.disk_free_gb ?? "?"} GB liberi)
                </span>
              </div>
              {Array.isArray(db.hypertables) && db.hypertables.length > 0 && (
                <table className="diag-table">
                  <thead>
                    <tr>
                      <th>Hypertable</th>
                      <th>Dimensione</th>
                      <th>Chunk (compressi)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {db.hypertables.map((ht: any) => (
                      <tr key={ht.name}>
                        <td><code>{ht.name}</code></td>
                        <td>{ht.size_mb.toFixed(2)} MB</td>
                        <td>{ht.chunks} ({ht.compressed_chunks})</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          </section>
        );
      })()}
        </>
      )}
    </>
  );
}
