// Preventivi: modulo pubblico senza login + gestione in dashboard.
// Il cliente compila /preventivo; Mattia riceve notifica email
// immediata e badge in dashboard, legge e risponde da
// Dashboard -> Preventivi (la risposta parte via email al cliente).
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { QuoteRequest } = require('./db');
const { verifyToken, isAdmin, requirePermission } = require('./authMiddleware');
const { sendQuoteNotificationEmail, sendQuoteReplyEmail } = require('./email');
const { syncQuoteEmails } = require('./quoteEmailSync');
const { logActivity } = require('./activityLog');

const router = express.Router();
const {
    PROJECT_TYPES,
    IDENTITAI_CHECK_VALUE,
    IDENTITAI_CHECK_LABEL,
    isIdentitaiCheckExpired,
} = require('./quoteProjectTypes');
const BUDGETS = ['', 'Fino a 300€', '300–800€', '800–2.000€', 'Oltre 2.000€', 'Da definire'];
const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const hashIp = (req) => crypto
    .createHash('sha256')
    .update(String(req.ip || req.headers['x-forwarded-for'] || 'unknown'))
    .digest('hex');

const serializeQuote = (quote) => {
    const obj = quote.toObject ? quote.toObject() : { ...quote };
    delete obj.ipHash;
    delete obj.notificationEmailError;
    delete obj.outboundMessageIds;
    delete obj.inboundMessageIds;
    delete obj.inboundDedupeKeys;
    return obj;
};

// Codice conversazione univoco, es. PREV-K7QX2M.
const generateThreadCode = async () => {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 10; attempt += 1) {
        let suffix = '';
        for (let i = 0; i < 6; i += 1) suffix += alphabet[crypto.randomInt(alphabet.length)];
        const code = `PREV-${suffix}`;
        if (!(await QuoteRequest.exists({ threadCode: code }))) return code;
    }
    return `PREV-${Date.now().toString(36).toUpperCase().slice(-6)}`;
};

const ensureThreadCode = async (quote) => {
    if (!quote.threadCode) {
        quote.threadCode = await generateThreadCode();
        await quote.save();
    }
    return quote.threadCode;
};

// --- Modulo pubblico (nessun login) ---
router.post('/quotes', async (req, res) => {
    try {
        const body = req.body || {};
        // Honeypot: campo invisibile che solo i bot compilano.
        // Risposta finta di successo, nessuna richiesta salvata.
        if (clean(body.website, 200)) {
            return res.status(201).json({ message: 'Richiesta inviata. Ti risponderemo via email.' });
        }

        const name = clean(body.name, 100);
        const email = clean(body.email, 254).toLowerCase();
        const phone = clean(body.phone, 40);
        const projectType = PROJECT_TYPES.includes(body.projectType) ? body.projectType : 'sito-web';
        if (projectType === IDENTITAI_CHECK_VALUE && isIdentitaiCheckExpired()) {
            return res.status(400).json({ message: 'Il check profilo Instagram della collaborazione IdentitAI era valido solo fino al 30 aprile 2027. Scegli un altro tipo di progetto.' });
        }
        const description = clean(body.description, 4000);
        const budget = BUDGETS.includes(body.budget) ? body.budget : clean(body.budget, 80);

        if (name.length < 2) return res.status(400).json({ message: 'Inserisci il tuo nome.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
            return res.status(400).json({ message: 'Inserisci un indirizzo email valido: ti risponderemo lì.' });
        }
        if (phone && !/^[+0-9][0-9\s().-]{5,39}$/.test(phone)) {
            return res.status(400).json({ message: 'Il numero di telefono non sembra valido.' });
        }
        if (description.length < 10) {
            return res.status(400).json({ message: 'Raccontaci il progetto in almeno qualche parola (minimo 10 caratteri).' });
        }
        if (body.privacyConsent !== true) {
            return res.status(400).json({ message: 'Per inviare la richiesta devi accettare il trattamento dei dati per essere ricontattato.' });
        }

        // Rate limit antispam: max 5 richieste/ora per IP e
        // max 3/ora per email.
        const ipHash = hashIp(req);
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const [byIp, byEmail] = await Promise.all([
            QuoteRequest.countDocuments({ ipHash, createdAt: { $gte: hourAgo } }),
            QuoteRequest.countDocuments({ email, createdAt: { $gte: hourAgo } }),
        ]);
        if (byIp >= 5 || byEmail >= 3) {
            return res.status(429).json({ message: 'Hai inviato troppe richieste in poco tempo. Riprova tra un po\'.' });
        }

        const quote = await QuoteRequest.create({
            name,
            email,
            phone,
            projectType,
            description,
            budget,
            status: 'new',
            threadCode: await generateThreadCode(),
            messages: [{ sender: 'client', authorName: name, content: description, date: new Date() }],
            ipHash,
            lastMessageAt: new Date(),
        });

        logActivity({ category: 'preventivi', type: 'quote_received', description: `Nuovo preventivo ricevuto da ${name} (${projectType === IDENTITAI_CHECK_VALUE ? IDENTITAI_CHECK_LABEL : projectType})`, actorName: name, actorEmail: email, meta: { projectType } });
        // Notifica immediata a Mattia su mattiaghigo60@gmail.com
        // (mittente business; import risposte dalla casella business invariato).
        // Se l'email fallisce la richiesta resta comunque salvata e
        // visibile in dashboard col badge: non perdiamo il preventivo.
        try {
            await sendQuoteNotificationEmail(quote);
            quote.notificationEmailSent = true;
            await quote.save();
        } catch (emailError) {
            console.error('Quote notification email error:', emailError.message);
            quote.notificationEmailError = String(emailError.message || 'invio fallito').slice(0, 300);
            await quote.save().catch(() => {});
        }

        return res.status(201).json({
            message: 'Richiesta inviata. Ti risponderemo via email il prima possibile.',
            id: quote._id,
        });
    } catch (error) {
        console.error('Quote create error:', error);
        return res.status(500).json({ message: 'Invio non riuscito. Riprova tra qualche minuto.' });
    }
});

// --- Dashboard: badge nuovi preventivi ---
router.get('/admin/quotes/unread-count', verifyToken, requirePermission('quotes.view'), async (req, res) => {
    try {
        // Controlla la casella business (throttle 60s) cosi' il badge
        // si aggiorna con le risposte email dei clienti.
        await syncQuoteEmails().catch(() => {});
        const newCount = await QuoteRequest.countDocuments({ status: 'new' });
        return res.json({ newCount });
    } catch (error) {
        console.error('Quotes unread count error:', error);
        return res.status(500).json({ message: 'Errore caricamento preventivi' });
    }
});

// --- Dashboard: elenco preventivi ---
router.post('/admin/quotes/sync-email', verifyToken, requirePermission('quotes.view'), async (req, res) => {
    try {
        const result = await syncQuoteEmails({ force: true });
        if (result.error) {
            return res.status(502).json({ message: 'Sincronizzazione email non riuscita. Controlla che IMAP Gmail sia attivo per la casella business.', ...result });
        }
        return res.json({ message: result.imported ? `${result.imported} nuove risposte importate.` : 'Nessuna nuova risposta email.', ...result });
    } catch (error) {
        console.error('Quotes sync error:', error);
        return res.status(500).json({ message: 'Errore sincronizzazione email' });
    }
});

router.get('/admin/quotes', verifyToken, requirePermission('quotes.view'), async (req, res) => {
    try {
        await syncQuoteEmails().catch(() => {});
        const quotes = await QuoteRequest.find()
            .sort({ createdAt: -1 })
            .limit(200)
            .lean();
        const counts = { new: 0, read: 0, replied: 0 };
        for (const q of quotes) if (counts[q.status] !== undefined) counts[q.status] += 1;
        return res.json({ quotes: quotes.map(serializeQuote), counts });
    } catch (error) {
        console.error('Quotes list error:', error);
        return res.status(500).json({ message: 'Errore caricamento preventivi' });
    }
});

// --- Dashboard: dettaglio (aprirlo segna Letto) ---
router.get('/admin/quotes/:id', verifyToken, requirePermission('quotes.view'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Preventivo non trovato' });
        await syncQuoteEmails().catch(() => {});
        const quote = await QuoteRequest.findById(req.params.id);
        if (!quote) return res.status(404).json({ message: 'Preventivo non trovato' });
        if (quote.status === 'new' || quote.unreadClientMessages > 0) {
            quote.status = 'read';
            quote.readAt = new Date();
            quote.unreadClientMessages = 0;
            quote.updatedAt = new Date();
            await quote.save();
        }
        return res.json({ quote: serializeQuote(quote) });
    } catch (error) {
        console.error('Quote detail error:', error);
        return res.status(500).json({ message: 'Errore caricamento preventivo' });
    }
});

