import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DecisionChart } from "../components/DecisionChart";
import { StrategyTimeline } from "../components/StrategyTimeline";
import { ChevronDown, X } from "lucide-react";
import { apiFetch, rangeQuery } from "../lib/api";
import { fmtTime, fmtWatts, reasonLabel, strategyLabel, type TimeRange } from "../lib/format";
import { mergeStrategyIntervals, type CompactInterval, type TimelineEvent, type View } from "../lib/strategyTimeline";
import { PageHeader } from "../components/shared/PageHeader";

const STRATEGY_COLORS: Record<string, { bg: string; fg: string; ring: string }> = {
  SELF_USE: { bg: "rgba(16, 185, 129, 0.16)", fg: "#34d399", ring: "#10b981" },
  CHARGE_FIRST: { bg: "rgba(168, 85, 247, 0.18)", fg: "#c084fc", ring: "#a855f7" },
  TARGET_SOC: { bg: "rgba(6, 182, 212, 0.18)", fg: "#22d3ee", ring: "#06b6d4" },
  MAINTENANCE: { bg: "rgba(245, 158, 11, 0.18)", fg: "#fbbf24", ring: "#f59e0b" },
  NATIVE_INVERTER: { bg: "rgba(100, 116, 139, 0.2)", fg: "#cbd5e1", ring: "#94a3b8" },
  SAFE_MODE: { bg: "rgba(239, 68, 68, 0.18)", fg: "#f87171", ring: "#ef4444" },
};

const DECISION_RANGES = [
  ["15m", "15 min"],
  ["1h", "1 ora"],
  ["today", "Oggi"],
  ["yesterday", "Ieri"],
  ["3d", "3g"],
  ["7d", "7g"],
  ["custom", "Custom"],
] as const;

function fmtDateTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    const date = d.toLocaleDateString("it-IT", {
      timeZone: "Europe/Rome",
      day: "2-digit",
      month: "2-digit",
    });
    const time = d.toLocaleTimeString("it-IT", {
      timeZone: "Europe/Rome",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    return `${date} ${time}`;
  } catch {
    return "--/-- --:--:--";
  }
}

function fmtDayKey(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  } catch {
    return "unknown";
  }
}

function fmtDayLabel(dayKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return dayKey;
  const nowKey = fmtDayKey(new Date().toISOString());
  const yestKey = fmtDayKey(new Date(Date.now() - 86_400_000).toISOString());
  const [y, m, d] = dayKey.split("-");
  const itDate = `${d}/${m}/${y}`;
  if (dayKey === nowKey) return `Oggi · ${itDate}`;
  if (dayKey === yestKey) return `Ieri · ${itDate}`;
  return itDate;
}

const NOISY_SAFETY_EVENT_TYPES = new Set(["POWER_LIMIT", "SOC_LIMIT", "SOC_CEILING"]);

function isFalseHistoricalPowerLimit(ev: any): boolean {
  if (String(ev?.event_type ?? "") !== "POWER_LIMIT") return false;
  const detail = String(ev?.detail ?? "");
  const m = detail.match(/Candidato\s+(-?\d+(?:\.\d+)?)\s*W\s*->\s*Limitato\s+(-?\d+(?:\.\d+)?)\s*W/i);
  if (!m) return false;
  const cand = Number(m[1]);
  const lim = Number(m[2]);
  return Number.isFinite(cand) && Number.isFinite(lim) && Math.abs(cand - lim) < 5;
}

