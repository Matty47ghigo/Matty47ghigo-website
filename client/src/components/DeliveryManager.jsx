import React, { useCallback, useEffect, useState } from "react";
import api from "../utils/api";
import { Upload, Link2, StickyNote, Trash2, Pencil, ExternalLink } from "lucide-react";

// Gestione consegne Area Download per un cliente (solo admin).
// Usata sia dall'elenco Utenti sia dal dettaglio Ordine: stessa area,
// sincronizzata su utente + ordine + ticket.
// Tipi: file caricato (zip ecc.), link (GitHub, sito sul dominio del
// cliente...), nota privata/accessi.
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const CHUNK_SIZE = 3 * 1024 * 1024;

export const formatSize = (bytes) => {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const inputStyle = {
  width: "100%", padding: "0.75rem", background: "rgba(255,255,255,0.02)",
  border: "1px solid var(--border-subtle)", borderRadius: "0.75rem",
  color: "white", fontSize: "0.875rem",
};

const TYPE_LABEL = { file: "File", link: "Link", note: "Nota / accessi" };

const DeliveryManager = ({ userId, tickets = [], orders = [], presetOrderId = "", presetTicketId = "", onChanged }) => {
  const [deliveries, setDeliveries] = useState([]);
  const [type, setType] = useState("file");
  const [form, setForm] = useState({ title: "", notes: "", url: "", content: "", ticketId: presetTicketId || "", orderId: presetOrderId || "" });
  const [file, setFile] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await api.get(`/api/admin/users/${userId}/downloads`);
      setDeliveries(Array.isArray(res.data) ? res.data : []);
    } catch (err) { console.error(err); }
  }, [userId]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    setForm((f) => ({ ...f, orderId: presetOrderId || f.orderId, ticketId: presetTicketId || f.ticketId }));
  }, [presetOrderId, presetTicketId]);

  if (!userId) {
    return (
      <p className="text-muted text-sm">
        Questo ordine non e' collegato a un account registrato (acquisto
        guest): per consegnare file/link nell'Area Download serve che il
        cliente abbia un account. Chiedigli di registrarsi con la stessa
        email e aprire un ticket con il codice ordine.
      </p>
    );
  }

  const resetForm = () => {
    setForm({ title: "", notes: "", url: "", content: "", ticketId: presetTicketId || "", orderId: presetOrderId || "" });
    setFile(null);
    setEditing(null);
    setProgress(0);
  };

  const startEdit = (delivery) => {
    setEditing(delivery);
    setType(delivery.type || "file");
    setForm({
      title: delivery.title || "",
      notes: delivery.notes || "",
      url: delivery.url || "",
      content: delivery.content || "",
      ticketId: delivery.ticketId || "",
      orderId: delivery.orderId || "",
    });
    setFile(null);
    setMsg("");
    setError("");
  };

  const submit = async () => {
    if (busy) return;
    setError("");
    setMsg("");
    if (!form.title.trim()) { setError("Inserisci un titolo per la consegna."); return; }
    setBusy(true);
    try {
      if (editing) {
        await api.patch(`/api/admin/downloads/${editing._id}`, {
          title: form.title.trim(),
          notes: form.notes.trim(),
          url: form.url.trim(),
          content: form.content,
          ticketId: form.ticketId || null,
          orderId: form.orderId || null,
        });
        setMsg("Consegna aggiornata: il cliente la vede aggiornata in Dashboard -> Download.");
      } else if (type === "file") {
        if (!file) { setError("Scegli un file (zip, cartella zippata, qualsiasi file)."); setBusy(false); return; }
        if (file.size > MAX_FILE_SIZE) {
          setError(`File troppo grande (${formatSize(file.size)}): massimo 50 MB. Comprimilo in zip o dividilo.`);
          setBusy(false);
          return;
        }
        const initRes = await api.post(`/api/admin/users/${userId}/downloads/init`, {
          title: form.title.trim(),
          notes: form.notes.trim(),
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          ticketId: form.ticketId || undefined,
          orderId: form.orderId || undefined,
        });
        const deliveryId = initRes.data.delivery._id;
        const chunkSize = initRes.data.chunkSize || CHUNK_SIZE;
        const totalChunks = Math.ceil(file.size / chunkSize);
        for (let i = 0; i < totalChunks; i += 1) {
          const chunk = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
          // eslint-disable-next-line no-await-in-loop
          await api.post(`/api/admin/downloads/${deliveryId}/chunks/${i}`, chunk, {
            headers: { "Content-Type": "application/octet-stream" },
          });
          setProgress(Math.round(((i + 1) / totalChunks) * 100));
        }
        await api.post(`/api/admin/downloads/${deliveryId}/complete`, {});
        setMsg(`File "${form.title.trim()}" caricato: il cliente lo scarica da Dashboard -> Download${form.ticketId ? " e gli ho scritto nel ticket" : ""}.`);
      } else {
        await api.post(`/api/admin/users/${userId}/downloads`, {
          type,
          title: form.title.trim(),
          notes: form.notes.trim(),
          url: form.url.trim(),
          content: form.content,
          ticketId: form.ticketId || undefined,
          orderId: form.orderId || undefined,
        });
        setMsg(`${type === "link" ? "Link" : "Nota/accessi"} "${form.title.trim()}" aggiunto: il cliente lo vede in Dashboard -> Download${form.ticketId ? " e gli ho scritto nel ticket" : ""}.`);
      }
      resetForm();
      await refresh();
      if (onChanged) onChanged();
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.message || "Operazione non riuscita. Riprova.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (delivery) => {
    if (!confirm(`Eliminare la consegna "${delivery.title}"? Il cliente non la vedra' piu'.`)) return;
    try {
      await api.delete(`/api/admin/downloads/${delivery._id}`);
      await refresh();
      if (onChanged) onChanged();
    } catch (err) {
      alert(err.response?.data?.message || "Errore eliminazione consegna");
    }
  };

  return (
    <div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.85rem" }}>
        {[
          ["file", Upload, "File / zip"],
          ["link", Link2, "Link (GitHub, sito...)"],
          ["note", StickyNote, "Nota / accessi"],
        ].map(([value, Icon, label]) => (
          <button
            key={value}
            type="button"
            disabled={!!editing}
            onClick={() => setType(value)}
            className={type === value ? "btn-primary" : "btn-secondary"}
            style={{ padding: "0.5rem 0.9rem", fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: "0.4rem", opacity: editing && type !== value ? 0.4 : 1 }}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
        {editing && (
          <button type="button" onClick={resetForm} className="btn-secondary" style={{ padding: "0.5rem 0.9rem", fontSize: "0.75rem" }}>
            Annulla modifica
          </button>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
        <input
          type="text"
          placeholder={type === "link" ? "Titolo (es. Repository GitHub / Sito online)" : type === "note" ? "Titolo (es. Accessi pannello / appunti)" : "Titolo consegna (es. File del tuo sito)"}
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          style={inputStyle}
        />
        {type === "link" && (
          <input
            type="url"
            placeholder="https://github.com/... oppure https://sito-del-cliente.it"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            style={inputStyle}
          />
        )}
        {type === "note" && (
          <textarea
            placeholder={"Accessi / appunti privati per il cliente (es. utente, password temporanea, istruzioni di attivazione).\nVisibile solo a lui e a te."}
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            rows={4}
            style={{ ...inputStyle, resize: "vertical", fontFamily: "monospace" }}
          />
        )}
        <textarea
          placeholder="Note per il cliente (opzionale)"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          rows={2}
          style={{ ...inputStyle, resize: "vertical" }}
        />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
          <select value={form.ticketId} onChange={(e) => setForm({ ...form, ticketId: e.target.value })} style={inputStyle}>
            <option value="">Ticket collegato (opzionale)</option>
            {tickets.map((ticket) => (
              <option key={ticket._id} value={ticket._id}>{ticket.subject} [{ticket.status}]</option>
            ))}
          </select>
          <select value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })} style={inputStyle}>
            <option value="">Ordine collegato (opzionale)</option>
            {orders.map((order) => (
              <option key={order._id} value={order._id}>
                {order.orderNumber || order._id} · {(order.items || []).map((it) => it.name).join(", ")} [{order.status}]
              </option>
            ))}
          </select>
        </div>
        {type === "file" && !editing && (
          <div>
            <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} style={{ color: "white", fontSize: "0.85rem", width: "100%" }} />
            <p className="text-muted text-sm" style={{ marginTop: "0.35rem" }}>
              Zip, cartella zippata o qualsiasi file, massimo 50 MB.
              {file ? ` Selezionato: ${file.name} (${formatSize(file.size)})` : " Per una cartella: comprimila prima in .zip."}
            </p>
          </div>
        )}
        {type === "file" && editing && (
          <p className="text-muted text-sm">File: {editing.fileName} ({formatSize(editing.size)}). Per sostituirlo elimina la consegna e ricaricala.</p>
        )}
        {busy && type === "file" && !editing && (
          <div>
            <div style={{ height: "8px", background: "rgba(255,255,255,0.08)", borderRadius: "100px", overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${progress}%`, background: "#00e5ff", transition: "width 0.2s" }} />
            </div>
            <p className="text-muted text-sm" style={{ marginTop: "0.35rem" }}>Caricamento... {progress}%</p>
          </div>
        )}
        {error && <p className="text-sm" style={{ color: "#f87171" }}>{error}</p>}
        {msg && <p className="text-sm" style={{ color: "#4ade80" }}>{msg}</p>}
        <button onClick={submit} disabled={busy} className="btn-primary" style={{ opacity: busy ? 0.6 : 1 }}>
          {busy ? "Attendi..." : editing ? "Salva modifiche" : type === "file" ? "Carica file sul cliente" : type === "link" ? "Aggiungi link al cliente" : "Aggiungi nota/accessi al cliente"}
        </button>
      </div>

      <div style={{ marginTop: "1.5rem" }}>
        <h4 style={{ fontWeight: 800, marginBottom: "0.5rem" }}>Consegne di questo cliente ({deliveries.length})</h4>
        {deliveries.length === 0 ? (
          <p className="text-muted text-sm">Nessun file caricato: il cliente vede "Nessun file caricato" nella sua Area Download.</p>
        ) : deliveries.map((delivery) => (
          <div key={delivery._id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", padding: "0.75rem 0", borderTop: "1px solid var(--border-subtle)" }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontWeight: 700, color: "white", fontSize: "0.875rem" }}>
                <span style={{ fontSize: "0.65rem", fontWeight: 900, textTransform: "uppercase", color: "#00e5ff", marginRight: "0.5rem" }}>{TYPE_LABEL[delivery.type || "file"]}</span>
                {delivery.title}
              </p>
              <p className="text-muted" style={{ fontSize: "0.75rem", wordBreak: "break-all" }}>
                {(delivery.type || "file") === "file" && `${delivery.fileName} · ${formatSize(delivery.size)} · scaricato ${delivery.downloadCount || 0} volte`}
                {delivery.type === "link" && delivery.url}
                {delivery.type === "note" && "Nota privata (visibile solo al cliente)"}
                {` · ${new Date(delivery.createdAt).toLocaleDateString("it-IT")}`}
                {delivery.orderNumber ? ` · Ordine ${delivery.orderNumber}` : ""}
                {delivery.status !== "ready" ? " · caricamento incompleto" : ""}
              </p>
            </div>
            <div style={{ display: "flex", gap: "0.4rem", flexShrink: 0 }}>
              {delivery.type === "link" && delivery.url && (
                <a href={delivery.url} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ padding: "0.5rem", display: "inline-flex" }} title="Apri link">
                  <ExternalLink size={15} />
                </a>
              )}
              <button onClick={() => startEdit(delivery)} className="btn-secondary" style={{ padding: "0.5rem" }} title="Modifica">
                <Pencil size={15} />
              </button>
              <button onClick={() => remove(delivery)} className="btn-secondary" style={{ padding: "0.5rem", color: "#f87171" }} title="Elimina">
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default DeliveryManager;
