// Sincronizzazione risposte email candidato -> Dashboard Candidature.
// Stesso meccanismo dei preventivi: Reply-To
// business.matty47ghigo+candidatura-<codice>@gmail.com e codice in
// oggetto; lettura casella business via IMAP Gmail (EMAIL_USER /
// EMAIL_PASSWORD su Vercel, mai esposta). Fallback per le email
// gia' inviate senza codice (es. prima risposta a Kimberly):
// mittente = email candidato, data successiva alla candidatura e
// oggetto che parla di candidatura/colloquio/posizione.
// Import atomico e idempotente: Message-ID normalizzato + hash
// mittente+data+testo pulito, citazioni rimosse, niente doppioni
// anche con sync ripetute o concorrenti.
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const crypto = require('crypto');
const { JobApplication, JobApplicationAttachment } = require('./db');
const { sendJobCandidateReplyNotificationEmail } = require('./email');
const {
    normalizeMessageId,
    messageIdVariants,
    stripQuotedHistory,
    buildDedupeKeys,
} = require('./quoteEmailUtils');

const BUSINESS_EMAIL = 'business.matty47ghigo@gmail.com';
const SYNC_THROTTLE_MS = 60 * 1000;
let lastSyncAt = 0;
let syncInFlight = null;

const extractThreadCode = (text) => {
    const match = String(text || '').match(/CAND-[A-Z0-9]{6}/i);
    return match ? match[0].toUpperCase() : null;
};

const addressText = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(addressText).join(' ');
    return [value.text, ...(value.value || []).map((v) => v.address || '')].filter(Boolean).join(' ');
};

// Fallback senza codice/threading: solo risposte plausibili alla
// candidatura (mai le email precedenti alla candidatura stessa).
const isPlausibleCandidateReply = ({ application, fromEmail, subject, date }) => {
    if (!application || !fromEmail) return false;
    if (fromEmail.toLowerCase() !== String(application.email).toLowerCase()) return false;
    const when = new Date(date || Date.now()).getTime();
    const created = new Date(application.createdAt || 0).getTime();
    if (!Number.isFinite(when) || when < created) return false;
    const s = String(subject || '').toLowerCase();
    if (/nuova candidatura|nuova risposta candidatura/.test(s)) return false;
    return /candidatur|colloquio/.test(s)
        || (application.positionTitle && s.includes(String(application.positionTitle).toLowerCase()));
};

