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

// @route   POST api/newsletter/subscribe
// @desc    Subscribe an email and send verification link
router.post('/subscribe', async (req, res) => {
    try {
        const { email, gift, giftProduct, giftHours } = req.body;
        if (!email) return res.status(400).json({ message: 'Email richiesta' });
        // Regalo scelto nel pop-up: 'sconto30' (30€ di sconto sul sito, SCONTO30)
        // oppure 'gratis' (consulenza gratuita: prodotto + ore scelti, codice dedicato)
        const chosenGift = gift === 'gratis' ? 'gratis' : 'sconto30';
        const chosenProduct = Object.prototype.hasOwnProperty.call(CONSULTATION_GIFTS, giftProduct) ? giftProduct : 'consulenza-sviluppo';
        // Tetto consulenza gratuita: al massimo 2 ore (richieste superiori vengono riportate a 2).
        const chosenHours = clampGiftHours(giftHours);
        const chosenGiftCode = chosenGift === 'gratis' ? giftCodeFor(chosenProduct, chosenHours) : 'SCONTO30';
        const chosenGiftLabel = chosenGift === 'gratis' ? giftLabelFor(chosenProduct, chosenHours) : '';

        const existing = await Newsletter.findOne({ email });
        if (existing) {
            if (existing.isVerified) {
                return res.status(400).json({ message: 'Sei già iscritto alla newsletter!' });
            }
            // Re-send verification if not verified
            const token = crypto.randomBytes(32).toString('hex');
            existing.verificationToken = token;
            existing.gift = chosenGift;
            existing.giftProduct = chosenProduct;
            existing.giftHours = chosenHours;
            existing.giftCode = chosenGiftCode;
            await existing.save();
            await sendNewsletterVerificationEmail(email, token, chosenGift, chosenGiftCode, chosenGiftLabel);
            return res.json({ message: 'Email di verifica inviata di nuovo. Controlla la tua posta, anche Spam e Promozioni: il mittente è Gmail/Google, non un dominio ufficiale. Se la trovi lì, segna «Non è spam».' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        await Newsletter.create({ email, verificationToken: token, gift: chosenGift, giftProduct: chosenProduct, giftHours: chosenHours, giftCode: chosenGiftCode });
        await sendNewsletterVerificationEmail(email, token, chosenGift, chosenGiftCode, chosenGiftLabel);

        res.status(201).json({ message: 'Ti abbiamo inviato un\'email di verifica. Controlla anche Spam e Promozioni: il mittente è Gmail/Google, non un dominio ufficiale. Se la trovi lì, segna «Non è spam».' });
    } catch (error) {
        console.error('Newsletter subscribe error:', error);
        res.status(500).json({ message: 'Errore durante l\'iscrizione' });
    }
});

// @route   GET api/newsletter/verify
// @desc    Verify newsletter subscription
router.get('/verify', async (req, res) => {
    const { token } = req.query;
    try {
        const subscriber = await Newsletter.findOne({ verificationToken: token });
        if (!subscriber) return res.status(400).json({ message: 'Token non valido o scaduto.' });

        subscriber.isVerified = true;
        subscriber.verificationToken = undefined;
        // Tetto consulenza gratuita: chi si era iscritto quando il tetto era
        // di 8 ore e non ha ancora verificato riceve comunque al massimo
        // 2 ore gratis (codice 1-2H, mai 3-8H).
        if (subscriber.gift === 'gratis') {
            subscriber.giftHours = clampGiftHours(subscriber.giftHours);
            subscriber.giftCode = giftCodeFor(subscriber.giftProduct, subscriber.giftHours);
        }
        await subscriber.save();

        const giftCode = subscriber.giftCode || (subscriber.gift === 'gratis' ? giftCodeFor(subscriber.giftProduct, subscriber.giftHours) : 'SCONTO30');
        const giftLabel = subscriber.gift === 'gratis' ? giftLabelFor(subscriber.giftProduct, subscriber.giftHours) : '';
        await sendNewsletterWelcomeEmail(subscriber.email, subscriber.gift || 'sconto30', giftCode, giftLabel);

        res.json({ message: 'Iscrizione confermata! Controlla la tua email per il codice sconto, anche in Spam e Promozioni: se è lì, segna «Non è spam».', gift: subscriber.gift || 'sconto30', giftCode, giftProduct: subscriber.giftProduct || 'consulenza-sviluppo', giftHours: subscriber.giftHours || 1 });
    } catch (error) {
        console.error('Newsletter verify error:', error);
        res.status(500).json({ message: 'Errore durante la verifica' });
    }
});

// --- ADMIN ROUTES ---

// @route   GET api/newsletter/subscribers
// @desc    Get all subscribers (Admin only)
router.get('/subscribers', verifyToken, requirePermission('newsletter.view'), async (req, res) => {
    try {
        const subscribers = await Newsletter.find().select('-verificationToken').sort({ subscribedAt: -1 });
        res.json(subscribers);
    } catch (error) {
        res.status(500).json({ message: 'Errore caricamento iscritti' });
    }
});

// @route   POST api/newsletter/posts
// @desc    Create/Save newsletter post draft
router.post('/posts', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    const { title, content } = req.body;
    try {
        const post = await NewsletterPost.create({ title, content });
        res.json(post);
    } catch (error) {
        res.status(500).json({ message: 'Errore salvataggio post' });
    }
});

// @route   GET api/newsletter/posts
// @desc    Get all newsletter posts
router.get('/posts', async (req, res) => {
    try {
        const posts = await NewsletterPost.find().sort({ createdAt: -1 });
        res.json(posts);
    } catch (error) {
        res.status(500).json({ message: 'Errore caricamento post' });
    }
});

// @route   POST api/newsletter/posts/:id/send
// @desc    Send newsletter post to all verified subscribers
router.post('/posts/:id/send', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        const post = await NewsletterPost.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post non trovato' });

        const subscribers = await Newsletter.find({ isVerified: true });

        // Send emails in parallel
        const sendPromises = subscribers.map(s =>
            sendNewsletterPostEmail(s.email, post.title, post.content)
        );

        await Promise.all(sendPromises);

        post.status = 'sent';
        post.sentAt = new Date();
        await post.save();

        res.json({ message: `Newsletter inviata con successo a ${subscribers.length} iscritti!` });
    } catch (error) {
        console.error('Newsletter broadcast error:', error);
        res.status(500).json({ message: 'Errore durante l\'invio della newsletter' });
    }
});

// @route   DELETE api/newsletter/posts/:id
// @desc    Delete a newsletter post
router.delete('/posts/:id', verifyToken, requirePermission('newsletter.manage'), async (req, res) => {
    try {
        await NewsletterPost.findByIdAndDelete(req.params.id);
        res.json({ message: 'Post eliminato' });
    } catch (error) {
        res.status(500).json({ message: 'Errore eliminazione post' });
    }
});

module.exports = router;
