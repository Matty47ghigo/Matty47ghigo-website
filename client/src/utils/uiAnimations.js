// Enhancer per le 10 animazioni UI (2 gennaio 2027). Non cambia flussi:
// aggiunge solo classi/animazioni a elementi esistenti.
const reduced = () =>
  window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function enhance(root = document) {
  // 2 · checkbox -> switch (escluse quelle piccolissime di consenso già inline? no: tutte)
  root.querySelectorAll('input[type="checkbox"]:not(.ui-switch)').forEach((el) => {
    el.classList.add("ui-switch");
  });

  // 4 · etichette campo: marca il contenitore label+input e lo stato compilato
  root.querySelectorAll("label").forEach((label) => {
    const field =
      label.querySelector("input, textarea, select") ||
      (label.htmlFor && document.getElementById(label.htmlFor)) ||
      label.parentElement?.querySelector(":scope > input, :scope > textarea, :scope > select");
    const wrap = label.parentElement;
    if (!field || !wrap || wrap.classList.contains("ui-field")) return;
    if (field.type === "checkbox" || field.type === "radio") return;
    wrap.classList.add("ui-field");
    const sync = () => wrap.classList.toggle("ui-filled", Boolean(field.value));
    field.addEventListener("input", sync);
    field.addEventListener("change", sync);
    sync();
  });

  // 8 · menu/dropdown/popover crescono dal bottone
  root
    .querySelectorAll('[class*="menu" i], [class*="dropdown" i], [role="menu"]')
    .forEach((el) => {
      if (el.tagName !== "BUTTON" && el.tagName !== "A") el.classList.add("ui-menu-pop");
    });

  // 9 · elenchi: righe a cascata ogni 0,2s, accorciato se tante
  root.querySelectorAll("ul, ol, tbody").forEach((list) => {
    if (list.dataset.uiStagger) return;
    const rows = [...list.children];
    if (rows.length < 2 || rows.length > 60) return;
    list.dataset.uiStagger = "1";
    const step = rows.length > 10 ? Math.max(0.03, 2 / rows.length) : 0.2;
    list.classList.add("ui-stagger");
    rows.forEach((row, i) => row.style.setProperty("--ui-delay", `${i * step}s`));
  });

  // 6 · bottoni in caricamento: spinner, poi spunta quando tornano attivi
  root.querySelectorAll("button").forEach((btn) => {
    if (btn.dataset.uiWatch) return;
    btn.dataset.uiWatch = "1";
    const check = () => {
      const busy =
        btn.disabled && /caric|attendi|invio|elabor|salvat|accesso in corso/i.test(btn.textContent || "");
      if (busy) btn.classList.add("ui-loading");
      else if (btn.classList.contains("ui-loading")) {
        btn.classList.remove("ui-loading");
        btn.classList.add("ui-done");
        setTimeout(() => btn.classList.remove("ui-done"), 1200);
      }
    };
    new MutationObserver(check).observe(btn, {
      attributes: true, attributeFilter: ["disabled"], childList: true, subtree: true, characterData: true,
    });
    check();
  });
}

export function installUiAnimations() {
  if (typeof window === "undefined" || window.__uiAnimationsInstalled) return;
  window.__uiAnimationsInstalled = true;

  // 5 · campo sbagliato: trema 0,6s + messaggio sotto il campo
  document.addEventListener(
    "invalid",
    (e) => {
      const field = e.target;
      if (!field.classList) return;
      field.classList.remove("ui-shake");
      void field.offsetWidth;
      field.classList.add("ui-shake");
      setTimeout(() => field.classList.remove("ui-shake"), 650);
      let msg = field.parentElement?.querySelector(":scope > .ui-error-msg");
      if (!msg && field.parentElement) {
        msg = document.createElement("div");
        msg.className = "ui-error-msg";
        field.insertAdjacentElement("afterend", msg);
      }
      if (msg) {
        msg.textContent = field.validationMessage || "Controlla questo campo.";
        requestAnimationFrame(() => msg.classList.add("show"));
      }
    },
    true,
  );
  document.addEventListener("input", (e) => {
    e.target.parentElement?.querySelector(":scope > .ui-error-msg")?.classList.remove("show");
  });

  enhance();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; enhance(); });
  }).observe(document.body, { childList: true, subtree: true });
}

// 10 · foto prodotto vola nel carrello in 0,7s; poi il badge fa bump
export function flyToCart(sourceEl) {
  if (reduced() || !sourceEl) return;
  const cartLink = document.querySelector('a[href="/cart"]');
  if (!cartLink) return;
  const card = sourceEl.closest("div");
  const img = card?.querySelector("img") || document.querySelector("img");
  const from = (img || sourceEl).getBoundingClientRect();
  const to = cartLink.getBoundingClientRect();
  const fly = document.createElement(img ? "img" : "div");
  if (img) fly.src = img.currentSrc || img.src;
  fly.className = "ui-fly-to-cart";
  Object.assign(fly.style, {
    left: `${from.left}px`, top: `${from.top}px`,
    width: `${Math.min(from.width, 180)}px`, height: `${Math.min(from.height, 180)}px`,
    background: "rgba(255,255,255,.25)",
  });
  document.body.appendChild(fly);
  requestAnimationFrame(() => {
    Object.assign(fly.style, {
      left: `${to.left + to.width / 2 - 14}px`, top: `${to.top + to.height / 2 - 14}px`,
      width: "28px", height: "28px", opacity: "0.35", borderRadius: "50%",
    });
  });
  setTimeout(() => {
    fly.remove();
    cartLink.classList.remove("ui-cart-bump");
    void cartLink.offsetWidth;
    cartLink.classList.add("ui-cart-bump");
  }, 720);
}
