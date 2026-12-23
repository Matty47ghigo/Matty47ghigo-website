// Modalita' manutenzione del sito: PAGINA INTERA per tutti.
// - Attiva: NESSUN bypass automatico. Neanche proprietario, admin o
//   personale loggato, neanche un browser gia' entrato prima: tutti
//   vedono solo la pagina intera di manutenzione, senza sito,
//   menu o dashboard dietro.
// - Unico accesso: password manutenzione impostata dal proprietario,
//   inserita sulla pagina intera. Solo dopo la password giusta quel
//   browser entra, con cookie di sessione breve (1 ora). Nuovo
//   browser/sessione: password da rimettere.
// - Ogni attivazione genera un nuovo sessionId: disattivare e
//   riattivare (o cambiare password) invalida tutti i vecchi bypass.
// - Eccezioni tecniche invisibili, solo per non perdere ordini e
//   servizi: webhook Stripe, webhook bot Telegram, endpoint
//   manutenzione (stato/verifica/uscita). Login, checkout e tutte
//   le altre API sono bloccate finche' non si mette la password:
//   per disattivare, prima si entra con la password, poi login e
//   Dashboard -> Manutenzione -> Disattiva.
// - Solo il proprietario imposta/cambia la password; personale con
//   permesso maintenance.manage puo' attivare/disattivare solo dopo
//   essere entrato con la password (API admin bloccate senza).
// - Password salvata solo hashata (bcrypt), tentativi limitati per IP.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { AdminConfig, MaintenanceAttempt, ensureMongoConnection } = require('./db');
const { logActivity } = require('./activityLog');
const { verifyToken, isAdmin, requirePermission, getAccess } = require('./authMiddleware');

const router = express.Router();
const BYPASS_COOKIE = 'maintenance_bypass';
// Bypass breve: cookie di sessione del browser + scadenza 1 ora.
const BYPASS_TTL_MS = 60 * 60 * 1000;
const DEFAULT_MESSAGE = 'Stiamo facendo manutenzione per migliorare il sito. Riprova tra poco.';

let configCache = null;
let configCacheAt = 0;

const CONFIG_CACHE_MS = 30000;
async function getMaintenanceConfig(force = false) {
    if (!force && configCache && Date.now() - configCacheAt < CONFIG_CACHE_MS) return configCache;
    try {
        await Promise.race([
            ensureMongoConnection(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('MongoDB connection timeout')), 9000)),
        ]);
        let config = await AdminConfig.findOne().maxTimeMS(5000);
        if (!config) config = await AdminConfig.create({});
        if (!config.maintenance) config.maintenance = { enabled: false, message: '', codeHash: '', sessionId: '' };
        configCache = config;
        configCacheAt = Date.now();
        return config;
    } catch (error) {
        // Un errore DB NON deve inventare una manutenzione attiva:
        // usa l'ultimo stato noto; senza cache, stato disattivato.
        console.error('Maintenance config unavailable, using last known state:', error.message);
        if (force) throw error;
        if (configCache) return configCache;
        return { maintenance: { enabled: false, message: '', codeHash: '', sessionId: '' } };
    }
}

function newSessionId() {
    return crypto.randomBytes(24).toString('hex');
}

// Bypass valido SOLO se: manutenzione attiva, token firmato non
// scaduto e sessionId uguale a quello dell'attivazione corrente.
// I vecchi bypass (altra attivazione, password cambiata, formato
// precedente senza sessionId) non valgono piu'.
function hasBypass(req, config) {
    try {
        if (!config?.maintenance?.enabled || !config.maintenance.sessionId) return false;
        const token = req.cookies?.[BYPASS_COOKIE];
        if (!token) return false;
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        return decoded.maintenance === true && decoded.sid === config.maintenance.sessionId;
    } catch {
        return false;
    }
}

