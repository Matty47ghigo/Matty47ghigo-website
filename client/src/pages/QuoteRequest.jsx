import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import api from "../utils/api";

// Collaborazione IdentitAI: check gratuito promesso nel Reel,
// selezionabile solo fino al 30 aprile 2027 (fine giornata Europe/Rome).
const IDENTITAI_CHECK_VALUE = "check-instagram-identitai";
const IDENTITAI_CHECK_LABEL =
  "Check profilo Instagram — collaborazione IdentitAI (valido fino al 30 aprile 2027)";
const IDENTITAI_CHECK_EXPIRES_AT = Date.UTC(2027, 3, 30, 21, 59, 59, 999);

const PROJECT_TYPES = [
  { value: "sito-web", label: "Sito web" },
  { value: "ecommerce", label: "E-commerce / Shop online" },
  { value: "bot-automazioni", label: "Bot e automazioni" },
  { value: "consulenza", label: "Consulenza" },
  { value: "social", label: "Social media" },
  ...(Date.now() <= IDENTITAI_CHECK_EXPIRES_AT
    ? [{ value: IDENTITAI_CHECK_VALUE, label: IDENTITAI_CHECK_LABEL }]
    : []),
  { value: "altro", label: "Altro" },
];

const BUDGETS = ["", "Fino a 300€", "300–800€", "800–2.000€", "Oltre 2.000€", "Da definire"];

