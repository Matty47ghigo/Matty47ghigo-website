// Sincronizzazione risposte email cliente -> Dashboard Preventivi.
// Il cliente risponde alla MAIL (niente link/login): la risposta di
// Mattia parte con Reply-To business.matty47ghigo+preventivo-<codice>
// @gmail.com e codice in oggetto. Qui leggiamo la casella business
// via IMAP Gmail con la stessa app password gia' usata per SMTP
// (EMAIL_USER/EMAIL_PASSWORD su Vercel, mai esposta) e agganciamo
// ogni risposta al suo preventivo per codice univoco o threading
// Message-ID/In-Reply-To/References.
//
// Deduplica robusta e idempotente anche tra istanze serverless
// concorrenti: l'import e' un unico findOneAndUpdate atomico che
// riesce solo se Message-ID normalizzato e hash
// mittente+data+testo pulito non sono gia' presenti su quel
// preventivo. Le citazioni storiche vengono rimosse prima.
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { QuoteRequest } = require('./db');
const { sendQuoteClientReplyNotificationEmail } = require('./email');
const {
    normalizeMessageId,
    messageIdVariants,
    stripQuotedHistory,
    buildDedupeKeys,
    cleanQuoteMessages,
    buildAtomicImport,
} = require('./quoteEmailUtils');

const BUSINESS_EMAIL = 'business.matty47ghigo@gmail.com';
const SYNC_THROTTLE_MS = 60 * 1000;
let lastSyncAt = 0;
let syncInFlight = null;

const extractThreadCode = (text) => {
    const match = String(text || '').match(/PREV-[A-Z0-9]{6}/i);
    return match ? match[0].toUpperCase() : null;
};

const addressText = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(addressText).join(' ');
    return [value.text, ...(value.value || []).map((v) => v.address || '')].filter(Boolean).join(' ');
};

// Pulizia una tantum/idempotente dei doppioni gia' importati e
// delle citazioni rimaste nei messaggi cliente via email. Non
// tocca descrizione iniziale, messaggi staff o messaggi unici.
async function cleanupExistingQuoteMessages() {
    let removed = 0;
    const quotes = await QuoteRequest.find({
        'messages.emailMessageId': { $exists: true, $ne: '' },
    }).limit(500);

    for (const quote of quotes) {
        const cleaned = cleanQuoteMessages(quote.messages, quote._id);
        const inboundMessageIds = [...new Set(
            (quote.inboundMessageIds || []).map(normalizeMessageId).filter(Boolean)
        )];
        const inboundDedupeKeys = new Set(quote.inboundDedupeKeys || []);
        for (const message of cleaned.messages) {
            if (message.sender !== 'client' || !message.emailMessageId) continue;
            buildDedupeKeys({
                quoteId: quote._id,
                authorName: message.authorName,
                date: message.date,
                content: message.content,
                messageId: message.emailMessageId,
            }).forEach((key) => inboundDedupeKeys.add(key));
            if (!inboundMessageIds.includes(message.emailMessageId)) {
                inboundMessageIds.push(message.emailMessageId);
            }
        }
        const nextKeys = [...inboundDedupeKeys];
        const idsChanged = JSON.stringify(inboundMessageIds) !== JSON.stringify(quote.inboundMessageIds || []);
        const keysChanged = JSON.stringify(nextKeys) !== JSON.stringify(quote.inboundDedupeKeys || []);
        if (!cleaned.changed && !idsChanged && !keysChanged) continue;

        // Update condizionato alla versione letta: se un'altra
        // istanza ha gia' pulito/importato, non sovrascriviamo.
        const updated = await QuoteRequest.findOneAndUpdate(
            { _id: quote._id, __v: quote.__v },
            {
                $set: {
                    messages: cleaned.messages,
                    inboundMessageIds,
                    inboundDedupeKeys: nextKeys,
                    unreadClientMessages: Math.max(0, (quote.unreadClientMessages || 0) - cleaned.removed),
                    updatedAt: new Date(),
                },
                $inc: { __v: 1 },
            },
            { new: true }
        );
        if (updated) removed += cleaned.removed;
    }
    return removed;
}

