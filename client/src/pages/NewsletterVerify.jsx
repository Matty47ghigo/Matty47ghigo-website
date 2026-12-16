import React, { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import axios from "axios";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  XCircle,
  Loader2,
  ShoppingBag,
  ArrowRight,
} from "lucide-react";

const GIFT_PRODUCT_LABELS = {
  "consulenza-sviluppo": "Sviluppo Software",
  "consulenza-infra": "Infrastruttura IT",
  "consulenza-gaming": "Gaming Community",
  "consulenza-social-media-manager": "Social Media Manager",
  "consulenza-strategia-contenuti-tendenze": "Strategia Contenuti e Tendenze",
  "consulenza-gestione-profilo-instagram-tiktok": "Gestione Profilo Instagram/TikTok",
};

const NewsletterVerify = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const [status, setStatus] = useState("loading"); // loading, success, error
  const [message, setMessage] = useState("");
  // Regalo scelto nel pop-up newsletter: 'sconto30' (SCONTO30) o 'gratis'
  // (codice CONSULENZA-<PRODOTTO>-<ORE>H, es. CONSULENZA-SVILUPPO-2H;
  // tetto consulenza gratuita: max 2 ore)
  const [gift, setGift] = useState("sconto30");
  const [giftCode, setGiftCode] = useState("SCONTO30");
  const [giftProduct, setGiftProduct] = useState("consulenza-sviluppo");
  const [giftHours, setGiftHours] = useState(1);
  const [codeEmail, setCodeEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeLoading, setCodeLoading] = useState(false);

  useEffect(() => {
    const verify = async () => {
      if (!token) {
        setStatus("code");
        setMessage("Inserisci email e codice di verifica ricevuto via email.");
        return;
      }

      try {
        const res = await axios.get(`/api/newsletter/verify?token=${token}`);
        if (status !== "success") {
          setStatus("success");
          setMessage(res.data.message);
          setGift(res.data.gift === "gratis" ? "gratis" : "sconto30");
          setGiftCode(res.data.giftCode || "SCONTO30");
          setGiftProduct(res.data.giftProduct || "consulenza-sviluppo");
          // Tetto consulenza gratuita: al massimo 2 ore (difesa in più
          // lato client; il server normalizza già a max 2 ore).
          setGiftHours(Math.min(2, Math.max(1, res.data.giftHours || 1)));
        }
      } catch (err) {
        if (status !== "error") {
          setStatus("error");
          setMessage(
            err.response?.data?.message ||
              "Errore durante la verifica della newsletter.",
          );
        }
      }
    };

    if (status === "loading") {
      verify();
    }
  }, [token, status]);

  const applySuccess = (data) => {
    setStatus("success");
    setMessage(data.message);
    setGift(data.gift === "gratis" ? "gratis" : "sconto30");
    setGiftCode(data.giftCode || "SCONTO30");
    setGiftProduct(data.giftProduct || "consulenza-sviluppo");
    setGiftHours(Math.min(2, Math.max(1, data.giftHours || 1)));
  };

  const handleVerifyCode = async (e) => {
    e.preventDefault();
    setCodeLoading(true);
    try {
      const res = await axios.post("/api/newsletter/verify-code", {
        email: codeEmail.trim(),
        code: code.trim(),
      });
      applySuccess(res.data);
    } catch (err) {
      setMessage(err.response?.data?.message || "Codice di verifica non valido.");
      setStatus("code");
    } finally {
      setCodeLoading(false);
    }
  };

  return (
    <div
      className="newsletter-verify-page"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg-black)",
        padding: "1.5rem",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div className="bg-noise" />
      <div className="top-glow" />

      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="card liquid-glass newsletter-verify-card"
        style={{
          width: "100%",
          maxWidth: "500px",
          padding: "4rem 2rem",
          textAlign: "center",
          borderRadius: "2.5rem",
          border: "1px solid rgba(255,255,255,0.1)",
          position: "relative",
          zIndex: 1,
        }}
      >
        {status === "loading" && (
          <div className="flex-col flex-center gap-6">
            <Loader2
              size={48}
              className="animate-spin"
              style={{ color: "var(--accent)" }}
            />
            <h2 className="title" style={{ fontSize: "1.5rem" }}>
              Verifica in corso...
            </h2>
          </div>
        )}

        {status === "success" && (
          <div className="flex-col flex-center">
            <div
              style={{
                width: "80px",
                height: "80px",
                background: "rgba(34,197,94,0.1)",
                borderRadius: "24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#22c55e",
                marginBottom: "2rem",
              }}
            >
              <CheckCircle2 size={40} />
            </div>
            <h2
              className="title newsletter-verify-title"
              style={{ fontSize: "2rem", marginBottom: "1rem" }}
            >
              Evviva! 🎁
            </h2>
            <p
              style={{
                color: "var(--text-muted)",
                marginBottom: "2.5rem",
                lineHeight: 1.6,
              }}
            >
              La tua iscrizione è stata confermata!{" "}
              {gift === "gratis" ? (
                <>
                  Abbiamo inviato la conferma della tua{" "}
                  <b>
                    consulenza gratuita (
                    {GIFT_PRODUCT_LABELS[giftProduct] || "consulenza"}
                    , {giftHours} {giftHours === 1 ? "ora" : "ore"})
                  </b>{" "}
                  al tuo indirizzo email.
                </>
              ) : (
                <>
                  Abbiamo inviato il tuo <b>codice sconto da 30€</b> al tuo
                  indirizzo email.
                </>
              )}
            </p>

            <div
              style={{
                background: "rgba(255,255,255,0.02)",
                padding: "2rem",
                borderRadius: "1.5rem",
                border: "1px solid var(--border-subtle)",
                width: "100%",
                marginBottom: "2rem",
              }}
            >
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "var(--text-dim)",
                  marginBottom: "0.5rem",
                  textTransform: "uppercase",
                  letterSpacing: "1px",
                }}
              >
                Il tuo regalo
              </p>
              <h3
                className="newsletter-gift-code"
                style={{
                  fontSize: gift === "gratis" ? "1.3rem" : "2.5rem",
                  fontWeight: 900,
                  color: "white",
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                }}
              >
                {giftCode}
              </h3>
            </div>

            <p
              style={{
                color: "var(--text-muted)",
                marginBottom: "2rem",
                lineHeight: 1.6,
                fontSize: "0.9rem",
              }}
            >
              {gift === "gratis"
                ? `Aggiungi ${giftHours} ${giftHours === 1 ? "ora" : "ore"} di ${
                    GIFT_PRODUCT_LABELS[giftProduct] || "consulenza"
                  } al carrello e usa il codice: il totale diventa €0. Il codice vale solo per quella consulenza e quelle ore. Poi prenota l'appuntamento su Calendly.`
                : "Usa il codice al checkout per €30 di sconto su qualsiasi servizio o prodotto dello store. Attenzione: lo sconto di 30€ vale solo per il sito e non per le consulenze."}
            </p>

            <Link
              to="/shop"
              className="btn-primary newsletter-verify-cta"
              style={{
                padding: "1rem 2rem",
                width: "100%",
                borderRadius: "50px",
                textDecoration: "none",
              }}
            >
              Vai allo Shop{" "}
              <ShoppingBag size={18} style={{ marginLeft: "0.5rem" }} />
            </Link>
          </div>
        )}

        {(status === "error" || status === "code") && (
          <div className="flex-col flex-center">
            <div
              style={{
                width: "80px",
                height: "80px",
                background: "rgba(239,68,68,0.1)",
                borderRadius: "24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#ef4444",
                marginBottom: "2rem",
              }}
            >
              <XCircle size={40} />
            </div>
            <h2
              className="title"
              style={{ fontSize: "2rem", marginBottom: "1rem" }}
            >
              {status === "code" ? "Verifica newsletter" : "Ops!"}
            </h2>
            <p
              style={{
                color: "var(--text-muted)",
                marginBottom: "2.5rem",
                lineHeight: 1.6,
              }}
            >
              {message}
            </p>
            <form onSubmit={handleVerifyCode} className="flex-col gap-4" style={{ width: "100%", marginBottom: "1.5rem" }}>
              <input
                type="email"
                required
                placeholder="La tua email"
                value={codeEmail}
                onChange={(e) => setCodeEmail(e.target.value)}
                className="input-field"
                style={{ textAlign: "center" }}
              />
              <input
                type="text"
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="Codice di 6 cifre"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
                className="input-field"
                style={{ textAlign: "center", letterSpacing: "4px", fontWeight: 800 }}
              />
              <button type="submit" disabled={codeLoading} className="btn-primary" style={{ padding: "1rem 2rem", width: "100%", borderRadius: "50px" }}>
                {codeLoading ? "Verifica..." : "Verifica e ricevi lo sconto"}
              </button>
            </form>
            <Link
              to="/"
              className="btn-secondary"
              style={{
                padding: "1rem 2rem",
                width: "100%",
                borderRadius: "50px",
                textDecoration: "none",
              }}
            >
              Torna alla Home{" "}
              <ArrowRight size={18} style={{ marginLeft: "0.5rem" }} />
            </Link>
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default NewsletterVerify;
