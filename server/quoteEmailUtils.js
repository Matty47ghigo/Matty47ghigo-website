// Helper puri per risposte email preventivo: pulizia citazioni e
// chiavi di deduplica. Separati da DB/IMAP cosi' sono testabili.
const crypto = require('crypto');

const normalizeMessageId = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const bracketed = raw.match(/<([^<>\s]+)>/);
    const id = (bracketed ? bracketed[1] : raw.replace(/^<|>$/g, '')).trim().toLowerCase();
    return id ? `<${id}>` : '';
};

const messageIdVariants = (value) => {
    const normalized = normalizeMessageId(value);
    if (!normalized) return [];
    return [...new Set([String(value || '').trim(), normalized, normalized.slice(1, -1)])].filter(Boolean);
};

const isQuoteHeaderStart = (line) => /^(il giorno|il|on|le|am|den|op|el|em|dnia)\b/i.test(line);

const isQuoteHeader = (text) => {
    const joined = String(text || '').replace(/\s+/g, ' ').trim();
    if (!isQuoteHeaderStart(joined)) return false;
    if (!/(ha scritto|wrote|a écrit|schrieb|skrev|schreef|escribió|escreveu|napisał\(a\))\s*:\s*$/i.test(joined)) return false;
    // Deve sembrare davvero un'intestazione email (data, anno o
    // indirizzo), non una frase normale del cliente.
    return /(@|\b\d{1,2}[:.]\d{2}\b|\b20\d{2}\b)/.test(joined);
};

const stripQuotedHistory = (text) => {
    const lines = String(text || '')
        .replace(/\r\n?/g, '\n')
        .replace(/\u00a0/g, ' ')
        .split('\n');
    const kept = [];

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();

        // Intestazione citazione anche spezzata su piu' righe, es.
        // "Il giorno dom 20 dic 2026 alle 16:22 Matty <"
        // "business...@gmail.com" / "> ha scritto:"
        if (isQuoteHeaderStart(trimmed)) {
            let joined = trimmed;
            let matched = isQuoteHeader(joined);
            for (let j = i + 1; !matched && j < Math.min(lines.length, i + 5); j += 1) {
                joined = `${joined} ${lines[j].trim()}`;
                if (joined.length > 600) break;
                matched = isQuoteHeader(joined);
            }
            if (matched) break;
        }

        if (
            /^-{2,}\s*(original message|messaggio originale|forwarded message|messaggio inoltrato)/i.test(trimmed) ||
            /^(begin forwarded message|inizio messaggio inoltrato)/i.test(trimmed) ||
            /^_{10,}$/.test(trimmed) ||
            /^--\s*$/.test(trimmed) ||
            /^(inviato da|inviato dal mio|sent from|sent from my|get outlook|scarica outlook)\b/i.test(trimmed)
        ) break;

        // Righe citate con > (o | di alcuni client): via, ma il
        // testo nuovo eventualmente sotto la citazione resta.
        if (/^[>|]/.test(trimmed)) continue;

        kept.push(line.replace(/[ \t]+$/g, ''));
    }

    return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 8000);
};

const normalizedContent = (content) => stripQuotedHistory(content)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const dateSeconds = (date) => {
    const time = new Date(date || Date.now()).getTime();
    return Number.isFinite(time) ? Math.floor(time / 1000) : 0;
};

const buildDedupeKeys = ({ quoteId, fromEmail, authorName, date, content, messageId }) => {
    const keys = [];
    const normalizedId = normalizeMessageId(messageId);
    if (normalizedId) keys.push(`mid:${normalizedId}`);
    const sender = String(fromEmail || authorName || '').trim().toLowerCase();
    const hash = crypto.createHash('sha256')
        .update([String(quoteId || ''), sender, dateSeconds(date), normalizedContent(content)].join('|'))
        .digest('hex');
    keys.push(`hash:${hash}`);
    return [...new Set(keys)];
};

// Pulisce i messaggi gia' importati: solo risposte cliente arrivate
// via email (emailMessageId presente). La descrizione iniziale dal
// modulo non viene toccata. Rimuove doppioni con stesso Message-ID
// normalizzato oppure stesso mittente+data+testo pulito.
const cleanQuoteMessages = (messages, quoteId) => {
    const seen = new Set();
    const cleaned = [];
    let removed = 0;
    let changed = false;

    for (const rawMessage of messages || []) {
        const message = rawMessage?.toObject ? rawMessage.toObject() : { ...rawMessage };
        const isImportedClient = message.sender === 'client' && Boolean(String(message.emailMessageId || '').trim());
        if (!isImportedClient) {
            cleaned.push(message);
            continue;
        }

        const content = stripQuotedHistory(message.content || '');
        const normalizedId = normalizeMessageId(message.emailMessageId);
        const keys = buildDedupeKeys({
            quoteId,
            authorName: message.authorName,
            date: message.date,
            content,
            messageId: normalizedId,
        });
        if (keys.some((key) => seen.has(key))) {
            removed += 1;
            changed = true;
            continue;
        }
        keys.forEach((key) => seen.add(key));

        const next = {
            ...message,
            content,
            emailMessageId: normalizedId,
            dedupeKey: keys[0],
        };
        if (next.content !== message.content || next.emailMessageId !== message.emailMessageId || next.dedupeKey !== message.dedupeKey) {
            changed = true;
        }
        cleaned.push(next);
    }

    return { messages: cleaned, removed, changed };
};

const buildAtomicImport = ({ quote, fromEmail, content, messageId, date }) => {
    const normalizedId = normalizeMessageId(messageId);
    const cleanContent = stripQuotedHistory(content);
    const keys = buildDedupeKeys({
        quoteId: quote._id,
        fromEmail,
        authorName: quote.name,
        date,
        content: cleanContent,
        messageId: normalizedId,
    });
    const variants = messageIdVariants(messageId);
    const filter = {
        _id: quote._id,
        inboundDedupeKeys: { $nin: keys },
        'messages.dedupeKey': { $nin: keys },
    };
    if (variants.length) {
        filter.inboundMessageIds = { $nin: variants };
        filter['messages.emailMessageId'] = { $nin: variants };
    }

    const addToSet = { inboundDedupeKeys: { $each: keys } };
    if (normalizedId) addToSet.inboundMessageIds = normalizedId;

    const update = {
        $push: {
            messages: {
                sender: 'client',
                authorName: quote.name,
                content: cleanContent,
                emailMessageId: normalizedId,
                dedupeKey: keys[0],
                date: date || new Date(),
            },
        },
        $addToSet: addToSet,
        $set: {
            status: 'new',
            lastClientReplyAt: date || new Date(),
            lastMessageAt: date || new Date(),
            updatedAt: new Date(),
        },
        $inc: { unreadClientMessages: 1 },
    };

    return { filter, update, keys, normalizedId, content: cleanContent };
};

module.exports = {
    normalizeMessageId,
    messageIdVariants,
    stripQuotedHistory,
    buildDedupeKeys,
    cleanQuoteMessages,
    buildAtomicImport,
};
