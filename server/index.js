const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const bcrypt = require('bcryptjs');
const axios = require('axios');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const { User, Ticket, Order, Stats, AdminConfig, Product, Category, Newsletter, DiscountRedemption, Delivery, TelegramLoginToken, TwoFactorChallenge, RememberedDevice, LoginAttempt, PhoneVerification, EmailVerification, SocialCompletion, PhoneUnlinkBackup, MigrationMarker, ActivityLog, getAdminStatus, incrementVisitors, isAdminEmail, fixAdminRoles, cleanPicture, refreshEffectivePicture, applySocialPicture } = require('./db');
const { isSmsVerificationConfigured, sendPhoneVerificationCode, checkPhoneVerificationCode } = require('./topsmsVerify');
const { sendVerificationEmail, sendTicketClosedEmail, sendAdminNotification, send2FACodeEmail, sendEmailVerificationCodeEmail } = require('./email');
const { TWO_FACTOR_METHODS, isRealEmail, effectiveTwoFactorMethods, emailIsVerified, twoFactorAvailability, maskEmail, maskPhone, contactCompletion } = require('./authVerification');
const shopRoutes = require('./shopRoutes');
const downloadRoutes = require('./downloadRoutes');
const newsletterRoutes = require('./newsletterRoutes');
const roleRoutes = require('./roleRoutes');
const quoteRoutes = require('./quoteRoutes');
const holidayRoutes = require('./holidayRoutes');
const jobRoutes = require('./jobRoutes');
const teamMediaRoutes = require('./teamMediaRoutes');
const { router: maintenanceRoutes, maintenanceMiddleware } = require('./maintenanceRoutes');
const { authenticator } = require('otplib');
const {
    REMEMBERED_DEVICE_COOKIE, REMEMBERED_DEVICE_TTL_MS, DEFAULT_SESSION_TTL_MS,
    isRememberedDeviceToken, rememberedDeviceCookieOptions,
    rememberedDeviceExpiresAt, rememberedSessionTtlMs,
} = require('./rememberedDevice');
const { generateToken, sanitizeUser, verifyToken, isAdmin, requirePermission, getAccess, setTokenCookie } = require('./authMiddleware');
const { logActivity, ACTIVITY_CATEGORIES, CATEGORY_PERMISSIONS, backfillActivityLog } = require('./activityLog');

// Configure authenticator for better compatibility
// window: 1 allows for 1 step tolerance (previous and current time step)
// This helps if server clock is slightly off from client
try {
    authenticator.options = {
        window: 1,
        step: 30
    };
} catch (e) {
    console.warn('Impossibile configurare authenticator.options:', e.message);
}
const QRCode = require('qrcode');
require('dotenv').config();

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const app = express();
const PORT = process.env.PORT || 3001;

// Serve static files from client dist folder
const path = require('path');
const clientDistPath = path.join(__dirname, '../client/dist');
app.use(express.static(clientDistPath));

// Restrict CORS to only allow requests from the frontend
const corsOptions = {
    origin: process.env.APP_URL || 'https://matty47ghigo-studios.it',
    credentials: true,  // Allow cookies to be sent
    optionsSuccessStatus: 200
};

app.use(cors(corsOptions));
app.use(cookieParser());  // Parse cookies from requests

// Stripe webhook needs raw body - must be before bodyParser.json()
// Unico endpoint attivo su Stripe: /api/shop/webhook/stripe
app.use('/api/shop/webhook/stripe', express.raw({ type: 'application/json' }));

// Manutenzione a pagina intera: quando attiva blocca tutte le API
// per chi non ha messo la password, admin loggato incluso. Aperte
// solo eccezioni tecniche: endpoint manutenzione, webhook Stripe,
// webhook bot Telegram.
app.use(maintenanceMiddleware);
app.use('/api', maintenanceRoutes);

// Area Download: montata prima del parser JSON globale perche'
// l'upload a pezzi e' binario grezzo con parser proprio (3MB/pezzo).
app.use('/api', downloadRoutes);

// Candidature: prima del parser JSON globale, il modulo pubblico
// porta il CV in base64 con limite body proprio (4.4MB).
app.use('/api', jobRoutes);

// Team Media: prima del parser JSON globale, le bozze portano file
// immagine/video in base64 con limite body proprio (4.4MB).
app.use('/api', teamMediaRoutes);

app.use(bodyParser.json());

app.use('/api', roleRoutes);
app.use('/api/shop', shopRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api', quoteRoutes);
app.use('/api', holidayRoutes);

// --- Middleware ---
app.use(async (req, res, next) => {
    if (req.path.startsWith('/api') && !req.path.startsWith('/api/auth/telegram/bot/')) {
        const isLogged = req.headers.authorization || req.headers['x-user-id']; // Simple heuristic
        await incrementVisitors(!!isLogged);
    }
    next();
});

// --- Auth Routes ---
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();

// Telefono in formato internazionale: "331 407 6888" e
// "0039 3314076888" diventano "+393314076888". Numeri italiani
// senza prefisso (cellulare 3xx o fisso 0xx) prendono +39.
// Restituisce null se il numero non e' valido.
const normalizePhone = (raw) => {
    let phone = String(raw || '').replace(/[\s().-]/g, '');
    if (!phone) return null;
    if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
    if (!phone.startsWith('+')) {
        if (/^3\d{8,9}$/.test(phone) || /^0\d{8,10}$/.test(phone)) phone = `+39${phone}`;
        else if (/^39\d{9,10}$/.test(phone)) phone = `+${phone}`;
        else return null;
    }
    return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
};

// Rate limit login (email e telefono): troppi tentativi falliti
// dallo stesso IP/identificativo -> pausa. Solo hash nel DB.
const loginAttemptHashes = (req, identifier) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    return {
        ipHash: crypto.createHash('sha256').update(ip).digest('hex'),
        identifierHash: crypto.createHash('sha256').update(String(identifier || '')).digest('hex'),
    };
};
const loginRateLimited = async (req, identifier) => {
    const { ipHash, identifierHash } = loginAttemptHashes(req, identifier);
    const since = new Date(Date.now() - 15 * 60 * 1000);
    const [byIdentifier, byIp] = await Promise.all([
        LoginAttempt.countDocuments({ ipHash, identifierHash, createdAt: { $gt: since } }),
        LoginAttempt.countDocuments({ ipHash, createdAt: { $gt: since } }),
    ]);
    return byIdentifier >= 10 || byIp >= 30;
};
const recordLoginFailure = async (req, identifier) => {
    try { await LoginAttempt.create(loginAttemptHashes(req, identifier)); } catch { /* best effort */ }
};
const clearLoginFailures = async (req, identifier) => {
    try { await LoginAttempt.deleteMany(loginAttemptHashes(req, identifier)); } catch { /* best effort */ }
};

// --- 2FA (autenticazione a due fattori) ---
// Challenge pre-login monouso: creata solo dopo il primo fattore,
// scadenza 5 minuti, max 5 tentativi. Nel DB solo hash SHA-256.
const sha256Hex = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const BACKUP_HASH_PREFIX = 'sha256:';
const hashBackupCode = (code) => BACKUP_HASH_PREFIX + sha256Hex(String(code).trim().toUpperCase());
const generateBackupCodes = () => Array.from({ length: 8 }, () =>
    crypto.randomBytes(4).toString('hex').toUpperCase());
// Indice del codice backup se valido. Accetta hash nuovi e vecchi
// codici in chiaro (compatibilita' account gia' attivi).
const findBackupCodeIndex = (user, token) => {
    const clean = String(token || '').trim().toUpperCase();
    if (!clean) return -1;
    const hashed = hashBackupCode(clean);
    return (user.twoFactorBackupCodes || []).findIndex(
        (c) => c === hashed || c === clean);
};
// Migra i vecchi codici backup in chiaro a hash, senza cambiare
// i codici che l'utente ha gia' salvato.
const migrateBackupCodes = (user) => {
    user.twoFactorBackupCodes = (user.twoFactorBackupCodes || []).map(
        (c) => (String(c).startsWith(BACKUP_HASH_PREFIX) ? c : hashBackupCode(c)));
};
// Verifica secondo fattore: TOTP, codice backup o codice email
// legato alla challenge. Ritorna { ok, backupIndex }.
const checkSecondFactor = (user, token, challenge = null) => {
    const clean = String(token || '').trim();
    const backupIndex = findBackupCodeIndex(user, clean);
    if (backupIndex >= 0) return { ok: true, backupIndex };
    const methods = effectiveTwoFactorMethods(user);
    if (/^\d{6}$/.test(clean) && methods.includes('totp') && user.twoFactorSecret) {
        try {
            if (authenticator.check(clean, user.twoFactorSecret)) return { ok: true, backupIndex: -1 };
        } catch { /* secret non valido: continua */ }
    }
    if (methods.includes('email') && challenge && challenge.emailCodeHash && /^\d{6}$/.test(clean)
        && challenge.emailCodeExpires && challenge.emailCodeExpires > Date.now()
        && sha256Hex(clean) === challenge.emailCodeHash) {
        return { ok: true, backupIndex: -1, emailCode: true };
    }
    return { ok: false, backupIndex: -1 };
};
// Codice SMS 2FA: controllo presso TopSMS solo se un codice SMS
// e' stato davvero inviato in questa challenge e il metodo SMS
// e' attivo. Mai loggare il codice.
const checkSmsSecondFactor = async (user, token, challenge) => {
    const clean = String(token || '').trim();
    if (!/^\d{6}$/.test(clean) || !challenge?.smsVerificationId) return { ok: false };
    if (!effectiveTwoFactorMethods(user).includes('sms')) return { ok: false };
    try {
        const result = await checkPhoneVerificationCode(challenge.smsVerificationId, clean);
        return { ok: !!result.valid, smsCode: !!result.valid, attemptsLeft: result.attemptsLeft };
    } catch {
        return { ok: false };
    }
};
const checkAnySecondFactor = async (user, token, challenge = null) => {
    const local = checkSecondFactor(user, token, challenge);
    if (local.ok) return local;
    return checkSmsSecondFactor(user, token, challenge);
};
const twoFactorChallengeInfo = (user) => ({
    methods: effectiveTwoFactorMethods(user),
    emailMasked: maskEmail(user.email),
    phoneMasked: maskPhone(user.phone),
    smsConfigured: isSmsVerificationConfigured(),
});
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const TWO_FACTOR_MAX_ATTEMPTS = 5;
const createTwoFactorChallenge = async (user, req) => {
    const token = crypto.randomBytes(32).toString('hex');
    const ip = req ? String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() : '';
    await TwoFactorChallenge.create({
        tokenHash: sha256Hex(token),
        userId: user._id,
        ipHash: ip ? sha256Hex(ip) : '',
        expiresAt: new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS),
    });
    return token;
};
const loadTwoFactorChallenge = async (tempId) => {
    const token = String(tempId || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(token)) return null;
    const challenge = await TwoFactorChallenge.findOne({ tokenHash: sha256Hex(token) });
    if (!challenge || challenge.usedAt || challenge.expiresAt <= Date.now()) return null;
    if (challenge.attempts >= TWO_FACTOR_MAX_ATTEMPTS) return null;
    return challenge;
};

// --- Dispositivo ricordato 30 giorni ---
// Creato solo dopo codice 2FA corretto + checkbox spuntata.
// Cookie httpOnly/Secure(in produzione)/SameSite=Lax; nel DB
// solo hash del token, legato all'utente, scadenza 30 giorni.
// Al login successivo, dopo il primo fattore, un dispositivo
// valido salta la challenge 2FA e la sessione dura fino alla
// scadenza del dispositivo (max 30 giorni).
const rememberedDeviceTokenFromReq = (req) => {
    const token = String(req?.cookies?.[REMEMBERED_DEVICE_COOKIE] || '').trim();
    return isRememberedDeviceToken(token) ? token : null;
};
const findRememberedDevice = async (req, userId = null) => {
    const token = rememberedDeviceTokenFromReq(req);
    if (!token) return null;
    const device = await RememberedDevice.findOne({ tokenHash: sha256Hex(token) });
    if (!device) return null;
    if (device.expiresAt <= new Date()) {
        await RememberedDevice.deleteOne({ _id: device._id }).catch(() => {});
        return null;
    }
    if (userId && String(device.userId) !== String(userId)) return null;
    return device;
};
const clearRememberedDeviceCookie = (res) => {
    const { maxAge, ...options } = rememberedDeviceCookieOptions(0);
    res.clearCookie(REMEMBERED_DEVICE_COOKIE, options);
};
const revokeRememberedDeviceFromReq = async (req, res = null) => {
    const token = rememberedDeviceTokenFromReq(req);
    if (token) await RememberedDevice.deleteOne({ tokenHash: sha256Hex(token) }).catch(() => {});
    if (res) clearRememberedDeviceCookie(res);
};
const revokeAllRememberedDevices = async (userId, res = null) => {
    await RememberedDevice.deleteMany({ userId }).catch(() => {});
    if (res) clearRememberedDeviceCookie(res);
};
const createRememberedDevice = async (user, req, res) => {
    // Rotazione: il vecchio token di questo browser non vale piu'.
    await revokeRememberedDeviceFromReq(req);
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = rememberedDeviceExpiresAt();
    await RememberedDevice.create({
        tokenHash: sha256Hex(token),
        userId: user._id,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
        ipHash: requestIpHash(req),
        expiresAt,
        lastUsedAt: new Date(),
    });
    res.cookie(REMEMBERED_DEVICE_COOKIE, token, rememberedDeviceCookieOptions());
    return expiresAt;
};

// --- Verifica SMS numero (TopSMS) ---
// Obbligatoria per numeri nuovi/modificati da registrazione e
// Profilo SOLO quando TOPSMS_API_KEY e' configurata su Vercel.
// Finche' la chiave manca, il collegamento numero esistente
// continua a funzionare come prima (nessun blocco del sito).
// Telegram condivide il numero gia' verificato: niente SMS li'.
const PHONE_CODE_TTL_MS = 5 * 60 * 1000;
const PHONE_VERIFIED_TOKEN_TTL_MS = 15 * 60 * 1000;
const PHONE_RESEND_COOLDOWN_MS = 60 * 1000;
const requestIpHash = (req) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    return ip ? sha256Hex(ip) : '';
};
const optionalAuthUserId = (req) => {
    try {
        const token = req.cookies?.token;
        if (!token) return null;
        return jwt.verify(token, process.env.JWT_SECRET).userId || null;
    } catch { return null; }
};
// Token nostro (mai il codice SMS) che lega una verifica riuscita
// a scopo + utente/email + numero, monouso e con scadenza.
const findVerifiedPhoneRecord = async (token, { purpose, phone, userId = null, email = null, completionToken = null }) => {
    const clean = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(clean)) return null;
    const record = await PhoneVerification.findOne({ tokenHash: sha256Hex(clean) });
    if (!record || record.consumedAt || !record.verifiedAt) return null;
    if (record.verifiedExpiresAt && record.verifiedExpiresAt <= new Date()) return null;
    if (record.purpose !== purpose || record.phone !== phone) return null;
    if (purpose === 'profile' && String(record.userId || '') !== String(userId || '')) return null;
    if (purpose === 'register' && record.emailHash !== sha256Hex(normalizeEmail(email))) return null;
    if (purpose === 'complete' && record.completionTokenHash !== sha256Hex(String(completionToken || ''))) return null;
    return record;
};


// --- Verifica email con codice ---
// Obbligatoria in registrazione (insieme a SMS), nel completamento
// nuovi account social senza email verificata dal provider e per
// aggiungere l'email dal Profilo. Codice 6 cifre, 5 minuti, hash
// a riposo, tentativi e invii limitati.
const EMAIL_CODE_TTL_MS = 5 * 60 * 1000;
const EMAIL_VERIFIED_TOKEN_TTL_MS = 15 * 60 * 1000;
const loadSocialCompletion = async (token) => {
    const clean = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(clean)) return null;
    const record = await SocialCompletion.findOne({ tokenHash: sha256Hex(clean) });
    if (!record || record.consumedAt || record.expiresAt <= new Date()) return null;
    return record;
};
const findVerifiedEmailRecord = async (token, { purpose, email, userId = null, completionToken = null }) => {
    const clean = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(clean)) return null;
    const record = await EmailVerification.findOne({ tokenHash: sha256Hex(clean) });
    if (!record || record.consumedAt || !record.verifiedAt) return null;
    if (record.verifiedExpiresAt && record.verifiedExpiresAt <= new Date()) return null;
    if (record.purpose !== purpose || record.email !== normalizeEmail(email)) return null;
    if (purpose === 'profile' && String(record.userId || '') !== String(userId || '')) return null;
    if (purpose === 'complete' && record.completionTokenHash !== sha256Hex(String(completionToken || ''))) return null;
    return record;
};

app.post('/api/auth/email-verification/send', async (req, res) => {
    try {
        const purpose = ['register', 'profile', 'complete'].includes(req.body?.purpose)
            ? req.body.purpose : 'register';
        const email = normalizeEmail(req.body?.email);
        if (!isRealEmail(email)) return res.status(400).json({ message: 'Inserisci un indirizzo email valido.' });
        let userId = null;
        let completionTokenHash = null;
        if (purpose === 'profile') {
            userId = optionalAuthUserId(req);
            if (!userId) return res.status(401).json({ message: 'Accedi per verificare l\'email.' });
            const owner = await User.findOne({ email }).select('_id');
            if (owner && String(owner._id) !== String(userId)) {
                return res.status(409).json({ message: 'Questa email e\' gia\' collegata a un altro account.' });
            }
        } else if (purpose === 'complete') {
            const completion = await loadSocialCompletion(req.body?.completionToken);
            if (!completion) return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
            completionTokenHash = completion.tokenHash;
            const owner = await User.findOne({ email }).select('_id');
            if (owner) return res.status(409).json({ message: 'Esiste gia\' un account con questa email: accedi con quell\'account.' });
        } else if (await User.findOne({ email }).select('_id')) {
            return res.status(400).json({ message: 'Esiste gia\' un account con questa email: accedi, oppure recupera la password.' });
        }
        const emailHash = sha256Hex(email);
        const ipHash = requestIpHash(req);
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const last = await EmailVerification.findOne({ emailHash, purpose }).sort({ createdAt: -1 }).select('createdAt');
        if (last && Date.now() - new Date(last.createdAt).getTime() < 60 * 1000) {
            const retryAfterSeconds = Math.ceil((60 * 1000 - (Date.now() - new Date(last.createdAt).getTime())) / 1000);
            return res.status(429).json({ code: 'email_cooldown', retryAfterSeconds, message: `Aspetta ${retryAfterSeconds} secondi prima di chiedere un altro codice.` });
        }
        const [byEmail, byIp, globalDay] = await Promise.all([
            EmailVerification.countDocuments({ emailHash, createdAt: { $gt: hourAgo } }),
            ipHash ? EmailVerification.countDocuments({ ipHash, createdAt: { $gt: hourAgo } }) : 0,
            EmailVerification.countDocuments({ createdAt: { $gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }),
        ]);
        if (byEmail >= 5 || byIp >= 10 || globalDay >= 500) {
            return res.status(429).json({ code: 'email_rate_limited', message: 'Troppi codici richiesti: riprova tra un\'ora.' });
        }
        const token = crypto.randomBytes(32).toString('hex');
        const code = String(crypto.randomInt(100000, 1000000));
        await EmailVerification.create({
            tokenHash: sha256Hex(token),
            purpose,
            userId,
            completionTokenHash,
            email,
            emailHash,
            codeHash: sha256Hex(code),
            ipHash,
            expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS),
        });
        await sendEmailVerificationCodeEmail(email, String(req.body?.name || '').slice(0, 60), code);
        return res.json({
            message: 'Codice inviato via email: inseriscilo qui sotto entro 5 minuti. Controlla anche Spam/Promozioni.',
            emailVerificationToken: token,
            expiresInSeconds: 300,
            resendAfterSeconds: 60,
        });
    } catch (error) {
        console.error('Email verification send error:', error.message);
        return res.status(500).json({ message: 'Invio codice email non riuscito. Riprova.' });
    }
});

app.post('/api/auth/email-verification/check', async (req, res) => {
    try {
        const token = String(req.body?.emailVerificationToken || '').trim();
        const code = String(req.body?.code || '').trim();
        if (!/^[a-f0-9]{64}$/i.test(token) || !/^\d{6}$/.test(code)) {
            return res.status(400).json({ message: 'Inserisci il codice email di 6 cifre.' });
        }
        const record = await EmailVerification.findOne({ tokenHash: sha256Hex(token) });
        if (!record || record.consumedAt) return res.status(400).json({ message: 'Verifica non trovata: chiedi un nuovo codice email.' });
        if (record.purpose === 'profile' && String(record.userId || '') !== String(optionalAuthUserId(req) || '')) {
            return res.status(401).json({ message: 'Accedi per completare la verifica email.' });
        }
        if (record.purpose === 'complete') {
            const completion = await loadSocialCompletion(req.body?.completionToken);
            if (!completion || completion.tokenHash !== record.completionTokenHash) {
                return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
            }
        }
        if (record.verifiedAt) return res.json({ verified: true, message: 'Email gia\' verificata.' });
        if (record.expiresAt <= new Date()) return res.status(410).json({ code: 'email_code_expired', message: 'Codice scaduto: chiedine uno nuovo.' });
        if (record.checkAttempts >= 5) return res.status(429).json({ code: 'email_attempts_exceeded', message: 'Troppi tentativi: chiedi un nuovo codice email.' });
        if (sha256Hex(code) !== record.codeHash) {
            record.checkAttempts += 1;
            await record.save();
            const left = Math.max(0, 5 - record.checkAttempts);
            return res.status(400).json({
                code: 'email_code_invalid',
                attemptsLeft: left,
                message: left > 0 ? `Codice sbagliato: ti restano ${left} tentativi.` : 'Codice sbagliato e tentativi finiti: chiedi un nuovo codice email.',
            });
        }
        record.verifiedAt = new Date();
        record.verifiedExpiresAt = new Date(Date.now() + EMAIL_VERIFIED_TOKEN_TTL_MS);
        await record.save();
        return res.json({ verified: true, message: 'Email verificata ✓' });
    } catch (error) {
        console.error('Email verification check error:', error.message);
        return res.status(500).json({ message: 'Verifica codice non riuscita. Riprova.' });
    }
});

// Aggiungi/verifica email dal Profilo (account esistenti, es.
// Telegram senza email): prompt gentile, nessun blocco account.
app.post('/api/auth/profile/email', verifyToken, async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email);
        if (!isRealEmail(email)) return res.status(400).json({ message: 'Inserisci un indirizzo email valido.' });
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: 'Utente non trovato' });
        const owner = await User.findOne({ email }).select('_id');
        if (owner && String(owner._id) !== String(user._id)) {
            return res.status(409).json({ message: 'Questa email e\' gia\' collegata a un altro account.' });
        }
        const record = await findVerifiedEmailRecord(req.body?.emailVerificationToken, {
            purpose: 'profile', email, userId: user._id,
        });
        if (!record) return res.status(400).json({ code: 'email_verification_required', message: 'Verifica l\'email con il codice prima di salvarla.' });
        user.email = email;
        user.emailSource = 'profilo';
        user.emailVerifiedAt = new Date();
        user.isVerified = true;
        user.isAdmin = isAdminEmail(email);
        await user.save();
        record.consumedAt = new Date();
        await record.save();
        return res.json({ message: 'Email verificata e salvata ✓', user: sanitizeUser(user) });
    } catch (error) {
        console.error('Profile email error:', error.message);
        return res.status(500).json({ message: 'Salvataggio email non riuscito. Riprova.' });
    }
});

app.get('/api/auth/phone-verification/status', (req, res) => {
    res.json({ enabled: isSmsVerificationConfigured() });
});

