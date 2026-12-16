// Modalita' manutenzione del sito.
// - Attiva: visitatori/clienti vedono la pagina manutenzione (gate
//   frontend) e le API non essenziali rispondono 503 (checkout incluso).
// - Sempre aperti: login/auth, webhook Stripe (ordini gia' pagati non
//   si perdono), webhook bot Telegram, endpoint manutenzione.
// - Chi lavora: pulsante Entra + codice staff -> cookie bypass 4 ore.
//   Proprietario e personale con permesso maintenance.manage entrano
//   anche da loggati. Solo il proprietario imposta/cambia il codice.
// - Codice salvato solo hashata (bcrypt), tentativi limitati per IP.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { AdminConfig, MaintenanceAttempt } = require('./db');
const { verifyToken, isAdmin, requirePermission, getAccess } = require('./authMiddleware');

const router = express.Router();
const BYPASS_COOKIE = 'maintenance_bypass';
const BYPASS_TTL_MS = 4 * 60 * 60 * 1000;
const DEFAULT_MESSAGE = 'Stiamo facendo manutenzione per migliorare il sito. Riprova tra poco.';

let configCache = null;
let configCacheAt = 0;

async function getMaintenanceConfig(force = false) {
    if (!force && configCache && Date.now() - configCacheAt < 3000) return configCache;
    let config = await AdminConfig.findOne();
    if (!config) config = await AdminConfig.create({});
    if (!config.maintenance) config.maintenance = { enabled: false, message: '', codeHash: '' };
    configCache = config;
    configCacheAt = Date.now();
    return config;
}

function hasBypass(req) {
    try {
        const token = req.cookies?.[BYPASS_COOKIE];
        if (!token) return false;
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        return decoded.maintenance === true;
    } catch {
        return false;
    }
}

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

// Stato pubblico: nessun codice/hash, solo se attiva e se chi chiede
// puo' gia' entrare (bypass o staff loggato).
router.get('/maintenance/status', async (req, res) => {
    try {
        const config = await getMaintenanceConfig();
        const staff = await isMaintenanceStaff(req);
        const canBypass = hasBypass(req) || staff;
        const state = publicState(config, canBypass);
        // Per il banner fisso: solo proprietario/permesso manutenzione
        // vedono il pulsante Disattiva; col solo codice no.
        state.canManage = staff;
        delete state.codeSet;
        res.json(state);
    } catch (error) {
        console.error('Maintenance status error:', error.message);
        res.json({ enabled: false, message: DEFAULT_MESSAGE, canBypass: true });
    }
});

// Verifica codice staff con rate limit: max 5 errori / 15 minuti per IP.
router.post('/maintenance/verify', express.json(), async (req, res) => {
    const code = String(req.body?.code || '');
    if (!code) return res.status(400).json({ message: 'Inserisci il codice.' });
    try {
        const config = await getMaintenanceConfig(true);
        if (!config.maintenance.enabled) return res.json({ ok: true, enabled: false });
        if (!config.maintenance.codeHash) {
            return res.status(503).json({ message: 'Codice manutenzione non ancora impostato dal proprietario.' });
        }
        const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
        const ipHash = crypto.createHash('sha256').update(ip).digest('hex');
        const failures = await MaintenanceAttempt.countDocuments({
            ipHash,
            createdAt: { $gt: new Date(Date.now() - 15 * 60 * 1000) },
        });
        if (failures >= 5) {
            return res.status(429).json({ message: 'Troppi tentativi sbagliati. Aspetta 15 minuti e riprova.' });
        }
        const ok = await bcrypt.compare(code, config.maintenance.codeHash);
        if (!ok) {
            await MaintenanceAttempt.create({ ipHash });
            return res.status(401).json({ message: 'Codice sbagliato.' });
        }
        await MaintenanceAttempt.deleteMany({ ipHash });
        const bypassToken = jwt.sign(
            { maintenance: true },
            process.env.JWT_SECRET,
            { expiresIn: Math.floor(BYPASS_TTL_MS / 1000) },
        );
        res.cookie(BYPASS_COOKIE, bypassToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: BYPASS_TTL_MS,
        });
        return res.json({ ok: true });
    } catch (error) {
        console.error('Maintenance verify error:', error.message);
        return res.status(500).json({ message: 'Verifica non riuscita. Riprova.' });
    }
});

router.post('/maintenance/exit', (req, res) => {
    res.clearCookie(BYPASS_COOKIE);
    res.json({ ok: true });
});

// Dashboard: stato completo per proprietario/personale autorizzato.
router.get('/admin/maintenance', verifyToken, requirePermission('maintenance.manage'), async (req, res) => {
    const config = await getMaintenanceConfig(true);
    res.json(publicState(config, true));
});

// Attiva/disattiva + messaggio: proprietario o permesso manutenzione.
router.put('/admin/maintenance', verifyToken, requirePermission('maintenance.manage'), express.json(), async (req, res) => {
    try {
        const config = await getMaintenanceConfig(true);
        if (req.body?.enabled === true && !config.maintenance.codeHash) {
            return res.status(400).json({ message: 'Imposta prima il codice di accesso staff, poi attiva la manutenzione.' });
        }
        if (typeof req.body?.enabled === 'boolean') config.maintenance.enabled = req.body.enabled;
        if (typeof req.body?.message === 'string') {
            config.maintenance.message = req.body.message.trim().slice(0, 300);
        }
        config.maintenance.updatedAt = new Date();
        config.maintenance.updatedBy = req.userId;
        await config.save();
        configCache = config;
        configCacheAt = Date.now();
        return res.json(publicState(config, true));
    } catch (error) {
        console.error('Maintenance update error:', error.message);
        return res.status(500).json({ message: 'Aggiornamento manutenzione non riuscito.' });
    }
});

// Codice staff: solo proprietario puo' impostarlo/cambiarlo.
router.put('/admin/maintenance/code', verifyToken, isAdmin, express.json(), async (req, res) => {
    const code = String(req.body?.code || '');
    if (code.length < 6) {
        return res.status(400).json({ message: 'Il codice deve avere almeno 6 caratteri.' });
    }
    try {
        const config = await getMaintenanceConfig(true);
        config.maintenance.codeHash = await bcrypt.hash(code, 10);
        config.maintenance.updatedAt = new Date();
        config.maintenance.updatedBy = req.userId;
        await config.save();
        configCache = config;
        configCacheAt = Date.now();
        return res.json({ ok: true, codeSet: true });
    } catch (error) {
        console.error('Maintenance code error:', error.message);
        return res.status(500).json({ message: 'Impostazione codice non riuscita.' });
    }
});

// Blocco API quando manutenzione attiva (pagine: gate frontend).
async function maintenanceMiddleware(req, res, next) {
    try {
        if (req.method === 'OPTIONS') return next();
        const path = req.path || '';
        if (!path.startsWith('/api/')) return next(); // pagine: gate frontend
        const alwaysOpen = [
            '/api/maintenance/',
            '/api/auth/',
            '/api/shop/webhook/stripe',
        ];
        if (alwaysOpen.some((prefix) => path.startsWith(prefix))) return next();
        const config = await getMaintenanceConfig();
        if (!config.maintenance.enabled) return next();
        if (hasBypass(req) || (await isMaintenanceStaff(req))) return next();
        return res.status(503).json({
            maintenance: true,
            message: config.maintenance.message || DEFAULT_MESSAGE,
        });
    } catch (error) {
        // In caso di errore DB non blocchiamo il sito.
        console.error('Maintenance middleware error:', error.message);
        return next();
    }
}

module.exports = { router, maintenanceMiddleware };
