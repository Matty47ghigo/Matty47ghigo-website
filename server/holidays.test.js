const test = require('node:test');
const assert = require('node:assert/strict');
const {
    HOLIDAYS, SOUNDS, mergeHolidaySettings, validateHolidaySettings,
    publicHoliday, activateDiscount, syncDiscount, discountSyncStatus, deactivateCode,
} = require('./holidays');

test('default: Natale attivo, neve, striscia Buon Natale, nessuno sconto inventato', () => {
    const s = mergeHolidaySettings(null);
    assert.equal(s.activeId, 'natale');
    assert.equal(s.effectsEnabled, true);
    const pub = publicHoliday(s);
    assert.equal(pub.active.effect, 'neve');
    assert.match(pub.active.banner, /Buon Natale da Matty47ghigo Studios/);
    assert.equal(pub.active.discount, null);
    assert.equal(pub.active.sound, 'sleigh-bells');
    assert.equal(pub.active.soundEnabled, true);
    assert.equal(pub.active.volume, 40);
    assert.equal(HOLIDAYS.length, 12);
});

test('scelte salvate riusate identiche: effetto, intensità, colori, striscia nascosta', () => {
    const s = mergeHolidaySettings({
        effectsEnabled: true,
        activeId: 'halloween',
        items: { halloween: { effect: 'foglie', intensity: 'forte', showBanner: false, bg: '#000000', fg: '#ff8800', banner: 'Boo', code: 'boo10', percent: 10, excludesConsultations: true } },
    });
    const pub = publicHoliday(s);
    assert.equal(pub.active.effect, 'foglie');
    assert.equal(pub.active.intensity, 'forte');
    assert.equal(pub.active.showBanner, false);
    assert.equal(pub.active.bg, '#000000');
    assert.deepEqual(pub.active.discount, { code: 'BOO10', percent: 10 });
    assert.match(pub.active.banner, /BOO10.*-10%/);
});

test('validazione: codice senza percentuale e codici duplicati rifiutati', () => {
    const s = mergeHolidaySettings({ items: {
        natale: { code: 'FESTA20' },
        pasqua: { code: 'FESTA20', percent: 20 },
        halloween: { code: 'FESTA20', percent: 20 },
    } });
    const errors = validateHolidaySettings(s).join(' ');
    assert.match(errors, /insieme/);
    assert.match(errors, /ogni festività deve avere il suo codice/);
});

// Stripe finto in memoria: verifica stesso codice ogni anno.
function fakeStripe() {
    const coupons = new Map();
    const promos = [];
    let seq = 0;
    return {
        coupons: {
            retrieve: async (id) => {
                if (!coupons.has(id)) throw new Error('No such coupon');
                return coupons.get(id);
            },
            create: async (data) => {
                const c = { ...data, valid: true, times_redeemed: 0 };
                coupons.set(c.id, c);
                return c;
            },
            update: async (id, data) => Object.assign(coupons.get(id), data),
            del: async (id) => { coupons.delete(id); return { deleted: true }; },
        },
        promotionCodes: {
            list: async ({ code }) => ({ data: promos.filter((p) => p.code === code) }),
            create: async (data) => {
                const p = { id: `promo_${++seq}`, active: true, ...data };
                promos.push(p);
                return p;
            },
            update: async (id, data) => Object.assign(promos.find((p) => p.id === id), data),
        },
        _coupons: coupons, _promos: promos,
    };
}

test('sconto stesso ogni anno: attiva, disattiva, riattiva identico; cambio percentuale stesso codice', async () => {
    const stripe = fakeStripe();
    const natale = HOLIDAYS.find((h) => h.id === 'natale');
    const item = { code: 'NATALE20', percent: 20, excludesConsultations: false };

    const first = await activateDiscount(stripe, natale, item);
    assert.equal(first.active, true);
    assert.equal(stripe._coupons.get('NATALE20').percent_off, 20);
    assert.equal(stripe._promos.filter((p) => p.active).length, 1);

    // Fine festività: codice disattivato, checkout lo rifiuta.
    await deactivateCode(stripe, 'NATALE20');
    assert.equal(stripe._promos.filter((p) => p.active).length, 0);

    // Anno dopo: stesso codice, stessa percentuale, riattivato.
    const again = await activateDiscount(stripe, natale, item);
    assert.equal(again.code, 'NATALE20');
    assert.equal(again.percent, 20);
    assert.equal(stripe._coupons.size, 1);
    assert.equal(stripe._promos.filter((p) => p.active).length, 1);

    // Mattia cambia percentuale: stesso codice, coupon aggiornato.
    const changed = await activateDiscount(stripe, natale, { ...item, percent: 25 });
    assert.equal(changed.code, 'NATALE20');
    assert.equal(stripe._coupons.get('NATALE20').percent_off, 25);
    assert.equal(stripe._promos.filter((p) => p.active).length, 1);
});

