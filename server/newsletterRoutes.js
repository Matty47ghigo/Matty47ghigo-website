const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { Newsletter, NewsletterPost } = require('./db');
const { verifyToken, requirePermission } = require('./authMiddleware');
const {
    sendNewsletterVerificationEmail,
    sendNewsletterWelcomeEmail,
    sendNewsletterPostEmail
} = require('./email');
const { giftCodeFor, giftLabelFor, clampGiftHours, CONSULTATION_GIFTS } = require('./utils/consultationGifts');

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;
const RESEND_MAX_PER_WINDOW = 5;
const MAX_CODE_ATTEMPTS = 5;

const hashValue = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function giftDetails(subscriber) {
    const gift = subscriber.gift === 'gratis' ? 'gratis' : 'sconto30';
    const giftHours = clampGiftHours(subscriber.giftHours);
    const giftCode = gift === 'gratis'
        ? giftCodeFor(subscriber.giftProduct, giftHours)
        : 'SCONTO30';
    const giftLabel = gift === 'gratis' ? giftLabelFor(subscriber.giftProduct, giftHours) : '';
    return { gift, giftHours, giftCode, giftLabel };
}

function checkResendRateLimit(subscriber, now = new Date()) {
    const lastSent = subscriber.verificationLastSentAt
        ? new Date(subscriber.verificationLastSentAt).getTime()
        : 0;
    if (lastSent && now.getTime() - lastSent < RESEND_COOLDOWN_MS) {
        const seconds = Math.ceil((RESEND_COOLDOWN_MS - (now.getTime() - lastSent)) / 1000);
        return `Codice già inviato da poco. Riprova tra ${seconds} secondi.`;
    }
    const windowStart = subscriber.verificationSendWindowStartedAt
        ? new Date(subscriber.verificationSendWindowStartedAt).getTime()
        : 0;
    if (windowStart && now.getTime() - windowStart < RESEND_WINDOW_MS
        && (subscriber.verificationSendCount || 0) >= RESEND_MAX_PER_WINDOW) {
        return 'Hai raggiunto il limite di invii del codice per oggi. Riprova domani.';
    }
    return null;
}

async function issueAndSendVerification(subscriber, { enforceRateLimit = true } = {}) {
    const now = new Date();
    if (enforceRateLimit) {
        const rateLimitMessage = checkResendRateLimit(subscriber, now);
        if (rateLimitMessage) {
            const error = new Error(rateLimitMessage);
            error.statusCode = 429;
            throw error;
        }
    }

    const token = crypto.randomBytes(32).toString('hex');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const windowStart = subscriber.verificationSendWindowStartedAt
        ? new Date(subscriber.verificationSendWindowStartedAt).getTime()
        : 0;
    const sameWindow = windowStart && now.getTime() - windowStart < RESEND_WINDOW_MS;

    subscriber.verificationToken = undefined;
    subscriber.verificationTokenHash = hashValue(token);
    subscriber.verificationCodeHash = hashValue(code);
    subscriber.verificationExpiresAt = new Date(now.getTime() + VERIFICATION_TTL_MS);
    subscriber.verificationAttempts = 0;
    subscriber.verificationLastSentAt = now;
    subscriber.verificationSendWindowStartedAt = sameWindow ? subscriber.verificationSendWindowStartedAt : now;
    subscriber.verificationSendCount = sameWindow ? (subscriber.verificationSendCount || 0) + 1 : 1;
    await subscriber.save();

    const { gift, giftCode, giftLabel } = giftDetails(subscriber);
    await sendNewsletterVerificationEmail(subscriber.email, token, gift, giftCode, giftLabel, code);
}

async function completeVerification(subscriber, res) {
    subscriber.isVerified = true;
    subscriber.verifiedAt = new Date();
    subscriber.verificationToken = undefined;
    subscriber.verificationTokenHash = undefined;
    subscriber.verificationCodeHash = undefined;
    subscriber.verificationExpiresAt = undefined;
    subscriber.verificationAttempts = 0;
    if (subscriber.gift === 'gratis') {
        subscriber.giftHours = clampGiftHours(subscriber.giftHours);
        subscriber.giftCode = giftCodeFor(subscriber.giftProduct, subscriber.giftHours);
    }
    await subscriber.save();

    const { gift, giftHours, giftCode, giftLabel } = giftDetails(subscriber);
    await sendNewsletterWelcomeEmail(subscriber.email, gift, giftCode, giftLabel);
    return res.json({
        message: 'Iscrizione confermata! Controlla la tua email per il codice sconto, anche in Spam e Promozioni: se è lì, segna «Non è spam».',
        gift,
        giftCode,
        giftProduct: subscriber.giftProduct || 'consulenza-sviluppo',
        giftHours
    });
}

