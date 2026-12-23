import { version as companionVersion } from "../../../package.json";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import {
  Activity,
  BarChart3,
  BatteryCharging,
  Bell,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileText,
  Flame,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import type { AuthUser } from "../../lib/api";

export interface ShellSystemStatus {
  grid_batt_skew_ms?: number | null;
  components?: Record<string, { status: string; recorded_at?: string | null; detail?: Record<string, unknown> }>;
}

export interface AppShellProps {
  user: AuthUser;
  system: ShellSystemStatus | null;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  onLogout: () => void;
}
import { useTheme } from "../../theme/useTheme";
import { springSnappy } from "../../lib/motionPresets";
import { espModeLabel } from "./espModeLabel";
import { StatusIsland } from "./StatusIsland";

const NAV_GROUPS = [
  {
    group: "Monitoraggio",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard },
      { to: "/storico", label: "Storico", icon: History },
      { to: "/decisioni", label: "Decisioni", icon: Activity },
      { to: "/scaldabagno", label: "Scaldabagno", icon: Flame },
    ],
  },
  {
    group: "Analisi",
    items: [
      { to: "/analisi", label: "Analisi", icon: BarChart3 },
      { to: "/batteria", label: "Batteria", icon: BatteryCharging },
      { to: "/report", label: "Report", icon: FileText },
    ],
  },
  {
    group: "Sistema",
    items: [
      { to: "/ems", label: "Impostazioni EMS", icon: Cpu },
      { to: "/notifiche", label: "Notifiche", icon: Bell },
      { to: "/impostazioni", label: "Impostazioni", icon: Settings },
    ],
  },
];

const FLAT_NAV = NAV_GROUPS.flatMap((g) => g.items);

function statusLabel(status?: string): string {
  if (status === "online") return "Online";
  if (status === "degraded") return "Avviso";
  if (status === "offline") return "Offline";
  return "N/D";
}

function dotClass(status?: string): string {
  if (status === "online") return "dot online";
  if (status === "degraded") return "dot degraded";
  if (status === "offline") return "dot offline";
  return "dot";
}