test('non tocca coupon esistenti non festività (es. SCONTO30)', async () => {
    const stripe = fakeStripe();
    stripe._coupons.set('SCONTO30', { id: 'SCONTO30', amount_off: 3000, valid: true, metadata: {} });
    const natale = HOLIDAYS.find((h) => h.id === 'natale');
    await assert.rejects(
        () => activateDiscount(stripe, natale, { code: 'SCONTO30', percent: 30 }),
        /esiste già su Stripe/,
    );
    assert.equal(stripe._coupons.get('SCONTO30').amount_off, 3000);
});

test('suoni a tema CC0 default per ogni festività e migrazione vecchi default generici', () => {
    const expected = {
        natale: 'sleigh-bells', capodanno: 'fuochi-champagne', 'saldi-gennaio': 'cassa-saldi',
        'san-valentino': 'cuore-arpa', 'festa-papa': 'pop-caldo', pasqua: 'pulcino-primavera',
        'festa-mamma': 'carillon-fiore', 'saldi-estivi': 'onde-sole', 'back-to-school': 'campanella-scuola',
        halloween: 'zucca-pop', 'black-friday': 'cassa-black-friday', 'cyber-monday': 'blip-digitale',
    };
    const s = mergeHolidaySettings({ items: { halloween: { sound: 'pop' }, pasqua: { sound: 'sparkle' }, capodanno: { sound: 'nessuno' } } });
    for (const [id, sound] of Object.entries(expected)) {
        assert.ok(SOUNDS.includes(sound), sound);
        if (id !== 'capodanno') assert.equal(s.items[id].sound, sound, id);
    }
    assert.equal(s.items.capodanno.sound, 'nessuno');
});

test('salvataggio festività inattiva crea subito coupon+promo su Stripe, promo disattivato; stato sincronizzazione', async () => {
    const stripe = fakeStripe();
    const capodanno = HOLIDAYS.find((h) => h.id === 'capodanno');
    const item = { code: 'CAPODANNO15', percent: 15, excludesConsultations: false };

    // Prima del salvataggio: non sincronizzato.
    let status = await discountSyncStatus(stripe, capodanno, item, false);
    assert.equal(status.state, 'unsynced');
    assert.match(status.label, /Non sincronizzato/);

    // Salva da Dashboard -> Festività senza attivare Capodanno:
    // coupon e promotion code esistono su Stripe, promo inattivo.
    const saved = await syncDiscount(stripe, capodanno, item, { active: false });
    assert.equal(saved.synced, true);
    assert.equal(stripe._coupons.get('CAPODANNO15').percent_off, 15);
    assert.equal(stripe._coupons.get('CAPODANNO15').metadata.holiday_id, 'capodanno');
    assert.equal(stripe._promos.filter((p) => p.code === 'CAPODANNO15' && p.active).length, 0);
    status = await discountSyncStatus(stripe, capodanno, item, false);
    assert.equal(status.state, 'synced');
    assert.match(status.label, /Sincronizzato su Stripe/);

    // Attivazione: stesso codice diventa attivo; percentuale cambiata
    // da inattiva: stesso codice aggiornato su Stripe, promo spento.
    await syncDiscount(stripe, capodanno, item, { active: true });
    assert.equal(stripe._promos.filter((p) => p.code === 'CAPODANNO15' && p.active).length, 1);
    await syncDiscount(stripe, capodanno, { ...item, percent: 20 }, { active: false });
    assert.equal(stripe._coupons.get('CAPODANNO15').percent_off, 20);
    assert.equal(stripe._promos.filter((p) => p.code === 'CAPODANNO15' && p.active).length, 0);
    status = await discountSyncStatus(stripe, capodanno, { ...item, percent: 20 }, false);
    assert.equal(status.state, 'synced');
});
