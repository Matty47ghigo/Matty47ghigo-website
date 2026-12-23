import React, { useCallback, useEffect, useState } from "react";
import { FileText, Mail, Phone, RefreshCw, Send, Trash2 } from "lucide-react";
import api from "../../utils/api";

const PROJECT_LABELS = {
  "sito-web": "Sito web",
  ecommerce: "E-commerce",
  "bot-automazioni": "Bot e automazioni",
  consulenza: "Consulenza",
  social: "Social media",
  "check-instagram-identitai":
    "Check profilo Instagram — collaborazione IdentitAI (valido fino al 30 aprile 2027)",
  altro: "Altro",
};

const STATUS = {
  new: { label: "Nuovo", color: "#00e5ff", bg: "rgba(0,229,255,0.12)" },
  read: { label: "Letto", color: "#fbbf24", bg: "rgba(251,191,36,0.12)" },
  replied: { label: "Risposto", color: "#34d399", bg: "rgba(52,211,153,0.12)" },
};

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString("it-IT", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

export default function AdminQuotes() {
  const [quotes, setQuotes] = useState([]);
  const [counts, setCounts] = useState({ new: 0, read: 0, replied: 0 });
  const [selected, setSelected] = useState(null);
  const [reply, setReply] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const canReply = !!user.isAdmin || (user.permissions || []).includes("quotes.reply");

  const load = useCallback(async () => {
    try {
      const res = await api.get("/api/admin/quotes");
      setQuotes(res.data.quotes || []);
      setCounts(res.data.counts || { new: 0, read: 0, replied: 0 });
    } catch (err) {
      setError(err.response?.data?.message || "Errore caricamento preventivi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Le risposte email dei clienti si sincronizzano dal server:
    // aggiorna elenco/badge ogni minuto mentre la dashboard e' aperta.
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const syncEmail = async () => {
    setError("");
    setNotice("");
    try {
      const res = await api.post("/api/admin/quotes/sync-email");
      setNotice(res.data.message || "Email sincronizzate.");
      load();
      window.dispatchEvent(new Event("quotes-updated"));
    } catch (err) {
      setError(err.response?.data?.message || "Sincronizzazione email non riuscita.");
    }
  };

  const openQuote = async (quote) => {
    setError("");
    setNotice("");
    setReply("");
    setSelected(quote);
    try {
      const res = await api.get(`/api/admin/quotes/${quote._id}`);
      setSelected(res.data.quote);
      // Aprirlo lo segna Letto: aggiorna elenco e badge.
      load();
      window.dispatchEvent(new Event("quotes-updated"));
    } catch (err) {
      setError(err.response?.data?.message || "Errore apertura preventivo.");
    }
  };

  const sendReply = async () => {
    if (!selected || !reply.trim()) return;
    setSending(true);
    setError("");
    setNotice("");
    try {
      const res = await api.post(`/api/admin/quotes/${selected._id}/reply`, {
        content: reply.trim(),
      });
      setSelected(res.data.quote);
      setReply("");
      setNotice("Risposta inviata al cliente via email ✅");
      load();
      window.dispatchEvent(new Event("quotes-updated"));
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Risposta non inviata. Riprova: il testo resta qui sotto."
      );
    } finally {
      setSending(false);
    }
  };

  const deleteQuote = async (quote) => {
    if (!window.confirm(`Eliminare il preventivo di ${quote.name}?`)) return;
    try {
      await api.delete(`/api/admin/quotes/${quote._id}`);
      if (selected?._id === quote._id) setSelected(null);
      load();
      window.dispatchEvent(new Event("quotes-updated"));
    } catch (err) {
      setError(err.response?.data?.message || "Eliminazione non riuscita.");
    }
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
        <FileText size={26} color="#00e5ff" />
        <h2 style={{ fontSize: "1.6rem", margin: 0 }}>Preventivi</h2>
        {counts.new > 0 && (
          <span
            style={{
              background: "#ef4444",
              color: "white",
              borderRadius: "100px",
              padding: "0.15rem 0.65rem",
              fontSize: "0.8rem",
              fontWeight: 800,
            }}
          >
            {counts.new} {counts.new === 1 ? "nuovo" : "nuovi"}
          </span>
        )}
      </div>
      <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", lineHeight: 1.6 }}>
        Richieste dal modulo pubblico, senza login. Aprine una per leggerla e
        rispondi direttamente da qui: la risposta parte via email al cliente.
        Quando il cliente risponde alla mail, la sua risposta compare qui
        in conversazione con badge e notifica email.
      </p>

      <button
        type="button"
        onClick={syncEmail}
        className="btn-secondary"
        style={{ width: "auto", padding: "0.7rem 1.2rem", marginBottom: "1.25rem" }}
      >
        <RefreshCw size={16} /> Sincronizza risposte email
      </button>

      {error && (
        <div role="alert" style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.4)", color: "#fca5a5", borderRadius: "0.75rem", padding: "0.9rem 1rem", marginBottom: "1rem" }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.4)", color: "#6ee7b7", borderRadius: "0.75rem", padding: "0.9rem 1rem", marginBottom: "1rem" }}>
          {notice}
        </div>
      )}

      {loading ? (
        <p style={{ color: "var(--text-muted)" }}>Caricamento preventivi…</p>
      ) : quotes.length === 0 ? (
        <div className="card" style={{ padding: "2rem", textAlign: "center", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem" }}>
          <p style={{ color: "var(--text-muted)", lineHeight: 1.7 }}>
            Nessun preventivo ancora. Quando un cliente compila il modulo
            «Chiedi un preventivo» in home, lo trovi qui e ricevi anche
            l'email di notifica.
          </p>
        </div>
      ) : (
        <div className="quotes-layout">
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 }}>
            {quotes.map((quote) => {
              const st = STATUS[quote.status] || STATUS.new;
              const active = selected?._id === quote._id;
              return (
                <button
                  key={quote._id}
                  type="button"
                  onClick={() => openQuote(quote)}
                  style={{
                    textAlign: "left",
                    background: active ? "rgba(0,229,255,0.07)" : "rgba(255,255,255,0.02)",
                    border: `1px solid ${active ? "rgba(0,229,255,0.45)" : "var(--border-subtle)"}`,
                    borderRadius: "1rem",
                    padding: "1rem",
                    color: "white",
                    cursor: "pointer",
                    width: "100%",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", alignItems: "center", marginBottom: "0.35rem" }}>
                    <b style={{ overflowWrap: "anywhere" }}>{quote.name}</b>
                    <span style={{ background: st.bg, color: st.color, borderRadius: "100px", padding: "0.12rem 0.6rem", fontSize: "0.72rem", fontWeight: 800, whiteSpace: "nowrap" }}>
                      {quote.unreadClientMessages > 0 ? `Nuova risposta (${quote.unreadClientMessages})` : st.label}
                    </span>
                  </div>
                  <div style={{ color: "var(--text-muted)", fontSize: "0.85rem", overflowWrap: "anywhere" }}>
                    {PROJECT_LABELS[quote.projectType] || quote.projectType}
                    {quote.budget ? ` · ${quote.budget}` : ""} · {formatDate(quote.createdAt)}
                  </div>
                  <div style={{ color: "var(--text-dim)", fontSize: "0.85rem", marginTop: "0.35rem", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                    {quote.description}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ minWidth: 0 }}>
            {!selected ? (
              <div className="card" style={{ padding: "2rem", textAlign: "center", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem", color: "var(--text-muted)" }}>
                Seleziona un preventivo per leggerlo e rispondere.
              </div>
            ) : (
              <div className="card" style={{ padding: "1.5rem", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "flex-start", flexWrap: "wrap" }}>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: "1.3rem", marginBottom: "0.4rem", overflowWrap: "anywhere" }}>{selected.name}</h3>
                    <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", lineHeight: 1.7, overflowWrap: "anywhere" }}>
                      <Mail size={14} style={{ verticalAlign: "-2px" }} /> {selected.email}
                      {selected.phone && (
                        <>
                          <br />
                          <Phone size={14} style={{ verticalAlign: "-2px" }} /> {selected.phone}
                        </>
                      )}
                      <br />
                      {PROJECT_LABELS[selected.projectType] || selected.projectType}
                      {selected.budget ? ` · Budget: ${selected.budget}` : ""}
                      <br />
                      Ricevuto il {formatDate(selected.createdAt)}{selected.threadCode ? ` · Conversazione ${selected.threadCode}` : ""}
                    </p>
                  </div>
                  <span
                    style={{
                      background: (STATUS[selected.status] || STATUS.new).bg,
                      color: (STATUS[selected.status] || STATUS.new).color,
                      borderRadius: "100px",
                      padding: "0.2rem 0.75rem",
                      fontSize: "0.78rem",
                      fontWeight: 800,
                    }}
                  >
                    {(STATUS[selected.status] || STATUS.new).label}
                  </span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", margin: "1.5rem 0" }}>
                  {(selected.messages || []).map((msg, i) => (
                    <div
                      key={msg._id || i}
                      style={{
                        alignSelf: msg.sender === "staff" ? "flex-end" : "flex-start",
                        maxWidth: "92%",
                        background: msg.sender === "staff" ? "rgba(0,229,255,0.1)" : "rgba(255,255,255,0.04)",
                        border: `1px solid ${msg.sender === "staff" ? "rgba(0,229,255,0.3)" : "var(--border-subtle)"}`,
                        borderRadius: "1rem",
                        padding: "0.9rem 1rem",
                      }}
                    >
                      <div style={{ fontSize: "0.72rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-dim)", marginBottom: "0.4rem" }}>
                        {msg.sender === "staff" ? `Tu${msg.authorName ? ` · ${msg.authorName}` : ""}` : selected.name} · {formatDate(msg.date)}
                      </div>
                      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.65, margin: 0 }}>{msg.content}</p>
                    </div>
                  ))}
                </div>

                {canReply ? (
                  <>
                    <label className="input-label" htmlFor="quote-reply">Rispondi al cliente</label>
                    <textarea
                      id="quote-reply"
                      className="input-field"
                      rows={6}
                      placeholder="Ciao, grazie per la richiesta! Per il tuo progetto posso proporti…"
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      maxLength={8000}
                      style={{ resize: "vertical", lineHeight: 1.6, marginBottom: "0.9rem" }}
                    />
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={sendReply}
                      disabled={sending || !reply.trim()}
                      style={{ padding: "0.95rem 1.5rem", opacity: sending || !reply.trim() ? 0.6 : 1 }}
                    >
                      <Send size={17} />
                      {sending ? "Invio in corso…" : "Invia risposta via email"}
                    </button>
                    <p style={{ color: "var(--text-dim)", fontSize: "0.82rem", marginTop: "0.7rem", lineHeight: 1.55 }}>
                      La risposta parte a {selected.email} e resta salvata qui in cronologia.
                    </p>
                  </>
                ) : (
                  <p style={{ color: "var(--text-muted)" }}>
                    Il tuo ruolo può vedere i preventivi ma non rispondere.
                  </p>
                )}

                {user.isAdmin && (
                  <button
                    type="button"
                    onClick={() => deleteQuote(selected)}
                    style={{
                      marginTop: "1.5rem",
                      background: "transparent",
                      border: "1px solid rgba(239,68,68,0.45)",
                      color: "#f87171",
                      borderRadius: "0.75rem",
                      padding: "0.65rem 1rem",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontWeight: 700,
                    }}
                  >
                    <Trash2 size={16} /> Elimina preventivo
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <style>{`
        .quotes-layout {
          display: grid;
          grid-template-columns: minmax(260px, 380px) minmax(0, 1fr);
          gap: 1.25rem;
          align-items: start;
        }
        @media (max-width: 900px) {
          .quotes-layout { grid-template-columns: minmax(0, 1fr); }
        }
      `}</style>
    </div>
  );
}
