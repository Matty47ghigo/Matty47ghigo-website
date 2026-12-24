// Festività commerciali Matty47ghigo Studios.
// Solo ricorrenze che impattano sulle vendite in Italia. Per ogni
// festività Mattia sceglie effetto, intensità, striscia, colori e
// sconto: tutto salvato in MongoDB e riusato identico ogni anno.
// Lo sconto è SEMPRE lo stesso ogni anno: codice e percentuale
// salvati una volta restano quelli; riattivando la festività si
// riattiva lo stesso codice su Stripe, disattivandola si disattiva.

const EFFECTS = ['neve', 'cuori', 'coriandoli', 'fuochi', 'uova', 'zucche', 'stelle', 'foglie', 'sole', 'fiori', 'nessuno'];
const INTENSITIES = ['leggera', 'normale', 'forte'];
const SOUNDS = ['sleigh-bells', 'carillon-natale', 'campanelle-natale', 'fuochi-champagne', 'cassa-saldi', 'cuore-arpa', 'pop-caldo', 'pulcino-primavera', 'carillon-fiore', 'onde-sole', 'campanella-scuola', 'zucca-pop', 'cassa-black-friday', 'blip-digitale', 'campanelle', 'pop', 'sparkle', 'fuochi', 'cuore', 'monete', 'nessuno'];
// Suoni file liberi da diritti (CC0, sintesi propria):
// client/src/components/holidaySoundsData.js + LICENSE
const COLOR_THEMES = {
    natale: { bg: '#14532d', fg: '#ffffff' },
    rosso: { bg: '#991b1b', fg: '#ffffff' },
    nero: { bg: '#111827', fg: '#facc15' },
    blu: { bg: '#1e3a8a', fg: '#ffffff' },
    viola: { bg: '#581c87', fg: '#ffffff' },
    rosa: { bg: '#9d174d', fg: '#ffffff' },
    arancio: { bg: '#9a3412', fg: '#ffffff' },
    verde: { bg: '#166534', fg: '#ffffff' },
    giallo: { bg: '#facc15', fg: '#111827' },
    azzurro: { bg: '#0369a1', fg: '#ffffff' },
};

const HOLIDAYS = [
    { id: 'natale', name: 'Natale', emoji: '🎄', effect: 'neve', theme: 'natale', banner: '🎄 Buon Natale da Matty47ghigo Studios 🎅' },
    { id: 'capodanno', name: 'Capodanno', emoji: '🎆', effect: 'fuochi', theme: 'nero', banner: '🎆 Buon Anno da Matty47ghigo Studios 🥂' },
    { id: 'saldi-gennaio', name: 'Saldi di gennaio', emoji: '🏷️', effect: 'coriandoli', theme: 'rosso', banner: '🏷️ Saldi di gennaio su Matty47ghigo Studios' },
    { id: 'san-valentino', name: 'San Valentino', emoji: '❤️', effect: 'cuori', theme: 'rosa', banner: '❤️ San Valentino da Matty47ghigo Studios' },
    { id: 'festa-papa', name: 'Festa del Papà', emoji: '👔', effect: 'stelle', theme: 'blu', banner: '👔 Buona Festa del Papà da Matty47ghigo Studios' },
    { id: 'pasqua', name: 'Pasqua', emoji: '🐣', effect: 'uova', theme: 'verde', banner: '🐣 Buona Pasqua da Matty47ghigo Studios' },
    { id: 'festa-mamma', name: 'Festa della Mamma', emoji: '🌸', effect: 'fiori', theme: 'rosa', banner: '🌸 Buona Festa della Mamma da Matty47ghigo Studios' },
    { id: 'saldi-estivi', name: 'Saldi estivi', emoji: '☀️', effect: 'sole', theme: 'arancio', banner: '☀️ Saldi estivi su Matty47ghigo Studios' },
    { id: 'back-to-school', name: 'Back to School', emoji: '🎒', effect: 'foglie', theme: 'azzurro', banner: '🎒 Back to School con Matty47ghigo Studios' },
    { id: 'halloween', name: 'Halloween', emoji: '🎃', effect: 'zucche', theme: 'arancio', banner: '🎃 Halloween da Matty47ghigo Studios' },
    { id: 'black-friday', name: 'Black Friday', emoji: '🛍️', effect: 'coriandoli', theme: 'nero', banner: '🛍️ Black Friday su Matty47ghigo Studios' },
    { id: 'cyber-monday', name: 'Cyber Monday', emoji: '💻', effect: 'stelle', theme: 'viola', banner: '💻 Cyber Monday su Matty47ghigo Studios' },
];
const HOLIDAY_IDS = HOLIDAYS.map((h) => h.id);
const DEFAULT_SOUNDS = {
    natale: 'sleigh-bells', capodanno: 'fuochi-champagne', 'saldi-gennaio': 'cassa-saldi',
    'san-valentino': 'cuore-arpa', 'festa-papa': 'pop-caldo', pasqua: 'pulcino-primavera',
    'festa-mamma': 'carillon-fiore', 'saldi-estivi': 'onde-sole', 'back-to-school': 'campanella-scuola',
    halloween: 'zucca-pop', 'black-friday': 'cassa-black-friday', 'cyber-monday': 'blip-digitale',
};
// Vecchi default generici WebAudio: migrati ai nuovi suoni a tema CC0.
const LEGACY_DEFAULT_SOUNDS = {
    natale: 'campanelle', capodanno: 'fuochi', 'saldi-gennaio': 'monete',
    'san-valentino': 'cuore', 'festa-papa': 'pop', pasqua: 'sparkle',
    'festa-mamma': 'sparkle', 'saldi-estivi': 'pop', 'back-to-school': 'pop',
    halloween: 'pop', 'black-friday': 'monete', 'cyber-monday': 'sparkle',
};

