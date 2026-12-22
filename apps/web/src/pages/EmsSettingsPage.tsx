import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BatteryCharging,
  CalendarRange,
  Check,
  CloudFog,
  Cpu,
  PlugZap,
  RotateCcw,
  Send,
  ShieldAlert,
  Sliders,
  Snowflake,
  Sun,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { apiFetch, type AuthUser } from "../lib/api";
import { springSheet, springSnappy } from "../lib/motionPresets";
import { HoldToConfirmButton } from "../components/emerald/HoldToConfirmButton";
import { HelpTip } from "../components/HelpTip";
import { CONTROL_LABELS } from "../components/emerald/espModeLabel";
import { PageHeader } from "../components/shared/PageHeader";
import { mergeRemoteForm } from "../lib/mergeForm";

interface Props {
  user: AuthUser;
}

interface EmsPolicyForm {
  strategy: number;
  delegate_native_self_use: number;
  surplus_only: number;
  grid_charge: number;
  charge_a: number;
  soc_min: number;
  summer_soc_min: number;
  winter_soc_min: number;
  soc_target: number;
  predictive: number;
  auto_season: number;
  deadline_minute: number;
  anticipation_min: number;
  low_sun_kwh: number;
  full_hold_s: number;
  winter_start: number;
  winter_end: number;
  surplus_damping: number;
  fog_protection: number;
  fog_use_ha: number;
  fog_on_spread_x10: number;
  fog_on_rad_w: number;
  fog_on_max_hour: number;
  fog_off_rad_w: number;
  fog_off_spread_x10: number;
  fog_off_ratio_pct: number;
  deadband_w: number;
  ramp_w_s: number;
  export_limit_w: number;
}

type ModePresetId =
  | "self_use_native"
  | "self_use_ext"
  | "charge_first"
  | "target_soc"
  | "maintenance"
  | "native"
  | "safe";

const MODE_OPTIONS: Array<{
  id: ModePresetId;
  label: string;
  desc: string;
  strategy: number;
  delegate?: number;
  accent: string;
}> = [
  {
    id: "self_use_native",
    label: "Autoconsumo gestito dall'inverter",
    desc: "L'inverter usa la batteria per la casa da solo. L'ESP32 controlla solo la carica minima. Nome tecnico: Self-Use nativo.",
    strategy: 0,
    delegate: 1,
    accent: "#10b981",
  },
  {
    id: "self_use_ext",
    label: "Autoconsumo gestito dall'ESP32",
    desc: "L'ESP32 regola di continuo la batteria per non comprare dalla rete. Nome tecnico: ExtEMS.",
    strategy: 0,
    delegate: 0,
    accent: "#06b6d4",
  },
  {
    id: "charge_first",
    label: "Prima la batteria",
    desc: "Carica fino al 100% prima di tutto. Finché carica, la batteria non alimenta la casa. Nome tecnico: Charge First.",
    strategy: 1,
    accent: "#a855f7",
  },
  {
    id: "target_soc",
    label: "Carica entro un orario",
    desc: "Carica con calma per arrivare alla percentuale scelta entro la scadenza. Nome tecnico: Target SOC.",
    strategy: 4,
    accent: "#38bdf8",
  },
  {
    id: "maintenance",
    label: "Manutenzione batteria",
    desc: "Porta la batteria al 100% e la tiene lì per bilanciare le celle.",
    strategy: 5,
    accent: "#f59e0b",
  },
  {
    id: "native",
    label: "Solo osservazione",
    desc: "L'inverter lavora da solo e l'ESP32 legge soltanto.",
    strategy: 2,
    accent: "#94a3b8",
  },
  {
    id: "safe",
    label: "Batteria ferma",
    desc: "La batteria non carica e non scarica (0 W). Nome tecnico: Safe Mode.",
    strategy: 3,
    accent: "#ef4444",
  },
];

const MONTHS_IT = [
  "Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno",
  "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre",
];

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function splitMmDd(mmdd: number): { month: number; day: number } {
  const m = Math.max(1, Math.min(12, Math.floor(mmdd / 100)));
  const maxD = DAYS_IN_MONTH[m - 1];
  const d = Math.max(1, Math.min(maxD, mmdd % 100));
  return { month: m, day: d };
}

function joinMmDd(month: number, day: number): number {
  const m = Math.max(1, Math.min(12, month));
  const d = Math.max(1, Math.min(DAYS_IN_MONTH[m - 1], day));
  return m * 100 + d;
}

function fmtMmDd(mmdd: number): string {
  const { month, day } = splitMmDd(mmdd);
  return `${day} ${MONTHS_IT[month - 1]}`;
}

