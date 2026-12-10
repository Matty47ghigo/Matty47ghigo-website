// Codici sconto Stripe per la consulenza gratuita del pop-up newsletter.
// Un codice per prodotto e per ore (3 prodotti x 1-8 ore = 24 codici):
//   CONSULENZA-SVILUPPO-1H..8H  -> Sviluppo Software, 30€/ora (30€..240€)
//   CONSULENZA-INFRA-1H..8H     -> Infrastruttura IT, 40€/ora (40€..320€)
//   CONSULENZA-GAMING-1H..8H    -> Gaming Community, 25€/ora (25€..200€)
// Ogni codice è un coupon Stripe amount_off (una tantum, max 100 utilizzi)
// + promotion code con lo stesso testo, creato in LIVE.
// NOTA: i coupon NON hanno applies_to, perché il checkout del sito usa
// line item ad hoc (price_data) e non gli ID prodotto Stripe: una
// restrizione applies_to non troverebbe mai corrispondenza e lo sconto
// risulterebbe 0€. La corrispondenza codice <-> carrello è verificata
// lato server in server/shopRoutes.js (create-session).
const CONSULTATION_GIFTS = {
    'consulenza-sviluppo': { codePrefix: 'CONSULENZA-SVILUPPO', pricePerHour: 30, name: 'Sviluppo Software' },
    'consulenza-infra': { codePrefix: 'CONSULENZA-INFRA', pricePerHour: 40, name: 'Infrastruttura IT' },
    'consulenza-gaming': { codePrefix: 'CONSULENZA-GAMING', pricePerHour: 25, name: 'Gaming Community' },
};

// Codice Stripe per la consulenza gratuita scelta (prodotto + ore), es. CONSULENZA-SVILUPPO-3H
function giftCodeFor(product, hours) {
    const info = CONSULTATION_GIFTS[product];
    const h = Math.min(8, Math.max(1, parseInt(hours, 10) || 1));
    if (!info) return null;
    return `${info.codePrefix}-${h}H`;
}

// Etichetta leggibile per le email, es. "Sviluppo Software, 3 ore (90€)"
function giftLabelFor(product, hours) {
    const info = CONSULTATION_GIFTS[product];
    const h = Math.min(8, Math.max(1, parseInt(hours, 10) || 1));
    if (!info) return '';
    return `${info.name}, ${h} ${h === 1 ? 'ora' : 'ore'} (${info.pricePerHour * h}€)`;
}

// Riconosce un codice consulenza gratuita e restituisce prodotto/ore attesi, o null
function parseConsultationGiftCode(code) {
    const m = /^CONSULENZA-(SVILUPPO|INFRA|GAMING)-([1-8])H$/.exec(String(code || '').toUpperCase());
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
    return Boolean(item.isHourly) || Object.prototype.hasOwnProperty.call(CONSULTATION_GIFTS, String(id));
}

module.exports = { CONSULTATION_GIFTS, giftCodeFor, giftLabelFor, parseConsultationGiftCode, isConsultationItem };