export default function QuoteRequest() {
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    projectType: "sito-web",
    description: "",
    budget: "",
    website: "", // honeypot antispam, invisibile
    privacyConsent: false,
  });
  const [status, setStatus] = useState("idle"); // idle | sending | sent | error
  const [error, setError] = useState("");

  const update = (field) => (e) => {
    const value = field === "privacyConsent" ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus("sending");
    setError("");
    try {
      await api.post("/api/quotes", form);
      setStatus("sent");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setStatus("error");
      setError(
        err.response?.data?.message ||
          "Invio non riuscito. Controlla la connessione e riprova tra qualche minuto."
      );
    }
  };

  return (
    <main
      style={{
        minHeight: "100vh",
        backgroundColor: "#000000",
        padding: "6.5rem 1rem 4rem",
      }}
    >
      <div style={{ maxWidth: "680px", margin: "0 auto" }}>
        <Link
          to="/"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
            color: "var(--text-muted)",
            textDecoration: "none",
            fontSize: "0.9rem",
            fontWeight: 600,
            marginBottom: "2rem",
          }}
        >
          <ArrowLeft size={16} /> Torna alla home
        </Link>

        <h1
          className="title"
          style={{ fontSize: "clamp(2.2rem, 8vw, 3.5rem)", lineHeight: 1.05, marginBottom: "1rem" }}
        >
          Chiedi un <span className="text-gradient">preventivo</span>
        </h1>
        <p style={{ color: "var(--text-muted)", fontSize: "1.05rem", lineHeight: 1.7, marginBottom: "2.5rem" }}>
          Raccontaci il tuo progetto in due minuti. <b style={{ color: "white" }}>Nessun login richiesto</b>:
          ti rispondiamo via email con tempi, costi e prossimi passi.
        </p>

        {status === "sent" ? (
          <div
            className="card"
            style={{
              padding: "2.5rem 2rem",
              textAlign: "center",
              border: "1px solid rgba(0,229,255,0.35)",
              borderRadius: "1.5rem",
              background: "rgba(0,229,255,0.04)",
            }}
          >
            <CheckCircle2 size={52} color="#00e5ff" style={{ margin: "0 auto 1rem" }} />
            <h2 style={{ fontSize: "1.6rem", marginBottom: "0.75rem" }}>Richiesta inviata!</h2>
            <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.75rem" }}>
              Grazie {form.name.split(" ")[0]}: abbiamo ricevuto la tua richiesta e ti
              risponderemo via email a <b style={{ color: "white" }}>{form.email}</b> il
              prima possibile. Controlla anche Spam e Promozioni.
            </p>
            <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
              <Link to="/" className="btn-primary" style={{ width: "auto", padding: "0.85rem 1.75rem", textDecoration: "none" }}>
                Torna alla home
              </Link>
              <Link to="/shop" className="btn-secondary" style={{ width: "auto", padding: "0.85rem 1.75rem", textDecoration: "none" }}>
                Vedi prezzi
              </Link>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="card"
            style={{
              padding: "2rem 1.5rem",
              border: "1px solid var(--border-subtle)",
              borderRadius: "1.5rem",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <div className="input-group">
              <label className="input-label" htmlFor="quote-name">Nome *</label>
              <input
                id="quote-name"
                className="input-field"
                type="text"
                autoComplete="name"
                placeholder="Come ti chiami?"
                value={form.name}
                onChange={update("name")}
                required
                maxLength={100}
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="quote-email">Email *</label>
              <input
                id="quote-email"
                className="input-field"
                type="email"
                autoComplete="email"
                placeholder="nome@email.it"
                value={form.email}
                onChange={update("email")}
                required
                maxLength={254}
              />
              <p style={{ fontSize: "0.8rem", color: "var(--text-dim)", marginTop: "0.4rem" }}>
                Ti risponderemo a questa email.
              </p>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="quote-phone">Telefono (facoltativo)</label>
              <input
                id="quote-phone"
                className="input-field"
                type="tel"
                autoComplete="tel"
                placeholder="+39 333 123 4567"
                value={form.phone}
                onChange={update("phone")}
                maxLength={40}
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="quote-type">Tipo di progetto *</label>
              <select
                id="quote-type"
                className="input-field"
                value={form.projectType}
                onChange={update("projectType")}
                required
              >
                {PROJECT_TYPES.map((t) => (
                  <option key={t.value} value={t.value} style={{ color: "black" }}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="quote-description">Descrivi il progetto *</label>
              <textarea
                id="quote-description"
                className="input-field"
                rows={6}
                placeholder={
                  form.projectType === IDENTITAI_CHECK_VALUE
                    ? "Scrivi il tuo profilo Instagram (es. @nomeprofilo) e cosa vuoi migliorare: ti mandiamo il check gratuito con 3 idee."
                    : "Cosa vuoi realizzare? Per chi, con quali funzioni, entro quando?"
                }
                value={form.description}
                onChange={update("description")}
                required
                minLength={10}
                maxLength={4000}
                style={{ resize: "vertical", lineHeight: 1.6 }}
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="quote-budget">Budget indicativo (facoltativo)</label>
              <select
                id="quote-budget"
                className="input-field"
                value={form.budget}
                onChange={update("budget")}
              >
                {BUDGETS.map((b) => (
                  <option key={b || "vuoto"} value={b} style={{ color: "black" }}>
                    {b || "Preferisco non dirlo ora"}
                  </option>
                ))}
              </select>
            </div>

            {/* Honeypot antispam: invisibile alle persone */}
            <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: "1px", height: "1px", overflow: "hidden" }}>
              <label htmlFor="quote-website">Sito web</label>
              <input
                id="quote-website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={update("website")}
              />
            </div>

            <label
              style={{
                display: "flex",
                gap: "0.65rem",
                alignItems: "flex-start",
                color: "var(--text-muted)",
                fontSize: "0.9rem",
                lineHeight: 1.55,
                margin: "1.25rem 0 1.5rem",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={form.privacyConsent}
                onChange={update("privacyConsent")}
                required
                style={{ marginTop: "0.2rem", width: "18px", height: "18px", flexShrink: 0 }}
              />
              <span>
                Accetto che i miei dati siano usati per rispondere a questa richiesta,
                come descritto nella{" "}
                <Link to="/privacy" style={{ color: "var(--accent)" }}>Privacy Policy</Link>. *
              </span>
            </label>

            {status === "error" && (
              <div
                role="alert"
                style={{
                  background: "rgba(239,68,68,0.1)",
                  border: "1px solid rgba(239,68,68,0.4)",
                  color: "#fca5a5",
                  borderRadius: "0.75rem",
                  padding: "0.9rem 1rem",
                  marginBottom: "1.25rem",
                  fontSize: "0.92rem",
                  lineHeight: 1.55,
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn-primary"
              disabled={status === "sending"}
              style={{ padding: "1rem 2rem", fontSize: "1rem", opacity: status === "sending" ? 0.65 : 1 }}
            >
              {status === "sending" ? "Invio in corso…" : "Invia richiesta di preventivo"}
              {status !== "sending" && <ArrowRight size={18} />}
            </button>
            <p style={{ textAlign: "center", color: "var(--text-dim)", fontSize: "0.82rem", marginTop: "1rem" }}>
              Nessun login, nessun impegno: prima parliamo del progetto.
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