const normalizeCode = (code) => String(code || '').trim().toUpperCase();
const hex = (v, fallback) => (/^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v).toLowerCase() : fallback);

function defaultItem(h) {
    return {
        effect: h.effect,
        intensity: 'normale',
        showEffect: true,
        showBanner: true,
        banner: h.banner,
        theme: h.theme,
        bg: COLOR_THEMES[h.theme].bg,
        fg: COLOR_THEMES[h.theme].fg,
        code: '',
        percent: null,
        excludesConsultations: false,
        soundEnabled: true,
        sound: DEFAULT_SOUNDS[h.id] || 'pop',
        volume: 40,
    };
}

// Impostazioni complete con default: Natale attivo, effetti accesi.
function mergeHolidaySettings(saved) {
    const items = {};
    for (const h of HOLIDAYS) {
        const s = (saved && saved.items && saved.items[h.id]) || {};
        const d = defaultItem(h);
        const theme = COLOR_THEMES[s.theme] ? s.theme : d.theme;
        items[h.id] = {
            effect: EFFECTS.includes(s.effect) ? s.effect : d.effect,
            intensity: INTENSITIES.includes(s.intensity) ? s.intensity : d.intensity,
            showEffect: s.showEffect !== false,
            showBanner: s.showBanner !== false,
            banner: typeof s.banner === 'string' && s.banner.trim() ? s.banner.slice(0, 200) : d.banner,
            theme,
            bg: hex(s.bg, COLOR_THEMES[theme].bg),
            fg: hex(s.fg, COLOR_THEMES[theme].fg),
            code: normalizeCode(s.code),
            percent: Number.isFinite(Number(s.percent)) && Number(s.percent) > 0 ? Number(s.percent) : null,
            excludesConsultations: s.excludesConsultations === true,
            soundEnabled: s.soundEnabled !== false,
            sound: s.sound === LEGACY_DEFAULT_SOUNDS[h.id] ? d.sound
                : SOUNDS.includes(s.sound) ? s.sound : d.sound,
            volume: Number.isFinite(Number(s.volume)) ? Math.min(100, Math.max(0, Math.round(Number(s.volume)))) : d.volume,
        };
    }
    return {
        effectsEnabled: !saved || saved.effectsEnabled !== false,
        activeId: saved && (saved.activeId === null || HOLIDAY_IDS.includes(saved.activeId))
            ? saved.activeId
            : 'natale',
        items,
    };
}

function validateHolidaySettings(settings) {
    const errors = [];
    const seenCodes = new Map();
    for (const h of HOLIDAYS) {
        const item = settings.items[h.id];
        if (item.code && !/^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(item.code)) {
            errors.push(`${h.name}: codice sconto non valido (3-30 caratteri, lettere/numeri/-/_).`);
        }
        if ((item.code && !item.percent) || (!item.code && item.percent)) {
            errors.push(`${h.name}: codice e percentuale vanno impostati insieme, oppure nessuno dei due.`);
        }
        if (item.percent && (!Number.isInteger(item.percent) || item.percent < 1 || item.percent > 100)) {
            errors.push(`${h.name}: percentuale intera tra 1 e 100.`);
        }
        if (item.code) {
            if (seenCodes.has(item.code)) errors.push(`Codice ${item.code} usato sia per ${seenCodes.get(item.code)} sia per ${h.name}: ogni festività deve avere il suo codice.`);
            seenCodes.set(item.code, h.name);
        }
    }
    return errors;
}

