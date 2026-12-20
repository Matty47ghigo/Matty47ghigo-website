import React, { useEffect, useRef, useState } from "react";
import api from "../utils/api";

// Verifica email con codice: invia, campo codice, reinvio countdown.
const EmailVerification = ({ purpose, email, name = "", completionToken = "", onStateChange }) => {
  const [token, setToken] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [verifiedFor, setVerifiedFor] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const binding = `${purpose}|${String(email || "").trim().toLowerCase()}`;
  const bindingRef = useRef(binding);

  useEffect(() => {
    onStateChange?.({ token: verifiedFor === binding ? token : "", verified: verifiedFor === binding });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, verifiedFor, binding]);

  useEffect(() => {
    if (bindingRef.current !== binding) {
      bindingRef.current = binding;
      setToken(""); setCode(""); setSentTo(""); setVerifiedFor(""); setMessage(""); setError("");
    }
  }, [binding]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = setTimeout(() => setCountdown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const sendCode = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await api.post("/api/auth/email-verification/send", { purpose, email, name, completionToken });
      setToken(res.data.emailVerificationToken || "");
      setSentTo(binding); setVerifiedFor(""); setCode("");
      setCountdown(res.data.resendAfterSeconds || 60);
      setMessage(res.data.message || "Codice email inviato.");
    } catch (err) {
      if (err.response?.data?.retryAfterSeconds) setCountdown(err.response.data.retryAfterSeconds);
      setError(err.response?.data?.message || "Invio codice email non riuscito. Riprova.");
    } finally { setBusy(false); }
  };

  const checkCode = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await api.post("/api/auth/email-verification/check", {
        emailVerificationToken: token, code, completionToken,
      });
      setVerifiedFor(binding);
      setMessage(res.data.message || "Email verificata.");
    } catch (err) {
      setError(err.response?.data?.message || "Verifica codice non riuscita. Riprova.");
    } finally { setBusy(false); }
  };

  const verified = verifiedFor === binding;
  const sent = sentTo === binding && !!token;
  return (
    <div style={{ marginTop: "0.5rem" }}>
      <p style={{ fontSize: "0.7rem", color: "var(--text-dim)", marginBottom: "0.5rem" }}>
        Ti mandiamo un codice via email (valido 5 minuti) per verificare questo indirizzo.
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" onClick={sendCode} disabled={busy || countdown > 0 || !String(email || "").includes("@")}
          className="btn-primary" style={{ padding: "0.6rem 1rem", fontSize: "0.75rem", opacity: busy || countdown > 0 ? 0.6 : 1 }}>
          {countdown > 0 ? `Reinvia tra ${countdown}s` : sent ? "Reinvia codice email" : "Invia codice email"}
        </button>
        {sent && !verified && (
          <>
            <input type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="Codice 6 cifre"
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="input-field" style={{ flex: "1 1 130px" }} aria-label="Codice email di verifica" />
            <button type="button" onClick={checkCode} disabled={busy || code.length !== 6}
              className="btn-primary" style={{ padding: "0.6rem 1rem", fontSize: "0.75rem", opacity: busy || code.length !== 6 ? 0.6 : 1 }}>
              Verifica codice
            </button>
          </>
        )}
        {verified && <span style={{ fontSize: "0.75rem", color: "#4ade80", fontWeight: 700 }}>Email verificata ✓</span>}
      </div>
      {message && !error && <p style={{ fontSize: "0.7rem", color: "#4ade80", marginTop: "0.4rem" }}>{message}</p>}
      {error && <p style={{ fontSize: "0.7rem", color: "#f87171", marginTop: "0.4rem" }}>{error}</p>}
    </div>
  );
};

export default EmailVerification;
