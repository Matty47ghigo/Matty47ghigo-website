import React, { useEffect, useState } from "react";
import { PartyPopper } from "lucide-react";
import api from "../../utils/api";
import { HolidayBanner, HolidayParticles, playHolidaySound } from "../../components/HolidayEffects";

// Dashboard -> Festività commerciali: per ogni ricorrenza che fa
// comprare, Mattia sceglie effetto, intensità, striscia, colori e
// sconto. Tutto salvato e riusato identico ogni anno; lo sconto è
// sempre lo stesso codice/percentuale, attivo solo mentre la
// festività è attiva. Una sola festività attiva alla volta.
const EFFECT_LABELS = {
  neve: "❄ Neve", cuori: "❤️ Cuori", coriandoli: "🎉 Coriandoli",
  fuochi: "🎆 Fuochi d'artificio", uova: "🥚 Uova e pulcini",
  zucche: "🎃 Zucche", stelle: "⭐ Stelle", foglie: "🍂 Foglie",
  sole: "☀️ Sole", fiori: "🌸 Fiori", nessuno: "Nessun effetto",
};
const SOUND_LABELS = {
  'sleigh-bells': "🛷 Sleigh bells (libero)", 'carillon-natale': "🎵 Carillon Natale (libero)", 'campanelle-natale': "🔔 Campanelle Natale (libero)",
  'fuochi-champagne': "🥂 Fuochi e champagne (libero)", 'cassa-saldi': "🏷️ Cassa saldi (libero)", 'cuore-arpa': "❤️ Cuore e arpa (libero)",
  'pop-caldo': "👔 Pop caldo (libero)", 'pulcino-primavera': "🐣 Pulcino primavera (libero)", 'carillon-fiore': "🌸 Carillon floreale (libero)",
  'onde-sole': "☀️ Onde e sole (libero)", 'campanella-scuola': "🎒 Campanella scuola (libero)", 'zucca-pop': "🎃 Zucca pop (libero)",
  'cassa-black-friday': "🛍️ Cassa Black Friday (libero)", 'blip-digitale': "💻 Blip digitale (libero)",
  campanelle: "🔔 Campanelle (sintesi)", pop: "🫧 Pop", sparkle: "✨ Sparkle",
  fuochi: "🎆 Fuochi", cuore: "❤️ Cuore", monete: "🪙 Monete", nessuno: "Nessun suono",
};
const THEME_LABELS = {
  natale: "Verde Natale", rosso: "Rosso", nero: "Nero e oro",
  blu: "Blu", viola: "Viola", rosa: "Rosa", arancio: "Arancio",
  verde: "Verde", giallo: "Giallo", azzurro: "Azzurro",
};

const inputStyle = {
  width: "100%", padding: "0.55rem 0.7rem", borderRadius: 10,
  border: "1px solid rgba(255,255,255,0.18)", background: "rgba(255,255,255,0.06)",
  color: "inherit", fontSize: "0.95rem",
};
const labelStyle = { display: "block", fontSize: "0.8rem", opacity: 0.75, marginBottom: 4 };