// Solo per decidere chi vede il pulsante Disattiva nel banner DOPO
// essere entrato con la password. Essere admin/personale NON fa entrare.
async function isMaintenanceStaff(req) {
    try {
        const token = req.cookies?.token;
        if (!token) return false;
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const access = await getAccess(decoded.userId);
        return !!access && access.has('maintenance.manage');
    } catch {
        return false;
    }
}

const publicState = (config, canBypass) => ({
    enabled: !!config.maintenance.enabled,
    message: config.maintenance.message || DEFAULT_MESSAGE,
    canBypass: !!canBypass,
    codeSet: !!config.maintenance.codeHash,
});

// Stato pubblico: nessuna password/hash. canBypass solo con la
// password giusta gia' inserita in questo browser per QUESTA attivazione.
router.get('/maintenance/status', async (req, res) => {
    try {
        const config = await getMaintenanceConfig();
        const canBypass = hasBypass(req, config);
        const state = publicState(config, canBypass);
        state.canManage = canBypass && (await isMaintenanceStaff(req));
        delete state.codeSet;
        res.json(state);
    } catch (error) {
        // Mai manutenzione inventata per un errore tecnico.
        console.error('Maintenance status error:', error.message);
        res.json({ enabled: false, message: DEFAULT_MESSAGE, canBypass: false, canManage: false });
    }
});

// Verifica password con rate limit: max 5 errori / 15 minuti per IP.
router.post('/maintenance/verify', express.json(), async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (!code) return res.status(400).json({ message: 'Inserisci la password di manutenzione.' });
    try {
        const config = await getMaintenanceConfig(true);
        if (!config.maintenance.enabled) return res.json({ ok: true, enabled: false });
        if (!config.maintenance.codeHash) {
            return res.status(503).json({ message: 'Password manutenzione non ancora impostata dal proprietario.' });
        }
        const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
        const ipHash = crypto.createHash('sha256').update(ip).digest('hex');
        let failures = 0;
        try {
            failures = await MaintenanceAttempt.countDocuments({
                ipHash,
                createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) },
            });
        } catch (e) { console.error('MaintenanceAttempt count:', e.message); }
        if (failures >= 5) {
            return res.status(429).json({ message: 'Troppi tentativi sbagliati. Aspetta 15 minuti e riprova.' });
        }
        const ok = await bcrypt.compare(code, config.maintenance.codeHash);
        if (!ok) {
            try { await MaintenanceAttempt.create({ ipHash }); } catch (e) {}
            return res.status(401).json({ message: 'Password sbagliata.' });
        }
        try { await MaintenanceAttempt.deleteMany({ ipHash }); } catch (e) {}
        // Attivazioni vecchie senza sessionId: crealo ora, cosi' il
        // bypass resta legato a questa attivazione.
        if (!config.maintenance.sessionId) {
            config.maintenance.sessionId = newSessionId();
            await config.save();
            configCache = config;
            configCacheAt = Date.now();
        }
        const bypassToken = jwt.sign(
            { maintenance: true, sid: config.maintenance.sessionId },
            process.env.JWT_SECRET,
            { expiresIn: Math.floor(BYPASS_TTL_MS / 1000) },
        );
        // Cookie di sessione (senza maxAge): chiudi il browser e al
        // prossimo accesso rimetti la password. Scadenza token 1 ora.
        res.cookie(BYPASS_COOKIE, bypassToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            path: '/',
        });
        return res.json({ ok: true });
    } catch (error) {
        console.error('Maintenance verify error:', error.message);
        return res.status(500).json({ message: 'Verifica non riuscita. Riprova.' });
    }
});

router.post('/maintenance/exit', (req, res) => {
    res.clearCookie(BYPASS_COOKIE, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
    });
    res.json({ ok: true });
});

// Dashboard: stato completo per proprietario/personale autorizzato.
// Raggiungibile in manutenzione solo dopo essere entrati con la
// password (il middleware blocca tutto il resto).
router.get('/admin/maintenance', verifyToken, requirePermission('maintenance.manage'), async (req, res) => {
    const config = await getMaintenanceConfig(true);
    res.json(publicState(config, hasBypass(req, config)));
});

