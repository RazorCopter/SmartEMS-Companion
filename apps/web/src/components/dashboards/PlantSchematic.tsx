import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Activity, BatteryMedium, CloudSun, Cpu, Flame, Home, Server, Sun, ToggleRight, UtilityPole, type LucideIcon } from "lucide-react";
import { heaterOf } from "../../lib/waterHeater";
import type { DashboardViewModels } from "../../viewmodels/dashboardViewModel";
import { AforeInverterGlyph } from "../emerald/AforeInverterGlyph";
import type { DerivedEnergyFlow } from "../shared/energyFlowModel";
import type { DashboardContext } from "./dashboardContext";
import { Bar, ChargeCells, KeyRow, ND, Readout, fmtValue, useElementWidth, withUnit } from "./instruments";
import { EspModule, auxText, fogText, subsystemState, wifiDbm } from "./panels";

const PV = "var(--pv-color)";
const HOME = "var(--home-color)";
const BATTERY = "var(--battery-color)";
const GRID = "var(--grid-color)";
const DATA = "var(--accent-teal)";
const IDLE = "var(--missing-grey)";
const HEAT = "var(--heat-color)";
const HEIGHT = 790;
/** Top of the bottom row and of the boxes on the load side. */
const ROW = 570;
const HOUSE_Y = 85;
const GRID_Y = 224;
const HEATER_Y = 366;
const AUX_Y = 511;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function Box({ x, y, w, h, title, icon: Icon, color, children }: Rect & { title: string; icon?: LucideIcon; color: string; children: ReactNode }) {
  return (
    <section className="dx-box" style={{ left: x, top: y, width: w, height: h, borderColor: color }} aria-label={title}>
      <h3 style={{ color }}>
        {Icon && <Icon size={17} aria-hidden="true" />}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Wire({ d, active, reverse, color, width = 3 }: { d: string; active: boolean; reverse?: boolean; color: string; width?: number }) {
  if (!active) return <path d={d} className="dx-wire-idle" />;
  return (
    <>
      <path d={d} fill="none" stroke={color} strokeOpacity=".28" strokeWidth={width + 5} />
      <path d={d} fill="none" stroke={color} strokeWidth={width} className={reverse ? "dx-flow dx-flow-rev" : "dx-flow"} />
    </>
  );
}

function Breaker({ x, y, vertical, closed = true, color = "var(--text-primary)" }: { x: number; y: number; vertical?: boolean; closed?: boolean; color?: string }) {
  return (
    <g transform={vertical ? `rotate(90 ${x} ${y})` : undefined}>
      <rect x={x - 16} y={y - 9} width="32" height="18" fill="var(--bg-surface)" />
      <circle cx={x - 12} cy={y} r="3.5" fill={color} />
      <circle cx={x + 12} cy={y} r="3.5" fill={color} />
      <path d={`M${x - 12} ${y}L${closed ? x + 12 : x + 8} ${closed ? y : y - 14}`} stroke={color} strokeWidth="2.5" />
    </g>
  );
}

function Tag({ x, y, color, center, children }: { x: number; y: number; color?: string; center?: boolean; children: ReactNode }) {
  return (
    <span className="dx-tag" style={{ left: x, top: y, color, transform: center ? "translateX(-50%)" : undefined }}>
      {children}
    </span>
  );
}

function Meta({ children }: { children: ReactNode[] }) {
  return (
    <p className="dx-meta">
      {children.map((c, i) => <span key={i}>{c}</span>)}
    </p>
  );
}

/** What the drawing needs, derived once for the wide and the narrow version. */
function readPlant(vm: DashboardViewModels, context: DashboardContext, flow: DerivedEnergyFlow) {
  const tel = context.flowTelemetry;
  const { pv, load, grid, batt } = flow;
  const live = Boolean(tel) && !flow.isStale;
  const pv1 = tel?.pv1_w ?? null;
  const pv2 = tel?.pv2_w ?? null;
  const strings = (pv1 ?? 0) + (pv2 ?? 0);
  // Positive = DC side feeding the house side; negative = battery charging from AC.
  const dc = pv != null && batt != null ? pv - batt : null;
  const measuredAc = (vm.telemetry as { inverter_w?: number | null } | null)?.inverter_w;
  const ac = typeof measuredAc === "number" ? measuredAc : load != null && grid != null ? load - grid : null;
  const losses = dc != null && ac != null && dc >= ac && ac >= 0 ? dc - ac : null;
  const discharging = flow.battDischarge && -(batt ?? 0) > (pv ?? 0);
  return {
    tel,
    live,
    pv1,
    pv2,
    share: (w: number | null) => (w != null && strings > 20 ? `${Math.round((w / strings) * 100)}% del sole` : "fermo"),
    pv1Active: live && (pv1 ?? 0) > 10,
    pv2Active: live && (pv2 ?? 0) > 10,
    dc,
    ac,
    acActive: live && Math.abs(ac ?? 0) > 20,
    acReverse: (ac ?? 0) < 0,
    losses,
    efficiency: losses != null && dc != null && ac != null && dc > 100 ? (ac / dc) * 100 : null,
    busColor: discharging ? BATTERY : flow.pvActive ? PV : GRID,
    homeColor: flow.gridImport && (grid ?? 0) > Math.abs(ac ?? 0) ? GRID : discharging ? BATTERY : flow.pvActive ? PV : GRID,
    chargeColor: flow.pvActive && (pv ?? 0) >= (grid ?? 0) ? PV : GRID,
    aux: auxText(context),
    heater: heaterOf(vm),
    command: context.confirmedW ?? vm.decision.simulatedW,
    reserve: (vm.raw.decision?.effective_soc_min ?? vm.raw.config?.soc_min ?? null) as number | null,
    gridState: grid == null ? ND : flow.gridImport ? "prelievo" : flow.gridExport ? "immissione" : "equilibrio",
    battState: batt == null ? ND : flow.battCharge ? "in carica" : flow.battDischarge ? "in scarica" : "ferma",
    stateColor: !tel || flow.isStale ? IDLE : tel.fault ? "var(--fault-red)" : BATTERY,
  };
}

interface Props {
  vm: DashboardViewModels;
  context: DashboardContext;
  flow: DerivedEnergyFlow;
  loadPeak: number | null;
  pvPeak: number | null;
}

/** Single-line diagram of the plant with every live reading placed where it is measured. */
export function PlantSchematic(props: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>(1262);
  return (
    <div ref={ref} className={`dx-schematic ${props.flow.isStale ? "dx-stale" : ""}`}>
      {width >= 940 ? <WideSchematic {...props} width={Math.min(width, 1500)} /> : <NarrowSchematic {...props} width={Math.min(width, 460)} />}
    </div>
  );
}

function WideSchematic({ vm, context, flow, loadPeak, pvPeak, width: W }: Props & { width: number }) {
  const p = readPlant(vm, context, flow);
  const { tel } = p;
  const { kpis, system } = vm;
  const ha = vm.decision.haInputs;
  const comps = system.components;
  const peak = Math.max(pvPeak ?? 0, 1000);

  // Boxes keep their size and the conductors between them take up the slack.
  const tight = W < 1080;
  const src = tight ? 184 : 210;
  const loadW = tight ? 204 : 222;
  const gap = (W - src - 130 - 190 - loadW) / 510;
  const mppt = src + 180 * gap;
  const bus = mppt + 130 + 70 * gap;
  const inv = bus + 70 * gap;
  const acBus = inv + 190 + 110 * gap;
  const loads = W - loadW;
  const battW = tight ? 256 : W < 1180 ? 270 : 300;
  const battX = bus - battW + 45;
  const espX = battX + battW + 30;
  const espW = Math.max(226, Math.min(250, loads - espX - 34));
  const dcSwitch = src + 90 * gap;
  const acSwitch = (acBus + loads) / 2 + 3;
  const modbus = inv + 95;

  return (
    <div className="dx-sheet" style={{ width: W, height: HEIGHT }}>
      <svg width={W} height={HEIGHT} viewBox={`0 0 ${W} ${HEIGHT}`} role="img" aria-label={`Schema unifilare. Fotovoltaico ${withUnit(flow.pv, "W")}, batteria ${withUnit(flow.batt, "W")} ${p.battState}, casa ${withUnit(flow.load, "W")}, rete ${withUnit(flow.grid, "W")} ${p.gridState}, scaldabagno ${withUnit(p.heater.watts, "W")} ${p.heater.title}, relè AUX1 ${p.aux}.`}>
        <rect x={mppt - 18} y="2" width={inv + 190 + 18 - (mppt - 18)} height="362" rx="12" fill={DATA} fillOpacity=".03" stroke={DATA} strokeOpacity=".5" strokeDasharray="7 6" />
        <Wire d={`M${src} 85H${mppt}`} active={p.pv1Active} color={PV} />
        <Wire d={`M${src} 255H${mppt}`} active={p.pv2Active} color={PV} />
        <Wire d={`M${mppt + 130} 85H${bus}V170`} active={p.pv1Active} color={PV} />
        <Wire d={`M${mppt + 130} 255H${bus}`} active={p.pv2Active} color={PV} />
        <Wire d={`M${bus} 255V170`} active={p.live && (p.dc ?? 0) > 20 && (p.pv2Active || flow.battDischarge)} color={p.busColor} />
        <Wire d={`M${bus} 170H${inv}`} active={p.live && Math.abs(p.dc ?? 0) > 20} reverse={(p.dc ?? 0) < 0} color={(p.dc ?? 0) < 0 ? GRID : p.busColor} width={4} />
        <Wire d={`M${bus} 255V${ROW}`} active={flow.battActive} reverse={flow.battDischarge} color={flow.battDischarge ? BATTERY : p.chargeColor} width={4} />
        <Wire d={`M${inv + 190} 170H${acBus}`} active={p.acActive} reverse={p.acReverse} color={p.acReverse ? GRID : p.busColor} />
        <Wire d={`M${acBus} 170V${HOUSE_Y}H${loads}`} active={flow.loadActive} color={p.homeColor} />
        <Wire d={`M${loads} ${GRID_Y}H${acBus}V170`} active={flow.gridActive} reverse={flow.gridExport} color={GRID} />
        <Wire d={`M${acBus} ${GRID_Y}V${HEATER_Y}H${loads}`} active={p.live && p.heater.heating} color={HEAT} />
        <Wire d={`M${acBus} ${HEATER_Y}V${AUX_Y}H${loads}`} active={p.aux === "acceso"} color={HOME} />
        <path d={`M${modbus} 345V${ROW}`} className="dx-data" />
        <path d={`M${espX + espW} 690H${loads}`} className="dx-data" />
        {[[dcSwitch, 85], [dcSwitch, 255], [acSwitch, HOUSE_Y], [acSwitch, GRID_Y]].map(([x, y]) => <Breaker key={`${x}-${y}`} x={x} y={y} />)}
        <Breaker x={bus} y={470} vertical />
        <Breaker x={acSwitch} y={HEATER_Y} closed={p.heater.on === true} color={p.heater.on ? undefined : IDLE} />
        <Breaker x={acSwitch} y={AUX_Y} closed={p.aux === "acceso"} color={p.aux === "acceso" ? undefined : IDLE} />
        {[[bus, 170], [bus, 255], [acBus, 170], [acBus, GRID_Y], [acBus, HEATER_Y]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="5" fill="var(--text-secondary)" />)}
      </svg>

      <Box x={0} y={20} w={src} h={130} title="Stringa PV1" icon={Sun} color={PV}>
        <Readout value={p.pv1} unit="W" color={PV} size={25} />
        <Meta>{[withUnit(tel?.pv1_v, "V"), withUnit(tel?.pv1_a, "A", 2)]}</Meta>
        <Bar pct={((p.pv1 ?? 0) / peak) * 100} color={PV} height={6} />
      </Box>
      <Box x={0} y={190} w={src} h={130} title="Stringa PV2" icon={Sun} color={PV}>
        <Readout value={p.pv2} unit="W" color={PV} size={25} />
        <Meta>{[withUnit(tel?.pv2_v, "V"), withUnit(tel?.pv2_a, "A", 2)]}</Meta>
        <Bar pct={((p.pv2 ?? 0) / peak) * 100} color={PV} height={6} />
      </Box>
      <Box x={mppt} y={40} w={130} h={90} title="MPPT 1" icon={Activity} color={PV}>
        <Readout value={p.pv1} unit="W" color={PV} size={18} />
        <Meta>{[p.pv1 == null ? ND : p.share(p.pv1)]}</Meta>
      </Box>
      <Box x={mppt} y={210} w={130} h={90} title="MPPT 2" icon={Activity} color={PV}>
        <Readout value={p.pv2} unit="W" color={PV} size={18} />
        <Meta>{[p.pv2 == null ? ND : p.share(p.pv2)]}</Meta>
      </Box>
      <Box x={inv} y={20} w={190} h={325} title="Inverter Afore" icon={Cpu} color={DATA}>
        <svg viewBox="0 0 48 54" className="dx-inverter" aria-hidden="true">
          <AforeInverterGlyph x={0} y={0} statusColor={p.stateColor} />
        </svg>
        <dl className="dx-rows">
          <KeyRow label="Stato" color={p.stateColor}>{flow.invStatusLabel.toLowerCase()}</KeyRow>
          <KeyRow label="Temperatura">{withUnit(tel?.temp_c, "°C", 1)}</KeyRow>
          <KeyRow label="Lato DC">{withUnit(p.dc, "W")}</KeyRow>
          <KeyRow label="Lato AC">{withUnit(p.ac, "W")}</KeyRow>
          <KeyRow label="Perdite">{withUnit(p.live ? p.losses : null, "W")}</KeyRow>
          <KeyRow label="Resa">{withUnit(p.live ? p.efficiency : null, "%", 1)}</KeyRow>
        </dl>
      </Box>
      <Box x={loads} y={20} w={loadW} h={130} title="Casa" icon={Home} color={HOME}>
        <Readout value={flow.load} unit="W" color={HOME} size={25} />
        <Meta>{[`oggi ${withUnit(kpis.loadKwh, "kWh", 2)}`, `max ${fmtValue(loadPeak)}`]}</Meta>
        <Bar pct={((flow.load ?? 0) / Math.max(loadPeak ?? 0, 500)) * 100} color={HOME} height={6} />
      </Box>
      <Box x={loads} y={162} w={loadW} h={124} title="Rete" icon={UtilityPole} color={GRID}>
        <Readout value={flow.grid} unit="W" color={GRID} size={25} signed />
        <Meta>{[withUnit(tel?.grid_v, "V", 1), withUnit(tel?.hz, "Hz", 2)]}</Meta>
        <Meta>{[`presi ${fmtValue(kpis.gridImportKwh, 2)}`, `ceduti ${fmtValue(kpis.gridExportKwh, 2)}`]}</Meta>
      </Box>
      <Box x={loads} y={298} w={loadW} h={136} title="Scaldabagno" icon={Flame} color={HEAT}>
        <Readout value={p.heater.watts} unit="W" color={HEAT} size={25} />
        <Meta>{[withUnit(p.heater.volts, "V"), withUnit(p.heater.amps, "A", 2), `${fmtValue(p.heater.todayKwh, 1)} kWh`]}</Meta>
        <Link to="/scaldabagno" className="dx-link dx-box-link" title={p.heater.reason}>{p.heater.title}</Link>
      </Box>
      <Box x={loads} y={446} w={loadW} h={112} title="Relè AUX1" icon={ToggleRight} color={p.aux === "acceso" ? HOME : "var(--text-secondary)"}>
        <span className="dx-readout" style={{ fontSize: 20, color: p.aux === "acceso" ? BATTERY : "var(--text-secondary)" }}>
          {p.aux === "acceso" ? "Chiuso" : p.aux === "spento" ? "Aperto" : ND}
        </span>
        <Link to="/impostazioni" className="dx-button">Comanda il relè</Link>
      </Box>
      <Box x={0} y={ROW} w={battX - 30} h={214} title={tight ? "Meteo" : "Temperature e meteo"} icon={CloudSun} color="var(--text-secondary)">
        <dl className="dx-rows">
          <KeyRow label="Esterno">{withUnit(ha?.tempC, "°C", 1)}</KeyRow>
          <KeyRow label="Irraggiamento">{withUnit(ha?.radiationWm2, "W/m²")}</KeyRow>
          <KeyRow label="FV oggi">{withUnit(ha?.forecastTodayKwh, "kWh", 1)}</KeyRow>
          <KeyRow label="FV domani">{withUnit(ha?.forecastTomorrowKwh, "kWh", 1)}</KeyRow>
          <KeyRow label="Nebbia" color={ha?.fog ? "var(--safety-amber)" : undefined}>{tight && ha?.fog != null ? (ha.fog ? "presente" : "assente") : fogText(ha)}</KeyRow>
        </dl>
      </Box>
      <Box x={battX} y={ROW} w={battW} h={214} title="Batteria" icon={BatteryMedium} color={BATTERY}>
        <div className="dx-box-pair">
          <Readout value={flow.soc} unit="%" color={BATTERY} size={34} />
          <Readout value={flow.batt} unit="W" color={BATTERY} size={20} signed />
        </div>
        <ChargeCells pct={flow.soc} reservePct={p.reserve} />
        <Meta>{[withUnit(tel?.battery_v, "V", 1), withUnit(tel?.battery_a != null ? Math.abs(tel.battery_a) : null, "A", 1), p.battState]}</Meta>
        <Meta>{[`entrati ${fmtValue(kpis.batteryChargeKwh, 2)}`, `usciti ${withUnit(kpis.batteryDischargeKwh, "kWh", 2)}`]}</Meta>
        <Meta>{[`riserva ${withUnit(p.reserve, "%")}`, `obiettivo ${withUnit(vm.plan?.targetPct, "%")}`]}</Meta>
      </Box>
      <section className="dx-box dx-box-esp" style={{ left: espX, top: ROW, width: espW, height: 214, borderColor: DATA }} aria-label="ESP32 EMS">
        <EspModule vm={vm} context={context} />
        <div>
          <h3 style={{ color: DATA }}>ESP32 EMS</h3>
          <span className="dx-kicker">{context.confirmedW != null ? "Comando" : "Simulato"}</span>
          <Readout value={p.command} unit="W" color={DATA} size={20} signed />
          <dl className="dx-rows dx-rows-plain">
            <KeyRow label="CPU">{withUnit(system.resources.esp32?.cpu_pct, "%")}</KeyRow>
            <KeyRow label="RAM">{withUnit(system.resources.esp32?.heap_used_pct, "%")}</KeyRow>
            <KeyRow label="WiFi">{withUnit(wifiDbm(vm), "dBm")}</KeyRow>
          </dl>
        </div>
      </section>
      <Box x={loads} y={ROW + 8} w={loadW} h={206} title="Companion" icon={Server} color={DATA}>
        <dl className="dx-rows">
          <SubsystemRow label="MQTT" status={comps.mqtt?.status} online="connesso" />
          <SubsystemRow label="Home Assistant" status={comps.home_assistant?.status} />
          <SubsystemRow label="Ora di rete" status={comps.ntp?.status} online="allineata" />
          <KeyRow label="Database">{withUnit(system.resources.database?.db_size_mb, "MB")}</KeyRow>
          <KeyRow label="Copertura">{withUnit(vm.coverage.pct, "%", 1)}</KeyRow>
        </dl>
      </Box>

      <Tag x={src + 8} y={58} color={PV}>DC 1</Tag>
      <Tag x={src + 8} y={228} color={PV}>DC 2</Tag>
      <Tag x={bus + 14} y={416} color={flow.battActive ? (flow.battDischarge ? BATTERY : p.chargeColor) : undefined}>{withUnit(flow.batt != null ? Math.abs(flow.batt) : null, "W")}</Tag>
      <Tag x={modbus + 12} y={450} color={DATA}>RS485 Modbus</Tag>
      {loads - espX - espW > 60 && <Tag x={(espX + espW + loads) / 2} y={663} color={DATA} center>MQTT</Tag>}
      <Tag x={acBus} y={290} center>AC 230 V</Tag>
      <Tag x={mppt - 4} y={336} color={DATA}>Inverter ibrido</Tag>
    </div>
  );
}

function SubsystemRow({ label, status, online }: { label: string; status?: string; online?: string }) {
  const state = subsystemState(status, online);
  return <KeyRow label={label} color={state.color}>{state.text}</KeyRow>;
}

function NarrowSchematic({ vm, context, flow, loadPeak, width: W }: Props & { width: number }) {
  const p = readPlant(vm, context, flow);
  const { tel } = p;
  const col = (W - 14) / 2;
  const right = W - col;
  const leftWire = col / 2;
  const rightWire = right + col / 2;
  // House and battery leave a corridor in the middle, where the grid line runs.
  const lane = (W - 34) / 2;
  const mid = W / 2;
  return (
    <div className="dx-sheet dx-sheet-narrow" style={{ width: W, height: 638 }}>
      <svg width={W} height={638} viewBox={`0 0 ${W} 638`} role="img" aria-label={`Schema unifilare. Fotovoltaico ${withUnit(flow.pv, "W")}, batteria ${withUnit(flow.batt, "W")} ${p.battState}, casa ${withUnit(flow.load, "W")}, rete ${withUnit(flow.grid, "W")} ${p.gridState}.`}>
        <Wire d={`M${leftWire} 96V130`} active={p.pv1Active} color={PV} />
        <Wire d={`M${rightWire} 96V130`} active={p.pv2Active} color={PV} />
        <Wire d={`M${leftWire} 254V296`} active={flow.battActive} reverse={flow.battDischarge} color={flow.battDischarge ? BATTERY : p.chargeColor} />
        <Wire d={`M${rightWire} 254V296`} active={flow.loadActive} color={p.homeColor} />
        <Wire d={`M${mid} 254V424H${right + 24}V436`} active={flow.gridActive} reverse={flow.gridImport} color={GRID} />
        <Wire d={`M${W - 12} 412V424H${W - 5}V545H${W - 24}V552`} active={p.live && p.heater.heating} color={HEAT} />
        <path d={`M${leftWire} 412V436`} className="dx-data" />
        <Breaker x={leftWire} y={275} vertical />
        <Breaker x={rightWire} y={275} vertical />
        <Breaker x={mid} y={350} vertical />
      </svg>
      <Box x={0} y={0} w={col} h={96} title="Stringa PV1" icon={Sun} color={PV}>
        <Readout value={p.pv1} unit="W" color={PV} size={20} />
        <Meta>{[withUnit(tel?.pv1_v, "V"), withUnit(tel?.pv1_a, "A", 2)]}</Meta>
      </Box>
      <Box x={right} y={0} w={col} h={96} title="Stringa PV2" icon={Sun} color={PV}>
        <Readout value={p.pv2} unit="W" color={PV} size={20} />
        <Meta>{[withUnit(tel?.pv2_v, "V"), withUnit(tel?.pv2_a, "A", 2)]}</Meta>
      </Box>
      <section className="dx-box dx-box-inverter" style={{ left: 0, top: 130, width: W, height: 124, borderColor: DATA }} aria-label="Inverter Afore">
        <svg viewBox="0 0 48 54" aria-hidden="true">
          <AforeInverterGlyph x={0} y={0} statusColor={p.stateColor} />
        </svg>
        <div>
          <h3 style={{ color: DATA }}>Inverter Afore</h3>
          <Readout value={flow.pv} unit="W" color={PV} size={22} />
          <Meta>{[flow.invStatusLabel.toLowerCase(), withUnit(tel?.temp_c, "°C", 1)]}</Meta>
          <Meta>{[`perdite ${withUnit(p.live ? p.losses : null, "W")}`]}</Meta>
        </div>
      </section>
      <Box x={0} y={296} w={lane} h={116} title={`Batteria ${withUnit(flow.soc, "%")}`} icon={BatteryMedium} color={BATTERY}>
        <Readout value={flow.batt} unit="W" color={BATTERY} size={20} signed />
        <ChargeCells pct={flow.soc} reservePct={p.reserve} count={14} />
        <Meta>{[withUnit(tel?.battery_v, "V", 1), withUnit(tel?.battery_a != null ? Math.abs(tel.battery_a) : null, "A", 1)]}</Meta>
      </Box>
      <Box x={W - lane} y={296} w={lane} h={116} title="Casa" icon={Home} color={HOME}>
        <Readout value={flow.load} unit="W" color={HOME} size={20} />
        <Bar pct={((flow.load ?? 0) / Math.max(loadPeak ?? 0, 500)) * 100} color={HOME} />
        <Meta>{[`${withUnit(vm.kpis.loadKwh, "kWh", 2)} oggi`]}</Meta>
      </Box>
      <Box x={0} y={436} w={col} h={96} title="ESP32 EMS" icon={Cpu} color={DATA}>
        <Readout value={p.command} unit="W" color={DATA} size={20} signed />
        <Meta>{[vm.decision.effectiveStrategyLabel]}</Meta>
      </Box>
      <Box x={right} y={436} w={col} h={96} title="Rete" icon={UtilityPole} color={GRID}>
        <Readout value={flow.grid} unit="W" color={GRID} size={20} signed />
        <Meta>{[withUnit(tel?.grid_v, "V"), p.gridState]}</Meta>
      </Box>
      <Box x={0} y={552} w={W} h={82} title="Scaldabagno" icon={Flame} color={HEAT}>
        <div className="dx-box-pair">
          <Readout value={p.heater.watts} unit="W" color={HEAT} size={20} />
          <Link to="/scaldabagno" className="dx-link dx-box-link">{p.heater.title}</Link>
        </div>
      </Box>
    </div>
  );
}
