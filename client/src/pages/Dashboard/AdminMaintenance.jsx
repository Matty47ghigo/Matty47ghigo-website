import React, { useEffect, useState } from "react";
import { Wrench } from "lucide-react";
import api from "../../utils/api";

// Manutenzione sito: proprietario e personale con permesso
// maintenance.manage attivano/disattivano; solo il proprietario
// imposta/cambia il codice staff.
const AdminMaintenance = () => {
  const [state, setState] = useState(null);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      const [maint, me] = await Promise.all([
        api.get("/api/admin/maintenance"),
        api.get("/api/auth/me").catch(() => null),
      ]);
      setState(maint.data);
      setMessage(maint.data.message || "");
      setIsOwner(!!me?.data?.user?.isOwner);
    } catch (err) {
      alert(err.response?.data?.message || "Errore caricamento manutenzione");
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async (payload) => {
    setLoading(true);
    try {
      const res = await api.put("/api/admin/maintenance", payload);
      setState(res.data);
      alert(res.data.enabled ? "Manutenzione ATTIVA: i visitatori vedono la pagina manutenzione." : "Manutenzione disattivata: sito pubblico normale.");
    } catch (err) {
      alert(err.response?.data?.message || "Errore aggiornamento manutenzione");
    } finally {
      setLoading(false);
    }
  };

  const saveCode = async () => {
    if (code.length < 6) {
      alert("Il codice deve avere almeno 6 caratteri.");
      return;
    }
    setLoading(true);
    try {
      await api.put("/api/admin/maintenance/code", { code });
      setCode("");
      setState((prev) => ({ ...prev, codeSet: true }));
      alert("Codice staff impostato. Dallo solo a chi lavora sul sito.");
    } catch (err) {
      alert(err.response?.data?.message || "Errore impostazione codice");
    } finally {
      setLoading(false);
    }
  };

  const exitBypass = async () => {
    await api.post("/api/maintenance/exit").catch(() => {});
    alert("Sei uscito dalla modalità bypass su questo browser.");
  };

  if (!state) return <p className="text-muted">Caricamento manutenzione…</p>;

  return (
    <div style={{ maxWidth: "720px" }}>
      <h2 className="text-3xl font-bold mb-2" style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
        <Wrench size={28} /> Manutenzione sito
      </h2>
      <p className="text-muted text-sm" style={{ marginBottom: "1.5rem" }}>
        Quando è attiva, visitatori e clienti vedono la pagina manutenzione e il
        checkout è bloccato. Chi lavora sul sito clicca Entra e mette il codice staff.
        Webhook Stripe e login restano sempre attivi.
      </p>

      <div className="card flex-col gap-4">
        <p style={{ fontWeight: 700 }}>
          Stato:{" "}
          <span style={{ color: state.enabled ? "#f87171" : "#4ade80" }}>
            {state.enabled ? "ATTIVA" : "Disattivata"}
          </span>
        </p>
        <label className="input-label">Messaggio per i visitatori</label>
        <textarea
          className="input-field"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Stiamo facendo manutenzione per migliorare il sito. Riprova tra poco."
        />
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          {state.enabled ? (
            <button disabled={loading} className="btn-primary" onClick={() => save({ enabled: false, message })}>
              Disattiva manutenzione
            </button>
          ) : (
            <button disabled={loading} className="btn-primary" onClick={() => save({ enabled: true, message })}>
              Attiva manutenzione
            </button>
          )}
          <button disabled={loading} className="btn-secondary" onClick={() => save({ message })}>
            Salva messaggio
          </button>
          <button disabled={loading} className="btn-secondary" onClick={exitBypass}>
            Esci dal bypass su questo browser
          </button>
        </div>
      </div>

      {isOwner && (
        <div className="card flex-col gap-4" style={{ marginTop: "1.5rem" }}>
          <h3 className="text-lg font-bold">Codice di accesso staff</h3>
          <p className="text-muted text-sm">
            {state.codeSet
              ? "Codice già impostato. Scrivine uno nuovo per cambiarlo."
              : "Nessun codice impostato: impostalo prima di attivare la manutenzione."}{" "}
            Solo tu proprietario puoi cambiarlo. Minimo 6 caratteri.
          </p>
          <input
            type="password"
            className="input-field"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Nuovo codice staff"
            autoComplete="new-password"
          />
          <button disabled={loading || code.length < 6} className="btn-primary" onClick={saveCode}>
            Imposta codice
          </button>
        </div>
      )}
    </div>
  );
};

export default AdminMaintenance;