export function EmeraldAppShell({ user, system, theme, onToggleTheme, onLogout }: AppShellProps) {
  const ctxTheme = useTheme();
  const activeScheme = theme ?? ctxTheme.resolvedScheme;
  const handleToggleScheme = onToggleTheme ?? ctxTheme.toggleColorScheme;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSystemDrawerOpen, setMobileSystemDrawerOpen] = useState(false);

  const finder = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const matches = FLAT_NAV.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));

  function openFinder() {
    setQuery("");
    finder.current?.showModal();
    search.current?.focus();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      event.preventDefault();
      openFinder();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const comps = system?.components ?? {};
  const espStatus = comps.esp32?.status;
  const mqttStatus = comps.mqtt?.status;
  const haStatus = comps.home_assistant?.status;
  const skewMs = typeof system?.grid_batt_skew_ms === "number" ? system.grid_batt_skew_ms : null;
  const espDetail = (comps.esp32?.detail ?? {}) as Record<string, unknown>;
  const rssiDbm = typeof espDetail.rssi_dbm === "number" ? espDetail.rssi_dbm : null;
  const mqttReconnects = typeof espDetail.mqtt_reconnect_count === "number" ? espDetail.mqtt_reconnect_count : null;
  const anyOffline = Object.values(comps).some((c) => c?.status === "offline");

  return (
    <div
      className={`em-shell ${collapsed ? "em-shell-collapsed" : ""}`}
      data-ui-template="emerald"
    >
      <a href="#main-content" className="skip-link">
        Salta al contenuto principale
      </a>

      {/* DESKTOP SIDEBAR (~240 px, prominent logo, grouped nav, connections + SHADOW footer) */}
      <aside className="em-sidebar" aria-label="Menu principale Emerald Control">
        <div className="em-sidebar-top">
          <div className="em-brand">
            <div className="em-brand-left">
              <div className="em-brand-mark" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <circle cx="17" cy="6" r="3" fill="#F7C948" />
                  <path d="M3 18h14l3-7H6l-3 7z" stroke="#34D6A0" strokeWidth="1.9" strokeLinejoin="round" />
                  <path d="M10 11l-2 7M14 11l-2 7" stroke="#34D6A0" strokeWidth="1.6" />
                </svg>
              </div>
              {!collapsed && (
                <div>
                  <div className="em-brand-title">Afore EMS</div>
                  <div className="em-brand-sub">Companion</div>
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn em-collapse-btn"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? "Espandi menu laterale" : "Comprimi menu laterale"}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
          </div>

          <button type="button" className="em-find" onClick={openFinder} aria-label="Cerca pagina" aria-keyshortcuts="Control+k Meta+k">
            <Search size={16} />
            {!collapsed && <>Cerca pagina <kbd>Ctrl K</kbd></>}
          </button>
          <nav className="em-nav" aria-label="Destinazioni principali">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.group} className="em-nav-group">
                {!collapsed && <div className="em-nav-group-label">{grp.group}</div>}
                {grp.items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === "/"}
                    className={({ isActive }) => `em-nav-item ${isActive ? "active" : ""}`}
                    title={label}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="em-nav-active-pill"
                            className="em-nav-active-bg"
                            transition={springSnappy}
                            aria-hidden="true"
                          />
                        )}
                        <Icon size={18} aria-hidden="true" style={{ position: "relative", zIndex: 1 }} />
                        {!collapsed && <span style={{ position: "relative", zIndex: 1 }}>{label}</span>}
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
        </div>

        <div className="em-sidebar-footer">
          {!collapsed && (
            <>
              <div className="em-conn-section">
                <div className="em-conn-row">
                  <span className="conn-left">
                    <span className={dotClass(espStatus)} aria-hidden="true" />
                    <span>ESP32</span>
                  </span>
                  <span className="em-conn-meta">{statusLabel(espStatus)}</span>
                </div>
                <div className="em-conn-row">
                  <span className="conn-left">
                    <span className={dotClass(mqttStatus)} aria-hidden="true" />
                    <span>MQTT</span>
                  </span>
                  <span className="em-conn-meta">{mqttStatus === "online" ? "Connesso" : statusLabel(mqttStatus)}</span>
                </div>
                <div className="em-conn-row">
                  <span className="conn-left">
                    <span className={dotClass(haStatus)} aria-hidden="true" />
                    <span>Home Assistant</span>
                  </span>
                  <span className="em-conn-meta">{statusLabel(haStatus)}</span>
                </div>
                <div className="em-conn-row" title="Differenza temporale tra misura Rete e Batteria (grid_batt_skew_ms)">
                  <span className="conn-left">
                    <span
                      className={dotClass(
                        skewMs == null ? undefined : skewMs <= 250 ? "online" : skewMs <= 1000 ? "degraded" : "offline",
                      )}
                      aria-hidden="true"
                    />
                    <span>Latenza EMS</span>
                  </span>
                  <span className="em-conn-meta mono">{skewMs != null ? `${skewMs} ms` : "N/D"}</span>
                </div>
              </div>

              <div className="em-shadow-box" role="note">
                <div className="em-shadow-box-title">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>COMPANION · GESTIONE EMS</span>
                </div>
                <div className="em-shadow-box-sub">Monitoraggio, storico e controllo parametri</div>
              </div>
            </>
          )}

          <div className="em-sidebar-actions">
            <button
              type="button"
              className="btn em-side-btn"
              onClick={handleToggleScheme}
              aria-label="Cambia tema chiaro/scuro"
            >
              {activeScheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
              {!collapsed && <span>{activeScheme === "dark" ? "Chiaro" : "Scuro"}</span>}
            </button>
            <button
              type="button"
              className="btn em-side-btn-icon"
              onClick={onLogout}
              aria-label={`Esci (${user.username})`}
              title={`Esci (${user.username} · ${user.role})`}
            >
              <LogOut size={14} />
            </button>
            {!collapsed && <span className="em-version-tag">v{companionVersion}</span>}
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <dialog ref={finder} className="em-finder" aria-label="Cerca pagina"
        onClick={(event) => { if (event.target === event.currentTarget) finder.current?.close(); }}>
        <div>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (matches.length) {
              finder.current?.close();
              navigate(matches[0].to);
            }
          }}>
            <Search size={20} />
            <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)}
              placeholder="Cerca una pagina…" aria-label="Nome pagina" />
            <button type="button" className="btn" aria-label="Chiudi ricerca" onClick={() => finder.current?.close()}><X size={18} /></button>
          </form>
          {matches.map(({ label, to, icon: Icon }) => (
            <NavLink key={to} to={to} className="em-nav-item" onClick={() => finder.current?.close()}>
              <Icon size={18} /> {label}
            </NavLink>
          ))}
          {!matches.length && <p role="status">Nessuna pagina trovata</p>}
        </div>
      </dialog>
      <div className="em-main-wrap">
        {/* Compact Emerald Mobile Header with Stato Impianto Drawer trigger */}
        <header className="em-mobile-header">
          <div className="em-mobile-header-left">
            <button
              type="button"
              className="btn em-icon-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Apri menu navigazione"
            >
              <Menu size={18} />
            </button>
            <div>
              <div className="em-mobile-title">Afore EMS</div>
              <div className="em-mobile-sub">Emerald Control</div>
            </div>
          </div>
          <div className="em-mobile-header-right">
            <StatusIsland
              espStatus={espStatus}
              mqttStatus={mqttStatus}
              haStatus={haStatus}
              skewMs={skewMs}
              rssiDbm={rssiDbm}
              mqttReconnects={mqttReconnects}
              anyOffline={anyOffline}
            />
            <button
              type="button"
              className="btn em-mobile-sys-btn"
              onClick={() => setMobileSystemDrawerOpen(true)}
              aria-label="Apri stato impianto"
            >
              <Server size={14} />
              <span>Impianto</span>
            </button>
          </div>
        </header>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="mobile-drawer-backdrop" onClick={() => setMobileMenuOpen(false)}>
            <div className="mobile-drawer em-mobile-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Menu Emerald">
              <div className="em-mobile-drawer-head">
                <div>
                  <strong>Afore EMS · {user.username}</strong>
                  <div className="em-version-tag">Emerald Control v{companionVersion}</div>
                </div>
                <button type="button" className="btn em-icon-btn" onClick={() => setMobileMenuOpen(false)} aria-label="Chiudi menu">
                  <X size={16} />
                </button>
              </div>
              <nav className="em-nav">
                {FLAT_NAV.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === "/"}
                    className={({ isActive }) => `em-nav-item ${isActive ? "active" : ""}`}
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Icon size={18} />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </nav>
              <div className="em-mobile-drawer-actions">
                <button type="button" className="btn" onClick={handleToggleScheme}>
                  {activeScheme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                  <span>Tema {activeScheme === "dark" ? "Chiaro" : "Scuro"}</span>
                </button>
                <button type="button" className="btn" onClick={onLogout}>
                  <LogOut size={15} />
                  <span>Esci ({user.role})</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Stato Impianto Drawer (full-height on small viewports) */}
        {mobileSystemDrawerOpen && (
          <div className="em-drawer-backdrop" onClick={() => setMobileSystemDrawerOpen(false)}>
            <aside
              className="em-drawer-panel"
              role="dialog"
              aria-modal="true"
              aria-label="Stato impianto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="em-drawer-head">
                <div>
                  <h3 className="em-drawer-title">Stato impianto</h3>
                  <p className="em-drawer-sub">Connettività ESP32, MQTT, HA e sicurezza</p>
                </div>
                <button
                  type="button"
                  className="btn em-drawer-close"
                  onClick={() => setMobileSystemDrawerOpen(false)}
                  aria-label="Chiudi stato impianto"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="em-drawer-body">
                <div className="em-node-detail-list">
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">Stato generale</span>
                    <strong className="em-node-detail-v">{anyOffline || Object.values(comps).some((c) => c.status === "degraded") ? "Attenzione" : [espStatus, mqttStatus, haStatus].every((s) => s === "online") ? "Operativo" : "N/D"}</strong>
                  </div>
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">ESP32</span>
                    <strong className="em-node-detail-v">{statusLabel(espStatus)}</strong>
                  </div>
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">MQTT</span>
                    <strong className="em-node-detail-v">{mqttStatus === "online" ? "Connesso" : statusLabel(mqttStatus)}</strong>
                  </div>
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">Home Assistant</span>
                    <strong className="em-node-detail-v">{statusLabel(haStatus)}</strong>
                  </div>
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">Modalità</span>
                    <strong className="em-node-detail-v">{espModeLabel({ recorded_at: comps.aux1?.recorded_at ?? null, detail: comps.aux1?.detail ?? {} })}</strong>
                  </div>
                  <div className="em-node-detail-row">
                    <span className="em-node-detail-k">AUX1</span>
                    <strong className="em-node-detail-v">{String(comps.aux1?.detail?.aux1 ?? "N/D")}</strong>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        )}

        <main id="main-content" className="em-main" tabIndex={-1}>
          <Outlet />
        </main>

        {/* Mobile Bottom Nav */}
        <nav className="mobile-bottom-nav em-bottom-nav" aria-label="Navigazione rapida Emerald mobile">
          <NavLink to="/" end className={({ isActive }) => `mobile-bottom-item ${isActive ? "active" : ""}`}>
            <LayoutDashboard size={17} />
            <span>Live</span>
          </NavLink>
          <NavLink to="/storico" className={({ isActive }) => `mobile-bottom-item ${isActive ? "active" : ""}`}>
            <History size={17} />
            <span>Storico</span>
          </NavLink>
          <NavLink to="/decisioni" className={({ isActive }) => `mobile-bottom-item ${isActive ? "active" : ""}`}>
            <Activity size={17} />
            <span>Decisioni</span>
          </NavLink>
          <NavLink to="/ems" className={({ isActive }) => `mobile-bottom-item ${isActive ? "active" : ""}`}>
            <Cpu size={17} />
            <span>EMS</span>
          </NavLink>
          <button type="button" className="mobile-bottom-item" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={17} />
            <span>Altro</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