app.post('/api/auth/phone-verification/send', async (req, res) => {
    try {
        if (!isSmsVerificationConfigured()) {
            return res.status(503).json({ code: 'sms_not_configured', message: 'Verifica SMS non ancora attiva.' });
        }
        const purpose = ['register', 'complete'].includes(req.body?.purpose) ? req.body.purpose : 'profile';
        const phone = normalizePhone(req.body?.phone);
        if (!phone) return res.status(400).json({ message: 'Numero di telefono non valido: scrivilo con prefisso, es. +39 331 1234567.' });

        let userId = null;
        let emailHash = null;
        let completionTokenHash = null;
        if (purpose === 'profile') {
            userId = optionalAuthUserId(req);
            if (!userId) return res.status(401).json({ message: 'Accedi per collegare il numero.' });
            const user = await User.findById(userId).select('phone');
            if (!user) return res.status(404).json({ message: 'Utente non trovato' });
            if (user.phone === phone) return res.status(400).json({ message: 'Questo numero e\' gia\' collegato al tuo account.' });
        } else if (purpose === 'complete') {
            const completion = await loadSocialCompletion(req.body?.completionToken);
            if (!completion) return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
            completionTokenHash = completion.tokenHash;
            const email = normalizeEmail(req.body?.email || completion.email);
            if (isRealEmail(email)) emailHash = sha256Hex(email);
        } else {
            const email = normalizeEmail(req.body?.email);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ message: 'Inserisci prima la tua email, poi chiedi il codice SMS.' });
            }
            if (await User.findOne({ email }).select('_id')) {
                return res.status(400).json({ message: 'Esiste gia\' un account con questa email: accedi, poi collega il numero dal Profilo.' });
            }
            emailHash = sha256Hex(email);
        }
        const phoneOwner = await User.findOne({ phone }).select('_id');
        if (phoneOwner && String(phoneOwner._id) !== String(userId || '')) {
            return res.status(409).json({ message: 'Questo numero di telefono e\' gia\' collegato a un altro account.' });
        }

        // Anti-abuso costi: cooldown 60s, max 3 codici/ora per
        // numero, 5/ora per IP e per utente/email, 100/24h totali.
        const phoneHash = sha256Hex(phone);
        const ipHash = requestIpHash(req);
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const lastForPhone = await PhoneVerification.findOne({ phoneHash, purpose }).sort({ createdAt: -1 }).select('createdAt');
        if (lastForPhone && Date.now() - new Date(lastForPhone.createdAt).getTime() < PHONE_RESEND_COOLDOWN_MS) {
            const retryAfterSeconds = Math.ceil((PHONE_RESEND_COOLDOWN_MS - (Date.now() - new Date(lastForPhone.createdAt).getTime())) / 1000);
            return res.status(429).json({ code: 'sms_cooldown', retryAfterSeconds, message: `Aspetta ${retryAfterSeconds} secondi prima di chiedere un altro codice.` });
        }
        const [byPhone, byIp, byActor, globalDay] = await Promise.all([
            PhoneVerification.countDocuments({ phoneHash, createdAt: { $gt: hourAgo } }),
            ipHash ? PhoneVerification.countDocuments({ ipHash, createdAt: { $gt: hourAgo } }) : 0,
            purpose === 'profile'
                ? PhoneVerification.countDocuments({ userId, createdAt: { $gt: hourAgo } })
                : PhoneVerification.countDocuments({ emailHash, createdAt: { $gt: hourAgo } }),
            PhoneVerification.countDocuments({ createdAt: { $gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }),
        ]);
        if (byPhone >= 3 || byIp >= 5 || byActor >= 5 || globalDay >= 100) {
            return res.status(429).json({ code: 'sms_rate_limited', message: 'Troppi codici richiesti: riprova tra un\'ora.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        const sent = await sendPhoneVerificationCode(phone, { idempotencyKey: sha256Hex(token) });
        await PhoneVerification.create({
            tokenHash: sha256Hex(token),
            providerVerificationId: sent.verificationId,
            purpose,
            userId,
            emailHash,
            completionTokenHash,
            phone,
            phoneHash,
            ipHash,
            expiresAt: new Date(Date.now() + PHONE_CODE_TTL_MS),
        });
        return res.json({
            message: 'Codice SMS inviato: inseriscilo qui sotto entro 5 minuti.',
            phoneVerificationToken: token,
            expiresInSeconds: 300,
            resendAfterSeconds: 60,
        });
    } catch (error) {
        if (error.code && error.status) {
            return res.status(error.status).json({ code: error.code, retryAfterSeconds: error.retryAfterSeconds || undefined, message: error.message });
        }
        console.error('Phone verification send error:', error.message);
        return res.status(500).json({ message: 'Invio codice SMS non riuscito. Riprova.' });
    }
});

app.post('/api/auth/phone-verification/check', async (req, res) => {
    try {
        if (!isSmsVerificationConfigured()) {
            return res.status(503).json({ code: 'sms_not_configured', message: 'Verifica SMS non ancora attiva.' });
        }
        const token = String(req.body?.phoneVerificationToken || '').trim();
        const code = String(req.body?.code || '').trim();
        if (!/^[a-f0-9]{64}$/i.test(token) || !/^\d{6}$/.test(code)) {
            return res.status(400).json({ message: 'Inserisci il codice SMS di 6 cifre.' });
        }
        const record = await PhoneVerification.findOne({ tokenHash: sha256Hex(token) });
        if (!record || record.consumedAt) {
            return res.status(400).json({ message: 'Verifica non trovata: chiedi un nuovo codice SMS.' });
        }
        if (record.purpose === 'profile' && String(record.userId || '') !== String(optionalAuthUserId(req) || '')) {
            return res.status(401).json({ message: 'Accedi per completare la verifica del numero.' });
        }
        if (record.purpose === 'complete') {
            const completion = await loadSocialCompletion(req.body?.completionToken);
            if (!completion || completion.tokenHash !== record.completionTokenHash) {
                return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
            }
        }
        if (record.verifiedAt) return res.json({ verified: true, message: 'Numero gia\' verificato.' });
        if (record.expiresAt <= new Date()) {
            return res.status(410).json({ code: 'sms_code_expired', message: 'Codice scaduto: chiedine uno nuovo.' });
        }
        if (record.checkAttempts >= 5) {
            return res.status(429).json({ code: 'sms_attempts_exceeded', message: 'Troppi tentativi: chiedi un nuovo codice SMS.' });
        }
        const result = await checkPhoneVerificationCode(record.providerVerificationId, code);
        if (!result.valid) {
            record.checkAttempts += 1;
            await record.save();
            const left = result.attemptsLeft ?? Math.max(0, 5 - record.checkAttempts);
            if (result.status === 'expired') {
                return res.status(410).json({ code: 'sms_code_expired', message: 'Codice scaduto: chiedine uno nuovo.' });
            }
            return res.status(400).json({
                code: 'sms_code_invalid',
                attemptsLeft: left,
                message: left > 0 ? `Codice sbagliato: ti restano ${left} tentativi.` : 'Codice sbagliato e tentativi finiti: chiedi un nuovo codice SMS.',
            });
        }
        record.verifiedAt = new Date();
        record.verifiedExpiresAt = new Date(Date.now() + PHONE_VERIFIED_TOKEN_TTL_MS);
        await record.save();
        return res.json({ verified: true, message: 'Numero verificato: ora puoi salvarlo.' });
    } catch (error) {
        if (error.code && error.status) {
            return res.status(error.status).json({ code: error.code, message: error.message });
        }
        console.error('Phone verification check error:', error.message);
        return res.status(500).json({ message: 'Verifica codice non riuscita. Riprova.' });
    }
});

const allowedCallback = (uri) => new Set([
    'https://matty47ghigo-studios.it/callback',
    'http://localhost:5173/callback',
    ...(process.env.APP_URL ? [`${process.env.APP_URL.replace(/\/$/, '')}/callback`] : []),
]).has(uri);

// Debug route for time sync (essential for TOTP)
app.get('/api/auth/time', (req, res) => {
    res.json({
        serverTime: Date.now(),
        timeOffset: new Date().getTimezoneOffset()
    });
});

// Standard Registration

app.get('/api/auth/status', async (req, res) => {
    try {
        await fixAdminRoles();
        const config = await getAdminStatus();
        res.json({ isSetup: config.isSetup });
    } catch (error) {
        res.status(500).json({ message: "Internal server error" });
    }
});

// Standard Registration: email E numero obbligatori, verifica
// con codice sia via email sia via SMS. Account creato solo
// dopo entrambe le verifiche.
app.post('/api/auth/register', async (req, res) => {
    const { name, surname, address, cap } = req.body; const email = normalizeEmail(req.body.email); const password = req.body.password;
    if (!name || !email || !password) return res.status(400).json({ message: 'Compila nome, email e password.' });
    if (!isRealEmail(email)) return res.status(400).json({ message: 'Inserisci un indirizzo email valido.' });
    if (password.length < 8) return res.status(400).json({ message: 'La password deve avere almeno 8 caratteri.' });
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ message: 'Il numero di telefono e\' obbligatorio: scrivilo con prefisso, es. +39 331 1234567.' });
    if (!isSmsVerificationConfigured()) {
        return res.status(503).json({ code: 'sms_not_configured', message: 'Registrazione temporaneamente non disponibile: verifica SMS non attiva. Riprova piu\' tardi.' });
    }
    try {
        if (await User.findOne({ phone })) {
            return res.status(409).json({ message: 'Questo numero di telefono e\' gia\' collegato a un altro account: accedi con quell\'account oppure usa un altro numero.' });
        }
        const existingUser = await User.findOne({ email });
        if (existingUser) return res.status(400).json({ message: existingUser.passwordHash
            ? "Esiste gia' un account con questa email: accedi con email e password, oppure con Google/GitHub/Discord se l'hai collegato. E' lo stesso account."
            : "Esiste gia' un account con questa email creato con login social: accedi con Google/GitHub/Discord, poi dal Profilo puoi impostare anche una password per la stessa email." });

        const [emailRecord, phoneRecord] = await Promise.all([
            findVerifiedEmailRecord(req.body.emailVerificationToken, { purpose: 'register', email }),
            findVerifiedPhoneRecord(req.body.phoneVerificationToken, { purpose: 'register', phone, email }),
        ]);
        if (!emailRecord) {
            return res.status(400).json({ code: 'email_verification_required', message: 'Verifica l\'email con il codice che ti abbiamo inviato prima di registrarti.' });
        }
        if (!phoneRecord) {
            return res.status(400).json({ code: 'sms_verification_required', message: 'Verifica il numero con il codice SMS prima di registrarti.' });
        }

        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash(password, salt);
        const newUser = await User.create({
            name,
            surname,
            email,
            emailSource: 'email',
            emailVerifiedAt: new Date(),
            phone,
            phoneSource: 'registrazione',
            phoneUpdatedAt: new Date(),
            phoneVerifiedAt: new Date(),
            phoneVerificationMethod: 'sms',
            passwordHash,
            address,
            cap,
            provider: 'standard',
            isVerified: true,
            isAdmin: isAdminEmail(email)
        });
        emailRecord.consumedAt = new Date();
        phoneRecord.consumedAt = new Date();
        await Promise.all([emailRecord.save(), phoneRecord.save()]);
        logActivity({ category: 'account', type: 'register', description: `Nuovo account registrato: ${newUser.name || ''} ${newUser.surname || ''}`.trim(), actor: newUser });
        res.json({ message: "Registrazione completata! Email e numero verificati: ora puoi accedere." });
    } catch (error) {
        if (error.code === 11000 && error.keyPattern?.phone) {
            return res.status(409).json({ message: 'Questo numero di telefono e\' gia\' collegato a un altro account: accedi con quell\'account oppure usa un altro numero.' });
        }
        console.error("Register error:", error);
        res.status(500).json({ message: "Errore durante la registrazione" });
    }
});

// Email Verification (link vecchi account)
app.get('/api/auth/verify', async (req, res) => {
    const { token } = req.query;
    if (!token) return res.status(400).json({ message: 'Link di verifica mancante.' });
    try {
        const user = await User.findOne({ verificationToken: token });
        if (!user) return res.status(400).json({ message: "Token non valido o scaduto" });

        user.isVerified = true;
        user.verificationToken = undefined;
        await user.save();

        res.send(`
            <div style="font-family: sans-serif; text-align: center; padding: 50px;">
                <h1 style="color: #00e5ff;">Account Attivato! 🚀</h1>
                <p>Il tuo account è stato verificato con successo. Ora puoi chiudere questa pagina e accedere al sito.</p>
                <a href="https://matty47ghigo-studios.it/login" style="display: inline-block; padding: 10px 20px; background: #00e5ff; color: #000; text-decoration: none; border-radius: 5px; font-weight: bold;">Accedi a Matty47ghigo</a>
            </div>
        `);
    } catch (error) {
        res.status(500).send("Errore durante la verifica");
    }
});

// Login: email + password oppure telefono + password (stessa
// password, stesso account). Il numero deve essere stato salvato
// in registrazione o nel Profilo.
app.post('/api/auth/login', async (req, res) => {
    const password = req.body.password;
    const byPhone = !!req.body.phone;
    const email = normalizeEmail(req.body.email);
    const phone = byPhone ? normalizePhone(req.body.phone) : null;
    if (!password || (!byPhone && !email)) {
        return res.status(400).json({ message: byPhone ? 'Inserisci numero di telefono e password.' : 'Inserisci email e password.' });
    }
    if (byPhone && !phone) {
        return res.status(400).json({ message: 'Numero di telefono non valido: scrivilo con prefisso, es. +39 331 1234567.' });
    }
    const identifier = byPhone ? phone : email;
    try {
        if (await loginRateLimited(req, identifier)) {
            return res.status(429).json({ message: 'Troppi tentativi di accesso. Aspetta 15 minuti e riprova.' });
        }
        const user = byPhone ? await User.findOne({ phone }) : await User.findOne({ email });
        if (!user) {
            await recordLoginFailure(req, identifier);
            return res.status(401).json({ message: "Credenziali non valide" });
        }

        if (!user.passwordHash) {
            return res.status(400).json({ message: byPhone
                ? `Questo account non ha ancora una password: accedi con ${user.provider === 'standard' ? 'email' : user.provider}, poi dal Profilo imposta una password per entrare anche col telefono.`
                : `Questo account non ha ancora una password: accedi con ${user.provider}, poi dal Profilo imposta una password, oppure usa 'Password dimenticata' per crearla via email.` });
        }
        if (!user.isVerified) return res.status(403).json({ message: "Si prega di verificare l'email prima di accedere" });

        const isMatch = await bcrypt.compare(password || '', user.passwordHash);
        if (!isMatch) {
            await recordLoginFailure(req, identifier);
            return res.status(401).json({ message: "Credenziali non valide" });
        }
        await clearLoginFailures(req, identifier);

        const result = await handleTwoFactorCheck(user, req, byPhone ? 'telefono' : 'email');
        if (result.completionRequired) return res.json(result);
        if (result.requires2FA) {
            return res.json({
                message: "2FA_REQUIRED",
                userId: result.userId,
                tempId: result.tempId
            });
        }

        const token = generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        setTokenCookie(res, token, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        res.json({ message: "Login effettuato", user: sanitizeUser(result.user) });
    } catch (error) {
        res.status(500).json({ message: "Errore interno" });
    }
});

// 2FA Login Verification: richiede la challenge monouso creata
// dopo il primo fattore (tempId). Senza challenge valida, anche
// con codice giusto, nessuna sessione viene creata.
app.post('/api/auth/2fa/login-verify', async (req, res) => {
    const token = String(req.body.token || '').trim();
    if (!token) return res.status(400).json({ message: 'Inserisci il codice di sicurezza.' });
    try {
        const challenge = await loadTwoFactorChallenge(req.body.tempId);
        if (!challenge) {
            return res.status(401).json({ message: 'Sessione di verifica scaduta. Rifai il login e riprova.' });
        }
        if (req.body.userId && String(req.body.userId) !== String(challenge.userId)) {
            return res.status(401).json({ message: 'Sessione di verifica non valida. Rifai il login.' });
        }
        const user = await User.findById(challenge.userId);
        if (!user || !user.isTwoFactorEnabled) {
            return res.status(401).json({ message: 'Sessione di verifica non valida. Rifai il login.' });
        }
        const check = await checkAnySecondFactor(user, token, challenge);
        if (!check.ok) {
            challenge.attempts += 1;
            if (challenge.attempts >= TWO_FACTOR_MAX_ATTEMPTS) challenge.usedAt = new Date();
            await challenge.save();
            return res.status(401).json({
                message: challenge.usedAt
                    ? 'Troppi tentativi. Rifai il login e riprova.'
                    : 'Codice di sicurezza non valido o scaduto',
            });
        }
        // Consuma la challenge in modo atomico (monouso vero).
        const consumed = await TwoFactorChallenge.findOneAndUpdate(
            { _id: challenge._id, usedAt: null },
            { usedAt: new Date() },
            { new: true },
        );
        if (!consumed) {
            return res.status(401).json({ message: 'Sessione di verifica gia usata. Rifai il login.' });
        }
        if (check.backupIndex >= 0) {
            user.twoFactorBackupCodes = (user.twoFactorBackupCodes || [])
                .filter((_, i) => i !== check.backupIndex);
        }
        migrateBackupCodes(user);
        user.tempAuthCode = undefined;
        user.tempAuthCodeExpires = undefined;
        user.lastLogin = new Date();
        await user.save();

        const rememberDevice = req.body.rememberDevice === true;
        let sessionTtlMs = DEFAULT_SESSION_TTL_MS;
        let rememberedDeviceExpires = null;
        if (rememberDevice) {
            rememberedDeviceExpires = await createRememberedDevice(user, req, res);
            sessionTtlMs = REMEMBERED_DEVICE_TTL_MS;
        } else {
            // Checkbox non spuntata: comportamento attuale e
            // questo browser non resta ricordato.
            await revokeRememberedDeviceFromReq(req, res);
        }
        logActivity({ category: 'accessi', type: 'login_2fa', description: rememberDevice ? 'Accesso riuscito con codice 2FA, dispositivo ricordato per 30 giorni' : 'Accesso riuscito con codice 2FA', actor: user, meta: { rememberDevice } });
        const jwtToken = generateToken(user._id, user.email, sessionTtlMs);
        setTokenCookie(res, jwtToken, sessionTtlMs);
        res.json({
            message: "Login effettuato",
            user: sanitizeUser(user),
            rememberedDevice: rememberDevice,
            rememberedDeviceExpiresAt: rememberedDeviceExpires,
        });
    } catch (error) {
        res.status(500).json({ message: "Errore durante la verifica del login 2FA" });
    }
});

// Logout endpoint: revoca anche il dispositivo ricordato di
// questo browser, cosi' al prossimo login serve di nuovo la 2FA.
app.post('/api/auth/logout', async (req, res) => {
    try {
        const decoded = req.cookies?.token ? jwt.verify(req.cookies.token, process.env.JWT_SECRET) : null;
        if (decoded?.userId) {
            const u = await User.findById(decoded.userId).select('name surname email').lean().catch(() => null);
            if (u) logActivity({ category: 'accessi', type: 'logout', description: 'Uscita (logout) effettuata', actor: u });
        }
    } catch { /* token scaduto: logout resta valido */ }
    await revokeRememberedDeviceFromReq(req, res);
    res.clearCookie('token', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
    res.json({ message: 'Logout effettuato con successo' });
});

// Helper: dopo il primo fattore, se la 2FA e' attiva crea la
// challenge monouso e NON crea nessuna sessione. La sessione
// nasce solo in /api/auth/2fa/login-verify col codice giusto.
const handleTwoFactorCheck = async (user, req = null, method = 'email') => {
    if (user?.completionRequired) return user;
    if (user.isTwoFactorEnabled) {
        const device = req ? await findRememberedDevice(req, user._id) : null;
        const sessionTtlMs = device ? rememberedSessionTtlMs(device.expiresAt) : 0;
        if (device && sessionTtlMs > 0) {
            device.lastUsedAt = new Date();
            await device.save().catch(() => {});
            user.lastLogin = new Date();
            await user.save();
            logActivity({ category: 'accessi', type: 'login_remembered', description: `Accesso riuscito con ${method} (dispositivo ricordato, niente codice)`, actor: user, meta: { method } });
            return {
                requires2FA: false,
                user: sanitizeUser(user),
                sessionTtlMs,
                rememberedDevice: true,
                rememberedDeviceExpiresAt: device.expiresAt,
            };
        }
        const tempId = await createTwoFactorChallenge(user, req);
        return { requires2FA: true, userId: user._id, tempId, ...twoFactorChallengeInfo(user) };
    }
    user.lastLogin = new Date();
    await user.save();
    logActivity({ category: 'accessi', type: 'login', description: `Accesso riuscito con ${method}`, actor: user, meta: { method } });
    return { requires2FA: false, user: sanitizeUser(user), sessionTtlMs: DEFAULT_SESSION_TTL_MS };
};

// --- Account multi-metodo ---
// Stesso account con piu' metodi di accesso: email+password, Google,
// GitHub, Discord, Telegram. Collegamento automatico SOLO per email
// verificata dal provider o per identita' social gia' collegata;
// mai per nome/username. Telegram senza email si collega per id.
const socialConflict = (provider) => {
    const err = new Error(`Questo account ${provider} e' gia' collegato a un altro account del sito. Accedi con quel account oppure scollegalo prima dal suo Profilo.`);
    err.status = 409;
    return err;
};

const findByLinkedIdentity = (provider, externalId) => (
    externalId ? User.findOne({ [`linkedAccounts.${provider}`]: String(externalId) }) : null
);

// Bug account orfano: vecchi login social potevano creare un account
// separato senza email reale (o con email sintetica), con la sola
// identita' social collegata. Se quell'identita' torna con email
// verificata di un altro account, il conflitto bloccava anche il
// login nell'account orfano: impossibile scollegarla dal Profilo.
// In quel caso, e solo se l'orfano non ha password, ruolo admin,
// altri provider collegati ne' dati (ordini/ticket/consegne/sconti),
// il collegamento si sposta sull'account con email verificata e
// l'orfano vuoto viene rimosso. Altrimenti resta il conflitto.
const isOrphanSocialAccount = async (user, provider) => {
    if (!user || user.passwordHash || user.isAdmin) return false;
    const email = normalizeEmail(user.email);
    const realEmail = email && !email.endsWith('.user') && !email.endsWith('@telegram.user');
    if (realEmail) return false;
    const linked = user.linkedAccounts || {};
    const others = ['google', 'github', 'discord', 'telegram'].filter(
        (p) => p !== provider && linked[p],
    );
    if (others.length) return false;
    const [orders, tickets, deliveries, discounts] = await Promise.all([
        Order.countDocuments({ userId: user._id }),
        Ticket.countDocuments({ userId: user._id }),
        Delivery.countDocuments({ userId: user._id }),
        DiscountRedemption.countDocuments({ userId: user._id }),
    ]);
    return !orders && !tickets && !deliveries && !discounts;
};

const releaseOrphanIdentity = async (orphan, provider) => {
    if (!await isOrphanSocialAccount(orphan, provider)) return false;
    await User.deleteOne({ _id: orphan._id });
    return true;
};

// Telefono letto da un social (Telegram condiviso col bot, altri
// provider se lo forniscono): si salva solo se l'account non ne ha
// gia' uno. Numero di un altro account o diverso da quello salvato:
// blocco chiaro, nessuna sovrascrittura/unione silenziosa.
const applySocialPhone = async (user, profile) => {
    const phone = profile.phone ? normalizePhone(profile.phone) : null;
    if (!phone) return;
    const phoneOwner = await User.findOne({ phone });
    if (phoneOwner && String(phoneOwner._id) !== String(user._id)) {
        const err = new Error('Questo numero di telefono e\' gia\' collegato a un altro account del sito: accedi con quell\'account oppure rimuovi il numero dal suo Profilo.');
        err.status = 409;
        throw err;
    }
    if (user.phone && user.phone !== phone) {
        const err = new Error('Il numero condiviso e\' diverso da quello gia\' salvato sul tuo account: aggiornalo dal Profilo, poi riprova.');
        err.status = 409;
        throw err;
    }
    if (!user.phone) {
        user.phone = phone;
        user.phoneSource = profile.provider;
        user.phoneUpdatedAt = new Date();
        // Telegram condivide il numero gia' verificato dal bot:
        // nessun SMS aggiuntivo per questo percorso.
        if (profile.provider === 'telegram') {
            user.phoneVerifiedAt = new Date();
            user.phoneVerificationMethod = 'telegram';
        }
    } else if (profile.provider === 'telegram' && !user.phoneVerifiedAt) {
        user.phoneVerifiedAt = new Date();
        user.phoneVerificationMethod = 'telegram';
    }
};


// Completamento obbligatorio nuovo account social: email e numero
// verificati prima di creare l'account. Email garantita dal
// provider conta come verificata; Telegram numero condiviso conta
// come verificato. Il resto richiede codice email/SMS.
const socialCompletionInfo = (record, token) => ({
    completionRequired: true,
    message: 'COMPLETION_REQUIRED',
    completionToken: token,
    provider: record.provider,
    name: record.name || '',
    email: isRealEmail(record.email) ? record.email : '',
    emailVerified: !!record.emailVerified,
    phoneVerified: !!record.phoneVerifiedMethod,
    phoneMasked: maskPhone(record.phone),
    needsEmail: !record.emailVerified,
    needsPhone: !record.phoneVerifiedMethod,
});

app.post('/api/auth/social/completion-info', async (req, res) => {
    const record = await loadSocialCompletion(req.body?.completionToken);
    if (!record) return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
    return res.json(socialCompletionInfo(record, req.body.completionToken));
});

app.post('/api/auth/social/complete', async (req, res) => {
    try {
        const completionToken = String(req.body?.completionToken || '');
        const record = await loadSocialCompletion(completionToken);
        if (!record) return res.status(410).json({ message: 'Sessione di completamento scaduta: rifai l\'accesso social.' });
        const email = record.emailVerified && isRealEmail(record.email)
            ? normalizeEmail(record.email)
            : normalizeEmail(req.body?.email);
        if (!isRealEmail(email)) return res.status(400).json({ message: 'Inserisci un indirizzo email valido.' });
        const phone = record.phoneVerifiedMethod && record.phone
            ? normalizePhone(record.phone)
            : normalizePhone(req.body?.phone);
        if (!phone) return res.status(400).json({ message: 'Il numero di telefono e\' obbligatorio: scrivilo con prefisso, es. +39 331 1234567.' });

        let emailRecord = null;
        let phoneRecord = null;
        if (!record.emailVerified) {
            emailRecord = await findVerifiedEmailRecord(req.body?.emailVerificationToken, {
                purpose: 'complete', email, completionToken,
            });
            if (!emailRecord) return res.status(400).json({ code: 'email_verification_required', message: 'Verifica l\'email con il codice prima di completare.' });
        }
        if (!record.phoneVerifiedMethod) {
            phoneRecord = await findVerifiedPhoneRecord(req.body?.phoneVerificationToken, {
                purpose: 'complete', phone, completionToken,
            });
            if (!phoneRecord) return res.status(400).json({ code: 'sms_verification_required', message: 'Verifica il numero con il codice SMS prima di completare.' });
        }
        const [byIdentity, byEmail, byPhone] = await Promise.all([
            findByLinkedIdentity(record.provider, record.externalId),
            User.findOne({ email }),
            User.findOne({ phone }),
        ]);
        if (byIdentity || byEmail || byPhone) {
            return res.status(409).json({ message: 'Esiste gia\' un account con questa email, numero o login social: accedi con quell\'account.' });
        }
        const created = new User({
            name: record.name,
            surname: record.surname || '',
            email,
            emailSource: record.emailVerified ? record.provider : 'completamento',
            emailVerifiedAt: new Date(),
            phone,
            phoneSource: record.phoneVerifiedMethod ? record.provider : 'completamento',
            phoneUpdatedAt: new Date(),
            phoneVerifiedAt: new Date(),
            phoneVerificationMethod: record.phoneVerifiedMethod || 'sms',
            provider: record.provider,
            linkedAccounts: { [record.provider]: record.externalId || 'linked' },
            isAdmin: isAdminEmail(email),
            isVerified: true,
            lastLogin: new Date(),
        });
        applySocialPicture(created, record.provider, record.picture);
        await created.save();
        record.consumedAt = new Date();
        await record.save();
        if (emailRecord) { emailRecord.consumedAt = new Date(); await emailRecord.save(); }
        if (phoneRecord) { phoneRecord.consumedAt = new Date(); await phoneRecord.save(); }
        logActivity({ category: 'account', type: 'register_social', description: `Nuovo account creato con ${record.provider}: ${created.name || ''} ${created.surname || ''}`.trim(), actor: created, meta: { method: record.provider } });
        logActivity({ category: 'accessi', type: 'login', description: `Accesso riuscito con ${record.provider}`, actor: created, meta: { method: record.provider } });
        setTokenCookie(res, generateToken(created._id, created.email));
        return res.json({ message: 'Account creato: email e numero verificati ✓', user: sanitizeUser(created) });
    } catch (error) {
        console.error('Social complete error:', error.message);
        return res.status(500).json({ message: 'Completamento non riuscito. Riprova.' });
    }
});

const upsertSocialUser = async (profile) => {
    const email = normalizeEmail(profile.email);
    const externalId = profile.externalId ? String(profile.externalId) : null;
    const syntheticEmail = email.endsWith('@telegram.user');

    // 1) Identita' social gia' collegata: entra in quell'account,
    // anche se l'email del provider e' diversa o sintetica (Telegram).
    const byIdentity = await findByLinkedIdentity(profile.provider, externalId);
    // 2) Stessa email verificata: stesso account email+password/social.
    const byEmail = (!syntheticEmail && profile.emailVerified)
        ? await User.findOne({ email })
        : (syntheticEmail ? await User.findOne({ email }) : null);

    if (byIdentity && byEmail && String(byIdentity._id) !== String(byEmail._id)) {
        if (!await releaseOrphanIdentity(byIdentity, profile.provider)) {
            throw socialConflict(profile.provider);
        }
    }

    // Numero letto dal social gia' salvato su un account (es.
    // Telegram: numero condiviso = numero salvato nel Profilo):
    // e' lo stesso account, ci colleghiamo l'identita' social.
    // Se invece identita'/email puntano a un altro account, blocco.
    const socialPhone = profile.phone ? normalizePhone(profile.phone) : null;
    const byPhone = socialPhone ? await User.findOne({ phone: socialPhone }) : null;
    const candidate = byIdentity || byEmail;
    if (byPhone && candidate && String(byPhone._id) !== String(candidate._id)) {
        const err = new Error('Questo numero di telefono e\' gia\' collegato a un altro account del sito: accedi con quell\'account oppure rimuovi il numero dal suo Profilo.');
        err.status = 409;
        throw err;
    }

    let user = candidate || byPhone;
    if (user) {
        await applySocialPhone(user, profile);
        if (profile.emailVerified && !syntheticEmail && email === normalizeEmail(user.email)) {
            user.emailSource = profile.provider;
            if (!user.emailVerifiedAt) user.emailVerifiedAt = new Date();
        }
        user.isVerified = true;
        user.lastLogin = new Date();
        // Admin solo proprietario, in base all'email dell'account:
        // entrare via Telegram collegato non declassa/promuove nessuno.
        user.isAdmin = isAdminEmail(user.email);
        // Foto: Google aggiorna la sua; altri social solo riserva.
        // Manuale/Google non vengono mai sostituite da Telegram ecc.
        applySocialPicture(user, profile.provider, profile.picture);
        if (!user.linkedAccounts) user.linkedAccounts = {};
        if (externalId) user.linkedAccounts[profile.provider] = externalId;
        await user.save();
        return user;
    }

    // Nuovo utente social: account creato SOLO con email e numero
    // verificati. Email garantita dal provider conta; numero
    // Telegram condiviso conta; il resto si completa con codici.
    const providerEmailVerified = !syntheticEmail && isRealEmail(email) && !!profile.emailVerified;
    const providerPhoneVerified = !!(socialPhone && profile.provider === 'telegram');
    if (providerEmailVerified && providerPhoneVerified) {
        const created = new User({
            name: profile.name,
            surname: profile.surname || '',
            email,
            emailSource: profile.provider,
            emailVerifiedAt: new Date(),
            phone: socialPhone,
            phoneSource: profile.provider,
            phoneUpdatedAt: new Date(),
            phoneVerifiedAt: new Date(),
            phoneVerificationMethod: 'telegram',
            provider: profile.provider,
            linkedAccounts: { [profile.provider]: externalId || 'linked' },
            isAdmin: isAdminEmail(email),
            isVerified: true,
            lastLogin: new Date()
        });
        applySocialPicture(created, profile.provider, profile.picture);
        await created.save();
        return created;
    }
    const completionToken = crypto.randomBytes(32).toString('hex');
    const completion = await SocialCompletion.create({
        tokenHash: sha256Hex(completionToken),
        provider: profile.provider,
        externalId,
        name: profile.name,
        surname: profile.surname || '',
        email: isRealEmail(email) ? email : null,
        emailVerified: providerEmailVerified,
        phone: providerPhoneVerified ? socialPhone : null,
        phoneVerifiedMethod: providerPhoneVerified ? 'telegram' : null,
        picture: profile.picture || null,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
    return socialCompletionInfo(completion, completionToken);
};

// Collegamento da Profilo (utente gia' loggato): aggancia l'identita'
// social all'account corrente senza cambiare account/sessioni.
const linkSocialToCurrentUser = async (req, profile) => {
    const token = req.cookies?.token;
    if (!token) {
        const err = new Error('Sessione scaduta: accedi di nuovo e riprova a collegare l\'account.');
        err.status = 401;
        throw err;
    }
    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
        const err = new Error('Sessione scaduta: accedi di nuovo e riprova a collegare l\'account.');
        err.status = 401;
        throw err;
    }
    const user = await User.findById(decoded.userId);
    if (!user) {
        const err = new Error('Utente non trovato');
        err.status = 404;
        throw err;
    }
    const externalId = profile.externalId ? String(profile.externalId) : null;
    const other = await findByLinkedIdentity(profile.provider, externalId);
    if (other && String(other._id) !== String(user._id)) {
        if (!await releaseOrphanIdentity(other, profile.provider)) {
            throw socialConflict(profile.provider);
        }
    }
    // Email verificata del provider gia' usata da un altro account:
    // conflitto, non unione silenziosa di due account con dati propri.
    const email = normalizeEmail(profile.email);
    if (email && profile.emailVerified && !email.endsWith('@telegram.user') && email !== normalizeEmail(user.email)) {
        const emailOwner = await User.findOne({ email });
        if (emailOwner && String(emailOwner._id) !== String(user._id)) {
            const err = new Error(`L'email verificata di questo account ${profile.provider} appartiene gia' a un altro account del sito: accedi con quel metodo, entrerai nello stesso account di quell'email.`);
            err.status = 409;
            throw err;
        }
    }
    await applySocialPhone(user, profile);
    if (email && profile.emailVerified && email === normalizeEmail(user.email)) {
        user.emailSource = profile.provider;
    }
    // Collegare Google aggiorna la foto Google; collegare altri
    // social non sostituisce foto manuale/Google.
    applySocialPicture(user, profile.provider, profile.picture);
    if (!user.linkedAccounts) user.linkedAccounts = {};
    user.linkedAccounts[profile.provider] = externalId || 'linked';
    user.isVerified = true;
    await user.save();
    return user;
};

// Risolve login social o collegamento, secondo req.body.link.
const resolveSocialUser = async (req, profile) => (
    req.body?.link ? linkSocialToCurrentUser(req, profile) : upsertSocialUser(profile)
);

// Set Password for Social Users
app.post('/api/auth/set-password', verifyToken, async (req, res) => {
    const { password } = req.body; const userId = req.userId;
    if (!password || password.length < 8) return res.status(400).json({ message: 'La password deve avere almeno 8 caratteri.' });
    try {
        const user = await User.findById(userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });

        const salt = await bcrypt.genSalt(10);
        user.passwordHash = await bcrypt.hash(password, salt);
        await user.save();
        await revokeAllRememberedDevices(user._id, res);

        res.json({ message: "Password impostata correttamente. Ora puoi accedere anche via email." });
    } catch (error) {
        res.status(500).json({ message: "Errore durante il salvataggio della password" });
    }
});

// Forgot Password Request
app.post('/api/auth/forgot-password', async (req, res) => {
    const email = normalizeEmail(req.body.email);
    if (!email) return res.status(400).json({ message: 'Inserisci la tua email.' });
    try {
        const user = await User.findOne({ email });
        // Security: Don't reveal if user exists. Just say email sent.
        if (!user) {
            return res.json({ message: "Se l'email esiste, riceverai un link per il reset." });
        }

        if (email.endsWith('@telegram.user')) {
            return res.json({ message: "Se l'email esiste, riceverai un link per il reset." });
        }

        const token = crypto.randomBytes(32).toString('hex');
        user.resetPasswordToken = token;
        user.resetPasswordExpires = Date.now() + 3600000; // 1 hour
        await user.save();

        const { sendPasswordResetEmail } = require('./email');
        await sendPasswordResetEmail(user.email, user.name, token);

        res.json({ message: "Se l'email esiste, riceverai un link per il reset." });
    } catch (error) {
        console.error("Forgot Password Error:", error);
        res.status(500).json({ message: "Errore durante l'elaborazione della richiesta" });
    }
});

// Reset Password
app.post('/api/auth/reset-password', async (req, res) => {
    const { token, newPassword } = req.body;
    if (!token || !newPassword || newPassword.length < 8) return res.status(400).json({ message: 'Link non valido o password troppo corta (minimo 8 caratteri).' });
    try {
        const user = await User.findOne({
            resetPasswordToken: token,
            resetPasswordExpires: { $gt: Date.now() }
        });

        if (!user) {
            return res.status(400).json({ message: "Link di reset non valido o scaduto." });
        }

        const salt = await bcrypt.genSalt(10);
        user.passwordHash = await bcrypt.hash(newPassword, salt);
        user.isVerified = true;
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        await user.save();
        await revokeAllRememberedDevices(user._id, res);

        res.json({ message: "Password aggiornata con successo! Ora puoi accedere." });
    } catch (error) {
        console.error("Reset Password Error:", error);
        res.status(500).json({ message: "Errore durante il reset della password" });
    }
});

// Collegamento social: si fa dal Profilo con il flusso provider
// (link:true sugli endpoint /api/auth/<provider>), mai dichiarando
// un id a mano. Questo vecchio endpoint resta solo come errore chiaro.
app.post('/api/auth/link/:provider', verifyToken, async (req, res) => {
    return res.status(400).json({ message: 'Collega l\'account dal Profilo con il pulsante Collega del provider.' });
});

// Scollega un metodo social: solo se resta almeno un altro accesso.
app.post('/api/auth/unlink/:provider', verifyToken, async (req, res) => {
    const { provider } = req.params;
    if (!['google', 'github', 'discord', 'telegram'].includes(provider)) {
        return res.status(400).json({ message: 'Provider non valido.' });
    }
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: 'Utente non trovato' });
        const linked = user.linkedAccounts || {};
        const methods = [
            ...(user.passwordHash ? ['password'] : []),
            // Telefono+password resta un accesso se scolleghi un social.
            ...(user.phone && user.passwordHash ? ['phone'] : []),
            ...['google', 'github', 'discord', 'telegram'].filter(
                (p) => linked[p] || user.provider === p,
            ),
        ];
        if (!methods.includes(provider)) {
            return res.status(400).json({ message: `Account ${provider} non collegato.` });
        }
        if (methods.length <= 1) {
            return res.status(400).json({ message: 'Non puoi scollegare l\'unico metodo di accesso: imposta prima una password o collega un altro account.' });
        }
        if (!user.linkedAccounts) user.linkedAccounts = {};
        user.linkedAccounts[provider] = null;
        // Scollegare un social rimuove solo la sua foto: manuale
        // resta, Google resta se non e' Google a essere scollegato.
        refreshEffectivePicture(user);
        if (provider === 'google') user.googlePicture = null;
        if (user.fallbackPictureSource === provider) {
            user.fallbackPicture = null;
            user.fallbackPictureSource = null;
        }
        refreshEffectivePicture(user);
        if (user.provider === provider) {
            const remaining = methods.filter((m) => m !== provider);
            user.provider = remaining.includes('password') ? 'standard' : remaining[0];
        }
        await user.save();
        return res.json({ message: `Account ${provider} scollegato`, user: sanitizeUser(user) });
    } catch (error) {
        console.error('Unlink error:', error.message);
        return res.status(500).json({ message: 'Errore durante lo scollegamento' });
    }
});

