import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Save } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { configProblem, minuteLabel, w, type WaterHeaterConfig, type WaterHeaterDetail } from "../../lib/waterHeater";
import { Panel } from "../dashboards/instruments";

type NumericKey = "on_surplus_w" | "off_surplus_w" | "soc_on_pct" | "soc_off_pct" | "max_import_w" | "on_delay_min" | "off_delay_min" | "min_on_min" | "min_off_min";

const GROUPS: Array<{ title: string; note: string; fields: Array<{ key: NumericKey; label: string; hint: string; unit: string; min: number; max: number; step: number }> }> = [
  {
    title: "Sole disponibile",
    note: "Quello che resta dopo la casa, contando la carica della batteria e senza contare lo scaldabagno.",
    fields: [
      { key: "on_surplus_w", label: "Accendi da", hint: "Poco sopra la potenza dello scaldabagno: tutto dal sole.", unit: "W", min: 100, max: 10000, step: 50 },
      { key: "off_surplus_w", label: "Spegni sotto", hint: "La differenza con il consumo la mettono batteria o rete.", unit: "W", min: -5000, max: 10000, step: 50 },
      { key: "max_import_w", label: "Taglio per prelievo", hint: "Spegne dopo 1 minuto oltre questo prelievo dalla rete.", unit: "W", min: 0, max: 10000, step: 50 },
    ],
  },
  {
    title: "Precedenza alla batteria",
    note: "Lo scaldabagno parte solo quando la batteria è già carica.",
    fields: [
      { key: "soc_on_pct", label: "Accendi dal", hint: "Carica minima per partire.", unit: "%", min: 0, max: 100, step: 1 },
      { key: "soc_off_pct", label: "Spegni sotto il", hint: "Se la carica scende fin qui, torna prima la batteria.", unit: "%", min: 0, max: 100, step: 1 },
    ],
  },
  {
    title: "Filtro nuvole e protezione relè",
    note: "Evitano accensioni e spegnimenti continui.",
    fields: [
      { key: "on_delay_min", label: "Sole stabile per", hint: "Prima di accendere.", unit: "min", min: 0, max: 120, step: 1 },
      { key: "off_delay_min", label: "Nuvola tollerata", hint: "Prima di spegnere.", unit: "min", min: 0, max: 120, step: 1 },
      { key: "min_on_min", label: "Acceso almeno", hint: "Non vale per batteria, prelievo e orario.", unit: "min", min: 0, max: 240, step: 1 },
      { key: "min_off_min", label: "Spento almeno", hint: "Prima di riaccendere.", unit: "min", min: 0, max: 240, step: 1 },
    ],
  },
];

const toMinute = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

function Field({ label, hint, unit, children }: { label: string; hint: string; unit?: string; children: ReactNode }) {
  return (
    <label className="wh-field">
      <span>{label}</span>
      <span className="wh-field-input">
        {children}
        {unit && <small>{unit}</small>}
      </span>
      <small>{hint}</small>
    </label>
  );
}

