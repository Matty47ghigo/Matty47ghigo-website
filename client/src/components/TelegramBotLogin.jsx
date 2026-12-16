import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Send } from "lucide-react";

// Login Telegram tramite bot: token monouso, l'utente apre il bot,
// preme Avvia e poi condivide il numero (obbligatorio) col pulsante
// Condividi numero. Qui in polling aspettiamo e completiamo.
// onResult(data) riceve la stessa risposta del login widget:
// { message: "2FA_REQUIRED", userId, tempId } oppure { user }.
const TelegramBotLogin = ({ onResult, onError, label = "Telegram", fullWidth = false, linkMode = false }) => {
  const [waiting, setWaiting] = useState(null); // { token, deepLink, expiresAt }
  const [step, setStep] = useState("start"); // start | share-contact
  const [starting, setStarting] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const pollRef = useRef(null);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => stopPolling, []);

  useEffect(() => {
    if (!waiting) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.round((new Date(waiting.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        stopPolling();
        setWaiting(null);
        onError?.("Accesso Telegram scaduto. Premi di nuovo il pulsante Telegram.");
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const startPolling = (token) => {
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const res = await axios.post(
          "/api/auth/telegram/bot/poll",
          { token, ...(linkMode ? { link: true } : {}) },
          { withCredentials: true },
        );
        if (res.data.status === "confirmed") {
          stopPolling();
          setWaiting(null);
          onResult?.(res.data);
        } else if (res.data.step) {
          setStep(res.data.step);
        }
      } catch (err) {
        const status = err.response?.status;
        if (status === 404 || status === 410 || status === 409 || status === 403) {
          stopPolling();
          setWaiting(null);
          onError?.(err.response?.data?.message || "Accesso Telegram scaduto. Riprova.");
        }
        // Errori temporanei di rete: continua il polling fino a scadenza.
      }
    }, 2500);
  };

  const start = async () => {
    setStarting(true);
    onError?.("");
    try {
      const res = await axios.post("/api/auth/telegram/bot/start", {}, { withCredentials: true });
      setStep("start");
      setWaiting(res.data);
      startPolling(res.data.token);
    } catch (err) {
      onError?.(err.response?.data?.message || "Accesso Telegram non disponibile. Riprova.");
    } finally {
      setStarting(false);
    }
  };

  const cancel = () => {
    stopPolling();
    setWaiting(null);
  };

  if (waiting) {
    const minutes = Math.floor(secondsLeft / 60);
    const seconds = String(secondsLeft % 60).padStart(2, "0");
    return (
      <div
        style={{
          width: "100%",
          border: "1px solid rgba(0, 136, 204, 0.35)",
          background: "linear-gradient(135deg, rgba(0, 136, 204, 0.12), rgba(0, 170, 238, 0.05))",
          borderRadius: "0.75rem",
          padding: "1rem",
          textAlign: "center",
        }}
      >
        <p style={{ fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.75rem" }}>
          {step === "share-contact" ? (
            <>Ora premi <strong>Condividi numero</strong> sul bot: il numero è obbligatorio per entrare con Telegram</>
          ) : (
            <>1) Apri Telegram e premi <strong>Avvia</strong> sul bot<br />2) Premi <strong>Condividi numero</strong>: è obbligatorio per entrare con Telegram</>
          )}
        </p>
        <a
          href={waiting.deepLink}
          target="_blank"
          rel="noreferrer"
          className="btn-social"
          style={{
            width: "100%",
            justifyContent: "center",
            textDecoration: "none",
            borderColor: "rgba(0, 136, 204, 0.4)",
          }}
        >
          <Send size={16} style={{ color: "#0088cc" }} /> Apri il bot su Telegram
        </a>
        <p style={{ fontSize: "0.7rem", color: "var(--text-dim)", marginTop: "0.75rem" }}>
          {step === "share-contact"
            ? "In attesa del numero… senza condividerlo l'accesso Telegram non si completa. Puoi usare email, telefono e password, o Google."
            : "In attesa… dopo Avvia il bot ti chiederà il numero."}
          {" "}Scade tra {minutes}:{seconds}
        </p>
        <button
          type="button"
          onClick={cancel}
          style={{
            background: "none",
            border: "none",
            color: "var(--text-dim)",
            fontSize: "0.7rem",
            cursor: "pointer",
            textDecoration: "underline",
            marginTop: "0.5rem",
          }}
        >
          Annulla
        </button>
      </div>
    );
  }

  return (
    <div style={{ width: fullWidth ? "100%" : undefined, textAlign: "center" }}>
      <button
        type="button"
        onClick={start}
        disabled={starting}
        className="btn-social"
        style={{
          width: "100%",
          justifyContent: "center",
          borderColor: "rgba(0, 136, 204, 0.2)",
          background:
            "linear-gradient(135deg, rgba(0, 136, 204, 0.1), rgba(0, 170, 238, 0.05))",
        }}
      >
        <Send size={16} style={{ color: "#0088cc" }} /> {starting ? "Preparazione…" : label}
      </button>
    </div>
  );
};

export default TelegramBotLogin;
