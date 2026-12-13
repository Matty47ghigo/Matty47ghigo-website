// Codici sconto Stripe per la consulenza gratuita del pop-up newsletter.
// TETTO MASSIMO: 2 ore gratuite (dal 10/12/2026, su richiesta di Mattia).
// Il pop-up emette solo codici 1-2H (3 prodotti x 1-2 ore = 6 codici):
//   CONSULENZA-SVILUPPO-1H..2H  -> Sviluppo Software, 30€/ora (30€..60€)
//   CONSULENZA-INFRA-1H..2H     -> Infrastruttura IT, 40€/ora (40€..80€)
//   CONSULENZA-GAMING-1H..2H    -> Gaming Community, 25€/ora (25€..50€)
// I vecchi codici 3-8H (18 codici) sono stati CANCELLATI da Stripe il
// 10/12/2026 (su richiesta di Mattia): cancellando un coupon, Stripe
// disattiva in automatico anche il suo promotion code. Non sono più
// emettibili né utilizzabili: il server li rifiuta in create-session e in
// /coupons/validate (vedi isIssuableGiftCode / MAX_FREE_CONSULTATION_HOURS)
// e la verifica su Stripe li segnala come non validi.
// Ogni codice è un coupon Stripe amount_off (una tantum, max 100 utilizzi)
// + promotion code con lo stesso testo, creato in LIVE.
// NOTA: i coupon NON hanno applies_to, perché il checkout del sito usa
// line item ad hoc (price_data) e non gli ID prodotto Stripe: una
// restrizione applies_to non troverebbe mai corrispondenza e lo sconto
// risulterebbe 0€. La corrispondenza codice <-> carrello è verificata
// lato server in server/shopRoutes.js (create-session).
// Ore massime di consulenza gratuita ottenibili dal pop-up newsletter.
const MAX_FREE_CONSULTATION_HOURS = 2;

// Ore acquistabili per ciascuna consulenza a pagamento: da 1 a 2 massimo
// (dal 11/12/2026, su richiesta di Mattia; prima il selettore arrivava a 8).
const MAX_CONSULTATION_HOURS = 2;

// Riporta le ore richieste entro il tetto della consulenza gratuita (1-2).
function clampGiftHours(hours) {
    return Math.min(MAX_FREE_CONSULTATION_HOURS, Math.max(1, parseInt(hours, 10) || 1));
}

const CONSULTATION_GIFTS = {
    'consulenza-sviluppo': { codePrefix: 'CONSULENZA-SVILUPPO', pricePerHour: 30, name: 'Sviluppo Software' },
    'consulenza-infra': { codePrefix: 'CONSULENZA-INFRA', pricePerHour: 40, name: 'Infrastruttura IT' },
    'consulenza-gaming': { codePrefix: 'CONSULENZA-GAMING', pricePerHour: 25, name: 'Gaming Community' },
    'consulenza-social-media-manager': { codePrefix: 'CONSULENZA-SOCIAL', pricePerHour: 20, name: 'Social Media Manager' },
    'consulenza-strategia-contenuti-tendenze': { codePrefix: 'CONSULENZA-STRATEGIA', pricePerHour: 25, name: 'Strategia Contenuti e Tendenze' },
    'consulenza-gestione-profilo-instagram-tiktok': { codePrefix: 'CONSULENZA-GESTIONE', pricePerHour: 20, name: 'Gestione Profilo Instagram/TikTok' },
};

// Codice Stripe per la consulenza gratuita scelta (prodotto + ore),
// es. CONSULENZA-SVILUPPO-2H. Le ore sono limitate al tetto di 2: una
// richiesta di 3-8 ore restituisce comunque il codice da 2 ore.
function giftCodeFor(product, hours) {
    const info = CONSULTATION_GIFTS[product];
    const h = clampGiftHours(hours);
    if (!info) return null;
    return `${info.codePrefix}-${h}H`;
}

// Etichetta leggibile per le email, es. "Sviluppo Software, 2 ore (60€)"
function giftLabelFor(product, hours) {
    const info = CONSULTATION_GIFTS[product];
    const h = clampGiftHours(hours);
    if (!info) return '';
    return `${info.name}, ${h} ${h === 1 ? 'ora' : 'ore'} (${info.pricePerHour * h}€)`;
}

// True se il codice è un codice consulenza gratuita ancora emettibile
// (1-2 ore). I codici 3-8H sono riconosciuti da parseConsultationGiftCode
// ma NON sono più emettibili: vanno rifiutati con un messaggio chiaro.
function isIssuableGiftCode(code) {
    const parsed = parseConsultationGiftCode(code);
    return Boolean(parsed && parsed.hours <= MAX_FREE_CONSULTATION_HOURS);
}

// Riconosce un codice consulenza gratuita e restituisce prodotto/ore attesi, o null.
// Riconosce ancora anche i vecchi codici 3-8H (per poterli rifiutare con
// messaggio chiaro invece di trattarli come codici sconosciuti).
function parseConsultationGiftCode(code) {
    const m = /^CONSULENZA-(SVILUPPO|INFRA|GAMING|SOCIAL|STRATEGIA|GESTIONE)-([1-8])H$/.exec(String(code || '').toUpperCase());
    if (!m) return null;
    const product = Object.keys(CONSULTATION_GIFTS).find(
        (p) => CONSULTATION_GIFTS[p].codePrefix === `CONSULENZA-${m[1]}`
    );
    const hours = parseInt(m[2], 10);
    const info = CONSULTATION_GIFTS[product];
    return { product, hours, name: info.name, amount: info.pricePerHour * hours };
}

// True se l'articolo del carrello è una delle tre consulenze a ore
function isConsultationItem(item) {
    const id = item.productId || item.id || item._id || '';
    return Boolean(item.isHourly) || item.type === 'hourly' || String(id).startsWith('consulenza-') || Object.prototype.hasOwnProperty.call(CONSULTATION_GIFTS, String(id));
}

// Valida le ore delle consulenze nel carrello: per ciascuna consulenza
// la quantità (= ore) deve essere un intero da 1 a 2, options.ore se
// presente deve coincidere con la quantità, e la somma delle righe dello
// stesso prodotto non deve superare le 2 ore. Restituisce un messaggio
// di errore, oppure null se il carrello è valido.
function validateConsultationHours(items) {
    const hoursByProduct = {};
    for (const item of Array.isArray(items) ? items : []) {
        if (!isConsultationItem(item)) continue;
        const quantity = item.quantity === undefined ? 1 : item.quantity;
        const ore = item.options && item.options.ore;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_CONSULTATION_HOURS ||
            (ore !== undefined && (!Number.isInteger(ore) || ore !== quantity))) {
            return 'Le consulenze si possono acquistare solo da 1 a 2 ore: correggi le ore nel carrello.';
        }
        const id = String(item.productId || item.id || item._id || '');
        hoursByProduct[id] = (hoursByProduct[id] || 0) + quantity;
        if (hoursByProduct[id] > MAX_CONSULTATION_HOURS) {
            return 'Le consulenze si possono acquistare solo da 1 a 2 ore: correggi le ore nel carrello.';
        }
    }
    return null;
}

module.exports = { CONSULTATION_GIFTS, MAX_FREE_CONSULTATION_HOURS, MAX_CONSULTATION_HOURS, clampGiftHours, giftCodeFor, giftLabelFor, parseConsultationGiftCode, isIssuableGiftCode, isConsultationItem, validateConsultationHours };
