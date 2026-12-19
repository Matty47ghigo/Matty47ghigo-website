import React, { useEffect, useState } from "react";
import axios from "axios";
import { useLocation } from "react-router-dom";

// Pagina manutenzione INTERA: quando attiva, TUTTI vedono solo
// questa schermata, senza sito, menu o dashboard dietro. Nessun
// bypass automatico: neanche proprietario/admin/personale loggato,
// neanche /login o /callback, neanche un browser gia' entrato in
// una attivazione precedente.
// Unico accesso: password di manutenzione su questa pagina. Solo
// dopo la password giusta quel browser entra (sessione breve).
// Finche' la manutenzione resta attiva, chi e' entrato con la
// password vede SEMPRE un banner fisso "Sito in manutenzione" su
// tutte le pagine: sparisce solo quando viene disattivata.
const MaintenanceGate = ({ children }) => {
  const location = useLocation();
  const [state, setState] = useState(null); // { enabled, message, canBypass }
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [disabling, setDisabling] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      axios
        .get("/api/maintenance/status", { withCredentials: true })
        .then((res) => {
          if (!cancelled) setState(res.data);
        })
        .catch(() => {
          // Errore di rete: tieni lo stato precedente. Al primo
          // caricamento resta la schermata di attesa, mai il sito
          // senza sapere se la manutenzione e' attiva.
          if (!cancelled) setState((prev) => prev);
        });
    };
    load();
    // Ricontrollo periodico: se la manutenzione viene attivata o
    // disattivata mentre navighi, banner/pagina si aggiornano.
    const timer = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [location.pathname]);

  const disableMaintenance = async () => {
    setDisabling(true);
    try {
      await axios.put("/api/admin/maintenance", { enabled: false }, { withCredentials: true });
      setState((prev) => ({ ...prev, enabled: false }));
    } catch {
      // Se non riesce, lo stato si riallinea al prossimo controllo.
    } finally {
      setDisabling(false);
    }
  };

  // Banner fisso finche' la manutenzione e' attiva.
  const banner = state?.enabled ? (
    <div
      role="alert"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 10000,
        background: "#f59e0b",
        color: "#111827",
        fontWeight: 800,
        fontSize: "0.85rem",
        textAlign: "center",
        padding: "0.65rem 1rem",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "1rem",
        flexWrap: "wrap",
        boxShadow: "0 2px 12px rgba(0,0,0,0.35)",
      }}
    >
      <span>🛠️ Sito in manutenzione — sei entrato con la password, tutti gli altri vedono solo la pagina di manutenzione</span>
      {state.canManage && (
        <button
          type="button"
          onClick={disableMaintenance}
          disabled={disabling}
          style={{
            background: "#111827",
            color: "#fff",
            border: "none",
            borderRadius: "0.5rem",
            padding: "0.35rem 0.8rem",
            fontWeight: 700,
            fontSize: "0.75rem",
            cursor: "pointer",
          }}
        >
          {disabling ? "Disattivazione…" : "Disattiva manutenzione"}
        </button>
      )}
    </div>
  ) : null;

  const withBanner = (content) => (
    <>
      {banner}
      <div style={{ paddingTop: banner ? "3rem" : 0 }}>{content}</div>
    </>
  );

  // Stato non ancora noto: schermata neutra, il sito non si vede.
  if (!state) {
    return (
      <div style={{ minHeight: "100vh", background: "#05070d" }} aria-busy="true" />
    );
  }
  if (!state.enabled) return children;
  if (state.canBypass) return withBanner(children);

  const verify = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await axios.post("/api/maintenance/verify", { code }, { withCredentials: true });
      window.location.reload();
    } catch (err) {
      setError(err.response?.data?.message || "Password sbagliata.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#05070d",
        color: "#fff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1.5rem",
        textAlign: "center",
      }}
    >
      <div style={{ maxWidth: "420px", width: "100%" }}>
        <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>🛠️</div>
        <h1 style={{ fontSize: "1.6rem", fontWeight: 800, marginBottom: "0.75rem" }}>
          Sito in manutenzione
        </h1>
        <p style={{ color: "#a1a1aa", fontSize: "0.95rem", lineHeight: 1.6 }}>
          {state.message || "Stiamo facendo manutenzione per migliorare il sito. Riprova tra poco."}
        </p>
        <p style={{ marginTop: "1rem", fontSize: "0.9rem" }}>
          <a href="https://status.matty47ghigo-studios.it" target="_blank" rel="noreferrer" style={{ color: "#38bdf8", fontWeight: 700 }}>
            Stato servizi
          </a>
        </p>

        <form onSubmit={verify} style={{ marginTop: "2rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <label style={{ fontSize: "0.8rem", color: "#a1a1aa" }}>
            Password di manutenzione
          </label>
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
            autoComplete="current-password"
            className="input-field"
            style={{ textAlign: "center" }}
            placeholder="Password"
          />
          {error && <p style={{ color: "#f87171", fontSize: "0.8rem" }}>{error}</p>}
          <button type="submit" disabled={loading || !code} className="btn-primary" style={{ justifyContent: "center" }}>
            {loading ? "Verifica…" : "Entra"}
          </button>
          <p style={{ color: "#71717a", fontSize: "0.75rem", lineHeight: 1.5 }}>
            La password fa solo entrare nel sito. La manutenzione si
            disattiva solo da admin loggato nella Dashboard.
          </p>
        </form>
      </div>
    </div>
  );
};

export default MaintenanceGate;
