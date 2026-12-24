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
    syncDiscount, discountSyncStatus, assertDiscountCodeAvailable, deactivateHolidayCode,
} = require('./holidays');

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_live_placeholder');

async function getConfig() {
    await ensureMongoConnection();
    let config = await AdminConfig.findOne();
    if (!config) config = await AdminConfig.create({});
    return config;
}

async function adminPayload(settings) {
    const stripeSync = {};
    for (const h of HOLIDAYS) {
        stripeSync[h.id] = await discountSyncStatus(stripe, h, settings.items[h.id], settings.activeId === h.id);
    }
    return {
        ...settings,
        holidays: HOLIDAYS,
        effects: EFFECTS,
        intensities: INTENSITIES,
        sounds: SOUNDS,
        themes: COLOR_THEMES,
        stripeSync,
    };
}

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
        res.json(await adminPayload(mergeHolidaySettings(config.holidays)));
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
        // 1) Controllo preventivo di tutti i codici: nessun codice
        //    esistente non festività (es. SCONTO30) viene toccato.
        for (const h of HOLIDAYS) await assertDiscountCodeAvailable(stripe, h, next.items[h.id]);

        // 2) Codici rimossi/cambiati: disattiva solo quelli che
        //    appartengono davvero alla stessa festività.
        for (const h of HOLIDAYS) {
            const oldItem = before.items[h.id];
            const newItem = next.items[h.id];
            if (oldItem.code && oldItem.code !== newItem.code) {
                await deactivateHolidayCode(stripe, h, oldItem.code);
            }
        }

        // 3) Ogni sconto impostato viene creato/aggiornato su Stripe
        //    subito al salvataggio, anche per festività inattive:
        //    coupon + promotion code identici, promo attivo solo
        //    mentre la festività è attiva. Stesso codice/percentuale
        //    ogni anno; cambio percentuale = stesso codice aggiornato.
        const discounts = {};
        for (const h of HOLIDAYS) {
            const item = next.items[h.id];
            if (item.code && item.percent) {
                discounts[h.id] = await syncDiscount(stripe, h, item, { active: next.activeId === h.id });
            }
        }
        const discount = next.activeId ? (discounts[next.activeId] || null) : null;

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
        res.json({ success: true, message: 'Festività salvate e sconti sincronizzati con Stripe.', discount, discounts, ...(await adminPayload(next)) });
    } catch (error) {
        console.error('Holidays admin put error:', error.message);
        res.status(error.status || 500).json({ error: error.message || 'Errore salvataggio festività' });
    }
});

module.exports = router;
