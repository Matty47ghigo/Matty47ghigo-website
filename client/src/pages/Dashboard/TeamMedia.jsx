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

  useEffect(() => { loadDrafts(); loadChat(); }, [loadDrafts, loadChat]);
  useEffect(() => { if (isOwner && memberId) loadChat(memberId); }, [isOwner, memberId, loadChat]);

  const submitDraft = async (e) => {
    e.preventDefault(); setError("");
    try {
      await api.post("/api/team-media/drafts", form);
      setForm({ title: "", caption: "", attachmentUrl: "", attachmentName: "", proposedDate: "" });
      loadDrafts();
    } catch (err) { setError(err.response?.data?.message || "Invio bozza non riuscito"); }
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

  return (
    <div style={{ maxWidth: 900 }}>
      <h1>Team Media</h1>
      <p style={{ opacity: 0.8 }}>Bozze social da approvare e chat interna. Niente viene pubblicato automaticamente: pubblica Mattia dopo l'approvazione.</p>
      {error && <p style={{ color: "#f87171" }}>{error}</p>}

      <h2>Nuova bozza</h2>
      <form onSubmit={submitDraft}>
        <input style={input} placeholder="Titolo della bozza" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        <textarea style={input} rows={5} placeholder="Testo / caption" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} />
        <input style={input} placeholder="Link allegato immagine/video (https://...)" value={form.attachmentUrl} onChange={(e) => setForm({ ...form, attachmentUrl: e.target.value })} />
        <input style={input} type="date" value={form.proposedDate} onChange={(e) => setForm({ ...form, proposedDate: e.target.value })} />
        <button style={{ ...btn, background: "#00e5ff", color: "#000" }} type="submit">Invia bozza</button>
      </form>

      <h2 style={{ marginTop: 32 }}>Bozze</h2>
      {drafts.length === 0 && <p style={{ opacity: 0.7 }}>Nessuna bozza ancora.</p>}
      {drafts.map((d) => (
        <div key={d._id} style={{ border: "1px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: 16, marginBottom: 14 }}>
          <strong>{d.title}</strong>{" "}
          <span style={{ color: STATUS[d.status]?.color, fontWeight: 700 }}>{STATUS[d.status]?.label || d.status}</span>
          <div style={{ opacity: 0.7, fontSize: 13 }}>{d.authorName} · {new Date(d.createdAt).toLocaleString("it-IT")}{d.proposedDate ? ` · data proposta ${new Date(d.proposedDate).toLocaleDateString("it-IT")}` : ""}</div>
          {d.caption && <p style={{ whiteSpace: "pre-wrap" }}>{d.caption}</p>}
          {d.attachmentUrl && <p><a href={d.attachmentUrl} target="_blank" rel="noreferrer">Apri allegato</a></p>}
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

      <h2 style={{ marginTop: 32 }}>Chat interna</h2>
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
