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
