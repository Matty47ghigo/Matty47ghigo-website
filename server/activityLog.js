// Registro attività Dashboard («Attività recente»).
// Eventi leggibili in italiano: accessi, ticket, account,
// assistenza/admin, shop, preventivi, candidature, sistema.
// Mai password, codici, token o contenuti sensibili interi:
// i metadati sono ripuliti qui prima del salvataggio.
// Loggare non deve mai bloccare l'azione principale:
// logActivity è fire-and-forget con catch interno.
const { ActivityLog } = require('./db');

const ACTIVITY_CATEGORIES = ['accessi', 'ticket', 'account', 'assistenza', 'shop', 'preventivi', 'candidature', 'sistema'];

// Categoria -> permesso staff per vederla (proprietario: tutto;
// cliente normale: solo i propri eventi). Accessi/account/sistema
// restano solo proprietario, oltre ai propri eventi.
const CATEGORY_PERMISSIONS = {
    ticket: 'tickets.view',
    assistenza: 'tickets.view',
    shop: 'orders.view',
    preventivi: 'quotes.view',
    candidature: 'jobs.view',
};

const SENSITIVE_KEY = /pass|code|codice|token|secret|segreto|hash|otp|pin|cv|content|messaggio|descrizione|indirizzo|telefono|phone/i;

const cleanMeta = (meta) => {
    if (!meta || typeof meta !== 'object') return {};
    const out = {};
    for (const [key, value] of Object.entries(meta).slice(0, 12)) {
        if (SENSITIVE_KEY.test(key)) continue;
        if (value === null || value === undefined) continue;
        if (typeof value === 'string') out[key] = value.slice(0, 120);
        else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    }
    return out;
};

const actorFields = (actor) => {
    if (!actor) return {};
    const name = [actor.name, actor.surname].filter(Boolean).join(' ').trim();
    return {
        actorId: actor._id || actor.id || null,
        actorName: name || actor.actorName || '',
        actorEmail: actor.email || actor.actorEmail || '',
    };
};

// Fire-and-forget: ritorna subito, errori solo in console.
const logActivity = ({ category, type, description, actor = null, actorName = '', actorEmail = '', targetUserId = null, meta = {} }) => {
    try {
        if (!ACTIVITY_CATEGORIES.includes(category) || !type || !description) return;
        const fields = actorFields(actor);
        ActivityLog.create({
            category,
            type: String(type).slice(0, 60),
            description: String(description).slice(0, 300),
            actorId: fields.actorId || null,
            actorName: (fields.actorName || actorName || '').slice(0, 120),
            actorEmail: (fields.actorEmail || actorEmail || '').slice(0, 200),
            targetUserId: targetUserId || null,
            meta: cleanMeta(meta),
        }).catch((e) => console.error('Activity log error:', e.message));
    } catch (e) {
        console.error('Activity log error:', e.message);
    }
};

module.exports = { logActivity, ACTIVITY_CATEGORIES, CATEGORY_PERMISSIONS, cleanMeta };