// Attiva/disattiva + messaggio: proprietario o permesso manutenzione.
// Attivare NON fa entrare nessuno, neanche chi ha appena cliccato:
// nuova sessionId, tutti i browser vedono la pagina intera e devono
// mettere la password. Disattivare invalida i bypass rimasti.
router.put('/admin/maintenance', verifyToken, requirePermission('maintenance.manage'), express.json(), async (req, res) => {
    try {
        const config = await getMaintenanceConfig(true);
        if (req.body?.enabled === true && !config.maintenance.codeHash) {
            return res.status(400).json({ message: 'Imposta prima la password di manutenzione, poi attiva la manutenzione.' });
        }
        if (typeof req.body?.enabled === 'boolean' && req.body.enabled !== !!config.maintenance.enabled) {
            config.maintenance.enabled = req.body.enabled;
            config.maintenance.sessionId = newSessionId();
        }
        if (typeof req.body?.message === 'string') {
            config.maintenance.message = req.body.message.trim().slice(0, 300);
        }
        config.maintenance.updatedAt = new Date();
        config.maintenance.updatedBy = req.userId;
        await config.save();
        configCache = config;
        configCacheAt = Date.now();
        if (typeof req.body?.enabled === 'boolean') logActivity({ category: 'sistema', type: req.body.enabled ? 'maintenance_on' : 'maintenance_off', description: req.body.enabled ? 'Manutenzione sito attivata' : 'Manutenzione sito disattivata', actor: req.user });
        return res.json(publicState(config, hasBypass(req, config)));
    } catch (error) {
        console.error('Maintenance update error:', error.message);
        return res.status(500).json({ message: 'Aggiornamento manutenzione non riuscito.' });
    }
});

// Password manutenzione: solo proprietario puo' impostarla/cambiarla.
// Cambiarla mentre e' attiva fa uscire tutti i browser: nuova
// sessionId, ognuno deve rimettere la nuova password.
router.put('/admin/maintenance/code', verifyToken, isAdmin, express.json(), async (req, res) => {
    const code = String(req.body?.code || '').trim();
    if (code.length < 6) {
        return res.status(400).json({ message: 'La password deve avere almeno 6 caratteri.' });
    }
    try {
        const config = await getMaintenanceConfig(true);
        config.maintenance.codeHash = await bcrypt.hash(code, 10);
        config.maintenance.sessionId = newSessionId();
        config.maintenance.updatedAt = new Date();
        config.maintenance.updatedBy = req.userId;
        await config.save();
        configCache = config;
        configCacheAt = Date.now();
        return res.json({ ok: true, codeSet: true });
    } catch (error) {
        console.error('Maintenance password error:', error.message);
        return res.status(500).json({ message: 'Impostazione password non riuscita.' });
    }
});

// Blocco API quando manutenzione attiva (pagine: gate frontend a
// pagina intera). Aperte solo le eccezioni tecniche invisibili:
// endpoint manutenzione, webhook Stripe, webhook bot Telegram.
// Login e checkout restano bloccati finche' non si mette la password.
async function maintenanceMiddleware(req, res, next) {
    try {
        if (req.method === 'OPTIONS') return next();
        const path = req.path || '';
        if (!path.startsWith('/api/')) return next(); // pagine: gate frontend
        const alwaysOpen = [
            '/api/maintenance/',
            '/api/shop/webhook/stripe',
            '/api/auth/telegram/bot/webhook',
        ];
        if (alwaysOpen.some((prefix) => path.startsWith(prefix))) return next();
        const config = await getMaintenanceConfig();
        if (!config.maintenance.enabled) return next();
        if (hasBypass(req, config)) return next();
        return res.status(503).json({
            maintenance: true,
            message: config.maintenance.message || DEFAULT_MESSAGE,
        });
    } catch (error) {
        // Un guasto DB non riattiva la manutenzione da solo.
        console.error('Maintenance middleware error:', error.message);
        return next();
    }
}

module.exports = { router, maintenanceMiddleware };
