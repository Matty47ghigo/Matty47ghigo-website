import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../utils/api";
import EmailVerification from "../components/EmailVerification";
import PhoneVerification from "../components/PhoneVerification";

// Nuovo account social: email e numero verificati obbligatori
// prima della creazione. Email garantita dal provider e numero
// Telegram condiviso risultano gia' verificati.
const CompleteAccount = () => {
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [emailVerification, setEmailVerification] = useState({ token: "", verified: false });
  const [phoneVerification, setPhoneVerification] = useState({ enabled: false, token: "", verified: false });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const completionToken = sessionStorage.getItem("completionToken") || "";

  useEffect(() => {
    if (!completionToken) { navigate("/login"); return; }
    api.post("/api/auth/social/completion-info", { completionToken })
      .then((res) => { setInfo(res.data); setEmail(res.data.email || ""); })
      .catch((err) => setError(err.response?.data?.message || "Sessione scaduta: rifai l'accesso social."));
  }, [completionToken, navigate]);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (info?.needsEmail && !emailVerification.verified) {
      setError("Verifica la email con il codice prima di completare."); return;
    }
    if (info?.needsPhone && !phoneVerification.verified) {
      setError("Verifica il numero con il codice SMS prima di completare."); return;
    }
    setLoading(true);
    try {
      const res = await api.post("/api/auth/social/complete", {
        completionToken,
        email,
        phone,
        emailVerificationToken: emailVerification.token,
        phoneVerificationToken: phoneVerification.token,
      });
      sessionStorage.removeItem("completionToken");
      localStorage.setItem("user", JSON.stringify(res.data.user));
      const returnTo = localStorage.getItem("auth_return_to");
      localStorage.removeItem("auth_return_to");
      navigate(returnTo && returnTo.startsWith("/") ? returnTo : "/user-dashboard");
    } catch (err) {
      setError(err.response?.data?.message || "Completamento non riuscito. Riprova.");
    } finally { setLoading(false); }
  };

  return (
    <div className="auth-container">
      <div className="top-glow" /><div className="bg-noise" />
      <div className="max-w-2xl w-full" style={{ position: "relative", zIndex: 10 }}>
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <h1 className="text-gradient" style={{ fontSize: "2rem", fontWeight: 800 }}>Completa il tuo account</h1>
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>
            Per creare l'account servono email e numero di telefono verificati.
          </p>
        </div>
        <div className="auth-card">
          {error && <p style={{ color: "#f87171", fontWeight: 700, marginBottom: "1rem" }}>{error}</p>}
          {!info && !error && <p>Caricamento...</p>}
          {info && (
            <form onSubmit={submit} className="flex-col gap-6">
              <div className="input-group" style={{ marginBottom: 0 }}>
                <label className="input-label">Email (obbligatoria)</label>
                <input type="email" required value={email} disabled={info.emailVerified}
                  onChange={(e) => setEmail(e.target.value)} placeholder="nome@esempio.com" className="input-field" />
                {info.emailVerified
                  ? <p style={{ color: "#4ade80", fontSize: "0.75rem", fontWeight: 700, marginTop: "0.4rem" }}>Email gia verificata dal provider ✓</p>
                  : <EmailVerification purpose="complete" email={email} name={info.name} completionToken={completionToken} onStateChange={setEmailVerification} />}
              </div>
              <div className="input-group" style={{ marginBottom: 0 }}>
                <label className="input-label">Telefono (obbligatorio)</label>
                {info.phoneVerified ? (
                  <p style={{ color: "#4ade80", fontSize: "0.85rem", fontWeight: 700 }}>
                    Numero {info.phoneMasked || ""} gia verificato via Telegram ✓
                  </p>
                ) : (
                  <>
                    <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)}
                      placeholder="+39 331 1234567" autoComplete="tel" className="input-field" />
                    {phone.trim() && (
                      <PhoneVerification purpose="complete" phone={phone} email={email}
                        completionToken={completionToken} onStateChange={setPhoneVerification} />
                    )}
                  </>
                )}
              </div>
              <button disabled={loading} className="btn-primary" style={{ padding: "1.25rem" }}>
                {loading ? "Creazione account..." : "Completa e crea account"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default CompleteAccount;
