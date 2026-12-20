// Test con trasporto finto: nessun SMS reale, nessuna chiave vera.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TOPSMS_API_KEY = 'test-client:test-secret';
const { isSmsVerificationConfigured, sendPhoneVerificationCode, checkPhoneVerificationCode } = require('./topsmsVerify');

test('configurata solo con chiave clientId:secret', () => {
    assert.equal(isSmsVerificationConfigured(), true);
    const saved = process.env.TOPSMS_API_KEY;
    process.env.TOPSMS_API_KEY = 'senza-due-punti';
    assert.equal(isSmsVerificationConfigured(), false);
    process.env.TOPSMS_API_KEY = saved;
});

test('send chiama Verify API con brand italiano e senza mittente alias', async () => {
    let seen = null;
    const httpClient = {
        post: async (url, body, config) => {
            seen = { url, body, config };
            return { status: 200, data: { ok: true, id: 'ver_123', status: 'pending', expiresAt: '2026-12-20T21:10:00.000Z' } };
        },
    };
    const result = await sendPhoneVerificationCode('+393311234567', { idempotencyKey: 'abc-123', httpClient });
    assert.equal(result.verificationId, 'ver_123');
    assert.equal(seen.url, 'https://www.topsms.cz/api/verify/send');
    assert.deepEqual(seen.body, {
        to: '+393311234567',
        brand: 'Matty47ghigo Studios',
        locale: 'it',
        length: 6,
        ttl: 300,
    });
    assert.equal(seen.config.headers.Authorization, 'Bearer test-client:test-secret');
    assert.equal(seen.config.headers['Idempotency-Key'], 'abc-123');
});

test('check distingue codice giusto e sbagliato dal campo valid', async () => {
    const okClient = { post: async () => ({ status: 200, data: { ok: true, valid: true, status: 'approved' } }) };
    assert.equal((await checkPhoneVerificationCode('ver_123', '123456', { httpClient: okClient })).valid, true);

    const koClient = { post: async () => ({ status: 200, data: { ok: true, valid: false, status: 'pending', attemptsLeft: 4 } }) };
    const ko = await checkPhoneVerificationCode('ver_123', '000000', { httpClient: koClient });
    assert.equal(ko.valid, false);
    assert.equal(ko.attemptsLeft, 4);
});

test('errori provider tradotti senza esporre dettagli', async () => {
    const httpClient = { post: async () => ({ status: 402, data: { ok: false, code: 'insufficient_credit' } }) };
    await assert.rejects(
        () => sendPhoneVerificationCode('+393311234567', { httpClient }),
        (err) => err.status === 503 && err.code === 'sms_unavailable',
    );
});
