import { useEffect, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Coins, Flame, Orbit, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { apiFetch } from "../../lib/api";
import type { WaterHeaterView } from "../../lib/waterHeater";
import { fmtAbsKw, fmtPct } from "../../lib/format";
import { springSheet, springSnappy, tactileHover, tactileTap } from "../../lib/motionPresets";
import { buildEnergyFlowModel, type NodeId, type QualityKind } from "../shared/energyFlowModel";
import type { TelemetryLive } from "../PowerFlow";
import { ActivityRingsCard } from "./ActivityRingsCard";
import { AforeInverterGlyph } from "./AforeInverterGlyph";
import { AnimatedNumber } from "./AnimatedNumber";
import { EmeraldDetailDrawer, EmeraldStatusPill } from "./EmeraldChrome";
import { JarvisCoreBackdrop, NodeSourceAura, PulseRing, RadialFlowTrack, buildFlowPaint, flowIntensity } from "./flowMotion";
import { PvRoofShowcase } from "./PvRoofShowcase";
import { BatteryShowcase, GridShowcase, HomeShowcase, type HomeLoadsPayload } from "./NodeShowcases";

interface Props {
  telemetry: TelemetryLive | null;
  safetyMinW?: number | null;
  safetyMaxW?: number | null;
  selfConsumptionPct?: number | null;
  selfSufficiencyPct?: number | null;
  pvTodayKwh?: number | null;
  loadTodayKwh?: number | null;
  gridImportKwh?: number | null;
  gridExportKwh?: number | null;
  battChargeKwh?: number | null;
  battDischargeKwh?: number | null;
  homeLoads?: HomeLoadsPayload | null;
  heater?: WaterHeaterView | null;
  onOpenHeater?: () => void;
  deadbandW?: number;
}

function shortPvState(pv: number | null, active: boolean): string {
  if (pv == null) return "Non disp.";
  return active ? "Produzione" : "Inattivo";
}

function shortGridState(grid: number | null, imp: boolean, exp: boolean): { text: string; color: string } {
  if (grid == null) return { text: "Non disp.", color: "var(--text-muted)" };
  if (exp) return { text: "↑ Immissione", color: "var(--battery-color)" };
  if (imp) return { text: "↓ Prelievo", color: "var(--drain-crimson)" };
  return { text: "Equilibrio", color: "var(--text-muted)" };
}

function shortHomeState(load: number | null, active: boolean): string {
  if (load == null) return "Non disp.";
  return active ? "Consumo" : "Standby";
}

function shortBattState(batt: number | null, chg: boolean, dis: boolean): { text: string; color: string } {
  if (batt == null) return { text: "Non disp.", color: "var(--text-muted)" };
  if (chg) return { text: "↑ In carica", color: "var(--battery-color)" };
  if (dis) return { text: "↓ In scarica", color: "var(--drain-crimson)" };
  return { text: "In standby", color: "var(--text-muted)" };
}

function formatSplitPower(val: number | null, deadband = 0): { num: string; unit: string } {
  if (val == null || !Number.isFinite(val)) return { num: "N/D", unit: "" };
  const abs = Math.abs(val);
  if (deadband > 0 && abs <= deadband) return { num: "0", unit: "W" };
  if (abs >= 1000) {
    return {
      num: new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs / 1000),
      unit: "kW",
    };
  }
  return { num: String(Math.round(abs)), unit: "W" };
}

function QualityMicroGlyph({ cx, cy, kind }: { cx: number; cy: number; kind: QualityKind }) {
  const palette = {
    measured: { bg: "rgba(52, 214, 160, 0.2)", fg: "var(--battery-color)", glyph: "✓", title: "Dato misurato" },
    derived: { bg: "rgba(167, 139, 250, 0.22)", fg: "var(--home-color)", glyph: "≈", title: "Dato derivato" },
    stale: { bg: "rgba(245, 158, 11, 0.22)", fg: "var(--safety-amber)", glyph: "!", title: "Dato non aggiornato" },
    unavailable: { bg: "rgba(100, 116, 139, 0.22)", fg: "var(--missing-grey)", glyph: "○", title: "Dato assente" },
  }[kind];

  return (
    <g aria-hidden="true">
      <title>{palette.title}</title>
      <circle cx={cx} cy={cy} r="9" fill={palette.bg} stroke={palette.fg} strokeWidth="1" />
      <text x={cx} y={cy + 4} textAnchor="middle" fill={palette.fg} fontSize="12" fontWeight="800">
        {palette.glyph}
      </text>
    </g>
  );
}

