import React, { useEffect, useRef, useState } from "react";
import api from "../utils/api";

// Verifica SMS del numero (TopSMS): invia codice, campo codice,
// reinvio con countdown. Se la verifica non e' ancora attiva sul
// server (chiave non configurata) non mostra nulla e il salvataggio
// numero continua come prima: onStateChange({ enabled:false }).
// Quando e' attiva, onStateChange riporta token+numero verificato;
// se numero/email cambiano dopo, la verifica si azzera.
const PhoneVerification = ({ purpose, phone, email = "", completionToken = "", onStateChange }) => {
  const [enabled, setEnabled] = useState(null);
  const [token, setToken] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [verifiedFor, setVerifiedFor] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const binding = `${purpose}|${String(email || "").trim().toLowerCase()}|${String(phone || "").replace(/[\s().-]/g, "")}`;
  const bindingRef = useRef(binding);

  useEffect(() => {
    let alive = true;
    api.get("/api/auth/phone-verification/status")
      .then((res) => { if (alive) setEnabled(!!res.data?.enabled); })
      .catch(() => { if (alive) setEnabled(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    onStateChange?.({
      enabled: enabled === true,
      token: verifiedFor === binding ? token : "",
      verified: verifiedFor === binding,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, token, verifiedFor, binding]);

  // Numero/email cambiati dopo invio o verifica: si ricomincia.
  useEffect(() => {
    if (bindingRef.current !== binding) {
      bindingRef.current = binding;
      setToken("");
      setCode("");
      setSentTo("");
      setVerifiedFor("");
      setMessage("");
      setError("");
    }
  }, [binding]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  if (enabled !== true) return null;

  const sendCode = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await api.post("/api/auth/phone-verification/send", { purpose, phone, email, completionToken });
      setToken(res.data.phoneVerificationToken || "");
      setSentTo(binding);
      setVerifiedFor("");
      setCode("");
      setCountdown(res.data.resendAfterSeconds || 60);
      setMessage(res.data.message || "Codice SMS inviato.");
    } catch (err) {
      const retry = err.response?.data?.retryAfterSeconds;
      if (retry) setCountdown(retry);
      setError(err.response?.data?.message || "Invio codice SMS non riuscito. Riprova.");
    } finally {
      setBusy(false);
    }
  };

  const checkCode = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await api.post("/api/auth/phone-verification/check", {
        phoneVerificationToken: token,
        code,
        completionToken,
      });
      setVerifiedFor(binding);
      setMessage(res.data.message || "Numero verificato.");
    } catch (err) {
      setError(err.response?.data?.message || "Verifica codice non riuscita. Riprova.");
    } finally {
      setBusy(false);
    }
  };

  const verified = verifiedFor === binding;
  const sent = sentTo === binding && !!token;

  return (
    <div style={{ marginTop: "0.5rem" }}>
      <p style={{ fontSize: "0.7rem", color: "var(--text-dim)", marginBottom: "0.5rem" }}>
        Per collegare questo numero ti mandiamo un codice SMS di
        verifica (valido 5 minuti).
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <button
          type="button"
          onClick={sendCode}
          disabled={busy || countdown > 0 || !String(phone || "").trim()}
          className="btn-primary"
          style={{ padding: "0.6rem 1rem", fontSize: "0.75rem", opacity: busy || countdown > 0 ? 0.6 : 1 }}
        >
          {countdown > 0 ? `Reinvia tra ${countdown}s` : sent ? "Reinvia codice SMS" : "Invia codice SMS"}
        </button>
        {sent && !verified && (
          <>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="Codice 6 cifre"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="input-field"
              style={{ flex: "1 1 130px" }}
              aria-label="Codice SMS di verifica"
            />
            <button
              type="button"
              onClick={checkCode}
              disabled={busy || code.length !== 6}
              className="btn-primary"
              style={{ padding: "0.6rem 1rem", fontSize: "0.75rem", opacity: busy || code.length !== 6 ? 0.6 : 1 }}
            >
              Verifica codice
            </button>
          </>
        )}
        {verified && (
          <span style={{ fontSize: "0.75rem", color: "#4ade80", fontWeight: 700 }}>
            Numero verificato ✓
          </span>
        )}
      </div>
      {message && !error && (
        <p style={{ fontSize: "0.7rem", color: "#4ade80", marginTop: "0.4rem" }}>{message}</p>
      )}
      {error && (
        <p style={{ fontSize: "0.7rem", color: "#f87171", marginTop: "0.4rem" }}>{error}</p>
      )}
    </div>
  );
};

export default PhoneVerification;