// Google Auth: authorization-code redirect flow (new) + ID token (legacy)
app.post('/api/auth/google', async (req, res) => {
    const { token, code, redirect_uri: redirectUri } = req.body || {};
    if (!token && !code) {
        return res.status(400).json({ message: "Codice Google mancante. Riprova l'accesso." });
    }
    if (!process.env.GOOGLE_CLIENT_ID || (code && !process.env.GOOGLE_CLIENT_SECRET)) {
        console.error('Configurazione Google server incompleta');
        return res.status(500).json({ message: "Configurazione Google mancante sul server." });
    }
    try {
        let idToken = token;
        if (code) {
            if (!allowedCallback(redirectUri)) {
                return res.status(400).json({ message: "Redirect Google non valido." });
            }
            const tokenRes = await axios.post('https://oauth2.googleapis.com/token', new URLSearchParams({
                code,
                client_id: process.env.GOOGLE_CLIENT_ID,
                client_secret: process.env.GOOGLE_CLIENT_SECRET,
                redirect_uri: redirectUri,
                grant_type: 'authorization_code',
            }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
            idToken = tokenRes.data.id_token;
            if (!idToken) return res.status(401).json({ message: "Google non ha restituito un token valido." });
        }
        const ticket = await client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID });
        const payload = ticket.getPayload();
        if (!payload?.email) return res.status(400).json({ message: "Google non ha fornito un'email." });
        if (payload.email_verified !== true) return res.status(401).json({ message: "L'email Google non risulta verificata: verificala su Google o accedi con email e password." });
        const user = await resolveSocialUser(req, {
            name: payload.given_name || payload.name,
            surname: payload.family_name || '',
            email: payload.email,
            emailVerified: true,
            // Google di solito non fornisce il numero con gli scope
            // attuali: se un giorno arriva phone_number lo salviamo.
            phone: payload.phone_number || null,
            picture: payload.picture,
            provider: 'google',
            externalId: payload.sub
        });
        if (req.body?.link) return res.json({ message: 'Account Google collegato', linked: true, user: sanitizeUser(user) });
        const result = await handleTwoFactorCheck(user, req, 'Google');
        if (result.completionRequired) return res.json(result);
        if (result.requires2FA) {
            return res.json({ message: "2FA_REQUIRED", userId: result.userId, tempId: result.tempId });
        }
        const jwtToken = generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        setTokenCookie(res, jwtToken, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        res.json({ message: "Google login successful", user: result.user });
    } catch (error) {
        const googleError = error.response?.data?.error;
        console.error("Google Auth Error:", googleError || error.message);
        const messages = {
            redirect_uri_mismatch: "Redirect Google non autorizzato: aggiungi https://matty47ghigo-studios.it/callback in Google Cloud Console.",
            invalid_grant: "Codice Google scaduto o già usato. Riprova l'accesso.",
            invalid_client: "Configurazione Google server non valida.",
        };
        res.status(error.status || 401).json({ message: error.status ? error.message : (messages[googleError] || "Accesso Google non riuscito. Riprova.") });
    }
});

// GitHub Auth
app.post('/api/auth/github', async (req, res) => {
    const { code, redirect_uri: redirectUri } = req.body || {};
    if (!code) return res.status(400).json({ message: "Codice GitHub mancante. Riprova l'accesso." });
    if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) return res.status(500).json({ message: "Configurazione GitHub mancante sul server." });
    if (redirectUri && !allowedCallback(redirectUri)) return res.status(400).json({ message: "Redirect GitHub non valido." });
    try {
        const tokenRes = await axios.post('https://github.com/login/oauth/access_token', {
            client_id: process.env.GITHUB_CLIENT_ID,
            client_secret: process.env.GITHUB_CLIENT_SECRET,
            code,
            ...(redirectUri ? { redirect_uri: redirectUri } : {}),
        }, { headers: { Accept: 'application/json' } });
        if (!tokenRes.data.access_token) {
            return res.status(401).json({ message: "Accesso GitHub non riuscito: codice scaduto o redirect non autorizzato in GitHub OAuth App." });
        }
        const headers = { Authorization: `Bearer ${tokenRes.data.access_token}`, Accept: 'application/vnd.github+json' };
        const userRes = await axios.get('https://api.github.com/user', { headers });
        // Email associata all'account GitHub, anche privata: scope
        // user:email gia' chiesto in login. Prendiamo solo email
        // VERIFICATE (primaria prima); l'email pubblica del profilo
        // da sola non basta, potrebbe non essere verificata.
        // GitHub non fornisce il numero di telefono via API.
        let email = null;
        try {
            const emails = await axios.get('https://api.github.com/user/emails', { headers });
            email = (emails.data.find(e => e.primary && e.verified) || emails.data.find(e => e.verified) || {}).email || null;
        } catch { /* scope email non concesso: errore chiaro sotto */ }
        if (!email) return res.status(400).json({ message: "GitHub non ha fornito un'email verificata. Verifica l'email su GitHub, concedi l'accesso all'email, o usa un altro accesso." });
        const nameParts = (userRes.data.name || userRes.data.login).split(' ');
        const user = await resolveSocialUser(req, { name: nameParts[0], surname: nameParts.slice(1).join(' '), email: normalizeEmail(email), emailVerified: true, phone: userRes.data.phone || null, picture: userRes.data.avatar_url, provider: 'github', externalId: userRes.data.id.toString() });
        if (req.body?.link) return res.json({ message: 'Account GitHub collegato', linked: true, user: sanitizeUser(user) });
        const result = await handleTwoFactorCheck(user, req, 'GitHub');
        if (result.completionRequired) return res.json(result);
        if (result.requires2FA) return res.json({ message: "2FA_REQUIRED", userId: result.userId, tempId: result.tempId });
        setTokenCookie(res, generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS), result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        res.json({ message: "Accesso GitHub effettuato", user: result.user });
    } catch (error) {
        console.error("GitHub Auth Error:", error.response?.data?.error || error.message);
        res.status(error.status || 401).json({ message: error.status ? error.message : "Accesso GitHub non riuscito. Riprova." });
    }
});

// Discord Auth
app.post('/api/auth/discord', async (req, res) => {
    const { code, redirect_uri: requestedRedirect } = req.body || {};
    if (!code) return res.status(400).json({ message: "Codice Discord mancante. Riprova l'accesso." });

    if (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) {
        console.error('Discord credentials non configurate');
        return res.status(500).json({ message: "Configurazione Discord mancante" });
    }

    const redirectUri = requestedRedirect || 'https://matty47ghigo-studios.it/callback';
    if (!allowedCallback(redirectUri)) return res.status(400).json({ message: 'Redirect Discord non valido.' });

    try {
        const tokenRes = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({
            client_id: process.env.DISCORD_CLIENT_ID,
            client_secret: process.env.DISCORD_CLIENT_SECRET,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri
        }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });

        const userRes = await axios.get('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${tokenRes.data.access_token}` }
        });

        if (!userRes.data.email || userRes.data.verified !== true) {
            return res.status(400).json({ message: "Impossibile ottenere un'email verificata da Discord. Verifica l'email sul tuo account Discord o accedi con email e password." });
        }

        const picture = userRes.data.avatar
            ? `https://cdn.discordapp.com/avatars/${userRes.data.id}/${userRes.data.avatar}.png`
            : `https://cdn.discordapp.com/embed/avatars/${parseInt(userRes.data.id) % 5}.png`;

        const user = await resolveSocialUser(req, {
            name: userRes.data.global_name || userRes.data.username,
            surname: '',
            email: userRes.data.email,
            emailVerified: true,
            // Discord non fornisce il telefono con scope identify/email.
            phone: userRes.data.phone || null,
            picture: picture,
            provider: 'discord',
            externalId: userRes.data.id
        });
        if (req.body?.link) return res.json({ message: 'Account Discord collegato', linked: true, user: sanitizeUser(user) });

        const result = await handleTwoFactorCheck(user, req, 'Discord');
        if (result.completionRequired) return res.json(result);
        if (result.requires2FA) {
            return res.json({
                message: "2FA_REQUIRED",
                userId: result.userId,
                tempId: result.tempId
            });
        }

        const token = generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        setTokenCookie(res, token, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        res.json({ message: "Discord login successful", user: result.user });
    } catch (error) {
        console.error("Discord Auth Error:", error.response?.data || error.message);
        res.status(error.status || 401).json({ message: error.status ? error.message : "Accesso Discord non riuscito: codice scaduto o redirect non autorizzato nel Discord Developer Portal." });
    }
});

// Telegram Auth
app.post('/api/auth/telegram', async (req, res) => {
    const { id, first_name, last_name, username, photo_url, auth_date, hash } = req.body;

    if (!id || !auth_date || !hash) {
        return res.status(400).json({ message: "Dati Telegram mancanti" });
    }

    if (!process.env.TELEGRAM_BOT_TOKEN) {
        console.error('Telegram Bot Token non configurato');
        return res.status(500).json({ message: "Configurazione Telegram mancante" });
    }

    try {
        // Verify the hash using Telegram's algorithm
        // https://core.telegram.org/widgets/login#checking-authorization
        const botToken = process.env.TELEGRAM_BOT_TOKEN;

        // Create data check string by sorting parameters alphabetically
        const dataToCheck = ['id','first_name','last_name','username','photo_url','auth_date'].filter(key => req.body[key] !== undefined && req.body[key] !== '')
            .sort()
            .map(key => `${key}=${req.body[key]}`)
            .join('\n');

        // Create secret key from bot token
        const secretKey = crypto.createHash('sha256').update(botToken).digest();

        // Calculate the hash
        const calculatedHash = crypto
            .createHmac('sha256', secretKey)
            .update(dataToCheck)
            .digest('hex');

        // Compare hashes
        const a=Buffer.from(calculatedHash), b=Buffer.from(String(hash));
        if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) {
            return res.status(401).json({ message: "Verifica Telegram fallita" });
        }

        // Check if auth_date is not too old (24 hours)
        const authTimestamp = parseInt(auth_date);
        const currentTimestamp = Math.floor(Date.now() / 1000);
        if (!authTimestamp || authTimestamp > currentTimestamp + 300 || currentTimestamp - authTimestamp > 86400) {
            return res.status(401).json({ message: "Sessione Telegram scaduta" });
        }

        // Numero obbligatorio per entrare con Telegram: il vecchio
        // widget non puo' chiederlo, quindi passa solo chi ha gia'
        // il numero salvato sull'account collegato. Gli altri usano
        // il login tramite bot (Avvia + Condividi numero).
        const telegramAccount = await findByLinkedIdentity('telegram', id.toString());
        if (!telegramAccount?.phone) {
            return res.status(403).json({ message: 'Per entrare con Telegram devi condividere il tuo numero: usa il pulsante Telegram e premi Avvia sul bot, poi Condividi numero. Oppure accedi con email, telefono e password, o Google.' });
        }

        // Telegram doesn't provide email, so we create a unique one based on Telegram ID
        const telegramEmail = `telegram_${id}@telegram.user`;
        const picture = photo_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(first_name)}&background=0088cc&color=fff`;

        const user = await resolveSocialUser(req, {
            name: first_name || username || 'Telegram',
            surname: last_name || '',
            email: telegramEmail,
            picture: picture,
            provider: 'telegram',
            externalId: id.toString()
        });
        if (req.body?.link) return res.json({ message: 'Account Telegram collegato', linked: true, user: sanitizeUser(user) });

        const result = await handleTwoFactorCheck(user, req, 'Telegram');
        if (result.completionRequired) return res.json(result);
        if (result.requires2FA) {
            return res.json({
                message: "2FA_REQUIRED",
                userId: result.userId,
                tempId: result.tempId
            });
        }

        const token = generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        setTokenCookie(res, token, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        res.json({ message: "Telegram login successful", user: result.user });
    } catch (error) {
        console.error("Telegram Auth Error:", error.message);
        res.status(error.status || 500).json({ message: error.status ? error.message : `Errore Telegram: ${error.message}` });
    }
});

// --- Login Telegram tramite bot (alternativa al widget) ---
// Il widget oauth.telegram.org manda un messaggio di conferma che a
// volte non arriva. Qui il sito genera un token monouso, l'utente apre
// il bot con link profondo t.me/<bot>?start=login_<token> e preme
// Avvia: il webhook del bot conferma il token, il sito in polling
// completa il login con lo stesso upsert/2FA/cookie del widget.
const TELEGRAM_LOGIN_TTL_MS = 10 * 60 * 1000;
let telegramBotInfoCache = null; // { username, webhookReady, checkedAt }

const telegramApi = async (method, payload = {}) => {
    const res = await axios.post(
        `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`,
        payload,
        { timeout: 8000 },
    );
    return res.data;
};

// Secret del webhook derivato dal token del bot: deterministico,
// niente da salvare in env/DB, mai esposto al client.
const telegramWebhookSecret = () => crypto
    .createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN || '')
    .update('telegram-login-webhook')
    .digest('hex');

const telegramWebhookUrl = () => {
    const base = (process.env.APP_URL || 'https://matty47ghigo-studios.it').replace(/\/$/, '');
    return `${base}/api/auth/telegram/bot/webhook`;
};

// Username del bot da getMe (o env) + webhook: se il bot ha gia' un
// webhook verso un altro URL NON lo tocchiamo (potrebbe servire ad
// altro) e segnaliamo il conflitto; se non ne ha, lo impostiamo noi.
const ensureTelegramBot = async () => {
    if (!process.env.TELEGRAM_BOT_TOKEN) {
        const err = new Error('Configurazione Telegram mancante');
        err.status = 500;
        throw err;
    }
    if (telegramBotInfoCache && Date.now() - telegramBotInfoCache.checkedAt < 5 * 60 * 1000) {
        return telegramBotInfoCache;
    }
    let username = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
    if (!username) {
        const me = await telegramApi('getMe');
        username = me?.result?.username || '';
    }
    if (!username) {
        const err = new Error('Bot Telegram non configurato correttamente');
        err.status = 500;
        throw err;
    }
    const info = await telegramApi('getWebhookInfo');
    const currentUrl = info?.result?.url || '';
    const ourUrl = telegramWebhookUrl();
    if (currentUrl && currentUrl !== ourUrl) {
        const err = new Error('Il bot Telegram ha gia\' un webhook attivo verso un altro servizio: login via bot non attivato per non rompere quel servizio.');
        err.status = 409;
        err.code = 'TELEGRAM_WEBHOOK_CONFLICT';
        throw err;
    }
    if (currentUrl !== ourUrl) {
        await telegramApi('setWebhook', {
            url: ourUrl,
            secret_token: telegramWebhookSecret(),
            allowed_updates: ['message'],
            drop_pending_updates: false,
        });
    }
    telegramBotInfoCache = { username, webhookReady: true, checkedAt: Date.now() };
    return telegramBotInfoCache;
};

const hashLoginToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// 1) Il sito chiede un token e il link profondo al bot.
app.post('/api/auth/telegram/bot/start', async (req, res) => {
    try {
        const { username } = await ensureTelegramBot();
        // Rate limit ragionevole: max 5 token al minuto per IP.
        const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
        const ipHash = crypto.createHash('sha256').update(ip).digest('hex');
        const recent = await TelegramLoginToken.countDocuments({
            ipHash,
            createdAt: { $gt: new Date(Date.now() - 60 * 1000) },
        });
        if (recent >= 5) {
            return res.status(429).json({ message: 'Troppi tentativi di accesso Telegram. Aspetta un minuto e riprova.' });
        }
        const token = crypto.randomBytes(32).toString('base64url');
        const expiresAt = new Date(Date.now() + TELEGRAM_LOGIN_TTL_MS);
        await TelegramLoginToken.create({
            tokenHash: hashLoginToken(token),
            ipHash,
            status: 'pending',
            expiresAt,
        });
        res.json({
            token,
            botUsername: username,
            deepLink: `https://t.me/${username}?start=login_${token}`,
            expiresAt,
        });
    } catch (error) {
        console.error('Telegram bot login start error:', error.code || error.message);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Accesso Telegram non disponibile. Riprova.' });
    }
});

