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

// --- Backfill storico una tantum, idempotente ---
// Ricostruisce le attività passate dai dati esistenti con
// dedupeKey unica: rieseguirlo non crea duplicati. Login/logout
// passati non erano registrati e NON vengono inventati.
let backfillPromise = null;
const backfillActivityLog = () => {
    if (backfillPromise) return backfillPromise;
    backfillPromise = (async () => {
        const db = require('./db');
        const { User, Ticket, Order, QuoteRequest, JobApplication, NewsletterPost, RememberedDevice, Delivery } = db;
        const events = [];
        const push = (dedupeKey, category, type, description, createdAt, extra = {}) => {
            if (!createdAt || Number.isNaN(new Date(createdAt).getTime())) return;
            events.push({ dedupeKey, category, type, description: String(description).slice(0, 300),
                createdAt: new Date(createdAt), historical: true, meta: cleanMeta(extra.meta || {}),
                actorId: extra.actorId || null, actorName: (extra.actorName || '').slice(0, 120),
                actorEmail: (extra.actorEmail || '').slice(0, 200), targetUserId: extra.targetUserId || null });
        };
        const nameOf = (u) => [u?.name, u?.surname].filter(Boolean).join(' ').trim();
        const users = await User.find().select('name surname email createdAt lastLogin provider').lean().catch(() => []);
        const userById = new Map(users.map(u => [String(u._id), u]));
        for (const u of users) {
            push(`user:${u._id}:register`, 'account', 'register', `Account registrato: ${nameOf(u) || u.email}`, u.createdAt,
                { actorId: u._id, actorName: nameOf(u), actorEmail: u.email, meta: { method: u.provider || '' } });
            if (u.lastLogin && new Date(u.lastLogin) > new Date(u.createdAt)) {
                push(`user:${u._id}:lastlogin:${new Date(u.lastLogin).getTime()}`, 'accessi', 'login_last_known',
                    'Ultimo accesso noto (storico, da ultimo login salvato)', u.lastLogin,
                    { actorId: u._id, actorName: nameOf(u), actorEmail: u.email });
            }
        }
        const orders = await Order.find().select('orderNumber userId total status createdAt completedAt receiptEmail billingInfo').lean().catch(() => []);
        for (const o of orders) {
            const u = userById.get(String(o.userId));
            const who = nameOf(u) || o.billingInfo?.fullName || o.receiptEmail || '';
            push(`order:${o._id}:created`, 'shop', 'order_created', `Ordine ${o.orderNumber || ''} creato`, o.createdAt,
                { actorId: o.userId || null, actorName: who, actorEmail: u?.email || o.receiptEmail || '', targetUserId: o.userId || null, meta: { orderNumber: o.orderNumber || '', total: o.total } });
            if (o.completedAt) push(`order:${o._id}:completed`, 'shop', 'order_status', `Ordine ${o.orderNumber || ''}: stato completed`, o.completedAt,
                { actorName: who, targetUserId: o.userId || null, meta: { orderNumber: o.orderNumber || '', status: 'completed' } });
        }
        const tickets = await Ticket.find().select('userId subject status messages createdAt orderNumber').lean().catch(() => []);
        for (const t of tickets) {
            const u = userById.get(String(t.userId));
            push(`ticket:${t._id}:opened`, 'ticket', 'ticket_opened', `Ticket aperto: ${t.subject || 'assistenza'}`, t.createdAt,
                { actorId: t.userId || null, actorName: nameOf(u), actorEmail: u?.email || '', targetUserId: t.userId || null, meta: { ticketId: String(t._id), orderNumber: t.orderNumber || '' } });
            (t.messages || []).forEach((m, i) => {
                if (m.role === 'bot') return;
                const sender = userById.get(String(m.senderId));
                const staff = m.role === 'admin';
                push(`ticket:${t._id}:msg:${m._id || i}`, staff ? 'assistenza' : 'ticket',
                    staff ? 'ticket_reply_staff' : 'ticket_message',
                    staff ? `Assistenza ha risposto al ticket: ${t.subject || 'assistenza'}` : `Messaggio nel ticket: ${t.subject || 'assistenza'}`,
                    m.date, { actorId: m.senderId || null, actorName: nameOf(sender), actorEmail: sender?.email || '', targetUserId: t.userId || null, meta: { ticketId: String(t._id) } });
            });
        }
        const quotes = await QuoteRequest.find().select('name email projectType status messages createdAt').lean().catch(() => []);
        for (const q of quotes) {
            push(`quote:${q._id}:received`, 'preventivi', 'quote_received', `Preventivo ricevuto da ${q.name} (${q.projectType})`, q.createdAt,
                { actorName: q.name, actorEmail: q.email, meta: { projectType: q.projectType } });
            (q.messages || []).forEach((m, i) => {
                if (i === 0 && m.sender === 'client') return;
                push(`quote:${q._id}:msg:${m._id || i}`, 'preventivi', m.sender === 'staff' ? 'quote_reply' : 'quote_client_reply',
                    m.sender === 'staff' ? `Risposta inviata al preventivo di ${q.name}` : `Risposta cliente al preventivo di ${q.name}`,
                    m.date, { actorId: m.authorId || null, actorName: m.authorName || q.name, actorEmail: m.sender === 'client' ? q.email : '', meta: { projectType: q.projectType } });
            });
        }
        const apps = await JobApplication.find().select('name email positionTitle status replies candidateReplies createdAt updatedAt').lean().catch(() => []);
        for (const a of apps) {
            push(`job:${a._id}:received`, 'candidature', 'application_received', `Candidatura di ${a.name} per ${a.positionTitle}`, a.createdAt,
                { actorName: a.name, actorEmail: a.email, meta: { position: a.positionTitle } });
            (a.replies || []).forEach((r, i) => push(`job:${a._id}:reply:${i}`, 'candidature', 'application_reply',
                `Risposta inviata alla candidatura di ${a.name} (${a.positionTitle})`, r.sentAt, { meta: { status: a.status } }));
            (a.candidateReplies || []).forEach((r, i) => push(`job:${a._id}:candidate:${r.dedupeKey || i}`, 'candidature', 'application_candidate_reply',
                `Risposta ricevuta dalla candidatura di ${a.name} (${a.positionTitle})`, r.receivedAt,
                { actorName: a.name, actorEmail: a.email, meta: { status: a.status } }));
            if (a.status && a.status !== 'new') push(`job:${a._id}:status:${a.status}`, 'candidature', 'application_status',
                `Candidatura di ${a.name} (${a.positionTitle}): stato ${a.status}`, a.updatedAt || a.createdAt, { meta: { status: a.status } });
        }
        const posts = await NewsletterPost.find({ status: 'sent' }).select('title sentAt createdAt').lean().catch(() => []);
        for (const n of posts) push(`newsletter:${n._id}:sent`, 'sistema', 'newsletter_sent', `Newsletter inviata: ${n.title}`, n.sentAt || n.createdAt, {});
        const devices = await RememberedDevice.find().select('userId createdAt expiresAt').lean().catch(() => []);
        for (const d of devices) {
            const u = userById.get(String(d.userId));
            push(`device:${d._id}:created`, 'account', 'device_remembered', 'Dispositivo ricordato per 30 giorni', d.createdAt,
                { actorId: d.userId, actorName: nameOf(u), actorEmail: u?.email || '', targetUserId: d.userId });
        }
        const deliveries = await Delivery.find().select('userId uploadedBy title orderNumber createdAt').lean().catch(() => []);
        for (const d of deliveries) {
            const u = userById.get(String(d.uploadedBy));
            push(`delivery:${d._id}:created`, 'assistenza', 'delivery_sent', `Consegna Area Download: ${d.title}${d.orderNumber ? ` (ordine ${d.orderNumber})` : ''}`, d.createdAt,
                { actorId: d.uploadedBy || null, actorName: nameOf(u), actorEmail: u?.email || '', targetUserId: d.userId || null, meta: { orderNumber: d.orderNumber || '' } });
        }
        let inserted = 0;
        for (const ev of events) {
            const r = await ActivityLog.updateOne({ dedupeKey: ev.dedupeKey }, { $setOnInsert: ev }, { upsert: true }).catch(() => null);
            if (r?.upsertedCount) inserted += 1;
        }
        return { total: events.length, inserted };
    })().catch((e) => { console.error('Activity backfill error:', e.message); backfillPromise = null; return { total: 0, inserted: 0, error: e.message }; });
    return backfillPromise;
};
module.exports.backfillActivityLog = backfillActivityLog;
