import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Cookie, X, Check, Shield, Settings } from "lucide-react";
import { Link } from "react-router-dom";
import {
  readConsent,
  saveConsent,
  deleteNonEssentialCookies,
} from "../utils/cookieConsent";

// Consenso cookie REALE:
// - la scelta (accetta tutti / solo necessari / personalizzata) viene
//   salvata davvero in un cookie con scadenza 365 giorni + copia in
//   localStorage (vedi utils/cookieConsent.js);
// - dopo la scelta il banner non riappare più;
// - gli analytics (Vercel Analytics) si attivano solo se l'utente ha
//   accettato: App.jsx monta <Analytics /> solo in quel caso.
//   Rifiutando, non parte nessuno script di tracciamento.
// - I cookie necessari (login, carrello, sicurezza) restano sempre
//   attivi: rifiutare NON blocca il login.
// - Mentre il pop-up newsletter è aperto il banner resta nascosto,
//   così i due non si sovrappongono mai (il pop-up ha la priorità).

const CookieConsent = () => {
  const [isVisible, setIsVisible] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [hasChoice, setHasChoice] = useState(false);
  const [newsletterOpen, setNewsletterOpen] = useState(false);
  // Mentre l'utente scorre, il pulsante "Cookie" in basso a sinistra
  // sparisce (classe cookie-reopen-btn--hidden in index.css) così non
  // copre mai il testo delle card; ricompare ~1 secondo dopo che lo
  // scorrimento si ferma.
  const [isScrolling, setIsScrolling] = useState(false);

  useEffect(() => {
    let timer = null;
    const onScroll = () => {
      setIsScrolling(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setIsScrolling(false), 900);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Esc chiude il pannello "Personalizza" e torna al banner cookie.
  useEffect(() => {
    if (!showPrefs) return;
    const onKey = (e) => {
      if (e.key === "Escape") setShowPrefs(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPrefs]);

  useEffect(() => {
    const consent = readConsent();
    if (consent) {
      setHasChoice(true);
      setAnalytics(consent.analytics === true);
    } else {
      const timer = setTimeout(() => setIsVisible(true), 1000);
      return () => clearTimeout(timer);
    }
  }, []);

  // Il pop-up newsletter ha la priorità: finché è aperto, il banner
  // cookie resta nascosto e riappare (se la scelta manca) quando si chiude.
  useEffect(() => {
    const onNewsletter = (e) => setNewsletterOpen(e?.detail?.open === true);
    window.addEventListener("newsletter-popup", onNewsletter);
    return () => window.removeEventListener("newsletter-popup", onNewsletter);
  }, []);

  // Avvisa la Home quando il banner è visibile, così il badge
  // "Sconto 30%" in angolo si nasconde e non si sovrappone al banner.
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("cookie-consent-banner", {
        detail: { visible: isVisible && !newsletterOpen },
      }),
    );
  }, [isVisible, newsletterOpen]);

  const choose = (analyticsValue) => {
    saveConsent({ analytics: analyticsValue });
    if (!analyticsValue) deleteNonEssentialCookies();
    setAnalytics(analyticsValue);
    setHasChoice(true);
    setIsVisible(false);
    setShowPrefs(false);
  };

  const handleAcceptAll = () => choose(true);
  const handleReject = () => choose(false);
  const handleSavePrefs = () => choose(analytics);

  const openPrefs = () => {
    setShowPrefs(true);
    setIsVisible(true);
  };

  const bannerVisible = isVisible && !newsletterOpen;

  return (
    <>
      <AnimatePresence>
        {bannerVisible && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            style={{
              position: "fixed",
              bottom: "1rem",
              left: "0.5rem",
              right: "0.5rem",
              zIndex: 9999,
            }}
          >
            <div
              className="liquid-glass"
              style={{
                background: "rgba(0, 0, 0, 0.95)",
                backdropFilter: "blur(20px)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: "1rem",
                padding: "1rem",
                boxShadow: "0 20px 60px rgba(0, 0, 0, 0.5)",
                maxWidth: "640px",
                margin: "0 auto",
              }}
            >
              <div
                style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}
              >
                <div
                  style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}
                >
                  <div
                    style={{
                      width: "36px",
                      height: "36px",
                      borderRadius: "8px",
                      background:
                        "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Cookie size={18} color="white" />
                  </div>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
                  >
                    <h3
                      style={{
                        fontSize: "1rem",
                        fontWeight: 700,
                        color: "white",
                        margin: 0,
                      }}
                    >
                      Cookie & Privacy
                    </h3>
                    <Shield size={14} color="#667eea" />
                  </div>
                  {/* X di chiusura del pannello "Personalizza": torna al
                      banner cookie senza scegliere (Esc fa lo stesso). */}
                  {showPrefs && (
                    <button
                      type="button"
                      onClick={() => setShowPrefs(false)}
                      aria-label="Chiudi preferenze cookie"
                      title="Chiudi preferenze"
                      style={{
                        marginLeft: "auto",
                        width: "44px",
                        height: "44px",
                        minWidth: "44px",
                        borderRadius: "50%",
                        border: "1px solid rgba(255, 255, 255, 0.15)",
                        background: "transparent",
                        color: "white",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <X size={18} />
                    </button>
                  )}
                </div>

                <p
                  style={{
                    fontSize: "0.8rem",
                    color: "rgba(255, 255, 255, 0.7)",
                    lineHeight: "1.5",
                    margin: 0,
                  }}
                >
                  Usiamo solo due tipi di cookie: quelli{" "}
                  <strong>necessari</strong> (login, carrello e sicurezza,
                  sempre attivi) e quelli di{" "}
                  <strong>statistiche anonime</strong> (Vercel Analytics,
                  dati aggregati). Le statistiche si attivano solo se le
                  accetti: se rifiuti, non parte nessuno script di
                  tracciamento. La tua scelta viene salvata per 365 giorni e
                  puoi cambiarla quando vuoi dal pulsante “Cookie” in basso a
                  sinistra.{" "}
                  <Link to="/privacy" style={{ color: "white" }}>
                    Leggi la privacy policy
                  </Link>
                  .
                </p>

                {showPrefs && (
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "1rem",
                      padding: "0.75rem 1rem",
                      borderRadius: "0.75rem",
                      border: "1px solid rgba(255, 255, 255, 0.1)",
                      background: "rgba(255, 255, 255, 0.03)",
                      fontSize: "0.85rem",
                      color: "white",
                      cursor: "pointer",
                    }}
                  >
                    <span>
                      <b>Statistiche anonime</b>
                      <br />
                      <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.75rem" }}>
                        Vercel Analytics: visite e pagine viste, in forma
                        aggregata, senza profilazione.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={analytics}
                      onChange={(e) => setAnalytics(e.target.checked)}
                      style={{ width: "22px", height: "22px", flexShrink: 0 }}
                    />
                  </label>
                )}

                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    flexDirection: "row",
                    flexWrap: "wrap",
                  }}
                >
                  {showPrefs ? (
                    <>
                      <button
                        onClick={handleAcceptAll}
                        className="btn-primary"
                        style={{
                          padding: "0.6rem 1rem",
                          borderRadius: "50px",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          display: "flex",
                          alignItems: "center",
                          gap: "0.4rem",
                          flex: 1,
                          justifyContent: "center",
                          minWidth: "120px",
                        }}
                      >
                        <Check size={14} />
                        Accetta tutti
                      </button>
                      <button
                        onClick={handleSavePrefs}
                        className="btn-primary"
                        style={{
                          padding: "0.6rem 1rem",
                          borderRadius: "50px",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          display: "flex",
                          alignItems: "center",
                          gap: "0.4rem",
                          flex: 1,
                          justifyContent: "center",
                          minWidth: "120px",
                        }}
                      >
                        <Check size={14} />
                        Salva le preferenze
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={handleAcceptAll}
                      className="btn-primary"
                      style={{
                        padding: "0.6rem 1rem",
                        borderRadius: "50px",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                        display: "flex",
                        alignItems: "center",
                        gap: "0.4rem",
                        flex: 1,
                        justifyContent: "center",
                        minWidth: "120px",
                      }}
                    >
                      <Check size={14} />
                      Accetta tutti
                    </button>
                  )}
                  <button
                    onClick={handleReject}
                    style={{
                      padding: "0.6rem 1rem",
                      borderRadius: "50px",
                      fontSize: "0.8rem",
                      fontWeight: 600,
                      background: "rgba(255, 255, 255, 0.05)",
                      border: "1px solid rgba(255, 255, 255, 0.1)",
                      color: "rgba(255, 255, 255, 0.7)",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.4rem",
                      flex: 1,
                      justifyContent: "center",
                      minWidth: "120px",
                    }}
                  >
                    <X size={14} />
                    Solo necessari
                  </button>
                  {!showPrefs && (
                    <button
                      onClick={() => setShowPrefs(true)}
                      style={{
                        padding: "0.6rem 1rem",
                        borderRadius: "50px",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                        background: "transparent",
                        border: "1px solid rgba(255, 255, 255, 0.1)",
                        color: "white",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "0.4rem",
                        flex: 1,
                        justifyContent: "center",
                        minWidth: "120px",
                      }}
                    >
                      <Settings size={14} />
                      Personalizza
                    </button>
                  )}
                </div>

                <p
                  style={{
                    fontSize: "0.7rem",
                    color: "rgba(255, 255, 255, 0.5)",
                    margin: 0,
                  }}
                >
                  I cookie necessari restano sempre attivi: rifiutare non ti
                  impedisce di fare login o acquistare.
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dopo la scelta: pulsante per riaprire le preferenze cookie */}
      {hasChoice && !bannerVisible && (
        <button
          type="button"
          onClick={openPrefs}
          aria-label="Gestisci i cookie"
          title="Gestisci i cookie"
          className={`cookie-reopen-btn${isScrolling ? " cookie-reopen-btn--hidden" : ""}`}
          style={{
            position: "fixed",
            left: "0.75rem",
            bottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))",
            zIndex: 8999,
            display: "flex",
            alignItems: "center",
            gap: "0.4rem",
            padding: "0.5rem 0.75rem",
            borderRadius: "50px",
            background: "rgba(0, 0, 0, 0.85)",
            border: "1px solid rgba(255, 255, 255, 0.15)",
            color: "rgba(255, 255, 255, 0.8)",
            fontSize: "0.75rem",
            fontWeight: 600,
            cursor: "pointer",
            backdropFilter: "blur(10px)",
          }}
        >
          <Cookie size={14} />{" "}
          <span className="cookie-reopen-btn-label">Cookie</span>
        </button>
      )}
    </>
  );
};

export default CookieConsent;