// 2) Webhook del bot: /start login_<token> chiede la condivisione
// OBBLIGATORIA del numero; solo il contatto proprio
// (contact.user_id == from.id) conferma il token e il login.
app.post('/api/auth/telegram/bot/webhook', async (req, res) => {
    const secret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    const expected = telegramWebhookSecret();
    const a = Buffer.from(secret);
    const b = Buffer.from(expected);
    if (!process.env.TELEGRAM_BOT_TOKEN || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ message: 'Webhook non autorizzato' });
    }
    try {
        const message = req.body?.message;
        const text = String(message?.text || '').trim();
        const from = message?.from;
        const chatId = message?.chat?.id;
        if (!from?.id || !chatId) return res.json({ ok: true });

        const reply = async (replyText, extra = {}) => {
            try { await telegramApi('sendMessage', { chat_id: chatId, text: replyText, ...extra }); } catch { /* best effort */ }
        };
        const askPhone = () => reply(
            'Ultimo passo obbligatorio: per entrare con Telegram devi condividere il tuo numero di telefono. Premi il pulsante qui sotto: il numero viene salvato sul tuo account Matty47ghigo Studios. Se non vuoi condividerlo, accedi dal sito con email, telefono e password, o Google.',
            {
                reply_markup: {
                    keyboard: [[{ text: '📱 Condividi numero', request_contact: true }]],
                    resize_keyboard: true,
                    one_time_keyboard: true,
                },
            },
        );

        // Contatto condiviso: conferma solo se e' il proprio numero.
        const contact = message?.contact;
        if (contact) {
            const record = await TelegramLoginToken.findOne({
                telegramId: String(from.id),
                status: 'awaiting-contact',
                expiresAt: { $gt: new Date() },
            }).sort({ createdAt: -1 });
            if (!record) {
                await reply('Nessun accesso in attesa: torna sul sito, premi il pulsante Telegram e poi Avvia qui sul bot.', { reply_markup: { remove_keyboard: true } });
                return res.json({ ok: true });
            }
            if (String(contact.user_id || '') !== String(from.id)) {
                await reply('Devi condividere il TUO numero con il pulsante Condividi numero, non un contatto della rubrica. Riprova:');
                await askPhone();
                return res.json({ ok: true });
            }
            const phone = normalizePhone(contact.phone_number);
            if (!phone) {
                await reply('Numero non valido. Riprova con il pulsante Condividi numero:');
                await askPhone();
                return res.json({ ok: true });
            }
            // Conflitti evidenti subito: numero su un account diverso
            // da quello collegato a questo Telegram (o viceversa).
            const [phoneOwner, telegramOwner] = await Promise.all([
                User.findOne({ phone }),
                findByLinkedIdentity('telegram', String(from.id)),
            ]);
            const conflict = (phoneOwner && telegramOwner && String(phoneOwner._id) !== String(telegramOwner._id))
                || (telegramOwner?.phone && telegramOwner.phone !== phone)
                || (phoneOwner?.linkedAccounts?.telegram && String(phoneOwner.linkedAccounts.telegram) !== String(from.id));
            if (conflict) {
                record.status = 'blocked';
                record.phone = phone;
                await record.save();
                await reply('Accesso bloccato: questo numero e\' gia\' collegato a un altro account, oppure il tuo account ha un numero diverso salvato. Accedi con email/telefono e password o Google e controlla il numero nel Profilo.', { reply_markup: { remove_keyboard: true } });
                return res.json({ ok: true });
            }
            record.status = 'confirmed';
            record.phone = phone;
            record.confirmedAt = new Date();
            await record.save();
            await reply('Numero ricevuto ✅ Accesso confermato: torna sul sito Matty47ghigo Studios, entrerai automaticamente in dashboard.', { reply_markup: { remove_keyboard: true } });
            return res.json({ ok: true });
        }

        const match = text.match(/^\/start(?:@\w+)?\s+login_([A-Za-z0-9_-]+)$/);
        if (!match) {
            // Messaggio mentre aspettiamo il numero: ricorda il passo.
            const waiting = await TelegramLoginToken.findOne({
                telegramId: String(from.id),
                status: 'awaiting-contact',
                expiresAt: { $gt: new Date() },
            });
            if (waiting) {
                await askPhone();
            } else if (/^\/start(?:@\w+)?$/.test(text)) {
                await reply('Ciao! Per accedere a Matty47ghigo Studios premi il pulsante Telegram sulla pagina di login del sito, poi torna qui e premi Avvia. Ti chiedero\' anche di condividere il numero: e\' obbligatorio per entrare con Telegram.');
            }
            return res.json({ ok: true });
        }

        const record = await TelegramLoginToken.findOneAndUpdate(
            {
                tokenHash: hashLoginToken(match[1]),
                status: 'pending',
                expiresAt: { $gt: new Date() },
            },
            {
                $set: {
                    status: 'awaiting-contact',
                    telegramId: String(from.id),
                    telegramUsername: from.username || '',
                    telegramFirstName: from.first_name || '',
                    telegramLastName: from.last_name || '',
                },
            },
            { new: true },
        );
        if (!record) {
            await reply('Questo link di accesso e\' scaduto o gia\' usato. Torna sul sito e premi di nuovo il pulsante Telegram.');
            return res.json({ ok: true });
        }
        await askPhone();
        return res.json({ ok: true });
    } catch (error) {
        console.error('Telegram bot webhook error:', error.message);
        // 200 comunque: Telegram ritenterebbe a vuoto per errori nostri.
        return res.json({ ok: true });
    }
});

// 3) Polling del sito: quando confermato, completa il login (monouso).
app.post('/api/auth/telegram/bot/poll', async (req, res) => {
    const token = String(req.body?.token || '');
    if (!token || token.length > 100) {
        return res.status(400).json({ message: 'Token di accesso Telegram non valido.' });
    }
    try {
        const record = await TelegramLoginToken.findOne({ tokenHash: hashLoginToken(token) });
        if (!record) return res.status(404).json({ message: 'Token di accesso Telegram non trovato. Riprova dal pulsante Telegram.' });
        if (record.status === 'used') return res.status(410).json({ message: 'Token di accesso Telegram gia\' usato. Riprova dal pulsante Telegram.' });
        if (record.expiresAt <= new Date()) {
            if (record.status !== 'expired') {
                record.status = 'expired';
                await record.save();
            }
            return res.status(410).json({ message: 'Accesso Telegram scaduto. Premi di nuovo il pulsante Telegram.' });
        }
        if (record.status === 'blocked') {
            return res.status(409).json({ message: 'Accesso Telegram bloccato: questo numero e\' gia\' collegato a un altro account, oppure il tuo account ha un numero diverso salvato. Accedi con email, telefono e password, o Google, e controlla il numero nel Profilo.' });
        }
        if (record.status === 'pending') return res.json({ status: 'pending', step: 'start' });
        if (record.status === 'awaiting-contact') return res.json({ status: 'pending', step: 'share-contact' });

        // Confermato: consumo atomico, cosi' il token vale una volta sola.
        const consumed = await TelegramLoginToken.findOneAndUpdate(
            { _id: record._id, status: 'confirmed' },
            { $set: { status: 'used', usedAt: new Date() } },
            { new: true },
        );
        if (!consumed) return res.status(410).json({ message: 'Token di accesso Telegram gia\' usato. Riprova dal pulsante Telegram.' });

        const telegramEmail = `telegram_${consumed.telegramId}@telegram.user`;
        const displayName = consumed.telegramFirstName || consumed.telegramUsername || 'Telegram';
        // Numero obbligatorio condiviso col bot: senza, niente login.
        if (!consumed.phone) {
            return res.status(403).json({ message: 'Per entrare con Telegram devi condividere il tuo numero sul bot. Oppure accedi con email, telefono e password, o Google.' });
        }
        const user = await resolveSocialUser(req, {
            name: displayName,
            surname: consumed.telegramLastName || '',
            email: telegramEmail,
            phone: consumed.phone,
            picture: `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0088cc&color=fff`,
            provider: 'telegram',
            externalId: consumed.telegramId,
        });
        if (req.body?.link) {
            return res.json({ status: 'confirmed', message: 'Account Telegram collegato', linked: true, user: sanitizeUser(user) });
        }
        const result = await handleTwoFactorCheck(user, req, 'Telegram');
        if (result.completionRequired) return res.json({ status: 'confirmed', ...result });
        if (result.requires2FA) {
            return res.json({ status: 'confirmed', message: '2FA_REQUIRED', userId: result.userId, tempId: result.tempId });
        }
        setTokenCookie(res, generateToken(result.user._id, result.user.email, result.sessionTtlMs || DEFAULT_SESSION_TTL_MS), result.sessionTtlMs || DEFAULT_SESSION_TTL_MS);
        return res.json({ status: 'confirmed', message: 'Telegram login successful', user: result.user });
    } catch (error) {
        console.error('Telegram bot login poll error:', error.message);
        return res.status(error.status || 500).json({ message: error.status ? error.message : 'Accesso Telegram non riuscito. Riprova.' });
    }
});

// --- Platform Helpers ---

const summarizeText = (text) => {
    // Advanced AI-like summarization
    const keywords = ['errore', 'problema', 'bug', 'crash', 'pagamento', 'account', 'login', 'email', 'ticket', 'ordine', 'impossibile', 'non funziona', 'aiuto', 'domanda'];

    // Clean text and extract potential topic
    const cleanText = text.replace(/[^\w\s]/gi, '').toLowerCase();
    let foundKeyword = keywords.find(k => cleanText.includes(k));

    let summary = '';

    if (foundKeyword) {
        summary += foundKeyword.charAt(0).toUpperCase() + foundKeyword.slice(1);
    } else {
        summary = 'Assistenza';
    }

    // Add context from first few words if readable
    const words = text.split(' ').filter(w => w.length > 3).slice(0, 3).join(' ');
    if (words && !summary.includes(words)) {
        summary += `: ${words}...`;
    } else {
        const firstSentence = text.split(/[.!?]/)[0];
        summary += `: ${firstSentence.substring(0, 30)}${firstSentence.length > 30 ? '...' : ''}`;
    }

    return summary;
};

// Solo il proprietario o un admin (utente dal JWT, mai da id nel body/header)
// Proprietario, se stesso, o personale con permesso utenti/ordini
// in lettura (le modifiche restano a se stesso/proprietario: vedi
// requireSelfOrOwner sotto per PATCH/DELETE profilo e pagamenti).
const requireSelfOrAdmin = async (req, res, next) => {
    try {
        if (String(req.params.id) === String(req.userId)) return next();
        const access = await getAccess(req.userId);
        if (access && (access.isOwner || access.has('users.view') || access.has('orders.view'))) return next();
        return res.status(403).json({ message: 'Accesso negato' });
    } catch (e) { return res.status(500).json({ message: 'Errore verifica permessi' }); }
};
const requireSelfOrOwner = async (req, res, next) => {
    try {
        if (String(req.params.id) === String(req.userId)) return next();
        const access = await getAccess(req.userId);
        if (access && access.isOwner) return next();
        return res.status(403).json({ message: 'Accesso negato' });
    } catch (e) { return res.status(500).json({ message: 'Errore verifica permessi' }); }
};

// --- Platform Routes ---

// --- Bot ticket: collegamento automatico ordine via codice ---
// Il cliente scrive il codice ordine/transazione (orderNumber,
// paymentId o sessione Stripe) nel ticket: colleghiamo solo se
// l'ordine e' suo (userId dal token) o e' un ordine guest con la
// stessa email dell'account (in quel caso lo agganciamo all'account).
// Mai ordini di altri utenti.
const findOrderByCodeForUser = async (code, user) => {
    const clean = String(code || '').trim();
    if (!clean || clean.length < 4 || clean.length > 200) return null;
    const conditions = [
        { orderNumber: clean },
        { paymentId: clean },
        { stripeSessionId: clean },
    ];
    if (/^[a-f0-9]{24}$/i.test(clean)) conditions.push({ _id: clean });
    const order = await Order.findOne({ $or: conditions });
    if (!order) return null;
    const accountEmail = String(user?.email || '').trim().toLowerCase();
    const orderEmails = [order.billingInfo?.email, order.receiptEmail]
        .map((e) => String(e || '').trim().toLowerCase()).filter(Boolean);
    const emailMatch = accountEmail && orderEmails.includes(accountEmail);
    if (order.userId && String(order.userId) === String(user._id)) return order;
    if (!order.userId && emailMatch) {
        order.userId = user._id;
        await order.save();
        return order;
    }
    return null;
};

// Cerca un codice ordine dentro un testo libero del cliente.
const findOrderInTextForUser = async (text, user) => {
    const tokens = String(text || '').match(/[A-Za-z0-9][A-Za-z0-9_-]{3,}/g) || [];
    for (const token of [...new Set(tokens)].slice(0, 30)) {
        // eslint-disable-next-line no-await-in-loop
        const order = await findOrderByCodeForUser(token, user);
        if (order) return order;
    }
    return null;
};

const BOT_ASK_CODE = 'Ciao! Sono il bot automatico di Matty47ghigo Studios. Hai gia acquistato qualcosa? Se si, scrivi qui il codice del tuo ordine/transazione (lo trovi nella email di conferma o in Dashboard -> Ordini) e collego subito ticket, ordine e Area Download. Se invece e assistenza generale senza acquisto, scrivi pure "assistenza generale" e descrivi il problema: ti risponderemo qui in chat.';
const botLinkedMessage = (order) => `Perfetto, ho collegato questo ticket al tuo ordine ${order.orderNumber || ''}. Stato consegna: ${order.deliveryStatus === 'completed' ? 'Ordine completato' : 'In attesa'}. Raccontaci qui in chat come vuoi il prodotto: quando sara pronto troverai file, link e accessi nella tua Area Download (Dashboard -> Download). Questa chat resta attiva e legata al tuo ordine.`;

app.get('/api/tickets', verifyToken, async (req, res) => {
    try {
        const access = await getAccess(req.userId);
        const filter = access && access.has('tickets.view') ? {} : { userId: req.userId };
        const tickets = await Ticket.find(filter)
            .populate('userId', 'name surname email picture isAdmin')
            .populate('messages.senderId', 'name picture') // Populate sender info
            .sort({ createdAt: -1 });
        res.json(tickets);
    } catch (error) {
        res.status(500).json({ message: "Error fetching tickets" });
    }
});

app.post('/api/tickets', verifyToken, async (req, res) => {
    const { problem } = req.body; const userId = req.userId;
    if (!problem || !String(problem).trim()) return res.status(400).json({ message: 'Descrivi la tua richiesta' });
    try {
        const user = await User.findById(userId);
        // Collegamento automatico: orderId da checkout/ordini, codice
        // ordine scritto nel form, o codice dentro il testo del ticket.
        let order = null;
        if (req.body.orderId) {
            const byId = await Order.findById(req.body.orderId).catch(() => null);
            if (byId && String(byId.userId) === String(userId)) order = byId;
        }
        if (!order && req.body.orderCode) order = await findOrderByCodeForUser(req.body.orderCode, user);
        if (!order) order = await findOrderInTextForUser(problem, user);

        // Se esiste gia' un ticket per questo ordine (aperto o chiuso
        // dall'admin), riapri/continua la stessa conversazione invece
        // di crearne una scollegata.
        if (order) {
            const existing = await Ticket.findOne({ userId, orderId: order._id }).sort({ createdAt: -1 });
            if (existing) {
                const wasClosed = existing.status === 'closed';
                existing.messages.push({ senderId: userId, role: 'user', content: problem, date: new Date() });
                existing.messages.push({
                    role: 'bot',
                    content: wasClosed
                        ? `Ticket riaperto per l'ordine ${order.orderNumber || ''}. Stato consegna: ${order.deliveryStatus === 'completed' ? 'Ordine completato' : 'In attesa'}. Continuiamo qui la stessa conversazione collegata al tuo ordine e alla tua Area Download.`
                        : botLinkedMessage(order),
                    date: new Date()
                });
                existing.status = 'open';
                await existing.save();
                logActivity({ category: 'ticket', type: wasClosed ? 'ticket_reopened' : 'ticket_message', description: wasClosed ? `Ticket riaperto: ${existing.subject || 'assistenza'}` : `Nuovo messaggio nel ticket: ${existing.subject || 'assistenza'}`, actor: user, targetUserId: userId, meta: { ticketId: String(existing._id) } });
                await existing.populate('messages.senderId', 'name picture');
                return res.json(existing);
            }
        }

        const subject = summarizeText(problem);
        const messages = [{
            senderId: userId,
            role: 'user',
            content: problem,
            date: new Date()
        }];
        // Bot automatico: conferma collegamento o chiede il codice.
        messages.push({
            role: 'bot',
            content: order ? botLinkedMessage(order) : BOT_ASK_CODE,
            date: new Date()
        });
        const ticket = await Ticket.create({
            userId,
            orderId: order ? order._id : null,
            orderNumber: order ? (order.orderNumber || null) : null,
            subject,
            status: order ? 'open' : 'answered',
            messages
        });

        logActivity({ category: 'ticket', type: 'ticket_opened', description: `Nuovo ticket aperto: ${subject}`, actor: user, targetUserId: userId, meta: { ticketId: String(ticket._id), orderNumber: ticket.orderNumber || '' } });
        await ticket.populate('messages.senderId', 'name picture');
        await sendAdminNotification(user.name, subject, problem, ticket._id);
        res.json(ticket);
    } catch (error) {
        console.error("Ticket init error:", error);
        res.status(500).json({ message: "Error creating ticket" });
    }
});

// Riapri/continua il ticket di un ordine con il codice transazione.
// Verifica: ordine esistente e dell'utente (o guest con sua email).
app.post('/api/tickets/reopen', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        const order = await findOrderByCodeForUser(req.body?.orderCode, user)
            || await findOrderInTextForUser(req.body?.orderCode, user);
        if (!order) return res.status(404).json({ message: 'Codice ordine non trovato o non collegato al tuo account. Controlla il codice e riprova.' });
        const note = String(req.body?.problem || '').trim();
        let ticket = await Ticket.findOne({ userId: req.userId, orderId: order._id }).sort({ createdAt: -1 });
        if (!ticket) {
            ticket = await Ticket.create({
                userId: req.userId,
                orderId: order._id,
                orderNumber: order.orderNumber || null,
                subject: summarizeText(note || `Assistenza ordine ${order.orderNumber || ''}`),
                status: 'open',
                messages: [],
            });
        }
        const wasClosed = ticket.status === 'closed';
        if (note) ticket.messages.push({ senderId: req.userId, role: 'user', content: note, date: new Date() });
        ticket.messages.push({
            role: 'bot',
            content: wasClosed
                ? `Ticket riaperto per l'ordine ${order.orderNumber || ''}. Stato consegna: ${order.deliveryStatus === 'completed' ? 'Ordine completato' : 'In attesa'}. Continuiamo qui la stessa conversazione collegata al tuo ordine e alla tua Area Download.`
                : botLinkedMessage(order),
            date: new Date(),
        });
        ticket.status = 'open';
        await ticket.save();
        logActivity({ category: 'ticket', type: wasClosed ? 'ticket_reopened' : 'ticket_message', description: wasClosed ? `Ticket riaperto: ${ticket.subject || 'assistenza'}` : `Ticket assistenza aggiornato: ${ticket.subject || 'assistenza'}`, actor: user, targetUserId: req.userId, meta: { ticketId: String(ticket._id), orderNumber: ticket.orderNumber || '' } });
        await ticket.populate('messages.senderId', 'name picture');
        res.json(ticket);
    } catch (error) {
        console.error('Ticket reopen error:', error);
        res.status(500).json({ message: 'Errore riapertura ticket' });
    }
});

app.get('/api/orders', verifyToken, requirePermission('orders.view'), async (req, res) => {
    try {
        const orders = await Order.find().populate('userId', 'name surname email picture isAdmin').sort({ date: -1 });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ message: "Error fetching orders" });
    }
});

app.get('/api/users', verifyToken, requirePermission('users.view'), async (req, res) => {
    try {
        const users = await User.find().select('-passwordHash -twoFactorSecret -twoFactorPendingSecret -twoFactorPendingExpires -twoFactorBackupCodes -tempAuthCode -resetPasswordToken -verificationToken -phone').populate('staffRoleId', 'name permissions').sort({ lastLogin: -1 }).lean();
        // Ticket collegati e consegne download per ogni utente: Mattia
        // li vede nell'elenco utenti e carica il file sul cliente.
        const [tickets, deliveries] = await Promise.all([
            Ticket.find().select('userId subject status orderId orderNumber createdAt').sort({ createdAt: -1 }).lean(),
            Delivery.find().select('userId title fileName size status createdAt').sort({ createdAt: -1 }).lean(),
        ]);
        const byUser = (rows) => {
            const map = {};
            for (const row of rows) {
                const key = String(row.userId || '');
                if (!map[key]) map[key] = [];
                map[key].push(row);
            }
            return map;
        };
        const ticketsByUser = byUser(tickets);
        const deliveriesByUser = byUser(deliveries);
        for (const user of users) {
            user.isAdmin = !!user.isAdmin && isAdminEmail(user.email);
            user.isOwner = user.isAdmin;
            user.staffRole = (!user.isAdmin && user.staffRoleId && user.staffRoleId.name)
                ? { _id: user.staffRoleId._id, name: user.staffRoleId.name, permissions: user.staffRoleId.permissions || [] }
                : null;
            const userTickets = ticketsByUser[String(user._id)] || [];
            user.tickets = userTickets;
            user.ticketsCount = userTickets.length;
            user.openTicketsCount = userTickets.filter((t) => t.status !== 'closed').length;
            const userDeliveries = deliveriesByUser[String(user._id)] || [];
            user.deliveriesCount = userDeliveries.filter((d) => d.status === 'ready').length;
        }
        res.json(users);
    } catch (error) {
        res.status(500).json({ message: "Error fetching users" });
    }
});

app.patch('/api/users/:id/role', verifyToken, isAdmin, async (req, res) => {
    const { isAdmin } = req.body;
    try {
        const target = await User.findById(req.params.id).select('email isAdmin');
        if (!target) return res.status(404).json({ message: 'Utente non trovato' });
        // Admin solo Mattia: non assegnabile ad altre email, e il suo
        // account non puo' essere declassato (niente lock-out).
        if (isAdmin && !isAdminEmail(target.email)) {
            return res.status(400).json({ message: 'Solo l\'account di Mattia puo\' essere admin' });
        }
        if (!isAdmin && isAdminEmail(target.email)) {
            return res.status(400).json({ message: 'L\'account admin di Mattia non puo\' essere declassato' });
        }
        const user = await User.findByIdAndUpdate(req.params.id, { isAdmin: !!isAdmin }, { new: true });
        res.json(user);
    } catch (error) {
        res.status(500).json({ message: "Errore aggiornamento ruolo" });
    }
});

app.patch('/api/users/:id/ban', verifyToken, isAdmin, async (req, res) => {
    const { isBanned } = req.body;
    try {
        const user = await User.findByIdAndUpdate(req.params.id, { isBanned }, { new: true });
        res.json(user);
    } catch (error) {
        res.status(500).json({ message: "Errore ban utente" });
    }
});