async function syncQuoteEmails({ force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastSyncAt < SYNC_THROTTLE_MS) {
        return { skipped: true, imported: 0 };
    }
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
        lastSyncAt = Date.now();
        const cleanedDuplicates = await cleanupExistingQuoteMessages().catch((error) => {
            console.error('Quote cleanup error:', error.message);
            return 0;
        });
        const user = process.env.EMAIL_USER || BUSINESS_EMAIL;
        const pass = (process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || '').replace(/\s+/g, '');
        if (!pass) return { skipped: true, imported: 0, cleanedDuplicates, error: 'EMAIL_PASSWORD mancante' };

        const client = new ImapFlow({
            host: 'imap.gmail.com',
            port: 993,
            secure: true,
            auth: { user, pass },
            logger: false,
        });

        let imported = 0;
        try {
            await client.connect();
            const lock = await client.getMailboxLock('INBOX');
            try {
                // Ultimi 30 giorni: abbastanza per le conversazioni
                // preventivo, senza rileggere tutta la casella.
                const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
                const uids = await client.search({ since }, { uid: true });
                const recent = (uids || []).slice(-200);
                for (const uid of recent) {
                    const message = await client.fetchOne(uid, { source: true }, { uid: true });
                    if (!message?.source) continue;
                    const parsed = await simpleParser(message.source);
                    const from = addressText(parsed.from).toLowerCase();
                    const subject = String(parsed.subject || '');
                    // Ignora le nostre stesse email/notifiche: niente loop.
                    if (from.includes(BUSINESS_EMAIL)) continue;
                    if (/nuova risposta preventivo|nuovo preventivo da/i.test(subject)) continue;

                    const messageId = normalizeMessageId(parsed.messageId);
                    const haystack = [
                        addressText(parsed.to),
                        addressText(parsed.cc),
                        subject,
                        parsed.headers?.get?.('x-preventivo-codice') || '',
                    ].join(' ');
                    let quote = null;
                    const code = extractThreadCode(haystack);
                    if (code) quote = await QuoteRequest.findOne({ threadCode: code });
                    if (!quote) {
                        const refs = [
                            parsed.inReplyTo,
                            ...(Array.isArray(parsed.references) ? parsed.references : [parsed.references]),
                        ].filter(Boolean).flatMap(messageIdVariants);
                        if (refs.length) {
                            quote = await QuoteRequest.findOne({
                                $or: [
                                    { outboundMessageIds: { $in: refs } },
                                    { inboundMessageIds: { $in: refs } },
                                ],
                            });
                        }
                    }
                    if (!quote) continue;

                    // Sicurezza: la risposta deve arrivare dall'email
                    // del cliente di quel preventivo.
                    const fromEmail = (parsed.from?.value?.[0]?.address || '').toLowerCase();
                    if (fromEmail && fromEmail !== String(quote.email).toLowerCase()) continue;

                    const content = stripQuotedHistory(parsed.text || '');
                    if (!content) continue;

                    // Import atomico: se la stessa risposta e' gia'
                    // stata importata (sync ripetuta o concorrente),
                    // il filtro non matcha e non nasce alcun doppione,
                    // ne' badge/notifica doppi.
                    const atomic = buildAtomicImport({
                        quote,
                        fromEmail,
                        content,
                        messageId,
                        date: parsed.date || new Date(),
                    });
                    const updatedQuote = await QuoteRequest.findOneAndUpdate(
                        atomic.filter,
                        atomic.update,
                        { new: true }
                    );
                    if (!updatedQuote) continue;
                    imported += 1;

                    // Notifica email a Mattia (badge dashboard a parte).
                    try {
                        await sendQuoteClientReplyNotificationEmail(updatedQuote, atomic.content);
                    } catch (notifyError) {
                        console.error('Quote client reply notification error:', notifyError.message);
                    }
                }
            } finally {
                lock.release();
            }
        } finally {
            await client.logout().catch(() => {});
        }
        return { skipped: false, imported, cleanedDuplicates };
    })();

    try {
        return await syncInFlight;
    } catch (error) {
        console.error('Quote email sync error:', error.message);
        return { skipped: false, imported: 0, error: error.message };
    } finally {
        syncInFlight = null;
    }
}

module.exports = { syncQuoteEmails, extractThreadCode, stripQuotedHistory, cleanupExistingQuoteMessages };
