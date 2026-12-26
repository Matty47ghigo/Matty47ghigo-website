const assert = require('node:assert');
const { test } = require('node:test');
const { buildPayPalInvoicePdf, buildPayPalInvoicePdfAttachment } = require('./invoicePdfService');

const order = {
    orderNumber: 'ORD-PY-TEST',
    paypalInvoiceNumber: 'ORD-PY-TEST',
    paypalInvoiceId: 'INV2-TEST',
    paypalInvoiceUrl: 'https://www.paypal.com/invoice/payerView/details/INV2-TEST',
    paymentMethod: 'paypal',
    status: 'completed',
    subtotal: 100,
    discount: 20,
    couponCode: 'IDENTITAI',
    total: 80,
    receiptEmail: 'cliente@example.com',
    billingInfo: { firstName: 'Mario', lastName: 'Rossi', city: 'Cuneo', country: 'Italia' },
    items: [{ name: 'Consulenza Sviluppo', price: 100, quantity: 1, options: { ore: 1 } }],
};

test('genera un PDF fattura PayPal con totale e riferimento', () => {
    const pdf = buildPayPalInvoicePdf(order);
    assert.strictEqual(pdf.subarray(0, 4).toString('latin1'), '%PDF');
    const text = pdf.toString('latin1');
    assert.match(text, /FATTURA GIÀ PAGATA TRAMITE PAYPAL/);
    assert.match(text, /TOTALE PAGATO: EUR 80,00/);
    assert.match(text, /INV2-TEST/);
    assert.match(text, /%%EOF$/);
});

test('allegato solo per ordini PayPal pagati sopra zero', () => {
    const attachment = buildPayPalInvoicePdfAttachment(order);
    assert.strictEqual(attachment.filename, 'fattura-paypal-ORD-PY-TEST.pdf');
    assert.strictEqual(attachment.contentType, 'application/pdf');
    assert.strictEqual(buildPayPalInvoicePdfAttachment({ ...order, total: 0 }), null);
    assert.strictEqual(buildPayPalInvoicePdfAttachment({ ...order, paymentMethod: 'stripe' }), null);
});
