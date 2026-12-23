import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Github,
  Chrome,
  MessageSquare,
  CornerDownRight,
  Eye,
  EyeOff,
} from "lucide-react";
import axios from "axios";
import api from "../utils/api";
import { useNavigate, Link } from "react-router-dom";
import { startGoogleLogin, startGitHubLogin, startDiscordLogin, parseTelegramAuthMessage } from "../utils/googleAuth";
import TelegramBotLogin from "../components/TelegramBotLogin";

const Login = () => {
  const navigate = useNavigate();
  const [credentials, setCredentials] = useState({ email: "", phone: "", password: "" });
  const [loginMode, setLoginMode] = useState("email"); // email | phone
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [requires2FA, setRequires2FA] = useState(false);
  const [twoFactorInfo, setTwoFactorInfo] = useState({ methods: ['totp', 'email'] });
  const [codeCountdown, setCodeCountdown] = useState(0);
  const [tempUserId, setTempUserId] = useState(
    localStorage.getItem("tempUserId") || "",
  );
  const [tempId, setTempId] = useState(localStorage.getItem("tempId") || "");
  const [verificationCode, setVerificationCode] = useState("");
  const [rememberDevice, setRememberDevice] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Check for 2FA data on mount
  useEffect(() => {
    if (tempUserId && tempId) {
      setRequires2FA(true);
    }
  }, [tempUserId, tempId]);

  useEffect(() => {
    const id = tempId || localStorage.getItem("tempId");
    if (!requires2FA || !id) return;
    axios.post("/api/auth/2fa/challenge-info", { tempId: id })
      .then((res) => setTwoFactorInfo(res.data))
      .catch(() => {});
  }, [requires2FA, tempId]);

  useEffect(() => {
    if (codeCountdown <= 0) return undefined;
    const t = setTimeout(() => setCodeCountdown((v) => v - 1), 1000);
    return () => clearTimeout(t);
  }, [codeCountdown]);

  const handleChange = (e) => {
    setCredentials({ ...credentials, [e.target.name]: e.target.value });
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await axios.post("/api/auth/login",
        loginMode === "phone"
          ? { phone: credentials.phone, password: credentials.password }
          : { email: credentials.email, password: credentials.password });

      if (res.data.message === "2FA_REQUIRED") {
        setRequires2FA(true);
        setTempUserId(res.data.userId);
        setTempId(res.data.tempId);
        localStorage.setItem("tempUserId", res.data.userId);
        localStorage.setItem("tempId", res.data.tempId);
        return;
      }

      localStorage.setItem("user", JSON.stringify(res.data.user));
      navigate("/dashboard");
    } catch (err) {
      setError(
        err.response?.data?.message || "Credenziali non valide. Riprova.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handle2FAVerify = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await axios.post("/api/auth/2fa/login-verify", {
        userId: tempUserId || localStorage.getItem("tempUserId"),
        tempId: tempId || localStorage.getItem("tempId"),
        token: verificationCode,
        rememberDevice,
      });
      localStorage.removeItem("tempUserId");
      localStorage.removeItem("tempId");

      localStorage.setItem("user", JSON.stringify(res.data.user));
      navigate("/dashboard");
    } catch (err) {
      setError(err.response?.data?.message || "Codice non valido o scaduto.");
    } finally {
      setLoading(false);
    }
  };

  const requestEmailCode = async () => {
    setLoading(true);
    try {
      const res = await axios.post("/api/auth/2fa/send-email-code", {
        tempId: tempId || localStorage.getItem("tempId"),
      });
      setCodeCountdown(res.data.resendAfterSeconds || 60);
      alert(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Errore durante l'invio dell'email. Riprova più tardi.");
    } finally {
      setLoading(false);
    }
  };

  const requestSmsCode = async () => {
    setLoading(true);
    try {
      const res = await axios.post("/api/auth/2fa/send-sms-code", {
        tempId: tempId || localStorage.getItem("tempId"),
      });
      setCodeCountdown(res.data.resendAfterSeconds || 60);
      alert(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Errore durante l'invio SMS. Riprova più tardi.");
    } finally {
      setLoading(false);
    }
  };

  const googleLogin = () => {
    try { startGoogleLogin(); }
    catch (err) { setError(err.message || "Login Google non disponibile."); }
  };

  const handleGitHubLogin = () => startGitHubLogin();
  const handleDiscordLogin = () => startDiscordLogin();

  // Telegram Login - called by Telegram Widget
  const handleTelegramLogin = async (user) => {
    setLoading(true);
    setError("");
    try {
      const res = await axios.post("/api/auth/telegram", {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        username: user.username,
        photo_url: user.photo_url,
        auth_date: user.auth_date,
        hash: user.hash,
      });

      if (res.data.completionRequired) {
        sessionStorage.setItem("completionToken", res.data.completionToken);
        navigate("/completa-account");
        return;
      }
      if (res.data.message === "2FA_REQUIRED") {
        setRequires2FA(true);
        setTempUserId(res.data.userId);
        setTempId(res.data.tempId);
        localStorage.setItem("tempUserId", res.data.userId);
        localStorage.setItem("tempId", res.data.tempId);
        return;
      }

      localStorage.setItem("user", JSON.stringify(res.data.user));
      navigate("/dashboard");
    } catch (err) {
      setError(
        err.response?.data?.message || "Accesso Telegram non riuscito.",
      );
    } finally {
      setLoading(false);
    }
  };

  // Login Telegram tramite bot: stessa risposta del widget.
  const handleTelegramBotResult = (data) => {
    if (data.completionRequired) {
      sessionStorage.setItem("completionToken", data.completionToken);
      navigate("/completa-account");
      return;
    }
    if (data.message === "2FA_REQUIRED") {
      setRequires2FA(true);
      setTempUserId(data.userId);
      setTempId(data.tempId);
      localStorage.setItem("tempUserId", data.userId);
      localStorage.setItem("tempId", data.tempId);
      return;
    }
    localStorage.setItem("user", JSON.stringify(data.user));
    navigate("/dashboard");
  };

  // Make handleTelegramLogin available globally for Telegram Widget
  useEffect(() => {
    window.onTelegramAuth = handleTelegramLogin;

    // Listen for postMessage from Telegram OAuth popup
    const handleTelegramMessage = (event) => {
      const user = parseTelegramAuthMessage(event);
      if (user === null) return;
      if (user) handleTelegramLogin(user);
      else setError("Accesso Telegram annullato. Riprova.");
    };

    window.addEventListener("message", handleTelegramMessage);

    return () => {
      delete window.onTelegramAuth;
      window.removeEventListener("message", handleTelegramMessage);
    };
  }, []);

  return (
    <div className="auth-container flex-center">
      {/* Subtle Gradient Backdrop */}
      <div className="top-glow" />

      {/* Grain Overlay */}
      <div className="bg-noise" />

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="max-w-auth w-full"
        style={{ position: "relative", zIndex: 10 }}
      >
        <div style={{ textAlign: "center", marginBottom: "2.5rem" }}>
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.1 }}
            style={{ display: "inline-block", marginBottom: "1.5rem" }}
          >
            <h1
              className="text-gradient"
              style={{
                fontSize: "1.5rem",
                fontWeight: 700,
                letterSpacing: "-0.025em",
              }}
            >
              Matty47ghigo Studios
            </h1>
          </motion.div>
          <h2
            style={{
              fontSize: "0.875rem",
              fontWeight: 500,
              color: "var(--text-muted)",
            }}
          >
            Sign in to your account to continue
          </h2>
        </div>

        <div className="auth-card">
          {error && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              style={{
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.2)",
                borderRadius: "0.75rem",
                padding: "1rem",
                marginBottom: "1.5rem",
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "#f87171",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              }}
            >
              <div
                style={{
                  width: "6px",
                  height: "6px",
                  borderRadius: "50%",
                  background: "#ef4444",
                }}
              />
              {error}
            </motion.div>
          )}

          {requires2FA ? (
            <form
              onSubmit={handle2FAVerify}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1.5rem",
              }}
            >
              <div className="input-group">
                <label
                  className="input-label"
                  style={{ textAlign: "center", width: "100%" }}
                >
                  Codice di Sicurezza
                </label>
                <p
                  style={{
                    fontSize: "0.7rem",
                    color: "var(--text-dim)",
                    textAlign: "center",
                    marginBottom: "1rem",
                  }}
                >
                  Scegli un metodo attivo: app autenticazione, codice email, codice SMS o codice backup.
                </p>
                <input
                  type="text"
                  placeholder="000000"
                  required
                  autoFocus
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                  className="input-field"
                  style={{
                    textAlign: "center",
                    fontSize: "1.5rem",
                    letterSpacing: "0.5em",
                    height: "4rem",
                  }}
                />
              </div>

              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "0.6rem",
                  fontSize: "0.8rem",
                  lineHeight: 1.45,
                  color: "var(--text-muted)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={rememberDevice}
                  onChange={(e) => setRememberDevice(e.target.checked)}
                  style={{ marginTop: "0.15rem", width: "1rem", height: "1rem", flexShrink: 0 }}
                />
                <span>
                  Ricorda questo dispositivo per 30 giorni
                  <span style={{ display: "block", fontSize: "0.7rem", color: "var(--text-dim)" }}>
                    Resti loggato e non ti chiedo il codice 2FA su questo browser per 30 giorni. Non spuntarla su computer condivisi.
                  </span>
                </span>
              </label>

              <button disabled={loading} className="btn-primary">
                {loading ? "Verifica..." : "Verifica & Accedi"}
              </button>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                  alignItems: "center",
                }}
              >
                {(twoFactorInfo.methods || []).includes("email") && (
                <button
                  type="button"
                  onClick={requestEmailCode}
                  disabled={loading || codeCountdown > 0}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-dim)",
                    fontSize: "0.75rem",
                    cursor: "pointer",
                    textDecoration: "underline",
                  }}
                >
                  {codeCountdown > 0 ? `Reinvia codice tra ${codeCountdown}s` : `Usa codice via Email${twoFactorInfo.emailMasked ? ` (${twoFactorInfo.emailMasked})` : ""}`}
                </button>
                )}
                {(twoFactorInfo.methods || []).includes("sms") && (
                <button
                  type="button"
                  onClick={requestSmsCode}
                  disabled={loading || codeCountdown > 0}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-dim)",
                    fontSize: "0.75rem",
                    cursor: "pointer",
                    textDecoration: "underline",
                  }}
                >
                  {codeCountdown > 0 ? `Reinvia codice tra ${codeCountdown}s` : `Usa codice via SMS${twoFactorInfo.phoneMasked ? ` (${twoFactorInfo.phoneMasked})` : ""}`}
                </button>
                )}
                <button
                  type="button"
                  onClick={() => setRequires2FA(false)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-dim)",
                    fontSize: "0.75rem",
                    cursor: "pointer",
                  }}
                >
                  Torna al login
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleLogin}
              style={{ display: "flex", flexDirection: "column", gap: "1rem" }}
            >
              {/* Scelta accesso: email oppure numero di telefono,
                  stessa password e stesso account. */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
                {[
                  { id: "email", label: "Email" },
                  { id: "phone", label: "Telefono" },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => { setLoginMode(mode.id); setError(""); }}
                    style={{
                      padding: "0.6rem",
                      borderRadius: "0.75rem",
                      border: "1px solid var(--border-subtle)",
                      background: loginMode === mode.id ? "rgba(0,229,255,0.12)" : "transparent",
                      color: loginMode === mode.id ? "#00e5ff" : "var(--text-dim)",
                      fontWeight: 700,
                      fontSize: "0.8rem",
                      cursor: "pointer",
                    }}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {loginMode === "email" ? (
                <div className="input-group">
                  <label className="input-label">Email</label>
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="name@company.com"
                    required
                    value={credentials.email}
                    onChange={handleChange}
                    className="input-field"
                  />
                </div>
              ) : (
                <div className="input-group">
                  <label className="input-label">Numero di telefono</label>
                  <input
                    type="tel"
                    name="phone"
                    autoComplete="tel"
                    placeholder="+39 331 1234567"
                    required
                    value={credentials.phone}
                    onChange={handleChange}
                    className="input-field"
                  />
                  <p style={{ fontSize: "0.7rem", color: "var(--text-dim)", marginTop: "0.4rem" }}>
                    Usa il numero salvato sul tuo account e la stessa password.
                    Non l'hai ancora salvato? Accedi con email e aggiungilo dal Profilo.
                  </p>
                </div>
              )}

              <div className="input-group">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "0 0.25rem",
                  }}
                >
                  <label className="input-label" style={{ marginBottom: 0 }}>
                    Password
                  </label>
                  <Link
                    to="/forgot-password"
                    style={{
                      fontSize: "0.625rem",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.1em",
                      color: "var(--text-dim)",
                      textDecoration: "none",
                    }}
                  >
                    Forgot?
                  </Link>
                </div>
                <div style={{ position: "relative" }}>
                  <input
                    type={showPassword ? "text" : "password"}
                    name="password"
                    placeholder="••••••••"
                    required
                    value={credentials.password}
                    onChange={handleChange}
                    className="input-field"
                    style={{ marginTop: "0.5rem", paddingRight: "2.5rem" }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "60%",
                      transform: "translateY(-50%)",
                      background: "none",
                      border: "none",
                      color: "var(--text-dim)",
                      cursor: "pointer",
                    }}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button
                disabled={loading}
                className="btn-primary"
                style={{ marginTop: "1rem" }}
              >
                {loading ? "Accesso in corso..." : "Accedi"}
                {!loading && <CornerDownRight size={14} />}
              </button>
            </form>
          )}

          {/* In-page forgot logic removed */}

          {!requires2FA && (
            <div style={{ marginTop: "1.5rem", textAlign: "center" }}>
              <Link
                to="/"
                style={{
                  fontSize: "0.75rem",
                  color: "var(--text-dim)",
                  textDecoration: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  transition: "color 0.2s",
                }}
              >
                ← Torna a M47G Studios
              </Link>
            </div>
          )}

          <div className="divider">
            <div className="divider-line" />
            <span className="divider-text">Or continue with</span>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "0.75rem",
              marginBottom: "1.5rem",
            }}
          >
            <button
              type="button"
              onClick={handleGitHubLogin}
              className="btn-social"
            >
              <Github size={16} /> GitHub
            </button>
            <button
              type="button"
              onClick={handleDiscordLogin}
              className="btn-social"
              style={{ borderColor: "rgba(114, 137, 218, 0.2)" }}
            >
              <MessageSquare size={16} style={{ color: "#7289da" }} /> Discord
            </button>
          </div>

          {/* Telegram Login tramite bot (widget come fallback) */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginBottom: "1rem",
            }}
          >
            <div style={{ width: "100%", maxWidth: "320px" }}>
              <TelegramBotLogin onResult={handleTelegramBotResult} onError={setError} fullWidth />
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "center" }}>
            <button
              type="button"
              onClick={() => googleLogin()}
              className="btn-social"
              style={{
                width: "100%",
                maxWidth: "320px",
                padding: "0.75rem 1rem",
                fontSize: "0.875rem",
              }}
            >
              <Chrome size={16} /> Accedi con Google
            </button>
          </div>
        </div>

        <div style={{ marginTop: "2rem", textAlign: "center" }}>
          <p
            style={{
              fontSize: "0.75rem",
              color: "var(--text-dim)",
              fontWeight: 500,
            }}
          >
            Non hai un account?
            <Link
              to="/register"
              style={{
                color: "white",
                fontWeight: 700,
                marginLeft: "0.375rem",
                textDecoration: "none",
              }}
            >
              Registrati
            </Link>
          </p>
        </div>

        <footer style={{ marginTop: "5rem", textAlign: "center" }}>
          <p
            style={{
              fontSize: "0.625rem",
              fontWeight: 700,
              color: "#27272a",
              textTransform: "uppercase",
              letterSpacing: "0.4em",
            }}
          >
            © 2026 Matty47ghigo Studios
          </p>
        </footer>
      </motion.div>
    </div>
  );
};

export default Login;
