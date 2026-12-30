import React, { useCallback, useEffect, useState } from "react";
import api from "../../utils/api";

const STATUS = {
  submitted: { label: "In attesa di approvazione", color: "#fbbf24" },
  approved: { label: "Approvata", color: "#34d399" },
  changes_requested: { label: "Modifica richiesta", color: "#f97316" },
  rejected: { label: "Rifiutata", color: "#f87171" },
};
const input = { width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.04)", color: "inherit", marginBottom: 10 };
const btn = { padding: "8px 14px", borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 700, marginRight: 8, marginTop: 6 };
const MAX_FILE_SIZE = 3 * 1024 * 1024;
const STAGE_LABEL = { strategist: "Strategist", copywriter: "Copywriter", designer: "Designer", social: "Social Media Manager", owner: "Mattia (approvazione)", approved: "Approvato", rejected: "Rifiutato" };
const STAGE_COLOR = { strategist: "#c084fc", copywriter: "#60a5fa", designer: "#f472b6", social: "#fbbf24", owner: "#00e5ff", approved: "#34d399", rejected: "#f87171" };

// Anteprima file allegato: scaricata con login (solo admin/autore).
function DraftFilePreview({ draft }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = "";
    api.get(`/api/team-media/drafts/${draft._id}/attachment`, { responseType: "blob" })
      .then((res) => { objectUrl = URL.createObjectURL(res.data); setUrl(objectUrl); })
      .catch(() => setFailed(true));
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [draft._id]);
  const f = draft.attachmentFile;
  if (!f) return null;
  return (
    <div style={{ margin: "10px 0" }}>
      <div style={{ opacity: 0.8, fontSize: 13, marginBottom: 6 }}>📎 {f.fileName} ({Math.max(1, Math.round((f.size || 0) / 1024))} KB)</div>
      {failed && <p style={{ color: "#f87171" }}>Anteprima non caricata.</p>}
      {url && f.mimeType?.startsWith("image/") && <img src={url} alt={f.fileName} style={{ maxWidth: "100%", maxHeight: 420, borderRadius: 12, display: "block" }} />}
      {url && f.mimeType?.startsWith("video/") && <video src={url} controls style={{ maxWidth: "100%", maxHeight: 420, borderRadius: 12, display: "block" }} />}
    </div>
  );
}

