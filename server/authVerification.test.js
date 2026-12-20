const test = require('node:test');
const assert = require('node:assert/strict');
const {
    effectiveTwoFactorMethods, twoFactorAvailability, contactCompletion, maskEmail, maskPhone,
} = require('./authVerification');

test('2FA vecchi account: app+email, nessuna chiusura fuori', () => {
    assert.deepEqual(
        effectiveTwoFactorMethods({ isTwoFactorEnabled: true, twoFactorMethods: [] }),
        ['totp', 'email'],
    );
    assert.deepEqual(effectiveTwoFactorMethods({ isTwoFactorEnabled: false }), []);
});

test('2FA tutti e tre i metodi insieme', () => {
    assert.deepEqual(
        effectiveTwoFactorMethods({ isTwoFactorEnabled: true, twoFactorMethods: ['sms', 'email', 'totp', 'sms'] }),
        ['sms', 'email', 'totp'],
    );
});

test('disponibilita metodi richiede segreto/email verificata/numero verificato', () => {
    const user = {
        twoFactorSecret: 'x', email: 'a@b.it', emailVerifiedAt: new Date(),
        phone: '+393331234567', phoneVerifiedAt: new Date(),
    };
    assert.deepEqual(twoFactorAvailability(user, { smsConfigured: true }), { totp: true, email: true, sms: true });
    assert.equal(twoFactorAvailability(user, { smsConfigured: false }).sms, false);
    assert.equal(twoFactorAvailability({ ...user, phoneVerifiedAt: null }, { smsConfigured: true }).sms, false);
});

test('completamento contatti email+numero', () => {
    assert.equal(contactCompletion({ email: 'a@b.it', isVerified: true, phone: '+393331234567', phoneVerifiedAt: new Date() }).complete, true);
    const telegram = contactCompletion({ email: 'telegram_1@telegram.user', phone: '+393331234567', phoneVerifiedAt: new Date() });
    assert.equal(telegram.needsEmail, true);
    assert.equal(telegram.needsPhone, false);
});

test('maschere destinazioni', () => {
    assert.equal(maskEmail('mattia@example.it'), 'ma***@example.it');
    assert.equal(maskPhone('+393314076888'), '+39 *** *** 888');
});
