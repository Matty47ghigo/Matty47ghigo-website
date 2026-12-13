import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Package, Plus, Pencil, Archive, RefreshCw, X, Check, Trash2, FolderPlus } from "lucide-react";
import api from "../../utils/api";

const KNOWN_CATEGORIES = [
  { id: "web-editing", label: "Web Editing" },
  { id: "bot", label: "Bot" },
  { id: "settaggi", label: "Settaggi" },
  { id: "server", label: "Server" },
  { id: "consulenze", label: "Consulenze Tecniche" },
  { id: "consulenze-social", label: "Consulenze Social Media Manager" },
];
const emptyForm = {
  id: "", title: "", description: "", category: "web-editing", categoryLabel: "Web Editing",
  newCategory: "", priceValue: "", price: "", type: "product", unitLabel: "ora",
  image: "", color: "#3b82f6", features: "", isActive: true,
};
const inputStyle = {
  width: "100%", padding: "0.75rem", borderRadius: "0.75rem",
  background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)",
  color: "white", fontSize: "0.9rem",
};
const labelStyle = { display: "block", fontSize: "0.75rem", fontWeight: 700, marginBottom: "0.4rem", opacity: 0.8 };

const AdminProducts = () => {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(null); // null=chiuso, 'new', oppure id
  const [form, setForm] = useState(emptyForm);
  const [message, setMessage] = useState({ type: "", text: "" });
  const [filter, setFilter] = useState("all");
  const [serverCategories, setServerCategories] = useState([]);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryColor, setNewCategoryColor] = useState("#3b82f6");
  const [renameCategoryColor, setRenameCategoryColor] = useState("#3b82f6");
  const [renamingCategory, setRenamingCategory] = useState(null);
  const [renameCategoryName, setRenameCategoryName] = useState("");
  const [confirmAction, setConfirmAction] = useState(null); // { type: "product"|"category", item }
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const [res, catRes] = await Promise.all([
        api.get("/api/admin/products"),
        api.get("/api/admin/categories").catch(() => ({ data: [] })),
      ]);
      setProducts(Array.isArray(res.data) ? res.data : []);
      setServerCategories(Array.isArray(catRes.data) ? catRes.data : []);
    } catch (e) {
      setMessage({ type: "error", text: "Errore caricamento prodotti: " + (e.response?.data?.message || e.message) });
    } finally { setLoading(false); }
  };
  useEffect(() => { fetchProducts(); }, []);

  const categories = useMemo(() => {
    const map = new Map(KNOWN_CATEGORIES.map(c => [c.id, { id: c.id, label: c.label, isActive: true, productCount: 0 }]));
    serverCategories.forEach(c => map.set(c.id, c));
    products.forEach(p => { if (p.category && !map.has(p.category)) map.set(p.category, { id: p.category, label: p.categoryLabel || p.category, isActive: true, productCount: 0 }); });
    return [...map.values()];
  }, [products, serverCategories]);
  const activeCategories = categories.filter(c => c.isActive !== false);

  const visible = filter === "all" ? products : products.filter(p => p.category === filter);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openNew = () => { setForm(emptyForm); setEditing("new"); setMessage({ type: "", text: "" }); };
  const openEdit = (p) => {
    setForm({
      id: p.id, title: p.title || "", description: p.description || "",
      category: p.category || "web-editing", categoryLabel: p.categoryLabel || p.category || "",
      newCategory: "", priceValue: p.priceValue ?? "", price: p.price || "",
      type: p.type && p.type !== "product" ? p.type : (String(p.id).startsWith("consulenza-") ? "hourly" : p.id === "server-minecraft" ? "subscription" : "product"),
      unitLabel: p.unitLabel || "ora", image: p.image || "",
      color: p.color || "#3b82f6", features: (p.features || []).join("\n"), isActive: p.isActive !== false,
    });
    setEditing(p.id); setMessage({ type: "", text: "" });
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true); setMessage({ type: "", text: "" });
    const isNewCat = form.category === "__new__";
    const payload = {
      title: form.title.trim(), description: form.description.trim(),
      category: isNewCat ? form.newCategory.trim() : form.category,
      categoryLabel: isNewCat ? form.newCategory.trim() : (categories.find(c => c.id === form.category)?.label || form.categoryLabel),
      priceValue: Number(form.priceValue), price: form.price.trim(),
      type: form.type, unitLabel: form.unitLabel, image: form.image.trim(), color: form.color,
      features: form.features, isActive: form.isActive,
    };
    try {
      const res = editing === "new"
        ? await api.post("/api/admin/products", { ...payload, id: form.id.trim() || undefined })
        : await api.put(`/api/admin/products/${editing}`, payload);
      const { stripe, stripeError } = res.data || {};
      setMessage({
        type: stripeError ? "error" : "success",
        text: stripeError || (stripe?.skipped
          ? "Prodotto salvato sul sito. Stripe non configurato sul server: sync saltata."
          : `Prodotto salvato e sincronizzato su Stripe (${stripe?.stripeProductId || ""}).`),
      });
      setEditing(null);
      await fetchProducts();
    } catch (err) {
      setMessage({ type: "error", text: err.response?.data?.message || err.message });
    } finally { setSaving(false); }
  };

  const syncAllStripe = async () => {
    setSyncing(true); setMessage({ type: "", text: "" });
    try {
      const res = await api.post("/api/admin/products/sync-stripe");
      setMessage({ type: "success", text: res.data?.message || "Prodotti sincronizzati con Stripe." });
      await fetchProducts();
    } catch (err) { setMessage({ type: "error", text: err.response?.data?.message || err.message }); }
    finally { setSyncing(false); }
  };

  const archive = (p) => setConfirmAction({ type: "product", item: p });

  const createCategory = async () => {
    const label = newCategoryName.trim();
    if (!label) return;
    try {
      const res = await api.post("/api/admin/categories", { label, color: newCategoryColor });
      setMessage({ type: "success", text: res.data?.message || `Categoria "${label}" creata.` });
      setNewCategoryName("");
      await fetchProducts();
      // Apre subito il form nuovo prodotto gia dentro la categoria creata
      const created = res.data?.category;
      if (created?.id) { setForm({ ...emptyForm, category: created.id, categoryLabel: created.label }); setEditing("new"); }
    } catch (err) { setMessage({ type: "error", text: err.response?.data?.message || err.message }); }
  };
  const renameCategory = async (c) => {
    const label = renameCategoryName.trim();
    if (!label) return;
    try {
      const res = await api.put(`/api/admin/categories/${c.id}`, { label, color: renameCategoryColor });
      setMessage({ type: "success", text: res.data?.message || "Categoria rinominata." });
      setRenamingCategory(null);
      await fetchProducts();
    } catch (err) { setMessage({ type: "error", text: err.response?.data?.message || err.message }); }
  };
  const archiveCategory = (c) => setConfirmAction({ type: "category", item: c });

  const runConfirmedAction = async () => {
    if (!confirmAction || confirmBusy) return;
    const { type, item } = confirmAction;
    setConfirmBusy(true);
    try {
      if (type === "product") {
        const res = await api.delete(`/api/admin/products/${item.id}`);
        setMessage({ type: "success", text: res.data?.message || `"${item.title}" rimosso.` });
      } else {
        const res = await api.delete(`/api/admin/categories/${item.id}`);
        setMessage({ type: "success", text: res.data?.message || "Categoria archiviata." });
        if (filter === item.id) setFilter("all");
      }
      setConfirmAction(null);
      await fetchProducts();
    } catch (err) {
      setMessage({ type: "error", text: err.response?.data?.message || err.message });
      setConfirmAction(null);
    } finally { setConfirmBusy(false); }
  };

  return (
    <div style={{ maxWidth: "1152px" }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
          <div>
            <h2 className="text-3xl font-bold mb-2" style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
              <Package size={28} /> Prodotti Shop
            </h2>
            <p className="text-muted text-sm">Crea categorie/sezioni (es. Siti Web) e dentro creaci nuovi prodotti. Al salvataggio si crea/aggiorna automaticamente il prodotto su Stripe. Eliminazione: mai acquistato = eliminato, acquistato = archiviato.</p>
          </div>
          <div style={{ display: "flex", gap: "0.75rem" }}>
            <button className="btn-primary" onClick={syncAllStripe} disabled={syncing} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><RefreshCw size={16} /> {syncing ? "Sincronizzazione Stripe…" : "Sincronizza tutti con Stripe"}</button>
            <button className="btn-primary" onClick={fetchProducts} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><RefreshCw size={16} /> Aggiorna</button>
            <button className="btn-primary" onClick={openNew} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><Plus size={16} /> Nuovo prodotto</button>
          </div>
        </div>

        {message.text && (
          <div className="card" style={{ margin: "1.5rem 0", borderColor: message.type === "error" ? "rgba(239,68,68,.4)" : "rgba(34,197,94,.4)", color: message.type === "error" ? "#f87171" : "#4ade80" }}>
            {message.text}
          </div>
        )}

        <div className="card" style={{ margin: "1.5rem 0" }}>
          <h3 style={{ fontWeight: 800, marginBottom: "0.75rem", display: "flex", gap: "0.5rem", alignItems: "center" }}><FolderPlus size={18} /> Categorie / sezioni del sito</h3>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1rem" }}>
            <input style={{ ...inputStyle, maxWidth: "320px" }} value={newCategoryName} onChange={e => setNewCategoryName(e.target.value)} placeholder="Nuova categoria, es. Siti Web" />
            <input type="color" value={newCategoryColor} onChange={e => setNewCategoryColor(e.target.value)} title="Colore categoria" style={{ width: "48px", height: "42px", background: "none", border: "none", cursor: "pointer" }} />
            <input style={{ ...inputStyle, maxWidth: "110px" }} value={newCategoryColor} onChange={e => setNewCategoryColor(e.target.value)} placeholder="#3b82f6" />
            <button className="btn-primary" onClick={createCategory} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}><Plus size={14} /> Crea categoria</button>
          </div>
          <div style={{ display: "grid", gap: "0.5rem" }}>
            {categories.map(c => (
              <div key={c.id} style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", opacity: c.isActive === false ? 0.5 : 1 }}>
                <span style={{ width: "16px", height: "16px", borderRadius: "50%", background: c.color || "#3b82f6", display: "inline-block", border: "1px solid rgba(255,255,255,.35)" }} /><strong>{c.label}</strong><span className="text-muted text-sm">{c.color || "#3b82f6"}</span>
                <span className="text-muted text-sm">({c.productCount ?? products.filter(p => p.category === c.id && p.isActive !== false).length} prodotti attivi{c.isActive === false ? " · ARCHIVIATA" : ""})</span>
                {renamingCategory === c.id ? (
                  <>
                    <input style={{ ...inputStyle, maxWidth: "240px" }} value={renameCategoryName} onChange={e => setRenameCategoryName(e.target.value)} />
                    <input type="color" value={renameCategoryColor} onChange={e => setRenameCategoryColor(e.target.value)} title="Colore categoria" style={{ width: "44px", height: "40px", background: "none", border: "none", cursor: "pointer" }} />
                    <input style={{ ...inputStyle, maxWidth: "110px" }} value={renameCategoryColor} onChange={e => setRenameCategoryColor(e.target.value)} />
                    <button className="btn-primary" onClick={() => renameCategory(c)}>Salva nome</button>
                    <button className="btn-primary" onClick={() => setRenamingCategory(null)} style={{ opacity: 0.6 }}>Annulla</button>
                  </>
                ) : (
                  <>
                    <button className="btn-primary" onClick={() => { setForm({ ...emptyForm, category: c.id, categoryLabel: c.label }); setEditing("new"); }} style={{ opacity: 0.85 }}>+ Prodotto qui</button>
                    <button className="btn-primary" onClick={() => { setRenamingCategory(c.id); setRenameCategoryName(c.label); setRenameCategoryColor(c.color || "#3b82f6"); }} style={{ opacity: 0.7 }}>Rinomina</button>
                    {c.isActive !== false && <button className="btn-primary" onClick={() => archiveCategory(c)} style={{ opacity: 0.7 }}>Archivia categoria</button>}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", margin: "1.5rem 0" }}>
          <button className="btn-primary" onClick={() => setFilter("all")} style={{ opacity: filter === "all" ? 1 : 0.55 }}>Tutte le sezioni</button>
          {activeCategories.map(c => (
            <button key={c.id} className="btn-primary" onClick={() => setFilter(c.id)} style={{ opacity: filter === c.id ? 1 : 0.55 }}>{c.label}</button>
          ))}
        </div>

        {editing && (
          <form onSubmit={save} className="card" style={{ marginBottom: "2rem", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: "1rem" }}>
            <div style={{ gridColumn: "1/-1", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ fontWeight: 800 }}>{editing === "new" ? "Nuovo prodotto" : `Modifica: ${form.title}`}</h3>
              <button type="button" onClick={() => setEditing(null)} style={{ background: "none", border: "none", color: "white", cursor: "pointer" }}><X size={20} /></button>
            </div>
            <div><label style={labelStyle}>Nome *</label><input style={inputStyle} value={form.title} onChange={e => set("title", e.target.value)} required /></div>
            {editing === "new" && <div><label style={labelStyle}>ID (vuoto = automatico dal nome)</label><input style={inputStyle} value={form.id} onChange={e => set("id", e.target.value)} placeholder="es. sito-vetrina" /></div>}
            <div>
              <label style={labelStyle}>Sezione / categoria *</label>
              <select style={inputStyle} value={form.category} onChange={e => set("category", e.target.value)}>
                {activeCategories.map(c => <option key={c.id} value={c.id} style={{ color: "black" }}>{c.label}</option>)}
                <option value="__new__" style={{ color: "black" }}>+ Nuova sezione…</option>
              </select>
            </div>
            {form.category === "__new__" && <div><label style={labelStyle}>Nome nuova sezione *</label><input style={inputStyle} value={form.newCategory} onChange={e => set("newCategory", e.target.value)} required placeholder="es. Grafica e Logo" /></div>}
            <div><label style={labelStyle}>Prezzo EUR *</label><input style={inputStyle} type="number" min="0" step="0.01" value={form.priceValue} onChange={e => set("priceValue", e.target.value)} required /></div>
            <div><label style={labelStyle}>Testo prezzo (vuoto = automatico)</label><input style={inputStyle} value={form.price} onChange={e => set("price", e.target.value)} placeholder="es. Da €299" /></div>
            <div>
              <label style={labelStyle}>Tipo</label>
              <select style={inputStyle} value={form.type} onChange={e => set("type", e.target.value)}>
                <option value="product" style={{ color: "black" }}>Prodotto / servizio una tantum</option>
                <option value="hourly" style={{ color: "black" }}>Consulenza a ore (1-2 ore)</option>
                <option value="subscription" style={{ color: "black" }}>Abbonamento mensile</option>
              </select>
            </div>
            {form.type === "hourly" && <div><label style={labelStyle}>Unità</label><input style={inputStyle} value={form.unitLabel} onChange={e => set("unitLabel", e.target.value)} /></div>}
            <div><label style={labelStyle}>Immagine (URL, facoltativo)</label><input style={inputStyle} value={form.image} onChange={e => set("image", e.target.value)} placeholder="https://…" /></div>
            <div><label style={labelStyle}>Colore prodotto</label><div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><input type="color" value={form.color || "#3b82f6"} onChange={e => set("color", e.target.value)} style={{ width: "52px", height: "42px", background: "none", border: "none", cursor: "pointer" }} /><input style={inputStyle} value={form.color} onChange={e => set("color", e.target.value)} placeholder="#3b82f6" /></div></div>
            <div style={{ gridColumn: "1/-1" }}><label style={labelStyle}>Descrizione *</label><textarea style={{ ...inputStyle, minHeight: "90px" }} value={form.description} onChange={e => set("description", e.target.value)} required /></div>
            <div style={{ gridColumn: "1/-1" }}><label style={labelStyle}>Caratteristiche (una per riga)</label><textarea style={{ ...inputStyle, minHeight: "90px" }} value={form.features} onChange={e => set("features", e.target.value)} /></div>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "center", fontSize: "0.9rem" }}>
              <input type="checkbox" checked={form.isActive} onChange={e => set("isActive", e.target.checked)} /> Visibile nello shop (attivo anche su Stripe)
            </label>
            <div style={{ gridColumn: "1/-1", display: "flex", gap: "0.75rem" }}>
              <button type="submit" className="btn-primary" disabled={saving} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                <Check size={16} /> {saving ? "Salvataggio + Stripe…" : "Salva e sincronizza su Stripe"}
              </button>
              <button type="button" className="btn-primary" onClick={() => setEditing(null)} style={{ opacity: 0.6 }}>Annulla</button>
            </div>
          </form>
        )}

        {loading ? <p className="text-muted">Caricamento…</p> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: "1rem" }}>
            {visible.map(p => (
              <div key={p.id} className="card" style={{ opacity: p.isActive === false ? 0.55 : 1, borderTop: `4px solid ${p.color || categories.find(c => c.id === p.category)?.color || "#3b82f6"}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                  <strong>{p.title}</strong>
                  <span style={{ fontWeight: 800 }}>{p.price}</span>
                </div>
                <p className="text-muted text-sm" style={{ margin: "0.5rem 0" }}>{p.description}</p>
                <p className="text-muted text-sm">
                  Sezione: {p.categoryLabel || p.category} · {(p.type === "hourly" || String(p.id).startsWith("consulenza-")) ? "a ore" : (p.type === "subscription" || p.id === "server-minecraft") ? "mensile" : "una tantum"}
                  {p.isActive === false ? " · ARCHIVIATO" : ""}
                  <br />Colore: <span style={{ color: p.color || categories.find(c => c.id === p.category)?.color || "#3b82f6", fontWeight: 800 }}>●</span> {p.color || categories.find(c => c.id === p.category)?.color || "#3b82f6"}<br />Stripe: {p.stripeProductId ? <span style={{ color: "#4ade80", fontWeight: 700 }}>✅ Collegato · {p.stripeProductId}{p.stripePriceId ? ` · Prezzo ${p.stripePriceId}` : ""}</span> : "non collegato (premi Sincronizza tutti con Stripe)"}
                </p>
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem" }}>
                  <button className="btn-primary" onClick={() => openEdit(p)} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}><Pencil size={14} /> Modifica</button>
                  <button className="btn-primary" onClick={() => archive(p)} style={{ display: "flex", gap: "0.4rem", alignItems: "center", opacity: 0.75 }}><Trash2 size={14} /> Elimina / Archivia</button>
                </div>
              </div>
            ))}
            {!visible.length && <p className="text-muted">Nessun prodotto in questa sezione.</p>}
          </div>
        )}

        {confirmAction && (
          <div role="dialog" aria-modal="true" aria-label="Conferma eliminazione" onClick={() => !confirmBusy && setConfirmAction(null)}
            style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.75)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
            <div className="card" onClick={e => e.stopPropagation()} style={{ maxWidth: "440px", width: "100%", background: "#111827", border: "1px solid rgba(239,68,68,.5)", padding: "1.5rem" }}>
              <h3 style={{ fontWeight: 800, fontSize: "1.15rem", marginBottom: "0.75rem" }}>
                {confirmAction.type === "product" ? `Eliminare / archiviare "${confirmAction.item.title}"?` : `Archiviare la categoria "${confirmAction.item.label}"?`}
              </h3>
              {confirmAction.type === "product" ? (
                <div className="text-muted text-sm" style={{ display: "grid", gap: "0.5rem" }}>
                  <p><strong style={{ color: "#4ade80" }}>Mai acquistato:</strong> viene eliminato dal sito e da Stripe (se Stripe lo consente).</p>
                  <p><strong style={{ color: "#fbbf24" }}>Acquistato almeno una volta:</strong> viene solo archiviato, sparisce dallo shop, gli ordini storici restano intatti.</p>
                </div>
              ) : (
                <p className="text-muted text-sm">La categoria sparisce dallo shop. I prodotti attivi dentro vanno prima spostati o archiviati, altrimenti l'operazione viene bloccata.</p>
              )}
              <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.25rem", flexWrap: "wrap" }}>
                <button type="button" className="btn-primary" disabled={confirmBusy} onClick={runConfirmedAction} style={{ background: "#dc2626", display: "flex", gap: "0.4rem", alignItems: "center" }}>
                  <Trash2 size={14} /> {confirmBusy ? "Attendi…" : "Sì, conferma"}
                </button>
                <button type="button" className="btn-primary" disabled={confirmBusy} onClick={() => setConfirmAction(null)} style={{ opacity: 0.7 }}>Annulla</button>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default AdminProducts;