export function HeaterSettings({ isAdmin, detail }: { isAdmin: boolean; detail: WaterHeaterDetail | null }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["settings-water-heater"],
    queryFn: () => apiFetch<{ config: WaterHeaterConfig; defaults: WaterHeaterConfig }>("/api/v1/settings/water-heater"),
  });
  const [form, setForm] = useState<WaterHeaterConfig | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (data) setForm((f) => f ?? data.config);
  }, [data]);

  const save = useMutation({
    mutationFn: (config: WaterHeaterConfig) =>
      apiFetch<{ config: WaterHeaterConfig }>("/api/v1/settings/water-heater", { method: "POST", body: JSON.stringify(config) }),
    onSuccess: (res) => {
      qc.setQueryData(["settings-water-heater"], (old: object | undefined) => ({ ...old, config: res.config }));
      setForm(res.config);
      setFeedback({ ok: true, text: "Soglie salvate: attive entro pochi secondi." });
    },
    onError: (err) => setFeedback({ ok: false, text: err instanceof Error ? err.message : "Salvataggio non riuscito" }),
  });

  if (!form || !data) return <Panel title="Soglie e gestione"><p className="dx-note">Caricamento…</p></Panel>;

  const set = (patch: Partial<WaterHeaterConfig>) => {
    setForm({ ...form, ...patch });
    setFeedback(null);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(data.config);
  const problem = configProblem(form);
  const rated = detail?.rated_w ?? null;
  const goesLive = form.mode === "auto" && data.config.mode !== "auto";

  return (
    <Panel
      title="Soglie e gestione"
      sub={isAdmin ? undefined : "sola lettura: serve il ruolo admin"}
      right={isAdmin && (
        <div className="wh-actions">
          <button type="button" className="btn" onClick={() => set({ ...data.defaults, mode: form.mode, topic: form.topic, liters: form.liters })}>
            <RotateCcw size={14} aria-hidden="true" /> Valori iniziali
          </button>
          <button type="button" className="btn primary" disabled={!dirty || Boolean(problem) || save.isPending} onClick={() => save.mutate(form)}>
            <Save size={14} aria-hidden="true" /> {save.isPending ? "Salvataggio…" : "Salva"}
          </button>
        </div>
      )}
    >
      {(problem || feedback) && (
        <p className={`wh-feedback ${problem || !feedback?.ok ? "wh-feedback-err" : ""}`} role={problem || !feedback?.ok ? "alert" : "status"}>
          {problem ?? feedback?.text}
        </p>
      )}
      <fieldset disabled={!isAdmin} className="wh-form">
        <section className="wh-group wh-group-mode">
          <h3>Chi comanda</h3>
          <div className="wh-modes" role="group" aria-label="Modalità">
            {([["shadow", "Solo osservazione", "Calcola e mostra cosa farebbe. L'interruttore non viene toccato."],
              ["auto", "Automatico", "Accende e spegne l'interruttore con le soglie qui sotto."]] as const).map(([mode, label, hint]) => (
              <button key={mode} type="button" aria-pressed={form.mode === mode} className={form.mode === mode ? "active" : ""} onClick={() => set({ mode })}>
                <strong>{label}</strong>
                <small>{hint}</small>
              </button>
            ))}
          </div>
          {goesLive && (
            <p className="wh-feedback wh-feedback-warn">
              Prima di salvare disattiva in Home Assistant l’automazione “Gestione Scaldabagno con Radiazione Solare”, altrimenti comandano in due.
            </p>
          )}
        </section>
        {GROUPS.map((g) => (
          <section key={g.title} className="wh-group">
            <h3>{g.title}</h3>
            <p className="dx-note">{g.note}</p>
            <div className="wh-fields">
              {g.fields.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint} unit={f.unit}>
                  <input
                    type="number" className="input-field mono" min={f.min} max={f.max} step={f.step} value={form[f.key]}
                    onChange={(e) => e.target.value !== "" && set({ [f.key]: Math.max(f.min, Math.min(f.max, Math.round(Number(e.target.value)))) })}
                  />
                </Field>
              ))}
            </div>
            {g.title === "Sole disponibile" && rated != null && (
              <p className="dx-note">
                Consumo misurato: <strong>{w(rated)}</strong>.
                {form.on_surplus_w < rated && " La soglia di accensione è più bassa: una parte arriverà da batteria o rete."}
              </p>
            )}
          </section>
        ))}
        <section className="wh-group">
          <h3>Orario e impianto</h3>
          <p className="dx-note">Fuori dalla fascia resta spento, salvo comando manuale.</p>
          <div className="wh-fields">
            <Field label="Dalle" hint="Inizio della fascia.">
              <input type="time" className="input-field mono" value={minuteLabel(form.start_minute)} onChange={(e) => e.target.value && set({ start_minute: toMinute(e.target.value) })} />
            </Field>
            <Field label="Alle" hint="Fine della fascia.">
              <input type="time" className="input-field mono" value={minuteLabel(Math.min(form.end_minute, 1439))} onChange={(e) => e.target.value && set({ end_minute: toMinute(e.target.value) })} />
            </Field>
            <Field label="Capacità" hint="Facoltativa: serve a stimare i gradi." unit="litri">
              <input type="number" className="input-field mono" min={10} max={1000} value={form.liters ?? ""} placeholder="es. 80"
                onChange={(e) => set({ liters: e.target.value === "" ? null : Math.round(Number(e.target.value)) })} />
            </Field>
          </div>
          <label className="wh-field">
            <span>Interruttore con misuratore (topic MQTT)</span>
            <input type="text" className="input-field mono" list="wh-topics" value={form.topic} placeholder={detail?.topic ?? "trovato da solo in Zigbee2MQTT"} onChange={(e) => set({ topic: e.target.value.trim() })} />
            <datalist id="wh-topics">{detail?.candidates.map((c) => <option key={c} value={c} />)}</datalist>
            <small>Vuoto = lo cerco da solo. {detail?.topic ? `In uso: ${detail.topic}` : "Per ora non l'ho trovato."}</small>
          </label>
        </section>
      </fieldset>
    </Panel>
  );
}
