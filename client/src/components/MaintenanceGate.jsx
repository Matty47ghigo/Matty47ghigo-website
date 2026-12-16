import React, { useEffect, useState } from "react";
import axios from "axios";
import { useLocation } from "react-router-dom";

// Pagina manutenzione: quando attiva, visitatori e clienti vedono
// solo questa schermata. Chi lavora sul sito clicca Entra, mette il
// codice staff e naviga normalmente (cookie bypass temporaneo).
// Login/callback restano raggiungibili per far entrare lo staff.
const MaintenanceGate = ({ children }) => {
  const location = useLocation();
  const [state, setState] = useState(null); // { enabled, message, canBypass }
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    axios
      .get("/api/maintenance/status", { withCredentials: true })
      .then((res) => {
        if (!cancelled) setState(res.data);
      })
      .catch(() => {
        if (!cancelled) setState({ enabled: false, canBypass: true });
      });
    return () => {
      cancelled = true;
    };
  }, [location.pathname]);

  if (!state || !state.enabled || state.canBypass) return children;
  if (["/login", "/callback"].includes(location.pathname)) return children;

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
