import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Download, FileArchive, LifeBuoy, PackageOpen } from "lucide-react";
import api from "../../utils/api";

const formatSize = (bytes) => {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const Downloads = () => {
  const [downloads, setDownloads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadingId, setDownloadingId] = useState(null);

  useEffect(() => {
    api
      .get("/api/downloads")
      .then((res) => setDownloads(Array.isArray(res.data) ? res.data : []))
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
        ) : downloads.length === 0 ? (
          <div className="card" style={{ padding: "2rem", textAlign: "center" }}>
            <PackageOpen size={36} style={{ opacity: 0.4, margin: "0 auto 1rem" }} />
            <h3 className="text-xl font-bold mb-2">Nessun file ancora</h3>
            <p className="text-muted text-sm" style={{ marginBottom: "1.5rem", lineHeight: 1.6 }}>
              Hai acquistato un prodotto? Apri un ticket in Assistenza e
              dicci come lo vuoi: quando il file sara' pronto, lo troverai
              qui da scaricare.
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
          <div style={{ display: "grid", gap: "1rem" }}>
            {downloads.map((item) => (
              <div
                key={item._id}
                className="card"
                style={{
                  padding: "1.5rem",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "1rem",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start", minWidth: "240px", flex: 1 }}>
                  <FileArchive size={28} style={{ color: "#00e5ff", flexShrink: 0 }} />
                  <div>
                    <p style={{ fontWeight: 800, color: "white" }}>{item.title}</p>
                    <p className="text-muted text-sm" style={{ marginTop: "0.25rem" }}>
                      {item.fileName} · {formatSize(item.size)} ·{" "}
                      {new Date(item.createdAt).toLocaleDateString("it-IT")}
                      {item.orderNumber ? ` · Ordine ${item.orderNumber}` : ""}
                    </p>
                    {item.notes && (
                      <p className="text-sm" style={{ marginTop: "0.5rem", lineHeight: 1.6, color: "var(--text-dim)" }}>
                        {item.notes}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => handleDownload(item)}
                  disabled={downloadingId === item._id}
                  className="btn-primary"
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", opacity: downloadingId === item._id ? 0.6 : 1 }}
                >
                  <Download size={18} />
                  {downloadingId === item._id ? "Scaricamento..." : "Scarica"}
                </button>
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default Downloads;