function publicHoliday(settings) {
    if (!settings.activeId) return { effectsEnabled: settings.effectsEnabled, active: null };
    const h = HOLIDAYS.find((x) => x.id === settings.activeId);
    const item = settings.items[h.id];
    const discount = item.code && item.percent ? { code: item.code, percent: item.percent } : null;
    const banner = discount
        ? `${item.banner} — usa il codice ${discount.code} per -${discount.percent}%`
        : item.banner;
    return {
        effectsEnabled: settings.effectsEnabled,
        active: {
            id: h.id, name: h.name, emoji: h.emoji,
            effect: item.effect, intensity: item.intensity,
            showEffect: item.showEffect, showBanner: item.showBanner,
            banner, bg: item.bg, fg: item.fg, discount,
            soundEnabled: item.soundEnabled, sound: item.sound, volume: item.volume,
        },
    };
}

// --- Sincronizzazione sconto su Stripe (client iniettabile per i test) ---
const PER_USER_METADATA = {
    per_user_one_time: 'true',
    requires_registered_user: 'true',
    redemption_enforcement: 'site_discount_redemptions',
};

async function deactivateCode(stripe, code) {
    if (!code) return 0;
    let promos = [];
    try { promos = (await stripe.promotionCodes.list({ code, limit: 100 })).data || []; } catch (_) { return 0; }
    let n = 0;
    for (const promo of promos.filter((p) => p.active)) {
        await stripe.promotionCodes.update(promo.id, { active: false });
        n += 1;
    }
    return n;
}

// Attiva lo sconto salvato della festività: stesso codice e stessa
// percentuale ogni anno. Se la percentuale è cambiata, ricrea il
// coupon con lo stesso id/codice. Non tocca codici di altre
// festività o coupon esistenti non festività (es. SCONTO30).
async function activateDiscount(stripe, holiday, item) {
    const code = normalizeCode(item.code);
    const percent = item.percent;
    if (!code || !percent) return { active: false };
    const metadata = {
        ...PER_USER_METADATA,
        holiday_id: holiday.id,
        holiday_name: holiday.name,
        excludes_consultations: item.excludesConsultations ? 'true' : 'false',
    };
    let coupon = null;
    try { coupon = await stripe.coupons.retrieve(code); } catch (_) { coupon = null; }
    if (coupon && coupon.metadata?.holiday_id && coupon.metadata.holiday_id !== holiday.id) {
        throw Object.assign(new Error(`Il codice ${code} è già lo sconto di un'altra festività.`), { status: 400 });
    }
    if (coupon && !coupon.metadata?.holiday_id) {
        throw Object.assign(new Error(`Il codice ${code} esiste già su Stripe e non è uno sconto festività: scegli un altro codice.`), { status: 400 });
    }
    const needsRecreate = coupon && (coupon.percent_off !== percent || coupon.valid === false);
    if (needsRecreate) {
        await deactivateCode(stripe, code);
        await stripe.coupons.del(coupon.id);
        coupon = null;
    }
    if (!coupon) {
        coupon = await stripe.coupons.create({
            id: code,
            percent_off: percent,
            duration: 'once',
            name: `${holiday.name} -${percent}%`,
            metadata,
        });
    } else if (JSON.stringify(coupon.metadata || {}) !== JSON.stringify({ ...(coupon.metadata || {}), ...metadata })) {
        coupon = await stripe.coupons.update(coupon.id, { metadata: { ...(coupon.metadata || {}), ...metadata } });
    }
    const promos = (await stripe.promotionCodes.list({ code, limit: 100 })).data || [];
    let promo = promos.find((p) => p.active && (p.coupon?.id || p.coupon) === coupon.id);
    if (!promo) {
        const inactive = promos.find((p) => !p.active && (p.coupon?.id || p.coupon) === coupon.id);
        if (inactive) {
            try { promo = await stripe.promotionCodes.update(inactive.id, { active: true, metadata }); } catch (_) { promo = null; }
        }
    }
    if (!promo) {
        promo = await stripe.promotionCodes.create({ coupon: coupon.id, code, active: true, metadata });
    }
    return { active: true, code, percent, couponId: coupon.id, promotionCodeId: promo.id };
}

module.exports = {
    EFFECTS, INTENSITIES, SOUNDS, COLOR_THEMES, HOLIDAYS, HOLIDAY_IDS,
    mergeHolidaySettings, validateHolidaySettings, publicHoliday,
    activateDiscount, deactivateCode, normalizeCode,
};
