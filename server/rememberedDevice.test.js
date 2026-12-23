const test = require('node:test');
const assert = require('node:assert/strict');
const {
    REMEMBERED_DEVICE_TTL_MS,
    isRememberedDeviceToken,
    rememberedDeviceCookieOptions,
    rememberedDeviceExpiresAt,
    rememberedSessionTtlMs,
} = require('./rememberedDevice');

test('dispositivo ricordato: scadenza 30 giorni e cookie protetto', () => {
    const now = Date.UTC(2026, 11, 23, 20, 0, 0);
    assert.equal(rememberedDeviceExpiresAt(now).getTime() - now, REMEMBERED_DEVICE_TTL_MS);
    const options = rememberedDeviceCookieOptions();
    assert.equal(options.httpOnly, true);
    assert.equal(options.sameSite, 'lax');
    assert.equal(options.maxAge, REMEMBERED_DEVICE_TTL_MS);
});

test('dispositivo ricordato: token formato e sessione non oltre scadenza', () => {
    assert.equal(isRememberedDeviceToken('a'.repeat(43)), true);
    assert.equal(isRememberedDeviceToken('corto'), false);
    const now = Date.now();
    assert.equal(rememberedSessionTtlMs(new Date(now + 1000), now), 1000);
    assert.equal(rememberedSessionTtlMs(new Date(now - 1000), now), 0);
    assert.equal(
        rememberedSessionTtlMs(new Date(now + REMEMBERED_DEVICE_TTL_MS * 2), now),
        REMEMBERED_DEVICE_TTL_MS,
    );
});
