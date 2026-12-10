// Consenso cookie REALE — Matty47ghigo Studios.
//
// Come funziona:
// - La scelta dell'utente viene salvata davvero in un cookie
//   (`matty47_cookie_consent`, scadenza 365 giorni, SameSite=Lax) e,
//   come copia di riserva, in localStorage (`cookieConsent`).
// - Categorie gestite:
//   * necessari: sempre attivi (login, carrello, sicurezza). Non si
//     possono disattivare dal banner.
//   * analytics: statistiche anonime aggregate (Vercel Analytics).
//     Si attivano SOLO se l'utente ha accettato. Se rifiuta, il
//     componente <Analytics /> non viene proprio montato (vedi App.jsx).
// - Non esistono altri tracciamenti sul sito: niente Google Analytics,
//   niente Meta Pixel, niente script di marketing di terze parti.
//   Il login con Google carica lo script di Google solo perché serve
//   per l'accesso (funzione scelta dall'utente), non per tracciare.
// - Ogni cambio di scelta emette l'evento `cookie-consent-changed`
//   (detail: { analytics: boolean }) così l'app può attivare o
//   spegnere subito gli analytics senza ricaricare la pagina.

export const CONSENT_COOKIE_NAME = "matty47_cookie_consent";
export const CONSENT_VERSION = 1;
const LEGACY_KEY = "cookieConsent";

export function readConsent() {
  try {
    const match = document.cookie
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${CONSENT_COOKIE_NAME}=`));
    if (match) {
      const parsed = JSON.parse(
        decodeURIComponent(match.slice(CONSENT_COOKIE_NAME.length + 1)),
      );
      if (parsed && typeof parsed.analytics === "boolean") return parsed;
    }
  } catch (_) {
    // cookie illeggibile: si prova localStorage
  }
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.analytics === "boolean") return parsed;
    // Vecchio formato: "accepted" / "rejected"
    if (raw === "accepted") return { version: CONSENT_VERSION, analytics: true };
    if (raw === "rejected") return { version: CONSENT_VERSION, analytics: false };
  } catch (_) {
    // nessuna scelta salvata
  }
  return null;
}

export function hasAnalyticsConsent() {
  const consent = readConsent();
  return consent ? consent.analytics === true : false;
}

export function saveConsent({ analytics }) {
  const value = {
    version: CONSENT_VERSION,
    analytics: analytics === true,
    date: new Date().toISOString(),
  };
  const encoded = encodeURIComponent(JSON.stringify(value));
  const maxAge = 60 * 60 * 24 * 365; // 365 giorni
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${CONSENT_COOKIE_NAME}=${encoded}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
  try {
    localStorage.setItem(LEGACY_KEY, JSON.stringify(value));
  } catch (_) {
    // localStorage non disponibile: resta il cookie
  }
  window.__cookieConsent = value;
  window.dispatchEvent(
    new CustomEvent("cookie-consent-changed", { detail: value }),
  );
  return value;
}

// Rimuove i cookie non necessari già presenti (es. di analytics o
// marketing di terze parti, se mai ne fossero stati impostati).
// I cookie tecnici HttpOnly del server non sono leggibili da JS e
// restano attivi perché servono per login e sicurezza.
export function deleteNonEssentialCookies() {
  const knownNonEssential = ["_ga", "_gid", "_gat", "_fbp", "_gcl_au"];
  document.cookie.split(";").forEach((c) => {
    const name = c.split("=")[0].trim();
    if (
      knownNonEssential.some(
        (prefix) => name === prefix || name.startsWith(prefix),
      )
    ) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
  });
}
