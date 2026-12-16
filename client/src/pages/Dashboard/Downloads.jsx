import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Download, FileArchive, LifeBuoy, PackageOpen, Link2, StickyNote, ExternalLink, Copy, Check } from "lucide-react";
import api from "../../utils/api";

const formatSize = (bytes) => {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const Downloads = () => {
  const [downloads, setDownloads] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadingId, setDownloadingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  useEffect(() => {
    api
      .get("/api/downloads")
      .then((res) => { setDownloads(res.data?.deliveries || []); setOrders(res.data?.orders || []); })
      .catch((err) => {
        console.error("Errore caricamento download:", err);
        setError("Errore nel caricamento dei tuoi download. Riprova tra poco.");
      })
      .finally(() => setLoading(false));
  }, []);

  const handleDownload = async (item) => {
    try {
      setDownloadingId(item._id);
      const res = await api.get(`/api/downloads/${item._id}/file`, {
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.fileName || "download";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Errore download file:", err);
      alert("Download non riuscito. Riprova o apri un ticket in Assistenza.");
    } finally {
      setDownloadingId(null);
    }
  };

  const copyContent = async (item) => {
    try {
      await navigator.clipboard.writeText(item.content || "");
      setCopiedId(item._id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (err) { console.error(err); }
  };

  // Raggruppa per ordine/prodotto: consegne dello stesso ordine insieme.
  const groups = [];
  const groupByKey = {};
  const ensureGroup = (key, label, order) => {
    if (!groupByKey[key]) {
      groupByKey[key] = { key, label, order: order || null, items: [] };
      groups.push(groupByKey[key]);
    }
    if (order && !groupByKey[key].order) groupByKey[key].order = order;
    return groupByKey[key];
  };
  // Prima gli ordini acquistati: anche senza consegne si vede lo stato.
  for (const order of orders) {
    const names = (order.items || []).map((it) => it.name).filter(Boolean).join(", ");
    ensureGroup(order.orderNumber || order._id, `Ordine ${order.orderNumber || ""}${names ? ` · ${names}` : ""}`, order);
  }
  for (const item of downloads) {
    const key = item.orderNumber || item.orderId || "generale";
    ensureGroup(key, item.orderNumber ? `Ordine ${item.orderNumber}` : "Le tue consegne", null).items.push(item);
  }

  return (
    <div style={{ maxWidth: "1152px" }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex-col gap-8">
        <div>
          <h2
            className="text-3xl font-bold mb-2 flex-center"
            style={{ justifyContent: "flex-start", gap: "0.75rem" }}
          >
            <Download style={{ color: "white", opacity: 0.5 }} /> Area Download
          </h2>
          <p className="text-muted text-sm">
            Qui trovi i file preparati per te: siti, plugin, bot e consegne
            personalizzate. Solo tu, con il tuo account, puoi scaricarli.
          </p>
        </div>

        {loading ? (
          <p className="text-muted text-sm">Caricamento...</p>
        ) : error ? (
          <div className="card" style={{ padding: "1.5rem" }}>
            <p className="text-sm" style={{ color: "#f87171" }}>{error}</p>
          </div>
        ) : downloads.length === 0 && orders.length === 0 ? (
          <div className="card" style={{ padding: "2rem", textAlign: "center" }}>
            <PackageOpen size={36} style={{ opacity: 0.4, margin: "0 auto 1rem" }} />
            <h3 className="text-xl font-bold mb-2">Nessun file caricato</h3>
            <p className="text-muted text-sm" style={{ marginBottom: "1.5rem", lineHeight: 1.6 }}>
              La tua consegna e' in preparazione. Hai acquistato un
              prodotto? Apri un ticket in Assistenza e dicci come lo vuoi
              (puoi scrivere il codice ordine): quando sara' pronto,
              troverai qui file, link e accessi da scaricare.
            </p>
            <Link
              to="/dashboard/support?new=1"
              className="btn-primary"
              style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", textDecoration: "none" }}
            >
              <LifeBuoy size={18} /> Apri un ticket
            </Link>
          </div>
        ) : (
          <div style={{ display: "grid", gap: "2rem" }}>
            {groups.map((group) => (
              <div key={group.key}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center", marginBottom: "0.75rem" }}>
                  <h3 style={{ fontSize: "0.8rem", fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.1em", opacity: 0.55 }}>
                    {group.label}
                  </h3>
                  {group.order && (
                    <span style={{ fontSize: "0.7rem", fontWeight: 900, padding: "0.25rem 0.7rem", borderRadius: "100px", color: group.order.deliveryStatus === "completed" ? "#052e16" : "#451a03", background: group.order.deliveryStatus === "completed" ? "#4ade80" : "#fbbf24" }}>
                      {group.order.deliveryStatus === "completed" ? "Ordine completato" : "In attesa"}
                    </span>
                  )}
                </div>
                {group.items.length === 0 && (
                  <div className="card" style={{ padding: "1.25rem", marginBottom: "1rem" }}>
                    <p style={{ fontWeight: 800, color: "white" }}>Nessun file caricato</p>
                    <p className="text-muted text-sm" style={{ marginTop: "0.35rem", lineHeight: 1.6 }}>
                      Consegna in preparazione: apri o segui il ticket in Assistenza
                      per dirci come vuoi il prodotto. Appena inviamo tutto,
                      file, link e accessi appariranno qui.
                    </p>
                    <Link to="/dashboard/support?new=1" className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", textDecoration: "none", marginTop: "0.75rem" }}>
                      <LifeBuoy size={16} /> Vai al ticket
                    </Link>
                  </div>
                )}
                <div style={{ display: "grid", gap: "1rem" }}>
                  {group.items.map((item) => {
                    const type = item.type || "file";
                    const Icon = type === "link" ? Link2 : type === "note" ? StickyNote : FileArchive;
                    return (
                      <div
                        key={item._id}
                        className="card"
                        style={{ padding: "1.5rem", display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "flex-start", justifyContent: "space-between" }}
                      >
                        <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start", minWidth: "240px", flex: 1 }}>
                          <Icon size={28} style={{ color: "#00e5ff", flexShrink: 0 }} />
                          <div style={{ minWidth: 0 }}>
                            <p style={{ fontWeight: 800, color: "white" }}>{item.title}</p>
                            <p className="text-muted text-sm" style={{ marginTop: "0.25rem", wordBreak: "break-all" }}>
                              {type === "file" && `${item.fileName} · ${formatSize(item.size)} · `}
                              {type === "link" && `${item.url} · `}
                              {new Date(item.createdAt).toLocaleDateString("it-IT")}
                            </p>
                            {item.notes && (
                              <p className="text-sm" style={{ marginTop: "0.5rem", lineHeight: 1.6, color: "var(--text-dim)" }}>{item.notes}</p>
                            )}
                            {type === "note" && item.content && (
                              <pre style={{ marginTop: "0.75rem", padding: "1rem", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)", borderRadius: "0.75rem", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "0.85rem", lineHeight: 1.6, color: "white" }}>
                                {item.content}
                              </pre>
                            )}
                          </div>
                        </div>
                        {type === "file" && (
                          <button onClick={() => handleDownload(item)} disabled={downloadingId === item._id} className="btn-primary" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", opacity: downloadingId === item._id ? 0.6 : 1 }}>
                            <Download size={18} /> {downloadingId === item._id ? "Scaricamento..." : "Scarica"}
                          </button>
                        )}
                        {type === "link" && item.url && (
                          <a href={item.url} target="_blank" rel="noopener noreferrer" className="btn-primary" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", textDecoration: "none" }}>
                            <ExternalLink size={18} /> Apri link
                          </a>
                        )}
                        {type === "note" && item.content && (
                          <button onClick={() => copyContent(item)} className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                            {copiedId === item._id ? <Check size={18} /> : <Copy size={18} />} {copiedId === item._id ? "Copiato" : "Copia"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default Downloads;