const buildAtomicJobImport = ({ application, fromEmail, subject, content, messageId, date, attachmentNames, attachments }) => {
    const normalizedId = normalizeMessageId(messageId);
    const cleanContent = stripQuotedHistory(content);
    const keys = buildDedupeKeys({
        quoteId: application._id,
        fromEmail,
        authorName: application.name,
        date,
        content: cleanContent,
        messageId: normalizedId,
    });
    const variants = messageIdVariants(messageId);
    const filter = {
        _id: application._id,
        inboundDedupeKeys: { $nin: keys },
        'candidateReplies.dedupeKey': { $nin: keys },
    };
    if (variants.length) {
        filter.inboundMessageIds = { $nin: variants };
        filter['candidateReplies.emailMessageId'] = { $nin: variants };
    }
    const addToSet = { inboundDedupeKeys: { $each: keys } };
    if (normalizedId) addToSet.inboundMessageIds = normalizedId;
    const update = {
        $push: {
            candidateReplies: {
                subject: String(subject || '').slice(0, 300),
                message: cleanContent,
                emailMessageId: normalizedId,
                dedupeKey: keys[0],
                attachmentNames: (attachmentNames || []).slice(0, 20),
                attachments: (attachments || []).slice(0, 10),
                receivedAt: date || new Date(),
            },
        },
        $addToSet: addToSet,
        $set: { lastCandidateReplyAt: date || new Date(), updatedAt: new Date() },
        $inc: { unreadCandidateMessages: 1 },
    };
    return { filter, update, keys, normalizedId, content: cleanContent };
};

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL = 15 * 1024 * 1024;
// Salva gli allegati PRIMA dell'import atomico con chiave
// deterministica (upsert): sync ripetute non li duplicano e un
// import gia' avvenuto li ritrova gia' salvati.
async function persistAttachments({ application, messageId, dedupeSeed, parsedAttachments }) {
    const saved = [];
    const skipped = [];
    let total = 0;
    const list = (parsedAttachments || []).slice(0, 10);
    for (let i = 0; i < list.length; i += 1) {
        const att = list[i];
        const fileName = String(att.filename || `allegato-${i + 1}`).replace(/[\/"]/g, '_').slice(0, 200);
        const data = att.content && Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content || '');
        if (!data.length) continue;
        if (data.length > MAX_ATTACHMENT_SIZE || total + data.length > MAX_ATTACHMENTS_TOTAL) {
            skipped.push(`${fileName} (troppo grande: aprilo dalla casella business)`);
            continue;
        }
        total += data.length;
        const attachmentKey = crypto.createHash('sha256')
            .update([String(application._id), dedupeSeed, i, fileName, data.length].join('|'))
            .digest('hex');
        const doc = await JobApplicationAttachment.findOneAndUpdate(
            { attachmentKey },
            {
                $setOnInsert: {
                    applicationId: application._id,
                    attachmentKey,
                    emailMessageId: normalizeMessageId(messageId),
                    fileName,
                    mimeType: String(att.contentType || 'application/octet-stream').slice(0, 120),
                    size: data.length,
                    data,
                },
            },
            { upsert: true, new: true }
        );
        saved.push({ attachmentId: doc._id, fileName, mimeType: doc.mimeType, size: doc.size });
    }
    return { saved, skipped };
}

async function syncJobEmails({ force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastSyncAt < SYNC_THROTTLE_MS) return { skipped: true, imported: 0 };
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
        lastSyncAt = Date.now();
        const user = process.env.EMAIL_USER || BUSINESS_EMAIL;
        const pass = (process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || '').replace(/\s+/g, '');
        if (!pass) return { skipped: true, imported: 0, error: 'EMAIL_PASSWORD mancante' };

        const client = new ImapFlow({
            host: 'imap.gmail.com', port: 993, secure: true,
            auth: { user, pass }, logger: false,
        });
        let imported = 0;
        try {
            await client.connect();
            const lock = await client.getMailboxLock('INBOX');
            try {
                const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
                const uids = await client.search({ since }, { uid: true });
                const recent = (uids || []).slice(-200);
                for (const uid of recent) {
                    const message = await client.fetchOne(uid, { source: true }, { uid: true });
                    if (!message?.source) continue;
                    const parsed = await simpleParser(message.source);
                    const from = addressText(parsed.from).toLowerCase();
                    const subject = String(parsed.subject || '');
                    if (from.includes(BUSINESS_EMAIL)) continue;
                    if (/nuova risposta candidatura|nuova candidatura:/i.test(subject)) continue;

                    const fromEmail = (parsed.from?.value?.[0]?.address || '').toLowerCase();
                    if (!fromEmail) continue;
                    const haystack = [
                        addressText(parsed.to), addressText(parsed.cc), subject,
                        parsed.headers?.get?.('x-candidatura-codice') || '',
                    ].join(' ');

                    let application = null;
                    const code = extractThreadCode(haystack);
                    if (code) application = await JobApplication.findOne({ threadCode: code });
                    if (!application) {
                        const refs = [
                            parsed.inReplyTo,
                            ...(Array.isArray(parsed.references) ? parsed.references : [parsed.references]),
                        ].filter(Boolean).flatMap(messageIdVariants);
                        if (refs.length) {
                            application = await JobApplication.findOne({
                                $or: [
                                    { outboundMessageIds: { $in: refs } },
                                    { inboundMessageIds: { $in: refs } },
                                ],
                            });
                        }
                    }
                    if (!application) {
                        // Fallback pre-codice: candidatura piu' recente
                        // di quel mittente prima della data email.
                        const candidates = await JobApplication.find({ email: fromEmail })
                            .sort({ createdAt: -1 }).limit(10);
                        application = candidates.find((a) => isPlausibleCandidateReply({
                            application: a, fromEmail, subject, date: parsed.date,
                        })) || null;
                    }
                    if (!application) continue;
                    if (fromEmail !== String(application.email).toLowerCase()) continue;

                    const content = stripQuotedHistory(parsed.text || '');
                    if (!content && !(parsed.attachments || []).length) continue;
                    const { saved: savedAttachments, skipped } = await persistAttachments({
                        application,
                        messageId: parsed.messageId,
                        dedupeSeed: normalizeMessageId(parsed.messageId)
                            || `${fromEmail}|${parsed.date || ''}|${subject}`,
                        parsedAttachments: parsed.attachments,
                    });
                    const attachmentNames = [
                        ...savedAttachments.map((a) => a.fileName),
                        ...skipped,
                    ];

                    const atomic = buildAtomicJobImport({
                        application, fromEmail, subject,
                        content: content || `(Allegati: ${attachmentNames.join(', ')})`,
                        messageId: parsed.messageId,
                        date: parsed.date || new Date(),
                        attachmentNames,
                        attachments: savedAttachments,
                    });
                    const updated = await JobApplication.findOneAndUpdate(
                        atomic.filter, atomic.update, { new: true }
                    );
                    if (!updated) continue;
                    imported += 1;
                    try {
                        await sendJobCandidateReplyNotificationEmail(updated, atomic.content);
                    } catch (notifyError) {
                        console.error('Job candidate reply notification error:', notifyError.message);
                    }
                }
            } finally { lock.release(); }
        } finally { await client.logout().catch(() => {}); }
        return { skipped: false, imported };
    })();

    try { return await syncInFlight; }
    catch (error) {
        console.error('Job email sync error:', error.message);
        return { skipped: false, imported: 0, error: error.message };
    } finally { syncInFlight = null; }
}

module.exports = { syncJobEmails, extractThreadCode, isPlausibleCandidateReply, buildAtomicJobImport, persistAttachments, MAX_ATTACHMENT_SIZE };