// --- User Profile Update ---
app.patch('/api/users/:id', verifyToken, requireSelfOrOwner, async (req, res) => {
    const { address, cap, picture, pictureAction, name, surname, email } = req.body;
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        if (address !== undefined) user.address = address;
        if (cap !== undefined) user.cap = cap;
        if (name !== undefined) user.name = name;
        if (surname !== undefined) user.surname = surname;
        if (email !== undefined && normalizeEmail(email) !== normalizeEmail(user.email)) {
            return res.status(400).json({ code: 'email_verification_required', message: 'Per aggiungere o cambiare email usa la verifica con codice nel Profilo.' });
        }

        // Foto profilo con priorita' manuale > Google > altro social.
        refreshEffectivePicture(user);
        if (pictureAction === 'manual') {
            const value = cleanPicture(picture);
            if (!value) return res.status(400).json({ message: 'Immagine profilo non valida.' });
            user.manualPicture = value;
        } else if (pictureAction === 'google' || pictureAction === 'remove-manual') {
            if (pictureAction === 'google' && !user.googlePicture) {
                return res.status(400).json({ message: 'Nessuna foto Google salvata: accedi una volta con Google per usarla.' });
            }
            user.manualPicture = null;
        } else if (picture !== undefined) {
            // Compatibilita' vecchia UI, che rimandava la foto
            // attuale a ogni salvataggio: se e' quella gia'
            // effettiva/Google, non trasformarla in manuale fissa.
            const value = cleanPicture(picture);
            if (!value) {
                user.manualPicture = null;
            } else if (value !== user.picture && value !== user.googlePicture) {
                user.manualPicture = value;
            }
        }
        refreshEffectivePicture(user);

        // Telefono per accedere anche col numero: vuoto = rimuovi,
        // altrimenti normalizzato e unico tra gli account. Numero
        // nuovo/modificato da se stessi con verifica SMS attiva:
        // serve codice TopSMS verificato. Stesso numero, rimozione
        // e modifica del proprietario su altri account: nessun SMS.
        let phoneRecord = null;
        if (req.body.phone !== undefined) {
            if (!String(req.body.phone || '').trim()) {
                if (Array.isArray(user.twoFactorMethods)) user.twoFactorMethods = user.twoFactorMethods.filter((m) => m !== 'sms');
                user.phone = null;
                user.phoneSource = null;
                user.phoneUpdatedAt = new Date();
                user.phoneVerifiedAt = null;
                user.phoneVerificationMethod = null;
            } else {
                const phone = normalizePhone(req.body.phone);
                if (!phone) return res.status(400).json({ message: 'Numero di telefono non valido: scrivilo con prefisso, es. +39 331 1234567.' });
                const phoneOwner = await User.findOne({ phone });
                if (phoneOwner && String(phoneOwner._id) !== String(req.params.id)) {
                    return res.status(409).json({ message: 'Questo numero di telefono e\' gia\' collegato a un altro account.' });
                }
                const isSelf = String(req.userId) === String(req.params.id);
                if (phone !== user.phone && isSelf && isSmsVerificationConfigured()) {
                    phoneRecord = await findVerifiedPhoneRecord(req.body.phoneVerificationToken, { purpose: 'profile', phone, userId: req.params.id });
                    if (!phoneRecord) {
                        return res.status(400).json({ code: 'sms_verification_required', message: 'Verifica il nuovo numero con il codice SMS prima di salvarlo.' });
                    }
                }
                if (phone !== user.phone) {
                    if (Array.isArray(user.twoFactorMethods)) user.twoFactorMethods = user.twoFactorMethods.filter((m) => m !== 'sms');
                    user.phoneVerifiedAt = phoneRecord ? new Date() : null;
                    user.phoneVerificationMethod = phoneRecord ? 'sms' : null;
                }
                user.phone = phone;
                user.phoneSource = 'profilo';
                user.phoneUpdatedAt = new Date();
            }
        }

        await user.save();
        if (phoneRecord) { phoneRecord.consumedAt = new Date(); await phoneRecord.save(); }
        res.json({ user: sanitizeUser(user) });
    } catch (error) {
        if (error.code === 11000 && error.keyPattern?.phone) {
            return res.status(409).json({ message: 'Questo numero di telefono e\' gia\' collegato a un altro account.' });
        }
        console.error("Profile update error:", error);
        res.status(500).json({ message: "Errore aggiornamento profilo" });
    }
});

// --- Dati di fatturazione salvati in MongoDB (utente loggato) ---
// L'utente è identificato dal token JWT (req.userId), mai da un id in body:
// i dati restano sul suo profilo e sopravvivono a reload e cambi di dispositivo.
const BILLING_FIELDS = ["firstName", "lastName", "fullName", "email", "phone", "company", "address", "city", "postalCode", "country", "vatNumber"];

app.get('/api/users/me/billing', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId).select('billingInfo');
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        res.json({ billingInfo: user.billingInfo || null });
    } catch (error) {
        console.error("Billing load error:", error);
        res.status(500).json({ message: "Errore caricamento fatturazione" });
    }
});

app.patch('/api/users/me/billing', verifyToken, async (req, res) => {
    try {
        const billingInfo = {};
        for (const field of BILLING_FIELDS) {
            if (req.body[field] !== undefined) billingInfo[field] = req.body[field];
        }
        const user = await User.findByIdAndUpdate(
            req.userId,
            { billingInfo },
            { new: true },
        ).select('billingInfo');
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        res.json({ billingInfo: user.billingInfo });
    } catch (error) {
        console.error("Billing save error:", error);
        res.status(500).json({ message: "Errore salvataggio fatturazione" });
    }
});

// --- Ticket Messaging & Status ---

app.post('/api/tickets/:id/message', verifyToken, async (req, res) => {
    const { content } = req.body; const userId = req.userId;
    try {
        const access = await getAccess(req.userId);
        const isStaff = !!(access && access.has('tickets.reply'));
        const role = isStaff ? 'admin' : 'user';
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ message: "Ticket not found" });
        if (role !== 'admin' && String(ticket.userId) !== String(req.userId)) return res.status(403).json({ message: 'Accesso negato' });

        ticket.messages.push({
            senderId: userId,
            role,
            content,
            date: new Date()
        });

        // Bot: se il ticket non e' ancora collegato e il cliente scrive
        // il codice ordine/transazione in chat, collega in automatico
        // (solo ordini suoi o guest con la sua email).
        if (role === 'user' && !ticket.orderId) {
            const meUser = await User.findById(userId);
            const order = await findOrderInTextForUser(content, meUser);
            if (order) {
                ticket.orderId = order._id;
                ticket.orderNumber = order.orderNumber || null;
                ticket.messages.push({ role: 'bot', content: botLinkedMessage(order), date: new Date() });
            }
        }

        if (role === 'user') {
            ticket.status = 'open';
        } else if (role === 'admin') {
            ticket.status = 'answered';
        }

        await ticket.save();
        const sender = await User.findById(userId).select('name surname email').lean().catch(() => null);
        logActivity({ category: role === 'admin' ? 'assistenza' : 'ticket', type: role === 'admin' ? 'ticket_reply_staff' : 'ticket_message', description: role === 'admin' ? `Assistenza ha risposto al ticket: ${ticket.subject || 'assistenza'}` : `Nuovo messaggio nel ticket: ${ticket.subject || 'assistenza'}`, actor: sender, targetUserId: ticket.userId, meta: { ticketId: String(ticket._id) } });
        await ticket.populate('messages.senderId', 'name picture'); // Populate for return

        res.json(ticket);
    } catch (error) {
        res.status(500).json({ message: "Error adding message" });
    }
});

app.patch('/api/tickets/:id', async (req, res) => {
    const { status, rating, feedbackComment } = req.body;
    const doPatch = async () => {
    try {
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ message: "Ticket non trovato" });
        if (status && !req.isAdminUser && String(ticket.userId) !== String(req.userId)) return res.status(403).json({ message: 'Accesso negato' });

        if (status) ticket.status = status;
        if (rating) ticket.rating = rating;
        if (feedbackComment !== undefined) ticket.feedbackComment = feedbackComment;

        await ticket.save();
        if (status) {
            const actor = req.userId ? await User.findById(req.userId).select('name surname email').lean().catch(() => null) : null;
            const label = { closed: 'Ticket chiuso', open: 'Ticket riaperto', answered: 'Ticket segnato come risposto' }[status] || `Ticket aggiornato (${status})`;
            logActivity({ category: req.isAdminUser ? 'assistenza' : 'ticket', type: `ticket_${status}`, description: `${label}: ${ticket.subject || 'assistenza'}`, actor, targetUserId: ticket.userId, meta: { ticketId: String(ticket._id), status } });
        }
        await ticket.populate('messages.senderId', 'name picture'); // Populate for return

        if (status === 'closed') {
            const user = await User.findById(ticket.userId);
            if (user && user.email) {
                await sendTicketClosedEmail(user.email, user.name, ticket._id);
            }
        }

        res.json(ticket);
    } catch (error) {
        res.status(500).json({ message: "Errore durante l'aggiornamento del ticket" });
    }
    };
    if (!status) return doPatch(); // solo feedback pubblico (rating/commento)
    return verifyToken(req, res, async () => {
        const access = await getAccess(req.userId);
        req.isAdminUser = !!(access && access.has('tickets.reply'));
        return doPatch();
    });
});

// Collega un ticket a un ordine (admin): utile quando il cliente ha
// scritto il codice ordine/transazione nel ticket senza collegamento
// automatico. Ordine e ticket devono essere dello stesso utente.
app.patch('/api/tickets/:id/link-order', verifyToken, requirePermission('tickets.reply'), async (req, res) => {
    try {
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ message: 'Ticket non trovato' });
        if (!req.body.orderId) {
            ticket.orderId = null;
            ticket.orderNumber = null;
        } else {
            const order = await Order.findById(req.body.orderId).select('userId orderNumber');
            if (!order) return res.status(404).json({ message: 'Ordine non trovato' });
            if (String(order.userId) !== String(ticket.userId)) {
                return res.status(400).json({ message: 'Ordine e ticket sono di utenti diversi' });
            }
            ticket.orderId = order._id;
            ticket.orderNumber = order.orderNumber || null;
        }
        await ticket.save();
        res.json(ticket);
    } catch (error) {
        console.error('Ticket link-order error:', error);
        res.status(500).json({ message: 'Errore collegamento ticket-ordine' });
    }
});

// Get Recent Feedback (for admin dashboard)
app.get('/api/feedback/recent', async (req, res) => {
    try {
        const feedbackTickets = await Ticket.find({
            rating: { $ne: null },
            feedbackComment: { $ne: null, $ne: '' }
        })
            .populate('userId', 'name picture')
            .sort({ createdAt: -1 })
            .limit(5);

        res.json(feedbackTickets);
    } catch (error) {
        console.error("Feedback fetch error:", error);
        res.status(500).json({ message: "Errore caricamento feedback" });
    }
});

// Get User Orders
app.get('/api/users/:id/orders', verifyToken, requireSelfOrAdmin, async (req, res) => {
    try {
        const orders = await Order.find({ userId: req.params.id }).sort({ date: -1 });
        res.json(orders);
    } catch (error) {
        console.error("Orders fetch error:", error);
        res.status(500).json({ message: "Errore caricamento ordini" });
    }
});

// --- User Payments ---
app.get('/api/users/:id/payments', verifyToken, requireSelfOrAdmin, async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        res.json(user.paymentMethods || []);
    } catch (error) {
        res.status(500).json({ message: "Errore caricamento pagamenti" });
    }
});

app.post('/api/users/:id/payments', verifyToken, requireSelfOrOwner, async (req, res) => {
    const { type, last4, brand } = req.body;
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });

        const newMethod = { type, last4, brand };
        user.paymentMethods.push(newMethod);
        await user.save();
        res.json(user.paymentMethods);
    } catch (error) {
        res.status(500).json({ message: "Errore aggiunta pagamento" });
    }
});

app.delete('/api/users/:id/payments/:paymentId', verifyToken, requireSelfOrOwner, async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });

        user.paymentMethods = user.paymentMethods.filter(m => m._id.toString() !== req.params.paymentId);
        await user.save();
        res.json(user.paymentMethods);
    } catch (error) {
        res.status(500).json({ message: "Errore eliminazione pagamento" });
    }
});

// --- Admin Utility ---

app.post('/api/admin/reset', verifyToken, isAdmin, async (req, res) => {
    const { password } = req.body;
    // Simple safety check: match admin setup or env password (in a real app this would use JWT auth)
    if (password !== process.env.ADMIN_RESET_PASSWORD) {
        return res.status(401).json({ message: "Autorizzazione negata" });
    }

    try {
        await Ticket.deleteMany({});
        await Order.deleteMany({});

        // Reset stats
        let stats = await Stats.findOne();
        if (stats) {
            stats.visitors = 0;
            stats.registeredUsers = await User.countDocuments();
            stats.orders = 0;
            stats.lastUpdated = new Date();
            await stats.save();
        }

        res.json({ message: "Database resettato con successo (Ticket e Ordini eliminati)" });
    } catch (error) {
        console.error("Reset error:", error);
        res.status(500).json({ message: "Errore durante il reset del database" });
    }
});

// --- Enhanced Danger Zone & Security ---

// User Account Deletion
app.delete('/api/users/:id', verifyToken, requireSelfOrOwner, async (req, res) => {
    const { password } = req.body;
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });

        // Verify password
        if (user.provider === 'standard' || user.passwordHash) {
            if (!user.passwordHash) return res.status(400).json({ message: 'Imposta prima una password dal profilo per disattivare la 2FA.' });
        const isMatch = await bcrypt.compare(password || '', user.passwordHash);
            if (!isMatch) return res.status(401).json({ message: "Password non corretta. Impossibile eliminare l'account." });
        }

        // Cleanup user data
        await Ticket.deleteMany({ userId: user._id });
        await Order.deleteMany({ userId: user._id });
        await User.findByIdAndDelete(user._id);

        res.json({ message: "Il tuo account e tutti i dati associati sono stati eliminati permanentemente." });
    } catch (error) {
        res.status(500).json({ message: "Errore durante l'eliminazione dell'account" });
    }
});

// Admin Hard Reset (Wipe everything except SuperAdmin)
app.post('/api/admin/hard-reset', verifyToken, isAdmin, async (req, res) => {
    const { password } = req.body;
    if (password !== process.env.ADMIN_RESET_PASSWORD) {
        return res.status(401).json({ message: "Autorizzazione negata. Password di hard reset errata." });
    }

    try {
        await Ticket.deleteMany({});
        await Order.deleteMany({});
        await Product.deleteMany({});
        // Delete all users EXCEPT the primary admin
        await User.deleteMany({ email: { $ne: 'mattiaghigo60@gmail.com' } });

        // Reset stats
        let stats = await Stats.findOne();
        if (stats) {
            stats.visitors = 0;
            stats.registeredUsers = 1;
            stats.orders = 0;
            stats.lastUpdated = new Date();
            await stats.save();
        }

        res.json({ message: "HARD RESET COMPLETATO. Tutti gli utenti (eccetto admin), ticket, ordini e prodotti shop sono stati eliminati." });
    } catch (error) {
        res.status(500).json({ message: "Errore durante l'hard reset" });
    }
});

// Stato 2FA per la dashboard (Profilo -> Sicurezza / 2FA).
// App + email gia' attive restano intatte: si aggiunge solo SMS.
app.get('/api/auth/2fa/status', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        res.json({
            enabled: !!user.isTwoFactorEnabled,
            methods: effectiveTwoFactorMethods(user),
            available: twoFactorAvailability(user, { smsConfigured: isSmsVerificationConfigured() }),
            backupCodesCount: (user.twoFactorBackupCodes || []).length,
            hasPassword: !!user.passwordHash,
            email: user.email || null,
            emailMasked: maskEmail(user.email),
            phoneMasked: maskPhone(user.phone),
            phoneVerified: !!(user.phone && user.phoneVerifiedAt),
            smsConfigured: isSmsVerificationConfigured(),
            rememberedDevices: await (async () => {
                const currentToken = rememberedDeviceTokenFromReq(req);
                const currentHash = currentToken ? sha256Hex(currentToken) : null;
                const devices = await RememberedDevice.find({ userId: user._id, expiresAt: { $gt: new Date() } })
                    .sort({ lastUsedAt: -1 }).lean();
                return devices.map((d) => ({
                    id: String(d._id),
                    userAgent: d.userAgent || '',
                    createdAt: d.createdAt,
                    lastUsedAt: d.lastUsedAt,
                    expiresAt: d.expiresAt,
                    current: !!currentHash && d.tokenHash === currentHash,
                }));
            })(),
        });
    } catch (error) {
        res.status(500).json({ message: "Errore lettura stato 2FA" });
    }
});

// Revoca dispositivi ricordati da Profilo -> Sicurezza:
// singolo (id) oppure tutti. Se revoco questo browser, il
// cookie viene anche cancellato.
app.post('/api/auth/2fa/remembered-devices/revoke', verifyToken, async (req, res) => {
    try {
        if (req.body.all === true) {
            await revokeAllRememberedDevices(req.userId, res);
            const u = await User.findById(req.userId).select('name surname email').lean().catch(() => null);
            logActivity({ category: 'account', type: 'devices_revoked', description: 'Tutti i dispositivi ricordati scollegati', actor: u });
            return res.json({ message: 'Tutti i dispositivi ricordati sono stati scollegati: al prossimo accesso servirà di nuovo il codice 2FA.' });
        }
        const id = String(req.body.id || '');
        if (!/^[a-f0-9]{24}$/i.test(id)) return res.status(400).json({ message: 'Dispositivo non valido.' });
        const device = await RememberedDevice.findOne({ _id: id, userId: req.userId });
        if (!device) return res.status(404).json({ message: 'Dispositivo non trovato.' });
        const currentToken = rememberedDeviceTokenFromReq(req);
        const isCurrent = currentToken && device.tokenHash === sha256Hex(currentToken);
        await RememberedDevice.deleteOne({ _id: device._id });
        if (isCurrent) clearRememberedDeviceCookie(res);
        const u2 = await User.findById(req.userId).select('name surname email').lean().catch(() => null);
        logActivity({ category: 'account', type: 'device_revoked', description: 'Dispositivo ricordato scollegato', actor: u2 });
        return res.json({ message: 'Dispositivo scollegato: al prossimo accesso da lì servirà di nuovo il codice 2FA.' });
    } catch (error) {
        return res.status(500).json({ message: 'Revoca dispositivo non riuscita.' });
    }
});

// Info challenge login: metodi attivi tra cui scegliere.
app.post('/api/auth/2fa/challenge-info', async (req, res) => {
    const challenge = await loadTwoFactorChallenge(req.body.tempId);
    if (!challenge) return res.status(401).json({ message: 'Sessione di verifica scaduta. Rifai il login.' });
    const user = await User.findById(challenge.userId);
    if (!user || !user.isTwoFactorEnabled) return res.status(401).json({ message: 'Sessione di verifica non valida. Rifai il login.' });
    return res.json(twoFactorChallengeInfo(user));
});

// Aggiungi/rimuovi SOLO il metodo SMS accanto ad app+email gia'
// attive (mai toccare metodi attivi esistenti). Se la 2FA non e'
// attiva, consente di attivarla con email e/o SMS verificati.
// Richiede password (se impostata) + codice attuale se gia' attiva.
app.post('/api/auth/2fa/methods', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        const requested = [...new Set((Array.isArray(req.body.methods) ? req.body.methods : [])
            .filter((m) => TWO_FACTOR_METHODS.includes(m)))];
        if (user.passwordHash) {
            const isMatch = await bcrypt.compare(String(req.body.password || ''), user.passwordHash);
            if (!isMatch) return res.status(401).json({ message: "Password non corretta" });
        }
        const current = effectiveTwoFactorMethods(user);
        if (user.isTwoFactorEnabled) {
            const challenge = req.body.tempId ? await loadTwoFactorChallenge(req.body.tempId) : null;
            if (challenge && String(challenge.userId) !== String(user._id)) {
                return res.status(401).json({ message: 'Sessione di verifica non valida.' });
            }
            const check = await checkAnySecondFactor(user, req.body.token, challenge);
            if (!check.ok) return res.status(401).json({ message: req.body.tempId && !challenge
                ? "Codice email/SMS scaduto o gia' usato: richiedine uno nuovo con Invia codice, oppure usa l'app autenticazione."
                : "Codice di sicurezza attuale non valido: controlla password e codice app/email/SMS e riprova." });
            // Singoli metodi scollegabili/riabilitabili dall'utente.
            // Mai zero metodi con 2FA accesa: per spegnere tutto
            // serve disable esplicito. Scollegare un metodo non
            // scollega email/numero dall'account.
            if (!requested.length) {
                return res.status(400).json({ message: 'Lascia almeno un metodo attivo, oppure spegni la 2FA con il pulsante dedicato.' });
            }
            if (requested.includes('totp') && !current.includes('totp')) {
                return res.status(400).json({ message: 'Per riabilitare l\'app autenticazione rifai la configurazione con QR qui sotto.' });
            }
            const available = twoFactorAvailability(user, { smsConfigured: isSmsVerificationConfigured() });
            for (const method of requested) {
                if (method === 'totp') continue;
                if (!available[method]) {
                    return res.status(400).json({
                        message: method === 'sms'
                            ? 'Per aggiungere SMS collega e verifica prima il numero di telefono nel Profilo.'
                            : 'Per email serve un indirizzo email verificato.',
                    });
                }
            }
            if (current.includes('totp') && !requested.includes('totp')) {
                // App scollegata: segreto rimosso, riabilitazione
                // solo con nuova configurazione QR + codice.
                user.twoFactorSecret = undefined;
                user.twoFactorPendingSecret = undefined;
                user.twoFactorPendingExpires = undefined;
            }
            user.twoFactorMethods = requested;
            user.isTwoFactorEnabled = true;
            await user.save();
            await revokeAllRememberedDevices(user._id, res);
            if (challenge) { challenge.usedAt = new Date(); await challenge.save(); }
            return res.json({
                message: 'Metodi 2FA aggiornati: al login scegli tra quelli attivi. Dispositivi ricordati scollegati.',
                methods: effectiveTwoFactorMethods(user),
            });
        }
        if (!requested.length) return res.status(400).json({ message: 'Scegli almeno un metodo di verifica.' });
        if (requested.includes('totp')) {
            return res.status(400).json({ message: 'Per l\'app autenticazione completa prima la configurazione con QR qui sotto.' });
        }
        const available = twoFactorAvailability(user, { smsConfigured: isSmsVerificationConfigured() });
        for (const method of requested) {
            if (!available[method]) {
                return res.status(400).json({
                    message: method === 'sms'
                        ? 'Per SMS collega e verifica prima il numero di telefono nel Profilo.'
                        : 'Per email serve un indirizzo email verificato.',
                });
            }
        }
        const backupCodes = generateBackupCodes();
        user.twoFactorMethods = requested;
        user.isTwoFactorEnabled = true;
        user.twoFactorBackupCodes = backupCodes.map(hashBackupCode);
        await user.save();
        await revokeAllRememberedDevices(user._id, res);
        return res.json({ message: 'Verifica in due passaggi attivata!', methods: requested, backupCodes });
    } catch (error) {
        console.error('2FA methods error:', error.message);
        return res.status(500).json({ message: 'Aggiornamento metodi 2FA non riuscito.' });
    }
});

// Codice email/SMS per confermare modifiche in Sicurezza quando
// l'utente non usa l'app: challenge monouso legata all'account.
app.post('/api/auth/2fa/send-method-code', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user || !user.isTwoFactorEnabled) return res.status(400).json({ message: "La 2FA non e' attiva su questo account." });
        const method = req.body.method === 'sms' ? 'sms' : 'email';
        if (!effectiveTwoFactorMethods(user).includes(method)) {
            return res.status(400).json({ message: 'Questo metodo non e\' attivo sul tuo account.' });
        }
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const recent = await TwoFactorChallenge.countDocuments({ userId: user._id, createdAt: { $gt: hourAgo } });
        if (recent >= 10) return res.status(429).json({ message: 'Troppi codici richiesti: riprova tra un\'ora.' });
        const tempId = await createTwoFactorChallenge(user, req);
        const challenge = await loadTwoFactorChallenge(tempId);
        if (method === 'email') {
            if (!emailIsVerified(user)) return res.status(400).json({ message: 'Email verificata non disponibile.' });
            const code = String(crypto.randomInt(100000, 1000000));
            challenge.emailCodeHash = sha256Hex(code);
            challenge.emailCodeExpires = new Date(Date.now() + 5 * 60 * 1000);
            challenge.emailCodeSends = 1;
            challenge.emailCodeLastSentAt = new Date();
            await challenge.save();
            await send2FACodeEmail(user.email, user.name, code);
            return res.json({ tempId, message: 'Codice inviato via email.' });
        }
        if (!isSmsVerificationConfigured() || !user.phone || !user.phoneVerifiedAt) {
            return res.status(400).json({ message: 'Numero verificato non disponibile per SMS.' });
        }
        const sent = await sendPhoneVerificationCode(user.phone);
        challenge.smsVerificationId = sent.verificationId;
        challenge.smsCodeSends = 1;
        challenge.smsCodeLastSentAt = new Date();
        await challenge.save();
        return res.json({ tempId, message: 'Codice SMS inviato al numero verificato.' });
    } catch (error) {
        console.error('2FA send method code error:', error.message);
        return res.status(500).json({ message: 'Invio codice non riuscito. Riprova.' });
    }
});

