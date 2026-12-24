// Dashboard -> Festività commerciali + stato pubblico per il sito.
// Impostazioni in AdminConfig.holidays (MongoDB). Lo sconto di ogni
// festività è sempre lo stesso ogni anno: attivando la festività si
// riattiva il suo codice Stripe salvato, disattivandola (o attivando
// un'altra festività) quel codice viene disattivato e il checkout lo
// rifiuta. Nessuno sconto impostato = solo effetti e striscia.
const express = require('express');
const Stripe = require('stripe');
const { AdminConfig, User, ensureMongoConnection } = require('./db');
const { verifyToken, requirePermission } = require('./authMiddleware');
const { logActivity } = require('./activityLog');
const {
    HOLIDAYS, EFFECTS, INTENSITIES, SOUNDS, COLOR_THEMES,
    mergeHolidaySettings, validateHolidaySettings, publicHoliday,
    activateDiscount, deactivateCode,
} = require('./holidays');

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_live_placeholder');

async function getConfig() {
    await ensureMongoConnection();
    let config = await AdminConfig.findOne();
    if (!config) config = await AdminConfig.create({});
    return config;
}

const adminPayload = (settings) => ({
    ...settings,
    holidays: HOLIDAYS,
    effects: EFFECTS,
    intensities: INTENSITIES,
    sounds: SOUNDS,
    themes: COLOR_THEMES,
});

// Stato pubblico: festività attiva, effetto, striscia, sconto.
router.get('/holidays/active', async (req, res) => {
    try {
        const config = await getConfig();
        res.json(publicHoliday(mergeHolidaySettings(config.holidays)));
    } catch (error) {
        // Mai effetti inventati per un errore tecnico.
        console.error('Holidays public error:', error.message);
        res.json({ effectsEnabled: false, active: null });
    }
});

router.get('/admin/holidays', verifyToken, requirePermission('coupons.view'), async (req, res) => {
    try {
        const config = await getConfig();
        res.json(adminPayload(mergeHolidaySettings(config.holidays)));
    } catch (error) {
        console.error('Holidays admin get error:', error.message);
        res.status(500).json({ error: 'Errore caricamento festività' });
    }
});

router.put('/admin/holidays', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const config = await getConfig();
        const before = mergeHolidaySettings(config.holidays);
        const next = mergeHolidaySettings({
            effectsEnabled: req.body?.effectsEnabled,
            activeId: req.body?.activeId === undefined ? before.activeId : req.body.activeId,
            items: req.body?.items || before.items,
        });
        const errors = validateHolidaySettings(next);
        if (errors.length) return res.status(400).json({ error: errors.join(' ') });

        // Sincronizza Stripe PRIMA di salvare: se Stripe rifiuta, le
        // impostazioni restano quelle precedenti.
        // 1) Disattiva i codici che non devono più valere: festività
        //    non più attiva, codice cambiato/rimosso, sconto di una
        //    festività inattiva modificato.
        const codesToDeactivate = new Set();
        for (const h of HOLIDAYS) {
            const oldItem = before.items[h.id];
            const newItem = next.items[h.id];
            const wasActive = before.activeId === h.id;
            const isActive = next.activeId === h.id;
            if (oldItem.code && (!isActive || oldItem.code !== newItem.code)) codesToDeactivate.add(oldItem.code);
            if (!wasActive && !isActive && newItem.code
                && (oldItem.code !== newItem.code || oldItem.percent !== newItem.percent)) {
                codesToDeactivate.add(newItem.code);
            }
        }
        // Il codice della festività attiva non va mai disattivato qui:
        // activateDiscount sotto lo riattiva/aggiorna identico.
        const activeItem = next.activeId ? next.items[next.activeId] : null;
        if (activeItem?.code) codesToDeactivate.delete(activeItem.code);
        for (const code of codesToDeactivate) await deactivateCode(stripe, code);

        // 2) Attiva lo sconto salvato della festività attiva (stesso
        //    codice/percentuale ogni anno), se impostato.
        let discount = null;
        if (next.activeId && activeItem.code && activeItem.percent) {
            const holiday = HOLIDAYS.find((h) => h.id === next.activeId);
            discount = await activateDiscount(stripe, holiday, activeItem);
        }

        config.holidays = next;
        config.markModified('holidays');
        await config.save();

        const actor = await User.findById(req.userId).select('name surname email').catch(() => null);
        const activeName = next.activeId ? HOLIDAYS.find((h) => h.id === next.activeId)?.name : 'nessuna';
        logActivity({
            category: 'sistema',
            type: 'holidays_update',
            description: `Festività aggiornate: attiva ${activeName}, effetti ${next.effectsEnabled ? 'accesi' : 'spenti'}${discount ? `, sconto ${discount.percent}% attivo` : ''}`,
            actor,
            meta: { activeHoliday: next.activeId || '', effectsEnabled: next.effectsEnabled },
        });
        res.json({ success: true, message: 'Festività salvate.', discount, ...adminPayload(next) });
    } catch (error) {
        console.error('Holidays admin put error:', error.message);
        res.status(error.status || 500).json({ error: error.message || 'Errore salvataggio festività' });
    }
});

module.exports = router;
