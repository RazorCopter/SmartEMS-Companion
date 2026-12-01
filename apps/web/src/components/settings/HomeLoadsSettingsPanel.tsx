import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { apiFetch } from "../../lib/api";
import {
  DEFAULT_HOME_APPLIANCES,
  HOME_APPLIANCE_ICONS,
  type HomeApplianceConfig,
} from "../emerald/NodeShowcases";

interface Props {
  isAdmin: boolean;
}

const ICON_ENTRIES = Object.entries(HOME_APPLIANCE_ICONS);

export function HomeLoadsSettingsPanel({ isAdmin }: Props) {
  const qc = useQueryClient();
  const [items, setItems] = useState<HomeApplianceConfig[]>(DEFAULT_HOME_APPLIANCES);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const query = useQuery({
    queryKey: ["settings-home-loads"],
    queryFn: () => apiFetch<{ items: HomeApplianceConfig[]; is_default?: boolean }>("/api/v1/settings/home-loads"),
  });

  useEffect(() => {
    if (query.data?.items) {
      setItems(
        query.data.items.map((it) => ({
          key: it.key,
          label: it.label,
          icon: it.icon || "plug",
          thresholds: [
            Number(it.thresholds?.[0] ?? 100),
            Number(it.thresholds?.[1] ?? 300),
            Number(it.thresholds?.[2] ?? 600),
          ],
          wide: Boolean(it.wide),
          enabled: it.enabled !== false,
        }))
      );
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: (payload: HomeApplianceConfig[]) =>
      apiFetch<{ ok: boolean; items: HomeApplianceConfig[] }>("/api/v1/settings/home-loads", {
        method: "POST",
        body: JSON.stringify({ items: payload }),
      }),
    onSuccess: (res) => {
      qc.setQueryData(["settings-home-loads"], { items: res.items, is_default: false });
      qc.invalidateQueries({ queryKey: ["settings-home-loads"] });
      setFeedback({ ok: true, text: `Salvate ${res.items.length} utenze casa. Il pannello Casa è già aggiornato.` });
    },
    onError: (err) => {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Errore durante il salvataggio delle utenze casa",
      });
    },
  });

  const updateItem = (idx: number, patch: Partial<HomeApplianceConfig>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
    setFeedback(null);
  };

  const updateThreshold = (idx: number, pos: 0 | 1 | 2, val: number) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next: [number, number, number] = [...it.thresholds];
        next[pos] = Math.max(0, Number.isFinite(val) ? Math.round(val) : 0);
        return { ...it, thresholds: next };
      })
    );
    setFeedback(null);
  };

  const moveItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [el] = copy.splice(idx, 1);
      copy.splice(target, 0, el);
      return copy;
    });
    setFeedback(null);
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setFeedback(null);
  };

  const addItem = () => {
    const n = items.length + 1;
    setItems((prev) => [
      ...prev,
      {
        key: `utenza_${n}`,
        label: `Nuova Utenza ${n}`,
        icon: "plug",
        thresholds: [100, 300, 600],
        wide: false,
        enabled: true,
      },
    ]);
    setFeedback(null);
  };

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">Configurazione Utenze Casa (MQTT Home Assistant)</h2>
          <p className="card-sub">
            Personalizza nome, chiave JSON MQTT (es. <code>gstation</code>, <code>luci</code>, <code>forni</code>),
            icona e soglie colore (Giallo / Arancio / Rosso in Watt) mostrate nel Dettaglio Nodo Casa.
          </p>
        </div>
        {isAdmin && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={addItem}>
              <Plus size={14} />
              <span>Aggiungi utenza</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setItems(DEFAULT_HOME_APPLIANCES);
                setFeedback(null);
              }}
            >
              <RotateCcw size={14} />
              <span>Ripristina default</span>
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate(items)}
            >
              <Save size={14} />
              <span>{saveMutation.isPending ? "Salvataggio..." : "Salva utenze"}</span>
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          style={{
            marginBottom: 12,
            padding: "10px 14px",
            borderRadius: 10,
            fontSize: 13,
            border: `1px solid ${feedback.ok ? "rgba(16,185,129,0.4)" : "rgba(244,63,94,0.45)"}`,
            background: feedback.ok ? "rgba(16,185,129,0.1)" : "rgba(244,63,94,0.1)",
            color: feedback.ok ? "#34d399" : "#fb7185",
          }}
        >
          {feedback.text}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th>Attiva</th>
              <th>Nome visualizzato</th>
              <th>Chiave MQTT</th>
              <th>Icona</th>
              <th>Giallo (W)</th>
              <th>Arancio (W)</th>
              <th>Rosso (W)</th>
              <th>Wide</th>
              {isAdmin && <th style={{ textAlign: "right" }}>Azioni</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr key={`${idx}-${item.key}`} style={{ opacity: item.enabled === false ? 0.5 : 1 }}>
                <td>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={item.enabled !== false}
                    onChange={(e) => updateItem(idx, { enabled: e.target.checked })}
                  />
                </td>
                <td>
                  <input
                    type="text"
                    className="input"
                    disabled={!isAdmin}
                    value={item.label}
                    onChange={(e) => updateItem(idx, { label: e.target.value })}
                    style={{ minWidth: 130 }}
                  />
                </td>
                <td>
                  <input
                    type="text"
                    className="input mono"
                    disabled={!isAdmin}
                    value={item.key}
                    onChange={(e) => updateItem(idx, { key: e.target.value })}
                    style={{ minWidth: 120 }}
                  />
                </td>
                <td>
                  <select
                    className="input"
                    disabled={!isAdmin}
                    value={item.icon}
                    onChange={(e) => updateItem(idx, { icon: e.target.value })}
                  >
                    {ICON_ENTRIES.map(([iconKey, meta]) => (
                      <option key={iconKey} value={iconKey}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    className="input mono"
                    disabled={!isAdmin}
                    value={item.thresholds[0]}
                    onChange={(e) => updateThreshold(idx, 0, Number(e.target.value))}
                    style={{ width: 78 }}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    className="input mono"
                    disabled={!isAdmin}
                    value={item.thresholds[1]}
                    onChange={(e) => updateThreshold(idx, 1, Number(e.target.value))}
                    style={{ width: 78 }}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    className="input mono"
                    disabled={!isAdmin}
                    value={item.thresholds[2]}
                    onChange={(e) => updateThreshold(idx, 2, Number(e.target.value))}
                    style={{ width: 78 }}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={Boolean(item.wide)}
                    onChange={(e) => updateItem(idx, { wide: e.target.checked })}
                  />
                </td>
                {isAdmin && (
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      className="btn"
                      title="Sposta su"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, -1)}
                      style={{ padding: "4px 6px", marginRight: 4 }}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn"
                      title="Sposta giù"
                      disabled={idx === items.length - 1}
                      onClick={() => moveItem(idx, 1)}
                      style={{ padding: "4px 6px", marginRight: 4 }}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn"
                      title="Elimina utenza"
                      onClick={() => removeItem(idx)}
                      style={{ padding: "4px 6px", color: "#fb7185" }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