// 2FA Setup app: solo se l'app non e' gia' attiva. App esistente
// intatta, nessuna riconfigurazione da qui.
app.post('/api/auth/2fa/setup', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        if (effectiveTwoFactorMethods(user).includes('totp') && user.twoFactorSecret) {
            return res.status(409).json({ message: "L'app autenticazione e' gia' attiva e resta invariata." });
        }
        const label = user.email || user.phone || String(user._id);
        const secret = authenticator.generateSecret();
        const otpauth = authenticator.keyuri(label, 'Matty47ghigo Studios', secret);
        const qrCode = await QRCode.toDataURL(otpauth);
        user.twoFactorPendingSecret = secret;
        user.twoFactorPendingExpires = new Date(Date.now() + 15 * 60 * 1000);
        await user.save();
        res.json({ secret, qrCode });
    } catch (error) {
        console.error("2FA Setup Error:", error);
        res.status(500).json({ message: "Errore durante il setup 2FA" });
    }
});

// 2FA Verify app: aggiunge l'app ai metodi esistenti senza
// toccare email/SMS gia' attivi.
app.post('/api/auth/2fa/verify', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        if (effectiveTwoFactorMethods(user).includes('totp') && user.twoFactorSecret) {
            return res.status(409).json({ message: "L'app autenticazione e' gia' attiva e resta invariata." });
        }
        if (!user.twoFactorPendingSecret
            || (user.twoFactorPendingExpires && user.twoFactorPendingExpires <= Date.now())) {
            return res.status(400).json({ message: "Setup 2FA scaduto: ricomincia dalla dashboard." });
        }
        const cleanToken = String(req.body.token || '').replace(/\s/g, '');
        if (!/^\d{6}$/.test(cleanToken)) {
            return res.status(400).json({ message: "Il codice deve essere composto da 6 cifre numeriche." });
        }
        let isValid = false;
        try { isValid = authenticator.check(cleanToken, user.twoFactorPendingSecret); } catch { isValid = false; }
        if (!isValid) {
            return res.status(400).json({ message: "Codice non valido. Verifica che l'ora del dispositivo sia sincronizzata con Internet." });
        }
        const current = effectiveTwoFactorMethods(user);
        const backupCodes = (user.twoFactorBackupCodes || []).length ? null : generateBackupCodes();
        user.twoFactorSecret = user.twoFactorPendingSecret;
        user.twoFactorPendingSecret = undefined;
        user.twoFactorPendingExpires = undefined;
        user.isTwoFactorEnabled = true;
        user.twoFactorMethods = [...new Set([...current, 'totp'])];
        if (backupCodes) user.twoFactorBackupCodes = backupCodes.map(hashBackupCode);
        await user.save();
        await revokeAllRememberedDevices(user._id, res);
        res.json({
            message: "App autenticazione aggiunta!",
            methods: user.twoFactorMethods,
            ...(backupCodes ? { backupCodes } : {}),
        });
    } catch (error) {
        console.error("2FA Verify Error:", error);
        res.status(500).json({ message: "Errore interno durante la verifica 2FA" });
    }
});

// Rigenera codici backup: richiede password + codice attuale
// (app, email, SMS o backup). I vecchi smettono subito.
app.post('/api/auth/2fa/backup-codes', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        if (!user.isTwoFactorEnabled) return res.status(400).json({ message: "La 2FA non e' attiva su questo account." });
        if (user.passwordHash) {
            const isMatch = await bcrypt.compare(String(req.body.password || ''), user.passwordHash);
            if (!isMatch) return res.status(401).json({ message: "Password non corretta" });
        }
        const challenge = req.body.tempId ? await loadTwoFactorChallenge(req.body.tempId) : null;
        if (challenge && String(challenge.userId) !== String(user._id)) {
            return res.status(401).json({ message: 'Sessione di verifica non valida.' });
        }
        const check = await checkAnySecondFactor(user, req.body.token, challenge);
        if (!check.ok) return res.status(401).json({ message: req.body.tempId && !challenge
            ? "Codice email/SMS scaduto o gia' usato: richiedine uno nuovo con Invia codice, oppure usa l'app autenticazione."
            : "Codice di sicurezza non valido: usa il codice attuale dell'app, il codice email appena ricevuto, SMS o un codice backup." });
        const backupCodes = generateBackupCodes();
        user.twoFactorBackupCodes = backupCodes.map(hashBackupCode);
        await user.save();
        await revokeAllRememberedDevices(user._id, res);
        if (challenge) { challenge.usedAt = new Date(); await challenge.save(); }
        res.json({ message: "Nuovi codici backup generati: salvali, i vecchi non funzionano piu'. Dispositivi ricordati scollegati.", backupCodes });
    } catch (error) {
        res.status(500).json({ message: "Errore rigenerazione codici backup" });
    }
});

// 2FA Disable: richiede password (se impostata) + codice attuale.
app.post('/api/auth/2fa/disable', verifyToken, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        if (!user) return res.status(404).json({ message: "Utente non trovato" });
        if (!user.isTwoFactorEnabled) return res.status(400).json({ message: "La 2FA non e' attiva su questo account." });
        if (user.passwordHash) {
            const isMatch = await bcrypt.compare(String(req.body.password || ''), user.passwordHash);
            if (!isMatch) return res.status(401).json({ message: "Password non corretta" });
        }
        const challenge = req.body.tempId ? await loadTwoFactorChallenge(req.body.tempId) : null;
        if (challenge && String(challenge.userId) !== String(user._id)) {
            return res.status(401).json({ message: 'Sessione di verifica non valida.' });
        }
        const check = await checkAnySecondFactor(user, req.body.token, challenge);
        if (!check.ok) return res.status(401).json({ message: req.body.tempId && !challenge
            ? "Codice email/SMS scaduto o gia' usato: richiedine uno nuovo con Invia codice, oppure usa l'app autenticazione."
            : "Codice di sicurezza non valido: usa il codice attuale dell'app, il codice email appena ricevuto, SMS o un codice backup." });
        user.isTwoFactorEnabled = false;
        user.twoFactorMethods = [];
        user.twoFactorSecret = undefined;
        user.twoFactorPendingSecret = undefined;
        user.twoFactorPendingExpires = undefined;
        user.twoFactorBackupCodes = [];
        await user.save();
        await revokeAllRememberedDevices(user._id, res);
        if (challenge) { challenge.usedAt = new Date(); await challenge.save(); }
        res.json({ message: "Autenticazione a due fattori disabilitata. Dispositivi ricordati scollegati." });
    } catch (error) {
        res.status(500).json({ message: "Errore durante la disabilitazione" });
    }
});

// Codice 2FA via email: solo challenge valida e metodo email
// attivo. Hash, 5 minuti, max 3 invii, cooldown 60 secondi.
app.post('/api/auth/2fa/send-email-code', async (req, res) => {
    try {
        const challenge = await loadTwoFactorChallenge(req.body.tempId);
        if (!challenge) return res.status(401).json({ message: 'Sessione di verifica scaduta. Rifai il login e riprova.' });
        const user = await User.findById(challenge.userId);
        if (!user || !user.isTwoFactorEnabled) return res.status(401).json({ message: 'Sessione di verifica non valida. Rifai il login.' });
        if (!effectiveTwoFactorMethods(user).includes('email') || !emailIsVerified(user)) {
            return res.status(400).json({ message: "Metodo email non attivo: usa l'app authenticator, SMS o un codice backup." });
        }
        if (challenge.emailCodeSends >= 3) return res.status(429).json({ message: "Troppi codici email richiesti. Aspetta e rifai il login." });
        if (challenge.emailCodeLastSentAt && Date.now() - new Date(challenge.emailCodeLastSentAt).getTime() < 60 * 1000) {
            return res.status(429).json({ code: 'email_cooldown', message: 'Aspetta un minuto prima di chiedere un altro codice email.' });
        }
        const code = String(crypto.randomInt(100000, 1000000));
        challenge.emailCodeHash = sha256Hex(code);
        challenge.emailCodeExpires = new Date(Date.now() + 5 * 60 * 1000);
        challenge.emailCodeSends += 1;
        challenge.emailCodeLastSentAt = new Date();
        await challenge.save();
        await send2FACodeEmail(user.email, user.name, code);
        res.json({ message: "Codice inviato via email. Verifica la tua casella di posta.", resendAfterSeconds: 60 });
    } catch (error) {
        console.error("Send 2FA Email Error:", error);
        res.status(500).json({ message: "Errore durante l'invio del codice" });
    }
});

