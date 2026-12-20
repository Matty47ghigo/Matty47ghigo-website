import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { startGoogleLogin, startGitHubLogin, startDiscordLogin, openTelegramLogin } from "../utils/googleAuth";
import {
  Briefcase,
  Coffee,
  Code,
  Terminal,
  MessageSquare,
  Chrome,
  ArrowRight,
  Zap,
  Layout,
  Settings,
  Github,
  Instagram,
  Facebook,
  Cpu,
  Globe,
  Database,
  ShieldCheck,
  Menu,
  X,
  ShoppingCart,
  Mail,
  Send,
  Loader2,
} from "lucide-react";
import axios from "axios";
import { Link } from "react-router-dom";
import logo from "../assets/logo.png";
import EmailSpamNotice from "../components/EmailSpamNotice";
import profileAbout from "../assets/profile-about.webp";

const Home = () => {
  const [showAccessMenu, setShowAccessMenu] = React.useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);
  // Utente loggato (stesso storage usato da Shop/Dashboard): serve al
  // menu hamburger per mostrare "Vai alla Dashboard" invece di "Accedi".
  const [currentUser, setCurrentUser] = React.useState(() => {
    try { return JSON.parse(localStorage.getItem("user") || "null"); }
    catch { return null; }
  });
  React.useEffect(() => {
    if (!isMobileMenuOpen) return;
    try { setCurrentUser(JSON.parse(localStorage.getItem("user") || "null")); }
    catch { setCurrentUser(null); }
  }, [isMobileMenuOpen]);
  const isLoggedIn = !!(currentUser && (currentUser.email || currentUser.name || currentUser.id || currentUser._id));
  const handleMobileLogout = () => {
    localStorage.removeItem("user");
    setCurrentUser(null);
    setIsMobileMenuOpen(false);
  };
  const [newsletterEmail, setNewsletterEmail] = React.useState("");
  const [newsletterLoading, setNewsletterLoading] = React.useState(false);
  const [newsletterStatus, setNewsletterStatus] = React.useState({
    type: "",
    message: "",
  });
  const [showNewsletterPopup, setShowNewsletterPopup] = React.useState(false);
  // Regalo scelto nel pop-up: 'sconto30' = 30€ di sconto sul sito,
  // 'gratis' = consulenza gratuita (codice CONSULENZA-<PRODOTTO>-<ORE>H)
  const [newsletterGift, setNewsletterGift] = React.useState(
    () => localStorage.getItem("newsletter_gift") || "sconto30"
  );
  // Consulenza gratuita: quale consulenza e quante ore (max 2 ore gratis) —
  // il codice Stripe dipende da questa scelta (es. CONSULENZA-SVILUPPO-2H).
  // Ore salvate in precedenza oltre il tetto (3-8) vengono riportate a 2.
  const [newsletterGiftProduct, setNewsletterGiftProduct] = React.useState(
    () => localStorage.getItem("newsletter_gift_product") || "consulenza-sviluppo"
  );
  const [newsletterGiftHours, setNewsletterGiftHours] = React.useState(() =>
    Math.min(
      2,
      Math.max(
        1,
        parseInt(localStorage.getItem("newsletter_gift_hours") || "1", 10) || 1
      )
    )
  );
  // Pop-up ridotto in angolo ("Sconto 30%"): cliccabile per riaprirlo
  const [newsletterMinimized, setNewsletterMinimized] = React.useState(false);
  // Il banner cookie ha la precedenza sul badge: finché è visibile il
  // badge in angolo resta nascosto, così non si sovrappongono.
  const [cookieBannerVisible, setCookieBannerVisible] = React.useState(false);

  // Avvisa il banner cookie quando il pop-up newsletter è aperto, così
  // il banner resta nascosto e i due non si coprono mai a vicenda.
  React.useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("newsletter-popup", {
        detail: { open: showNewsletterPopup },
      }),
    );
  }, [showNewsletterPopup]);

  // Nasconde il badge "Sconto 30%" mentre il banner cookie è visibile.
  React.useEffect(() => {
    const onCookieBanner = (e) =>
      setCookieBannerVisible(e?.detail?.visible === true);
    window.addEventListener("cookie-consent-banner", onCookieBanner);
    return () =>
      window.removeEventListener("cookie-consent-banner", onCookieBanner);
  }, []);

  React.useEffect(() => {
    // Pop-up newsletter: appare dopo 5 secondi solo se l'utente non è
    // iscritto e non l'ha chiuso definitivamente. Se l'ha solo ridotto
    // in angolo, resta il badge "Sconto 30%".
    // Prima c'era uno stato morto: con status "dismissed" ma senza
    // "newsletter_minimized" non appariva né il pop-up né il badge,
    // così il pop-up non si mostrava più in quella sessione.
    const status = localStorage.getItem("newsletter_status");
    const closedForever = localStorage.getItem("newsletter_closed") === "1";
    const minimized = localStorage.getItem("newsletter_minimized") === "1";
    if (status === "subscribed" || closedForever) {
      return;
    }
    if (minimized) {
      // Pop-up chiuso in precedenza: resta il badge "Sconto 30%" in angolo
      setNewsletterMinimized(true);
      return;
    }
    const timer = setTimeout(() => setShowNewsletterPopup(true), 5000);
    return () => clearTimeout(timer);
  }, []);

  const handleGitHubLogin = () => startGitHubLogin();
  const handleDiscordLogin = () => startDiscordLogin();

  const googleLogin = () => {
    try { startGoogleLogin(); }
    catch (err) { alert(err.message || "Login Google non disponibile."); }
  };


  // Dopo aver messo la mail il pop-up sparisce e non riappare più:
  // l'iscrizione è salvata in localStorage ("subscribed") e il badge in
  // angolo resta disponibile solo finché l'iscrizione non è completata.
  const closePopupAfterSubscribe = () => {
    setTimeout(() => {
      setShowNewsletterPopup(false);
      setNewsletterMinimized(false);
    }, 2500);
  };

  const handleNewsletterSubscribe = async (e) => {
    e.preventDefault();
    if (!newsletterEmail) return;

    setNewsletterLoading(true);
    setNewsletterStatus({ type: "", message: "" });

    try {
      const res = await axios.post("/api/newsletter/subscribe", {
        email: newsletterEmail,
        gift: newsletterGift,
        giftProduct: newsletterGiftProduct,
        giftHours: newsletterGiftHours,
      });
      setNewsletterStatus({ type: "success", message: res.data.message });
      setNewsletterEmail("");
      localStorage.setItem("newsletter_status", "subscribed");
      localStorage.removeItem("newsletter_minimized");
      closePopupAfterSubscribe();
    } catch (err) {
      setNewsletterStatus({
        type: "error",
        message: err.response?.data?.message || "Errore durante l'iscrizione",
      });
      if (
        err.response?.status === 400 &&
        err.response?.data?.message.includes("già iscritto")
      ) {
        localStorage.setItem("newsletter_status", "subscribed");
        closePopupAfterSubscribe();
      }
    } finally {
      setNewsletterLoading(false);
      // Reset status after 5 seconds
      setTimeout(() => setNewsletterStatus({ type: "", message: "" }), 5000);
    }
  };

  // Chiudere il pop-up non lo fa sparire del tutto: si riduce nel badge
  // "Sconto 30%" in basso a destra, cliccabile per riaprirlo.
  const handleNewsletterDismiss = () => {
    setShowNewsletterPopup(false);
    setNewsletterMinimized(true);
    localStorage.setItem("newsletter_status", "dismissed");
    localStorage.setItem("newsletter_minimized", "1");
    localStorage.removeItem("newsletter_closed");
  };

  const handleNewsletterReopen = () => {
    setNewsletterMinimized(false);
    localStorage.removeItem("newsletter_minimized");
    setShowNewsletterPopup(true);
  };

  // Chiusura definitiva dal badge: il pop-up non ricompare più.
  const handleNewsletterCloseForever = (e) => {
    e.stopPropagation();
    setNewsletterMinimized(false);
    localStorage.setItem("newsletter_closed", "1");
    localStorage.removeItem("newsletter_minimized");
  };

  const handleNewsletterGiftChange = (gift) => {
    setNewsletterGift(gift);
    localStorage.setItem("newsletter_gift", gift);
  };

  const handleNewsletterGiftProductChange = (product) => {
    setNewsletterGiftProduct(product);
    localStorage.setItem("newsletter_gift_product", product);
  };

  const handleNewsletterGiftHoursChange = (hours) => {
    // Tetto consulenza gratuita: al massimo 2 ore
    const h = Math.min(2, Math.max(1, parseInt(hours, 10) || 1));
    setNewsletterGiftHours(h);
    localStorage.setItem("newsletter_gift_hours", String(h));
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.2 },
    },
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: { y: 0, opacity: 1, transition: { duration: 0.5 } },
  };

  const experience = [
    {
      company: "Auser Savona",
      role: "Segretario (tirocinio)",
      location: "Savona (SV)",
      period: "07/2026 - 08/2026",
      icon: <Briefcase size={20} />,
      desc: "Supporto alla segreteria e all'organizzazione dei trasporti dei volontari.",
      details: [
        "Sistemazione dei trasporti dei volontari su documenti Excel",
        "Smistamento delle e-mail",
        "Cura e rinvaso delle piante grasse nelle serre dei Giardini Robert Baden Powell, con Isforcoop",
      ],
    },
    {
      company: "Antico Borgo",
      role: "Barista (stage formativo)",
      location: "Carcare (SV)",
      period: "11/2025 - 06/2026",
      icon: <Coffee size={20} />,
      desc: "Servizio al banco e in sala, con preparazione di cibi e bevande.",
      details: [
        "Preparazione di cibi e bevande",
        "Servizio e pulizia dei tavoli, servizio al banco",
        "Rapporti con i clienti e i colleghi, stoccaggio e rifornimento prodotti",
      ],
    },
    {
      company: "Salesiani Don Bosco",
      role: "Animatore socioeducativo (volontariato)",
      location: "Cuneo (CN)",
      period: "10/2025 - Attuale",
      icon: <MessageSquare size={20} />,
      desc: "Animazione e accompagnamento di bambini e ragazzi in attività educative.",
      details: [
        "Accoglienza dei bambini e dei ragazzi",
        "Creazione e organizzazione di attività ludico-educative",
        "Lavoro in team",
      ],
    },
    {
      company: "Isforcoop",
      role: "Barista - laboratorio di caffetteria",
      location: "Savona (SV)",
      period: "02/2025 - 06/2026",
      icon: <Coffee size={20} />,
      desc: "Formazione pratica in caffetteria, con gestione della cassa e del banco.",
      details: [
        "Preparazione di bevande calde",
        "Gestione cassa",
        "Rapporti con i clienti e i colleghi, stoccaggio e rifornimento prodotti",
      ],
    },
    {
      company: "Letimbro Computers",
      role: "Tecnico informatico (stage formativo)",
      location: "Savona (SV)",
      period: "03/2025 - 05/2025",
      icon: <Cpu size={20} />,
      desc: "Manutenzione e configurazione di sistemi informatici a contatto con i clienti.",
      details: [
        "Manutenzione di computer",
        "Configurazione del registratore di cassa e delle reti internet",
        "Rapporti con i clienti",
      ],
    },
  ];

  const education = [
    {
      title: "Tecniche di lavoro",
      institution: "Corso di formazione Isforcoop, Savona",
      period: "02/2025 - 06/2026",
      details: [
        "Pane comune, pane elaborato e prodotti di pasticceria",
        "Scienza applicata all'alimentazione e all'attrezzatura",
        "Tecnologia del lavoro, igiene e sicurezza",
        "Conoscenza dell'impresa e del suo contesto economico, giuridico e sociale",
      ],
    },
    {
      title: "Biennio ITIS - Informatica",
      institution: "ITIS Mario Del Pozzo, Cuneo",
      period: "09/2022 - 06/2024",
    },
    {
      title: "Licenza media",
      institution: "I.C. Cervasca",
      period: "09/2019 - 06/2021",
    },
  ];

  const certifications = [
    "Cocktail - Isforcoop (6 ore)",
    "Sartoria - Isforcoop (12 ore, 2025)",
    "Sicurezza sul lavoro - base 2025, aggiornamento 2026",
    "HACCP - 2026",
  ];

  return (
    <div
      style={{
        backgroundColor: "var(--bg-black)",
        minHeight: "100vh",
        color: "white",
        position: "relative",
      }}
    >
      {/* High-Tech Background Elements */}
      <div className="bg-noise" />
      <div className="top-glow" />
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          opacity: 0.03,
          pointerEvents: "none",
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='1'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
          zIndex: 0,
        }}
      />

      {/* Navbar */}
      <nav
        className="liquid-glass"
        style={{
          position: "fixed",
          top: "1.5rem",
          left: "50%",
          transform: "translateX(-50%)",
          width: "90%",
          maxWidth: "1200px",
          padding: "1rem 2.5rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          zIndex: 100,
          borderRadius: "100px",
          border: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <div
          className="site-nav-brand"
          style={{ display: "flex", alignItems: "center", gap: "14px" }}
        >
          <div
            className="site-nav-brand-icon"
            style={{
              width: "40px",
              height: "40px",
              background:
                "linear-gradient(135deg, white 0%, rgba(255,255,255,0.2) 100%)",
              borderRadius: "12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "black",
            }}
          >
            <Terminal size={22} />
          </div>
          <div
            className="site-nav-brand-text"
            style={{
              fontWeight: 900,
              fontSize: "1.4rem",
              letterSpacing: "-1.5px",
              textTransform: "lowercase",
              whiteSpace: "nowrap",
            }}
          >
            matty47ghigo
            <span
              className="site-nav-brand-suffix"
              style={{ color: "var(--text-dim)", fontWeight: 500 }}
            >
              .studios
            </span>
          </div>
        </div>

        {/* Desktop Menu */}
        <div
          className="hidden md:flex"
          style={{ gap: "2.5rem", alignItems: "center", display: "none" }}
        >
          {/* Added display flex via css class media query simulation manually later, but for now hardcode logic in jsx */}
          <style>{`@media (min-width: 768px) { .hidden.md\\:flex { display: flex !important; } }`}</style>

          <a
            href="#about"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            Chi Sono
          </a>
          <a
            href="#services"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            Servizi
          </a>
          <a
            href="#experience"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 600,
            }}
          >
            Esperienza
          </a>
          <Link
            to="/preventivo"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 700,
              color: "white",
            }}
          >
            Preventivo
          </Link>
          <Link
            to="/candidature"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 700,
              color: "white",
            }}
          >
            Candidati
          </Link>
          <Link
            to="/shop"
            className="nav-link"
            style={{
              textDecoration: "none",
              fontSize: "0.85rem",
              fontWeight: 600,
              color: "var(--accent)",
            }}
          >
            Shop
          </Link>

          <div style={{ position: "relative" }}>
            <button
              onClick={() => setShowAccessMenu(!showAccessMenu)}
              className="btn-primary"
              style={{
                padding: "0.6rem 1.5rem",
                borderRadius: "50px",
                width: "auto",
                fontSize: "0.8rem",
              }}
            >
              Accesso Platform
            </button>

            {showAccessMenu && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                style={{
                  position: "absolute",
                  top: "55px",
                  right: 0,
                  width: "280px",
                  background: "#0d0e1b",
                  backdropFilter: "blur(30px)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "1.25rem",
                  padding: "1.5rem",
                  boxShadow: "0 25px 60px rgba(0,0,0,0.7)",
                  zIndex: 1000,
                }}
              >
                <div
                  style={{
                    fontSize: "0.65rem",
                    marginBottom: "1rem",
                    fontWeight: 800,
                    color: "var(--text-dim)",
                    textTransform: "uppercase",
                    letterSpacing: "0.2em",
                  }}
                >
                  Security Gate
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "1rem",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => googleLogin()}
                    className="btn-social"
                    style={{ width: "100%", justifyContent: "center" }}
                  >
                    <Chrome size={16} /> Continua con Google
                  </button>

                  <button onClick={handleGitHubLogin} className="btn-social">
                    <Github size={16} /> Authenticate with GitHub
                  </button>

                  <button className="btn-social" onClick={handleDiscordLogin}>
                    <MessageSquare size={16} /> Access with Discord
                  </button>
                </div>
                <div
                  style={{
                    marginTop: "1.5rem",
                    borderTop: "1px solid var(--border-subtle)",
                    paddingTop: "1.25rem",
                    textAlign: "center",
                  }}
                >
                  <Link
                    to="/login"
                    style={{
                      fontSize: "0.75rem",
                      color: "white",
                      fontWeight: 800,
                      textDecoration: "none",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "0.5rem",
                    }}
                  >
                    Dashboard Amministratore <ArrowRight size={14} />
                  </Link>
                </div>
              </motion.div>
            )}
          </div>
        </div>

        {/* Mobile Menu Button */}
        <div className="md:hidden" style={{ display: "flex" }}>
          <style>{`@media (min-width: 768px) { .md\\:hidden { display: none !important; } }`}</style>
          <button
            onClick={() => setIsMobileMenuOpen(true)}
            style={{
              background: "transparent",
              border: "none",
              color: "white",
              cursor: "pointer",
            }}
          >
            <Menu size={28} />
          </button>
        </div>
      </nav>

      {/* Mobile Menu Overlay */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, x: "100%" }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 200 }}
            style={{
              position: "fixed",
              top: 0,
              right: 0,
              width: "100%",
              height: "100dvh",
              overflowY: "auto",
              background: "#0d0e1b",
              zIndex: 200,
              padding: "1.1rem 1.5rem 1.5rem",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                marginBottom: "0.9rem",
              }}
            >
              <button
                onClick={() => setIsMobileMenuOpen(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "white",
                  cursor: "pointer",
                }}
              >
                <X size={26} />
              </button>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.85rem",
                fontSize: "1.15rem",
                fontWeight: 700,
              }}
            >
              <a
                href="#about"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "white", textDecoration: "none" }}
              >
                Chi Sono
              </a>
              <a
                href="#services"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "white", textDecoration: "none" }}
              >
                Servizi
              </a>
              <a
                href="#experience"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "white", textDecoration: "none" }}
              >
                Esperienza
              </a>
              <Link
                to="/preventivo"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "white", textDecoration: "none" }}
              >
                Chiedi un preventivo
              </Link>
              <Link
                to="/candidature"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "white", textDecoration: "none" }}
              >
                Lavora con noi
              </Link>
              <Link
                to="/shop"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{ color: "var(--accent)", textDecoration: "none" }}
              >
                Shop
              </Link>

              <div
                style={{
                  height: "1px",
                  background: "var(--border-subtle)",
                  margin: "0.35rem 0",
                }}
              />

              {isLoggedIn ? (
                <>
                  {(currentUser.name || currentUser.email) && (
                    <div style={{ fontSize: "0.8rem", color: "var(--text-dim)", fontWeight: 600 }}>
                      {currentUser.name || currentUser.email}
                    </div>
                  )}
                  <Link
                    to="/dashboard"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="btn-primary"
                    style={{ textAlign: "center", padding: "0.75rem 1rem", fontSize: "1rem", textDecoration: "none" }}
                  >
                    Vai alla Dashboard
                  </Link>
                  <button
                    type="button"
                    onClick={handleMobileLogout}
                    className="btn-secondary"
                    style={{ padding: "0.6rem 1rem", fontSize: "0.9rem" }}
                  >
                    Esci
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="btn-primary"
                    style={{ textAlign: "center", padding: "0.75rem 1rem", fontSize: "1rem", textDecoration: "none" }}
                  >
                    Accedi
                  </Link>
                  <button
                    type="button"
                    onClick={() => googleLogin()}
                    className="btn-social"
                    style={{ width: "100%", justifyContent: "center", padding: "0.65rem 1rem", fontSize: "0.9rem" }}
                  >
                    <Chrome size={16} /> Continua con Google
                  </button>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                    <button
                      type="button"
                      onClick={handleGitHubLogin}
                      className="btn-social"
                      style={{ justifyContent: "center", padding: "0.6rem 0.5rem", fontSize: "0.85rem" }}
                    >
                      <Github size={16} /> GitHub
                    </button>
                    <button
                      type="button"
                      onClick={handleDiscordLogin}
                      className="btn-social"
                      style={{ justifyContent: "center", padding: "0.6rem 0.5rem", fontSize: "0.85rem" }}
                    >
                      <MessageSquare size={16} /> Discord
                    </button>
                  </div>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-dim)", fontWeight: 600, textAlign: "center" }}>
                    Email, telefono e Telegram nella pagina Accedi
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hero Section */}
      <section
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          overflow: "hidden",
          // Sfondo nero esplicito anche qui: il titolo non deve mai
          // trovarsi su una superficie chiara.
          backgroundColor: "#000000",
        }}
      >
        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="visible"
          style={{
            zIndex: 1,
            textAlign: "center",
            maxWidth: "1000px",
            padding: "0 1.5rem",
          }}
        >
          <motion.div variants={itemVariants} style={{ marginBottom: "2rem" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.75rem",
                padding: "0.5rem 1rem",
                borderRadius: "100px",
                background: "rgba(255,255,255,0.02)",
                border: "1px solid rgba(255,255,255,0.08)",
                fontSize: "0.75rem",
                fontWeight: 700,
                color: "var(--text-dim)",
                letterSpacing: "0.05em",
              }}
            >
              <div
                style={{
                  width: "8px",
                  height: "8px",
                  background: "#00e5ff",
                  borderRadius: "50%",
                  boxShadow: "0 0 10px #00e5ff",
                }}
              />
              STATUS: DISPONIBILE PER NUOVI PROGETTI
            </div>
          </motion.div>

          <motion.h1
            variants={itemVariants}
            className="title"
            style={{
              fontSize: "clamp(3rem, 10vw, 6rem)",
              lineHeight: 0.9,
              marginBottom: "2rem",
            }}
          >
            Crafting the <br />
            <span className="text-gradient">Next Century</span> of Web
          </motion.h1>

          <motion.p
            variants={itemVariants}
            style={{
              fontSize: "1.15rem",
              color: "var(--text-muted)",
              marginBottom: "3rem",
              maxWidth: "650px",
              margin: "0 auto 3.5rem",
              lineHeight: 1.7,
            }}
          >
            Matty47ghigo Studios progetta e sviluppa infrastrutture digitali ad
            alte prestazioni. Utilizziamo l'accesso sicuro per permettere ai
            clienti di monitorare ordini, servizi e ticket di supporto in tempo
            reale.
          </motion.p>

          <motion.div
            variants={itemVariants}
            className="quote-hero-actions"
            style={{
              display: "flex",
              gap: "1rem",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <Link
              to="/preventivo"
              className="btn-primary"
              style={{
                padding: "1rem 2.5rem",
                width: "auto",
                fontSize: "1rem",
                display: "inline-flex",
                alignItems: "center",
                textDecoration: "none",
              }}
            >
              Chiedi un preventivo
              <ArrowRight size={18} style={{ marginLeft: "0.75rem" }} />
            </Link>
            <Link
              to="/shop"
              className="btn-secondary"
              style={{
                padding: "1rem 2.5rem",
                width: "auto",
                fontSize: "1rem",
                display: "inline-flex",
                alignItems: "center",
                textDecoration: "none",
              }}
            >
              <ShoppingCart size={18} style={{ marginRight: "0.75rem" }} />
              Vedi prezzi
            </Link>
          </motion.div>
          <motion.p
            variants={itemVariants}
            style={{ marginTop: "1.1rem", color: "var(--text-dim)", fontSize: "0.9rem" }}
          >
            Preventivo gratuito e senza login: ti rispondiamo via email.
          </motion.p>
        </motion.div>
      </section>

      {/* Purpose Section - High-Tech Professional Service Platform */}
      <section
        id="purpose"
        className="section container"
        style={{ padding: "6rem 1.5rem", position: "relative" }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          className="card"
          style={{
            padding: "4rem 3rem",
            border: "1px solid var(--border-subtle)",
            borderRadius: "2rem",
            background:
              "linear-gradient(135deg, rgba(255,255,255,0.03) 0%, transparent 100%)",
          }}
        >
          <div
            className="grid grid-cols-1 md-grid-cols-2 gap-12"
            style={{ alignItems: "center" }}
          >
            <div>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.75rem",
                  padding: "0.5rem 1rem",
                  borderRadius: "100px",
                  background: "rgba(0,229,255,0.05)",
                  border: "1px solid rgba(0,229,255,0.1)",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  color: "var(--accent)",
                  letterSpacing: "0.1em",
                  marginBottom: "2rem",
                }}
              >
                PLATFORM INFRASTRUCTURE
              </div>
              <h2
                className="title"
                style={{ fontSize: "2.5rem", marginBottom: "1.5rem" }}
              >
                Lo Scopo di <br />
                <span className="text-gradient">Matty47ghigo Studios</span>
              </h2>
              <p
                style={{
                  color: "var(--text-muted)",
                  fontSize: "1.1rem",
                  lineHeight: 1.8,
                  marginBottom: "2rem",
                }}
              >
                <strong>Matty47ghigo Studios</strong> è un ecosistema digitale
                professionale progettato per offrire soluzioni software ad alto
                impatto. La nostra piattaforma utilizza l'autenticazione sicura
                per garantire un'esperienza personalizzata e protetta.
              </p>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "1.5rem",
              }}
            >
              {[
                {
                  title: "Gestione Ordini",
                  desc: "Monitoraggio in tempo reale dei servizi acquistati.",
                },
                {
                  title: "Supporto Tecnico",
                  desc: "Sistema di ticket prioritario per assistenza diretta.",
                },
                {
                  title: "Area Download",
                  desc: "Accesso sicuro a file, plugin e bot personalizzati.",
                  // Area vera: cliente -> Dashboard Download, admin ->
                  // Area Download Utenti, non loggato -> login.
                  href: (() => {
                    try {
                      const u = JSON.parse(localStorage.getItem("user") || "null");
                      if (!u) return "/login";
                      return u.isAdmin
                        ? "/dashboard/admin-downloads"
                        : "/dashboard/downloads";
                    } catch {
                      return "/login";
                    }
                  })(),
                },
                {
                  title: "Account Sicuro",
                  desc: "Protezione dei dati tramite standard OAuth moderni.",
                },
              ].map((item, i) => {
                const CardTag = item.href ? Link : "div";
                return (
                <CardTag
                  key={i}
                  {...(item.href ? { to: item.href } : {})}
                  style={{
                    display: "block",
                    textDecoration: "none",
                    padding: "1.5rem",
                    background: "rgba(255,255,255,0.02)",
                    borderRadius: "1.25rem",
                    border: "1px solid var(--border-subtle)",
                    cursor: item.href ? "pointer" : "default",
                  }}
                >
                  <h4
                    style={{
                      fontSize: "0.9rem",
                      fontWeight: 800,
                      marginBottom: "0.5rem",
                      // Titoli delle 4 card (Gestione Ordini, Supporto
                      // Tecnico, Area Download, Account Sicuro): mai
                      // bianchi, altrimenti spariscono se lo sfondo
                      // risulta chiaro (vedi --title in index.css).
                      color: "#0090b3",
                    }}
                  >
                    {item.title}
                  </h4>
                  <p
                    style={{
                      fontSize: "0.75rem",
                      color: "var(--text-dim)",
                      lineHeight: 1.5,
                    }}
                  >
                    {item.desc}
                  </p>
                </CardTag>
                );
              })}
            </div>
          </div>
        </motion.div>
      </section>

      {/* About Section */}
      <section
        id="about"
        className="section container"
        style={{ padding: "10rem 1.5rem", position: "relative" }}
      >
        {/* Changed grid-cols-2 to grid-cols-1 md:grid-cols-2 */}
        <div
          className="grid grid-cols-1 md-grid-cols-2 gap-20"
          style={{ alignItems: "center" }}
        >
          <motion.div
            initial={{ opacity: 0, x: -50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            style={{
              position: "relative",
              maxWidth: "450px",
              margin: "0 auto",
              order: 0,
            }}
          >
            {/* On mobile (grid-cols-1), DOM order is naturally preserved (image first). This is what we want. */}
            <div
              style={{
                position: "absolute",
                inset: -20,
                background: "linear-gradient(135deg, #00e5ff 0%, #0099cc 100%)",
                borderRadius: "30px",
                opacity: 0.1,
                zIndex: 0,
                filter: "blur(20px)",
              }}
            />
            <div
              style={{
                position: "relative",
                zIndex: 1,
                aspectRatio: "4 / 5",
                borderRadius: "24px",
                overflow: "hidden",
                border: "1px solid rgba(255,255,255,0.1)",
                boxShadow: "0 20px 40px rgba(0,0,0,0.5)",
                background: "#0d0e1b",
              }}
            >
              <img
                src={profileAbout}
                alt="Mattia Ghigo durante una passeggiata in campagna"
                loading="lazy"
                decoding="async"
                style={{
                  width: "100%",
                  height: "100%",
                  display: "block",
                  objectFit: "cover",
                  objectPosition: "54% 50%",
                }}
              />
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 50 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
          >
            <h2
              className="title"
              style={{ fontSize: "2.5rem", marginBottom: "1.5rem" }}
            >
              Chi <span className="text-gradient">Sono</span>
            </h2>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1.5rem",
                color: "var(--text-muted)",
                fontSize: "1rem",
                lineHeight: 1.7,
              }}
            >
              <p>
                Sono <strong>Mattia Ghigo</strong>, sviluppatore e studente con
                una forte passione per l’informatica e la tecnologia. Mi occupo
                principalmente di sviluppo software, bot e plugin
                personalizzati, con diversi anni di esperienza pratica in{" "}
                <strong>JavaScript</strong>, <strong>Node.js</strong> e{" "}
                <strong>Discord.js</strong>. Nel tempo ho lavorato anche con C,
                Java e tecnologie web come HTML e CSS, sviluppando progetti
                reali e funzionali orientati alla soluzione di problemi
                concreti.
              </p>
              <p>
                Il mio percorso nasce dalla curiosità: ho iniziato sperimentando
                in autonomia, poi ho rafforzato le competenze con studi tecnici
                in ambito informatico e con un’esperienza diretta come tecnico
                IT, dove ho imparato a ragionare in modo pratico, strutturato e
                orientato ai risultati. Mi piace progettare sistemi chiari,
                efficienti e curati nei dettagli, che non siano solo codice ma
                strumenti utili.
              </p>
              <p>
                Sono una persona pragmatica, costante e orientata alla crescita
                continua. Studio, provo, sbaglio, miglioro. Ogni progetto per me
                è un passo avanti, sia a livello tecnico sia mentale. 🚀
              </p>
            </div>

            <div
              style={{
                marginTop: "2.5rem",
                display: "flex",
                gap: "1rem",
                flexWrap: "wrap",
              }}
            >
              {[
                "JavaScript",
                "Node.js",
                "React",
                "Discord.js",
                "MongoDB",
                "C/C++",
              ].map((tech, i) => (
                <span
                  key={i}
                  style={{
                    padding: "0.5rem 1rem",
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "50px",
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    color: "var(--text-dim)",
                  }}
                >
                  {tech}
                </span>
              ))}
            </div>

            <div
              style={{
                marginTop: "2rem",
                display: "flex",
                gap: "0.75rem",
                flexWrap: "wrap",
              }}
            >
              {[
                {
                  name: "Instagram",
                  href: "https://www.instagram.com/matty47ghigo",
                  icon: <Instagram size={18} />,
                },
                {
                  name: "Facebook",
                  href: "https://www.facebook.com/profile.php?id=61597322199167",
                  icon: <Facebook size={18} />,
                },
                {
                  name: "TikTok",
                  href: "https://www.tiktok.com/@matty47ghigo",
                  icon: (
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
                    </svg>
                  ),
                },
              ].map((social) => (
                <a
                  key={social.name}
                  href={social.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${social.name} di Matty47ghigo Studios`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    padding: "0.65rem 1rem",
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "50px",
                    fontSize: "0.85rem",
                    fontWeight: 600,
                    color: "var(--text-dim)",
                    textDecoration: "none",
                  }}
                >
                  {social.icon}
                  {social.name}
                </a>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Services Boosted */}
      <section
        id="services"
        className="section container"
        style={{ padding: "10rem 1.5rem" }}
      >
        <div style={{ textAlign: "center", marginBottom: "6rem" }}>
          <h2
            className="title"
            style={{ fontSize: "3rem", marginBottom: "1rem" }}
          >
            Service Infrastructure
          </h2>
          <p className="text-muted">Soluzioni tecniche per esigenze moderne.</p>
        </div>
        <div className="grid grid-cols-1 md-grid-cols-2 lg-grid-cols-2 gap-6">
          {/* Forced grid-cols-1 on phone, map handled naturally */}
          {[
            {
              name: "Full-Stack Dev",
              icon: <Layout />,
              desc: "Architetture scalabili con React, Next.js e Node.js.",
            },
            {
              name: "UI/UX Design",
              icon: <Settings />,
              desc: "Interfacce minimalist e premium con focus sul core-business.",
            },
            {
              name: "Database Design",
              icon: <Database />,
              desc: "Ottimizzazione e gestione dati con MongoDB e PostgreSQL.",
            },
            {
              name: "Security Audit",
              icon: <ShieldCheck />,
              desc: "Verifica e messa in sicurezza della tua infrastruttura digitale.",
            },
          ].map((s, idx) => (
            <motion.div
              key={idx}
              whileHover={{ y: -10 }}
              style={{
                padding: "2.5rem",
                background: "rgba(255,255,255,0.01)",
                borderRadius: "1.5rem",
                border: "1px solid var(--border-subtle)",
                textAlign: "center",
              }}
            >
              <div
                style={{
                  width: "50px",
                  height: "50px",
                  margin: "0 auto 1.5rem",
                  background: "white",
                  color: "black",
                  borderRadius: "1rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {s.icon}
              </div>
              <h4
                style={{
                  fontSize: "1.1rem",
                  fontWeight: 800,
                  marginBottom: "1rem",
                }}
              >
                {s.name}
              </h4>
              <p
                style={{
                  fontSize: "0.85rem",
                  color: "var(--text-muted)",
                  lineHeight: 1.6,
                }}
              >
                {s.desc}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Experience Section */}
      <section
        id="experience"
        className="section container"
        style={{ padding: "10rem 1.5rem" }}
      >
        <div style={{ marginBottom: "5rem" }}>
          <h2
            className="title"
            style={{ fontSize: "2.5rem", marginBottom: "1rem" }}
          >
            Traiettoria Professionale
          </h2>
          <p className="text-muted">
            Esperienze, formazione e certificazioni riportate nel mio CV.
          </p>
        </div>

        {/* Changed grid-cols-2 to grid-cols-1 md:grid-cols-2 */}
        <div className="grid grid-cols-1 md-grid-cols-2 gap-10">
          <div className="flex-col gap-6">
            <h3
              style={{
                fontSize: "1rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.2em",
                color: "var(--text-dim)",
                marginBottom: "1rem",
              }}
            >
              Esperienza Lavorativa
            </h3>
            {experience.map((exp, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -20 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="card"
                style={{
                  padding: "2rem",
                  display: "flex",
                  gap: "1.5rem",
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    background: "rgba(255,255,255,0.05)",
                    padding: "0.75rem",
                    borderRadius: "12px",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {exp.icon}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      flexWrap: "wrap",
                      gap: "0.25rem 1rem",
                      marginBottom: "0.5rem",
                    }}
                  >
                    <h4 style={{ fontSize: "1.125rem", fontWeight: 700 }}>
                      {exp.company}
                    </h4>
                    <span
                      style={{
                        fontSize: "0.7rem",
                        color: "var(--text-dim)",
                        fontWeight: 800,
                        textTransform: "uppercase",
                      }}
                    >
                      {exp.period}
                    </span>
                  </div>
                  <p
                    style={{
                      fontSize: "0.9rem",
                      color: "var(--text-muted)",
                      marginBottom: "0.75rem",
                    }}
                  >
                    {exp.role}
                    {exp.location && (
                      <span style={{ color: "var(--text-dim)" }}>
                        {" "}
                        · {exp.location}
                      </span>
                    )}
                  </p>
                  <p
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--text-dim)",
                      lineHeight: 1.6,
                    }}
                  >
                    {exp.desc}
                  </p>
                  {exp.details && (
                    <ul
                      style={{
                        marginTop: "0.75rem",
                        paddingLeft: "1.1rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.35rem",
                      }}
                    >
                      {exp.details.map((detail, k) => (
                        <li
                          key={k}
                          style={{
                            fontSize: "0.78rem",
                            color: "var(--text-dim)",
                            lineHeight: 1.5,
                          }}
                        >
                          {detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </motion.div>
            ))}
          </div>

          <div className="flex-col gap-6">
            <h3
              style={{
                fontSize: "1rem",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.2em",
                color: "var(--text-dim)",
                marginBottom: "1rem",
              }}
            >
              Formazione e Certificazioni
            </h3>
            {education.map((edu, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: 20 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="card"
                style={{ padding: "2rem" }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: "0.25rem 1rem",
                    marginBottom: "1rem",
                  }}
                >
                  <h4 style={{ fontSize: "1.125rem", fontWeight: 700 }}>
                    {edu.title}
                  </h4>
                  <span
                    style={{
                      fontSize: "0.7rem",
                      color: "var(--text-dim)",
                      fontWeight: 800,
                    }}
                  >
                    {edu.period}
                  </span>
                </div>
                <p
                  style={{
                    fontSize: "0.9rem",
                    color: "var(--text-muted)",
                    marginBottom: "1rem",
                  }}
                >
                  {edu.institution}
                </p>
                {edu.details && (
                  <ul
                    style={{
                      paddingLeft: "1.1rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.35rem",
                    }}
                  >
                    {edu.details.map((d, k) => (
                      <li
                        key={k}
                        style={{
                          fontSize: "0.78rem",
                          color: "var(--text-dim)",
                          lineHeight: 1.5,
                        }}
                      >
                        {d}
                      </li>
                    ))}
                  </ul>
                )}
              </motion.div>
            ))}

            <div className="card" style={{ marginTop: "2rem" }}>
              <h4
                style={{
                  fontSize: "0.7rem",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "0.15em",
                  color: "var(--text-dim)",
                  marginBottom: "1rem",
                }}
              >
                Attestati e corsi brevi
              </h4>
              <div
                style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}
              >
                {certifications.map((cert, k) => (
                  <span
                    key={k}
                    style={{
                      fontSize: "0.65rem",
                      background: "rgba(255,255,255,0.03)",
                      padding: "0.4rem 0.75rem",
                      borderRadius: "50px",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-muted)",
                      lineHeight: 1.4,
                    }}
                  >
                    {cert}
                  </span>
                ))}
              </div>
            </div>

            <div
              className="card"
              style={{
                marginTop: "2rem",
                background:
                  "linear-gradient(135deg, rgba(255,255,255,0.05) 0%, transparent 100%)",
                borderStyle: "dashed",
              }}
            >
              <div
                className="flex-center"
                style={{ padding: "2rem", textAlign: "center", gap: "1rem" }}
              >
                <ShieldCheck size={32} style={{ opacity: 0.3 }} />
                <p style={{ fontSize: "0.8rem", color: "var(--text-dim)" }}>
                  Sempre in aggiornamento con le ultime tecnologie
                  industrial-grade.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Shop CTA Section */}
      <section
        style={{
          padding: "6rem 1.5rem",
          background:
            "linear-gradient(180deg, transparent 0%, rgba(0,229,255,0.05) 100%)",
        }}
      >
        <div
          className="container"
          style={{ maxWidth: "800px", margin: "0 auto", textAlign: "center" }}
        >
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.75rem",
                padding: "0.5rem 1rem",
                borderRadius: "100px",
                background: "rgba(0,229,255,0.1)",
                border: "1px solid rgba(0,229,255,0.2)",
                fontSize: "0.75rem",
                fontWeight: 700,
                color: "#00e5ff",
                letterSpacing: "0.05em",
                marginBottom: "1.5rem",
              }}
            >
              <ShoppingCart size={14} />
              SERVICE SHOP DISPONIBILE
            </div>
            <h2
              className="title"
              style={{ fontSize: "2.5rem", marginBottom: "1rem" }}
            >
              Scopri tutti i nostri{" "}
              <span className="text-gradient">Servizi</span>
            </h2>
            <p
              style={{
                fontSize: "1.1rem",
                color: "var(--text-muted)",
                marginBottom: "2.5rem",
                lineHeight: 1.7,
              }}
            >
              Dallo sviluppo web alla configurazione server, dai bot Discord
              alle consulenze tecniche. Trova la soluzione perfetta per le tue
              esigenze.
            </p>
            <Link
              to="/shop"
              className="btn-primary"
              style={{
                padding: "1rem 2.5rem",
                width: "auto",
                fontSize: "1rem",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              <ShoppingCart size={18} />
              Accedi allo Shop
              <ArrowRight size={18} />
            </Link>
          </motion.div>
        </div>
      </section>

      {/* Progetti - progetti reali da GitHub, descrizioni verificate dai README/descrizioni dei repo */}
      <section
        id="projects"
        className="section container"
        style={{ padding: "6rem 1.5rem", position: "relative" }}
      >
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
        >
          <div
            style={{
              fontSize: "0.75rem",
              fontWeight: 700,
              color: "#00e5ff",
              letterSpacing: "0.1em",
              marginBottom: "1rem",
              textTransform: "uppercase",
            }}
          >
            Progetti
          </div>
          <h2
            className="title"
            style={{ fontSize: "2.5rem", marginBottom: "1rem" }}
          >
            Lavori <span className="text-gradient">reali</span>
          </h2>
          <p
            style={{
              fontSize: "1.1rem",
              color: "var(--text-muted)",
              marginBottom: "2.5rem",
              lineHeight: 1.7,
              maxWidth: "650px",
            }}
          >
            Una selezione dei progetti pubblicati su GitHub: sviluppo web,
            plugin Minecraft e bot Discord. Ogni progetto è aperto e
            consultabile nel repository.
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: "1.5rem",
            }}
          >
            <div className="card" style={{ padding: "2rem", borderRadius: "1.5rem" }}>
              <h3 style={{ fontSize: "1.25rem", marginBottom: "0.75rem" }}>
                Serra Baden-Powell Savona
              </h3>
              <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.5rem" }}>
                Piattaforma di prenotazioni per la Serra dei Giardini Robert
                Baden-Powell di Savona, con React, Node.js, MongoDB e Google
                OAuth.
              </p>
              <a
                href="https://github.com/Matty47ghigo/serra-badenpowell-savona"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontWeight: 600 }}
              >
                Vedi su GitHub →
              </a>
            </div>
            <div className="card" style={{ padding: "2rem", borderRadius: "1.5rem" }}>
              <h3 style={{ fontSize: "1.25rem", marginBottom: "0.75rem" }}>
                AdvancedModerationSystem
              </h3>
              <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.5rem" }}>
                Plugin di moderazione avanzata per server Minecraft: warn,
                mute, chat staff privata e rilevamento automatico di CAPS.
              </p>
              <a
                href="https://github.com/Matty47ghigo/AdvancedModerationSystem"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontWeight: 600 }}
              >
                Vedi su GitHub →
              </a>
            </div>
            <div className="card" style={{ padding: "2rem", borderRadius: "1.5rem" }}>
              <h3 style={{ fontSize: "1.25rem", marginBottom: "0.75rem" }}>
                Matty47ghigo Website
              </h3>
              <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.5rem" }}>
                Questo sito: portfolio e shop con React, Vite, Node.js e
                Tailwind, con checkout Stripe.
              </p>
              <a
                href="https://github.com/Matty47ghigo/Matty47ghigo-website"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontWeight: 600 }}
              >
                Vedi su GitHub →
              </a>
            </div>
            <div className="card" style={{ padding: "2rem", borderRadius: "1.5rem" }}>
              <h3 style={{ fontSize: "1.25rem", marginBottom: "0.75rem" }}>
                ArticalMc
              </h3>
              <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.5rem" }}>
                Bot Discord per ticket di supporto.
              </p>
              <a
                href="https://github.com/Matty47ghigo/ArticalMc"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontWeight: 600 }}
              >
                Vedi su GitHub →
              </a>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Footer */}
      <footer
        id="contact"
        style={{
          textAlign: "center",
          padding: "10rem 1.5rem",
          background: "#020202",
          borderTop: "1px solid var(--border-subtle)",
        }}
      >
        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
        >
          <h2
            className="title"
            style={{ fontSize: "3.5rem", marginBottom: "1.5rem" }}
          >
            Let's build the <span className="text-gradient">Future</span>.
          </h2>
          <p
            style={{
              marginBottom: "3.5rem",
              color: "var(--text-muted)",
              fontSize: "1.1rem",
            }}
          >
            Disponibile per consulenze e collaborazioni strategiche.
          </p>
          <Link
            to="/preventivo"
            className="btn-primary"
            style={{
              width: "auto",
              padding: "1.25rem 3.5rem",
              display: "inline-flex",
              fontSize: "1.1rem",
              textDecoration: "none",
            }}
          >
            Chiedi un preventivo
          </Link>

          <div
            style={{
              marginTop: "8rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "2rem",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
              }}
            >
              <div
                style={{
                  fontWeight: 900,
                  fontSize: "0.9rem",
                  letterSpacing: "0.2em",
                  textTransform: "uppercase",
                }}
              >
                Matty47ghigo Studios
              </div>
              <div style={{ fontSize: "0.65rem", color: "var(--text-dim)" }}>
                <Link
                  to="/candidature"
                  style={{
                    color: "var(--text-dim)",
                    textDecoration: "none",
                    marginRight: "1rem",
                  }}
                >
                  Lavora con noi
                </Link>
                <Link
                  to="/privacy"
                  style={{
                    color: "var(--text-dim)",
                    textDecoration: "none",
                    marginRight: "1rem",
                  }}
                >
                  Privacy
                </Link>
                <Link
                  to="/refund"
                  style={{
                    color: "var(--text-dim)",
                    textDecoration: "none",
                    marginRight: "1rem",
                  }}
                >
                  Reso
                </Link>
                <Link
                  to="/terms"
                  style={{ color: "var(--text-dim)", textDecoration: "none", marginRight: "1rem" }}
                >
                  Termini
                </Link>
                <a
                  href="https://status.matty47ghigo-studios.it"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--text-dim)", textDecoration: "none" }}
                >
                  Stato servizi
                </a>
              </div>
            </div>
            <div
              style={{
                opacity: 0.3,
                fontSize: "0.7rem",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.3em",
              }}
            >
              &copy; 2026 Matty47ghigo Studios. Crafted with Precision.
            </div>
            <div style={{ display: "flex", gap: "1.5rem" }}>
              <Github size={18} style={{ opacity: 0.5 }} />
              <Globe size={18} style={{ opacity: 0.5 }} />
            </div>
          </div>
        </motion.div>
      </footer>

      {/* Newsletter Popup */}
      <AnimatePresence>
        {showNewsletterPopup && (
          <div
            className="newsletter-popup-overlay"
            style={{
              position: "fixed",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 10001,
              padding: "1.5rem",
              background: "rgba(0,0,0,0.85)",
              backdropFilter: "blur(12px)",
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 40 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 40 }}
              className="card liquid-glass newsletter-popup-card"
              style={{
                width: "100%",
                maxWidth: "500px",
                padding: "3rem 2rem",
                position: "relative",
                borderRadius: "2.5rem",
                border: "1px solid rgba(255,255,255,0.1)",
                textAlign: "center",
                boxShadow: "0 40px 100px rgba(0,0,0,0.5)",
              }}
            >
              <button
                onClick={handleNewsletterDismiss}
                aria-label="Chiudi"
                className="newsletter-popup-close"
                style={{
                  position: "absolute",
                  top: "1.5rem",
                  right: "1.5rem",
                  width: "44px",
                  height: "44px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "none",
                  color: "var(--text-dim)",
                  cursor: "pointer",
                }}
              >
                <X size={24} />
              </button>

              <div
                className="newsletter-popup-icon"
                style={{
                  width: "64px",
                  height: "64px",
                  background: "rgba(0,229,255,0.1)",
                  borderRadius: "22px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 2rem",
                  color: "var(--accent)",
                }}
              >
                <Mail size={32} />
              </div>

              <h2
                className="title newsletter-popup-title"
                style={{
                  fontSize: "2.2rem",
                  marginBottom: "1rem",
                  lineHeight: 1.1,
                }}
              >
                Un Regalo <span className="text-gradient">per Te</span>
              </h2>
              <p
                style={{
                  color: "var(--text-muted)",
                  marginBottom: "2.5rem",
                  fontSize: "1rem",
                  lineHeight: 1.6,
                }}
              >
                Scegli il tuo regalo di benvenuto:{" "}
                <b style={{ color: "white" }}>€30 di sconto sul sito</b>{" "}
                oppure{" "}
                <b style={{ color: "white" }}>una consulenza gratis</b>
                . Iscriviti e ricevi il codice via email!
              </p>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                  marginBottom: "1.5rem",
                  textAlign: "left",
                }}
              >
                <button
                  type="button"
                  className="newsletter-gift-option"
                  onClick={() => handleNewsletterGiftChange("sconto30")}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.25rem",
                    padding: "1rem 1.25rem",
                    borderRadius: "1.25rem",
                    cursor: "pointer",
                    textAlign: "left",
                    background:
                      newsletterGift === "sconto30"
                        ? "rgba(0,229,255,0.08)"
                        : "rgba(255,255,255,0.02)",
                    border:
                      newsletterGift === "sconto30"
                        ? "2px solid var(--accent)"
                        : "1px solid rgba(255,255,255,0.1)",
                    color: "white",
                  }}
                >
                  <b>
                    {newsletterGift === "sconto30" ? "✓ " : ""}€30 di sconto
                    sul sito
                  </b>
                  <span
                    style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}
                  >
                    Codice SCONTO30: €30 di sconto su qualsiasi servizio o
                    prodotto dello store (non valido per le consulenze).
                  </span>
                </button>
                <button
                  type="button"
                  className="newsletter-gift-option"
                  onClick={() => handleNewsletterGiftChange("gratis")}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.25rem",
                    padding: "1rem 1.25rem",
                    borderRadius: "1.25rem",
                    cursor: "pointer",
                    textAlign: "left",
                    background:
                      newsletterGift === "gratis"
                        ? "rgba(0,229,255,0.08)"
                        : "rgba(255,255,255,0.02)",
                    border:
                      newsletterGift === "gratis"
                        ? "2px solid var(--accent)"
                        : "1px solid rgba(255,255,255,0.1)",
                    color: "white",
                  }}
                >
                  <b>
                    {newsletterGift === "gratis" ? "✓ " : ""}Consulenza gratis
                  </b>
                  <span
                    style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}
                  >
                    Scegli quale consulenza e quante ore (max 2 ore gratis):
                    il codice che ricevi via email copre proprio quella
                    consulenza per quelle ore.
                  </span>
                </button>

                {newsletterGift === "gratis" && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                      padding: "0.75rem 1rem",
                      borderRadius: "1.25rem",
                      border: "1px solid rgba(255,255,255,0.1)",
                      background: "rgba(255,255,255,0.02)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.35rem",
                      }}
                    >
                      {[
                        ["consulenza-sviluppo", "Sviluppo Software — €30/ora"],
                        ["consulenza-infra", "Infrastruttura IT — €40/ora"],
                        ["consulenza-gaming", "Gaming Community — €25/ora"],
                        ["consulenza-social-media-manager", "Social Media Manager — €20/ora"],
                        ["consulenza-strategia-contenuti-tendenze", "Strategia Contenuti/Tendenze — €25/ora"],
                        ["consulenza-gestione-profilo-instagram-tiktok", "Gestione Profilo Instagram/TikTok — €20/ora"],
                      ].map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className="newsletter-gift-product"
                          onClick={() =>
                            handleNewsletterGiftProductChange(value)
                          }
                          style={{
                            minHeight: "44px",
                            padding: "0.5rem 0.75rem",
                            borderRadius: "50px",
                            cursor: "pointer",
                            textAlign: "left",
                            color: "white",
                            background:
                              newsletterGiftProduct === value
                                ? "rgba(0,229,255,0.15)"
                                : "transparent",
                            border:
                              newsletterGiftProduct === value
                                ? "1px solid var(--accent)"
                                : "1px solid rgba(255,255,255,0.1)",
                          }}
                        >
                          {newsletterGiftProduct === value ? "✓ " : ""}
                          {label}
                        </button>
                      ))}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: "0.4rem",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "0.85rem",
                          color: "var(--text-muted)",
                        }}
                      >
                        Ore:
                      </span>
                      {[1, 2].map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => handleNewsletterGiftHoursChange(h)}
                          className="newsletter-hours-btn"
                          style={{
                            minWidth: "44px",
                            minHeight: "44px",
                            padding: "0.5rem",
                            fontSize: "1rem",
                            borderRadius: "50px",
                            cursor: "pointer",
                            color: "white",
                            background:
                              newsletterGiftHours === h
                                ? "rgba(0,229,255,0.15)"
                                : "transparent",
                            border:
                              newsletterGiftHours === h
                                ? "1px solid var(--accent)"
                                : "1px solid rgba(255,255,255,0.1)",
                          }}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <form
                onSubmit={handleNewsletterSubscribe}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "1rem",
                }}
              >
                <input
                  type="email"
                  placeholder="La tua email migliore"
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  required
                  className="input-field"
                  style={{
                    padding: "1.1rem 1.5rem",
                    borderRadius: "50px",
                    background: "rgba(255,255,255,0.02)",
                    textAlign: "center",
                  }}
                />
                <button
                  type="submit"
                  disabled={newsletterLoading}
                  className="btn-primary"
                  style={{
                    padding: "1.1rem",
                    borderRadius: "50px",
                    width: "100%",
                    fontSize: "1rem",
                  }}
                >
                  {newsletterLoading ? (
                    <Loader2 size={24} className="animate-spin" />
                  ) : newsletterGift === "gratis"
                    ? "Ottieni la Consulenza Gratis"
                    : "Ottieni lo Sconto 30€"}
                </button>
              </form>

              <AnimatePresence>
                {newsletterStatus.message && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    style={{
                      marginTop: "1.5rem",
                      fontSize: "0.9rem",
                      fontWeight: 600,
                      color:
                        newsletterStatus.type === "success"
                          ? "#22c55e"
                          : "#ef4444",
                    }}
                  >
                    {newsletterStatus.message}
                  </motion.div>
                )}
              </AnimatePresence>

              <p
                style={{
                  marginTop: "2rem",
                  fontSize: "0.75rem",
                  color: "var(--text-dim)",
                }}
              >
                Nessuno spam. Solo aggiornamenti importanti e offerte esclusive.
              </p>
              <EmailSpamNotice style={{ marginTop: "1rem", fontSize: "0.78rem" }} />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Badge "Sconto 30%" in angolo: il pop-up ridotto, cliccabile per
          riaprirlo e chiudibile definitivamente con la X. */}
      <AnimatePresence>
        {newsletterMinimized && !showNewsletterPopup && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="newsletter-badge"
            style={{
              position: "fixed",
              right: "1.25rem",
              bottom: "1.25rem",
              zIndex: 1999,
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.75rem 1rem",
              borderRadius: "50px",
              border: "1px solid var(--accent)",
              background: "#050505",
              color: "white",
              fontWeight: 800,
              boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
            }}
          >
            <button
              type="button"
              onClick={handleNewsletterReopen}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                background: "transparent",
                border: "none",
                color: "white",
                fontWeight: 800,
                fontSize: "inherit",
                cursor: "pointer",
                padding: 0,
                minHeight: "44px",
              }}
            >
              <span>🎁 Sconto 30%</span>
            </button>
            <button
              type="button"
              onClick={handleNewsletterCloseForever}
              title="Chiudi"
              aria-label="Chiudi definitivamente"
              className="newsletter-badge-close"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "transparent",
                border: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
                padding: 0,
                minWidth: "44px",
                minHeight: "44px",
              }}
            >
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Home;
