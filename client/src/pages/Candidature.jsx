import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Briefcase, CheckCircle2, MapPin } from "lucide-react";
import api from "../utils/api";

const MAX_CV_BYTES = 3 * 1024 * 1024;
const CATEGORIES = ["Tutte", "Team Media", "Team Sviluppo", "Team Design", "Team Supporto", "Team Community", "Altro"];

const emptyForm = {
  name: "",
  email: "",
  phone: "",
  city: "",
  experience: "",
  skills: "",
  portfolioUrl: "",
  coverLetter: "",
  website: "", // honeypot antispam, invisibile
  privacyConsent: false,
};

export default function Candidature() {
  const [positions, setPositions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState(null);
  const [category, setCategory] = useState("Tutte");
  const [form, setForm] = useState(emptyForm);
  const [cvFile, setCvFile] = useState(null);
  const [status, setStatus] = useState("idle"); // idle | sending | sent | error
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get("/api/jobs/positions")
      .then((res) => setPositions(res.data.positions || []))
      .catch(() => setLoadError("Non riusciamo a caricare le posizioni aperte. Riprova tra qualche minuto."))
      .finally(() => setLoading(false));
  }, []);

  const update = (field) => (e) => {
    const value = field === "privacyConsent" ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const openApplication = (position) => {
    setSelected(position);
    setStatus("idle");
    setError("");
    setTimeout(() => {
      document.getElementById("candidatura-form")?.scrollIntoView({ behavior: "smooth" });
    }, 50);
  };

  const readCv = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        resolve({
          fileName: file.name,
          mimeType: file.type,
          dataBase64: result.includes(",") ? result.split(",")[1] : result,
        });
      };
      reader.onerror = () => reject(new Error("Lettura CV non riuscita."));
      reader.readAsDataURL(file);
    });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setError("");
    if (cvFile && cvFile.size > MAX_CV_BYTES) {
      setStatus("error");
      setError("CV troppo grande: massimo 3 MB.");
      return;
    }
    setStatus("sending");
    try {
      const cv = cvFile ? await readCv(cvFile) : null;
      await api.post("/api/jobs/applications", {
        ...form,
        positionId: selected._id,
        cv,
      });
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
    <main style={{ minHeight: "100vh", backgroundColor: "#000000", padding: "6.5rem 1rem 4rem" }}>
      <div style={{ maxWidth: "760px", margin: "0 auto" }}>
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
          Lavora con <span className="text-gradient">noi</span>
        </h1>
        <p style={{ color: "var(--text-muted)", fontSize: "1.05rem", lineHeight: 1.7, marginBottom: "2.5rem" }}>
          Posizioni aperte nel team Matty47ghigo Studios. Candidati senza login:
          raccontaci la tua esperienza, allega il CV e ti ricontattiamo via email
          se il profilo è in linea.
        </p>

        {status !== "sent" && !loading && !loadError && (
          <div style={{display:"flex",gap:"0.5rem",flexWrap:"wrap",marginBottom:"1.5rem"}} role="group" aria-label="Filtra per categoria">
            {CATEGORIES.map((c)=>(
              <button key={c} type="button" onClick={()=>{setCategory(c);setSelected(null);}} style={{padding:"0.55rem 1rem",borderRadius:"100px",cursor:"pointer",fontWeight:700,border:`1px solid ${category===c?"#00e5ff":"var(--border-subtle)"}`,background:category===c?"rgba(0,229,255,0.15)":"transparent",color:category===c?"#00e5ff":"white"}}>{c}</button>
            ))}
          </div>
        )}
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
            <h2 style={{ fontSize: "1.6rem", marginBottom: "0.75rem" }}>Candidatura inviata!</h2>
            <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.75rem" }}>
              Grazie {form.name.split(" ")[0]}: abbiamo ricevuto la tua candidatura
              per <b style={{ color: "white" }}>{selected?.title}</b> e ti abbiamo
              mandato un'email di conferma a <b style={{ color: "white" }}>{form.email}</b>.
              Controlla anche Spam e Promozioni.
            </p>
            <Link to="/" className="btn-primary" style={{ width: "auto", padding: "0.85rem 1.75rem", textDecoration: "none", display: "inline-flex" }}>
              Torna alla home
            </Link>
          </div>
        ) : loading ? (
          <p style={{ color: "var(--text-muted)" }}>Caricamento posizioni aperte…</p>
        ) : loadError ? (
          <div role="alert" style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.4)", color: "#fca5a5", borderRadius: "0.75rem", padding: "1rem 1.1rem", lineHeight: 1.6 }}>
            {loadError}
          </div>
        ) : positions.filter((x)=>(category==="Tutte"||(x.category||x.department||"Altro")===category)).length === 0 ? (
          <div
            className="card"
            style={{
              padding: "2.5rem 2rem",
              textAlign: "center",
              border: "1px solid var(--border-subtle)",
              borderRadius: "1.5rem",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <Briefcase size={44} color="#00e5ff" style={{ margin: "0 auto 1rem" }} />
            <h2 style={{ fontSize: "1.45rem", marginBottom: "0.75rem" }}>
              {category==="Tutte" ? "Al momento non ci sono posizioni aperte" : `Nessuna posizione aperta in ${category}`}
            </h2>
            <p style={{ color: "var(--text-muted)", lineHeight: 1.7, marginBottom: "1.75rem" }}>
              Non stiamo cercando nuove persone per il team in questo periodo.
              Torna a trovarci più avanti: quando apriremo una posizione, la
              troverai qui con il modulo di candidatura.
            </p>
            <Link to="/" className="btn-secondary" style={{ width: "auto", padding: "0.85rem 1.75rem", textDecoration: "none", display: "inline-flex" }}>
              Torna alla home
            </Link>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem", marginBottom: "2.5rem" }}>
              {positions.filter((x)=>(category==="Tutte"||(x.category||x.department||"Altro")===category)).map((position) => (
                <article
                  key={position._id}
                  className="card"
                  style={{
                    padding: "1.75rem 1.5rem",
                    border: `1px solid ${selected?._id === position._id ? "rgba(0,229,255,0.5)" : "var(--border-subtle)"}`,
                    borderRadius: "1.5rem",
                    background: "rgba(255,255,255,0.02)",
                  }}
                >
                  <h2 style={{ fontSize: "1.45rem", marginBottom: "0.5rem" }}>{position.title}</h2>
                  <p style={{ color: "var(--text-dim)", fontSize: "0.9rem", marginBottom: "1rem", display: "flex", gap: "1rem", flexWrap: "wrap" }}>
                    <span>{position.category || position.department || "Altro"}</span><span>{position.openings || 1} {(position.openings||1)===1?"posto disponibile":"posti disponibili"}</span>
                    {position.location && (
                      <span>
                        <MapPin size={14} style={{ verticalAlign: "-2px" }} /> {position.location}
                      </span>
                    )}
                    {position.employmentType && <span>{position.employmentType}</span>}
                  </p>
                  <p style={{ color: "var(--text-muted)", lineHeight: 1.7, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {position.description}
                  </p>
                  {position.lookingFor && (<><h3 style={{ fontSize: "1rem", margin: "1.25rem 0 0.5rem" }}>Cosa cerchiamo</h3><p style={{ color: "var(--text-muted)", lineHeight: 1.7, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{position.lookingFor}</p></>)}
                  {position.requirements && (
                    <>
                      <h3 style={{ fontSize: "1rem", margin: "1.25rem 0 0.5rem" }}>Requisiti</h3>
                      <p style={{ color: "var(--text-muted)", lineHeight: 1.7, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {position.requirements}
                      </p>
                    </>
                  )}
                  <button type="button" className="btn-secondary" style={{width:"auto",padding:"0.85rem 1.4rem",marginTop:"1.5rem",marginRight:"0.6rem"}} onClick={async()=>{const text=`Annuncio Matty47ghigo Studios: ${position.title} (${position.category||"Altro"}, ${position.openings||1} posti)\n${position.description}\nCandidati: https://matty47ghigo-studios.it/candidature`; try{ if(navigator.share) await navigator.share({title:position.title,text,url:"https://matty47ghigo-studios.it/candidature"}); else {await navigator.clipboard.writeText(text); alert("Testo annuncio copiato: incollalo a Pingu/Muse 🐧");}}catch{}}}>Condividi / Invia a Muse</button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => openApplication(position)}
                    style={{ width: "auto", padding: "0.85rem 1.75rem", marginTop: "1.5rem" }}
                  >
                    Candidati per questa posizione <ArrowRight size={17} />
                  </button>
                </article>
              ))}
            </div>

            {selected && (
              <form
                id="candidatura-form"
                onSubmit={handleSubmit}
                className="card"
                style={{
                  padding: "2rem 1.5rem",
                  border: "1px solid rgba(0,229,255,0.35)",
                  borderRadius: "1.5rem",
                  background: "rgba(0,229,255,0.03)",
                }}
              >
                <h2 style={{ fontSize: "1.4rem", marginBottom: "0.5rem" }}>
                  Candidatura: {selected.title}
                </h2>
                <p style={{ color: "var(--text-muted)", lineHeight: 1.65, marginBottom: "1.75rem" }}>
                  Compila il modulo e allega il CV (PDF, DOC o DOCX, massimo 3 MB).
                  Ti mandiamo un'email di conferma.
                </p>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-name">Nome e cognome *</label>
                  <input id="job-name" className="input-field" type="text" autoComplete="name" placeholder="Come ti chiami?" value={form.name} onChange={update("name")} required maxLength={100} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-email">Email *</label>
                  <input id="job-email" className="input-field" type="email" autoComplete="email" placeholder="nome@email.it" value={form.email} onChange={update("email")} required maxLength={254} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-phone">Telefono</label>
                  <input id="job-phone" className="input-field" type="tel" autoComplete="tel" placeholder="+39 333 123 4567" value={form.phone} onChange={update("phone")} maxLength={40} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-city">Città</label>
                  <input id="job-city" className="input-field" type="text" autoComplete="address-level2" placeholder="Dove vivi?" value={form.city} onChange={update("city")} maxLength={100} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-experience">Esperienza *</label>
                  <textarea id="job-experience" className="input-field" rows={5} placeholder="Cosa hai fatto finora? Ruoli, progetti, risultati…" value={form.experience} onChange={update("experience")} maxLength={4000} style={{ resize: "vertical", lineHeight: 1.6 }} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-skills">Competenze</label>
                  <input id="job-skills" className="input-field" type="text" placeholder="Es. React, social media, assistenza clienti…" value={form.skills} onChange={update("skills")} maxLength={2000} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-portfolio">Link portfolio / social</label>
                  <input id="job-portfolio" className="input-field" type="url" placeholder="https://…" value={form.portfolioUrl} onChange={update("portfolioUrl")} maxLength={500} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-cover">Presentazione</label>
                  <textarea id="job-cover" className="input-field" rows={4} placeholder="Perché vuoi entrare nel team? Cosa porteresti?" value={form.coverLetter} onChange={update("coverLetter")} maxLength={4000} style={{ resize: "vertical", lineHeight: 1.6 }} />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="job-cv">CV (PDF, DOC o DOCX, max 3 MB)</label>
                  <input
                    id="job-cv"
                    className="input-field"
                    type="file"
                    accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={(e) => setCvFile(e.target.files?.[0] || null)}
                  />
                  {cvFile && (
                    <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: "0.4rem" }}>
                      {cvFile.name} ({Math.max(1, Math.round(cvFile.size / 1024))} KB)
                    </p>
                  )}
                </div>

                {/* Honeypot antispam: invisibile alle persone */}
                <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: "1px", height: "1px", overflow: "hidden" }}>
                  <label htmlFor="job-website">Sito web</label>
                  <input id="job-website" type="text" tabIndex={-1} autoComplete="off" value={form.website} onChange={update("website")} />
                </div>

                <label style={{ display: "flex", gap: "0.65rem", alignItems: "flex-start", color: "var(--text-muted)", fontSize: "0.9rem", lineHeight: 1.55, margin: "1.25rem 0 1.5rem", cursor: "pointer" }}>
                  <input type="checkbox" checked={form.privacyConsent} onChange={update("privacyConsent")} required style={{ marginTop: "0.2rem", width: "18px", height: "18px", flexShrink: 0 }} />
                  <span>
                    Accetto che i miei dati e il CV siano usati per valutare la mia
                    candidatura, come descritto nella{" "}
                    <Link to="/privacy" style={{ color: "var(--accent)" }}>Privacy Policy</Link>. *
                  </span>
                </label>

                {status === "error" && (
                  <div role="alert" style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.4)", color: "#fca5a5", borderRadius: "0.75rem", padding: "0.9rem 1rem", marginBottom: "1.25rem", fontSize: "0.92rem", lineHeight: 1.55 }}>
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={status === "sending"}
                  style={{ padding: "1rem 2rem", fontSize: "1rem", opacity: status === "sending" ? 0.65 : 1 }}
                >
                  {status === "sending" ? "Invio in corso…" : "Invia candidatura"}
                  {status !== "sending" && <ArrowRight size={18} />}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
}
