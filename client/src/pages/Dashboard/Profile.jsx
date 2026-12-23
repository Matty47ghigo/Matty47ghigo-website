import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  User,
  Mail,
  Lock,
  MapPin,
  Globe,
  Github,
  Chrome,
  MessageSquare,
  Save,
  ShieldCheck,
  AlertCircle,
  Trash2,
  Shield,
  X,
  Copy,
  CreditCard,
  Send,
  Phone,
} from "lucide-react";
import api from "../../utils/api";
import CreditCardForm from "../../components/CreditCard";
import TelegramBotLogin from "../../components/TelegramBotLogin";
import PhoneVerification from "../../components/PhoneVerification";
import EmailVerification from "../../components/EmailVerification";

const Profile = () => {
  const [user, setUser] = useState(
    JSON.parse(localStorage.getItem("user") || "{}"),
  );
  const [is2FAEnabled, setIs2FAEnabled] = useState(user.isTwoFactorEnabled);
  const [show2FAModal, setShow2FAModal] = useState(false);
  const [qrCode, setQrCode] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [backupCodes, setBackupCodes] = useState([]);
  const [manualSecret, setManualSecret] = useState("");
  const [backupCodesCount, setBackupCodesCount] = useState(user.twoFactorBackupCodesCount ?? null);
  const [securityPassword, setSecurityPassword] = useState("");
  const [securityCode, setSecurityCode] = useState("");
  const [twoFactorStatus, setTwoFactorStatus] = useState(null);
  const [securityTempId, setSecurityTempId] = useState("");
  const [securityMessage, setSecurityMessage] = useState(null);
  const [pendingSecurityAction, setPendingSecurityAction] = useState(null);
  const showSecurity = (text, ok = false) => setSecurityMessage({ text, ok });
  const [emailDraft, setEmailDraft] = useState("");
  const [emailVerification, setEmailVerification] = useState({ token: "", verified: false });

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [newSocialPassword, setNewSocialPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const isSocialUser = user.provider !== "standard";

  // Address and CAP state
  const [address, setAddress] = useState(user.address || "");
  const [cap, setCap] = useState(user.cap || "");
  const [phone, setPhone] = useState(user.phone || "");
  const [phoneVerification, setPhoneVerification] = useState({ enabled: false, token: "", verified: false });
  const [profilePicture, setProfilePicture] = useState(user.picture || "");
  // Solo una foto scelta ora dall'utente diventa manuale. Salvare
  // indirizzo/telefono non deve fissare la foto Google come manuale.
  const [manualPictureDraft, setManualPictureDraft] = useState(null);

  // Credit Card state
  const [savedCard, setSavedCard] = useState(user.savedCard || null);

  const handleSave = async () => {
    try {
      const res = await api.patch(`/api/users/${user._id}`, {
        address,
        cap,
        ...(manualPictureDraft
          ? { pictureAction: "manual", picture: manualPictureDraft }
          : {}),
      });
      const updatedUser = res.data.user || { ...user, address, cap };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setUser(updatedUser);
      setProfilePicture(updatedUser.picture || "");
      setManualPictureDraft(null);
      alert("Profilo aggiornato con successo!");
    } catch (err) {
      alert(
        "Errore durante il salvataggio: " +
          (err.response?.data?.message || err.message),
      );
    }
  };

  // Handle saving credit card
  const handleSaveCard = async (cardData) => {
    try {
      const res = await api.patch(`/api/users/${user._id}`, {
        savedCard: cardData,
      });
      setSavedCard(cardData);
      const updatedUser = { ...user, savedCard: cardData };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setUser(updatedUser);
      alert("Carta di credito salvata con successo!");
    } catch (err) {
      alert(
        "Errore durante il salvataggio della carta: " +
          (err.response?.data?.message || err.message),
      );
    }
  };

  const handlePictureUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setProfilePicture(reader.result);
      setManualPictureDraft(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleUseGooglePicture = async () => {
    try {
      const res = await api.patch(`/api/users/${user._id}`, {
        pictureAction: "google",
      });
      const updatedUser = res.data.user;
      setUser(updatedUser);
      setProfilePicture(updatedUser.picture || "");
      setManualPictureDraft(null);
      localStorage.setItem("user", JSON.stringify(updatedUser));
      alert("Ora usi la foto Google: se la cambi su Google, si aggiorna al prossimo accesso Google.");
    } catch (err) {
      alert(err.response?.data?.message || "Errore cambio foto");
    }
  };

  const handleRemoveManualPicture = async () => {
    try {
      const res = await api.patch(`/api/users/${user._id}`, {
        pictureAction: "remove-manual",
      });
      const updatedUser = res.data.user;
      setUser(updatedUser);
      setProfilePicture(updatedUser.picture || "");
      setManualPictureDraft(null);
      localStorage.setItem("user", JSON.stringify(updatedUser));
      alert("Foto manuale rimossa.");
    } catch (err) {
      alert(err.response?.data?.message || "Errore rimozione foto");
    }
  };

  // --- Sicurezza / Autenticazione a due fattori (2FA) ---
  const refresh2FAStatus = async () => {
    try {
      const res = await api.get("/api/auth/2fa/status");
      setIs2FAEnabled(!!res.data.enabled);
      setBackupCodesCount(res.data.backupCodesCount);
      setTwoFactorStatus(res.data);
      return res.data;
    } catch { /* stato gia' noto dall'utente */ return null; }
  };

  const setup2FA = async () => {
    setLoading(true);
    try {
      const response = await api.post("/api/auth/2fa/setup", {});
      if (!response.data?.qrCode) throw new Error("QR Code mancante nella risposta");
      setQrCode(response.data.qrCode);
      setManualSecret(response.data.secret || "");
      setShow2FAModal(true);
      setVerificationCode("");
      setBackupCodes([]);
    } catch (error) {
      alert(error.response?.data?.message || "Errore durante il setup 2FA");
    } finally {
      setLoading(false);
    }
  };

  const verify2FA = async () => {
    const code = verificationCode.replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) {
      alert("Inserisci un codice valido di 6 cifre numeriche");
      return;
    }
    setLoading(true);
    try {
      const response = await api.post("/api/auth/2fa/verify", { token: code });
      setBackupCodes(response.data.backupCodes || []);
      if ((response.data.backupCodes || []).length) setBackupCodesCount(response.data.backupCodes.length);
      refresh2FAStatus();
      setIs2FAEnabled(true);
      const updatedUser = { ...user, isTwoFactorEnabled: true };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setUser(updatedUser);
    } catch (error) {
      alert(error.response?.data?.message || "Codice non valido");
    } finally {
      setLoading(false);
    }
  };

  const disable2FA = async (confirmed = false) => {
    if (twoFactorStatus?.hasPassword && !securityPassword) {
      showSecurity("Inserisci prima la password account qui sopra.");
      document.getElementById("security-password")?.focus(); return;
    }
    if (!securityCode.trim()) {
      showSecurity("Inserisci il codice 2FA attuale: app autenticazione, codice email appena ricevuto, SMS o un codice backup.");
      document.getElementById("security-code")?.focus(); return;
    }
    if (!confirmed) {
      setPendingSecurityAction({ kind: "disable" });
      showSecurity("Premi Conferma qui sotto per disattivare completamente la 2FA.");
      document.getElementById("security-confirm")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setPendingSecurityAction(null);
    setLoading(true);
    try {
      const res = await api.post("/api/auth/2fa/disable", {
        password: securityPassword,
        token: securityCode.trim(), tempId: securityTempId || undefined,
      });
      setIs2FAEnabled(false);
      setTwoFactorStatus((prev) => prev ? { ...prev, enabled: false, methods: [] } : prev);
      setBackupCodesCount(0);
      setSecurityPassword("");
      setSecurityCode("");
      const updatedUser = { ...user, isTwoFactorEnabled: false };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setUser(updatedUser);
      setSecurityTempId("");
      await refresh2FAStatus();
      showSecurity(res.data.message, true);
    } catch (err) {
      showSecurity(err.response?.data?.message || "Password o codice errati: controlla e riprova.");
    } finally {
      setLoading(false);
    }
  };

  const regenerateBackupCodes = async (confirmed = false) => {
    if (twoFactorStatus?.hasPassword && !securityPassword) {
      showSecurity("Inserisci prima la password account qui sopra.");
      document.getElementById("security-password")?.focus(); return;
    }
    if (!securityCode.trim()) {
      showSecurity("Inserisci il codice 2FA attuale: app autenticazione, codice email appena ricevuto, SMS o un codice backup.");
      document.getElementById("security-code")?.focus(); return;
    }
    if (!confirmed) {
      setPendingSecurityAction({ kind: "backup" });
      showSecurity("Premi Conferma qui sotto: genero nuovi codici backup e i vecchi smettono di funzionare.");
      return;
    }
    setPendingSecurityAction(null);
    setLoading(true);
    try {
      const res = await api.post("/api/auth/2fa/backup-codes", {
        password: securityPassword,
        token: securityCode.trim(), tempId: securityTempId || undefined,
      });
      setBackupCodes(res.data.backupCodes || []);
      setBackupCodesCount((res.data.backupCodes || []).length);
      setSecurityPassword("");
      setSecurityCode("");
      setSecurityTempId("");
      setShow2FAModal(true);
      showSecurity("Nuovi codici backup generati: salvali ora, si vedono una volta sola.", true);
    } catch (err) {
      showSecurity(err.response?.data?.message || "Password o codice errati: controlla e riprova.");
    } finally {
      setLoading(false);
    }
  };

  const sendSecurityCode = async (method) => {
    try {
      const res = await api.post("/api/auth/2fa/send-method-code", { method });
      setSecurityTempId(res.data.tempId || "");
      showSecurity(`${res.data.message} Inseriscilo nel campo codice qui sopra entro 5 minuti, poi premi l'azione che vuoi fare.`, true);
      document.getElementById("security-code")?.focus();
    } catch (err) {
      showSecurity(err.response?.data?.message || "Invio codice non riuscito");
    }
  };

  const revokeRememberedDevice = async (id) => {
    setLoading(true);
    try {
      const res = await api.post("/api/auth/2fa/remembered-devices/revoke", id ? { id } : { all: true });
      await refresh2FAStatus();
      showSecurity(res.data.message, true);
    } catch (err) {
      showSecurity(err.response?.data?.message || "Revoca dispositivo non riuscita");
    } finally { setLoading(false); }
  };

  const toggleTwoFactorMethod = async (method) => {
    // Stato fresco: se il numero e' stato appena collegato/verificato
    // in questa pagina, SMS deve risultare subito disponibile.
    const fresh = await refresh2FAStatus();
    const status = fresh || twoFactorStatus;
    const methods = status?.methods || [];
    const active = methods.includes(method);
    if (!active && method === "totp") { setup2FA(); return; }
    const next = active ? methods.filter((m) => m !== method) : [...methods, method];
    if (is2FAEnabled && !next.length) {
      showSecurity("Lascia almeno un metodo attivo, oppure spegni la 2FA con il pulsante dedicato.");
      return;
    }
    if (!active && method !== "totp" && !status?.available?.[method]) {
      showSecurity(method === "sms"
        ? "Per aggiungere SMS collega e verifica prima il numero nella sezione Telefono qui sopra, poi riprova."
        : "Per aggiungere email serve un indirizzo email verificato.");
      return;
    }
    if (is2FAEnabled && ((status?.hasPassword && !securityPassword) || !securityCode.trim())) {
      showSecurity("Prima inserisci password account e codice 2FA attuale nei campi sotto i metodi, poi premi di nuovo Aggiungi.");
      const field = document.getElementById(status?.hasPassword && !securityPassword ? "security-password" : "security-code");
      field?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => field?.focus(), 350);
      return;
    }
    if (pendingSecurityAction?.kind !== "toggle" || pendingSecurityAction?.method !== method) {
      setPendingSecurityAction({ kind: "toggle", method });
      showSecurity(active
        ? "Premi Conferma qui sotto per scollegare questo metodo dalla 2FA. Email/numero restano collegati all'account."
        : "Premi Conferma qui sotto per aggiungere questo metodo alla 2FA.");
      document.getElementById("security-confirm")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setPendingSecurityAction(null);
    setLoading(true);
    try {
      const res = await api.post("/api/auth/2fa/methods", {
        methods: next,
        password: securityPassword,
        token: securityCode.trim(),
        tempId: securityTempId || undefined,
      });
      if (res.data.backupCodes?.length) {
        setBackupCodes(res.data.backupCodes);
        setBackupCodesCount(res.data.backupCodes.length);
        setShow2FAModal(true);
      }
      setSecurityCode("");
      setSecurityTempId("");
      await refresh2FAStatus();
      showSecurity(res.data.message, true);
    } catch (err) {
      showSecurity(err.response?.data?.message || "Modifica metodi 2FA non riuscita");
    } finally { setLoading(false); }
  };

  const saveVerifiedEmail = async () => {
    if (!emailVerification.verified) { alert("Verifica la email con il codice prima di salvarla."); return; }
    try {
      const res = await api.post("/api/auth/profile/email", {
        email: emailDraft,
        emailVerificationToken: emailVerification.token,
      });
      setUser(res.data.user);
      localStorage.setItem("user", JSON.stringify(res.data.user));
      alert(res.data.message);
      refresh2FAStatus();
    } catch (err) {
      alert(err.response?.data?.message || "Salvataggio email non riuscito");
    }
  };

  const handleSetPassword = async () => {
    if (!newSocialPassword) return;
    try {
      const res = await api.post("/api/auth/set-password", {
        userId: user._id,
        password: newSocialPassword,
      });
      alert(res.data.message);
      setShowPasswordModal(false);
      const updatedUser = { ...user, hasPassword: true, authMethods: { ...(user.authMethods || {}), password: true } };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setUser(updatedUser);
    } catch (err) {
      alert("Errore impostazione password");
    }
  };

  const handleLink = (provider) => {
    const authUrls = {
      github: `https://github.com/login/oauth/authorize?client_id=${import.meta.env.VITE_GITHUB_CLIENT_ID || "Ov23liaNFwaY3610bNBP"}&scope=read:user%20user:email&redirect_uri=${encodeURIComponent(window.location.origin + "/callback")}&state=github`,
      discord: `https://discord.com/oauth2/authorize?client_id=${import.meta.env.VITE_DISCORD_CLIENT_ID || "1468322361093914882"}&response_type=code&redirect_uri=${encodeURIComponent(window.location.origin + "/callback")}&scope=identify%20email&state=discord`,
      google: `https://accounts.google.com/o/oauth2/v2/auth?client_id=${import.meta.env.VITE_GOOGLE_CLIENT_ID}&redirect_uri=${encodeURIComponent(window.location.origin + "/callback")}&response_type=code&scope=openid%20email%20profile&state=google&prompt=select_account`,
    };
    // Store linking state to handle in callback
    localStorage.setItem("linking", "true");
    localStorage.setItem("linking_provider", provider);
    localStorage.setItem("auth_provider", provider);
    window.location.href = authUrls[provider];
  };

  // Metodi di accesso aggiornati dal server (password, social collegati).
  useEffect(() => {
    api.get("/api/auth/me")
      .then((res) => {
        if (res.data?.user) {
          setUser(res.data.user);
          localStorage.setItem("user", JSON.stringify(res.data.user));
          setIs2FAEnabled(res.data.user.isTwoFactorEnabled);
          setPhone(res.data.user.phone || "");
          setProfilePicture(res.data.user.picture || "");
          if (res.data.user.twoFactorBackupCodesCount != null) {
            setBackupCodesCount(res.data.user.twoFactorBackupCodesCount);
          }
        }
      })
      .catch(() => {});
    refresh2FAStatus();
    if (window.location.pathname.endsWith("/security")) {
      setTimeout(() => document.getElementById("sicurezza-2fa")?.scrollIntoView({ behavior: "smooth" }), 300);
    }
  }, []);

  const authMethods = user.authMethods || {
    password: !!user.hasPassword || !!user.passwordHash,
    google: !!user.linkedAccounts?.google || user.provider === "google",
    github: !!user.linkedAccounts?.github || user.provider === "github",
    discord: !!user.linkedAccounts?.discord || user.provider === "discord",
    telegram: !!user.linkedAccounts?.telegram || user.provider === "telegram",
    phone: !!user.phone,
  };

  // Salva/rimuovi il numero per accedere anche col telefono
  // (stessa password dell'account).
  const sourceLabel = {
    email: "registrazione con email",
    registrazione: "registrazione",
    profilo: "inserito da te nel Profilo",
    google: "Google",
    github: "GitHub",
    discord: "Discord",
    telegram: "Telegram",
  };

  const handleSavePhone = async (value) => {
    const normalized = String(value || "").replace(/[\s().-]/g, "");
    const current = String(user.phone || "").replace(/[\s().-]/g, "");
    if (value && normalized !== current && phoneVerification.enabled && !phoneVerification.verified) {
      alert("Verifica il nuovo numero con il codice SMS prima di salvarlo.");
      return;
    }
    try {
      const res = await api.patch(`/api/users/${user._id}`, {
        phone: value,
        ...(phoneVerification.token ? { phoneVerificationToken: phoneVerification.token } : {}),
      });
      const updatedUser = res.data.user || { ...user, phone: value || null };
      setUser(updatedUser);
      setPhone(updatedUser.phone || "");
      localStorage.setItem("user", JSON.stringify(updatedUser));
      await refresh2FAStatus();
      alert(value
        ? "Numero salvato e verificato: ora puoi accedere anche col telefono. Per la 2FA via SMS vai in Sicurezza, inserisci password e codice attuale, poi premi Aggiungi accanto a SMS."
        : "Numero rimosso dall'account.");
    } catch (err) {
      alert(err.response?.data?.message || "Errore salvataggio numero");
    }
  };

  const handleUnlink = async (provider) => {
    if (!confirm(`Scollegare l'account ${provider} da questo account?`)) return;
    try {
      const res = await api.post(`/api/auth/unlink/${provider}`);
      setUser(res.data.user);
      localStorage.setItem("user", JSON.stringify(res.data.user));
      alert(res.data.message);
    } catch (err) {
      alert(err.response?.data?.message || "Errore durante lo scollegamento");
    }
  };

  const handleTelegramLinked = (data) => {
    if (data.user) {
      setUser(data.user);
      localStorage.setItem("user", JSON.stringify(data.user));
    }
    refresh2FAStatus();
    alert("Account Telegram collegato a questo account.");
  };

  const handleDeleteAccount = async () => {
    const confirmDelete = confirm(
      "ATTENZIONE: Questa azione è IRREVERSIBILE. Tutti i tuoi dati, ticket e ordini verranno eliminati permanentemente. Vuoi procedere?",
    );
    if (!confirmDelete) return;

    const password = prompt(
      "Per confermare l'eliminazione, inserisci la tua password:",
    );
    if (!password) return;

    try {
      const res = await api.delete(`/api/users/${user._id}`, {
        data: { password },
      });
      alert(res.data.message);
      localStorage.removeItem("user");
      window.location.href = "/login";
    } catch (err) {
      alert("Errore: " + (err.response?.data?.message || err.message));
    }
  };

  return (
    <div style={{ maxWidth: "896px" }}>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="flex-col gap-6"
      >
        <div className="mb-8">
          <h2 className="text-3xl font-bold mb-2">Profilo</h2>
          <p className="text-muted text-sm">
            Gestisci le tue informazioni personali e la sicurezza dell'account.
          </p>
        </div>

        <div
          className="grid grid-cols-1 md-grid-cols-2 gap-6"
          style={{
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))",
          }}
        >
          {/* General Info */}
          <div className="card flex-col gap-6">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "1.5rem",
                marginBottom: "1rem",
              }}
            >
              <div
                style={{
                  width: "4rem",
                  height: "4rem",
                  borderRadius: "50%",
                  border: "2px solid white",
                  padding: "0.25rem",
                  overflow: "hidden",
                  cursor: "pointer",
                }}
                onClick={() =>
                  document.getElementById("profilePictureInput").click()
                }
              >
                <img
                  src={profilePicture || user.picture || "/favicon.png"}
                  alt="Profile"
                  referrerPolicy="no-referrer"
                  style={{
                    width: "100%",
                    height: "100%",
                    borderRadius: "50%",
                    objectFit: "cover",
                  }}
                />
              </div>
              <div className="flex-col gap-2">
                <button
                  onClick={() =>
                    document.getElementById("profilePictureInput").click()
                  }
                  style={{
                    background: "none",
                    border: "none",
                    color: "white",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    textDecoration: "underline",
                    textAlign: "left",
                    padding: 0,
                  }}
                >
                  Cambia foto
                </button>
                <p className="text-muted" style={{ fontSize: "0.7rem", margin: 0 }}>
                  {manualPictureDraft
                    ? "Nuova foto manuale: premi Salva per usarla."
                    : user.pictureSource === "google"
                      ? "Foto Google: resta questa anche entrando con Telegram o telefono. Se la cambi su Google, si aggiorna al prossimo accesso Google."
                      : user.pictureSource === "manual"
                        ? "Foto caricata da te: i login social non la sostituiscono."
                        : user.pictureSource
                          ? `Foto da ${sourceLabel[user.pictureSource] || user.pictureSource}: una foto Google o manuale avra' priorita'.`
                          : "Nessuna foto salvata."}
                </p>
                {user.hasGooglePicture && user.pictureSource !== "google" && !manualPictureDraft && (
                  <button
                    onClick={handleUseGooglePicture}
                    style={{ background: "none", border: "none", color: "white", fontSize: "0.75rem", fontWeight: 700, cursor: "pointer", textDecoration: "underline", textAlign: "left", padding: 0 }}
                  >
                    Usa foto Google
                  </button>
                )}
                {user.hasManualPicture && !manualPictureDraft && (
                  <button
                    onClick={handleRemoveManualPicture}
                    style={{ background: "none", border: "none", color: "white", fontSize: "0.75rem", fontWeight: 700, cursor: "pointer", textDecoration: "underline", textAlign: "left", padding: 0 }}
                  >
                    Rimuovi foto manuale
                  </button>
                )}
              </div>
              <input
                id="profilePictureInput"
                type="file"
                accept="image/*"
                onChange={handlePictureUpload}
                style={{ display: "none" }}
              />
            </div>

            <div className="flex-col gap-4">
              <div className="input-group" style={{ marginBottom: 0 }}>
                <label className="input-label">Nome Completo</label>
                <div
                  className="input-wrapper"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    background: "rgba(255,255,255,0.02)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "0.75rem",
                    padding: "0.75rem 1rem",
                  }}
                >
                  <User size={18} style={{ color: "var(--text-dim)" }} />
                  <input
                    type="text"
                    value={`${user.name} ${user.surname || ""}`}
                    readOnly
                    style={{
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      color: "white",
                      fontSize: "0.875rem",
                      width: "100%",
                    }}
                  />
                </div>
              </div>

              <div className="input-group" style={{ marginBottom: 0 }}>
                <label className="input-label">Email</label>
                <div
                  className="input-wrapper"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    background: "rgba(255,255,255,0.02)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "0.75rem",
                    padding: "0.75rem 1rem",
                    opacity: isSocialUser ? 0.5 : 1,
                  }}
                >
                  <Mail size={18} style={{ color: "var(--text-dim)" }} />
                  <input
                    type="email"
                    value={String(user.email || "").endsWith("@telegram.user") ? "" : user.email}
                    placeholder="Email non fornita da Telegram"
                    readOnly={isSocialUser}
                    style={{
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      color: "white",
                      fontSize: "0.875rem",
                      width: "100%",
                    }}
                  />
                </div>
                <p className="text-muted" style={{ fontSize: "0.7rem", marginTop: "0.4rem" }}>
                  {String(user.email || "").endsWith("@telegram.user")
                    ? "Telegram non fornisce l'email: collegala con Google o impostala con un altro metodo."
                    : user.emailSource
                      ? `Email associata da: ${sourceLabel[user.emailSource] || user.emailSource}`
                      : "Email associata all'account."}
                </p>
                {user.contactCompletion?.needsEmail && (
                  <div style={{ marginTop: "0.75rem" }}>
                    <p className="text-muted" style={{ fontSize: "0.75rem" }}>
                      Completa il tuo account: aggiungi e verifica la tua email con un codice.
                    </p>
                    <input type="email" value={emailDraft} onChange={(e) => setEmailDraft(e.target.value)}
                      placeholder="nome@esempio.com" className="input-field" style={{ marginTop: "0.5rem" }} />
                    <EmailVerification purpose="profile" email={emailDraft} name={user.name} onStateChange={setEmailVerification} />
                    <button type="button" onClick={saveVerifiedEmail} className="btn-primary"
                      style={{ marginTop: "0.5rem", padding: "0.6rem 1rem", fontSize: "0.75rem" }}>
                      Salva email verificata
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="input-group">
                  <label className="input-label">Indirizzo</label>
                  <div
                    className="input-wrapper"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.75rem",
                      background: "rgba(255,255,255,0.02)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "0.75rem",
                      padding: "0.75rem 1rem",
                    }}
                  >
                    <MapPin size={18} />
                    <input
                      type="text"
                      placeholder="Via..."
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      style={{
                        background: "transparent",
                        border: "none",
                        outline: "none",
                        color: "white",
                        fontSize: "0.875rem",
                        width: "100%",
                      }}
                    />
                  </div>
                </div>
                <div className="input-group">
                  <label className="input-label">CAP</label>
                  <div
                    className="input-wrapper"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.75rem",
                      background: "rgba(255,255,255,0.02)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "0.75rem",
                      padding: "0.75rem 1rem",
                    }}
                  >
                    <Globe size={18} />
                    <input
                      type="text"
                      placeholder="00100"
                      value={cap}
                      onChange={(e) => setCap(e.target.value)}
                      style={{
                        background: "transparent",
                        border: "none",
                        outline: "none",
                        color: "white",
                        fontSize: "0.875rem",
                        width: "100%",
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <button onClick={handleSave} className="btn-primary">
              <Save size={18} /> Salva Modifiche
            </button>
          </div>

          {/* Security & 2FA */}
          <div className="flex-col gap-6">
            <div className="card flex-col gap-4">
              <h3
                className="text-lg font-bold mb-4 flex-center"
                style={{ justifyContent: "flex-start", gap: "0.75rem" }}
              >
                <Globe size={20} style={{ color: "#00e5ff" }} /> Metodi di
                accesso
              </h3>
              <p className="text-muted" style={{ fontSize: "0.75rem" }}>
                Tutti i metodi collegati entrano nello stesso account, con
                gli stessi ordini, download e ticket.
              </p>
              <div className="flex-col gap-3">
                {[
                  { id: "password", label: "Email e password", icon: <Mail size={16} /> },
                  { id: "google", label: "Google", icon: <Chrome size={16} /> },
                  { id: "github", label: "GitHub", icon: <Github size={16} /> },
                  { id: "discord", label: "Discord", icon: <MessageSquare size={16} /> },
                  { id: "telegram", label: "Telegram", icon: <Send size={16} style={{ color: "#0088cc" }} /> },
                ].map((method) => (
                  <div
                    key={method.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      background: "rgba(255,255,255,0.02)",
                      padding: "0.75rem",
                      borderRadius: "0.75rem",
                      gap: "0.75rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                      {method.icon}
                      <span style={{ fontSize: "0.8rem" }}>{method.label}</span>
                      {authMethods[method.id] && (
                        <Shield size={14} style={{ color: "#00e5ff" }} />
                      )}
                    </div>
                    {method.id === "password" ? (
                      <button
                        onClick={() => setShowPasswordModal(true)}
                        style={{ fontSize: "0.65rem", background: "none", border: "none", color: "var(--text-dim)", textDecoration: "underline", cursor: "pointer" }}
                      >
                        {authMethods.password ? "Cambia password" : "Imposta password"}
                      </button>
                    ) : authMethods[method.id] ? (
                      <button
                        onClick={() => handleUnlink(method.id)}
                        style={{ fontSize: "0.65rem", background: "none", border: "none", color: "#f87171", textDecoration: "underline", cursor: "pointer" }}
                      >
                        Scollega
                      </button>
                    ) : method.id === "telegram" ? null : (
                      <button
                        onClick={() => handleLink(method.id)}
                        style={{ fontSize: "0.65rem", background: "none", border: "none", color: "var(--text-dim)", textDecoration: "underline", cursor: "pointer" }}
                      >
                        Collega
                      </button>
                    )}
                  </div>
                ))}
                {/* Telefono: accesso numero + stessa password */}
                <div
                  style={{
                    background: "rgba(255,255,255,0.02)",
                    padding: "0.75rem",
                    borderRadius: "0.75rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "0.5rem" }}>
                    <Phone size={16} />
                    <span style={{ fontSize: "0.8rem" }}>Telefono</span>
                    {authMethods.phone && (
                      <Shield size={14} style={{ color: "#00e5ff" }} />
                    )}
                  </div>
                  <p className="text-muted" style={{ fontSize: "0.7rem", marginBottom: "0.5rem" }}>
                    {user.contactCompletion?.needsPhone
                      ? "Completa il tuo account: collega e verifica il numero con un codice SMS. "
                      : ""}
                    Salva il tuo numero per accedere anche col telefono,
                    con la stessa password dell'account.
                    {user.phone && user.phoneSource
                      ? ` Numero associato da: ${sourceLabel[user.phoneSource] || user.phoneSource}.`
                      : ""}
                    {!authMethods.password && " Prima imposta una password qui sopra."}
                  </p>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    <input
                      type="tel"
                      autoComplete="tel"
                      placeholder="+39 331 1234567"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="input-field"
                      style={{ flex: "1 1 160px" }}
                    />
                    <button
                      type="button"
                      onClick={() => handleSavePhone(phone)}
                      className="btn-primary"
                      style={{ padding: "0.6rem 1rem", fontSize: "0.75rem" }}
                    >
                      Salva numero
                    </button>
                    {authMethods.phone && (
                      <button
                        type="button"
                        onClick={() => handleSavePhone("")}
                        style={{ fontSize: "0.7rem", background: "none", border: "none", color: "#f87171", textDecoration: "underline", cursor: "pointer" }}
                      >
                        Rimuovi
                      </button>
                    )}
                  </div>
                  {String(phone || "").replace(/[\s().-]/g, "") !== String(user.phone || "").replace(/[\s().-]/g, "") && phone.trim() && (
                    <PhoneVerification
                      purpose="profile"
                      phone={phone}
                      onStateChange={setPhoneVerification}
                    />
                  )}
                  {user.phoneVerifiedAt && (
                    <p className="text-muted" style={{ fontSize: "0.7rem", marginTop: "0.5rem" }}>
                      Numero verificato{user.phoneVerificationMethod === "telegram" ? " tramite Telegram" : user.phoneVerificationMethod === "sms" ? " via SMS" : ""}.
                    </p>
                  )}
                </div>
                {!authMethods.telegram && (
                  <TelegramBotLogin
                    linkMode
                    label="Collega Telegram"
                    fullWidth
                    onResult={handleTelegramLinked}
                    onError={(msg) => msg && alert(msg)}
                  />
                )}
              </div>
            </div>

            <div className="card flex-col gap-4" id="sicurezza-2fa">
              <h3
                className="text-lg font-bold mb-4 flex-center"
                style={{ justifyContent: "flex-start", gap: "0.75rem" }}
              >
                <ShieldCheck size={20} style={{ color: "#00e5ff" }} /> Sicurezza / Autenticazione a due fattori (2FA)
              </h3>
              <p className="text-muted" style={{ fontSize: "0.75rem", lineHeight: 1.5 }}>
                Stato:{" "}
                <strong style={{ color: is2FAEnabled ? "#4ade80" : "#f87171" }}>
                  {is2FAEnabled ? "Attiva" : "Non attiva"}
                </strong>
                {is2FAEnabled && backupCodesCount != null
                  ? ` · Codici backup rimasti: ${backupCodesCount}`
                  : ""}
              </p>
              <p className="text-muted" style={{ fontSize: "0.75rem", lineHeight: 1.5 }}>
                Con la 2FA attiva, a ogni accesso scegli tu il metodo:
                app autenticazione, codice email o codice SMS al numero
                verificato. Puoi scollegare o riabilitare singoli metodi;
                scollegare un metodo non scollega email/numero dall'account.
                Per riabilitare l'app serve una nuova configurazione con QR.
              </p>
              {is2FAEnabled && (
                <p className="text-muted" style={{ fontSize: "0.75rem", lineHeight: 1.5 }}>
                  Per aggiungere o scollegare un metodo: prima inserisci
                  password account e codice 2FA attuale nei campi sotto,
                  poi premi Aggiungi o Scollega accanto al metodo.
                </p>
              )}
              <div className="flex-col gap-3">
                {[
                  { id: "totp", label: "App autenticazione" },
                  { id: "email", label: `Email${twoFactorStatus?.emailMasked ? ` (${twoFactorStatus.emailMasked})` : ""}` },
                  { id: "sms", label: `SMS${twoFactorStatus?.phoneMasked ? ` (${twoFactorStatus.phoneMasked})` : ""}` },
                ].map((method) => {
                  const active = (twoFactorStatus?.methods || []).includes(method.id);
                  const available = method.id === "totp" ? true : !!twoFactorStatus?.available?.[method.id];
                  return (
                    <div key={method.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "rgba(255,255,255,0.02)", padding: "0.75rem", borderRadius: "0.75rem", gap: "0.75rem" }}>
                      <span style={{ fontSize: "0.8rem" }}>
                        {method.label} · <strong style={{ color: active ? "#4ade80" : "var(--text-dim)" }}>{active ? "Attivo" : "Non attivo"}</strong>
                        {!active && !available && method.id === "sms" ? " · collega e verifica prima il numero" : ""}
                        {!active && !available && method.id === "email" ? " · serve email verificata" : ""}
                      </span>
                      <button type="button" disabled={loading}
                        onClick={() => toggleTwoFactorMethod(method.id)}
                        style={{ fontSize: "0.7rem", background: "none", border: "none", color: active ? "#f87171" : "#4ade80", textDecoration: "underline", cursor: "pointer", opacity: !active && !available ? 0.5 : 1 }}>
                        {active ? "Scollega" : method.id === "totp" ? "Configura con QR" : "Aggiungi"}
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="flex-col gap-3" style={{ background: "rgba(255,255,255,0.02)", padding: "0.75rem", borderRadius: "0.75rem" }}>
                <p style={{ fontSize: "0.8rem", fontWeight: 700 }}>Dispositivi ricordati (30 giorni)</p>
                <p className="text-muted" style={{ fontSize: "0.72rem", lineHeight: 1.5 }}>
                  Se al login spunti «Ricorda questo dispositivo per 30 giorni», quel browser resta loggato e non chiede il codice 2FA per 30 giorni. Logout, cambio password o modifica della 2FA li scollegano subito.
                </p>
                {(twoFactorStatus?.rememberedDevices || []).length === 0 ? (
                  <p className="text-muted" style={{ fontSize: "0.72rem" }}>Nessun dispositivo ricordato.</p>
                ) : (
                  <>
                    {(twoFactorStatus.rememberedDevices || []).map((device) => (
                      <div key={device.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "0.72rem", lineHeight: 1.5 }}>
                          {device.current ? "Questo browser · " : ""}
                          Scade il {new Date(device.expiresAt).toLocaleDateString("it-IT")}
                          {device.lastUsedAt ? ` · ultimo uso ${new Date(device.lastUsedAt).toLocaleDateString("it-IT")}` : ""}
                          {device.userAgent ? <span style={{ display: "block", color: "var(--text-dim)", wordBreak: "break-word" }}>{device.userAgent}</span> : null}
                        </span>
                        <button type="button" disabled={loading} onClick={() => revokeRememberedDevice(device.id)}
                          style={{ fontSize: "0.7rem", background: "none", border: "none", color: "#f87171", textDecoration: "underline", cursor: "pointer" }}>
                          Scollega
                        </button>
                      </div>
                    ))}
                    <button type="button" disabled={loading} onClick={() => revokeRememberedDevice(null)}
                      className="btn-secondary" style={{ fontSize: "0.72rem", alignSelf: "flex-start" }}>
                      Scollega tutti i dispositivi ricordati
                    </button>
                  </>
                )}
              </div>
              {!is2FAEnabled ? (
                <div className="flex-col gap-3">
                  <input type="password" autoComplete="current-password" placeholder="Password account (per attivare email/SMS)"
                    value={securityPassword} onChange={(e) => setSecurityPassword(e.target.value)} className="input-field" />
                  <button onClick={setup2FA} disabled={loading} className="btn-primary">
                  <ShieldCheck size={18} /> Attiva 2FA con app (QR)
                  </button>
                </div>
              ) : (
                <div className="flex-col gap-3">
                  <input
                    id="security-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Password account"
                    value={securityPassword}
                    onChange={(e) => setSecurityPassword(e.target.value)}
                    className="input-field"
                  />
                  <input
                    id="security-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="Codice 2FA attuale o codice backup"
                    value={securityCode}
                    onChange={(e) => setSecurityCode(e.target.value)}
                    className="input-field"
                  />
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    {(twoFactorStatus?.methods || []).includes("email") && (
                      <button type="button" onClick={() => sendSecurityCode("email")} className="btn-secondary" style={{ fontSize: "0.7rem" }}>
                        Invia codice email
                      </button>
                    )}
                    {(twoFactorStatus?.methods || []).includes("sms") && (
                      <button type="button" onClick={() => sendSecurityCode("sms")} className="btn-secondary" style={{ fontSize: "0.7rem" }}>
                        Invia codice SMS
                      </button>
                    )}
                  </div>
                  {securityMessage && (
                    <p role="alert" style={{ fontSize: "0.8rem", lineHeight: 1.5, color: securityMessage.ok ? "#4ade80" : "#f87171" }}>
                      {securityMessage.text}
                    </p>
                  )}
                  {pendingSecurityAction && (
                    <div id="security-confirm" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                      <button type="button" disabled={loading} className="btn-primary" style={{ fontSize: "0.8rem" }}
                        onClick={() => {
                          if (pendingSecurityAction.kind === "backup") regenerateBackupCodes(true);
                          else if (pendingSecurityAction.kind === "disable") disable2FA(true);
                          else toggleTwoFactorMethod(pendingSecurityAction.method);
                        }}>
                        Conferma
                      </button>
                      <button type="button" disabled={loading} className="btn-secondary" style={{ fontSize: "0.8rem" }}
                        onClick={() => { setPendingSecurityAction(null); setSecurityMessage(null); }}>
                        Annulla
                      </button>
                    </div>
                  )}
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    <button onClick={() => regenerateBackupCodes()} disabled={loading} className="btn-primary" style={{ fontSize: "0.75rem" }}>
                      Rigenera codici backup
                    </button>
                    <button
                      onClick={() => disable2FA()}
                      disabled={loading}
                      className="btn-secondary"
                      style={{ borderColor: "rgba(239, 68, 68, 0.2)", color: "#f87171", fontSize: "0.75rem" }}
                    >
                      Disattiva 2FA
                    </button>
                  </div>
                  <p className="text-muted" style={{ fontSize: "0.7rem" }}>
                    Per rigenerare i codici o disattivare servono password
                    e codice attuale. I nuovi codici backup si vedono una
                    volta sola: salvali subito.
                  </p>
                </div>
              )}
            </div>

            <div className="card flex-col gap-4">
              <h3
                className="text-lg font-bold mb-4 flex-center"
                style={{ justifyContent: "flex-start", gap: "0.75rem" }}
              >
                <Trash2 size={20} style={{ color: "#ef4444" }} /> Danger Zone
              </h3>
              <p
                className="text-muted"
                style={{ fontSize: "0.75rem", lineHeight: 1.5 }}
              >
                Se desideri eliminare definitivamente il tuo account e tutti i
                dati associati, puoi farlo qui.
              </p>
              <button
                onClick={handleDeleteAccount}
                className="btn-secondary"
                style={{
                  borderColor: "rgba(239, 68, 68, 0.2)",
                  color: "#f87171",
                  fontSize: "0.75rem",
                }}
              >
                Elimina Account Permanentemente
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {/* 2FA SETUP MODAL */}
      <AnimatePresence>
        {show2FAModal && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.8)",
              backdropFilter: "blur(5px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
              padding: "1rem",
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="card"
              style={{
                maxWidth: "450px",
                width: "100%",
                padding: "2.5rem",
                textAlign: "center",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginBottom: "2rem",
                }}
              >
                <h3 className="text-xl font-bold">Configura Authenticator</h3>
                <X
                  size={20}
                  style={{ cursor: "pointer", opacity: 0.5 }}
                  onClick={() => setShow2FAModal(false)}
                />
              </div>

              {backupCodes.length > 0 ? (
                <div className="flex-col gap-6">
                  <div
                    style={{
                      background: "rgba(74, 222, 128, 0.1)",
                      padding: "1.5rem",
                      borderRadius: "1rem",
                      border: "1px solid rgba(74, 222, 128, 0.2)",
                    }}
                  >
                    <ShieldCheck
                      size={40}
                      style={{ color: "#4ade80", margin: "0 auto 1rem" }}
                    />
                    <h4 style={{ fontWeight: 800, marginBottom: "0.5rem" }}>
                      Successo!
                    </h4>
                    <p
                      style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}
                    >
                      Salva questi codici di backup: si vedono una volta sola.
                      Ti serviranno se perdi l'accesso all'app.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {backupCodes.map((code, idx) => (
                      <div
                        key={idx}
                        style={{
                          background: "black",
                          padding: "0.5rem",
                          borderRadius: "8px",
                          fontSize: "0.75rem",
                          fontWeight: 800,
                          letterSpacing: "0.1em",
                        }}
                      >
                        {code}
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", justifyContent: "center" }}>
                    <button type="button" className="btn-secondary"
                      onClick={() => navigator.clipboard?.writeText(backupCodes.join("\n"))}>
                      Copia codici
                    </button>
                    <button type="button" className="btn-secondary"
                      onClick={() => {
                        const blob = new Blob([backupCodes.join("\n")], { type: "text/plain" });
                        const a = document.createElement("a");
                        a.href = URL.createObjectURL(blob);
                        a.download = "codici-backup-2fa.txt";
                        a.click();
                        URL.revokeObjectURL(a.href);
                      }}>
                      Scarica codici
                    </button>
                  </div>
                  <button
                    onClick={() => setShow2FAModal(false)}
                    className="btn-primary"
                  >
                    Ho salvato i codici
                  </button>
                </div>
              ) : (
                <div className="flex-col gap-6">
                  <p style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                    Scansiona il QR Code con Google Authenticator o inserisci il
                    segreto manualmente.
                  </p>
                  <div
                    style={{
                      padding: "1rem",
                      background: "white",
                      borderRadius: "1rem",
                      display: "inline-block",
                      margin: "0 auto",
                    }}
                  >
                    <img
                      src={qrCode}
                      alt="2FA QR Code"
                      style={{ width: "180px", height: "180px" }}
                    />
                  </div>
                  {manualSecret && (
                    <div style={{ fontSize: "0.75rem", wordBreak: "break-all" }}>
                      <p className="text-muted" style={{ marginBottom: "0.25rem" }}>
                        Oppure inserisci manualmente questa chiave:
                      </p>
                      <code>{manualSecret}</code>{" "}
                      <button
                        type="button"
                        onClick={() => navigator.clipboard?.writeText(manualSecret)}
                        style={{ background: "none", border: "none", color: "#00e5ff", cursor: "pointer" }}
                        aria-label="Copia chiave manuale"
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                  )}
                  <input
                    type="text"
                    placeholder="Codice 6 cifre..."
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value)}
                    className="input-field"
                    style={{
                      textAlign: "center",
                      fontSize: "1.25rem",
                      letterSpacing: "0.5em",
                    }}
                  />
                  <button onClick={verify2FA} className="btn-primary">
                    Verifica e Abilita
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* Password Modal */}
      <AnimatePresence>
        {showPasswordModal && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.8)",
              backdropFilter: "blur(5px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
              padding: "1rem",
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="card"
              style={{ maxWidth: "400px", width: "100%", padding: "2.5rem" }}
            >
              <h3 className="text-xl font-bold mb-4">Imposta Password</h3>
              <p className="text-muted mb-6" style={{ fontSize: "0.8rem" }}>
                Imposta una password per poter accedere al tuo account anche
                tramite email.
              </p>
              <input
                type="password"
                placeholder="Nuova Password..."
                value={newSocialPassword}
                onChange={(e) => setNewSocialPassword(e.target.value)}
                className="input-field"
                style={{ marginBottom: "1.5rem" }}
              />
              <div style={{ display: "flex", gap: "1rem" }}>
                <button
                  onClick={() => setShowPasswordModal(false)}
                  className="btn-secondary"
                  style={{ flex: 1 }}
                >
                  Annulla
                </button>
                <button
                  onClick={handleSetPassword}
                  className="btn-primary"
                  style={{ flex: 1 }}
                >
                  Salva
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Profile;