export function EmeraldEnergyMonitor({
  telemetry,
  safetyMinW,
  safetyMaxW,
  selfConsumptionPct,
  selfSufficiencyPct,
  pvTodayKwh,
  loadTodayKwh,
  gridImportKwh,
  gridExportKwh,
  battChargeKwh,
  battDischargeKwh,
  homeLoads,
  heater,
  onOpenHeater,
  deadbandW = 35,
}: Props) {
  const [pulseId, replayPulse] = useState(0);
  const [selectedNode, setSelectedNode] = useState<NodeId | null>(null);

  const flow = buildEnergyFlowModel(
    telemetry,
    deadbandW,
    safetyMinW,
    safetyMaxW,
    selfConsumptionPct,
  );

  // Real physical heatsink temperature of the Afore inverter (never inflated by DC MPPT sensor offset)
  const invTempLabel =
    telemetry?.temp_c != null && Number.isFinite(telemetry.temp_c)
      ? `${Number(telemetry.temp_c).toFixed(1).replace(".", ",")} °C`
      : null;

  const jarvisIntensity = flowIntensity(flow);

  // Source-colored flows & dynamic node auras aligned to display deadband (35 W filters BMS/grid micro-jitter)
  const pulse = !telemetry || telemetry.fault || flow.isStale ||
    !(flow.pvActive || flow.gridActive || flow.battActive || flow.loadActive) ? null : pulseId;
  const paint = buildFlowPaint(flow, deadbandW);
  const { sources: homeSources, color: homeFlowColor, multi: homeFlowMulti, particles: homeParticleColors, stops: homeGradStops } = paint.home;
  const { sources: gridExportSources, color: gridFlowColor, multi: gridFlowMulti, particles: gridParticleColors, stops: gridGradStops } = paint.grid;
  const { sources: battChargeSources, color: battFlowColor, multi: battFlowMulti, particles: battParticleColors, stops: battGradStops } = paint.battery;

  const onNodeKey = (node: NodeId) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedNode((cur) => (cur === node ? null : node));
    }
  };

  const pvSplit = formatSplitPower(flow.pv, deadbandW);
  const gridSplit = formatSplitPower(flow.grid, deadbandW);
  const homeSplit = formatSplitPower(flow.load, deadbandW);
  const battSplit = formatSplitPower(flow.batt, deadbandW);
  const gridState = shortGridState(flow.grid, flow.gridImport, flow.gridExport);
  const battState = shortBattState(flow.batt, flow.battCharge, flow.battDischarge);

  const socClamped = flow.soc != null && Number.isFinite(flow.soc) ? Math.max(0, Math.min(100, flow.soc)) : 0;
  const battRingR = 39;
  const battRingCirc = 2 * Math.PI * battRingR;
  const battRingDash = (socClamped / 100) * battRingCirc;

  const activeSpec = selectedNode ? flow.specs[selectedNode] : null;
  const statusPillTone = !telemetry
    ? "warn"
    : flow.isStale
    ? "warn"
    : telemetry.fault
    ? "err"
    : "ok";
  const statusPillLabel = !telemetry
    ? "In attesa di telemetria"
    : flow.isStale
    ? "Dati non aggiornati"
    : telemetry.fault
    ? "Anomalia inverter"
    : "Flusso attivo";

  const [econOpen, setEconOpen] = useState(false);
  const [tariffs, setTariffs] = useState<{ import_eur_kwh: number; export_eur_kwh: number }>({
    import_eur_kwh: 0.28,
    export_eur_kwh: 0.10,
  });
  const [econPeriod, setEconPeriod] = useState<"today" | "month" | "year">("today");
  const [econSummary, setEconSummary] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    if (!econOpen) return;
    let active = true;
    apiFetch<Record<string, any>>("/api/v1/economics")
      .then((res) => {
        if (active && res) setEconSummary(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [econOpen]);

  useEffect(() => {
    let active = true;
    apiFetch<{ import_eur_kwh?: number; export_eur_kwh?: number }>("/api/v1/settings/tariffs")
      .then((res) => {
        if (!active || !res) return;
        setTariffs({
          import_eur_kwh: Number(res.import_eur_kwh ?? 0.28),
          export_eur_kwh: Number(res.export_eur_kwh ?? 0.10),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!econOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setEconOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [econOpen]);

  const selfProducedKwh =
    loadTodayKwh != null && gridImportKwh != null ? Math.max(0, loadTodayKwh - gridImportKwh) : null;
  const importEur = tariffs.import_eur_kwh;
  const exportEur = tariffs.export_eur_kwh;
  const todaySavingsEur =
    selfProducedKwh != null
      ? selfProducedKwh * importEur + Math.max(0, gridExportKwh ?? 0) * exportEur
      : null;
  const avoidedCostEur = selfProducedKwh != null ? selfProducedKwh * importEur : null;
  const exportRevenueEur = gridExportKwh != null ? Math.max(0, gridExportKwh) * exportEur : null;
  const gridCostEur = gridImportKwh != null ? Math.max(0, gridImportKwh) * importEur : null;
  const fmtEur = (val: number | null, sign = "") =>
    val == null || !Number.isFinite(val) ? "—" : `${sign}${val.toFixed(2).replace(".", ",")} €`;

  return (
    <div className="em-card em-monitor-card">
      <div className="em-monitor-header">
        <div>
          <h2 className="em-card-title">Flussi di potenza</h2>
          <p className="em-card-sub"><span className="sr-only">Flussi radiali istantanei. </span>Seleziona un nodo per i dettagli</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <motion.button
            type="button"
            className="em-econ-trigger-btn"
            onClick={() => setEconOpen(true)}
            title="Apri Bilancio Economico Oggi"
            whileHover={tactileHover}
            whileTap={tactileTap}
          >
            <Coins size={14} aria-hidden="true" />
            <span>Bilancio</span>
            {todaySavingsEur != null && (
              <strong className="mono">
                <AnimatedNumber value={todaySavingsEur} decimals={2} prefix="+" suffix=" €" />
              </strong>
            )}
          </motion.button>
          {pulse !== null && (
            <button type="button" className="em-replay" onClick={() => replayPulse(id => id + 1)}
              title="Riproduci il percorso dell’energia" aria-label="Riproduci il percorso dell’energia">
              <Orbit size={18} aria-hidden="true" />
            </button>
          )}
          <EmeraldStatusPill tone={statusPillTone} label={statusPillLabel} />
        </div>
      </div>

      <p className="sr-only">{flow.accessibleSummary}</p>

      {/* DESKTOP RADIAL SEGMENTED RING + 4 ICONIC CIRCULAR NODES (NO RECTANGLES) */}
      <div className="em-monitor-desktop-wrap">
        <svg
          className="em-radial-svg"
          viewBox="0 0 660 410"
          role="group"
          aria-label="Diagramma radiale flussi energetici Emerald"
        >
          <defs>
            <radialGradient id="em-center-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent-cyan, #00f0ff)" stopOpacity="0.16" />
              <stop offset="52%" stopColor="var(--accent-teal)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0" />
            </radialGradient>
            <filter id="em-particle-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {homeFlowMulti && (
              <linearGradient id="em-d-home-grad" gradientUnits="userSpaceOnUse" x1="382" y1="205" x2="496" y2="205">
                {homeGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {gridFlowMulti && (
              <linearGradient id="em-d-grid-grad" gradientUnits="userSpaceOnUse" x1="278" y1="205" x2="164" y2="205">
                {gridGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {battFlowMulti && (
              <linearGradient id="em-d-batt-grad" gradientUnits="userSpaceOnUse" x1="330" y1="254" x2="330" y2="308">
                {battGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
          </defs>

          {/* Outer segmented structural guide ring connecting the 4 quadrant arcs */}
          <circle
            cx="330"
            cy="205"
            r="156"
            fill="none"
            stroke="var(--accent-teal)"
            strokeWidth="1"
            strokeDasharray="2 10"
            opacity="0.32"
            className="em-hud-orbit"
          />
          <circle
            cx="330"
            cy="205"
            r="142"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="1.2"
            strokeDasharray="6 7"
            opacity="0.75"
          />

          {/* J.A.R.V.I.S. holographic rings, sweeping energy trails & orbital particles */}
          <JarvisCoreBackdrop
            cx={330}
            cy={205}
            scale={1}
            intensity={jarvisIntensity}
            pvActive={flow.pvActive}
            glowFilterId="em-particle-glow"
            auraGradId="em-center-glow"
          />

          {/* Four clean radial arcs from iconic circular nodes toward center hub */}
          <RadialFlowTrack
            id="em-d-pv"
            pulse={pulse}
            incoming={true}
            path="M 330 98 C 330 124 330 140 330 156"
            active={flow.pvActive}
            color={flow.pvColor}
            watts={flow.pv}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-d-grid"
            pulse={pulse}
            incoming={flow.gridImport}
            path="M 164 205 C 210 205 244 205 278 205"
            active={flow.gridActive}
            reverse={flow.gridExport}
            color={gridFlowColor}
            gradientId={gridFlowMulti ? "em-d-grid-grad" : undefined}
            particleColors={gridParticleColors}
            watts={flow.grid}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-d-home"
            pulse={pulse}
            incoming={false}
            path="M 382 205 C 418 205 452 205 496 205"
            active={flow.loadActive}
            color={homeFlowColor}
            gradientId={homeFlowMulti ? "em-d-home-grad" : undefined}
            particleColors={homeParticleColors}
            watts={flow.load}
            deadband={deadbandW}
            dashed={flow.loadQualityKind === "derived"}
          />
          <RadialFlowTrack
            id="em-d-batt"
            pulse={pulse}
            incoming={flow.battDischarge}
            path="M 330 254 C 330 272 330 288 330 308"
            active={flow.battActive}
            reverse={flow.battDischarge}
            color={battFlowColor}
            gradientId={battFlowMulti ? "em-d-batt-grad" : undefined}
            particleColors={battParticleColors}
            watts={flow.batt}
            deadband={deadbandW}
          />

          {/* TOP ICONIC CIRCULAR NODE: FOTOVOLTAICO */}
          {pulse !== null && (
            <g key={pulse} aria-hidden="true">
              {flow.pvActive && <PulseRing x={330} y={62} radius={36} color={flow.pvColor} phase="source" />}
              {flow.gridActive && <PulseRing x={126} y={205} radius={36} color={gridFlowColor} phase={flow.gridImport ? "source" : "sink"} />}
              {flow.loadActive && <PulseRing x={534} y={205} radius={36} color={homeFlowColor} phase="sink" />}
              {flow.battActive && <PulseRing x={330} y={348} radius={39} color={battFlowColor} phase={flow.battDischarge ? "source" : "sink"} />}
              <PulseRing x={330} y={205} radius={54} color={"var(--accent-teal)"} phase="hub" />
            </g>
          )}

          <g
            className={`em-circle-node ${selectedNode === "pv" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Fotovoltaico: ${fmtAbsKw(flow.pv)}`}
            onClick={() => setSelectedNode((c) => (c === "pv" ? null : "pv"))}
            onKeyDown={onNodeKey("pv")}
          >
            <rect x="290" y="22" width="195" height="80" rx="14" fill="transparent" />
            <circle cx="330" cy="62" r="36" fill="var(--bg-surface-2)" stroke={flow.pvColor} strokeWidth="2.2" />
            <circle cx="330" cy="62" r="29" fill="var(--pv-soft)" stroke="none" />
            <g transform="translate(318, 50)" stroke={flow.pvColor} strokeWidth="1.9" fill="none" strokeLinecap="round">
              <circle cx="12" cy="12" r="4.5" fill={flow.pvColor} opacity="0.88" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" />
            </g>
            <QualityMicroGlyph cx={366} cy={26} kind={flow.pvQualityKind} />
            <text x="380" y="45" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Fotovoltaico
            </text>
            <text x="380" y="72" fill={flow.pvColor} fontSize="21" fontWeight="500" className="em-num-tech">
              {pvSplit.num}
              {pvSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {pvSplit.unit}
                </tspan>
              )}
            </text>
            <text x="380" y="90" fill="var(--text-muted)" fontSize="12" fontWeight="600">
              {shortPvState(flow.pv, flow.pvActive)}
            </text>
          </g>

          {/* LEFT ICONIC CIRCULAR NODE: RETE */}
          <NodeSourceAura
            cx={126}
            cy={205}
            r={36}
            sources={gridExportSources}
            active={flow.gridExport}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "grid" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Rete elettrica: ${fmtAbsKw(flow.grid)}`}
            onClick={() => setSelectedNode((c) => (c === "grid" ? null : "grid"))}
            onKeyDown={onNodeKey("grid")}
          >
            <rect x="76" y="165" width="100" height="145" rx="14" fill="transparent" />
            <circle cx="126" cy="205" r="36" fill="var(--bg-surface-2)" stroke={flow.gridColor} strokeWidth="2.2" />
            <circle cx="126" cy="205" r="29" fill="var(--grid-soft)" stroke="none" />
            <g transform="translate(114, 192)" stroke={flow.gridColor} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2v20M7 22l5-16 5 16M5 9h14M6.5 14h11" />
            </g>
            <QualityMicroGlyph cx={162} cy={169} kind={flow.gridQualityKind} />
            <text x="126" y="259" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Rete
            </text>
            <text x="126" y="285" textAnchor="middle" fill={flow.gridColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {gridSplit.num}
              {gridSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {gridSplit.unit}
                </tspan>
              )}
            </text>
            <text x="126" y="303" textAnchor="middle" fill={gridState.color} fontSize="12" fontWeight="600">
              {gridState.text}
            </text>
          </g>

          {/* RIGHT ICONIC CIRCULAR NODE: CASA */}
          <NodeSourceAura
            cx={534}
            cy={205}
            r={36}
            sources={homeSources}
            active={flow.loadActive}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "home" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Casa: ${fmtAbsKw(flow.load)}`}
            onClick={() => setSelectedNode((c) => (c === "home" ? null : "home"))}
            onKeyDown={onNodeKey("home")}
          >
            <rect x="484" y="165" width="100" height="145" rx="14" fill="transparent" />
            <circle cx="534" cy="205" r="36" fill="var(--bg-surface-2)" stroke={flow.loadColor} strokeWidth="2.2" />
            <circle cx="534" cy="205" r="29" fill="var(--home-soft)" stroke="none" />
            <g transform="translate(522, 193)" stroke={flow.loadColor} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </g>
            <QualityMicroGlyph cx={570} cy={169} kind={flow.loadQualityKind} />
            <text x="534" y="259" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Casa
            </text>
            <text x="534" y="285" textAnchor="middle" fill={flow.loadColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {homeSplit.num}
              {homeSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {homeSplit.unit}
                </tspan>
              )}
            </text>
            <text x="534" y="303" textAnchor="middle" fill="var(--text-muted)" fontSize="12" fontWeight="600">
              {shortHomeState(flow.load, flow.loadActive)}
            </text>
          </g>

          {/* WATER HEATER: a load of the house, so it hangs from it */}
          {heater?.detail && (
            <>
              <RadialFlowTrack
                id="em-d-heater"
                pulse={pulse}
                incoming={false}
                path="M 534 310 L 534 334"
                active={heater.heating && !flow.isStale}
                color="var(--heat-color)"
                watts={heater.watts}
                deadband={deadbandW}
              />
              <g
                className="em-circle-node"
                role="link"
                tabIndex={0}
                aria-label={`Scaldabagno: ${fmtAbsKw(heater.watts)}, ${heater.title}`}
                onClick={() => onOpenHeater?.()}
                onKeyDown={(e) => e.key === "Enter" && onOpenHeater?.()}
              >
                <rect x="506" y="330" width="150" height="62" rx="12" fill="transparent" />
                <circle cx="534" cy="361" r="25" fill="var(--bg-surface-2)" stroke="var(--heat-color)" strokeOpacity={heater.on ? 1 : 0.5} strokeWidth="2.2" />
                <Flame x={522} y={349} width={24} height={24} color="var(--heat-color)" fill={heater.heating ? "var(--heat-color)" : "none"} strokeWidth={1.9} aria-hidden="true" />
                <text x="567" y="354" fill="var(--text-secondary)" fontSize="12" fontWeight="700">Scaldabagno</text>
                <text x="567" y="377" fill="var(--heat-color)" fontSize="17" fontWeight="500" className="em-num-tech">
                  {formatSplitPower(heater.watts).num}
                  <tspan fill="var(--text-muted)" fontSize="12"> {formatSplitPower(heater.watts).unit}</tspan>
                </text>
              </g>
            </>
          )}

          {/* BOTTOM ICONIC CIRCULAR NODE: BATTERIA WITH SOC PROGRESS RING */}
          <NodeSourceAura
            cx={330}
            cy={348}
            r={39}
            sources={battChargeSources}
            active={flow.battCharge}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "battery" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Batteria: SOC ${fmtPct(flow.soc)}, potenza ${fmtAbsKw(flow.batt)}`}
            onClick={() => setSelectedNode((c) => (c === "battery" ? null : "battery"))}
            onKeyDown={onNodeKey("battery")}
          >
            <rect x="288" y="306" width="195" height="84" rx="14" fill="transparent" />
            <circle cx="330" cy="348" r="39" fill="none" stroke="var(--border-subtle)" strokeWidth="4.5" />
            {flow.soc != null && (
              <circle
                cx="330"
                cy="348"
                r={battRingR}
                fill="none"
                stroke={flow.battColor}
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={`${battRingDash.toFixed(1)} ${battRingCirc.toFixed(1)}`}
                transform="rotate(-90 330 348)"
              />
            )}
            <circle cx="330" cy="348" r="33" fill="var(--bg-surface-2)" stroke="none" />
            <circle cx="330" cy="348" r="27" fill="var(--battery-soft)" stroke="none" />
            <text x="330" y="346" textAnchor="middle" fill={flow.battColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {flow.soc != null ? `${Math.round(flow.soc)}%` : "N/D"}
            </text>
            <text x="330" y="362" textAnchor="middle" fill="var(--text-muted)" fontSize="11.5" fontWeight="600">
              SOC
            </text>
            <QualityMicroGlyph cx={369} cy={309} kind={flow.battQualityKind} />

            <text x="382" y="330" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Batteria
            </text>
            <text x="382" y="356" fill={flow.battColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {battSplit.num}
              {battSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {battSplit.unit}
                </tspan>
              )}
            </text>
            <text x="382" y="374" fill={battState.color} fontSize="12" fontWeight="600">
              {battState.text}
            </text>
          </g>

          {/* CENTER HUB: AFORE INVERTER CIRCLE */}
          <g
            className={`em-circle-node ${selectedNode === "inverter" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Inverter Afore: ${flow.invStatusLabel}`}
            onClick={() => setSelectedNode((c) => (c === "inverter" ? null : "inverter"))}
            onKeyDown={onNodeKey("inverter")}
          >
            <circle
              cx="330"
              cy="205"
              r="54"
              fill="var(--bg-surface)"
              stroke={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
              strokeWidth="2.4"
            />
            <circle cx="330" cy="205" r="46" fill="none" stroke="var(--border-subtle)" strokeWidth="1.2" strokeDasharray="3 4" />
            <AforeInverterGlyph
              x={306}
              y={162}
              scale={1}
              statusColor={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
            />
            <text
              x="330"
              y={invTempLabel != null ? "230" : "235"}
              textAnchor="middle"
              fill={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
              fontSize="11.5"
              fontWeight="700"
            >
              {flow.invStatusLabel}
            </text>
            {invTempLabel != null && (
              <text x="330" y="244" textAnchor="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="500" className="em-num-tech">
                {invTempLabel}
              </text>
            )}
          </g>
        </svg>
      </div>

      {/* MOBILE DEDICATED SIMPLIFIED SVG: 3 TOP CIRCULAR NODES (FV / RETE / CASA) + BATTERIA BELOW */}
      <div className="em-monitor-mobile-wrap">
        <svg
          className="em-radial-svg"
          viewBox="0 0 360 326"
          role="group"
          aria-label="Diagramma flussi energetici mobile Emerald"
        >
          <defs>
            <radialGradient id="em-m-center-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent-cyan, #00f0ff)" stopOpacity="0.16" />
              <stop offset="55%" stopColor="var(--accent-teal)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0" />
            </radialGradient>
            <filter id="em-m-particle-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {homeFlowMulti && (
              <linearGradient id="em-m-home-grad" gradientUnits="userSpaceOnUse" x1="220" y1="180" x2="300" y2="100">
                {homeGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {gridFlowMulti && (
              <linearGradient id="em-m-grid-grad" gradientUnits="userSpaceOnUse" x1="180" y1="140" x2="180" y2="100">
                {gridGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {battFlowMulti && (
              <linearGradient id="em-m-batt-grad" gradientUnits="userSpaceOnUse" x1="180" y1="220" x2="144" y2="252">
                {battGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
          </defs>

          <JarvisCoreBackdrop
            cx={180}
            cy={180}
            scale={0.68}
            intensity={jarvisIntensity}
            pvActive={flow.pvActive}
            glowFilterId="em-m-particle-glow"
            auraGradId="em-m-center-glow"
          />

          <RadialFlowTrack
            id="em-m-pv"
            pulse={pulse}
            incoming={true}
            path="M 60 100 C 60 152 108 180 140 180"
            active={flow.pvActive}
            color={flow.pvColor}
            glowFilterId="em-m-particle-glow"
            watts={flow.pv}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-m-grid"
            pulse={pulse}
            incoming={flow.gridImport}
            path="M 180 100 L 180 140"
            active={flow.gridActive}
            reverse={flow.gridExport}
            color={gridFlowColor}
            gradientId={gridFlowMulti ? "em-m-grid-grad" : undefined}
            particleColors={gridParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.grid}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-m-home"
            pulse={pulse}
            incoming={false}
            path="M 300 100 C 300 152 252 180 220 180"
            active={flow.loadActive}
            reverse={true}
            color={homeFlowColor}
            gradientId={homeFlowMulti ? "em-m-home-grad" : undefined}
            particleColors={homeParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.load}
            deadband={deadbandW}
            dashed={flow.loadQualityKind === "derived"}
          />
          <RadialFlowTrack
            id="em-m-batt"
            pulse={pulse}
            incoming={flow.battDischarge}
            path="M 180 220 C 180 236 144 238 144 252"
            active={flow.battActive}
            reverse={flow.battDischarge}
            color={battFlowColor}
            gradientId={battFlowMulti ? "em-m-batt-grad" : undefined}
            particleColors={battParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.batt}
            deadband={deadbandW}
          />

          {/* Top Left: PV Circle (Labels cleanly above circle) */}
          {pulse !== null && (
            <g key={pulse} aria-hidden="true">
              {flow.pvActive && <PulseRing x={60} y={72} radius={25} color={flow.pvColor} phase="source" />}
              {flow.gridActive && <PulseRing x={180} y={72} radius={25} color={gridFlowColor} phase={flow.gridImport ? "source" : "sink"} />}
              {flow.loadActive && <PulseRing x={300} y={72} radius={25} color={homeFlowColor} phase="sink" />}
              {flow.battActive && <PulseRing x={144} y={282} radius={30} color={battFlowColor} phase={flow.battDischarge ? "source" : "sink"} />}
              <PulseRing x={180} y={180} radius={42} color={"var(--accent-teal)"} phase="hub" />
            </g>
          )}

          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Fotovoltaico: ${fmtAbsKw(flow.pv)}`}
            onClick={() => setSelectedNode("pv")}
            onKeyDown={onNodeKey("pv")}
          >
            <rect x="24" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="60" cy="72" r="30" fill="transparent" />
            <text x="60" y="16" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              FV
            </text>
            <text x="60" y="34" textAnchor="middle" fill={flow.pvColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {pvSplit.num} {pvSplit.unit}
            </text>
            <circle cx="60" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.pvColor} strokeWidth="2.2" />
            <g transform="translate(48, 60)" stroke={flow.pvColor} strokeWidth="1.8" fill="none">
              <circle cx="12" cy="12" r="4" fill={flow.pvColor} />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </g>
            <QualityMicroGlyph cx={94} cy={55} kind={flow.pvQualityKind} />
          </g>

          {/* Top Center: Grid Circle */}
          <NodeSourceAura
            cx={180}
            cy={72}
            r={25}
            sources={gridExportSources}
            active={flow.gridExport}
            scale={0.72}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Rete: ${fmtAbsKw(flow.grid)}`}
            onClick={() => setSelectedNode("grid")}
            onKeyDown={onNodeKey("grid")}
          >
            <rect x="144" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="180" cy="72" r="30" fill="transparent" />
            <text x="180" y="16" textAnchor="middle" fill={flow.gridActive ? gridState.color : "var(--text-secondary)"} fontSize="11.5" fontWeight="700">
              {flow.gridExport ? "↑ Rete" : flow.gridImport ? "↓ Rete" : "Rete"}
            </text>
            <text x="180" y="34" textAnchor="middle" fill={flow.gridColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {gridSplit.num} {gridSplit.unit}
            </text>
            <circle cx="180" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.gridColor} strokeWidth="2.2" />
            <g transform="translate(168, 60)" stroke={flow.gridColor} strokeWidth="1.8" fill="none">
              <path d="M12 2v20M7 22l5-16 5 16M5 9h14" />
            </g>
            <QualityMicroGlyph cx={214} cy={55} kind={flow.gridQualityKind} />
          </g>

          {/* Top Right: Home Circle */}
          <NodeSourceAura
            cx={300}
            cy={72}
            r={25}
            sources={homeSources}
            active={flow.loadActive}
            scale={0.72}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Casa: ${fmtAbsKw(flow.load)}`}
            onClick={() => setSelectedNode("home")}
            onKeyDown={onNodeKey("home")}
          >
            <rect x="264" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="300" cy="72" r="30" fill="transparent" />
            <text x="300" y="16" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Casa
            </text>
            <text x="300" y="34" textAnchor="middle" fill={flow.loadColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {homeSplit.num} {homeSplit.unit}
            </text>
            <circle cx="300" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.loadColor} strokeWidth="2.2" />
            <g transform="translate(288, 60)" stroke={flow.loadColor} strokeWidth="1.8" fill="none">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </g>
            <QualityMicroGlyph cx={334} cy={55} kind={flow.loadQualityKind} />
          </g>

          {/* Center Afore Circle */}
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Inverter Afore: ${flow.invStatusLabel}`}
            onClick={() => setSelectedNode("inverter")}
            onKeyDown={onNodeKey("inverter")}
          >
            <circle cx="180" cy="180" r="42" fill="var(--bg-surface)" stroke="var(--accent-teal)" strokeWidth="2.2" />
            <AforeInverterGlyph
              x={162}
              y={146}
              scale={0.76}
              statusColor={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
            />
            <text x="180" y={invTempLabel != null ? "200" : "205"} textAnchor="middle" fill="var(--accent-teal)" fontSize="10.5" fontWeight="700">
              {flow.invStatusLabel}
            </text>
            {invTempLabel != null && (
              <text x="180" y="212" textAnchor="middle" fill="var(--text-muted)" fontSize="9" fontWeight="500" className="em-num-tech">
                {invTempLabel}
              </text>
            )}
          </g>

          {/* Bottom Battery Circle with SOC ring */}
          <NodeSourceAura
            cx={144}
            cy={282}
            r={30}
            sources={battChargeSources}
            active={flow.battCharge}
            scale={0.78}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Batteria: SOC ${fmtPct(flow.soc)}, ${fmtAbsKw(flow.batt)}`}
            onClick={() => setSelectedNode("battery")}
            onKeyDown={onNodeKey("battery")}
          >
            <rect x="108" y="248" width="172" height="70" rx="14" fill="transparent" />
            <circle cx="144" cy="282" r="34" fill="transparent" />
            <circle cx="144" cy="282" r="30" fill="none" stroke="var(--border-subtle)" strokeWidth="4" />
            {flow.soc != null && (
              <circle
                cx="144"
                cy="282"
                r="30"
                fill="none"
                stroke={flow.battColor}
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={`${((socClamped / 100) * 2 * Math.PI * 30).toFixed(1)} ${(2 * Math.PI * 30).toFixed(1)}`}
                transform="rotate(-90 144 282)"
              />
            )}
            <circle cx="144" cy="282" r="24" fill="var(--bg-surface-2)" />
            <text x="144" y="287" textAnchor="middle" fill={flow.battColor} fontSize="12.5" fontWeight="500" className="em-num-tech">
              {flow.soc != null ? `${Math.round(flow.soc)}%` : "N/D"}
            </text>
            <QualityMicroGlyph cx={179} cy={253} kind={flow.battQualityKind} />
            <text x="192" y="278" fill={flow.battColor} fontSize="15" fontWeight="500" className="em-num-tech">
              {battSplit.num} {battSplit.unit}
            </text>
            <text x="192" y="297" fill={battState.color} fontSize="12" fontWeight="600">
              {battState.text}
            </text>
          </g>
        </svg>
      </div>

      {/* Node Detail Drawer (Desktop slide-over, Mobile full-screen overlay) */}
      <EmeraldDetailDrawer
        open={Boolean(activeSpec)}
        title={activeSpec?.title ?? ""}
        subtitle={
          selectedNode === "pv"
            ? "Produzione in tempo reale per falda (Ovest / Est)"
            : selectedNode === "grid"
            ? "Scambio istantaneo e bilancio giornaliero con la rete"
            : selectedNode === "battery"
            ? "Stato dei moduli LFP, potenza DC e ciclo giornaliero"
            : selectedNode === "home"
            ? "Consumo domestico istantaneo e mix delle sorgenti"
            : "Misure elettriche e provenienza campione"
        }
        accentColor={activeSpec?.accent}
        onClose={() => setSelectedNode(null)}
      >
        {selectedNode === "pv" && (
          <PvRoofShowcase telemetry={telemetry} pvTodayKwh={pvTodayKwh} deadbandW={deadbandW} />
        )}
        {selectedNode === "grid" && (
          <GridShowcase
            telemetry={telemetry}
            gridImportKwh={gridImportKwh}
            gridExportKwh={gridExportKwh}
            deadbandW={deadbandW}
          />
        )}
        {selectedNode === "battery" && (
          <BatteryShowcase
            telemetry={telemetry}
            battChargeKwh={battChargeKwh}
            battDischargeKwh={battDischargeKwh}
            deadbandW={deadbandW}
          />
        )}
        {selectedNode === "home" && (
          <HomeShowcase
            telemetry={telemetry}
            loadKwh={loadTodayKwh}
            selfConsumptionPct={selfConsumptionPct}
            selfSufficiencyPct={selfSufficiencyPct}
            homeLoads={homeLoads}
            deadbandW={deadbandW}
          />
        )}
        {activeSpec && (
          <div className="em-node-detail-list">
            {activeSpec.rows.map(([k, v]) => (
              <div key={k} className="em-node-detail-row">
                <span className="em-node-detail-k">{k}</span>
                <strong className="em-node-detail-v mono">{v}</strong>
              </div>
            ))}
          </div>
        )}
      </EmeraldDetailDrawer>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {econOpen && (
              <motion.div
                key="em-econ-backdrop"
                className="ems-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-labelledby="em-econ-modal-title"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) setEconOpen(false);
                }}
              >
                <motion.div
                  className="ems-modal-card em-econ-modal"
                  initial={{ opacity: 0, scale: 0.95, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={springSheet}
                >
                  <div className="em-econ-head" style={{ marginBottom: 16 }}>
                    <div>
                      <h3
                        id="em-econ-modal-title"
                        style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 16 }}
                      >
                        <Coins size={18} style={{ color: "#10f5a0" }} aria-hidden="true" />
                        <span>Bilancio Economico Oggi</span>
                      </h3>
                      <p className="card-sub" style={{ marginTop: 4 }}>
                        Tariffe attive: Acquisto{" "}
                        <strong className="mono">{importEur.toFixed(3).replace(".", ",")} €/kWh</strong> · Immissione{" "}
                        <strong className="mono">{exportEur.toFixed(3).replace(".", ",")} €/kWh</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      aria-label="Chiudi popup Economics"
                      onClick={() => setEconOpen(false)}
                      style={{ padding: "6px 8px" }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="seg-group" style={{ marginBottom: 14 }} role="tablist" aria-label="Periodo bilancio economico">
                    {(
                      [
                        { id: "today", label: "Oggi" },
                        { id: "month", label: "Mese" },
                        { id: "year", label: "Anno" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={econPeriod === p.id}
                        className={`seg-btn ${econPeriod === p.id ? "active" : ""}`}
                        style={{ position: "relative" }}
                        onClick={() => setEconPeriod(p.id)}
                      >
                        {econPeriod === p.id && (
                          <motion.span
                            layoutId="econ-period-pill"
                            className="seg-btn-active-bg"
                            transition={springSnappy}
                            aria-hidden="true"
                          />
                        )}
                        <span style={{ position: "relative", zIndex: 1 }}>{p.label}</span>
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const pData = econPeriod !== "today" ? econSummary?.[econPeriod] : null;
                    const pBenefit = pData ? pData.total_benefit_eur : todaySavingsEur;
                    const pAvoided = pData ? pData.avoided_cost_eur : avoidedCostEur;
                    const pExportRev = pData ? pData.export_revenue_eur : exportRevenueEur;
                    const pGridCost = pData ? pData.grid_cost_eur : gridCostEur;
                    const pSelfKwh = pData ? pData.self_produced_kwh : selfProducedKwh;
                    const pExpKwh = pData ? pData.grid_export_kwh : gridExportKwh;
                    const pImpKwh = pData ? pData.grid_import_kwh : gridImportKwh;
                    const pLabel = econPeriod === "today" ? "oggi" : econPeriod === "month" ? "nel mese" : "nell'anno";
                    return (
                  <div className="em-econ-grid em-econ-grid-2">
                    <div className="em-econ-tile em-econ-hero">
                      <span className="em-econ-k">Risparmio totale {pLabel}</span>
                      <strong className="em-econ-v mono" style={{ color: "#10f5a0" }}>
                        {pBenefit != null ? (
                          <AnimatedNumber value={pBenefit} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pBenefit, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">Beneficio FV + Batteria</small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Spesa evitata (Autoconsumo)</span>
                      <strong className="em-econ-v mono" style={{ color: "var(--accent-teal)" }}>
                        {pAvoided != null ? (
                          <AnimatedNumber value={pAvoided} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pAvoided, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pSelfKwh != null ? `${Number(pSelfKwh).toFixed(2).replace(".", ",")} kWh coperti` : "—"}
                      </small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Ricavo immissione (SSP)</span>
                      <strong className="em-econ-v mono" style={{ color: "#38bdf8" }}>
                        {pExportRev != null ? (
                          <AnimatedNumber value={pExportRev} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pExportRev, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pExpKwh != null ? `${Number(pExpKwh).toFixed(2).replace(".", ",")} kWh immessi` : "—"}
                      </small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Costo prelievo rete</span>
                      <strong className="em-econ-v mono" style={{ color: "#fb7185" }}>
                        {pGridCost != null ? (
                          <AnimatedNumber value={pGridCost} decimals={2} prefix="-" suffix=" €" />
                        ) : (
                          fmtEur(pGridCost, "-")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pImpKwh != null ? `${Number(pImpKwh).toFixed(2).replace(".", ",")} kWh prelevati` : "—"}
                      </small>
                    </div>
                  </div>
                    );
                  })()}

                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border-subtle)" }}>
                    <ActivityRingsCard
                      title="Efficienza energetica oggi"
                      rings={[
                        { label: "Autoconsumo", valuePct: selfConsumptionPct ?? null, color: "var(--pv-color)" },
                        { label: "Autosufficienza", valuePct: selfSufficiencyPct ?? null, color: "var(--accent-teal)" },
                        { label: "SOC Batteria", valuePct: flow.soc ?? null, color: "var(--battery-color)" },
                      ]}
                    />
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