// Codice 2FA via SMS: solo challenge valida, metodo SMS attivo e
// numero verificato. Anti-abuso costi: max 2 invii per challenge,
// cooldown 60 secondi, tetti per utente/IP/giornaliero SMS.
app.post('/api/auth/2fa/send-sms-code', async (req, res) => {
    try {
        const challenge = await loadTwoFactorChallenge(req.body.tempId);
        if (!challenge) return res.status(401).json({ message: 'Sessione di verifica scaduta. Rifai il login e riprova.' });
        const user = await User.findById(challenge.userId);
        if (!user || !user.isTwoFactorEnabled) return res.status(401).json({ message: 'Sessione di verifica non valida. Rifai il login.' });
        if (!effectiveTwoFactorMethods(user).includes('sms')) {
            return res.status(400).json({ message: "Metodo SMS non attivo su questo account." });
        }
        if (!isSmsVerificationConfigured() || !user.phone || !user.phoneVerifiedAt) {
            return res.status(400).json({ message: "Numero verificato non disponibile: usa app o email." });
        }
        if (challenge.smsCodeSends >= 2) return res.status(429).json({ message: "Troppi codici SMS richiesti. Aspetta e rifai il login." });
        if (challenge.smsCodeLastSentAt && Date.now() - new Date(challenge.smsCodeLastSentAt).getTime() < 60 * 1000) {
            return res.status(429).json({ code: 'sms_cooldown', message: 'Aspetta un minuto prima di chiedere un altro codice SMS.' });
        }
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const [byUser, globalDay] = await Promise.all([
            TwoFactorChallenge.countDocuments({ userId: user._id, smsCodeLastSentAt: { $gt: hourAgo } }),
            TwoFactorChallenge.countDocuments({ smsCodeLastSentAt: { $gt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }),
        ]);
        if (byUser >= 5 || globalDay >= 100) {
            return res.status(429).json({ code: 'sms_rate_limited', message: 'Troppi codici SMS richiesti: riprova tra un\'ora o usa app/email.' });
        }
        const sent = await sendPhoneVerificationCode(user.phone);
        challenge.smsVerificationId = sent.verificationId;
        challenge.smsCodeSends += 1;
        challenge.smsCodeLastSentAt = new Date();
        await challenge.save();
        res.json({ message: "Codice SMS inviato al numero verificato.", resendAfterSeconds: 60 });
    } catch (error) {
        console.error("Send 2FA SMS Error:", error.message);
        res.status(500).json({ message: "Errore durante l'invio del codice SMS" });
    }
});


// Attività recente Dashboard: proprietario vede tutto, staff
// solo categorie del suo ruolo (+ proprie), cliente solo proprie.
app.get('/api/activity/recent', verifyToken, async (req, res) => {
    try {
        const access = await getAccess(req.userId);
        if (!access) return res.status(404).json({ message: 'Utente non trovato' });
        // Backfill storico idempotente alla prima apertura owner.
        if (access.isOwner) await backfillActivityLog().catch(() => {});
        const category = ACTIVITY_CATEGORIES.includes(req.query.category) ? req.query.category : null;
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
        let filter;
        if (access.isOwner) {
            filter = category ? { category } : {};
        } else {
            const allowed = Object.entries(CATEGORY_PERMISSIONS)
                .filter(([, perm]) => access.has(perm)).map(([cat]) => cat);
            const own = { $or: [{ actorId: req.userId }, { targetUserId: req.userId }] };
            if (category) {
                filter = allowed.includes(category) ? { category } : { category, ...own };
            } else {
                filter = { $or: [{ category: { $in: allowed } }, own] };
            }
        }
        const items = await ActivityLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
        return res.json({
            items: items.map((i) => ({
                id: String(i._id), category: i.category, type: i.type,
                description: i.description, actorName: i.actorName || '',
                actorEmail: access.isOwner ? (i.actorEmail || '') : '',
                meta: i.meta || {}, historical: !!i.historical, createdAt: i.createdAt,
            })),
            scope: access.isOwner ? 'all' : 'limited',
        });
    } catch (error) {
        console.error('Activity recent error:', error.message);
        return res.status(500).json({ message: 'Errore caricamento attività recente' });
    }
});

app.get('/api/stats', verifyToken, requirePermission('analytics.view'), async (req, res) => {
    try {
        let stats = await Stats.findOne();
        if (!stats) stats = await Stats.create({});

        // Basic Stats
        stats.registeredUsers = await User.countDocuments();
        stats.orders = await Order.countDocuments();
        await stats.save();

        // Detailed Analytics for Admin Dashboard
        // 1. Rating Distribution
        const ratingAgg = await Ticket.aggregate([
            { $match: { rating: { $exists: true } } },
            { $group: { _id: "$rating", count: { $sum: 1 } } }
        ]);

        const ratings = [5, 4, 3, 2, 1].map(r => ({
            name: `${r} Stelle`,
            value: (ratingAgg.find(a => a._id === r) || { count: 0 }).count
        }));

        // 2. Weekly Activity (last 7 days)
        const days = [];
        const now = new Date();
        for (let i = 6; i >= 0; i--) {
            const date = new Date(now);
            date.setDate(now.getDate() - i);
            days.push({
                date: date.toISOString().split('T')[0],
                label: date.toLocaleDateString('it-IT', { weekday: 'short' }),
                count: 0
            });
        }

        const startOfPeriod = new Date();
        startOfPeriod.setDate(now.getDate() - 6);
        startOfPeriod.setHours(0, 0, 0, 0);

        const activityAgg = await Ticket.aggregate([
            { $match: { createdAt: { $gte: startOfPeriod } } },
            {
                $group: {
                    _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                    count: { $sum: 1 }
                }
            }
        ]);

        const activity = days.map(d => ({
            day: d.label,
            tickets: (activityAgg.find(a => a._id === d.date) || { count: 0 }).count
        }));

        res.json({
            ...stats.toObject(),
            ratings,
            activity,
            totalTickets: await Ticket.countDocuments(),
            openTickets: await Ticket.countDocuments({ status: { $ne: 'closed' } })
        });
    } catch (error) {
        console.error("Stats error:", error);
        res.status(500).json({ message: "Error fetching stats" });
    }
});

app.get('/api/users/:id/stats', verifyToken, requireSelfOrAdmin, async (req, res) => {
    try {
        const userId = req.params.id;
        const ordersCount = await Order.countDocuments({ userId });
        const ticketsCount = await Ticket.countDocuments({ userId, status: { $ne: 'closed' } });
        const user = await User.findById(userId);
        const paymentsCount = user?.paymentMethods?.length || 0;

        res.json({
            orders: ordersCount,
            tickets: ticketsCount,
            payments: paymentsCount
        });
    } catch (error) {
        res.status(500).json({ message: "Errore caricamento statistiche utente" });
    }
});

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

// --- Shop API Routes ---

// Get all products
app.get('/api/products', async (req, res) => {
    try {
        await ensureSocialConsultation().catch(e => console.warn('Consulenza social:', e.message));
        const { category } = req.query;
        const filter = { isActive: true };
        if (category) {
            filter.category = category;
        }
        const products = await Product.find(filter).sort({ category: 1, priceValue: 1, title: 1, id: 1 }).lean();
        const cats = await mergedCategories(false).catch(() => []);
        const colorByCategory = Object.fromEntries(cats.map(c => [c.id, c.color || DEFAULT_BRAND_COLOR]));
        res.json(products.map(p => ({ ...p, price: String(p.price || '').replace(/\/mes(?!e)/g, '/mese'), plans: (p.plans || []).map(pl => ({ ...pl, price: String(pl.price || '').replace(/\/mes(?!e)/g, '/mese') })), color: sanitizeColor(p.color, ''), categoryColor: colorByCategory[p.category] || DEFAULT_BRAND_COLOR })));
    } catch (error) {
        res.status(500).json({ message: "Errore caricamento prodotti" });
    }
});

// Get single product
app.get('/api/products/:id', async (req, res) => {
    try {
        const product = await Product.findOne({ id: req.params.id, isActive: true });
        if (!product) {
            return res.status(404).json({ message: "Prodotto non trovato" });
        }
        res.json(product);
    } catch (error) {
        res.status(500).json({ message: "Errore caricamento prodotto" });
    }
});

// ============ ADMIN PRODOTTI + SYNC STRIPE ============
// Prodotti Stripe gia esistenti per gli id storici dello shop: modificarli
// in admin aggiorna QUEL prodotto Stripe, non ne crea un duplicato.
const KNOWN_STRIPE_PRODUCT_IDS = {
    'bot-discord': 'prod_TxJLgG8u6gOXVl', 'server-minecraft': 'prod_TxJZgPPMJHhD2E',
    'creazione-sito-web': 'prod_TxKASZ3SqSvFOG', 'modernizzazione-sito': 'prod_TxKLQMN3iuKucA',
    'sitoweb-minecraft-rp': 'prod_TxYg8spO4vwmVI', 'bot-telegram': 'prod_TxYlqDUAbTUuGd',
    'bot-minecraft': 'prod_TxYqpHY3ojlH2k', 'setup-database': 'prod_TxYuKUIUEGCAXH',
    'setup-discord-server': 'prod_TxYxrsqhhJo0lj', 'setup-vps': 'prod_TxYzCoXk6w2cRG',
    'setup-web-server': 'prod_TxZ0ryWZ8wBljO', 'setup-minecraft-server': 'prod_TxZ3WeqEVB7ckO',
    'server-discord': 'prod_TxZ7CKfYILe668',
    'consulenza-sviluppo': 'prod_VmTG2WY7SYUDQQ', 'consulenza-infra': 'prod_VmTGYD40JtJo4t',
    'consulenza-gaming': 'prod_VmTGsp4Ty7j3ZQ',
    'consulenza-social-media-manager': 'prod_Vnw6wcBWkrP6Bj',
    'consulenza-strategia-contenuti-tendenze': 'prod_Vnw8X6IXKgKWH9',
    'consulenza-gestione-profilo-instagram-tiktok': 'prod_Vnw8p3BEF4dLTZ'
};
const KNOWN_PRODUCT_TYPES = { 'consulenza-sviluppo': 'hourly', 'consulenza-infra': 'hourly', 'consulenza-gaming': 'hourly', 'server-minecraft': 'subscription', 'consulenza-social-media-manager': 'hourly', 'consulenza-strategia-contenuti-tendenze': 'hourly', 'consulenza-gestione-profilo-instagram-tiktok': 'hourly' };
const KNOWN_CATEGORY_LABELS = { 'web-editing': 'Web Editing', bot: 'Bot', settaggi: 'Settaggi', server: 'Server', consulenze: 'Consulenze Tecniche', 'consulenze-social': 'Consulenze Social Media Manager' };
function normalizeProductForSync(product) {
    if (!product.type || product.type === 'product') product.type = KNOWN_PRODUCT_TYPES[product.id] || product.type || 'product';
    if (product.type === 'hourly' && !product.unitLabel) product.unitLabel = 'ora';
    if (!product.categoryLabel || product.categoryLabel === product.category) product.categoryLabel = KNOWN_CATEGORY_LABELS[product.category] || product.categoryLabel || product.category;
    return product;
}
const slugifyProduct = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const DEFAULT_BRAND_COLOR = '#3b82f6';
const sanitizeColor = (v, fallback = '') => /^#[0-9a-fA-F]{6}$/.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : fallback;
const formatEuro = (v) => '€' + (Number.isInteger(v) ? String(v) : Number(v).toFixed(2).replace('.', ','));
function sanitizeProductInput(body, existing) {
    const type = ['product', 'hourly', 'subscription'].includes(body.type) ? body.type : (existing?.type || 'product');
    const priceValue = Number(body.priceValue);
    const categoryLabel = String(body.categoryLabel || body.category || existing?.categoryLabel || '').trim();
    const category = slugifyProduct(body.category || categoryLabel || existing?.category || 'servizi');
    let features = body.features;
    if (typeof features === 'string') features = features.split('\n').map(s => s.trim()).filter(Boolean);
    if (!Array.isArray(features)) features = existing?.features || [];
    const unitLabel = type === 'hourly' ? (String(body.unitLabel || 'ora').trim() || 'ora') : '';
    const price = String(body.price || '').trim() || (type === 'hourly' ? `${formatEuro(priceValue)}/${unitLabel}` : type === 'subscription' ? `${formatEuro(priceValue)}/mese` : `Da ${formatEuro(priceValue)}`);
    return {
        title: String(body.title || '').trim(),
        description: String(body.description || '').trim(),
        category, categoryLabel: categoryLabel || category,
        price, priceValue, type, unitLabel,
        image: String(body.image || '').trim(),
        color: sanitizeColor(body.color, existing?.color || ''),
        features: features.map(s => String(s).trim()).filter(Boolean).slice(0, 20),
        isActive: body.isActive !== undefined ? !!body.isActive : (existing ? existing.isActive : true),
        updatedAt: new Date()
    };
}
async function syncProductToStripe(product) {
    normalizeProductForSync(product);
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || key.includes('placeholder')) return { skipped: true, reason: 'STRIPE_SECRET_KEY non configurata' };
    const stripe = new (require('stripe'))(key);
    let categoryColor = DEFAULT_BRAND_COLOR;
    try { const cat = await Category.findOne({ id: product.category }); if (cat) categoryColor = sanitizeColor(cat.color, DEFAULT_BRAND_COLOR); } catch (e) {}
    const payload = {
        name: product.title,
        description: product.description || '',
        active: !!product.isActive,
        metadata: {
            siteProductId: product.id, category: product.category,
            categoryLabel: product.categoryLabel || product.category,
            color: sanitizeColor(product.color, categoryColor), categoryColor,
            type: product.type || 'product'
        },
        ...(product.image && /^https?:\/\//.test(product.image) ? { images: [product.image] } : {}),
        ...(product.type === 'hourly' ? { unit_label: product.unitLabel || 'ora' } : {})
    };
    let stripeProductId = product.stripeProductId || KNOWN_STRIPE_PRODUCT_IDS[product.id] || '';
    if (stripeProductId) {
        try { await stripe.products.update(stripeProductId, payload); }
        catch (e) { if (e.code === 'resource_missing') stripeProductId = ''; else throw e; }
    }
    if (!stripeProductId) {
        // Collega un prodotto Stripe gia esistente (metadata, oppure nome+prezzo)
        // invece di crearne un duplicato.
        try {
            const existing = await stripe.products.list({ limit: 100, expand: ['data.default_price'] });
            const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
            const unitAmount = Math.round(Number(product.priceValue) * 100);
            const match = existing.data.find(x => x.metadata?.siteProductId === product.id || x.metadata?.site_id === product.id)
                || existing.data.find(x => x.active === !!product.isActive && norm(x.name) === norm(product.title) && x.default_price?.unit_amount === unitAmount && x.default_price?.currency === 'eur');
            if (match) {
                stripeProductId = match.id;
                if (!product.image && match.images?.[0]) product.image = match.images[0];
                await stripe.products.update(stripeProductId, payload);
            }
        } catch (e) { console.warn('Match prodotto Stripe esistente:', e.message); }
    }
    if (!stripeProductId) {
        const created = await stripe.products.create(payload);
        stripeProductId = created.id;
    }
    product.stripeProductId = stripeProductId;
    if (!product.isActive) { await product.save(); return { stripeProductId, stripePriceId: product.stripePriceId || '', archived: true }; }
    // Prezzo Stripe immutabile: riusa un Price attivo identico, altrimenti
    // ne crea uno nuovo e disattiva il vecchio.
    const unitAmount = Math.round(Number(product.priceValue) * 100);
    const recurring = product.type === 'subscription' ? { interval: 'month' } : undefined;
    const matches = (pr) => pr && pr.active && pr.unit_amount === unitAmount && pr.currency === 'eur' &&
        ((pr.recurring?.interval || null) === (recurring?.interval || null));
    let price = null;
    if (product.stripePriceId) {
        try { const old = await stripe.prices.retrieve(product.stripePriceId); if (matches(old)) price = old; } catch (e) { /* ricrea sotto */ }
    }
    if (!price) {
        const list = await stripe.prices.list({ product: stripeProductId, active: true, limit: 100 });
        price = list.data.find(matches) || null;
    }
    if (!price) {
        price = await stripe.prices.create({ product: stripeProductId, currency: 'eur', unit_amount: unitAmount, metadata: { siteProductId: product.id, category: product.category, color: sanitizeColor(product.color, categoryColor) }, ...(recurring ? { recurring } : {}) });
        if (product.stripePriceId && product.stripePriceId !== price.id) {
            try { await stripe.prices.update(product.stripePriceId, { active: false }); } catch (e) { console.warn('Vecchio Price Stripe non disattivato:', e.message); }
        }
    }
    product.stripePriceId = price.id;
    try { await stripe.prices.update(price.id, { metadata: { siteProductId: product.id, category: product.category, color: sanitizeColor(product.color, categoryColor), type: product.type || 'product' } }); } catch (e) {}
    try { await stripe.products.update(stripeProductId, { default_price: price.id }); } catch (e) { console.warn('default_price Stripe:', e.message); }
    await product.save();
    return { stripeProductId, stripePriceId: price.id };
}
async function ensureCategory(product) {
    try {
        await Category.findOneAndUpdate(
            { id: product.category },
            { id: product.category, label: product.categoryLabel || product.category, isActive: true, updatedAt: new Date() },
            { upsert: true, new: true }
        );
    } catch (e) { console.warn('Categoria non salvata:', e.message); }
}
async function saveProductWithStripe(res, product, status = 200) {
    await ensureCategory(product);
    try {
        const stripe = await syncProductToStripe(product);
        return res.status(status).json({ product, stripe });
    } catch (error) {
        console.error('Sync Stripe prodotto:', error.message);
        // Il prodotto resta salvato sul sito; l'admin vede l'errore e puo risalvare.
        return res.status(status).json({ product, stripeError: 'Prodotto salvato sul sito, ma sync Stripe fallita: ' + error.message });
    }
}
let socialConsultationEnsured = false;
const SOCIAL_CONSULTATION_PRODUCTS = [
    { id: 'consulenza-social-media-manager', title: 'Consulenza Social Media Manager', description: 'Consulenza social media: spiegazioni su Instagram, TikTok e altri social, tendenze, contenuti, crescita e strategia. Dopo l\'acquisto puoi prendere appuntamento su Calendly per 1 o 2 ore.', price: '€20/ora', priceValue: 20, features: ['Spiegazioni social', 'Tendenze e contenuti', 'Strategia di crescita', 'Appuntamento Calendly 1-2 ore'], stripeProductId: 'prod_Vnw6wcBWkrP6Bj', stripePriceId: 'price_1UmKGcRJIplcd0nKRUimFZd5' },
    { id: 'consulenza-strategia-contenuti-tendenze', title: 'Consulenza Strategia Contenuti e Tendenze', description: 'Consulenza social media su strategia contenuti, tendenze Instagram/TikTok, idee video, calendario editoriale e crescita. Dopo l\'acquisto puoi prendere appuntamento su Calendly per 1 o 2 ore.', price: '€25/ora', priceValue: 25, features: ['Strategia contenuti', 'Tendenze Instagram/TikTok', 'Idee video e calendario editoriale', 'Appuntamento Calendly 1-2 ore'], stripeProductId: 'prod_Vnw8X6IXKgKWH9', stripePriceId: 'price_1UmKGtRJIplcd0nKJMKOgIVS' },
    { id: 'consulenza-gestione-profilo-instagram-tiktok', title: 'Consulenza Gestione Profilo Instagram/TikTok', description: 'Consulenza social media per gestione e ottimizzazione profilo Instagram/TikTok: bio, contenuti, tendenze, pubblicazione e crescita. Dopo l\'acquisto puoi prendere appuntamento su Calendly per 1 o 2 ore.', price: '€20/ora', priceValue: 20, features: ['Gestione profilo Instagram/TikTok', 'Bio e ottimizzazione profilo', 'Contenuti, tendenze e pubblicazione', 'Appuntamento Calendly 1-2 ore'], stripeProductId: 'prod_Vnw8p3BEF4dLTZ', stripePriceId: 'price_1UmKH1RJIplcd0nKwWhk2pZT' }
];
async function ensureSocialConsultation() {
    if (socialConsultationEnsured) return;
    await Category.findOneAndUpdate({ id: 'consulenze-social' }, { id: 'consulenze-social', label: 'Consulenze Social Media Manager', color: '#ec4899', sortOrder: 60, isActive: true, updatedAt: new Date() }, { upsert: true, new: true });
    for (const item of SOCIAL_CONSULTATION_PRODUCTS) {
        const existing = await Product.findOne({ id: item.id });
        if (existing && [30,35,40].includes(existing.priceValue) && existing.priceValue !== item.priceValue && existing.stripeProductId === item.stripeProductId) {
            existing.price = item.price; existing.priceValue = item.priceValue; existing.stripePriceId = item.stripePriceId; await existing.save();
            try { await syncProductToStripe(existing); } catch (e) {}
        }
        if (!existing) {
            const product = await Product.create({ ...item, category: 'consulenze-social', categoryLabel: 'Consulenze Social Media Manager', type: 'hourly', unitLabel: 'ora', color: '#ec4899', isActive: true });
            try { await syncProductToStripe(product); } catch (e) { console.warn('Sync consulenza social:', e.message); }
        }
    }
    socialConsultationEnsured = true;
}
async function syncAllProductsToStripe() {
    await ensureSocialConsultation();
    const products = await Product.find().sort({ category: 1, priceValue: 1, title: 1, id: 1 });
    const results = [];
    for (const product of products) {
        try { results.push({ id: product.id, title: product.title, ...(await syncProductToStripe(product)) }); }
        catch (e) { results.push({ id: product.id, title: product.title, error: e.message }); }
    }
    return results;
}
const adminListProducts = async (req, res) => {
    try {
        let products = await Product.find().sort({ category: 1, priceValue: 1, title: 1, id: 1 });
        // Backfill automatico: prodotti storici senza codice Stripe salvato
        // vengono collegati al prodotto Stripe esistente e i codici salvati in DB.
        if (products.some(p => !p.stripeProductId || !p.stripePriceId || !p.type || !p.categoryLabel)) {
            await syncAllProductsToStripe();
            products = await Product.find().sort({ category: 1, priceValue: 1, title: 1, id: 1 });
        }
        res.json(products);
    }
    catch (e) { res.status(500).json({ message: 'Errore caricamento prodotti' }); }
};
const adminSyncAllProducts = async (req, res) => {
    try {
        const results = await syncAllProductsToStripe();
        const failed = results.filter(r => r.error);
        res.json({ results, message: failed.length ? `Sincronizzati ${results.length - failed.length}/${results.length} prodotti con Stripe. Errori: ${failed.map(f => f.title).join(', ')}` : `Tutti i ${results.length} prodotti sono collegati e sincronizzati con Stripe.` });
    } catch (e) { res.status(500).json({ message: 'Errore sincronizzazione Stripe: ' + e.message }); }
};

// ============ SINCRONIZZA TUTTO (Admin) ============
// Unico pulsante: prodotti/categorie/prezzi Stripe, coupon per-utente,
// ordini Stripe/PayPal e stati, clienti/utenti, abbonamenti, fatture e
// ricevute email, Calendly (se token configurato), newsletter.
// Regole: niente duplicati, ordini storici mai cancellati/riscritti nei
// dati economici, solo stati/collegamenti mancanti vengono allineati.
// Sessioni Stripe pagate senza ordine sul sito: gli ordini reali
// (pagati o gratuiti veri) vengono importati marcati importedFromStripe
// con backfill dello sconto per-utente; prove a 0 euro con BENVENUTO100
// e duplicati vengono solo classificati nel report. Le ricevute degli
// ordini storici non vengono mai reinviate.
const adminSyncAll = async (req, res) => {
    const startedAt = new Date();
    const sections = {};
    const run = async (name, fn) => {
        try { sections[name] = { ok: true, ...(await fn()) }; }
        catch (e) { sections[name] = { ok: false, errors: [e.message] }; }
    };
    const stripe = getStripeClient();

    await run('prodottiCategoriePrezzi', async () => {
        const results = await syncAllProductsToStripe();
        const products = await Product.find();
        for (const product of products) await ensureCategory(product);
        const categories = await mergedCategories(true);
        let stripeProducts = [], orphanStripe = [];
        if (stripe) {
            stripeProducts = (await stripe.products.list({ limit: 100 })).data;
            const linked = new Set(products.map(p => p.stripeProductId).filter(Boolean));
            orphanStripe = stripeProducts.filter(sp => sp.active && !linked.has(sp.id)).map(sp => sp.name);
        }
        return {
            prodottiSito: products.length,
            prodottiAttivi: products.filter(p => p.isActive).length,
            prodottiArchiviati: products.filter(p => !p.isActive).length,
            collegatiStripe: products.filter(p => p.stripeProductId && p.stripePriceId).length,
            categorie: categories.length,
            categorieAttive: categories.filter(c => c.isActive !== false).length,
            prodottiStripe: stripeProducts.length,
            stripeAttiviNonCollegati: orphanStripe,
            errors: results.filter(r => r.error).map(r => `${r.title}: ${r.error}`)
        };
    });

    await run('couponScontiPerUtente', async () => {
        const sync = await shopRoutes.syncPerUserCouponMetadata();
        const redemptions = await DiscountRedemption.find();
        let globalCap = [];
        if (stripe) {
            const promos = (await stripe.promotionCodes.list({ limit: 100, active: true })).data;
            globalCap = promos.filter(p => p.max_redemptions).map(p => p.code);
        }
        return {
            ...sync,
            usiConsumati: redemptions.filter(r => r.status === 'redeemed').length,
            prenotazioniAttive: redemptions.filter(r => r.status === 'reserved' && r.expiresAt > new Date()).length,
            regola: '1 volta per utente registrato; altri utenti possono usarlo una volta a testa',
            avvisi: globalCap.length ? [`Codici con tetto globale Stripe ancora presente: ${globalCap.join(', ')}`] : []
        };
    });

    await run('ordiniStripe', async () => {
        if (!stripe) throw new Error('Stripe non configurato');
        const { couponCodeFromSession, stripeDiscountIds, classifyPaidSession, buildImportedOrder } = require('./utils/stripeSessionImport');
        const listAll = async (listFn, params = {}) => {
            const all = [];
            let startingAfter;
            for (;;) {
                const page = await listFn({ limit: 100, ...params, ...(startingAfter ? { starting_after: startingAfter } : {}) });
                all.push(...page.data);
                if (!page.has_more || !page.data.length) return all;
                startingAfter = page.data[page.data.length - 1].id;
            }
        };
        const sessions = await listAll(
            (params) => stripe.checkout.sessions.list(params),
            { expand: ['data.line_items', 'data.total_details.breakdown'] }
        );
        // Codice leggibile dei promotion code (anche disattivati: le
        // sessioni storiche possono aver usato codici ora spenti).
        const promotionCodes = await listAll((params) => stripe.promotionCodes.list(params));
        const promotionCodeById = Object.fromEntries(promotionCodes.map(p => [p.id, p.code]));
        // Rimborsi per payment intent: distinguono pagati reali da
        // rimborsati totali/parziali.
        const refunds = await listAll((params) => stripe.refunds.list(params));
        const refundedByPaymentIntent = {};
        for (const refund of refunds) {
            const pi = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
            if (pi) refundedByPaymentIntent[pi] = (refundedByPaymentIntent[pi] || 0) + (Number(refund.amount) || 0);
        }
        const products = await Product.find();
        const productByStripeId = Object.fromEntries(products.filter(p => p.stripeProductId).map(p => [p.stripeProductId, p]));
        const users = await User.find().select('email stripeCustomerId');
        const userByEmail = new Map(users.map(u => [String(u.email || '').toLowerCase(), u]));
        const userByStripeCustomer = new Map(users.filter(u => u.stripeCustomerId).map(u => [u.stripeCustomerId, u]));
        const userById = new Map(users.map(u => [String(u._id), u]));
        const resolveUser = (session) => {
            const metadataUserId = String(session.metadata?.userId || '');
            if (/^[a-f0-9]{24}$/i.test(metadataUserId) && userById.has(metadataUserId)) return userById.get(metadataUserId);
            const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id;
            if (customerId && userByStripeCustomer.has(customerId)) return userByStripeCustomer.get(customerId);
            const email = String(session.customer_details?.email || session.customer_email || '').toLowerCase();
            return userByEmail.get(email) || null;
        };

        // Ordini esistenti indicizzati per ogni chiave di abbinamento:
        // id/metadata, numero ordine, sessione Stripe, pagamento.
        const existingOrders = await Order.find();
        const orderByKey = new Map();
        const indexOrder = (order) => {
            for (const key of [String(order._id), order.orderNumber, order.stripeSessionId, order.paymentId]) {
                if (key) orderByKey.set(String(key), order);
            }
        };
        existingOrders.forEach(indexOrder);
        const findOrder = (session) => {
            for (const key of [session.metadata?.orderId, session.metadata?.orderNumber, session.id, session.payment_intent, session.subscription]) {
                if (key && orderByKey.has(String(key))) return orderByKey.get(String(key));
            }
            return null;
        };

        let completati = 0, scaduti = 0, abbinati = 0, pagate = 0;
        let importati = 0, importatiRealiPagati = 0, importatiGratuitiReali = 0, importatiRimborsati = 0;
        let testZeroClassificate = 0, duplicateClassificate = 0, nonSpiegate = 0, scontiBackfill = 0;
        const testZeroOrderNumbers = [], importatiOrderNumbers = [], errors = [];
        const seenPaidKeys = new Set();
        const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

        // Cronologico: l'eventuale backfill sconto per-utente resta
        // attribuito al primo ordine storico con quel codice.
        const chronological = [...sessions].sort((a, b) => a.created - b.created);
        for (const session of chronological) {
            const order = findOrder(session);
            if (order) {
                abbinati += 1;
                if (session.payment_status === 'paid') pagate += 1;
                if ((session.payment_status === 'paid' || session.amount_total === 0) && order.status !== 'completed') {
                    order.status = 'completed';
                    order.paymentId = session.payment_intent || session.subscription || order.paymentId;
                    order.completedAt = order.completedAt || new Date(session.created * 1000);
                    // Sessione storica: allinea lo stato senza reinviare
                    // ricevuta/notifica vecchie.
                    if (session.created * 1000 < thirtyDaysAgo) { order.emailSent = true; order.adminEmailSent = true; }
                    await order.save();
                    await shopRoutes.finalizeOrder(order);
                    completati += 1;
                } else if (session.status === 'expired' && order.status === 'pending') {
                    await shopRoutes.releaseDiscountForOrder(order);
                    order.status = 'cancelled'; await order.save(); scaduti += 1;
                }
                continue;
            }
            if (session.payment_status !== 'paid') continue;
            pagate += 1;
            // Sessione pagata senza ordine sul sito: importata se reale,
            // classificata (non importata) se prova a 0 euro/duplicata.
            const duplicateKeys = [session.id, session.payment_intent, session.subscription, session.metadata?.orderId, session.metadata?.orderNumber].filter(Boolean).map(String);
            const isDuplicate = duplicateKeys.some(k => seenPaidKeys.has(k));
            duplicateKeys.forEach(k => seenPaidKeys.add(k));
            const couponCode = couponCodeFromSession(session, promotionCodeById);
            const refundedAmount = session.payment_intent ? (refundedByPaymentIntent[session.payment_intent] || 0) : 0;
            const classification = classifyPaidSession(session, { couponCode, refundedAmount, isDuplicate });
            if (classification === 'duplicate') { duplicateClassificate += 1; continue; }
            if (classification === 'test_zero') {
                testZeroClassificate += 1;
                if (session.metadata?.orderNumber) testZeroOrderNumbers.push(session.metadata.orderNumber);
                continue;
            }
            try {
                const user = resolveUser(session);
                const imported = await Order.create(buildImportedOrder(session, {
                    couponCode, classification, refundedAmount, productByStripeId,
                    userId: user?._id || null
                }));
                indexOrder(imported);
                importati += 1;
                importatiOrderNumbers.push(imported.orderNumber);
                if (classification === 'real_paid' || classification === 'partially_refunded') importatiRealiPagati += 1;
                else if (classification === 'real_free') importatiGratuitiReali += 1;
                else if (classification === 'refunded') importatiRimborsati += 1;
                // Backfill sconto una-tantum per utente (solo ordini
                // completati e utente identificabile): il codice risulta
                // consumato da questo utente, libero per gli altri.
                if (imported.status === 'completed' && imported.userId && imported.couponCode) {
                    const existingRedemption = await DiscountRedemption.findOne({ userId: imported.userId, code: imported.couponCode }).select('status');
                    if (existingRedemption?.status !== 'redeemed') {
                        const { stripeCouponId, stripePromotionCodeId } = stripeDiscountIds(session);
                        await DiscountRedemption.findOneAndUpdate(
                            { userId: imported.userId, code: imported.couponCode },
                            { $set: { email: user?.email, status: 'redeemed', orderId: imported._id, orderNumber: imported.orderNumber, stripeCouponId, stripePromotionCodeId, source: 'stripe_import', redeemedAt: imported.completedAt, expiresAt: null, updatedAt: new Date() } },
                            { upsert: true }
                        );
                        scontiBackfill += 1;
                    }
                }
            } catch (e) {
                if (e.code === 11000) { duplicateClassificate += 1; continue; }
                nonSpiegate += 1;
                errors.push(`${session.metadata?.orderNumber || session.id}: ${e.message}`);
            }
        }
        const orders = await Order.find();
        return {
            sessioniStripeControllate: sessions.length,
            sessioniPagate: pagate,
            abbinateAOrdini: abbinati,
            ordiniCompletatiAggiornati: completati, ordiniScadutiAnnullati: scaduti,
            ordiniStoriciImportatiDaStripe: importati,
            importatiRealiPagati, importatiGratuitiReali, importatiRimborsati,
            ordiniImportati: importatiOrderNumbers,
            sessioniPagateClassificateTestZeroNonImportate: testZeroClassificate,
            ordiniTestZeroClassificati: testZeroOrderNumbers,
            sessioniPagateDuplicateClassificate: duplicateClassificate,
            scontiBackfillPerUtente: scontiBackfill,
            // Residuo dopo import/classificazione: deve restare 0.
            sessioniPagateSenzaOrdineSito: nonSpiegate,
            sessioniPagateSenzaOrdineNonSpiegate: nonSpiegate,
            ordiniSito: orders.length,
            perStato: orders.reduce((a, o) => ({ ...a, [o.status]: (a[o.status] || 0) + 1 }), {}),
            errors
        };
    });

    await run('ordiniPayPal', async () => {
        const payPalService = require('./services/payPalService');
        const pending = await Order.find({ paymentMethod: 'paypal', status: 'pending', paymentId: { $nin: [null, '', 'free_order_paypal_intent'] } });
        let completati = 0, annullati = 0, approvatiDaCatturare = 0;
        const errors = [];
        for (const order of pending) {
            try {
                const remote = await payPalService.getOrder(order.paymentId);
                if (remote.status === 'COMPLETED') {
                    order.status = 'completed'; order.completedAt = order.completedAt || new Date();
                    await order.save(); await shopRoutes.finalizeOrder(order); completati += 1;
                } else if (['VOIDED', 'EXPIRED'].includes(remote.status)) {
                    await shopRoutes.releaseDiscountForOrder(order);
                    order.status = 'cancelled'; await order.save(); annullati += 1;
                } else if (remote.status === 'APPROVED') approvatiDaCatturare += 1;
            } catch (e) { errors.push(`${order.orderNumber}: ${e.message}`); }
        }
        return { ordiniPayPalInAttesaControllati: pending.length, completati, annullati, approvatiDaCatturare, errors };
    });

    await run('clientiUtenti', async () => {
        const users = await User.find();
        let collegati = 0, conflitti = 0, clientiStripe = 0;
        if (stripe) {
            const customers = (await stripe.customers.list({ limit: 100 })).data;
            clientiStripe = customers.length;
            for (const customer of customers) {
                if (!customer.email) continue;
                const user = users.find(u => String(u.email || '').toLowerCase() === customer.email.toLowerCase());
                if (!user) continue;
                if (!user.stripeCustomerId) { user.stripeCustomerId = customer.id; await user.save(); collegati += 1; }
                else if (user.stripeCustomerId !== customer.id) conflitti += 1;
            }
        }
        return {
            utentiRegistrati: users.length,
            admin: users.filter(u => u.isAdmin).length,
            conClienteStripe: users.filter(u => u.stripeCustomerId).length,
            collegamentiCreati: collegati, conflittiNonSovrascritti: conflitti,
            clientiStripe
        };
    });

    await run('abbonamentiFatture', async () => {
        if (!stripe) throw new Error('Stripe non configurato');
        const subs = (await stripe.subscriptions.list({ status: 'all', limit: 100 })).data;
        const invoices = (await stripe.invoices.list({ limit: 100 })).data;
        let fattureCollegate = 0;
        for (const invoice of invoices) {
            if (!invoice.hosted_invoice_url) continue;
            const order = await Order.findOne({ $or: [{ paymentId: invoice.subscription }, { paymentId: invoice.id }] });
            if (order && order.invoiceUrl !== invoice.hosted_invoice_url) {
                order.invoiceUrl = invoice.hosted_invoice_url; await order.save(); fattureCollegate += 1;
            }
        }
        return {
            abbonamenti: subs.length,
            abbonamentiAttivi: subs.filter(s => ['active', 'trialing'].includes(s.status)).length,
            fattureStripe: invoices.length,
            fatturePagate: invoices.filter(i => i.status === 'paid').length,
            fattureCollegateAOrdini: fattureCollegate
        };
    });

    await run('ricevuteEmail', async () => {
        const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const recent = await Order.find({ status: 'completed', completedAt: { $gte: since }, $or: [{ emailSent: { $ne: true } }, { adminEmailSent: { $ne: true } }] });
        for (const order of recent) await shopRoutes.finalizeOrder(order);
        const olderPending = await Order.countDocuments({ status: 'completed', completedAt: { $lt: since }, $or: [{ emailSent: { $ne: true } }, { adminEmailSent: { $ne: true } }] });
        return {
            ricevuteReinviateUltimi30Giorni: recent.length,
            vecchieNonReinviatePerNonDisturbare: olderPending,
            ordiniCompletati: await Order.countDocuments({ status: 'completed' })
        };
    });

    await run('calendly', async () => {
        const consultationOrders = await Order.find({ status: 'completed', 'items.name': /consulenza/i });
        const booked = consultationOrders.filter(o => o.booking?.startTime || o.booking?.calendlyEventUri);
        if (!process.env.CALENDLY_TOKEN) {
            return {
                configurato: false,
                ordiniConsulenzaCompletati: consultationOrders.length,
                prenotazioniRegistrateInDashboard: booked.length,
                nota: 'CALENDLY_TOKEN non configurato sul server: prenotazioni Calendly non leggibili automaticamente, restano quelle registrate in dashboard ordini.'
            };
        }
        const headers = { Authorization: `Bearer ${process.env.CALENDLY_TOKEN}` };
        const me = (await axios.get('https://api.calendly.com/users/me', { headers })).data.resource;
        const now = new Date();
        const events = (await axios.get('https://api.calendly.com/scheduled_events', {
            headers,
            params: {
                user: me.uri, status: 'active', count: 100,
                min_start_time: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString(),
                max_start_time: new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString()
            }
        })).data.collection || [];
        let aggiornate = 0;
        for (const event of events) {
            try {
                const invitees = (await axios.get(`${event.uri}/invitees`, { headers })).data.collection || [];
                for (const invitee of invitees) {
                    const order = consultationOrders.find(o =>
                        String(o.receiptEmail || o.billingInfo?.email || '').toLowerCase() === String(invitee.email || '').toLowerCase() &&
                        !o.booking?.calendlyEventUri);
                    if (!order) continue;
                    order.booking = {
                        calendlyUrl: 'https://calendly.com/mattiaghigo60/consulenza-1-o-2-ore',
                        calendlyEventUri: event.uri,
                        meetUrl: event.location?.join_url || null,
                        inviteeName: invitee.name || null,
                        inviteeEmail: invitee.email || null,
                        startTime: event.start_time ? new Date(event.start_time) : null,
                        endTime: event.end_time ? new Date(event.end_time) : null,
                        status: 'booked', slotsBooked: 1
                    };
                    await order.save(); aggiornate += 1;
                }
            } catch (e) { /* singolo evento non leggibile: continua */ }
        }
        return { configurato: true, eventiCalendly: events.length, prenotazioniCollegateAOrdini: aggiornate, ordiniConsulenzaCompletati: consultationOrders.length };
    });

    await run('newsletter', async () => {
        const subscribers = await Newsletter.find();
        const users = await User.find().select('email');
        const userEmails = new Set(users.map(u => String(u.email || '').toLowerCase()));
        return {
            iscritti: subscribers.length,
            verificati: subscribers.filter(s => s.isVerified).length,
            conAccountRegistratoStessaEmail: subscribers.filter(s => userEmails.has(String(s.email || '').toLowerCase())).length,
            regaloSconto30: subscribers.filter(s => s.gift !== 'gratis').length,
            regaloConsulenzaGratuita: subscribers.filter(s => s.gift === 'gratis').length
        };
    });

    const failed = Object.entries(sections).filter(([, v]) => !v.ok).map(([k]) => k);
    res.json({
        success: failed.length === 0,
        startedAt, finishedAt: new Date(),
        message: failed.length
            ? `Sincronizzazione completata con errori in: ${failed.join(', ')}. Le altre sezioni sono sincronizzate.`
            : 'Tutto sincronizzato: prodotti, categorie, prezzi, coupon per utente, ordini, clienti, abbonamenti, fatture, ricevute, Calendly e newsletter.',
        sections
    });
};
app.post('/api/admin/sync-all', verifyToken, isAdmin, adminSyncAll);

const adminCreateProduct = async (req, res) => {
    try {
        const data = sanitizeProductInput(req.body || {});
        const id = slugifyProduct(req.body?.id || data.title);
        if (!id || !data.title || !data.description || !(data.priceValue >= 0)) return res.status(400).json({ message: 'Nome, descrizione e prezzo validi sono obbligatori' });
        if (await Product.findOne({ id })) return res.status(409).json({ message: `Esiste gia un prodotto con id "${id}"` });
        const product = await Product.create({ id, ...data });
        return saveProductWithStripe(res, product, 201);
    } catch (e) { console.error('Create product:', e); return res.status(500).json({ message: 'Errore creazione prodotto: ' + e.message }); }
};
const adminUpdateProduct = async (req, res) => {
    try {
        const product = await Product.findOne({ id: req.params.id });
        if (!product) return res.status(404).json({ message: 'Prodotto non trovato' });
        const data = sanitizeProductInput(req.body || {}, product);
        if (!data.title || !data.description || !(data.priceValue >= 0)) return res.status(400).json({ message: 'Nome, descrizione e prezzo validi sono obbligatori' });
        Object.assign(product, data); // id immutabile: ordini/codici esistenti restano validi
        await product.save();
        return saveProductWithStripe(res, product);
    } catch (e) { console.error('Update product:', e); return res.status(500).json({ message: 'Errore aggiornamento prodotto: ' + e.message }); }
};
// --- Categorie / sezioni shop ---
const BASE_CATEGORIES = [
    { id: 'web-editing', label: 'Web Editing', sortOrder: 10, color: '#00e5ff' },
    { id: 'bot', label: 'Bot', sortOrder: 20, color: '#7289da' },
    { id: 'settaggi', label: 'Settaggi', sortOrder: 30, color: '#00ff88' },
    { id: 'server', label: 'Server', sortOrder: 40, color: '#ff6b35' },
    { id: 'consulenze', label: 'Consulenze Tecniche', sortOrder: 50, color: '#ffd700' },
    { id: 'consulenze-social', label: 'Consulenze Social Media Manager', sortOrder: 60, color: '#ec4899' }
];
async function mergedCategories(includeArchived = false) {
    const map = new Map(BASE_CATEGORIES.map(c => [c.id, { ...c, isActive: true, productCount: 0 }]));
    try {
        const stored = await Category.find().sort({ sortOrder: 1, label: 1 });
        stored.forEach(c => map.set(c.id, { id: c.id, label: c.label, color: sanitizeColor(c.color, DEFAULT_BRAND_COLOR), isActive: c.isActive !== false, sortOrder: c.sortOrder ?? 100, productCount: 0 }));
    } catch (e) { console.warn('Categorie DB:', e.message); }
    const products = await Product.find().select('category categoryLabel isActive');
    products.forEach(p => {
        if (!p.category) return;
        if (!map.has(p.category)) map.set(p.category, { id: p.category, label: p.categoryLabel || p.category, color: DEFAULT_BRAND_COLOR, isActive: true, sortOrder: 100, productCount: 0 });
        if (p.isActive !== false) map.get(p.category).productCount += 1;
    });
    return [...map.values()]
        .filter(c => includeArchived || c.isActive !== false)
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.label.localeCompare(b.label));
}
app.get('/api/categories', async (req, res) => {
    try { res.json(await mergedCategories(false)); }
    catch (e) { res.status(500).json({ message: 'Errore caricamento categorie' }); }
});
const adminListCategories = async (req, res) => {
    try { res.json(await mergedCategories(true)); }
    catch (e) { res.status(500).json({ message: 'Errore caricamento categorie: ' + e.message }); }
};
const adminCreateCategory = async (req, res) => {
    try {
        const label = String(req.body?.label || req.body?.name || '').trim();
        const id = slugifyProduct(req.body?.id || label);
        if (!label || !id) return res.status(400).json({ message: 'Nome categoria obbligatorio' });
        const existing = (await mergedCategories(true)).find(c => c.id === id);
        if (existing && existing.isActive !== false) return res.status(409).json({ message: `La categoria "${existing.label}" esiste gia` });
        const category = await Category.findOneAndUpdate(
            { id }, { id, label, color: sanitizeColor(req.body?.color, DEFAULT_BRAND_COLOR), isActive: true, sortOrder: Number(req.body?.sortOrder) || 100, updatedAt: new Date() },
            { upsert: true, new: true }
        );
        return res.status(201).json({ category, message: `Categoria "${label}" creata: ora puoi crearci dentro nuovi prodotti.` });
    } catch (e) { return res.status(500).json({ message: 'Errore creazione categoria: ' + e.message }); }
};
const adminUpdateCategory = async (req, res) => {
    try {
        const id = slugifyProduct(req.params.id);
        const label = String(req.body?.label || req.body?.name || '').trim();
        if (!label) return res.status(400).json({ message: 'Nuovo nome categoria obbligatorio' });
        // id immutabile: i prodotti assegnati restano collegati, cambia solo il nome mostrato.
        const category = await Category.findOneAndUpdate(
            { id }, { id, label, ...(req.body?.color !== undefined ? { color: sanitizeColor(req.body.color, DEFAULT_BRAND_COLOR) } : {}), isActive: req.body?.isActive !== undefined ? !!req.body.isActive : true, updatedAt: new Date() },
            { upsert: true, new: true }
        );
        await Product.updateMany({ category: id }, { categoryLabel: label, updatedAt: new Date() });
        // Sync metadata categoria/colore sui prodotti Stripe della categoria (best effort)
        const stripe = getStripeClient();
        if (stripe) {
            const inCategory = await Product.find({ category: id });
            for (const prod of inCategory) {
                const sid = prod.stripeProductId || KNOWN_STRIPE_PRODUCT_IDS[prod.id];
                if (!sid) continue;
                try { await stripe.products.update(sid, { metadata: { siteProductId: prod.id, category: id, categoryLabel: label, color: sanitizeColor(prod.color, sanitizeColor(category.color, DEFAULT_BRAND_COLOR)), categoryColor: sanitizeColor(category.color, DEFAULT_BRAND_COLOR), type: prod.type || 'product' } }); }
                catch (e) { console.warn('Metadata Stripe categoria:', e.message); }
            }
        }
        return res.json({ category, message: `Categoria aggiornata: "${label}" (${category.color || DEFAULT_BRAND_COLOR}), metadata sincronizzati su Stripe.` });
    } catch (e) { return res.status(500).json({ message: 'Errore rinomina categoria: ' + e.message }); }
};
const adminArchiveCategory = async (req, res) => {
    try {
        const id = slugifyProduct(req.params.id);
        const activeProducts = await Product.countDocuments({ category: id, isActive: true });
        if (activeProducts > 0) return res.status(400).json({ message: `Non posso archiviare la categoria: contiene ${activeProducts} prodotti attivi. Spostali in un'altra categoria o archiviali prima.` });
        const current = (await mergedCategories(true)).find(c => c.id === id);
        if (!current) return res.status(404).json({ message: 'Categoria non trovata' });
        const category = await Category.findOneAndUpdate(
            { id }, { id, label: current.label, color: sanitizeColor(current.color, DEFAULT_BRAND_COLOR), isActive: false, sortOrder: current.sortOrder ?? 100, updatedAt: new Date() },
            { upsert: true, new: true }
        );
        return res.json({ category, message: `Categoria "${current.label}" archiviata.` });
    } catch (e) { return res.status(500).json({ message: 'Errore archiviazione categoria: ' + e.message }); }
};

