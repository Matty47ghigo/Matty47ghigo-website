import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Package, Plus, Pencil, Archive, RefreshCw, X, Check } from "lucide-react";
import api from "../../utils/api";

const KNOWN_CATEGORIES = [
  { id: "web-editing", label: "Web Editing" },
  { id: "bot", label: "Bot" },
  { id: "settaggi", label: "Settaggi" },
  { id: "server", label: "Server" },
  { id: "consulenze", label: "Consulenze Tecniche" },
];
const emptyForm = {
  id: "", title: "", description: "", category: "web-editing", categoryLabel: "Web Editing",
  newCategory: "", priceValue: "", price: "", type: "product", unitLabel: "ora",
  image: "", features: "", isActive: true,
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

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const res = await api.get("/api/admin/products");
      setProducts(Array.isArray(res.data) ? res.data : []);
    } catch (e) {
      setMessage({ type: "error", text: "Errore caricamento prodotti: " + (e.response?.data?.message || e.message) });
    } finally { setLoading(false); }
  };
  useEffect(() => { fetchProducts(); }, []);

  const categories = useMemo(() => {
    const map = new Map(KNOWN_CATEGORIES.map(c => [c.id, c.label]));
    products.forEach(p => { if (p.category && !map.has(p.category)) map.set(p.category, p.categoryLabel || p.category); });
    return [...map.entries()].map(([id, label]) => ({ id, label }));
  }, [products]);

  const visible = filter === "all" ? products : products.filter(p => p.category === filter);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const openNew = () => { setForm(emptyForm); setEditing("new"); setMessage({ type: "", text: "" }); };
  const openEdit = (p) => {
    setForm({
      id: p.id, title: p.title || "", description: p.description || "",
      category: p.category || "web-editing", categoryLabel: p.categoryLabel || p.category || "",
      newCategory: "", priceValue: p.priceValue ?? "", price: p.price || "",
      type: p.type || (String(p.id).startsWith("consulenza-") ? "hourly" : "product"),
      unitLabel: p.unitLabel || "ora", image: p.image || "",
      features: (p.features || []).join("\n"), isActive: p.isActive !== false,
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
      type: form.type, unitLabel: form.unitLabel, image: form.image.trim(),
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

  const archive = async (p) => {
    if (!confirm(`Archiviare "${p.title}"? Sparisce dallo shop e viene disattivato su Stripe. Gli ordini vecchi restano.`)) return;
    try {
      const res = await api.delete(`/api/admin/products/${p.id}`);
      setMessage({ type: res.data?.stripeError ? "error" : "success", text: res.data?.stripeError || `"${p.title}" archiviato.` });
      await fetchProducts();
    } catch (err) { setMessage({ type: "error", text: err.response?.data?.message || err.message }); }
  };

  return (
    <div style={{ maxWidth: "1152px" }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
          <div>
            <h2 className="text-3xl font-bold mb-2" style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
              <Package size={28} /> Prodotti Shop
            </h2>
            <p className="text-muted text-sm">Crea e modifica prodotti, sezioni e prezzi. Al salvataggio si crea/aggiorna automaticamente il prodotto su Stripe.</p>
          </div>
          <div style={{ display: "flex", gap: "0.75rem" }}>
            <button className="btn-primary" onClick={fetchProducts} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><RefreshCw size={16} /> Aggiorna</button>
            <button className="btn-primary" onClick={openNew} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}><Plus size={16} /> Nuovo prodotto</button>
          </div>
        </div>

        {message.text && (
          <div className="card" style={{ margin: "1.5rem 0", borderColor: message.type === "error" ? "rgba(239,68,68,.4)" : "rgba(34,197,94,.4)", color: message.type === "error" ? "#f87171" : "#4ade80" }}>
            {message.text}
          </div>
        )}

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", margin: "1.5rem 0" }}>
          <button className="btn-primary" onClick={() => setFilter("all")} style={{ opacity: filter === "all" ? 1 : 0.55 }}>Tutte le sezioni</button>
          {categories.map(c => (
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
                {categories.map(c => <option key={c.id} value={c.id} style={{ color: "black" }}>{c.label}</option>)}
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
              <div key={p.id} className="card" style={{ opacity: p.isActive === false ? 0.55 : 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                  <strong>{p.title}</strong>
                  <span style={{ fontWeight: 800 }}>{p.price}</span>
                </div>
                <p className="text-muted text-sm" style={{ margin: "0.5rem 0" }}>{p.description}</p>
                <p className="text-muted text-sm">
                  Sezione: {p.categoryLabel || p.category} · {p.type === "hourly" ? "a ore" : p.type === "subscription" ? "mensile" : "una tantum"}
                  {p.isActive === false ? " · ARCHIVIATO" : ""}
                  <br />Stripe: {p.stripeProductId || "non ancora sincronizzato (salva per sincronizzare)"}
                </p>
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem" }}>
                  <button className="btn-primary" onClick={() => openEdit(p)} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}><Pencil size={14} /> Modifica</button>
                  {p.isActive !== false && (
                    <button className="btn-primary" onClick={() => archive(p)} style={{ display: "flex", gap: "0.4rem", alignItems: "center", opacity: 0.75 }}><Archive size={14} /> Archivia</button>
                  )}
                </div>
              </div>
            ))}
            {!visible.length && <p className="text-muted">Nessun prodotto in questa sezione.</p>}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default AdminProducts;