export default function AdminHolidays() {
  const [data, setData] = useState(null);
  const [previewId, setPreviewId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const canManage = !!user.isAdmin || (user.permissions || []).includes("coupons.manage");

  const load = async () => {
    try {
      const res = await api.get("/api/admin/holidays");
      setData(res.data);
      setPreviewId((prev) => prev || res.data.activeId || "natale");
    } catch (err) {
      setNotice(err.response?.data?.error || "Errore caricamento festività");
    }
  };
  useEffect(() => { load(); }, []);

  if (!data) return <div style={{ padding: "2rem" }}>Caricamento festività…{notice && <p>{notice}</p>}</div>;

  const updateItem = (id, patch) =>
    setData((prev) => ({ ...prev, items: { ...prev.items, [id]: { ...prev.items[id], ...patch } } }));

  const save = async (payload, okMessage) => {
    setSaving(true);
    setNotice("");
    try {
      const res = await api.put("/api/admin/holidays", payload);
      setData(res.data);
      setNotice(okMessage || res.data.message || "Festività salvate.");
    } catch (err) {
      setNotice(err.response?.data?.error || "Errore salvataggio festività");
    } finally {
      setSaving(false);
    }
  };

  const payload = (patch = {}) => ({
    effectsEnabled: data.effectsEnabled,
    activeId: data.activeId,
    items: data.items,
    ...patch,
  });

  const previewHoliday = data.holidays.find((h) => h.id === previewId) || data.holidays[0];
  const previewItem = data.items[previewHoliday.id];
  const previewBanner = previewItem.code && previewItem.percent
    ? `${previewItem.banner} — usa il codice ${previewItem.code.toUpperCase()} per -${previewItem.percent}%`
    : previewItem.banner;

  return (
    <div style={{ padding: "1.5rem", maxWidth: 980 }}>
      <h2 style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <PartyPopper size={26} /> Festività
      </h2>
      <p style={{ opacity: 0.8, maxWidth: 760 }}>
        Solo ricorrenze commerciali che fanno comprare. Per ognuna scegli effetto,
        intensità, striscia, colori e sconto: tutto resta salvato e si riusa identico
        ogni anno. Lo sconto è sempre lo stesso codice e la stessa percentuale,
        attivo solo mentre la festività è attiva. Una sola festività attiva alla volta.
      </p>

      <label style={{ display: "flex", gap: 10, alignItems: "center", margin: "1rem 0", fontWeight: 700 }}>
        <input
          type="checkbox"
          checked={data.effectsEnabled}
          disabled={!canManage || saving}
          onChange={(e) => save(payload({ effectsEnabled: e.target.checked }),
            e.target.checked ? "Effetti festività accesi." : "Effetti festività spenti su tutto il sito.")}
        />
        Effetti festività accesi su tutto il sito
      </label>
      {notice && <p role="status" style={{ fontWeight: 700 }}>{notice}</p>}
      {!canManage && <p style={{ opacity: 0.75 }}>Puoi vedere le impostazioni, ma per modificarle serve il permesso Coupon.</p>}

      {/* Anteprima effetto + striscia prima di attivare */}
      <div style={{ border: "1px solid rgba(255,255,255,0.15)", borderRadius: 16, overflow: "hidden", margin: "1rem 0 1.5rem" }}>
        <div style={{ padding: "0.6rem 1rem", fontWeight: 700 }}>
          Anteprima: {previewHoliday.emoji} {previewHoliday.name}
          {data.activeId === previewHoliday.id ? " (attiva ora sul sito)" : " (non attiva)"}
        </div>
        <div style={{ position: "relative", height: 170, overflow: "hidden", background: "rgba(255,255,255,0.04)" }}>
          {previewItem.showBanner && (
            <HolidayBanner banner={previewBanner} bg={previewItem.bg} fg={previewItem.fg} preview />
          )}
          {previewItem.showEffect && (
            <HolidayParticles effect={previewItem.effect} intensity={previewItem.intensity} preview />
          )}
          <div style={{ position: "absolute", inset: "70px 0 0", textAlign: "center", opacity: 0.7 }}>
            Il tuo sito qui sotto, effetti leggeri che non bloccano i clic
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: "1rem" }}>
        {data.holidays.map((h) => {
          const item = data.items[h.id];
          const isActive = data.activeId === h.id;
          return (
            <section
              key={h.id}
              style={{
                border: isActive ? "2px solid #22c55e" : "1px solid rgba(255,255,255,0.14)",
                borderRadius: 16, padding: "1rem",
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
                <h3 style={{ margin: 0 }}>{h.emoji} {h.name} {isActive && <span style={{ color: "#22c55e" }}>● attiva</span>}</h3>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" onClick={() => setPreviewId(h.id)}>Anteprima</button>
                  {isActive ? (
                    <button
                      type="button" disabled={!canManage || saving}
                      onClick={() => save(payload({ activeId: null }), `${h.name} disattivata: effetti, striscia e sconto spenti.`)}
                    >
                      Disattiva
                    </button>
                  ) : (
                    <button
                      type="button" disabled={!canManage || saving}
                      onClick={() => { setPreviewId(h.id); save(payload({ activeId: h.id }), `${h.name} attiva sul sito.`); }}
                    >
                      Attiva questa festività
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 }}>
                <div>
                  <span style={labelStyle}>Effetto</span>
                  <select style={inputStyle} value={item.effect} disabled={!canManage}
                    onChange={(e) => { updateItem(h.id, { effect: e.target.value }); setPreviewId(h.id); }}>
                    {data.effects.map((fx) => <option key={fx} value={fx}>{EFFECT_LABELS[fx] || fx}</option>)}
                  </select>
                </div>
                <div>
                  <span style={labelStyle}>Intensità effetto</span>
                  <select style={inputStyle} value={item.intensity} disabled={!canManage}
                    onChange={(e) => { updateItem(h.id, { intensity: e.target.value }); setPreviewId(h.id); }}>
                    {data.intensities.map((i) => <option key={i} value={i}>{i}</option>)}
                  </select>
                </div>
                <div>
                  <span style={labelStyle}>Tema colore striscia</span>
                  <select style={inputStyle} value={item.theme} disabled={!canManage}
                    onChange={(e) => {
                      const theme = data.themes[e.target.value];
                      updateItem(h.id, { theme: e.target.value, bg: theme.bg, fg: theme.fg });
                      setPreviewId(h.id);
                    }}>
                    {Object.keys(data.themes).map((t) => <option key={t} value={t}>{THEME_LABELS[t] || t}</option>)}
                  </select>
                </div>
                <div>
                  <span style={labelStyle}>Colore sfondo / testo</span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input type="color" value={item.bg} disabled={!canManage} aria-label="Colore sfondo striscia"
                      onChange={(e) => { updateItem(h.id, { bg: e.target.value }); setPreviewId(h.id); }} />
                    <input type="color" value={item.fg} disabled={!canManage} aria-label="Colore testo striscia"
                      onChange={(e) => { updateItem(h.id, { fg: e.target.value }); setPreviewId(h.id); }} />
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 12 }}>
                <span style={labelStyle}>Testo striscia continua in alto</span>
                <input style={inputStyle} value={item.banner} disabled={!canManage} maxLength={200}
                  onChange={(e) => { updateItem(h.id, { banner: e.target.value }); setPreviewId(h.id); }} />
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 18, marginTop: 12 }}>
                <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="checkbox" checked={item.showEffect} disabled={!canManage}
                    onChange={(e) => updateItem(h.id, { showEffect: e.target.checked })} />
                  Mostra effetto
                </label>
                <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="checkbox" checked={item.showBanner} disabled={!canManage}
                    onChange={(e) => updateItem(h.id, { showBanner: e.target.checked })} />
                  Mostra striscia
                </label>
              </div>


              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 }}>
                <div>
                  <span style={labelStyle}>Suono sui pulsanti principali</span>
                  <select style={inputStyle} value={item.sound} disabled={!canManage}
                    onChange={(e) => updateItem(h.id, { sound: e.target.value })}>
                    {(data.sounds || Object.keys(SOUND_LABELS)).map((snd) => <option key={snd} value={snd}>{SOUND_LABELS[snd] || snd}</option>)}
                  </select>
                </div>
                <div>
                  <span style={labelStyle}>Volume suono: {item.volume}%</span>
                  <input style={{ width: "100%" }} type="range" min="0" max="100" step="5"
                    value={item.volume} disabled={!canManage}
                    onChange={(e) => updateItem(h.id, { volume: Number(e.target.value) })} />
                </div>
                <div style={{ display: "flex", gap: 14, alignItems: "center", alignSelf: "end", paddingBottom: 6 }}>
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" checked={item.soundEnabled} disabled={!canManage}
                      onChange={(e) => updateItem(h.id, { soundEnabled: e.target.checked })} />
                    Suono acceso
                  </label>
                  <button type="button" onClick={() => playHolidaySound(item.sound, item.volume)}>
                    ▶ Anteprima suono
                  </button>
                </div>
              </div>
              <p style={{ opacity: 0.7, fontSize: "0.85rem" }}>
                Suoni natalizi liberi da diritti (CC0). Il suono parte solo al click su pulsanti principali e azioni positive
                (acquista, carrello, preventivo, prenota…), mai da solo.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 12 }}>
                <div>
                  <span style={labelStyle}>Codice sconto (stesso ogni anno)</span>
                  <input style={inputStyle} value={item.code} disabled={!canManage} placeholder="Es. NATALE20"
                    onChange={(e) => updateItem(h.id, { code: e.target.value.toUpperCase() })} />
                </div>
                <div>
                  <span style={labelStyle}>Sconto percentuale % (stesso ogni anno)</span>
                  <input style={inputStyle} type="number" min="1" max="100" step="1"
                    value={item.percent ?? ""} disabled={!canManage} placeholder="Es. 20"
                    onChange={(e) => updateItem(h.id, { percent: e.target.value === "" ? null : Number(e.target.value) })} />
                </div>
                <label style={{ display: "flex", gap: 8, alignItems: "center", alignSelf: "end", paddingBottom: 8 }}>
                  <input type="checkbox" checked={item.excludesConsultations} disabled={!canManage}
                    onChange={(e) => updateItem(h.id, { excludesConsultations: e.target.checked })} />
                  Solo sito, non valido per le consulenze
                </label>
              </div>
              {(() => {
                const sync = data.stripeSync?.[h.id];
                if (!sync) return null;
                const colors = {
                  synced: ["rgba(34,197,94,0.15)", "#22c55e"],
                  unsynced: ["rgba(245,158,11,0.15)", "#f59e0b"],
                  error: ["rgba(239,68,68,0.15)", "#ef4444"],
                  none: ["rgba(255,255,255,0.06)", "inherit"],
                }[sync.state] || ["rgba(255,255,255,0.06)", "inherit"];
                return (
                  <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                    <span style={{ fontSize: "0.78rem", fontWeight: 800, padding: "0.3rem 0.7rem", borderRadius: 999, background: colors[0], color: colors[1], border: `1px solid ${colors[1]}` }}>
                      {sync.state === "synced" ? "✓ " : sync.state === "none" ? "" : "⚠ "}{sync.label}
                    </span>
                    <span style={{ fontSize: "0.85rem", opacity: 0.8 }}>{sync.message}</span>
                  </div>
                );
              })()}
              <p style={{ opacity: 0.7, fontSize: "0.85rem" }}>
                Senza codice e percentuale: solo effetti e striscia. Salvando codice e percentuale,
                coupon e codice vengono creati o aggiornati subito su Stripe (anche se {h.name} non è attiva)
                e compaiono anche in Dashboard → Coupon. Il codice è attivo su Stripe solo mentre
                {` ${h.name} `}è attiva, torna identico ogni anno e cambiando percentuale resta lo stesso codice.
              </p>
              <button
                type="button" disabled={!canManage || saving}
                onClick={() => save(payload(), `${h.name}: scelte salvate e sconto sincronizzato con Stripe, riusato identico ogni anno.`)}
              >
                Salva scelte {h.name}
              </button>
            </section>
          );
        })}
      </div>
    </div>
  );
}