// --- Eliminazione vs archiviazione prodotto ---
// Regola: mai acquistato = eliminato dal sito e da Stripe se Stripe lo
// consente; acquistato almeno una volta = solo archiviato (active=false),
// ordini storici intatti. Stripe API: un Product con Price associati NON
// e cancellabile via API e i Price non sono cancellabili via API, quindi
// in quel caso archiviamo prezzi+prodotto Stripe e rimuoviamo dal sito,
// dicendolo chiaramente (cancellazione definitiva possibile solo da
// Dashboard Stripe eliminando prima i Price mai usati).
function getStripeClient() {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || key.includes('placeholder')) return null;
    return new (require('stripe'))(key);
}
async function productWasPurchased(product, stripe, stripeProductId) {
    // 1) Ordini sito completati/in lavorazione (pending/cancelled = non acquistato)
    const dbCount = await Order.countDocuments({
        status: { $in: ['completed', 'processing'] },
        'items.productId': product.id
    });
    if (dbCount > 0) return { purchased: true, source: 'ordini sito', count: dbCount };
    if (!stripe || !stripeProductId) return { purchased: false };
    // 2) Stripe: abbonamenti, checkout pagati, fatture pagate con questo prodotto/prezzo
    const priceIds = new Set([product.stripePriceId].filter(Boolean));
    try {
        const prices = await stripe.prices.list({ product: stripeProductId, limit: 100 });
        prices.data.forEach(p => priceIds.add(p.id));
    } catch (e) { if (e.code === 'resource_missing') return { purchased: false, stripeMissing: true }; throw e; }
    const lineMatches = (line) => {
        const price = line?.price || line?.pricing?.price_details?.price || line?.price_details?.price;
        const priceId = typeof price === 'string' ? price : price?.id;
        const prod = typeof price === 'object' ? price?.product : null;
        const prodId = typeof prod === 'string' ? prod : prod?.id;
        return (priceId && priceIds.has(priceId)) || prodId === stripeProductId;
    };
    const subs = await stripe.subscriptions.list({ status: 'all', limit: 100 });
    if (subs.data.some(s => (s.items?.data || []).some(lineMatches))) return { purchased: true, source: 'abbonamenti Stripe' };
    const sessions = await stripe.checkout.sessions.list({ limit: 100, expand: ['data.line_items'] });
    if (sessions.data.some(s => s.payment_status === 'paid' && (s.line_items?.data || []).some(lineMatches))) return { purchased: true, source: 'checkout Stripe pagati' };
    const invoices = await stripe.invoices.list({ status: 'paid', limit: 100 });
    if (invoices.data.some(inv => (inv.lines?.data || []).some(lineMatches))) return { purchased: true, source: 'fatture Stripe pagate' };
    return { purchased: false };
}
async function archiveStripeProductAndPrices(stripe, stripeProductId) {
    const prices = await stripe.prices.list({ product: stripeProductId, limit: 100 });
    for (const price of prices.data) {
        if (price.active) { try { await stripe.prices.update(price.id, { active: false }); } catch (e) { console.warn('Price Stripe non archiviato:', e.message); } }
    }
    await stripe.products.update(stripeProductId, { active: false });
}
const adminDeleteOrArchiveProduct = async (req, res) => {
    try {
        const product = await Product.findOne({ id: req.params.id });
        if (!product) return res.status(404).json({ message: 'Prodotto non trovato' });
        const stripe = getStripeClient();
        const stripeProductId = product.stripeProductId || KNOWN_STRIPE_PRODUCT_IDS[product.id] || '';
        let check;
        try {
            check = await productWasPurchased(product, stripe, stripeProductId);
        } catch (e) {
            // Fail-safe: se non posso verificare gli acquisti, NON elimino.
            product.isActive = false; product.updatedAt = new Date(); await product.save();
            if (stripe && stripeProductId) { try { await archiveStripeProductAndPrices(stripe, stripeProductId); } catch (_) {} }
            return res.json({ action: 'archived', purchased: null, product, message: `"${product.title}" archiviato (non eliminato): non sono riuscito a verificare gli acquisti su Stripe (${e.message}).` });
        }
        if (check.purchased) {
            product.isActive = false; product.updatedAt = new Date(); await product.save();
            let stripeNote = '';
            if (stripe && stripeProductId && !check.stripeMissing) {
                try { await archiveStripeProductAndPrices(stripe, stripeProductId); }
                catch (e) { stripeNote = ` Attenzione: archiviazione Stripe fallita: ${e.message}`; }
            }
            return res.json({ action: 'archived', purchased: true, product, message: `"${product.title}" archiviato perche e stato acquistato (${check.source}): nascosto dallo shop, disattivato su Stripe, ordini storici intatti.${stripeNote}` });
        }
        // Mai acquistato: elimina davvero dove possibile.
        let stripeDeleted = false, stripeArchivedOnly = false, stripeNote = '';
        if (stripe && stripeProductId && !check.stripeMissing) {
            try {
                await archiveStripeProductAndPrices(stripe, stripeProductId);
                await stripe.products.del(stripeProductId);
                stripeDeleted = true;
            } catch (e) {
                if (e.code === 'resource_missing') stripeDeleted = true;
                else { stripeArchivedOnly = true; stripeNote = e.message; }
            }
        }
        await Product.deleteOne({ id: product.id });
        if (stripeDeleted || !stripeProductId) {
            return res.json({ action: 'deleted', purchased: false, stripeDeleted: !!stripeProductId, message: `"${product.title}" eliminato dal sito${stripeProductId ? ' e da Stripe' : ''}: non era mai stato acquistato.` });
        }
        return res.json({ action: 'deleted_site_stripe_archived', purchased: false, stripeDeleted: false, message: `"${product.title}" eliminato dal sito: non era mai stato acquistato. Su Stripe e archiviato ma non cancellabile via API perche ha prezzi associati (limite Stripe: i Price si cancellano solo dalla Dashboard). Dettaglio: ${stripeNote}` });
    } catch (e) { return res.status(500).json({ message: 'Errore eliminazione/archiviazione prodotto: ' + e.message }); }
};
const adminArchiveProduct = adminDeleteOrArchiveProduct;
app.get('/api/admin/products', verifyToken, requirePermission('products.view'), adminListProducts);
app.post('/api/admin/products/sync-stripe', verifyToken, requirePermission('products.manage'), adminSyncAllProducts);
app.post('/api/admin/products', verifyToken, requirePermission('products.manage'), adminCreateProduct);
app.put('/api/admin/products/:id', verifyToken, requirePermission('products.manage'), adminUpdateProduct);
app.delete('/api/admin/products/:id', verifyToken, requirePermission('products.manage'), adminDeleteOrArchiveProduct);
app.get('/api/admin/categories', verifyToken, requirePermission('products.view'), adminListCategories);
app.post('/api/admin/categories', verifyToken, requirePermission('products.manage'), adminCreateCategory);
app.put('/api/admin/categories/:id', verifyToken, requirePermission('products.manage'), adminUpdateCategory);
app.delete('/api/admin/categories/:id', verifyToken, requirePermission('products.manage'), adminArchiveCategory);
// Vecchie rotte CRUD: ora protette admin, stesso comportamento
app.post('/api/products', verifyToken, requirePermission('products.manage'), adminCreateProduct);
app.put('/api/products/:id', verifyToken, requirePermission('products.manage'), adminUpdateProduct);
app.delete('/api/products/:id', verifyToken, requirePermission('products.manage'), adminDeleteOrArchiveProduct);

// Reset Products (delete all and re-seed)
app.post('/api/admin/reset-products', verifyToken, isAdmin, async (req, res) => {
    const { password } = req.body;
    if (!process.env.ADMIN_RESET_PASSWORD || password !== process.env.ADMIN_RESET_PASSWORD) {
        return res.status(401).json({ message: "Password errata" });
    }

    try {
        await Product.deleteMany({});

        const defaultProducts = [
            { id: 'creazione-sito-web', category: 'web-editing', title: 'Creazione Sito Web', description: 'Sito web moderno e responsivo creato da zero secondo le tue esigenze.', price: 'Da €299', priceValue: 299, features: ['Design personalizzato', 'Responsivo', 'SEO base', 'Supporto 1 mese'] },
            { id: 'modernizzazione-sito', category: 'web-editing', title: 'Modernizzazione Sito Web', description: 'Rinnovo completo del tuo sito esistente.', price: 'Da €149', priceValue: 149, features: ['Restyling', 'Performance', 'Mobile'] },
            { id: 'sitoweb-minecraft-rp', category: 'web-editing', title: 'Sito Web per Minecraft/Roleplay', description: 'Sito web dedicato a server Minecraft o community roleplay.', price: 'Da €199', priceValue: 199, features: ['Autenticazione', 'Store integrato', 'Status server live'] },
            { id: 'bot-discord', category: 'bot', title: 'Bot Discord Personalizzato', description: 'Bot Discord su misura per le tue esigenze.', price: 'Da €49', priceValue: 49, features: ['Comandi personalizzati', 'Moderazione', 'Hosting 1 mese'] },
            { id: 'bot-telegram', category: 'bot', title: 'Bot Telegram', description: 'Bot Telegram per automazione e gestione community.', price: 'Da €39', priceValue: 39, features: ['Comandi', 'Notifiche', 'Webhook'] },
            { id: 'bot-minecraft', category: 'bot', title: 'Plugin Discord-MC', description: 'Bridge per collegare Minecraft con Discord.', price: 'Da €29', priceValue: 29, features: ['Chat sincronizzata', 'Rich presence'] },
            { id: 'setup-database', category: 'settaggi', title: 'Configurazione Database', description: 'Setup completo di database MySQL, PostgreSQL o MongoDB.', price: 'Da €29', priceValue: 29, features: ['Installazione', 'Ottimizzazione', 'Backup'] },
            { id: 'setup-discord-server', category: 'settaggi', title: 'Setup Discord Server', description: 'Configurazione completa del tuo server Discord.', price: 'Da €49', priceValue: 49, features: ['Canali personalizzati', 'Ruoli', 'Vanity URL'] },
            { id: 'setup-vps', category: 'settaggi', title: 'Configurazione VPS', description: 'Setup e ottimizzazione VPS.', price: 'Da €59', priceValue: 59, features: ['SO installato', 'Firewall', 'SSL', 'Nginx'] },
            { id: 'setup-web-server', category: 'settaggi', title: 'Setup Web Server', description: 'Configurazione web server Nginx o Apache.', price: 'Da €49', priceValue: 49, features: ['Server ottimizzato', 'SSL', 'Cache'] },
            { id: 'setup-minecraft-server', category: 'settaggi', title: 'Setup Minecraft Server', description: 'Configurazione server Minecraft ottimizzato.', price: 'Da €39', priceValue: 39, features: ['Paper/Spigot', 'Plugins', 'Anti-lag'] },
            { id: 'server-minecraft', category: 'server', title: 'Minecraft Server Hosting', description: 'Hosting server Minecraft con hardware dedicato.', price: '€5-25/mese', priceValue: 5, features: ['Hardware dedicato', 'DDoS protection', 'Backup'], plans: [{ name: 'Basic', slots: 10, price: '€5/mese' }, { name: 'Standard', slots: 25, price: '€10/mese' }, { name: 'Premium', slots: 50, price: '€20/mese' }, { name: 'Ultimate', slots: 100, price: '€25/mese' }] },
            { id: 'server-discord', category: 'server', title: 'Discord Server Setup Pro', description: 'Servizio completo setup server Discord professionale.', price: 'Da €79', priceValue: 79, features: ['Design premium', 'Bot personalizzati', 'Gestione 1 mese'] },
            { id: 'consulenza-sviluppo', category: 'consulenze', title: 'Consulenza Sviluppo Software', description: 'Sessione consulenza per progettazione software.', price: '€30/ora', priceValue: 30, features: ['Analisi requisiti', 'Code review', 'Documentazione'] },
            { id: 'consulenza-infra', category: 'consulenze', title: 'Consulenza Infrastruttura IT', description: 'Consulenza su infrastrutture IT e sicurezza.', price: '€40/ora', priceValue: 40, features: ['Analisi', 'Cloud', 'Sicurezza'] },
            { id: 'consulenza-gaming', category: 'consulenze', title: 'Consulenza Gaming Community', description: 'Consulenza per community gaming.', price: '€25/ora', priceValue: 25, features: ['Strategia', 'Setup tecnico', 'Monetizzazione'] }
        ];

        await Product.insertMany(defaultProducts);
        res.json({ message: `Prodotti resettati! ${defaultProducts.length} prodotti inseriti.` });
    } catch (error) {
        res.status(500).json({ message: "Errore durante il reset prodotti: " + error.message });
    }
});

// Seed products (for initial setup)
app.post('/api/products/seed', verifyToken, isAdmin, async (req, res) => {
    try {
        const defaultProducts = [
            // Web Editing
            {
                id: 'creazione-sito-web',
                category: 'web-editing',
                title: 'Creazione Sito Web',
                description: 'Sito web moderno e responsivo creato da zero secondo le tue esigenze. Include design personalizzato, ottimizzazione SEO e hosting iniziale.',
                price: 'Da €299',
                priceValue: 299,
                features: ['Design personalizzato', 'Responsivo (mobile-friendly)', 'Ottimizzazione SEO base', 'Contatti email inclusi', '1 mese di supporto']
            },
            {
                id: 'modernizzazione-sito',
                category: 'web-editing',
                title: 'Modernizzazione Sito Web',
                description: 'Rinnovo completo del tuo sito esistente con design moderno, miglioramento delle performance e aggiornamento tecnologico.',
                price: 'Da €149',
                priceValue: 149,
                features: ['Restyling grafico', 'Miglioramento performance', 'Ottimizzazione mobile', 'Aggiornamento contenuti', '6 mesi di manutenzione']
            },
            {
                id: 'sitoweb-minecraft-rp',
                category: 'web-editing',
                title: 'Sito Web per Minecraft/Roleplay',
                description: 'Sito web dedicato a server Minecraft o community roleplay con sistema autenticazione, store, forum e status del server.',
                price: 'Da €199',
                priceValue: 199,
                features: ['Sistema autenticazione', 'Store integrato', 'Status server live', 'Forum community', 'Patchnotes automatiche']
            },
            // Bot
            {
                id: 'bot-discord',
                category: 'bot',
                title: 'Bot Discord Personalizzato',
                description: 'Bot Discord su misura per le tue esigenze con comandi personalizzati, automazioni, moderazione e integrazioni.',
                price: 'Da €49',
                priceValue: 49,
                features: ['Comandi personalizzati', 'Sistema moderazione', 'Logging avanzato', 'Integrazione API', 'Hosting incluso 1 mese']
            },
            {
                id: 'bot-telegram',
                category: 'bot',
                title: 'Bot Telegram',
                description: 'Bot Telegram per automazione, gestione community, notifiche e molto altro.',
                price: 'Da €39',
                priceValue: 39,
                features: ['Comandi personalizzati', 'Notifiche automatiche', 'Gestione gruppi', 'Webhook integrations', 'Hosting incluso 1 mese']
            },
            {
                id: 'bot-minecraft',
                category: 'bot',
                title: 'Plugin/Mod Discord-MC',
                description: 'Bridge e plugin per collegare il tuo server Minecraft con Discord per chat cross-platform.',
                price: 'Da €29',
                priceValue: 29,
                features: ['Chat sincronizzata', 'Rich presence', 'Notifiche eventi', 'Kill/death tracker', 'Compattibile with Spigot/Paper']
            },
            // Settaggi
            {
                id: 'setup-database',
                category: 'settaggi',
                title: 'Configurazione Database',
                description: 'Setup completo di database MySQL, PostgreSQL o MongoDB ottimizzato per le tue applicazioni.',
                price: 'Da €29',
                priceValue: 29,
                features: ['Installazione e configurazione', 'Ottimizzazione query', 'Backup automatizzati', 'Sicurezza avanzata', 'Documentazione']
            },
            {
                id: 'setup-discord-server',
                category: 'settaggi',
                title: 'Setup Discord Server',
                description: 'Configurazione completa del tuo server Discord con canali, ruoli, bot e automazioni.',
                price: 'Da €49',
                priceValue: 49,
                features: ['Struttura canali personalizzata', 'Sistema ruoli', 'Widget server', 'Vanity URL', 'Server banner professionale']
            },
            {
                id: 'setup-vps',
                category: 'settaggi',
                title: 'Configurazione VPS',
                description: 'Setup e ottimizzazione VPS per hosting di applicazioni web, bot, game server e molto altro.',
                price: 'Da €59',
                priceValue: 59,
                features: ['Installazione SO', 'Configurazione firewall', 'SSL/HTTPS', 'Reverse proxy (Nginx)', 'Performance tuning']
            },
            {
                id: 'setup-web-server',
                category: 'settaggi',
                title: 'Setup Web Server',
                description: 'Configurazione web server Nginx o Apache con ottimizzazioni per alte performance e sicurezza.',
                price: 'Da €49',
                priceValue: 49,
                features: ['Server web ottimizzato', 'Configurazione SSL', 'Cache avanzata', 'Protezione DDoS base', 'Monitoraggio']
            },
            {
                id: 'setup-minecraft-server',
                category: 'settaggi',
                title: 'Setup Minecraft Server',
                description: 'Configurazione e ottimizzazione server Minecraft per performance ottimali e migliore esperienza di gioco.',
                price: 'Da €39',
                priceValue: 39,
                features: ['Paper/Spigot setup', 'Ottimizzazione performance', 'Plugins essenziali', 'Backup automatici', 'Anti-lag tuning']
            },
            // Server
            {
                id: 'server-minecraft',
                category: 'server',
                title: 'Minecraft Server Hosting',
                description: 'Hosting server Minecraft con hardware dedicato, uptime garantito e supporto tecnico specializzato.',
                price: '€5-25/mese',
                priceValue: 5,
                features: ['Hardware dedicato', 'DDoS protection', 'Backup giornalieri', 'Slot espandibili', 'Supporto 24/7'],
                plans: [
                    { name: 'Basic', slots: 10, price: '€5/mese' },
                    { name: 'Standard', slots: 25, price: '€10/mese' },
                    { name: 'Premium', slots: 50, price: '€20/mese' },
                    { name: 'Ultimate', slots: 100, price: '€25/mese' }
                ]
            },
            {
                id: 'server-discord',
                category: 'server',
                title: 'Discord Server Setup Pro',
                description: 'Servizio completo di setup e gestione server Discord professionale per community grandi.',
                price: 'Da €79',
                priceValue: 79,
                features: ['Design premium server', 'Bot personalizzati', 'Widget avanzati', 'Analytics community', '1 mese gestione inclusa']
            },
            // Consulenze
            {
                id: 'consulenza-sviluppo',
                category: 'consulenze',
                title: 'Consulenza Sviluppo Software',
                description: 'Sessione di consulenza per progettazione software, architettura applicativa e best practices di sviluppo.',
                price: '€30/ora',
                priceValue: 30,
                features: ['Analisi requisiti', 'Progettazione architettura', 'Code review', 'Consigli ottimizzazione', 'Documentazione tecnica']
            },
            {
                id: 'consulenza-infra',
                category: 'consulenze',
                title: 'Consulenza Infrastruttura IT',
                description: 'Consulenza su infrastrutture IT, server, cloud e sicurezza informatica per aziende e privati.',
                price: '€40/ora',
                priceValue: 40,
                features: ['Analisi infrastruttura', 'Piano migrazione cloud', 'Sicurezza informatica', 'Cost optimization', 'Report dettagliato']
            },
            {
                id: 'consulenza-gaming',
                category: 'consulenze',
                title: 'Consulenza Gaming Community',
                description: 'Consulenza per community gaming su setup server, moderazione, engagement e monetizzazione.',
                price: '€25/ora',
                priceValue: 25,
                features: ['Strategia community', 'Setup tecnico', 'Monetizzazione', 'Event planning', 'Growth strategy']
            }
        ];

        // Delete existing products
        await Product.deleteMany({});

        // Insert new products
        await Product.insertMany(defaultProducts);

        res.json({ message: 'Prodotti seeded con successo', count: defaultProducts.length });
    } catch (error) {
        console.error('Seed error:', error);
        res.status(500).json({ message: "Errore durante il seed dei prodotti" });
    }
});

// Serve index.html for all non-API routes (SPA support) - MUST be after all API routes
app.get('*', (req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
});

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}

module.exports = app;
