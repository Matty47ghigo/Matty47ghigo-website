const test = require('node:test');
const assert = require('node:assert');
// db.js richiede mongoose ma non si connette da solo all'import
// dei modelli usati qui: testiamo solo la pulizia metadati.
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/test';
const { cleanMeta, ACTIVITY_CATEGORIES, CATEGORY_PERMISSIONS } = require('./activityLog');

test('cleanMeta rimuove chiavi sensibili e tronca le stringhe', () => {
    const out = cleanMeta({
        method: 'google',
        password: 'x', code: '123456', token: 'abc', secret: 's',
        content: 'messaggio intero', phone: '+39 331',
        orderNumber: 'ORD-1', total: 30, ok: true,
        long: 'a'.repeat(500),
    });
    assert.deepEqual(Object.keys(out).sort(), ['long', 'method', 'ok', 'orderNumber', 'total']);
    assert.equal(out.long.length, 120);
});

test('categorie e permessi coerenti', () => {
    for (const c of ['accessi', 'ticket', 'account', 'assistenza', 'shop', 'preventivi', 'candidature', 'sistema']) {
        assert.ok(ACTIVITY_CATEGORIES.includes(c), c);
    }
    assert.equal(CATEGORY_PERMISSIONS.ticket, 'tickets.view');
    assert.equal(CATEGORY_PERMISSIONS.accessi, undefined);
    assert.equal(CATEGORY_PERMISSIONS.account, undefined);
});
