import React, { useState } from "react";
import { RefreshCw, CheckCircle2, AlertCircle } from "lucide-react";

const LABELS = {
  prodottiCategoriePrezzi: "Prodotti, categorie e prezzi Stripe",
  couponScontiPerUtente: "Coupon e sconti per utente",
  ordiniStripe: "Ordini Stripe e stati",
  ordiniPayPal: "Ordini PayPal e stati",
  clientiUtenti: "Clienti Stripe e utenti",
  abbonamentiFatture: "Abbonamenti e fatture",
  ricevuteEmail: "Ricevute e email ordine",
  calendly: "Prenotazioni Calendly",
  newsletter: "Newsletter",
};

const prettyKey = (key) =>
  key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

const renderValue = (value) => {
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  if (value && typeof value === "object")
    return Object.entries(value).map(([k, v]) => `${k}: ${v}`).join(" • ") || "—";
  if (typeof value === "boolean") return value ? "Sì" : "No";
  return String(value ?? "—");
};

export default function AdminSync() {
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");

  const syncAll = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/sync-all", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Errore sincronizzazione");
      setReport(data);
    } catch (e) {
      setError(e.message || "Errore sincronizzazione");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: "2rem", maxWidth: 980 }}>
      <h1 style={{ fontSize: "1.75rem", fontWeight: 700, marginBottom: "0.5rem" }}>
        Sincronizza tutto
      </h1>
      <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", lineHeight: 1.6 }}>
        Allinea dashboard, shop e servizi esterni: prodotti, categorie e prezzi Stripe,
        coupon con regola 1 volta per utente registrato, ordini Stripe/PayPal e stati,
        clienti e utenti, abbonamenti, fatture, ricevute email, prenotazioni Calendly
        (se il token è configurato) e newsletter. Niente duplicati e ordini storici intatti:
        vengono aggiornati solo stati e collegamenti mancanti. Le sessioni Stripe pagate senza
        ordine sul sito vengono importate se reali (marcate come importate da Stripe) oppure
        classificate nel report se prove a 0 € o duplicati, senza reinviare ricevute vecchie.
      </p>

      <button
        onClick={syncAll}
        disabled={loading}
        style={{
          display: "inline-flex", alignItems: "center", gap: "0.6rem",
          padding: "0.9rem 1.6rem", borderRadius: "100px", border: "none",
          background: "var(--accent)", color: "white", fontWeight: 800,
          cursor: loading ? "wait" : "pointer", opacity: loading ? 0.7 : 1,
        }}
      >
        <RefreshCw size={18} style={loading ? { animation: "spin 1s linear infinite" } : undefined} />
        {loading ? "Sincronizzazione in corso…" : "Sincronizza tutto"}
      </button>
      <style>{"@keyframes spin { to { transform: rotate(360deg); } }"}</style>

      {error && (
        <div style={{ marginTop: "1.25rem", padding: "1rem", borderRadius: "1rem", background: "rgba(239,68,68,0.1)", border: "1px solid #ef4444", color: "#ef4444", display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <AlertCircle size={20} /> {error}
        </div>
      )}

      {report && (
        <div style={{ marginTop: "1.5rem", display: "grid", gap: "1rem" }}>
          <div style={{
            padding: "1rem", borderRadius: "1rem",
            background: report.success ? "rgba(34,197,94,0.1)" : "rgba(245,158,11,0.1)",
            border: `1px solid ${report.success ? "#22c55e" : "#f59e0b"}`,
            color: report.success ? "#22c55e" : "#f59e0b",
            display: "flex", gap: "0.5rem", alignItems: "center", fontWeight: 700,
          }}>
            {report.success ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
            {report.message}
          </div>

          {Object.entries(report.sections || {}).map(([name, section]) => (
            <section key={name} style={{ background: "rgba(255,255,255,0.02)", border: "1px solid var(--border-subtle)", borderRadius: "1rem", padding: "1.25rem" }}>
              <h2 style={{ fontSize: "1.05rem", marginBottom: "0.75rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                {section.ok ? <CheckCircle2 size={18} color="#22c55e" /> : <AlertCircle size={18} color="#ef4444" />}
                {LABELS[name] || prettyKey(name)}
              </h2>
              <div style={{ display: "grid", gap: "0.35rem", fontSize: "0.9rem", color: "var(--text-muted)" }}>
                {Object.entries(section)
                  .filter(([k]) => k !== "ok")
                  .map(([k, v]) => (
                    <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
                      <span>{prettyKey(k)}</span>
                      <strong style={{ color: "white", textAlign: "right" }}>{renderValue(v)}</strong>
                    </div>
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
