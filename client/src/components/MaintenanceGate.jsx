import React, { useEffect, useState } from "react";
import axios from "axios";
import { useLocation } from "react-router-dom";

// Pagina manutenzione: quando attiva, visitatori e clienti vedono
// solo questa schermata. Chi lavora sul sito clicca Entra, mette il
// codice staff e naviga normalmente (cookie bypass temporaneo).
// Login/callback restano raggiungibili per far entrare lo staff.
// Finche' la manutenzione resta attiva, chi e' entrato (codice o
// staff loggato) vede SEMPRE un banner fisso "Sito in manutenzione"
// su tutte le pagine, anche dopo un nuovo login: sparisce solo
// quando la manutenzione viene disattivata.
const MaintenanceGate = ({ children }) => {
  const location = useLocation();
  const [state, setState] = useState(null); // { enabled, message, canBypass }
  const [showCode, setShowCode] = useState(false);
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
          if (!cancelled) setState((prev) => prev || { enabled: false, canBypass: true });
        });
    };
    load();
    // Ricontrollo periodico: se la manutenzione viene attivata o
    // disattivata mentre navighi, banner/pagina si aggiornano.
    const timer = setInterval(load, 30000);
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
      <span>🛠️ Sito in manutenzione{state.canBypass ? " — stai navigando con accesso staff, i visitatori vedono la pagina di manutenzione" : ""}</span>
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

  if (!state || !state.enabled) return children;
  if (state.canBypass) return withBanner(children);
  if (["/login", "/callback"].includes(location.pathname)) return withBanner(children);

  const verify = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await axios.post("/api/maintenance/verify", { code }, { withCredentials: true });
      window.location.reload();
    } catch (err) {
      setError(err.response?.data?.message || "Codice sbagliato.");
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

        {!showCode ? (
          <button
            type="button"
            onClick={() => setShowCode(true)}
            className="btn-primary"
            style={{ marginTop: "2rem", width: "100%", justifyContent: "center" }}
          >
            Entra
          </button>
        ) : (
          <form onSubmit={verify} style={{ marginTop: "2rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <label style={{ fontSize: "0.8rem", color: "#a1a1aa" }}>
              Codice di accesso staff
            </label>
            <input
              type="password"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              className="input-field"
              style={{ textAlign: "center" }}
              placeholder="Codice"
            />
            {error && <p style={{ color: "#f87171", fontSize: "0.8rem" }}>{error}</p>}
            <button type="submit" disabled={loading || !code} className="btn-primary" style={{ justifyContent: "center" }}>
              {loading ? "Verifica…" : "Entra nel sito"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default MaintenanceGate;
