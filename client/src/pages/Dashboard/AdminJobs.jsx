import React, { useCallback, useEffect, useState } from "react";
import { Briefcase, Download, Mail, Phone, Plus, RefreshCw, Trash2 } from "lucide-react";
import api from "../../utils/api";

const POSITION_STATUS = {
  draft: { label: "Bozza (nascosta)", color: "#fbbf24", bg: "rgba(251,191,36,0.12)" },
  open: { label: "Aperta sul sito", color: "#34d399", bg: "rgba(52,211,153,0.12)" },
  closed: { label: "Chiusa", color: "#f87171", bg: "rgba(248,113,113,0.12)" },
};

const APPLICATION_STATUS = {
  new: { label: "In attesa (nuova)", color: "#00e5ff", bg: "rgba(0,229,255,0.12)" },
  reviewing: { label: "In attesa / valutazione", color: "#fbbf24", bg: "rgba(251,191,36,0.12)" },
  interview: { label: "Colloquio", color: "#c084fc", bg: "rgba(192,132,252,0.12)" },
  accepted: { label: "Accettata", color: "#34d399", bg: "rgba(52,211,153,0.12)" },
  rejected: { label: "Rifiutata", color: "#f87171", bg: "rgba(248,113,113,0.12)" },
};

const CATEGORIES = ["Team Media", "Team Sviluppo", "Team Design", "Team Supporto", "Team Community", "Altro"];
const emptyPosition = {
  title: "",
  category: "Team Media",
  openings: 1,
  lookingFor: "",
  department: "",
  location: "Da remoto (Italia)",
  employmentType: "",
  description: "",
  requirements: "",
  status: "draft",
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

const badge = (st) => ({
  background: st.bg,
  color: st.color,
  borderRadius: "100px",
  padding: "0.15rem 0.65rem",
  fontSize: "0.75rem",
  fontWeight: 800,
  whiteSpace: "nowrap",
});

export default function AdminJobs() {
  const [positions, setPositions] = useState([]);
  const [applications, setApplications] = useState([]);
  const [counts, setCounts] = useState({ new: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null); // null | 'new' | position
  const [positionForm, setPositionForm] = useState(emptyPosition);
  const [savingPosition, setSavingPosition] = useState(false);
  const [filterPosition, setFilterPosition] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [selected, setSelected] = useState(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteAppConfirm, setDeleteAppConfirm] = useState("");
  const [rejectConfirm, setRejectConfirm] = useState("");
  const [replySubject, setReplySubject] = useState("");
  const [replyMessage, setReplyMessage] = useState("");
  const [bookingUrl, setBookingUrl] = useState("https://cal.com/matty47ghigo/colloquio-conoscitivo");
  const [includeBooking, setIncludeBooking] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);

  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const canManage = !!user.isAdmin || (user.permissions || []).includes("jobs.manage");

  const load = useCallback(async () => {
    try {
      const params = {};
      if (filterPosition) params.positionId = filterPosition;
      if (filterStatus) params.status = filterStatus;
      const [posRes, appRes] = await Promise.all([
        api.get("/api/admin/jobs/positions", { timeout: 20000 }),
        api.get("/api/admin/jobs/applications", { params, timeout: 20000 }),
      ]);
      setPositions(posRes.data.positions || []);
      setApplications(appRes.data.applications || []);
      setCounts(appRes.data.counts || { new: 0 });
      setError("");
      return true;
    } catch (err) {
      setError(err.response?.data?.message || "Errore caricamento candidature: controlla la connessione e premi Riprova.");
      return false;
    } finally {
      setLoading(false);
    }
  }, [filterPosition, filterStatus]);

  useEffect(() => {
    let cancelled = false;
    // Prima l'elenco (rapido), poi la sync email in background:
    // non deve bloccare il primo caricamento.
    load().then(async (ok) => {
      if (!ok || cancelled) return;
      try {
        const res = await api.post("/api/admin/jobs/sync-email", { force: false }, { timeout: 60000 });
        if (!cancelled && res.data.imported > 0) { load(); refreshBadge(); }
      } catch { /* sync in background: silenzio, resta il pulsante manuale */ }
    });
    const timer = setInterval(async () => {
      try {
        const res = await api.post("/api/admin/jobs/sync-email", { force: false }, { timeout: 60000 });
        if (res.data.imported > 0) { load(); refreshBadge(); }
      } catch { /* idem */ }
    }, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [load]);

  const syncEmail = async () => {
    setError(""); setNotice("");
    try {
      const res = await api.post("/api/admin/jobs/sync-email");
      setNotice(res.data.message || "Email sincronizzate.");
      await load(); refreshBadge();
      if (selected) {
        const fresh = await api.get(`/api/admin/jobs/applications/${selected._id}`);
        if (fresh.data.application) setSelected(fresh.data.application);
      }
    } catch (err) {
      setError(err.response?.data?.message || "Sincronizzazione email non riuscita.");
    }
  };

  const refreshBadge = () => window.dispatchEvent(new Event("jobs-updated"));

  const startNewPosition = () => {
    setEditing("new");
    setPositionForm(emptyPosition);
    setError("");
    setNotice("");
  };

  const startEditPosition = (position) => {
    setEditing(position);
    setPositionForm({
      title: position.title || "",
      category: position.category || position.department || "Altro",
      openings: position.openings || 1,
      lookingFor: position.lookingFor || "",
      department: position.department || "",
      location: position.location || "",
      employmentType: position.employmentType || "",
      description: position.description || "",
      requirements: position.requirements || "",
      status: position.status || "draft",
    });
    setError("");
    setNotice("");
  };

  const savePosition = async (e) => {
    e.preventDefault();
    setSavingPosition(true);
    setError("");
    setNotice("");
    try {
      if (editing === "new") {
        await api.post("/api/admin/jobs/positions", positionForm);
        setNotice(
          positionForm.status === "open"
            ? "Posizione creata e aperta sul sito ✅"
            : "Posizione creata come bozza: sul sito non si vede finché non la metti «Aperta»."
        );
      } else {
        await api.patch(`/api/admin/jobs/positions/${editing._id}`, positionForm);
        setNotice("Posizione aggiornata ✅");
      }
      setEditing(null);
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Salvataggio posizione non riuscito.");
    } finally {
      setSavingPosition(false);
    }
  };

  const quickStatus = async (position, status) => {
    setError("");
    setNotice("");
    try {
      await api.patch(`/api/admin/jobs/positions/${position._id}`, { status });
      setNotice(
        status === "open"
          ? `«${position.title}» ora è aperta su /candidature ✅`
          : status === "closed"
            ? `«${position.title}» chiusa: non si vede più sul sito.`
            : `«${position.title}» tornata bozza nascosta.`
      );
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Cambio stato non riuscito.");
    }
  };

  const deletePosition = async (position) => {
    if (deleteConfirm !== position._id) { setDeleteConfirm(position._id); setNotice(`Premi di nuovo Elimina per confermare: elimini «${position.title}» e tutte le sue candidature.`); return; } setDeleteConfirm("");
    try {
      const res = await api.delete(`/api/admin/jobs/positions/${position._id}`);
      setNotice(res.data.message || "Posizione eliminata.");
      if (selected?.positionId === position._id) setSelected(null);
      load();
      refreshBadge();
    } catch (err) {
      setError(err.response?.data?.message || "Eliminazione non riuscita.");
    }
  };

  const openApplication = async (application) => {
    // L'elenco e' leggero: il dettaglio completo (conversazione,
    // note, testi) si carica ora, aprendo la candidatura.
    try {
      const res = application.unreadCandidateMessages > 0
        ? await api.post(`/api/admin/jobs/applications/${application._id}/read`)
        : await api.get(`/api/admin/jobs/applications/${application._id}`);
      application = res.data.application;
      if (application.unreadCandidateMessages === 0) load();
      refreshBadge();
    } catch { setError("Dettaglio candidatura non caricato: riprova."); return; }
    setDeleteAppConfirm("");
    setSelected(application);
    setNotesDraft(application.notes || "");
    const lastCandidate = [...(application.candidateReplies || [])]
      .sort((a, b) => new Date(a.receivedAt || 0) - new Date(b.receivedAt || 0)).pop();
    setReplySubject(lastCandidate?.subject
      ? (/^re\s*:/i.test(lastCandidate.subject) ? lastCandidate.subject : `Re: ${lastCandidate.subject}`)
      : `Aggiornamento candidatura — ${application.positionTitle || ""}`);
    setReplyMessage("");
    setIncludeBooking(false);
    setError("");
    setNotice("");
  };

  const updateApplication = async (patch) => {
    if (!selected) return;
    // Rifiuta = elimina definitivamente: conferma in pagina (due tocchi).
    if (patch.status === "rejected" && rejectConfirm !== selected._id) {
      setRejectConfirm(selected._id);
      setNotice(`Rifiutare elimina definitivamente la candidatura di ${selected.name} dal database, senza email automatica. Premi di nuovo «Conferma rifiuto ed eliminazione» per confermare.`);
      return;
    }
    setRejectConfirm("");
    setError("");
    setNotice("");
    try {
      const res = await api.patch(`/api/admin/jobs/applications/${selected._id}`, patch);
      if (res.data.deleted) setSelected(null); else setSelected(res.data.application);
      setNotice(res.data.message || "Candidatura aggiornata ✅");
      load();
      refreshBadge();
    } catch (err) {
      setError(err.response?.data?.message || "Aggiornamento candidatura non riuscito.");
    }
  };

  const sendReply = async () => {
    if (!selected || replyMessage.trim().length < 2) { setError("Scrivi il messaggio da inviare al candidato."); return; }
    setSendingReply(true); setError(""); setNotice("");
    try {
      const res = await api.post(`/api/admin/jobs/applications/${selected._id}/reply`, {
        subject: replySubject, message: replyMessage,
        bookingUrl: includeBooking ? bookingUrl : "",
      });
      setSelected(res.data.application);
      setReplyMessage(""); setIncludeBooking(false);
      setNotice(res.data.message || "Email inviata al candidato ✅");
      load(); refreshBadge();
    } catch (err) { setError(err.response?.data?.message || "Invio email non riuscito."); }
    finally { setSendingReply(false); }
  };

  const deleteApplication = async (application) => {
    if (deleteAppConfirm !== application._id) { setDeleteAppConfirm(application._id); setNotice(`Premi di nuovo «Conferma eliminazione» per eliminare la candidatura di ${application.name}.`); return; } setDeleteAppConfirm("");
    try {
      await api.delete(`/api/admin/jobs/applications/${application._id}`);
      if (selected?._id === application._id) setSelected(null);
      setNotice("Candidatura eliminata.");
      load();
      refreshBadge();
    } catch (err) {
      setError(err.response?.data?.message || "Eliminazione non riuscita.");
    }
  };

  const downloadAttachment = async (att) => {
    setError("");
    try {
      const res = await api.get(`/api/admin/jobs/applications/${selected._id}/attachments/${att.attachmentId}`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = att.fileName || "allegato";
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch { setError("Download allegato non riuscito."); }
  };

  const downloadCv = async (application) => {
    setError("");
    try {
      const res = await api.get(`/api/admin/jobs/applications/${application._id}/cv`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = application.cvFileName || "cv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError("Download CV non riuscito.");
    }
  };

  const updatePositionField = (field) => (e) =>
    setPositionForm((prev) => ({ ...prev, [field]: e.target.value }));

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
        <Briefcase size={26} color="#00e5ff" />
        <h2 style={{ fontSize: "1.6rem", margin: 0 }}>Candidature</h2>
        {counts.new > 0 && (
          <span style={{ background: "#ef4444", color: "white", borderRadius: "100px", padding: "0.15rem 0.65rem", fontSize: "0.8rem", fontWeight: 800 }}>
            {counts.new} {counts.new === 1 ? "nuova" : "nuove"}
          </span>
        )}
      </div>
      <button type="button" className="btn-secondary" onClick={syncEmail} style={{ width: "auto", padding: "0.65rem 1.2rem", marginBottom: "1rem" }}>
        <RefreshCw size={15} /> Sincronizza risposte email
      </button>
      <p style={{ color: "var(--text-muted)", marginBottom: "1.5rem", lineHeight: 1.6 }}>
        Crea gli annunci di lavoro per categoria (Team Media, Team Sviluppo…), con posti disponibili e cosa cerchi. Metti e metti «Aperta sul sito» solo quelle che
        vuoi pubblicare su <b style={{ color: "white" }}>/candidature</b>: bozze e
        chiuse non si vedono. Le candidature arrivano qui con CV scaricabile e
        notifica email sulla tua mail principale. Se il candidato risponde via email, la risposta arriva qui nella sua candidatura (sync in background all'apertura, ogni minuto e col pulsante sopra) e puoi rispondergli dalla dashboard.
      </p>

      {error && (
        <div role="alert" style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.4)", color: "#fca5a5", borderRadius: "0.75rem", padding: "0.9rem 1rem", marginBottom: "1rem" }}>
          {error}{" "}
          <button type="button" onClick={() => { setLoading(true); load(); }} style={{ background: "transparent", border: "1px solid rgba(239,68,68,0.6)", color: "#fca5a5", borderRadius: "0.6rem", padding: "0.35rem 0.9rem", cursor: "pointer", fontWeight: 800 }}>Riprova</button>
        </div>
      )}
      {notice && (
        <div style={{ background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.4)", color: "#6ee7b7", borderRadius: "0.75rem", padding: "0.9rem 1rem", marginBottom: "1rem" }}>
          {notice}
        </div>
      )}

      {/* --- Posizioni --- */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <h3 style={{ fontSize: "1.2rem", margin: 0 }}>Posizioni</h3>
        {canManage && !editing && (
          <button type="button" className="btn-primary" onClick={startNewPosition} style={{ width: "auto", padding: "0.7rem 1.3rem" }}>
            <Plus size={16} /> Nuovo annuncio
          </button>
        )}
      </div>

      {editing && (
        <form onSubmit={savePosition} className="card" style={{ padding: "1.5rem", border: "1px solid rgba(0,229,255,0.35)", borderRadius: "1.25rem", marginBottom: "1.5rem" }}>
          <h4 style={{ fontSize: "1.05rem", marginBottom: "1.25rem" }}>
            {editing === "new" ? "Nuovo annuncio" : `Modifica: ${editing.title}`}
          </h4>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-title">Titolo *</label>
            <input id="pos-title" className="input-field" value={positionForm.title} onChange={updatePositionField("title")} required maxLength={120} placeholder="Es. Social Media Manager" />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-category">Categoria *</label>
            <select id="pos-category" className="input-field" value={positionForm.category} onChange={updatePositionField("category")}>
              {CATEGORIES.map((c)=><option key={c} value={c} style={{color:"black"}}>{c}</option>)}
            </select>
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-openings">Posti disponibili *</label>
            <input id="pos-openings" className="input-field" type="number" min="1" max="99" value={positionForm.openings} onChange={updatePositionField("openings")} required />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-looking">Cosa sto cercando</label>
            <textarea id="pos-looking" className="input-field" rows={4} value={positionForm.lookingFor} onChange={updatePositionField("lookingFor")} maxLength={4000} placeholder="Che tipo di persona cerchi? Cosa deve saper fare?" style={{resize:"vertical",lineHeight:1.6}} />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-location">Luogo</label>
            <input id="pos-location" className="input-field" value={positionForm.location} onChange={updatePositionField("location")} maxLength={120} placeholder="Da remoto (Italia)" />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-type">Tipo di collaborazione</label>
            <input id="pos-type" className="input-field" value={positionForm.employmentType} onChange={updatePositionField("employmentType")} maxLength={80} placeholder="Es. Collaborazione da remoto" />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-description">Descrizione *</label>
            <textarea id="pos-description" className="input-field" rows={5} value={positionForm.description} onChange={updatePositionField("description")} required maxLength={6000} placeholder="Cosa farà questa persona nel team?" style={{ resize: "vertical", lineHeight: 1.6 }} />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-requirements">Requisiti</label>
            <textarea id="pos-requirements" className="input-field" rows={4} value={positionForm.requirements} onChange={updatePositionField("requirements")} maxLength={4000} placeholder="Competenze ed esperienza richieste…" style={{ resize: "vertical", lineHeight: 1.6 }} />
          </div>
          <div className="input-group">
            <label className="input-label" htmlFor="pos-status">Stato</label>
            <select id="pos-status" className="input-field" value={positionForm.status} onChange={updatePositionField("status")}>
              <option value="draft" style={{ color: "black" }}>Bozza (nascosta, non si vede sul sito)</option>
              <option value="open" style={{ color: "black" }}>Aperta sul sito (visibile e candidabile)</option>
              <option value="closed" style={{ color: "black" }}>Chiusa</option>
            </select>
          </div>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "1rem" }}>
            <button type="submit" className="btn-primary" disabled={savingPosition} style={{ width: "auto", padding: "0.85rem 1.6rem", opacity: savingPosition ? 0.65 : 1 }}>
              {savingPosition ? "Salvataggio…" : "Salva annuncio"}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(null)} style={{ width: "auto", padding: "0.85rem 1.6rem" }}>
              Annulla
            </button>
          </div>
        </form>
      )}

      <div style={{marginBottom:"1rem"}}><select className="input-field" value={filterCategory} onChange={(e)=>setFilterCategory(e.target.value)} style={{width:"auto",minWidth:"220px"}} aria-label="Filtra annunci per categoria"><option value="" style={{color:"black"}}>Tutte le categorie</option>{CATEGORIES.map((c)=><option key={c} value={c} style={{color:"black"}}>{c}</option>)}</select></div>
      {loading ? (
        <p style={{ color: "var(--text-muted)" }}>Caricamento…</p>
      ) : positions.length === 0 ? (
        <div className="card" style={{ padding: "2rem", textAlign: "center", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem", marginBottom: "2rem" }}>
          <p style={{ color: "var(--text-muted)", lineHeight: 1.7 }}>
            Nessuna posizione ancora: su /candidature si legge che non ci sono
            posizioni aperte. Quando vuoi cercare qualcuno, crea la prima
            posizione con «Nuovo annuncio» e mettila «Aperta sul sito».
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", marginBottom: "2rem" }}>
          {positions.filter((x)=>(!filterCategory||(x.category||x.department||"Altro")===filterCategory)).map((position) => {
            const st = POSITION_STATUS[position.status] || POSITION_STATUS.draft;
            return (
              <div key={position._id} className="card" style={{ padding: "1.1rem 1.25rem", border: "1px solid var(--border-subtle)", borderRadius: "1rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
                  <b style={{ overflowWrap: "anywhere" }}>{position.title}</b>
                  <span style={badge(st)}>{st.label}</span>
                </div>
                <p style={{ color: "var(--text-muted)", fontSize: "0.88rem", margin: "0.4rem 0 0.8rem", lineHeight: 1.6 }}>
                  {[position.category || position.department, `${position.openings||1} ${(position.openings||1)===1?"posto":"posti"}`, position.location, position.employmentType].filter(Boolean).join(" · ")}
                  {" · "}
                  {position.applicationsCount || 0} candidature
                  {position.newApplicationsCount > 0 ? ` (${position.newApplicationsCount} nuove)` : ""}
                </p>
                {canManage && (
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    <button type="button" className="btn-secondary" onClick={() => startEditPosition(position)} style={{ width: "auto", padding: "0.55rem 1rem", fontSize: "0.88rem" }}>
                      Modifica
                    </button>
                    {position.status !== "open" && (
                      <button type="button" className="btn-secondary" onClick={() => quickStatus(position, "open")} style={{ width: "auto", padding: "0.55rem 1rem", fontSize: "0.88rem" }}>
                        Apri sul sito
                      </button>
                    )}
                    {position.status === "open" && (
                      <button type="button" className="btn-secondary" onClick={() => quickStatus(position, "closed")} style={{ width: "auto", padding: "0.55rem 1rem", fontSize: "0.88rem" }}>
                        Chiudi
                      </button>
                    )}
                    {position.status !== "draft" && (
                      <button type="button" className="btn-secondary" onClick={() => quickStatus(position, "draft")} style={{ width: "auto", padding: "0.55rem 1rem", fontSize: "0.88rem" }}>
                        Nascondi (bozza)
                      </button>
                    )}
                    {user.isAdmin && (
                      <button type="button" onClick={() => deletePosition(position)} style={{ background: "transparent", border: "1px solid rgba(239,68,68,0.45)", color: "#f87171", borderRadius: "0.75rem", padding: "0.55rem 1rem", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "0.4rem", fontWeight: 700, fontSize: "0.88rem" }}>
                        <Trash2 size={15} /> Elimina
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* --- Candidature raccolte --- */}
      <h3 style={{ fontSize: "1.2rem", marginBottom: "1rem" }}>Candidature ricevute</h3>
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginBottom: "1.25rem" }}>
        <select className="input-field" value={filterPosition} onChange={(e) => setFilterPosition(e.target.value)} style={{ width: "auto", minWidth: "220px" }} aria-label="Filtra per posizione">
          <option value="" style={{ color: "black" }}>Tutte le posizioni</option>
          {positions.map((p) => (
            <option key={p._id} value={p._id} style={{ color: "black" }}>{p.title}</option>
          ))}
        </select>
        <select className="input-field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} style={{ width: "auto", minWidth: "200px" }} aria-label="Filtra per stato">
          <option value="" style={{ color: "black" }}>Tutti gli stati</option>
          {Object.entries(APPLICATION_STATUS).map(([value, st]) => (
            <option key={value} value={value} style={{ color: "black" }}>{st.label}</option>
          ))}
        </select>
      </div>

      {!loading && applications.length === 0 ? (
        <div className="card" style={{ padding: "2rem", textAlign: "center", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem" }}>
          <p style={{ color: "var(--text-muted)", lineHeight: 1.7 }}>
            Nessuna candidatura con questi filtri. Quando qualcuno si candida da
            /candidature, lo trovi qui e ricevi la notifica sulla mail principale.
          </p>
        </div>
      ) : (
        <div className="jobs-layout">
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 }}>
            {applications.map((application) => {
              const st = APPLICATION_STATUS[application.status] || APPLICATION_STATUS.new;
              const active = selected?._id === application._id;
              return (
                <button
                  key={application._id}
                  type="button"
                  onClick={() => openApplication(application)}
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
                    <b style={{ overflowWrap: "anywhere" }}>{application.name}</b>
                    <span style={badge(st)}>{application.unreadCandidateMessages > 0 ? `Nuova risposta (${application.unreadCandidateMessages})` : st.label}</span>
                  </div>
                  <div style={{ color: "var(--text-muted)", fontSize: "0.85rem", overflowWrap: "anywhere" }}>
                    {application.positionTitle} · {formatDate(application.createdAt)}
                    {application.cvFileName ? " · CV allegato" : " · senza CV"}
                  </div>
                  {application.skills && (
                    <div style={{ color: "var(--text-dim)", fontSize: "0.85rem", marginTop: "0.35rem", overflowWrap: "anywhere" }}>
                      {application.skills}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ minWidth: 0 }}>
            {!selected ? (
              <div className="card" style={{ padding: "2rem", textAlign: "center", border: "1px solid var(--border-subtle)", borderRadius: "1.25rem", color: "var(--text-muted)" }}>
                Seleziona una candidatura per leggerla, scaricare il CV e cambiarne lo stato.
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
                      {selected.city && (
                        <>
                          <br />
                          Città: {selected.city}
                        </>
                      )}
                      <br />
                      Posizione: {selected.positionTitle}
                      <br />
                      Ricevuta il {formatDate(selected.createdAt)}
                    </p>
                  </div>
                  <span style={badge(APPLICATION_STATUS[selected.status] || APPLICATION_STATUS.new)}>
                    {(APPLICATION_STATUS[selected.status] || APPLICATION_STATUS.new).label}
                  </span>
                </div>

                {selected.skills && (
                  <>
                    <h4 style={{ margin: "1.25rem 0 0.4rem" }}>Competenze</h4>
                    <p style={{ color: "var(--text-muted)", lineHeight: 1.65, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.skills}</p>
                  </>
                )}
                {selected.experience && (
                  <>
                    <h4 style={{ margin: "1.25rem 0 0.4rem" }}>Esperienza</h4>
                    <p style={{ color: "var(--text-muted)", lineHeight: 1.65, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.experience}</p>
                  </>
                )}
                {selected.coverLetter && (
                  <>
                    <h4 style={{ margin: "1.25rem 0 0.4rem" }}>Presentazione</h4>
                    <p style={{ color: "var(--text-muted)", lineHeight: 1.65, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.coverLetter}</p>
                  </>
                )}
                {selected.portfolioUrl && (
                  <p style={{ marginTop: "1rem", overflowWrap: "anywhere" }}>
                    Portfolio/social:{" "}
                    <a href={selected.portfolioUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>
                      {selected.portfolioUrl}
                    </a>
                  </p>
                )}

                {selected.cvFileName ? (
                  <button type="button" className="btn-primary" onClick={() => downloadCv(selected)} style={{ width: "auto", padding: "0.8rem 1.5rem", marginTop: "1.5rem" }}>
                    <Download size={16} /> Scarica CV ({selected.cvFileName})
                  </button>
                ) : (
                  <p style={{ color: "var(--text-dim)", marginTop: "1.5rem" }}>Nessun CV allegato.</p>
                )}

                {canManage ? (
                  <>
                    <div style={{display:"flex",gap:"0.5rem",flexWrap:"wrap",marginTop:"1.75rem"}}>
                      {[["new","In attesa"],["reviewing","In valutazione"],["interview","Colloquio"],["accepted","✅ Accettata"],...(user.isAdmin && selected.status!=="accepted" ? [["rejected", rejectConfirm===selected._id ? "⚠️ Conferma rifiuto ed eliminazione" : "❌ Rifiuta ed elimina"]] : [])].map(([v,l])=>(
                        <button key={v} type="button" onClick={()=>updateApplication({status:v})} style={{padding:"0.65rem 1rem",borderRadius:"100px",cursor:"pointer",fontWeight:800,border:`1px solid ${v==="rejected"?"rgba(239,68,68,0.6)":selected.status===v?"#00e5ff":"var(--border-subtle)"}`,background:v==="rejected"?"rgba(239,68,68,0.12)":selected.status===v?"rgba(0,229,255,0.15)":"transparent",color:v==="rejected"?"#f87171":"white"}}>{l}</button>
                      ))}
                      {user.isAdmin && selected.status==="accepted" && (
                        <button type="button" onClick={()=>deleteApplication(selected)} style={{padding:"0.65rem 1rem",borderRadius:"100px",cursor:"pointer",fontWeight:800,border:"1px solid rgba(239,68,68,0.6)",background:"rgba(239,68,68,0.12)",color:"#f87171"}}>{deleteAppConfirm===selected._id ? "⚠️ Conferma eliminazione" : "🗑️ Elimina candidatura"}</button>
                      )}
                    </div>
                    <p style={{color:"var(--text-muted)",fontSize:"0.85rem",marginTop:"0.6rem"}}>Accettando: email automatica al candidato; a posti esauriti annuncio chiuso/nascosto. Accettata resta Accettata finché non la elimini tu con «Elimina candidatura». Rifiuta ed elimina cancella la candidatura dal database, senza email automatica.</p>
                    <div style={{display:"flex",gap:"0.5rem",flexWrap:"wrap",marginTop:"1rem"}}>
                      <button type="button" className="btn-secondary" style={{width:"auto",padding:"0.7rem 1.2rem"}} onClick={async()=>{try{const r=await api.post(`/api/admin/jobs/applications/${selected._id}/share-link`); const text=`Candidatura privata ${selected.name} per ${selected.positionTitle} (link scade in 7 giorni, solo per te/Pingu): ${r.data.url}`; await navigator.clipboard.writeText(text); setNotice("Link privato copiato (7 giorni, revocabile): incollalo a Pingu 🐧");}catch{setError("Creazione link privato non riuscita.");}}}>Condividi / Invia a Muse (link privato)</button>
                      <button type="button" className="btn-secondary" style={{width:"auto",padding:"0.7rem 1.2rem"}} onClick={async()=>{try{const r=await api.delete(`/api/admin/jobs/applications/${selected._id}/share-link`); setNotice(r.data.message);}catch{setError("Revoca non riuscita.");}}}>Revoca link privato</button>
                    </div>
                    <div className="input-group" style={{ marginTop: "1.75rem" }}>
                      <label className="input-label" htmlFor="app-status">Stato candidatura</label>
                      <select
                        id="app-status"
                        className="input-field"
                        value={selected.status}
                        onChange={(e) => updateApplication({ status: e.target.value })}
                      >
                        {Object.entries(APPLICATION_STATUS).filter(([value]) => value !== "rejected").map(([value, st]) => (
                          <option key={value} value={value} style={{ color: "black" }}>{st.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="input-group">
                      <label className="input-label" htmlFor="app-notes">Note interne (solo dashboard)</label>
                      <textarea id="app-notes" className="input-field" rows={3} value={notesDraft} onChange={(e) => setNotesDraft(e.target.value)} maxLength={4000} placeholder="Appunti sulla candidatura…" style={{ resize: "vertical", lineHeight: 1.6 }} />
                    </div>
                    <button type="button" className="btn-secondary" onClick={() => updateApplication({ notes: notesDraft })} style={{ width: "auto", padding: "0.75rem 1.4rem" }}>
                      Salva note
                    </button>
                    <div style={{ marginTop: "2rem", borderTop: "1px solid var(--border-subtle)", paddingTop: "1.5rem" }}>
                      <h4 style={{ marginBottom: "0.5rem" }}>Rispondi via email al candidato</h4>
                      <p style={{ color: "var(--text-muted)", fontSize: "0.88rem", lineHeight: 1.6, marginBottom: "1rem" }}>L'email parte da business.matty47ghigo@gmail.com verso {selected.email}. Puoi includere il link per prenotare il colloquio.</p>
                      <div className="input-group"><label className="input-label" htmlFor="reply-subject">Oggetto</label><input id="reply-subject" className="input-field" value={replySubject} onChange={(e)=>setReplySubject(e.target.value)} maxLength={160} /></div>
                      <div className="input-group"><label className="input-label" htmlFor="reply-message">Messaggio *</label><textarea id="reply-message" className="input-field" rows={5} value={replyMessage} onChange={(e)=>setReplyMessage(e.target.value)} maxLength={6000} placeholder="Ciao, grazie per la candidatura…" style={{resize:"vertical",lineHeight:1.6}} /></div>
                      <label style={{display:"flex",gap:"0.6rem",alignItems:"center",color:"var(--text-muted)",margin:"0.75rem 0",cursor:"pointer"}}><input type="checkbox" checked={includeBooking} onChange={(e)=>setIncludeBooking(e.target.checked)} style={{width:"18px",height:"18px"}} /> Includi link prenotazione colloquio</label>
                      {includeBooking && (<div className="input-group"><label className="input-label" htmlFor="booking-url">Link prenotazione colloquio</label><input id="booking-url" className="input-field" type="url" value={bookingUrl} onChange={(e)=>setBookingUrl(e.target.value)} /></div>)}
                      <button type="button" className="btn-primary" disabled={sendingReply} onClick={sendReply} style={{width:"auto",padding:"0.85rem 1.6rem",opacity:sendingReply?0.65:1}}>{sendingReply ? "Invio…" : includeBooking ? "Invia email con link colloquio" : "Invia email al candidato"}</button>
                      {((selected.replies||[]).length>0 || (selected.candidateReplies||[]).length>0) && (
                        <div style={{marginTop:"1.5rem"}}>
                          <h5 style={{marginBottom:"0.5rem"}}>Conversazione email</h5>
                          {[
                            ...(selected.replies||[]).map((r)=>({who:"Tu (dashboard)",date:r.sentAt,subject:r.subject,message:r.message,bookingUrl:r.bookingUrl,mine:true})),
                            ...(selected.candidateReplies||[]).map((r)=>({who:selected.name,date:r.receivedAt,subject:r.subject,message:r.message,attachmentNames:r.attachmentNames,attachments:r.attachments,mine:false})),
                          ].sort((a,b)=>new Date(a.date)-new Date(b.date)).map((r,i)=>(
                            <div key={i} style={{border:`1px solid ${r.mine?"var(--border-subtle)":"rgba(0,229,255,0.45)"}`,background:r.mine?"transparent":"rgba(0,229,255,0.06)",borderRadius:"0.75rem",padding:"0.8rem",marginBottom:"0.5rem",color:"var(--text-muted)",fontSize:"0.88rem",lineHeight:1.6,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>
                              <b style={{color:"white"}}>{r.who}</b> · {formatDate(r.date)}<br/>
                              <b style={{color:"white"}}>{r.subject}</b><br/>{r.message}
                              {r.bookingUrl && <><br/>Colloquio: {r.bookingUrl}</>}
                              {(r.attachments||[]).map((att,j)=>(
                                <span key={j}><br/><button type="button" onClick={()=>downloadAttachment(att)} style={{background:"transparent",border:"1px solid rgba(0,229,255,0.45)",color:"#00e5ff",borderRadius:"0.6rem",padding:"0.35rem 0.8rem",cursor:"pointer",fontWeight:700,fontSize:"0.82rem"}}>📎 Scarica {att.fileName} ({Math.max(1,Math.round((att.size||0)/1024))} KB)</button></span>
                              ))}
                              {(r.attachments||[]).length===0 && (r.attachmentNames||[]).length>0 && <><br/>📎 Allegati nella mail: {r.attachmentNames.join(", ")}</>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <p style={{ color: "var(--text-muted)", marginTop: "1.5rem" }}>
                    Il tuo ruolo può vedere le candidature ma non modificarle.
                  </p>
                )}

                {user.isAdmin && (
                  <div>
                    <button
                      type="button"
                      onClick={() => deleteApplication(selected)}
                      style={{ marginTop: "1.5rem", background: "transparent", border: "1px solid rgba(239,68,68,0.45)", color: "#f87171", borderRadius: "0.75rem", padding: "0.65rem 1rem", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "0.5rem", fontWeight: 700 }}
                    >
                      <Trash2 size={16} /> {deleteAppConfirm === selected._id ? "Conferma eliminazione" : "Elimina candidatura"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <style>{`
        .jobs-layout {
          display: grid;
          grid-template-columns: minmax(260px, 380px) minmax(0, 1fr);
          gap: 1.25rem;
          align-items: start;
        }
        @media (max-width: 900px) {
          .jobs-layout { grid-template-columns: minmax(0, 1fr); }
        }
      `}</style>
    </div>
  );
}
