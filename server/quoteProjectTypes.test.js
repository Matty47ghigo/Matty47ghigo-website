const test = require('node:test');
const assert = require('node:assert/strict');
const {
    PROJECT_TYPES,
    IDENTITAI_CHECK_VALUE,
    IDENTITAI_CHECK_EXPIRES_AT,
    isIdentitaiCheckExpired,
} = require('./quoteProjectTypes');

test('check IdentitAI: opzione presente e scadenza 30 aprile 2027 Europe/Rome', () => {
    assert.equal(PROJECT_TYPES.includes(IDENTITAI_CHECK_VALUE), true);
    assert.equal(new Date(IDENTITAI_CHECK_EXPIRES_AT).toISOString(), '2027-04-30T21:59:59.999Z');
    assert.equal(isIdentitaiCheckExpired(Date.UTC(2027, 3, 30, 21, 59, 59)), false);
    assert.equal(isIdentitaiCheckExpired(Date.UTC(2027, 3, 30, 22, 0, 0)), true);
});