function isExpired(subscriber) {
    return subscriber.verificationExpiresAt
        && new Date(subscriber.verificationExpiresAt).getTime() < Date.now();
}

// @route   POST api/newsletter/subscribe
// @desc    Subscribe an email and send verification code/link
router.post('/subscribe', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const { gift, giftProduct, giftHours } = req.body;
        if (!email) return res.status(400).json({ message: 'Email richiesta' });
        const chosenGift = gift === 'gratis' ? 'gratis' : 'sconto30';
        const chosenProduct = Object.prototype.hasOwnProperty.call(CONSULTATION_GIFTS, giftProduct) ? giftProduct : 'consulenza-sviluppo';
        const chosenHours = clampGiftHours(giftHours);
        const chosenGiftCode = chosenGift === 'gratis' ? giftCodeFor(chosenProduct, chosenHours) : 'SCONTO30';

        let subscriber = await Newsletter.findOne({ email });
        if (subscriber?.isVerified) {
            return res.status(400).json({ message: 'Sei già iscritto alla newsletter!' });
        }
        if (!subscriber) {
            subscriber = await Newsletter.create({
                email,
                gift: chosenGift,
                giftProduct: chosenProduct,
                giftHours: chosenHours,
                giftCode: chosenGiftCode
            });
        } else {
            subscriber.gift = chosenGift;
            subscriber.giftProduct = chosenProduct;
            subscriber.giftHours = chosenHours;
            subscriber.giftCode = chosenGiftCode;
        }
        await issueAndSendVerification(subscriber);
        return res.status(201).json({ message: 'Ti abbiamo inviato un codice e un link di verifica. Controlla anche Spam e Promozioni: il mittente è Gmail/Google, non un dominio ufficiale. Se la trovi lì, segna «Non è spam».' });
    } catch (error) {
        console.error('Newsletter subscribe error:', error);
        res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Errore durante l\'iscrizione' });
    }
});

// @route   GET api/newsletter/verify
// @desc    Verify newsletter subscription from email link
router.get('/verify', async (req, res) => {
    const token = String(req.query.token || '');
    try {
        if (!token) return res.status(400).json({ message: 'Token di verifica mancante.' });
        let subscriber = await Newsletter.findOne({ verificationTokenHash: hashValue(token) });
        // Vecchi link già inviati prima dell'hash: accettati una sola volta.
        if (!subscriber) subscriber = await Newsletter.findOne({ verificationToken: token });
        if (!subscriber || subscriber.isVerified) {
            return res.status(400).json({ message: 'Link non valido, già usato o scaduto.' });
        }
        if (isExpired(subscriber)) {
            return res.status(400).json({ message: 'Link scaduto. Richiedi un nuovo codice di verifica.' });
        }
        return completeVerification(subscriber, res);
    } catch (error) {
        console.error('Newsletter verify error:', error);
        res.status(500).json({ message: 'Errore durante la verifica' });
    }
});