function minsToTimeStr(mins: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function timeStrToMins(val: string): number {
  const [hStr, mStr] = val.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 930;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

function presetFromPolicy(p: EmsPolicyForm): ModePresetId {
  if (p.strategy === 0) return p.delegate_native_self_use === 1 ? "self_use_native" : "self_use_ext";
  if (p.strategy === 1) return "charge_first";
  if (p.strategy === 4) return "target_soc";
  if (p.strategy === 5) return "maintenance";
  if (p.strategy === 2) return "native";
  return "safe";
}

const FIELD_LABELS: Record<keyof EmsPolicyForm, string> = {
  strategy: "Strategia EMS",
  delegate_native_self_use: "Delega Self-Use Nativo",
  surplus_only: "Flusso FV in Charge First",
  grid_charge: "Carica da Rete AC",
  charge_a: "Corrente massima ricarica",
  soc_min: "SOC Minimo (manuale)",
  summer_soc_min: "SOC Minimo Primavera/Estate",
  winter_soc_min: "SOC Minimo Autunno/Inverno",
  soc_target: "SOC Target",
  predictive: "Motore Predittivo & Stagionale",
  auto_season: "Cambio Stagione Automatico",
  deadline_minute: "Scadenza di carica",
  anticipation_min: "Anticipo operativo",
  low_sun_kwh: "Soglia poco sole (Charge First)",
  full_hold_s: "Mantenimento 100% (BMS)",
  winter_start: "Inizio Autunno/Inverno",
  winter_end: "Fine Autunno/Inverno",
  surplus_damping: "Smorzamento Charge First Surplus",
  fog_protection: "Protezione Nebbia",
  fog_use_ha: "Input Meteo Home Assistant",
  fog_on_spread_x10: "Soglia attivazione spread (°C)",
  fog_on_rad_w: "Soglia attivazione radiazione (W/m²)",
  fog_on_max_hour: "Ora massima attivazione nebbia",
  fog_off_rad_w: "Soglia sblocco radiazione (W/m²)",
  fog_off_spread_x10: "Soglia sblocco spread (°C)",
  fog_off_ratio_pct: "Soglia sblocco ratio FV (%)",
  deadband_w: "Deadband regolazione (W)",
  ramp_w_s: "Rampa potenza (W/s)",
  export_limit_w: "Limite immissione in rete (Export Cap)",
};

const STRATEGY_NAMES = ["Self Use", "Charge First", "Native Inverter", "Safe Mode", "Target SOC", "Maintenance"];

function formatDiffVal(key: keyof EmsPolicyForm, val: number): string {
  switch (key) {
    case "strategy":
      return STRATEGY_NAMES[val] ?? String(val);
    case "delegate_native_self_use":
    case "predictive":
    case "auto_season":
    case "grid_charge":
    case "surplus_damping":
    case "fog_protection":
    case "fog_use_ha":
      return val === 1 ? "Attivo" : "Disattivo";
    case "fog_on_spread_x10":
    case "fog_off_spread_x10":
      return `${(val / 10).toFixed(1)} °C`;
    case "fog_on_rad_w":
    case "fog_off_rad_w":
      return `${val} W/m²`;
    case "fog_on_max_hour":
      return `${val}:00`;
    case "fog_off_ratio_pct":
      return `${val}%`;
    case "deadband_w":
      return `${val} W`;
    case "ramp_w_s":
      return `${val} W/s`;
    case "export_limit_w":
      return val === 0 ? "Disattivo (0 W)" : `${(val / 1000).toFixed(2).replace(".", ",")} kW (${val} W)`;
    case "surplus_only":
      return val === 1 ? "Solo surplus FV" : "Tutto il FV in batteria";
    case "charge_a":
      return `${val} A (~${Math.round(val * 51.2)} W)`;
    case "soc_min":
    case "summer_soc_min":
    case "winter_soc_min":
    case "soc_target":
      return `${val}%`;
    case "deadline_minute":
      return minsToTimeStr(val);
    case "anticipation_min":
      return `${val} min`;
    case "low_sun_kwh":
      return `${val} kWh`;
    case "full_hold_s":
      return `${Math.max(1, Math.round(val / 60))} min`;
    case "winter_start":
    case "winter_end":
      return fmtMmDd(val);
    default:
      return String(val);
  }
}

function extractForm(pol: Record<string, any>): EmsPolicyForm {
  return {
    strategy: Number(pol.strategy ?? 0),
    delegate_native_self_use: Number(pol.delegate_native_self_use ?? 1),
    surplus_only: Number(pol.surplus_only ?? 0),
    grid_charge: Number(pol.grid_charge ?? 0),
    charge_a: Number(pol.charge_a ?? 50),
    soc_min: Number(pol.soc_min ?? 20),
    summer_soc_min: Number(pol.summer_soc_min ?? 10),
    winter_soc_min: Number(pol.winter_soc_min ?? 20),
    soc_target: Number(pol.soc_target ?? 100),
    predictive: Number(pol.predictive ?? 1),
    auto_season: Number(pol.auto_season ?? 1),
    deadline_minute: Number(pol.deadline_minute ?? 930),
    anticipation_min: Number(pol.anticipation_min ?? 20),
    low_sun_kwh: Number(pol.low_sun_kwh ?? 8),
    full_hold_s: Number(pol.full_hold_s ?? 300),
    winter_start: Number(pol.winter_start ?? 1025),
    winter_end: Number(pol.winter_end ?? 228),
    surplus_damping: Number(pol.surplus_damping ?? 1),
    fog_protection: Number(pol.fog_protection ?? 1),
    fog_use_ha: Number(pol.fog_use_ha ?? 1),
    fog_on_spread_x10: Number(pol.fog_on_spread_x10 ?? 15),
    fog_on_rad_w: Number(pol.fog_on_rad_w ?? 100),
    fog_on_max_hour: Number(pol.fog_on_max_hour ?? 12),
    fog_off_rad_w: Number(pol.fog_off_rad_w ?? 250),
    fog_off_spread_x10: Number(pol.fog_off_spread_x10 ?? 25),
    fog_off_ratio_pct: Number(pol.fog_off_ratio_pct ?? 75),
    deadband_w: Number(pol.deadband_w ?? 20),
    ramp_w_s: Number(pol.ramp_w_s ?? 250),
    export_limit_w: Number(pol.export_limit_w ?? 3300),
  };
}

function controlName(mode: string): string {
  return mode === "LIVE" ? CONTROL_LABELS.active : CONTROL_LABELS.simulation;
}

export function EmsSettingsPage({ user }: Props) {
  const qc = useQueryClient();
  const isAdmin = user.role === "admin";

  const policyQuery = useQuery({
    queryKey: ["esp32-ems-policy"],
    queryFn: () =>
      apiFetch<{ policy: Record<string, any>; manual: Record<string, any>; decision?: Record<string, any> }>(
        "/api/v1/ems/policy"
      ),
    refetchInterval: 30000,
  });

  const [initial, setInitial] = useState<EmsPolicyForm | null>(null);
  const [form, setForm] = useState<EmsPolicyForm | null>(null);
  const [activeTab, setActiveTab] = useState<"control" | "battery" | "predictive" | "advanced">("control");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingOperatingMode, setPendingOperatingMode] = useState<"LIVE" | "SHADOW" | null>(null);
  const [conflicts, setConflicts] = useState<Array<keyof EmsPolicyForm>>([]);
  const baseRef = useRef<EmsPolicyForm | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const formRef = useRef<EmsPolicyForm | null>(null);
  formRef.current = form;

  useEffect(() => {
    if (policyQuery.data?.policy) {
      const next = extractForm(policyQuery.data.policy);
      const base = baseRef.current;
      const mine = formRef.current;
      baseRef.current = next;
      setInitial(next);
      if (!base || !mine) {
        setForm(next);
        return;
      }
      const merged = mergeRemoteForm(base, mine, next);
      setForm(merged.form);
      setConflicts((prev) => [...new Set([...prev, ...merged.conflicts])].filter((k) => merged.form[k] !== next[k]));
    }
  }, [policyQuery.data]);

  const changes = useMemo(() => {
    if (!initial || !form) return [] as Array<{ key: keyof EmsPolicyForm; before: number; after: number }>;
    return (Object.keys(form) as Array<keyof EmsPolicyForm>)
      .filter((k) => form[k] !== initial[k])
      .map((k) => ({ key: k, before: initial[k], after: form[k] }));
  }, [initial, form]);

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, number>) =>
      apiFetch<{ ok: boolean; policy: Record<string, any> }>("/api/v1/ems/policy", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      const synced = extractForm(res.policy);
      baseRef.current = synced;
      setInitial(synced);
      setForm(synced);
      setConflicts([]);
      setConfirmOpen(false);
      setFeedback({ ok: true, text: "Impostazioni EMS trasmesse e confermate dall'ESP32." });
      qc.invalidateQueries({ queryKey: ["esp32-ems-policy"] });
      qc.invalidateQueries({ queryKey: ["live"] });
    },
    onError: (err) => {
      setConfirmOpen(false);
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Errore durante l'invio all'ESP32",
      });
    },
  });

  const modeMutation = useMutation({
    mutationFn: (mode: "LIVE" | "SHADOW") =>
      apiFetch<{ ok: boolean; mode: "LIVE" | "SHADOW"; manual: Record<string, any> }>("/api/v1/ems/mode", {
        method: "POST",
        body: JSON.stringify({ mode }),
      }),
    onSuccess: (res) => {
      setPendingOperatingMode(null);
      setFeedback({
        ok: true,
        text:
          res.mode === "LIVE"
            ? "Controllo attivo richiesto: l'ESP32 esegue le verifiche e poi comincia a comandare l'inverter."
            : "Simulazione attiva: l'inverter torna a gestirsi da solo.",
      });
      qc.invalidateQueries({ queryKey: ["esp32-ems-policy"] });
      qc.invalidateQueries({ queryKey: ["live"] });
      qc.invalidateQueries({ queryKey: ["system-status"] });
    },
    onError: (err) => {
      setPendingOperatingMode(null);
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Errore durante il cambio modalità ESP32",
      });
    },
  });

  function updateField<K extends keyof EmsPolicyForm>(key: K, value: EmsPolicyForm[K]) {
    setFeedback(null);
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function applyPreset(opt: (typeof MODE_OPTIONS)[number]) {
    if (!isAdmin) return;
    setFeedback(null);
    setForm((prev) => {
      if (!prev) return prev;
      const next = { ...prev, strategy: opt.strategy };
      if (opt.delegate !== undefined) {
        next.delegate_native_self_use = opt.delegate;
      }
      // Se il motore predittivo è attivo e l'utente forza manualmente un'altra modalità,
      // disattiva il predittivo passando in modalità manuale statica.
      if (prev.predictive === 1 && opt.id !== activePreset) {
        next.predictive = 0;
      }
      return next;
    });
  }

  function confirmAndSend() {
    if (!changes.length || !isAdmin) return;
    const payload: Record<string, number> = {};
    for (const c of changes) {
      payload[c.key] = c.after;
    }
    saveMutation.mutate(payload);
  }

  const manual = policyQuery.data?.manual ?? {};
  const liveDecision = policyQuery.data?.decision ?? {};
  const currentOperatingMode: "LIVE" | "SHADOW" = manual.operating_mode === "LIVE" ? "LIVE" : "SHADOW";
  const desiredMode: string = manual.desired_mode || currentOperatingMode;
  const runtimeState: string = manual.runtime_state || currentOperatingMode;
  const isFailsafeHold = runtimeState === "LIVE_FAILSAFE_HOLD";
  const faultCount15m = typeof manual.fault_count_15m === "number" ? manual.fault_count_15m : null;
  const liveLock: string | null = typeof manual.live_lock === "string" && manual.live_lock ? manual.live_lock : null;

  const controlLabel = !policyQuery.data
    ? CONTROL_LABELS.unknown
    : isFailsafeHold
      ? CONTROL_LABELS.hold
      : currentOperatingMode === "LIVE"
        ? manual.live_delegated_native
          ? CONTROL_LABELS.native
          : CONTROL_LABELS.active
        : CONTROL_LABELS.simulation;

  const isPredictiveLiveMode = Boolean(
    form &&
      initial &&
      form.predictive === 1 &&
      form.strategy === initial.strategy &&
      form.delegate_native_self_use === initial.delegate_native_self_use
  );

  const activePreset: ModePresetId = (() => {
    if (!form) return "self_use_native";
    if (isPredictiveLiveMode && typeof liveDecision.strategy === "string") {
      switch (liveDecision.strategy) {
        case "SELF_USE":
          return manual.live_delegated_native === true
            ? "self_use_native"
            : "self_use_ext";
        case "CHARGE_FIRST":
          return "charge_first";
        case "TARGET_SOC":
          return "target_soc";
        case "MAINTENANCE":
          return "maintenance";
        case "NATIVE_INVERTER":
          return "native";
        case "SAFE_MODE":
          return "safe";
      }
    }
    return presetFromPolicy(form);
  })();
  const willDisablePredictive = Boolean(initial && form && initial.predictive === 1 && form.predictive === 0);
  const showChargeFirstOptions = form ? form.strategy === 1 || form.predictive === 1 : false;
  const winterStartParts = splitMmDd(form?.winter_start ?? 1025);
  const winterEndParts = splitMmDd(form?.winter_end ?? 228);

  return (
    <div className="ems-settings-page">
      <PageHeader
        title="Impostazioni EMS"
        subtitle="Configurazione live del motore decisionale ESP32: modalità, corrente batteria e stagionalità"
        badges={
          <>
            <span className={`chip ${currentOperatingMode === "LIVE" && !isFailsafeHold ? "ok" : "warn"}`}>
              <Cpu size={13} />
              <span>
                {controlLabel}
              </span>
            </span>
            {!isAdmin && <span className="chip">Sola lettura (Viewer)</span>}
          </>
        }
      />

      {feedback && (
        <div
          className="card"
          role="status"
          style={{
            borderColor: feedback.ok ? "rgba(16, 185, 129, 0.5)" : "rgba(239, 68, 68, 0.55)",
            background: feedback.ok ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 16px",
          }}
        >
          <span style={{ fontWeight: 600, color: feedback.ok ? "#34d399" : "#f87171" }}>
            {feedback.text}
          </span>
          <button type="button" className="btn" onClick={() => setFeedback(null)} style={{ padding: "4px 8px" }}>
            <X size={14} />
          </button>
        </div>
      )}

      {policyQuery.isLoading || !form ? (
        <div className="card">Lettura configurazione corrente dall'ESP32...</div>
      ) : policyQuery.error ? (
        <div className="card" role="alert">
          Impossibile leggere la configurazione dall'ESP32:{" "}
          {policyQuery.error instanceof Error ? policyQuery.error.message : "Errore di rete"}
        </div>
      ) : (
        <>
          {conflicts.length > 0 && (
            <div className="ems-subpanel" role="alert" style={{ borderColor: "var(--safety-amber)", marginBottom: 12 }}>
              <div className="ems-subpanel-title" style={{ color: "var(--safety-amber)" }}>
                <AlertTriangle size={15} />
                <span>Valori cambiati altrove mentre li stavi modificando</span>
              </div>
              <ul className="card-sub" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {conflicts.map((key) => (
                  <li key={key}>
                    {FIELD_LABELS[key]}: sull&apos;ESP32 ora è {formatDiffVal(key, initial?.[key] ?? 0)}, tu hai scelto{" "}
                    {formatDiffVal(key, form[key])}.
                  </li>
                ))}
              </ul>
              <p className="card-sub" style={{ marginTop: 6 }}>
                Se invii, vince il tuo valore. Con «Annulla modifiche» tieni quello dell&apos;ESP32.
              </p>
            </div>
          )}

          {/* NAVIGAZIONE A TAB EMERALD CONTROL */}
          <nav className="ems-tabs-bar" role="tablist" aria-label="Sezioni Impostazioni EMS">
            {(
              [
                {
                  id: "control" as const,
                  label: "Controllo & Strategia",
                  sub: controlLabel,
                  icon: ShieldAlert,
                  keys: ["strategy", "delegate_native_self_use", "surplus_only", "grid_charge"],
                },
                {
                  id: "battery" as const,
                  label: "Batteria & Limiti",
                  sub: `${form.charge_a} A · Export ${form.export_limit_w > 0 ? `${(form.export_limit_w / 1000).toFixed(1).replace(".", ",")} kW` : "OFF"}`,
                  icon: Zap,
                  keys: ["charge_a", "soc_min", "summer_soc_min", "winter_soc_min", "soc_target", "export_limit_w"],
                },
                {
                  id: "predictive" as const,
                  label: "Stagionalità & Predittivo",
                  sub: form.predictive === 1 ? "Predittivo ON" : "Predittivo OFF",
                  icon: CalendarRange,
                  keys: ["predictive", "auto_season", "deadline_minute", "anticipation_min", "low_sun_kwh", "full_hold_s", "winter_start", "winter_end"],
                },
                {
                  id: "advanced" as const,
                  label: "Nebbia & Avanzate",
                  sub: form.fog_protection === 1 ? "Fog Protection ON" : "Fog Protection OFF",
                  icon: CloudFog,
                  keys: [
                    "fog_protection",
                    "fog_use_ha",
                    "fog_on_spread_x10",
                    "fog_on_rad_w",
                    "fog_on_max_hour",
                    "fog_off_rad_w",
                    "fog_off_spread_x10",
                    "fog_off_ratio_pct",
                    "surplus_damping",
                    "deadband_w",
                    "ramp_w_s",
                  ],
                },
              ]
            ).map((tab) => {
              const Icon = tab.icon;
              const tabDiffCount = changes.filter((c) => tab.keys.includes(c.key)).length;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`ems-tab-btn ${isActive ? "active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{ position: "relative" }}
                >
                  {isActive && (
                    <motion.span
                      layoutId="ems-tab-active-pill"
                      className="ems-tab-active-bg"
                      transition={springSnappy}
                      aria-hidden="true"
                    />
                  )}
                  <span className="ems-tab-icon" style={{ position: "relative", zIndex: 1 }}>
                    <Icon size={17} />
                  </span>
                  <span className="ems-tab-text" style={{ position: "relative", zIndex: 1 }}>
                    <strong>{tab.label}</strong>
                    <small>{tab.sub}</small>
                  </span>
                  {tabDiffCount > 0 && (
                    <span className="ems-tab-badge" style={{ position: "relative", zIndex: 1 }} title={`${tabDiffCount} modifiche in sospeso`}>
                      {tabDiffCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {activeTab === "control" && (
            <>
          {/* 0. CONTROLLO AUTORITÀ ESP32: SHADOW / LIVE */}
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <ShieldAlert size={17} />
                  <span>Chi comanda l&apos;inverter</span>
                </h2>
                <p className="card-sub">
                  La scelta resta valida anche dopo un riavvio. Se i dati mancano, il controllo si sospende da solo.
                </p>
              </div>
              <span className="badge measured">{controlLabel}</span>
            </div>

            {liveLock &&
              liveLock !== "LIVE" &&
              liveLock !== "LIVE_RUNNING" &&
              liveLock !== "LIVE_TRIAL_RUNNING" &&
              liveLock !== "NONE" && (
              <div
                className="ems-subpanel"
                style={{
                  marginBottom: 12,
                  marginTop: 0,
                  borderColor: "rgba(251, 191, 36, 0.4)",
                  background: "rgba(251, 191, 36, 0.08)",
                }}
              >
                <div className="ems-subpanel-title" style={{ color: "#fbbf24" }}>
                  <AlertTriangle size={15} />
                  <span>Il controllo non è attivo</span>
                </div>
                <p className="card-sub" style={{ marginTop: 4 }}>
                  {isFailsafeHold
                    ? "Sospeso per sicurezza: riprende da solo dopo 45 secondi di dati regolari."
                    : "Se vuoi riprendere, scegli «Controllo attivo» qui sotto. Il codice del blocco è nei dettagli tecnici."}
                </p>
              </div>
            )}

            <div className="ems-choice-row" style={{ marginTop: 4 }}>
              <button
                type="button"
                disabled={!isAdmin || modeMutation.isPending || (currentOperatingMode === "SHADOW" && desiredMode === "SHADOW")}
                className={`ems-choice-btn ${currentOperatingMode === "SHADOW" && !isFailsafeHold ? "active" : ""}`}
                style={
                  currentOperatingMode === "SHADOW" && !isFailsafeHold
                    ? { borderColor: "#f59e0b", background: "rgba(245, 158, 11, 0.14)" }
                    : undefined
                }
                onClick={() => {
                  setFeedback(null);
                  setPendingOperatingMode("SHADOW");
                }}
              >
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span>Simulazione (SHADOW)</span>
                  {currentOperatingMode === "SHADOW" && !isFailsafeHold && (
                    <Check size={14} style={{ marginLeft: "auto", color: "#fbbf24" }} />
                  )}
                </strong>
                <span>
                  L'ESP32 calcola le decisioni ma non le applica. L'inverter lavora da solo.
                </span>
              </button>

              <button
                type="button"
                disabled={!isAdmin || modeMutation.isPending || (currentOperatingMode === "LIVE" && !isFailsafeHold && desiredMode === "LIVE")}
                className={`ems-choice-btn ${currentOperatingMode === "LIVE" && !isFailsafeHold ? "active" : ""}`}
                style={
                  currentOperatingMode === "LIVE" && !isFailsafeHold
                    ? { borderColor: "#10b981", background: "rgba(16, 185, 129, 0.14)" }
                    : undefined
                }
                onClick={() => {
                  setFeedback(null);
                  setPendingOperatingMode("LIVE");
                }}
              >
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span>Controllo attivo (LIVE)</span>
                  {currentOperatingMode === "LIVE" && !isFailsafeHold && (
                    <Check size={14} style={{ marginLeft: "auto", color: "#34d399" }} />
                  )}
                </strong>
                <span>
                  L'ESP32 comanda davvero la batteria. Azzera anche un eventuale blocco precedente.
                </span>
              </button>
            </div>
          </section>

          <details className="card">
            <summary className="card-title">Dettagli tecnici</summary>
            <div style={{ marginTop: 10 }}>
              {(
                [
                  ["Modalità richiesta (NVS)", desiredMode],
                  ["Stato di esecuzione", runtimeState],
                  ["Codice blocco", liveLock ?? "nessuno"],
                  ["Anomalie negli ultimi 15 min", faultCount15m ?? "N/D"],
                  ["SOC minimo letto dall'inverter (0x0BBE)", manual.inverter_soc_min_pct != null ? `${manual.inverter_soc_min_pct}%` : "N/D"],
                  ["Limite immissione letto dall'inverter (0x07FE)", manual.inverter_export_limit_w != null ? `${manual.inverter_export_limit_w} W` : "N/D"],
                  ["Revisione configurazione (NVS)", policyQuery.data?.policy?.revision ?? "N/D"],
                ] as Array<[string, string | number]>
              ).map(([label, value]) => (
                <div key={label} className="kv-row">
                  <span className="kv-label">{label}</span>
                  <span className="kv-val mono">{value}</span>
                </div>
              ))}
            </div>
          </details>

          {/* 1. MODALITÀ & STRATEGIA */}
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Sliders size={17} />
                  <span>1. Modalità operativa &amp; Strategia</span>
                </h2>
                <p className="card-sub">Scegli come l'ESP32 e l'inverter gestiscono i flussi energetici</p>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {form.predictive === 1 && (
                  <span className="badge measured" style={{ borderColor: "rgba(16,185,129,0.45)", color: "#34d399" }}>
                    Gestito dal Motore Predittivo
                  </span>
                )}
              </div>
            </div>

            <div className="ems-mode-grid">
              {MODE_OPTIONS.map((opt) => {
                const selected = activePreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => applyPreset(opt)}
                    className={`ems-mode-tile ${selected ? "selected" : ""}`}
                    style={{ ["--tile-accent" as string]: opt.accent }}
                  >
                    <div className="ems-mode-tile-head">
                      <span className="ems-mode-dot" />
                      <strong>{opt.label}</strong>
                      {selected && <Check size={15} style={{ marginLeft: "auto", color: opt.accent }} />}
                    </div>
                    <p>{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            {willDisablePredictive && (
              <div
                className="ems-subpanel"
                style={{
                  marginTop: 12,
                  borderColor: "rgba(251, 191, 36, 0.45)",
                  background: "rgba(251, 191, 36, 0.1)",
                }}
              >
                <div className="ems-subpanel-title" style={{ color: "#fbbf24" }}>
                  <AlertTriangle size={15} />
                  <span>Passaggio a modalità manuale statica</span>
                </div>
                <p className="card-sub" style={{ marginTop: 4 }}>
                  Hai selezionato una modalità manuale: premendo <strong>Invia settings all'ESP32</strong> verrà{" "}
                  <strong>disattivato il Motore Predittivo</strong> e l'inverter manterrà la strategia scelta in modo statico.
                </p>
              </div>
            )}

            {/* 1a. OPZIONI DINAMICHE CHARGE FIRST */}
            {showChargeFirstOptions && (
              <div className="ems-subpanel">
                <div className="ems-subpanel-title">
                  <Zap size={15} style={{ color: "#c084fc" }} />
                  <span>Comportamento in Charge First</span>
                </div>
                <div className="ems-choice-row">
                  <button
                    type="button"
                    disabled={!isAdmin}
                    className={`ems-choice-btn ${form.surplus_only === 0 ? "active" : ""}`}
                    onClick={() => updateField("surplus_only", 0)}
                  >
                    <strong>Tutta la produzione FV in batteria</strong>
                    <span>Il 100% del fotovoltaico netto carica la batteria; la casa preleva dalla rete.</span>
                  </button>
                  <button
                    type="button"
                    disabled={!isAdmin}
                    className={`ems-choice-btn ${form.surplus_only === 1 ? "active" : ""}`}
                    onClick={() => {
                      updateField("surplus_only", 1);
                      if (form.grid_charge === 1) updateField("grid_charge", 0);
                    }}
                  >
                    <strong>Solo surplus FV in batteria</strong>
                    <span>Il fotovoltaico copre prima i consumi di casa; solo l'eccedenza va in batteria (scarica bloccata).</span>
                  </button>
                </div>

                {form.surplus_only === 0 && (
                  <label className="ems-toggle-row" style={{ marginTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={form.grid_charge === 1}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("grid_charge", e.target.checked ? 1 : 0)}
                    />
                    <span>
                      <strong>Consenti ricarica dalla rete AC</strong>
                      <small style={{ display: "block", color: "var(--text-muted)" }}>
                        Disattivato di default: mantiene il prelievo di rete allineato al solo consumo casa.
                      </small>
                    </span>
                  </label>
                )}
              </div>
            )}
          </section>
            </>
          )}

          {/* 2 & 3. AMPERE RICARICA & SOC MINIMO */}
          {activeTab === "battery" && (
          <>
          <section className="grid-2">
            <article className="card">
              <div className="card-header">
                <h2 className="card-title label-with-tip" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <BatteryCharging size={17} />
                  <span>2. Corrente Massima di Ricarica</span>
                  <HelpTip
                    id="tip-ems-charge-a"
                    title="Corrente Massima di Ricarica (charge_a)"
                    text="Limita la corrente DC di ricarica verso il pacco batterie (5–50 A). Il tetto in watt viene calcolato dinamicamente sulla tensione reale letta dal BMS (es. 50 A × 51,2 V ≈ 2,56 kW)."
                    align="left"
                  />
                </h2>
                <span className="chip ok mono">{form.charge_a} A</span>
              </div>

              <div className="ems-slider-block">
                <div className="ems-slider-top">
                  <span>Limite ampere batteria (BMS / Inverter)</span>
                  <strong className="mono" style={{ color: "var(--accent-teal)" }}>
                    {form.charge_a} A · ~{Math.round(form.charge_a * 51.2)} W
                  </strong>
                </div>
                <input
                  type="range"
                  className="ems-range"
                  min={5}
                  max={50}
                  step={1}
                  value={form.charge_a}
                  disabled={!isAdmin}
                  onChange={(e) => updateField("charge_a", Number(e.target.value))}
                />
                <div className="ems-slider-scale mono">
                  <span>5 A (256 W)</span>
                  <span>25 A (1,28 kW)</span>
                  <span>50 A (2,56 kW)</span>
                </div>
              </div>

              <div className="ems-slider-block" style={{ marginTop: 18 }}>
                <div className="ems-slider-top">
                  <span>SOC Target massimo di carica</span>
                  <strong className="mono" style={{ color: "#38bdf8" }}>{form.soc_target}%</strong>
                </div>
                <input
                  type="range"
                  className="ems-range"
                  min={70}
                  max={100}
                  step={1}
                  value={form.soc_target}
                  disabled={!isAdmin}
                  onChange={(e) => updateField("soc_target", Number(e.target.value))}
                />
                <div className="ems-slider-scale mono">
                  <span>70%</span>
                  <span>85%</span>
                  <span>100%</span>
                </div>
              </div>
            </article>

            <article className="card">
              <div className="card-header">
                <h2 className="card-title label-with-tip" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <ShieldAlert size={17} />
                  <span>3. Soglie SOC Minimo (Riserva)</span>
                  <HelpTip
                    id="tip-ems-soc-min"
                    title="Soglie SOC Minimo (Riserva)"
                    text="Livello di carica minimo sotto il quale l'ESP32 blocca la scarica della batteria per preservarne la salute e mantenere riserva. Con Cambio Stagione Automatico attivo usa soglie distinte Estate / Inverno."
                    align="right"
                  />
                </h2>
                <span className="chip mono">
                  {form.auto_season === 1 ? `Est ${form.summer_soc_min}% / Inv ${form.winter_soc_min}%` : `${form.soc_min}%`}
                </span>
              </div>

              {form.auto_season === 1 ? (
                <>
                  <div className="ems-slider-block">
                    <div className="ems-slider-top">
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Sun size={14} style={{ color: "#f59e0b" }} />
                        SOC Min Primavera / Estate
                      </span>
                      <strong className="mono" style={{ color: "#fbbf24" }}>{form.summer_soc_min}%</strong>
                    </div>
                    <input
                      type="range"
                      className="ems-range"
                      min={5}
                      max={50}
                      step={1}
                      value={form.summer_soc_min}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("summer_soc_min", Number(e.target.value))}
                    />
                    <div className="ems-slider-scale mono">
                      <span>5%</span>
                      <span>20%</span>
                      <span>50%</span>
                    </div>
                  </div>

                  <div className="ems-slider-block" style={{ marginTop: 18 }}>
                    <div className="ems-slider-top">
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Snowflake size={14} style={{ color: "#38bdf8" }} />
                        SOC Min Autunno / Inverno
                      </span>
                      <strong className="mono" style={{ color: "#38bdf8" }}>{form.winter_soc_min}%</strong>
                    </div>
                    <input
                      type="range"
                      className="ems-range"
                      min={10}
                      max={60}
                      step={1}
                      value={form.winter_soc_min}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("winter_soc_min", Number(e.target.value))}
                    />
                    <div className="ems-slider-scale mono">
                      <span>10%</span>
                      <span>25%</span>
                      <span>60%</span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="ems-slider-block">
                  <div className="ems-slider-top">
                    <span>SOC Minimo fisso (tutto l'anno)</span>
                    <strong className="mono" style={{ color: "var(--accent-teal)" }}>{form.soc_min}%</strong>
                  </div>
                  <input
                    type="range"
                    className="ems-range"
                    min={5}
                    max={80}
                    step={1}
                    value={form.soc_min}
                    disabled={!isAdmin}
                    onChange={(e) => updateField("soc_min", Number(e.target.value))}
                  />
                  <div className="ems-slider-scale mono">
                    <span>5%</span>
                    <span>20%</span>
                    <span>80%</span>
                  </div>
                </div>
              )}
            </article>
          </section>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-header">
              <div>
                <h2 className="card-title label-with-tip" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <PlugZap size={17} style={{ color: "#38bdf8" }} />
                  <span>4. Limite Immissione in Rete (Export Cap)</span>
                  <HelpTip
                    id="tip-ems-export-cap"
                    title="Limite Immissione in Rete (export_limit_w)"
                    text="Tetto massimo di potenza cedibile in rete (default 3300 W = 3,30 kW; 0 W disattiva il limite lato EMS). L'ESP32 imposta lo stesso limite anche nell'inverter, quindi vale anche a batteria piena."
                    align="left"
                  />
                </h2>
                <p className="card-sub">
                  Devia in batteria il surplus FV oltre questa soglia per contenere l'immissione in rete 
                </p>
              </div>
              <span className="chip mono" style={{ color: form.export_limit_w > 0 ? "#38bdf8" : "var(--text-muted)" }}>
                {form.export_limit_w === 0
                  ? "Disattivo"
                  : `${(form.export_limit_w / 1000).toFixed(2).replace(".", ",")} kW`}
              </span>
            </div>

            <div className="ems-slider-block">
              <div className="ems-slider-top">
                <span className="label-with-tip">
                  Soglia massima immissione in rete
                  <HelpTip
                    id="tip-ems-export-slider"
                    title="Regolazione Export Cap"
                    text="Imposta la soglia desiderata in watt (step 100 W sullo slider, oppure valore esatto da 0 a 20000 W nel campo numerico). Valore 0 W = nessun limite lato EMS."
                    align="left"
                  />
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong className="mono" style={{ color: "#38bdf8" }}>
                    {form.export_limit_w === 0
                      ? "Disattivo (0 W)"
                      : `${(form.export_limit_w / 1000).toFixed(2).replace(".", ",")} kW (${form.export_limit_w} W)`}
                  </strong>
                  <input
                    type="number"
                    aria-label="Limite immissione in rete in Watt"
                    className="input-field mono"
                    min={0}
                    max={20000}
                    step={50}
                    disabled={!isAdmin}
                    value={form.export_limit_w}
                    onChange={(e) => {
                      const v = Math.max(0, Math.min(20000, Math.round(Number(e.target.value) || 0)));
                      updateField("export_limit_w", v);
                    }}
                    style={{ width: 92, padding: "4px 8px", textAlign: "right" }}
                  />
                </div>
              </div>
              <input
                type="range"
                className="ems-range"
                min={0}
                max={6000}
                step={100}
                value={Math.min(6000, form.export_limit_w)}
                disabled={!isAdmin}
                onChange={(e) => updateField("export_limit_w", Number(e.target.value))}
              />
              <div className="ems-slider-scale mono">
                <span>0 W (Off)</span>
                <span>3,0 kW</span>
                <span>3,3 kW</span>
                <span>4,5 kW</span>
                <span>6,0 kW</span>
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              {[
                { label: "Disattivo", w: 0 },
                { label: "3,0 kW", w: 3000 },
                { label: "3,1 kW", w: 3100 },
                { label: "3,3 kW", w: 3300 },
                { label: "4,5 kW", w: 4500 },
                { label: "6,0 kW", w: 6000 },
              ].map((preset) => (
                <button
                  key={preset.w}
                  type="button"
                  disabled={!isAdmin}
                  className={`btn ${form.export_limit_w === preset.w ? "primary" : ""}`}
                  style={{ fontSize: 12, padding: "4px 10px" }}
                  onClick={() => updateField("export_limit_w", preset.w)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </section>
          </>
          )}

          {/* 4. STRATEGIA STAGIONALITÀ */}
          {activeTab === "predictive" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* AREA 1: MOTORI AUTOMATICI */}
            <section className="grid-2">
              <article
                className="card"
                style={{
                  borderColor: form.predictive === 1 ? "rgba(16, 185, 129, 0.42)" : undefined,
                  background: form.predictive === 1 ? "linear-gradient(135deg, rgba(16,185,129,0.08) 0%, rgba(15,23,42,0.5) 100%)" : undefined,
                }}
              >
                <div className="card-header" style={{ marginBottom: 8 }}>
                  <div>
                    <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Cpu size={17} style={{ color: form.predictive === 1 ? "#34d399" : undefined }} />
                      <span>Motore Predittivo</span>
                    </h2>
                    <p className="card-sub">
                      In inverno Charge First fino al pieno confermato, poi Self Use fino alla riserva. In primavera ed estate Target SOC automatico solo con surplus previsto sufficiente.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.predictive === 1}
                    disabled={!isAdmin}
                    className={`btn ${form.predictive === 1 ? "primary" : ""}`}
                    onClick={() => updateField("predictive", form.predictive === 1 ? 0 : 1)}
                    style={{ minWidth: 96 }}
                  >
                    {form.predictive === 1 ? "ATTIVO" : "DISATTIVO"}
                  </button>
                </div>
              </article>

              <article
                className="card"
                style={{
                  borderColor: form.auto_season === 1 ? "rgba(56, 189, 248, 0.4)" : undefined,
                  background: form.auto_season === 1 ? "linear-gradient(135deg, rgba(56,189,248,0.08) 0%, rgba(15,23,42,0.5) 100%)" : undefined,
                }}
              >
                <div className="card-header" style={{ marginBottom: 8 }}>
                  <div>
                    <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <CalendarRange size={17} style={{ color: form.auto_season === 1 ? "#38bdf8" : undefined }} />
                      <span>Cambio Stagione Automatico</span>
                    </h2>
                    <p className="card-sub">
                      Applica le riserve SOC stagionali. Periodo invernale ({fmtMmDd(form.winter_start)} → {fmtMmDd(form.winter_end)})
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.auto_season === 1}
                    disabled={!isAdmin}
                    className={`btn ${form.auto_season === 1 ? "primary" : ""}`}
                    onClick={() => updateField("auto_season", form.auto_season === 1 ? 0 : 1)}
                    style={{ minWidth: 96 }}
                  >
                    {form.auto_season === 1 ? "ATTIVO" : "DISATTIVO"}
                  </button>
                </div>
              </article>
            </section>

            {/* AREA 2: PROFILI STAGIONALI */}
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Sun size={17} style={{ color: "#fbbf24" }} />
                    <span>Parametri Stagionali &amp; Target</span>
                  </h2>
                  <p className="card-sub">
                    Ricarica modulata dolce in Primavera/Estate e priorità Charge First anti-sbilanciamento in Autunno/Inverno
                  </p>
                </div>
              </div>

            <div className="grid-2" style={{ marginTop: 12 }}>
              {/* 4a. PRIMAVERA / ESTATE */}
              <div className="ems-season-box ems-season-summer">
                <div className="ems-season-head">
                  <Sun size={18} style={{ color: "#fbbf24" }} />
                  <div>
                    <strong>Primavera / Estate · Ricarica Modulata</strong>
                    <small>Con surplus previsto sufficiente, regola la potenza per arrivare al {form.soc_target}% entro l’orario scelto.</small>
                  </div>
                </div>

                <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
                  <label className="ems-field-row">
                    <span>Orario Target {form.soc_target}%</span>
                    <input
                      type="time"
                      className="input-field mono"
                      style={{ width: 130 }}
                      value={minsToTimeStr(form.deadline_minute)}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("deadline_minute", timeStrToMins(e.target.value))}
                    />
                  </label>

                  <div className="ems-slider-block">
                    <div className="ems-slider-top">
                      <span>Anticipo finestra di recupero</span>
                      <strong className="mono">{form.anticipation_min} min</strong>
                    </div>
                    <input
                      type="range"
                      className="ems-range"
                      min={0}
                      max={60}
                      step={5}
                      value={form.anticipation_min}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("anticipation_min", Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              {/* 4b. AUTUNNO / INVERNO */}
              <div className="ems-season-box ems-season-winter">
                <div className="ems-season-head">
                  <Snowflake size={18} style={{ color: "#38bdf8" }} />
                  <div>
                    <strong>Autunno / Inverno · Priorità Charge First</strong>
                    <small>Accumula fino al {form.soc_target}%. Il conteggio riparte da zero se il SOC scende o la telemetria scade.</small>
                  </div>
                </div>

                <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
                  <div className="ems-slider-block">
                    <div className="ems-slider-top">
                      <span>Soglia di bassa produzione giornaliera</span>
                      <strong className="mono">{form.low_sun_kwh} kWh</strong>
                    </div>
                    <input
                      type="range"
                      className="ems-range"
                      min={0}
                      max={25}
                      step={1}
                      value={form.low_sun_kwh}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("low_sun_kwh", Number(e.target.value))}
                    />
                  </div>

                  <div className="ems-slider-block">
                    <div className="ems-slider-top">
                      <span>Tempo consecutivo al {form.soc_target}%</span>
                      <strong className="mono">{Math.max(1, Math.round(form.full_hold_s / 60))} min</strong>
                    </div>
                    <input
                      type="range"
                      className="ems-range"
                      min={1}
                      max={30}
                      step={1}
                      value={Math.max(1, Math.round(form.full_hold_s / 60))}
                      disabled={!isAdmin}
                      onChange={(e) => updateField("full_hold_s", Number(e.target.value) * 60)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* AREA 3: CALENDARIO CAMBIO STAGIONE (compatto) */}
            <div className="ems-subpanel" style={{ marginTop: 14 }}>
              <div className="ems-subpanel-title">
                <CalendarRange size={15} style={{ color: "var(--accent-teal)" }} />
                <span>Calendario cambio modalità stagionale</span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "center", marginTop: 10 }}>
                <div className="ems-date-picker" style={{ flex: "0 1 auto" }}>
                  <span className="ems-date-label">
                    <Snowflake size={13} style={{ color: "#38bdf8" }} /> Inizio Autunno / Inverno
                  </span>
                  <div className="ems-date-selects" style={{ display: "flex", gap: 8 }}>
                    <select
                      className="input-field mono"
                      style={{ width: 68 }}
                      disabled={!isAdmin}
                      value={winterStartParts.day}
                      onChange={(e) => updateField("winter_start", joinMmDd(winterStartParts.month, Number(e.target.value)))}
                    >
                      {Array.from({ length: DAYS_IN_MONTH[winterStartParts.month - 1] }, (_, i) => i + 1).map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <select
                      className="input-field"
                      style={{ width: 145 }}
                      disabled={!isAdmin}
                      value={winterStartParts.month}
                      onChange={(e) => updateField("winter_start", joinMmDd(Number(e.target.value), winterStartParts.day))}
                    >
                      {MONTHS_IT.map((name, idx) => (
                        <option key={name} value={idx + 1}>{name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="ems-date-picker" style={{ flex: "0 1 auto" }}>
                  <span className="ems-date-label">
                    <Sun size={13} style={{ color: "#fbbf24" }} /> Fine Inverno / Inizio Primavera-Estate
                  </span>
                  <div className="ems-date-selects" style={{ display: "flex", gap: 8 }}>
                    <select
                      className="input-field mono"
                      style={{ width: 68 }}
                      disabled={!isAdmin}
                      value={winterEndParts.day}
                      onChange={(e) => updateField("winter_end", joinMmDd(winterEndParts.month, Number(e.target.value)))}
                    >
                      {Array.from({ length: DAYS_IN_MONTH[winterEndParts.month - 1] }, (_, i) => i + 1).map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <select
                      className="input-field"
                      style={{ width: 145 }}
                      disabled={!isAdmin}
                      value={winterEndParts.month}
                      onChange={(e) => updateField("winter_end", joinMmDd(Number(e.target.value), winterEndParts.day))}
                    >
                      {MONTHS_IT.map((name, idx) => (
                        <option key={name} value={idx + 1}>{name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </section>
          </div>
          )}

          {/* 5. NEBBIA & AVANZATE */}
          {activeTab === "advanced" && (
          <section className="grid-2">
            <article className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <CloudFog size={17} />
                    <span>5. Protezione Nebbia (Fog Protection)</span>
                  </h2>
                  <p className="card-sub">
                    Alza temporaneamente la riserva SOC in mattine nebbiose usando spread termico e radiazione HA
                  </p>
                </div>
                <label className="ems-toggle-pill">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={form.fog_protection === 1}
                    onChange={(e) => updateField("fog_protection", e.target.checked ? 1 : 0)}
                  />
                  <span>{form.fog_protection === 1 ? "Attiva" : "Disattiva"}</span>
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 14, opacity: form.fog_protection === 1 ? 1 : 0.55 }}>
                <label className="ems-toggle-pill" style={{ alignSelf: "flex-start" }}>
                  <input
                    type="checkbox"
                    disabled={!isAdmin || form.fog_protection === 0}
                    checked={form.fog_use_ha === 1}
                    onChange={(e) => updateField("fog_use_ha", e.target.checked ? 1 : 0)}
                  />
                  <span>Usa sensori meteo Home Assistant</span>
                </label>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Attivazione — Spread temperatura-rugiada max</span>
                    <strong className="mono">{(form.fog_on_spread_x10 / 10).toFixed(1)} °C</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    step={1}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_on_spread_x10}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateField("fog_on_spread_x10", val);
                      if (form.fog_off_spread_x10 < val) updateField("fog_off_spread_x10", val);
                    }}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Attivazione — Radiazione solare max</span>
                    <strong className="mono">{form.fog_on_rad_w} W/m²</strong>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={400}
                    step={10}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_on_rad_w}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateField("fog_on_rad_w", val);
                      if (form.fog_off_rad_w < val) updateField("fog_off_rad_w", val);
                    }}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Ora massima attivazione mattutina</span>
                    <strong className="mono">{form.fog_on_max_hour}:00</strong>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={18}
                    step={1}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_on_max_hour}
                    onChange={(e) => updateField("fog_on_max_hour", Number(e.target.value))}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Sblocco — Radiazione solare</span>
                    <strong className="mono">{form.fog_off_rad_w} W/m²</strong>
                  </div>
                  <input
                    type="range"
                    min={Math.max(50, form.fog_on_rad_w)}
                    max={600}
                    step={10}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_off_rad_w}
                    onChange={(e) => updateField("fog_off_rad_w", Number(e.target.value))}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Sblocco — Spread temperatura-rugiada</span>
                    <strong className="mono">{(form.fog_off_spread_x10 / 10).toFixed(1)} °C</strong>
                  </div>
                  <input
                    type="range"
                    min={form.fog_on_spread_x10}
                    max={80}
                    step={1}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_off_spread_x10}
                    onChange={(e) => updateField("fog_off_spread_x10", Number(e.target.value))}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Sblocco — Ratio FV minimo</span>
                    <strong className="mono">{form.fog_off_ratio_pct}%</strong>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={120}
                    step={5}
                    disabled={!isAdmin || form.fog_protection === 0}
                    value={form.fog_off_ratio_pct}
                    onChange={(e) => updateField("fog_off_ratio_pct", Number(e.target.value))}
                  />
                </div>
              </div>
            </article>

            <article className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Sliders size={17} />
                    <span>6. Dinamica &amp; Anti-Oscillazione</span>
                  </h2>
                  <p className="card-sub">
                    Controllo stabilità anello chiuso ExtEMS e smorzamento surplus FV
                  </p>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <label className="ems-toggle-pill" style={{ alignSelf: "flex-start" }}>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={form.surplus_damping === 1}
                    onChange={(e) => updateField("surplus_damping", e.target.checked ? 1 : 0)}
                  />
                  <span>Compensa le oscillazioni di carica rispettando il limite di surplus</span>
                </label>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Deadband regolazione rete</span>
                    <strong className="mono">{form.deadband_w} W</strong>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={150}
                    step={5}
                    disabled={!isAdmin}
                    value={form.deadband_w}
                    onChange={(e) => updateField("deadband_w", Number(e.target.value))}
                  />
                </div>

                <div className="ems-slider-row">
                  <div className="ems-slider-head">
                    <span>Rampa variazione setpoint</span>
                    <strong className="mono">{form.ramp_w_s} W/s</strong>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={1500}
                    step={25}
                    disabled={!isAdmin}
                    value={form.ramp_w_s}
                    onChange={(e) => updateField("ramp_w_s", Number(e.target.value))}
                  />
                </div>
              </div>
            </article>
          </section>
          )}

          {/* BARRA AZIONI STICKY */}
          {isAdmin && (
            <motion.section layout transition={springSnappy} className="card ems-action-bar">
              <div>
                <strong>
                  {saveMutation.isPending
                    ? "Invio all'ESP32 in corso…"
                    : feedback?.ok && changes.length === 0
                    ? "Salvato sull'ESP32 ✓"
                    : changes.length === 0
                    ? "Nessuna modifica in sospeso"
                    : `${changes.length} ${changes.length === 1 ? "parametro modificato" : "parametri modificati"}`}
                </strong>
                <p className="card-sub">
                  Le modifiche partono solo dopo la tua conferma e valgono subito.
                </p>
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={changes.length === 0 || saveMutation.isPending}
                  onClick={() => {
                    if (initial) setForm(initial);
                    setConflicts([]);
                    setFeedback(null);
                  }}
                >
                  <RotateCcw size={14} />
                  <span>Annulla modifiche</span>
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={changes.length === 0 || saveMutation.isPending}
                  onClick={() => setConfirmOpen(true)}
                >
                  <Send size={14} />
                  <span>{saveMutation.isPending ? "Invio…" : "Invia settings all'ESP32"}</span>
                </button>
              </div>
            </motion.section>
          )}
        </>
      )}

      {/* MODALE DI CONFERMA OBBLIGATORIA */}
      <AnimatePresence>
        {confirmOpen && (
          <motion.div
            key="ems-confirm-backdrop"
            className="ems-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ems-confirm-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <motion.div
              className="ems-modal-card"
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={springSheet}
            >
              <div className="ems-modal-head">
                <AlertTriangle size={22} style={{ color: "#fbbf24" }} />
                <div>
                  <h3 id="ems-confirm-title">Invio settings EMS — Sei sicuro?</h3>
                  <p className="card-sub">
                    Stai per trasmettere le seguenti modifiche direttamente all'ESP32 ({changes.length}):
                  </p>
                </div>
              </div>

              {willDisablePredictive && (
                <div
                  className="ems-subpanel"
                  style={{
                    marginTop: 0,
                    marginBottom: 12,
                    borderColor: "rgba(251, 191, 36, 0.45)",
                    background: "rgba(251, 191, 36, 0.1)",
                  }}
                >
                  <div className="ems-subpanel-title" style={{ color: "#fbbf24" }}>
                    <AlertTriangle size={15} />
                    <span>Passaggio a modalità manuale statica</span>
                  </div>
                  <p className="card-sub" style={{ marginTop: 4 }}>
                    Hai forzato manualmente una strategia: confermando verrà <strong>disattivato il Motore Predittivo</strong>{" "}
                    e l'ESP32 manterrà la modalità scelta in modo statico finché non riattivi il Predittivo nel tab{" "}
                    <em>Stagionalità &amp; Predittivo</em>.
                  </p>
                </div>
              )}

              <div className="ems-diff-list">
                {changes.map((c) => (
                  <div key={c.key} className="ems-diff-row">
                    <span className="ems-diff-label">{FIELD_LABELS[c.key]}</span>
                    <span className="ems-diff-vals mono">
                      <span className="ems-diff-old">{formatDiffVal(c.key, c.before)}</span>
                      <span>→</span>
                      <strong className="ems-diff-new">{formatDiffVal(c.key, c.after)}</strong>
                    </span>
                  </div>
                ))}
              </div>

              <div className="ems-modal-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={saveMutation.isPending}
                  onClick={() => setConfirmOpen(false)}
                >
                  NO, Annulla
                </button>
                {willDisablePredictive ? (
                  <HoldToConfirmButton
                    className="btn primary"
                    disabled={saveMutation.isPending}
                    onConfirm={confirmAndSend}
                    holdLabel="Tieni premuto per disattivare Predittivo…"
                  >
                    {saveMutation.isPending ? "Invio in corso..." : "Tieni premuto: Invia e passa in manuale"}
                  </HoldToConfirmButton>
                ) : (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={saveMutation.isPending}
                    onClick={confirmAndSend}
                  >
                    {saveMutation.isPending ? "Invio in corso..." : "SÌ, Invia all'ESP32"}
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MODALE CONFERMA CAMBIO MODALITÀ SHADOW / LIVE */}
      <AnimatePresence>
        {pendingOperatingMode && (
          <motion.div
            key="ems-mode-backdrop"
            className="ems-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ems-mode-confirm-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <motion.div
              className="ems-modal-card"
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={springSheet}
            >
              <div className="ems-modal-head">
                <AlertTriangle size={22} style={{ color: pendingOperatingMode === "LIVE" ? "#10b981" : "#fbbf24" }} />
                <div>
                  <h3 id="ems-mode-confirm-title">
                    {pendingOperatingMode === "LIVE"
                      ? "Attivare il controllo dell'inverter?"
                      : "Tornare alla simulazione?"}
                  </h3>
                  <p className="card-sub">
                    {pendingOperatingMode === "LIVE"
                      ? "L'ESP32 comanderà davvero la batteria, anche dopo un riavvio. Se i dati mancano, si sospende da solo."
                      : "L'ESP32 lascia subito il controllo. L'inverter torna in autoconsumo da solo."}
                  </p>
                </div>
              </div>

              <div className="ems-diff-list">
                <div className="ems-diff-row">
                  <span className="ems-diff-label">Modalità operativa</span>
                  <span className="ems-diff-vals mono">
                    <span className="ems-diff-old">{controlName(currentOperatingMode)}</span>
                    <span>→</span>
                    <strong className="ems-diff-new">{controlName(pendingOperatingMode)}</strong>
                  </span>
                </div>
              </div>

              <div className="ems-modal-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={modeMutation.isPending}
                  onClick={() => setPendingOperatingMode(null)}
                >
                  NO, Annulla
                </button>
                {pendingOperatingMode === "LIVE" ? (
                  <HoldToConfirmButton
                    className="btn primary"
                    disabled={modeMutation.isPending}
                    onConfirm={() => modeMutation.mutate("LIVE")}
                    holdLabel="Attivazione…"
                  >
                    {modeMutation.isPending ? "Invio comando..." : "Tieni premuto: attiva il controllo"}
                  </HoldToConfirmButton>
                ) : (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={modeMutation.isPending}
                    onClick={() => modeMutation.mutate(pendingOperatingMode)}
                  >
                    {modeMutation.isPending ? "Invio comando..." : "Passa a simulazione"}
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
