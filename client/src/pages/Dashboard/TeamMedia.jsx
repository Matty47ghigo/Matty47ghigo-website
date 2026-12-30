import React, { useCallback, useEffect, useState } from "react";
import api from "../../utils/api";

const input = { width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.04)", color: "inherit", marginBottom: 10 };
const btn = { padding: "8px 14px", borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 700, marginRight: 8, marginTop: 6 };
const STAGE_LABEL = { strategist: "Strategist", copywriter: "Copywriter", designer: "Designer", social: "Social Media Manager", owner: "Mattia (approvazione)", approved: "Approvato", rejected: "Rifiutato" };
const STAGE_COLOR = { strategist: "#c084fc", copywriter: "#60a5fa", designer: "#f472b6", social: "#fbbf24", owner: "#00e5ff", approved: "#34d399", rejected: "#f87171" };

export default function TeamMedia() {
  // Sezione comune: chat di gruppo + progetti a pipeline.
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState("");
  const [groupText, setGroupText] = useState("");
  const [projectForm, setProjectForm] = useState({ title: "", brief: "", proposedDate: "" });
  const [stageForms, setStageForms] = useState({});
  const [decisionComments, setDecisionComments] = useState({});
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState("");

  const loadOverview = useCallback(async () => {
    try { const { data } = await api.get("/api/team-media/overview"); setOverview(data); }
    catch (e) { setError(e.response?.data?.message || "Errore caricamento sezione comune"); }
  }, []);

  useEffect(() => { loadOverview(); }, [loadOverview]);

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

    </div>
  );
}