// @route   POST api/newsletter/verify-code
// @desc    Verify newsletter subscription with the 6-digit email code
router.post('/verify-code', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const code = String(req.body.code || '').trim();
        if (!email || !/^\d{6}$/.test(code)) {
            return res.status(400).json({ message: 'Inserisci email e codice di verifica di 6 cifre.' });
        }
        const subscriber = await Newsletter.findOne({ email });
        if (!subscriber || subscriber.isVerified || !subscriber.verificationCodeHash) {
            return res.status(400).json({ message: 'Codice non valido, già usato o email già verificata.' });
        }
        if (isExpired(subscriber)) {
            return res.status(400).json({ message: 'Codice scaduto. Richiedi un nuovo codice di verifica.' });
        }
        if ((subscriber.verificationAttempts || 0) >= MAX_CODE_ATTEMPTS) {
            return res.status(429).json({ message: 'Troppi tentativi. Richiedi un nuovo codice di verifica.' });
        }
        const expected = Buffer.from(subscriber.verificationCodeHash);
        const actual = Buffer.from(hashValue(code));
        if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
            subscriber.verificationAttempts = (subscriber.verificationAttempts || 0) + 1;
            if (subscriber.verificationAttempts >= MAX_CODE_ATTEMPTS) {
                subscriber.verificationCodeHash = undefined;
                subscriber.verificationTokenHash = undefined;
                subscriber.verificationToken = undefined;
                subscriber.verificationExpiresAt = undefined;
            }
            await subscriber.save();
            return res.status(400).json({ message: 'Codice di verifica non corretto.' });
        }
        return completeVerification(subscriber, res);
    } catch (error) {
        console.error('Newsletter verify-code error:', error);
        res.status(500).json({ message: 'Errore durante la verifica' });
    }
});

// --- ADMIN ROUTES ---

router.get('/subscribers', verifyToken, requirePermission('newsletter.view'), async (req, res) => {
    try {
        const subscribers = await Newsletter.find()
            .select('-verificationToken -verificationTokenHash -verificationCodeHash')
            .sort({ subscribedAt: -1 });
        res.json(subscribers);
    } catch (error) {
        res.status(500).json({ message: 'Errore caricamento iscritti' });
    }
});

// Solo iscritti NON verificati: ai verificati il codice non si reinvia.
router.post('/subscribers/:id/resend-verification', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        const subscriber = await Newsletter.findById(req.params.id);
        if (!subscriber) return res.status(404).json({ message: 'Iscritto non trovato' });
        if (subscriber.isVerified) {
            return res.status(400).json({ message: 'Questo iscritto è già verificato: il codice di verifica si invia solo a chi non ha ancora verificato.' });
        }
        await issueAndSendVerification(subscriber);
        res.json({ message: `Codice di verifica inviato a ${subscriber.email}.` });
    } catch (error) {
        console.error('Newsletter resend verification error:', error);
        res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : 'Errore invio codice di verifica' });
    }
});

router.post('/subscribers/resend-verification-unverified', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        const unverified = await Newsletter.find({ isVerified: { $ne: true } });
        let sent = 0;
        let skipped = 0;
        for (const subscriber of unverified) {
            try {
                await issueAndSendVerification(subscriber);
                sent += 1;
            } catch (error) {
                skipped += 1;
            }
        }
        res.json({ message: `Codice di verifica inviato a ${sent} iscritti non verificati${skipped ? `, ${skipped} saltati per limite invii o errore` : ''}.`, sent, skipped });
    } catch (error) {
        console.error('Newsletter bulk resend verification error:', error);
        res.status(500).json({ message: 'Errore invio codici di verifica' });
    }
});

router.post('/posts', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    const { title, content } = req.body;
    try {
        const post = await NewsletterPost.create({ title, content });
        res.json(post);
    } catch (error) {
        res.status(500).json({ message: 'Errore salvataggio post' });
    }
});

router.get('/posts', async (req, res) => {
    try {
        const posts = await NewsletterPost.find().sort({ createdAt: -1 });
        res.json(posts);
    } catch (error) {
        res.status(500).json({ message: 'Errore caricamento post' });
    }
});

// Invio newsletter solo agli iscritti verificati.
router.post('/posts/:id/send', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        const post = await NewsletterPost.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post non trovato' });
        const subscribers = await Newsletter.find({ isVerified: true });
        await Promise.all(subscribers.map(s => sendNewsletterPostEmail(s.email, post.title, post.content)));
        post.status = 'sent';
        post.sentAt = new Date();
        await post.save();
        res.json({ message: `Newsletter inviata con successo a ${subscribers.length} iscritti verificati!` });
    } catch (error) {
        console.error('Newsletter broadcast error:', error);
        res.status(500).json({ message: 'Errore durante l\'invio della newsletter' });
    }
});

router.delete('/posts/:id', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        await NewsletterPost.findByIdAndDelete(req.params.id);
        res.json({ message: 'Post eliminato' });
    } catch (error) {
        res.status(500).json({ message: 'Errore eliminazione post' });
    }
});

module.exports = router;