export function DecisionsPage() {
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [searchParams] = useSearchParams();
  const [range, setRange] = useState<TimeRange>("today");
  const [editCustom, setEditCustom] = useState(false);
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [appliedDates, setAppliedDates] = useState({ start: "", end: "" });
  const windowQuery = zoom
    ? rangeQuery("custom", new Date(zoom[0]).toISOString(), new Date(zoom[1]).toISOString())
    : rangeQuery(range, appliedDates.start, appliedDates.end);
  const validCustom = Date.parse(customStart) < Date.parse(customEnd);
  const [strategyFilter, setStrategyFilter] = useState<string>("");
  const [safetyOnly, setSafetyOnly] = useState(false);
  const [hideNoisyEvents, setHideNoisyEvents] = useState(true);
  const [openEventDays, setOpenEventDays] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("id"));

  const filters = new URLSearchParams(windowQuery);
  if (strategyFilter) filters.set("strategy", strategyFilter);
  if (safetyOnly) filters.set("safety_only", "true");
  const decisionParams = filters.toString();

  const decQuery = useQuery({
    queryKey: ["decisions", decisionParams],
    queryFn: () => apiFetch<any>(`/api/v1/decisions?${decisionParams}&limit=80`),
    refetchInterval: 10000,
  });

  const evQuery = useQuery({
    queryKey: ["events", windowQuery],
    queryFn: () => apiFetch<any>(`/api/v1/events?${windowQuery}&limit=100`),
    refetchInterval: 10000,
  });

  const detailQuery = useQuery({
    queryKey: ["decision-detail", selectedId],
    queryFn: () => apiFetch<any>(`/api/v1/decisions/${encodeURIComponent(selectedId!)}`),
    enabled: Boolean(selectedId),
  });

  const intervals: any[] = useMemo(() => {
    const data = decQuery.data;
    if (!data?.start || !data?.end) return data?.intervals ?? [];
    return data.intervals.map((iv: CompactInterval) => {
      const start = Math.max(Date.parse(data.start), Date.parse(iv.started_at));
      const end = Math.min(Date.parse(data.end), Date.parse(iv.ended_at ?? data.end));
      return { ...iv, started_at: new Date(start).toISOString(), ended_at: new Date(end).toISOString(),
        duration_s: (end - start) / 1000, clipped: start !== Date.parse(iv.started_at) || end !== Date.parse(iv.ended_at) };
    }).filter((iv: CompactInterval) => iv.duration_s >= 0);
  }, [decQuery.data]);
  const timelineSteps = useMemo(
    () => mergeStrategyIntervals(intervals),
    [intervals],
  );
  const timelineBounds = useMemo<View | null>(() => {
    const start = Date.parse(decQuery.data?.start ?? timelineSteps[0]?.started_at);
    const end = Date.parse(decQuery.data?.end ?? timelineSteps[timelineSteps.length - 1]?.ended_at);
    return end > start ? [start, end] : null;
  }, [decQuery.data, timelineSteps]);
  const events: any[] = evQuery.data?.events ?? [];
  const timelineEvents = useMemo<TimelineEvent[]>(() => [
    ...(evQuery.data?.events ?? [])
      .filter((ev: any) => ev.event_type !== "STRATEGY_CHANGE" && !isFalseHistoricalPowerLimit(ev))
      .map((ev: any) => ({ id: `ev-${ev.id}`, ms: Date.parse(ev.occurred_at), title: ev.title, detail: ev.detail, severity: ev.severity })),
    ...(decQuery.data?.native_transitions ?? []).map((ev: { occurred_at: string; delegated: boolean }) => ({
      id: `native-${ev.occurred_at}`, ms: Date.parse(ev.occurred_at),
      title: ev.delegated ? "Nativo" : "Controllo EMS",
      detail: ev.delegated ? "Gestione delegata all’inverter" : "Controllo ripreso dall’EMS",
    })),
  ], [evQuery.data, decQuery.data]);

  const calibrations = useMemo(() => (evQuery.data?.events ?? [])
    .filter((ev: any) => ev.event_type === "BMS_CALIBRATION")
    .map((ev: any) => ({ ms: Date.parse(ev.occurred_at), title: String(ev.title) })), [evQuery.data]);

  const activeDetail = detailQuery.data;

  return (
    <>
      <PageHeader
        title="Decisioni EMS & Audit"
        subtitle="Timeline strategie, vincoli Safety, eventi e ispezione per sequence ID"
        actions={
          <>
            <select
              aria-label="Filtra strategia"
              className="input-field"
              style={{ width: "auto" }}
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value)}
            >
              <option value="">Tutte le strategie</option>
              <option value="SELF_USE">Self Use</option>
              <option value="CHARGE_FIRST">Charge First</option>
              <option value="TARGET_SOC">Target SOC</option>
              <option value="MAINTENANCE">Maintenance</option>
              <option value="NATIVE_INVERTER">Native Inverter</option>
              <option value="SAFE_MODE">Safe Mode</option>
            </select>
            <button
              type="button"
              className={`btn ${safetyOnly ? "primary" : ""}`}
              aria-pressed={safetyOnly}
              onClick={() => setSafetyOnly((v) => !v)}
            >
              Solo Safety
            </button>
            <div className="seg-group" style={{ flexWrap: "wrap" }}>
              {DECISION_RANGES.map(([value, label]) => {
                const active = value === (editCustom ? "custom" : range);
                return (
                  <button
                    key={value}
                    type="button"
                    className={`seg-btn ${active ? "active" : ""}`}
                    aria-pressed={active}
                    onClick={() => {
                      setEditCustom(value === "custom");
                      if (value !== "custom") { setZoom(null); setRange(value); }
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </>
        }
      />


      {zoom && (
        <div className="card-header" style={{ flexWrap: "wrap" }}>
          <strong>Zoom · {fmtTime(new Date(zoom[0]).toISOString())} – {fmtTime(new Date(zoom[1]).toISOString())}</strong>
          <button type="button" className="btn" onClick={() => setZoom(null)}>Torna al periodo intero</button>
        </div>
      )}
      {editCustom && (
        <form
          className="card"
          style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}
          onSubmit={(event) => {
            event.preventDefault();
            if (!validCustom) return;
            setZoom(null);
            setAppliedDates({ start: customStart, end: customEnd });
            setRange("custom");
          }}
        >
          <label style={{ display: "grid", gap: 4 }}>
            Inizio
            <input type="datetime-local" className="input-field" value={customStart} onChange={(event) => setCustomStart(event.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            Fine
            <input type="datetime-local" className="input-field" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} required />
          </label>
          <button type="submit" className="btn primary" disabled={!validCustom}>Applica</button>
          {customStart && customEnd && !validCustom && <p className="card-sub" role="status">La fine deve essere successiva all’inizio.</p>}
        </form>
      )}

      {timelineSteps.length > 0 && timelineBounds ? (
        <StrategyTimeline key={`timeline-${windowQuery}`} phases={timelineSteps} bounds={timelineBounds} events={timelineEvents}
          colors={STRATEGY_COLORS} onZoom={setZoom} />
      ) : (
        <section className="card">
          <h2 className="card-title">Timeline Strategie</h2>
          <p className="card-sub">{decQuery.isPending ? "Caricamento…" : "Nessun intervallo registrato nella finestra selezionata."}</p>
        </section>
      )}

      <DecisionChart key={decisionParams} params={decisionParams} intervals={intervals}
        colors={STRATEGY_COLORS} calibrations={calibrations} onZoom={setZoom} onSelect={setSelectedId}
        onReset={zoom ? () => setZoom(null) : undefined} />

      <section className="grid-2">
        <article className="card">
          <div className="card-header">
            <h2 className="card-title">Registro Decisioni</h2>
            <span className="badge simulated">Ultime 80 · Seleziona per i dettagli</span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 380 }}>
            <table className="data-table resp-cards">
              <thead>
                <tr>
                  <th>Ora / Seq</th>
                  <th>Strategia</th>
                  <th>Candidato</th>
                  <th>Simulato</th>
                  <th>Safety / Motivo</th>
                </tr>
              </thead>
              <tbody>
                {(decQuery.data?.decisions ?? []).slice(0, 80).map((d: any) => (
                  <tr
                    key={d.id}
                    className={selectedId === d.id ? "selected" : ""}
                    onClick={() => setSelectedId(d.id)}
                  >
                    <td data-label="Ora / Seq" className="mono" style={{ fontSize: 12 }}>
                      {fmtDateTimeShort(d.source_timestamp)} · #{d.seq}
                    </td>
                    <td data-label="Strategia">{strategyLabel(d.strategy)}</td>
                    <td data-label="Candidato">{fmtWatts(d.candidate_w, "W")}</td>
                    <td data-label="Simulato" style={{ color: "var(--shadow-blue)", fontWeight: 600 }}>{fmtWatts(d.simulated_w, "W")}</td>
                    <td data-label="Safety / Motivo">
                      <span className={`badge ${d.safety_reason !== "NONE" ? "safety" : "measured"}`}>
                        {d.safety_reason !== "NONE" ? reasonLabel(d.safety_reason) : reasonLabel(d.reason)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Timeline Eventi</h2>
              <p className="card-sub">
                {(() => {
                  const cleanEvents = events.filter((ev) => !isFalseHistoricalPowerLimit(ev));
                  const keyCount = cleanEvents.filter((ev) => !NOISY_SAFETY_EVENT_TYPES.has(String(ev.event_type ?? ""))).length;
                  return hideNoisyEvents
                    ? `${keyCount} eventi chiave (${cleanEvents.length} validi)`
                    : `${cleanEvents.length} eventi`;
                })()}
              </p>
            </div>
            <button
              type="button"
              className={`btn ${hideNoisyEvents ? "primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setHideNoisyEvents((v) => !v)}
              title="Nasconde o mostra i micro-eventi ripetitivi (POWER_LIMIT, SOC_LIMIT, SOC_CEILING)"
            >
              {hideNoisyEvents ? "Solo eventi chiave" : "Mostra tutti"}
            </button>
          </div>
          {(() => {
            const cleanEvents = events.filter((ev) => !isFalseHistoricalPowerLimit(ev));
            const visibleList = hideNoisyEvents
              ? cleanEvents.filter((ev) => !NOISY_SAFETY_EVENT_TYPES.has(String(ev.event_type ?? "")))
              : cleanEvents;
            if (visibleList.length === 0) {
              return <p className="card-sub">Nessun evento rilevante nella finestra selezionata.</p>;
            }
            const groups: Array<{ dayKey: string; items: any[] }> = [];
            for (const ev of visibleList) {
              const dk = fmtDayKey(ev.occurred_at);
              const last = groups[groups.length - 1];
              if (last && last.dayKey === dk) {
                last.items.push(ev);
              } else {
                groups.push({ dayKey: dk, items: [ev] });
              }
            }
            return (
              <div className="ev-day-groups" style={{ maxHeight: 400, overflowY: "auto" }}>
                {groups.map((grp, gIdx) => {
                  const isOpen = openEventDays[grp.dayKey] ?? (gIdx === 0);
                  const warnCount = grp.items.filter((e) => e.severity === "warning" || e.severity === "error").length;
                  return (
                    <div key={grp.dayKey} className="ev-day-group">
                      <button
                        type="button"
                        className="ev-day-header"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setOpenEventDays((prev) => ({
                            ...prev,
                            [grp.dayKey]: !isOpen,
                          }))
                        }
                      >
                        <span className="ev-day-title">
                          <ChevronDown
                            size={15}
                            style={{
                              transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
                              transition: "transform 160ms ease",
                            }}
                          />
                          <span>{fmtDayLabel(grp.dayKey)}</span>
                        </span>
                        <span className="ev-day-badges">
                          {warnCount > 0 && <span className="badge safety">{warnCount} avvisi</span>}
                          <span className="badge simulated">{grp.items.length} eventi</span>
                        </span>
                      </button>
                      {isOpen && (
                        <div className="table-wrap">
                          <table className="data-table resp-cards">
                            <thead>
                              <tr>
                                <th>Ora</th>
                                <th>Tipo</th>
                                <th>Dettaglio</th>
                              </tr>
                            </thead>
                            <tbody>
                              {grp.items.map((ev) => (
                                <tr key={ev.id}>
                                  <td data-label="Ora" className="mono">
                                    {new Date(ev.occurred_at).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome" })}
                                  </td>
                                  <td data-label="Tipo">
                                    <span className={`badge ${ev.severity === "warning" || ev.severity === "error" ? "safety" : "simulated"}`}>
                                      {ev.event_type === "BMS_CALIBRATION" ? "CALIBRAZIONE BMS" : ev.event_type}
                                    </span>
                                  </td>
                                  <td data-label="Dettaglio">
                                    <strong>{ev.title}</strong>
                                    {ev.detail && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{ev.detail}</div>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </article>
      </section>

      {selectedId && activeDetail && (
        <div className="decision-drawer-overlay" onClick={() => setSelectedId(null)}>
          <aside className="decision-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Dettaglio decisione">
            <div className="card-header">
              <div>
                <h2 className="card-title">Dettaglio Decisione · #{activeDetail.seq}</h2>
                <p className="card-sub">{fmtTime(activeDetail.source_timestamp)} · {activeDetail.boot_id}</p>
              </div>
              <button type="button" className="btn" onClick={() => setSelectedId(null)} aria-label="Chiudi dettaglio">
                <X size={16} />
              </button>
            </div>
            <div className="kv-row"><span className="kv-label">Strategia / Configurata</span><span className="kv-val">{activeDetail.strategy} ({activeDetail.configured_strategy})</span></div>
            <div className="kv-row"><span className="kv-label">Stato / Transizione</span><span className="kv-val">{activeDetail.state} · {activeDetail.transition}</span></div>
            <div className="kv-row"><span className="kv-label">SOC / PV / Casa / Rete</span><span className="kv-val">{activeDetail.telemetry?.soc ?? "—"}% · {fmtWatts(activeDetail.telemetry?.pv_w, "W")} · {fmtWatts(activeDetail.telemetry?.load_w, "W")} · {fmtWatts(activeDetail.telemetry?.grid_w, "W")}</span></div>
            <div className="kv-row"><span className="kv-label">Qualità input</span><span className="kv-val">{JSON.stringify(activeDetail.telemetry?.quality ?? {})}</span></div>
            <div className="kv-row"><span className="kv-label">Candidato</span><span className="kv-val">{fmtWatts(activeDetail.candidate_w, "W")}</span></div>
            <div className="kv-row"><span className="kv-label">Safety-limited</span><span className="kv-val">{fmtWatts(activeDetail.limited_w, "W")}</span></div>
            <div className="kv-row"><span className="kv-label">Limiti Safety [min / max]</span><span className="kv-val">{activeDetail.safety_min_w ?? "—"} / {activeDetail.safety_max_w ?? "—"} W</span></div>
            <div className="kv-row"><span className="kv-label">Setpoint simulato</span><span className="kv-val" style={{ color: "var(--accent-teal)" }}>{fmtWatts(activeDetail.simulated_w, "W")}</span></div>
            <div className="kv-row"><span className="kv-label">Motivo / Safety</span><span className="kv-val">{activeDetail.reason} · {activeDetail.safety_reason}</span></div>
            <div className="kv-row"><span className="kv-label">executed / applied</span><span className="kv-val" style={{ color: activeDetail.executed ? "var(--accent-teal)" : "var(--shadow-blue)" }}>executed={String(Boolean(activeDetail.executed))} · applied={activeDetail.applied != null ? `${activeDetail.applied} W` : "null"}</span></div>
            <div className="kv-row"><span className="kv-label">modbus_write_count / AUX1</span><span className="kv-val">{activeDetail.modbus_write_count ?? 0} · {activeDetail.aux1 ?? "OFF"}</span></div>
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>Input Home Assistant nel pacchetto:</div>
              <pre style={{ background: "var(--bg-inset)", padding: 10, borderRadius: 8, fontSize: 11, overflowX: "auto" }}>
                {JSON.stringify(activeDetail.ha_inputs ?? {}, null, 2)}
              </pre>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
