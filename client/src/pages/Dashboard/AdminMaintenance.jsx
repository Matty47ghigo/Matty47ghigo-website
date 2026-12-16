import React, { useEffect, useState } from "react";
import { Wrench } from "lucide-react";
import api from "../../utils/api";

// Manutenzione sito a pagina intera: proprietario e personale con
// permesso maintenance.manage attivano/disattivano; solo il
// proprietario imposta/cambia la password. Attivando, escono TUTTI
// i browser, admin incluso: si rientra solo con la password sulla
// pagina intera, poi login e dashboard per disattivare.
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
      alert(res.data.enabled ? "Manutenzione ATTIVA: pagina intera per tutti, anche per te. Rientra con la password di manutenzione." : "Manutenzione disattivata: sito pubblico normale.");
      // Attivando, anche questo browser deve vedere subito la
      // pagina intera: ricarica e chiedi la password.
      if (payload.enabled === true) window.location.reload();
    } catch (err) {
      alert(err.response?.data?.message || "Errore aggiornamento manutenzione");
    } finally {
      setLoading(false);
    }
  };

  const saveCode = async () => {
    if (code.length < 6) {
      alert("La password deve avere almeno 6 caratteri.");
      return;
    }
    setLoading(true);
    try {
      await api.put("/api/admin/maintenance/code", { code });
      setCode("");
      setState((prev) => ({ ...prev, codeSet: true }));
      alert(state?.enabled ? "Password cambiata: tutti i browser sono usciti, rientra con la nuova password." : "Password impostata. Dalla solo a chi lavora sul sito.");
      if (state?.enabled) window.location.reload();
    } catch (err) {
      alert(err.response?.data?.message || "Errore impostazione codice");
    } finally {
      setLoading(false);
    }
  };

  const exitBypass = async () => {
    await api.post("/api/maintenance/exit").catch(() => {});
    alert("Sei uscito su questo browser: per rientrare serve la password di manutenzione.");
    if (state?.enabled) window.location.reload();
  };

  if (!state) return <p className="text-muted">Caricamento manutenzione…</p>;

  return (
    <div style={{ maxWidth: "720px" }}>
      <h2 className="text-3xl font-bold mb-2" style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
        <Wrench size={28} /> Manutenzione sito
      </h2>
      <p className="text-muted text-sm" style={{ marginBottom: "1.5rem" }}>
        Quando è attiva, TUTTI vedono solo la pagina intera di manutenzione:
        niente sito, niente dashboard, niente login, neanche per te admin e
        neanche per i browser già entrati. L'unico accesso è la password di
        manutenzione su quella pagina. Per disattivarla: entra con la
        password, fai login come admin nella Dashboard, poi torna qui e clicca Disattiva. La sola password non basta a disattivarla. Checkout
        bloccato; webhook Stripe resta attivo per non perdere ordini pagati.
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
            Esci su questo browser (richiede password per rientrare)
          </button>
        </div>
      </div>

      {isOwner && (
        <div className="card flex-col gap-4" style={{ marginTop: "1.5rem" }}>
          <h3 className="text-lg font-bold">Password di manutenzione</h3>
          <p className="text-muted text-sm">
            {state.codeSet
              ? "Password già impostata. Scrivine una nuova per cambiarla: se la manutenzione è attiva, tutti i browser escono e devono rimettere la nuova."
              : "Nessuna password impostata: impostala prima di attivare la manutenzione."}{" "}
            Solo tu proprietario puoi cambiarla. Minimo 6 caratteri.
          </p>
          <input
            type="password"
            className="input-field"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Nuova password di manutenzione"
            autoComplete="new-password"
          />
          <button disabled={loading || code.length < 6} className="btn-primary" onClick={saveCode}>
            Imposta password
          </button>
        </div>
      )}
    </div>
  );
};

export default AdminMaintenance;
