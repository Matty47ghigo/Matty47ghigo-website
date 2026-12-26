const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPaidInvoicePayload } = require('./payPalService');

const order = {
    orderNumber: 'ORD-PY-TEST123',
    paymentId: 'PAYPALORDER123456',
    completedAt: new Date('2026-12-26T19:00:00Z'),
    items: [
        { name: 'Consulenza Sviluppo Software', price: 30, quantity: 2, options: { ore: 2 } },
        { name: 'Sito vetrina', price: 99.9, quantity: 1, options: {} }
    ],
    billingInfo: {
        firstName: 'Mario',
        lastName: 'Rossi',
        email: 'mario@example.com',
        company: 'Rossi SRL',
        vatNumber: '01234567890',
        address: 'Via Roma 1',
        city: 'Cuneo',
        postalCode: '12100',
        country: 'Italia'
    },
    receiptEmail: 'ricevute@example.com',
    subtotal: 159.9,
    discount: 15.99,
    total: 143.91
};

test('fattura PayPal: destinatario, articoli e sconto dal totale ordine', () => {
    const payload = buildPaidInvoicePayload(order);
    assert.equal(payload.detail.invoice_number, 'ORD-PY-TEST123');
    assert.equal(payload.detail.currency_code, 'EUR');
    assert.match(payload.detail.note, /gia' pagata tramite PayPal/);
    assert.match(payload.detail.note, /P\.IVA cliente: 01234567890/);
    assert.equal(payload.invoicer.business_name, 'Matty47ghigo Studios');
    const recipient = payload.primary_recipients[0].billing_info;
    assert.equal(recipient.email_address, 'ricevute@example.com');
    assert.equal(recipient.business_name, 'Rossi SRL');
    assert.equal(recipient.address.country_code, 'IT');
    assert.equal(payload.items.length, 2);
    assert.equal(payload.items[0].quantity, '2');
    assert.equal(payload.items[0].unit_amount.value, '30.00');
    assert.match(payload.items[0].description, /2 ore/);
    assert.equal(
        payload.amount.breakdown.discount.invoice_discount.amount.value,
        '15.99'
    );
    assert.equal(payload.configuration.allow_tip, false);
    assert.equal(payload.configuration.partial_payment.allow_partial_payment, false);
});

test('fattura PayPal senza sconto: nessun breakdown sconto', () => {
    const payload = buildPaidInvoicePayload({ ...order, discount: 0, total: 159.9 });
    assert.equal(payload.amount, undefined);
});
