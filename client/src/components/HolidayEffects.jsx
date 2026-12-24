import React, { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import api from "../utils/api";

// Effetti festività commerciali: striscia continua in alto +
// particelle a tema. Leggeri, pointer-events none, mai bloccanti,
// spenti con prefers-reduced-motion. Scelte da Dashboard -> Festività.
const EFFECT_CHARS = {
  neve: ["❄", "❅", "❆"],
  cuori: ["❤️", "💗", "💖"],
  coriandoli: ["🎉", "✨", "🎊"],
  fuochi: ["🎆", "✨", "🎇"],
  uova: ["🥚", "🐣", "🌷"],
  zucche: ["🎃", "🦇", "🍂"],
  stelle: ["⭐", "✨", "🌟"],
  foglie: ["🍂", "🍁", "🍃"],
  sole: ["☀️", "🌞", "✨"],
  fiori: ["🌸", "🌼", "💐"],
  nessuno: [],
};
const COUNTS = { leggera: 18, normale: 36, forte: 64 };


// Suoni festività: file brevi liberi da diritti CC0 (sintesi propria,
// holidaySounds.LICENSE.md) + pattern WebAudio.
// Solo dopo interazione utente (click), mai autoplay, lazy load.
const SOUND_FILES = ["sleigh-bells", "carillon-natale", "campanelle-natale", "fuochi-champagne", "cassa-saldi", "cuore-arpa", "pop-caldo", "pulcino-primavera", "carillon-fiore", "onde-sole", "campanella-scuola", "zucca-pop", "cassa-black-friday", "blip-digitale"];
const audioCache = {};
let audioCtx = null;
const SOUND_PATTERNS = {
  campanelle: [[1568, 0, 0.18], [2093, 0.09, 0.22], [2637, 0.18, 0.28]],
  pop: [[520, 0, 0.09], [780, 0.05, 0.1]],
  sparkle: [[1319, 0, 0.12], [1760, 0.07, 0.14], [2349, 0.14, 0.18]],
  fuochi: [[180, 0, 0.25], [880, 0.08, 0.2], [1320, 0.16, 0.22]],
  cuore: [[392, 0, 0.16], [523, 0.12, 0.2]],
  monete: [[988, 0, 0.1], [1319, 0.08, 0.16]],
  nessuno: [],
};
export function playHolidaySound(type, volume = 40) {
  if (!volume) return;
  if (SOUND_FILES.includes(type)) {
    // Lazy: il modulo con i suoni CC0 si carica solo al primo click.
    import("./holidaySoundsData.js").then(({ HOLIDAY_SOUND_DATA }) => {
      try {
        if (!audioCache[type]) audioCache[type] = new Audio(HOLIDAY_SOUND_DATA[type]);
        const el = audioCache[type];
        el.volume = Math.min(1, Math.max(0, volume / 100));
        el.currentTime = 0;
        el.play()?.catch(() => {});
      } catch (_) { /* audio non disponibile: silenzio */ }
    }).catch(() => {});
    return;
  }
  const notes = SOUND_PATTERNS[type] || [];
  if (!notes.length || !volume) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const master = audioCtx.createGain();
    master.gain.value = Math.min(1, Math.max(0, volume / 100)) * 0.22;
    master.connect(audioCtx.destination);
    const now = audioCtx.currentTime;
    for (const [freq, offset, dur] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type === "fuochi" && freq < 300 ? "triangle" : "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(1, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain).connect(master);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    }
  } catch (_) { /* audio non disponibile: silenzio */ }
}

const MAIN_ACTION = /acquista|carrello|preventivo|consulenza|prenota|invia|conferma|shop|scopri|inizia|contatta|checkout|paga|aggiungi|ordina|candidati/i;
function isMainAction(el) {
  if (!el) return false;
  const cls = String(el.className || "");
  if (/primary|cta/i.test(cls)) return true;
  return MAIN_ACTION.test(el.textContent || "");
}

export function HolidayParticles({ effect, intensity, preview = false }) {
  const chars = EFFECT_CHARS[effect] || [];
  const particles = useMemo(() => {
    const count = COUNTS[intensity] || COUNTS.normale;
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      char: chars[i % Math.max(chars.length, 1)] || "",
      left: (i * 37.7 + 13) % 100,
      delay: -((i * 1.37) % 12),
      duration: 7 + ((i * 0.91) % 7),
      size: 13 + ((i * 7) % 16),
      sway: ((i % 5) - 2) * 14,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effect, intensity]);
  if (!chars.length) return null;
  return (
    <div
      aria-hidden="true"
      className="holiday-particles"
      style={preview ? { position: "absolute" } : undefined}
    >
      {particles.map((p) => (
        <span
          key={p.id}
          className="holiday-particle"
          style={{
            left: `${p.left}%`,
            fontSize: `${p.size}px`,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.duration}s`,
            "--sway": `${p.sway}px`,
          }}
        >
          {p.char}
        </span>
      ))}
    </div>
  );
}

export function HolidayBanner({ banner, bg, fg, preview = false }) {
  const text = `${banner}   •   `;
  return (
    <div
      aria-hidden="true"
      className="holiday-banner"
      style={{
        background: bg,
        color: fg,
        ...(preview ? { position: "relative", height: 36 } : {}),
      }}
    >
      <div className="holiday-banner-track">
        <span>{text.repeat(4)}</span>
        <span>{text.repeat(4)}</span>
      </div>
    </div>
  );
}

export default function HolidayEffects() {
  const location = useLocation();
  const [state, setState] = useState(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    let alive = true;
    api.get("/api/holidays/active")
      .then((res) => { if (alive) setState(res.data); })
      .catch(() => { if (alive) setState({ effectsEnabled: false, active: null }); });
    return () => { alive = false; };
  }, [location.pathname]);

  const activeForSound = state?.effectsEnabled ? state.active : null;
  useEffect(() => {
    if (!activeForSound?.soundEnabled || activeForSound.sound === "nessuno") return undefined;
    let last = 0;
    const onClick = (e) => {
      const el = e.target.closest?.("button, a, [role='button']");
      if (!el || el.disabled || !isMainAction(el)) return;
      const now = Date.now();
      if (now - last < 350) return;
      last = now;
      playHolidaySound(activeForSound.sound, activeForSound.volume);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [activeForSound?.soundEnabled, activeForSound?.sound, activeForSound?.volume]);

  if (!state?.effectsEnabled || !state.active) return null;
  if (location.pathname.startsWith("/dashboard")) return null;
  const active = state.active;
  const showBanner = active.showBanner && !reducedMotion;
  const showStaticBanner = active.showBanner && reducedMotion;
  return (
    <>
      {showBanner && (
        <>
          <div style={{ height: 36 }} aria-hidden="true" />
          <HolidayBanner banner={active.banner} bg={active.bg} fg={active.fg} />
        </>
      )}
      {showStaticBanner && (
        <>
          <div style={{ height: 36 }} aria-hidden="true" />
          <div
            aria-hidden="true"
            className="holiday-banner"
            style={{ background: active.bg, color: active.fg, justifyContent: "center", display: "flex", alignItems: "center", fontWeight: 700 }}
          >
            {active.banner}
          </div>
        </>
      )}
      {active.showEffect && !reducedMotion && (
        <HolidayParticles effect={active.effect} intensity={active.intensity} />
      )}
    </>
  );
}
