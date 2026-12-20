// Sincronizzazione risposte email cliente -> Dashboard Preventivi.
// Il cliente risponde alla MAIL (niente link/login): la risposta di
// Mattia parte con Reply-To business.matty47ghigo+preventivo-<codice>
// @gmail.com e codice in oggetto. Qui leggiamo la casella business
// via IMAP Gmail con la stessa app password gia' usata per SMTP
// (EMAIL_USER/EMAIL_PASSWORD su Vercel, mai esposta) e agganciamo
// ogni risposta al suo preventivo per codice univoco o threading
// Message-ID/In-Reply-To/References. Dedupe per Message-ID.
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { QuoteRequest } = require('./db');
const { sendQuoteClientReplyNotificationEmail } = require('./email');

const BUSINESS_EMAIL = 'business.matty47ghigo@gmail.com';
const SYNC_THROTTLE_MS = 60 * 1000;
let lastSyncAt = 0;
let syncInFlight = null;

const extractThreadCode = (text) => {
    const match = String(text || '').match(/PREV-[A-Z0-9]{6}/i);
    return match ? match[0].toUpperCase() : null;
};

const stripQuotedHistory = (text) => {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const kept = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (
            /^On .+ wrote:$/.test(trimmed) ||
            /^Il giorno .+ ha scritto:$/.test(trimmed) ||
            /^Il .+ <.+> ha scritto:$/.test(trimmed) ||
            /^-{2,}\s*(Original Message|Messaggio originale)/i.test(trimmed) ||
            /^_{10,}$/.test(trimmed)
        ) break;
        if (trimmed.startsWith('>')) continue;
        kept.push(line);
    }
    return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 8000);
};

const addressText = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(addressText).join(' ');
    return [value.text, ...(value.value || []).map((v) => v.address || '')].filter(Boolean).join(' ');
};

async function syncQuoteEmails({ force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastSyncAt < SYNC_THROTTLE_MS) {
        return { skipped: true, imported: 0 };
    }
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
        lastSyncAt = Date.now();
        const user = process.env.EMAIL_USER || BUSINESS_EMAIL;
        const pass = (process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || '').replace(/\s+/g, '');
        if (!pass) return { skipped: true, imported: 0, error: 'EMAIL_PASSWORD mancante' };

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

                    const messageId = String(parsed.messageId || '').trim();
                    if (messageId) {
                        const already = await QuoteRequest.exists({ inboundMessageIds: messageId });
                        if (already) continue;
                    }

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
                        ].filter(Boolean).map((r) => String(r).trim());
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

                    quote.messages.push({
                        sender: 'client',
                        authorName: quote.name,
                        content,
                        emailMessageId: messageId,
                        date: parsed.date || new Date(),
                    });
                    if (messageId) quote.inboundMessageIds.push(messageId);
                    quote.status = 'new';
                    quote.unreadClientMessages = (quote.unreadClientMessages || 0) + 1;
                    quote.lastClientReplyAt = parsed.date || new Date();
                    quote.lastMessageAt = parsed.date || new Date();
                    quote.updatedAt = new Date();
                    await quote.save();
                    imported += 1;

                    // Notifica email a Mattia (badge dashboard a parte).
                    try {
                        await sendQuoteClientReplyNotificationEmail(quote, content);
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
        return { skipped: false, imported };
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

module.exports = { syncQuoteEmails, extractThreadCode, stripQuotedHistory };