// --- Dashboard: risposta diretta al cliente via email ---
router.post('/admin/quotes/:id/reply', verifyToken, requirePermission('quotes.reply'), async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Preventivo non trovato' });
        const content = clean(req.body?.content, 8000);
        if (!content) return res.status(400).json({ message: 'Scrivi la risposta prima di inviarla.' });
        const quote = await QuoteRequest.findById(req.params.id);
        if (!quote) return res.status(404).json({ message: 'Preventivo non trovato' });

        await ensureThreadCode(quote);
        const messageId = `<preventivo-${quote.threadCode.toLowerCase()}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}@matty47ghigo-studios.it>`;
        // Prima l'email: se fallisce non segniamo Risposto e Mattia
        // puo' riprovare senza doppioni in cronologia.
        try {
            await sendQuoteReplyEmail(quote, content, messageId);
        } catch (emailError) {
            console.error('Quote reply email error:', emailError.message);
            return res.status(502).json({ message: 'Email al cliente non inviata. Controlla la connessione email e riprova: la risposta non è stata salvata.' });
        }

        const authorName = [req.user?.name, req.user?.surname].filter(Boolean).join(' ') || 'Matty47ghigo Studios';
        quote.messages.push({
            sender: 'staff',
            authorId: req.userId,
            authorName,
            content,
            emailMessageId: messageId,
            date: new Date(),
        });
        quote.outboundMessageIds.push(messageId);
        quote.unreadClientMessages = 0;
        quote.status = 'replied';
        quote.repliedAt = new Date();
        quote.lastMessageAt = new Date();
        quote.updatedAt = new Date();
        await quote.save();
        logActivity({ category: 'preventivi', type: 'quote_reply', description: `Risposta inviata al preventivo di ${quote.name}`, actor: req.user, meta: { projectType: quote.projectType } });
        return res.json({ message: 'Risposta inviata al cliente via email.', quote: serializeQuote(quote) });
    } catch (error) {
        console.error('Quote reply error:', error);
        return res.status(500).json({ message: 'Errore invio risposta' });
    }
});

// --- Dashboard: elimina (solo proprietario, es. spam/test) ---
router.delete('/admin/quotes/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Preventivo non trovato' });
        const deleted = await QuoteRequest.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ message: 'Preventivo non trovato' });
        return res.json({ message: 'Preventivo eliminato.' });
    } catch (error) {
        console.error('Quote delete error:', error);
        return res.status(500).json({ message: 'Errore eliminazione preventivo' });
    }
});

module.exports = router;