export default function TeamMedia() {
  const [drafts, setDrafts] = useState([]);
  const [isOwner, setIsOwner] = useState(false);
  const [form, setForm] = useState({ title: "", caption: "", attachmentUrl: "", attachmentName: "", proposedDate: "" });
  const [comments, setComments] = useState({});
  const [members, setMembers] = useState([]);
  const [memberId, setMemberId] = useState("");
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState("");
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [file, setFile] = useState(null);
  const [sending, setSending] = useState(false);
  // Sezione comune: chat di gruppo + progetti a pipeline.
  const [overview, setOverview] = useState(null);
  const [groupText, setGroupText] = useState("");
  const [projectForm, setProjectForm] = useState({ title: "", brief: "", proposedDate: "" });
  const [stageForms, setStageForms] = useState({});
  const [decisionComments, setDecisionComments] = useState({});
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState("");

  const loadDrafts = useCallback(async () => {
    try {
      const { data } = await api.get("/api/team-media/drafts");
      setDrafts(data.drafts || []); setIsOwner(!!data.isOwner);
    } catch (e) { setError(e.response?.data?.message || "Errore caricamento bozze"); }
  }, []);

  const loadChat = useCallback(async (mid) => {
    try {
      const { data } = await api.get("/api/team-media/messages", { params: mid ? { memberId: mid } : {} });
      if (data.members) setMembers(data.members);
      setMessages(data.messages || []);
    } catch (e) { /* chat vuota */ }
  }, []);

  const loadOverview = useCallback(async () => {
    try { const { data } = await api.get("/api/team-media/overview"); setOverview(data); }
    catch (e) { setError(e.response?.data?.message || "Errore caricamento sezione comune"); }
  }, []);

  useEffect(() => { loadDrafts(); loadChat(); loadOverview(); }, [loadDrafts, loadChat, loadOverview]);
  useEffect(() => { if (isOwner && memberId) loadChat(memberId); }, [isOwner, memberId, loadChat]);

  const pickFile = (e) => {
    const f = e.target.files?.[0] || null;
    setError("");
    if (f && !/^(image\/(jpeg|png|gif|webp)|video\/(mp4|quicktime|webm))$/.test(f.type)) {
      setError("Allega solo immagini (JPG, PNG, GIF, WEBP) o video (MP4, MOV, WEBM)."); e.target.value = ""; setFile(null); return;
    }
    if (f && f.size > MAX_FILE_SIZE) {
      setError("File troppo grande: massimo 3 MB. Per video più grandi usa il link allegato."); e.target.value = ""; setFile(null); return;
    }
    setFile(f);
  };

  const submitDraft = async (e) => {
    e.preventDefault(); setError(""); setSending(true);
    try {
      let attachmentFile;
      if (file) {
        const dataBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        attachmentFile = { fileName: file.name, mimeType: file.type, dataBase64 };
      }
      await api.post("/api/team-media/drafts", { ...form, attachmentFile });
      setForm({ title: "", caption: "", attachmentUrl: "", attachmentName: "", proposedDate: "" });
      setFile(null);
      const fileInput = document.getElementById("tm-file"); if (fileInput) fileInput.value = "";
      loadDrafts();
    } catch (err) { setError(err.response?.data?.message || "Invio bozza non riuscito"); }
    setSending(false);
  };

  const review = async (id, status) => {
    try {
      await api.patch(`/api/team-media/drafts/${id}`, { status, reviewComment: comments[id] || "" });
      loadDrafts();
    } catch (err) { setError(err.response?.data?.message || "Aggiornamento non riuscito"); }
  };

  const deleteDraft = async (id) => {
    setDeletingId(id); setError("");
    try {
      await api.delete(`/api/team-media/drafts/${id}`);
      setDrafts((prev) => prev.filter((d) => d._id !== id));
      setConfirmDeleteId("");
    } catch (err) { setError(err.response?.data?.message || "Eliminazione non riuscita"); }
    setDeletingId("");
  };

  const sendChat = async (e) => {
    e.preventDefault(); if (!chatText.trim()) return;
    try {
      await api.post("/api/team-media/messages", { text: chatText, memberId: isOwner ? memberId : undefined });
      setChatText(""); loadChat(isOwner ? memberId : undefined);
    } catch (err) { setError(err.response?.data?.message || "Messaggio non inviato"); }
  };


  const sendGroup = async (e) => {
    e.preventDefault(); if (!groupText.trim()) return;
    try { await api.post("/api/team-media/group-messages", { text: groupText }); setGroupText(""); loadOverview(); }
    catch (err) { setError(err.response?.data?.message || "Messaggio di gruppo non inviato"); }
  };

  const createProject = async (e) => {
    e.preventDefault(); setError("");
    try {
      await api.post("/api/team-media/projects", projectForm);
      setProjectForm({ title: "", brief: "", proposedDate: "" }); loadOverview();
    } catch (err) { setError(err.response?.data?.message || "Creazione progetto non riuscita"); }
  };

  const advanceProject = async (project) => {
    const f = stageForms[project._id] || {};
    try {
      await api.patch(`/api/team-media/projects/${project._id}/advance`, { text: f.text || "", attachmentUrl: f.attachmentUrl || "", comment: f.comment || "" });
      setStageForms((prev) => ({ ...prev, [project._id]: {} })); loadOverview();
    } catch (err) { setError(err.response?.data?.message || "Passaggio di fase non riuscito"); }
  };

  const decideProject = async (id, decision) => {
    try {
      await api.post(`/api/team-media/projects/${id}/decision`, { decision, comment: decisionComments[id] || "" });
      loadOverview();
    } catch (err) { setError(err.response?.data?.message || "Decisione non salvata"); }
  };

  const deleteProject = async (id) => {
    try { await api.delete(`/api/team-media/projects/${id}`); setConfirmDeleteProjectId(""); loadOverview(); }
    catch (err) { setError(err.response?.data?.message || "Eliminazione progetto non riuscita"); }
  };

  const canAdvanceProject = (project) => overview && ["strategist", "copywriter", "designer", "social"].includes(project.stage)
    && (overview.isOwner || overview.myStage === project.stage);

  return (
    <div style={{ maxWidth: 900 }}>
      <h1>Team Media</h1>
      <p style={{ opacity: 0.8 }}>Sezione comune: chat di gruppo e progetti condivisi Strategist → Copywriter → Designer → Social Media Manager → Mattia. Le fasi di ruoli senza membri vengono saltate. Niente viene pubblicato automaticamente: pubblica Mattia dopo l'approvazione.</p>
      {error && <p style={{ color: "#f87171" }}>{error}</p>}


      <h2>Ruoli Team Media</h2>
      {!overview && <p style={{ opacity: 0.7 }}>Caricamento sezione comune…</p>}
      {overview && (
        <div style={{ marginBottom: 16 }}>
          {overview.rolePresence.map((r) => (
            <div key={r.stage} style={{ margin: "4px 0" }}>
              <span style={{ color: STAGE_COLOR[r.stage], fontWeight: 700 }}>{r.label}</span>
              {" — "}{r.task}: {r.present ? r.members.join(", ") : "nessun membro ancora (fase saltata per ora)"}
            </div>
          ))}
          <div style={{ margin: "4px 0" }}><span style={{ color: STAGE_COLOR.owner, fontWeight: 700 }}>Mattia</span> — approvazione finale</div>
        </div>
      )}

      <h2>Chat di gruppo</h2>
      <div style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: 16, marginBottom: 12, maxHeight: 320, overflowY: "auto" }}>
        {(!overview || overview.groupMessages.length === 0) && <p style={{ opacity: 0.7 }}>Nessun messaggio di gruppo.</p>}
        {overview?.groupMessages.map((m) => (
          <p key={m._id} style={{ margin: "6px 0" }}><strong>{m.authorName}{m.authorRole && m.authorRole !== m.authorName ? ` (${m.authorRole})` : ""}:</strong> {m.text}</p>
        ))}
      </div>
      <form onSubmit={sendGroup}>
        <input style={input} placeholder="Scrivi a tutto il Team Media (es. Mi servono sette contenuti per questa settimana)" value={groupText} onChange={(e) => setGroupText(e.target.value)} />
        <button style={{ ...btn, background: "#00e5ff", color: "#000" }} type="submit">Invia al gruppo</button>
      </form>

      <h2 style={{ marginTop: 32 }}>Progetti condivisi</h2>
      <form onSubmit={createProject}>
        <input style={input} placeholder="Titolo del progetto (es. Sette contenuti per questa settimana)" value={projectForm.title} onChange={(e) => setProjectForm({ ...projectForm, title: e.target.value })} required />
        <textarea style={input} rows={3} placeholder="Richiesta / brief per il Team Media" value={projectForm.brief} onChange={(e) => setProjectForm({ ...projectForm, brief: e.target.value })} />
        <label htmlFor="tm-project-date" style={{ display: "block", marginBottom: 6, fontWeight: 700 }}>Data proposta</label>
        <input id="tm-project-date" style={input} type="date" value={projectForm.proposedDate} onChange={(e) => setProjectForm({ ...projectForm, proposedDate: e.target.value })} />
        <button style={{ ...btn, background: "#00e5ff", color: "#000" }} type="submit">Crea progetto condiviso</button>
      </form>
      {overview && overview.projects.length === 0 && <p style={{ opacity: 0.7 }}>Nessun progetto condiviso ancora.</p>}
      {overview?.projects.map((pr) => (
        <div key={pr._id} style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: 16, margin: "14px 0" }}>
          <strong>{pr.title}</strong>{" "}
          <span style={{ color: STAGE_COLOR[pr.stage], fontWeight: 700 }}>
            {pr.stage === "approved" || pr.stage === "rejected" ? STAGE_LABEL[pr.stage] : `Ora tocca a: ${STAGE_LABEL[pr.stage]}`}
          </span>
          <div style={{ opacity: 0.7, fontSize: 13 }}>
            Creato da {pr.createdByName} · giro {pr.round} · {new Date(pr.createdAt).toLocaleString("it-IT")}
            {pr.proposedDate ? ` · data proposta ${new Date(pr.proposedDate).toLocaleDateString("it-IT")}` : ""}
          </div>
          <div style={{ margin: "8px 0", fontSize: 13 }}>
            {overview.rolePresence.map((r) => (
              <span key={r.stage} style={{ marginRight: 10, opacity: r.present ? 1 : 0.45, color: pr.stage === r.stage ? STAGE_COLOR[r.stage] : "inherit", fontWeight: pr.stage === r.stage ? 700 : 400 }}>
                {r.label}{r.present ? "" : " (saltato)"} →
              </span>
            ))}
            <span style={{ color: pr.stage === "owner" ? STAGE_COLOR.owner : "inherit", fontWeight: pr.stage === "owner" ? 700 : 400 }}>Mattia</span>
          </div>
          {pr.brief && <p style={{ whiteSpace: "pre-wrap" }}><strong>Richiesta:</strong> {pr.brief}</p>}
          {overview.rolePresence.map((r) => {
            const c = pr.contributions?.[r.stage];
            if (!c || (!c.text && !c.attachmentUrl)) return null;
            return (
              <div key={r.stage} style={{ margin: "8px 0" }}>
                <strong style={{ color: STAGE_COLOR[r.stage] }}>{r.label}</strong>
                {c.byName ? ` (${c.byName}, giro ${c.round || 1})` : ""}:
                {c.text && <div style={{ whiteSpace: "pre-wrap" }}>{c.text}</div>}
                {c.attachmentUrl && <div><a href={c.attachmentUrl} target="_blank" rel="noreferrer">Apri allegato (link)</a></div>}
              </div>
            );
          })}
          {pr.reviewComment && <p style={{ opacity: 0.85 }}>Commento di Mattia: {pr.reviewComment}</p>}
          {canAdvanceProject(pr) && (
            <div style={{ marginTop: 10 }}>
              <textarea style={input} rows={3} placeholder={`La tua parte da ${STAGE_LABEL[pr.stage]} (strategia / testi / grafica / contenuto pronto)`}
                value={stageForms[pr._id]?.text || ""}
                onChange={(e) => setStageForms((prev) => ({ ...prev, [pr._id]: { ...(prev[pr._id] || {}), text: e.target.value } }))} />
              <input style={input} placeholder="Link allegato immagine/video (https://...)"
                value={stageForms[pr._id]?.attachmentUrl || ""}
                onChange={(e) => setStageForms((prev) => ({ ...prev, [pr._id]: { ...(prev[pr._id] || {}), attachmentUrl: e.target.value } }))} />
              <button style={{ ...btn, background: "#00e5ff", color: "#000" }} onClick={() => advanceProject(pr)}>
                Completa e passa avanti
              </button>
            </div>
          )}
          {overview.isOwner && pr.stage === "owner" && (
            <div style={{ marginTop: 10 }}>
              <input style={input} placeholder="Commento (per rimandare indietro / rifiutare)" value={decisionComments[pr._id] || ""} onChange={(e) => setDecisionComments({ ...decisionComments, [pr._id]: e.target.value })} />
              <button style={{ ...btn, background: "#34d399", color: "#000" }} onClick={() => decideProject(pr._id, "approved")}>Approva</button>
              <button style={{ ...btn, background: "#f97316", color: "#000" }} onClick={() => decideProject(pr._id, "changes")}>Rimanda indietro (giro da capo)</button>
              <button style={{ ...btn, background: "#f87171", color: "#000" }} onClick={() => decideProject(pr._id, "rejected")}>Rifiuta</button>
            </div>
          )}
          {pr.history?.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer", opacity: 0.85 }}>Storico passaggi ({pr.history.length})</summary>
              {pr.history.map((h, i) => (
                <p key={i} style={{ margin: "4px 0", fontSize: 13, opacity: 0.85 }}>
                  {new Date(h.at).toLocaleString("it-IT")} · {h.byName}{h.byRole ? ` (${h.byRole})` : ""}: {h.fromStage ? `${STAGE_LABEL[h.fromStage] || h.fromStage} → ` : ""}{STAGE_LABEL[h.toStage] || h.toStage} · giro {h.round}
                  {h.comment ? ` — ${h.comment}` : ""}
                </p>
              ))}
            </details>
          )}
          {overview.isOwner && (confirmDeleteProjectId === pr._id ? (
            <div style={{ marginTop: 8 }}>
              <span style={{ marginRight: 8 }}>Eliminare definitivamente questo progetto?</span>
              <button style={{ ...btn, background: "#f87171", color: "#000" }} onClick={() => deleteProject(pr._id)}>Sì, elimina</button>
              <button style={{ ...btn, background: "rgba(255,255,255,0.12)", color: "inherit" }} onClick={() => setConfirmDeleteProjectId("")}>Annulla</button>
            </div>
          ) : (
            <button style={{ ...btn, background: "transparent", color: "#f87171", border: "1px solid #f87171" }} onClick={() => setConfirmDeleteProjectId(pr._id)}>Elimina progetto</button>
          ))}
        </div>
      ))}

      <h2 style={{ marginTop: 32 }}>Nuova bozza singola</h2>
      <form onSubmit={submitDraft}>
        <input style={input} placeholder="Titolo della bozza" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        <textarea style={input} rows={5} placeholder="Testo / caption" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} />
        <input style={input} placeholder="Link allegato immagine/video (https://...)" value={form.attachmentUrl} onChange={(e) => setForm({ ...form, attachmentUrl: e.target.value })} />
        <label htmlFor="tm-file" style={{ display: "block", marginBottom: 6, fontWeight: 700 }}>Allega file immagine o video (max 3 MB)</label>
        <input id="tm-file" style={input} type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm" onChange={pickFile} />
        {file && <p style={{ opacity: 0.85, marginTop: -4 }}>File scelto: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)</p>}
        <label htmlFor="tm-date" style={{ display: "block", marginBottom: 6, fontWeight: 700 }}>Data proposta</label>
        <input id="tm-date" style={input} type="date" value={form.proposedDate} onChange={(e) => setForm({ ...form, proposedDate: e.target.value })} />
        <button style={{ ...btn, background: "#00e5ff", color: "#000", opacity: sending ? 0.65 : 1 }} type="submit" disabled={sending}>{sending ? "Invio…" : "Invia bozza"}</button>
      </form>

      <h2 style={{ marginTop: 32 }}>Bozze singole</h2>
      {drafts.length === 0 && <p style={{ opacity: 0.7 }}>Nessuna bozza ancora.</p>}
      {drafts.map((d) => (
        <div key={d._id} style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: 16, marginBottom: 14 }}>
          <strong>{d.title}</strong>{" "}
          <span style={{ color: STATUS[d.status]?.color, fontWeight: 700 }}>{STATUS[d.status]?.label || d.status}</span>
          <div style={{ opacity: 0.7, fontSize: 13 }}>{d.authorName} · {new Date(d.createdAt).toLocaleString("it-IT")}{d.proposedDate ? ` · data proposta ${new Date(d.proposedDate).toLocaleDateString("it-IT")}` : ""}</div>
          {d.caption && <p style={{ whiteSpace: "pre-wrap" }}>{d.caption}</p>}
          {d.attachmentUrl && <p><a href={d.attachmentUrl} target="_blank" rel="noreferrer">Apri allegato (link)</a></p>}
          {d.attachmentFile && <DraftFilePreview draft={d} />}
          {d.reviewComment && <p style={{ opacity: 0.85 }}>Commento di Mattia: {d.reviewComment}</p>}
          {isOwner && (
            <div>
              <input style={input} placeholder="Commento (per modifica/rifiuto)" value={comments[d._id] || ""} onChange={(e) => setComments({ ...comments, [d._id]: e.target.value })} />
              <button style={{ ...btn, background: "#34d399", color: "#000" }} onClick={() => review(d._id, "approved")}>Approva</button>
              <button style={{ ...btn, background: "#f97316", color: "#000" }} onClick={() => review(d._id, "changes_requested")}>Chiedi modifica</button>
              <button style={{ ...btn, background: "#f87171", color: "#000" }} onClick={() => review(d._id, "rejected")}>Rifiuta</button>
            </div>
          )}
          {confirmDeleteId === d._id ? (
            <div style={{ marginTop: 8 }}>
              <span style={{ marginRight: 8 }}>Eliminare definitivamente questa bozza?</span>
              <button style={{ ...btn, background: "#f87171", color: "#000" }} disabled={deletingId === d._id} onClick={() => deleteDraft(d._id)}>{deletingId === d._id ? "Elimino..." : "Sì, elimina"}</button>
              <button style={{ ...btn, background: "rgba(255,255,255,0.12)", color: "inherit" }} disabled={deletingId === d._id} onClick={() => setConfirmDeleteId("")}>Annulla</button>
            </div>
          ) : (
            <button style={{ ...btn, background: "transparent", color: "#f87171", border: "1px solid #f87171" }} onClick={() => setConfirmDeleteId(d._id)}>Elimina bozza</button>
          )}
        </div>
      ))}

      <h2 style={{ marginTop: 32 }}>Chat interna (singola)</h2>
      {isOwner && (
        <select style={input} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
          <option value="">Seleziona membro Team Media</option>
          {members.map((m) => <option key={m._id} value={m._id}>{[m.name, m.surname].filter(Boolean).join(" ") || m.email}</option>)}
        </select>
      )}
      <div style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: 16, marginBottom: 12, maxHeight: 320, overflowY: "auto" }}>
        {messages.length === 0 && <p style={{ opacity: 0.7 }}>Nessun messaggio.</p>}
        {messages.map((m) => (
          <p key={m._id} style={{ margin: "6px 0" }}><strong>{m.authorName}:</strong> {m.text}</p>
        ))}
      </div>
      <form onSubmit={sendChat}>
        <input style={input} placeholder="Scrivi un messaggio" value={chatText} onChange={(e) => setChatText(e.target.value)} />
        <button style={{ ...btn, background: "#00e5ff", color: "#000" }} type="submit">Invia</button>
      </form>
    </div>
  );
}
