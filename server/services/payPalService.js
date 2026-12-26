const axios = require('axios');

const PAYPAL_API = 'https://api-m.paypal.com'; // Use live API

const getAccessToken = async () => {
    const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
    try {
        const response = await axios({
            url: `${PAYPAL_API}/v1/oauth2/token`,
            method: 'post',
            data: 'grant_type=client_credentials',
            headers: {
                Authorization: `Basic ${auth}`,
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });
        return response.data.access_token;
    } catch (error) {
        console.error('PayPal Access Token error:', error.response?.data || error.message);
        throw new Error('Could not get PayPal access token');
    }
};

const createOrder = async (amount) => {
    const accessToken = await getAccessToken();
    try {
        const response = await axios({
            url: `${PAYPAL_API}/v2/checkout/orders`,
            method: 'post',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            data: {
                intent: 'CAPTURE',
                purchase_units: [{
                    amount: {
                        currency_code: 'EUR',
                        value: amount.toFixed(2)
                    }
                }]
            }
        });
        return response.data;
    } catch (error) {
        console.error('PayPal Create Order error:', error.response?.data || error.message);
        throw new Error('Could not create PayPal order');
    }
};

const captureOrder = async (orderId) => {
    const accessToken = await getAccessToken();
    try {
        const response = await axios({
            url: `${PAYPAL_API}/v2/checkout/orders/${orderId}/capture`,
            method: 'post',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            }
        });
        return response.data;
    } catch (error) {
        console.error('PayPal Capture Order error:', error.response?.data || error.message);
        throw new Error('Could not capture PayPal order');
    }
};

const getOrder = async (orderId) => {
    const accessToken = await getAccessToken();
    const response = await axios({
        url: `${PAYPAL_API}/v2/checkout/orders/${orderId}`,
        method: 'get',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
    });
    return response.data;
};

// ============ FATTURA PAYPAL DOPO IL PAGAMENTO ============
// Come per Stripe, ogni ordine PayPal pagato deve avere la sua fattura.
// Il cliente ha gia' pagato al checkout, quindi la fattura PayPal NON va
// inviata come richiesta di pagamento: si crea in bozza, si attiva senza
// email al cliente (send_to_recipient: false) e si registra subito il
// pagamento PayPal gia' incassato, cosi' risulta pagata. Il link alla
// fattura pagata va poi nell'email di conferma del sito.

const money = (value) => ({
    currency_code: 'EUR',
    value: (Math.round((Number(value) || 0) * 100) / 100).toFixed(2)
});

const romeDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);

const countryCode = (country) => {
    const value = String(country || '').trim();
    if (/^[A-Za-z]{2}$/.test(value)) return value.toUpperCase();
    if (/^(italia|italy)$/i.test(value)) return 'IT';
    return 'IT';
};

// Payload della fattura PayPal a partire dall'ordine del sito.
// Funzione pura, testata in payPalService.test.js.
const buildPaidInvoicePayload = (order) => {
    const billing = order.billingInfo || {};
    const recipientEmail = order.receiptEmail || billing.receiptEmail || billing.email;
    const givenName = billing.firstName || String(billing.fullName || '').trim().split(/\s+/)[0] || 'Cliente';
    const surname = billing.lastName || String(billing.fullName || '').trim().split(/\s+/).slice(1).join(' ') || '';
    const discount = Math.round((Number(order.discount) || 0) * 100) / 100;

    const billingInfo = {
        name: { given_name: givenName, ...(surname ? { surname } : {}) },
        ...(billing.company ? { business_name: billing.company } : {}),
        email_address: recipientEmail
    };
    if (billing.address) {
        billingInfo.address = {
            address_line_1: billing.address,
            ...(billing.city ? { admin_area_2: billing.city } : {}),
            ...(billing.postalCode ? { postal_code: billing.postalCode } : {}),
            country_code: countryCode(billing.country)
        };
    }

    const payload = {
        detail: {
            invoice_number: order.orderNumber,
            reference: order.orderNumber,
            invoice_date: romeDate(order.completedAt ? new Date(order.completedAt) : new Date()),
            currency_code: 'EUR',
            note: `Fattura gia' pagata tramite PayPal per l'ordine ${order.orderNumber} su Matty47ghigo Studios. Non e' richiesto nessun altro pagamento.${billing.vatNumber ? ` P.IVA cliente: ${billing.vatNumber}.` : ''}`,
            term: 'Pagamento gia\' effettuato tramite PayPal al checkout.',
            memo: `Ordine sito ${order.orderNumber} - pagamento PayPal ${order.paymentId || ''}`.trim(),
            payment_term: { term_type: 'DUE_ON_RECEIPT' }
        },
        invoicer: {
            name: { given_name: 'Mattia', surname: 'Ghigo' },
            business_name: 'Matty47ghigo Studios',
            email_address: 'business.matty47ghigo@gmail.com',
            website: 'https://matty47ghigo-studios.it'
        },
        primary_recipients: [{ billing_info: billingInfo }],
        items: (order.items || []).map((item) => ({
            name: String(item.name || 'Servizio').slice(0, 200),
            ...(item.options && item.options.ore
                ? { description: `Consulenza di ${item.options.ore} ${Number(item.options.ore) === 1 ? 'ora' : 'ore'}` }
                : {}),
            quantity: String(item.quantity || 1),
            unit_amount: money(item.price),
            unit_of_measure: 'QUANTITY'
        })),
        configuration: {
            allow_tip: false,
            partial_payment: { allow_partial_payment: false },
            tax_calculated_after_discount: true,
            tax_inclusive: true
        }
    };

    if (discount > 0) {
        payload.amount = {
            breakdown: {
                discount: {
                    invoice_discount: {
                        amount: money(discount)
                    }
                }
            }
        };
    }
    return payload;
};

const paypalRequest = async (accessToken, method, path, data, requestId) => {
    try {
        const response = await axios({
            url: `${PAYPAL_API}${path}`,
            method,
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                ...(requestId ? { 'PayPal-Request-Id': requestId } : {})
            },
            ...(data ? { data } : {})
        });
        return response.data;
    } catch (error) {
        const detail = error.response?.data;
        const message = detail?.details?.[0]?.description || detail?.message || error.message;
        throw new Error(`PayPal ${method.toUpperCase()} ${path}: ${message}`);
    }
};

const extractCaptureId = (captureData) =>
    captureData?.purchase_units?.[0]?.payments?.captures?.[0]?.id || null;

// Crea (o riprende) la fattura PayPal dell'ordine e la marca pagata con
// la transazione PayPal gia' incassata al checkout. onInvoice(invoice)
// viene chiamata appena esiste un id fattura, cosi' chi chiama puo'
// salvarlo subito: un retry riprende la stessa fattura, niente doppioni.
const createPaidInvoiceForOrder = async (order, captureData = null, onInvoice = null) => {
    if (!order || order.paymentMethod !== 'paypal' || !(Number(order.total) > 0)) return null;
    const accessToken = await getAccessToken();

    let invoice = null;
    if (order.paypalInvoiceId) {
        invoice = await paypalRequest(accessToken, 'get', `/v2/invoicing/invoices/${order.paypalInvoiceId}`);
    } else {
        invoice = await paypalRequest(
            accessToken, 'post', '/v2/invoicing/invoices',
            buildPaidInvoicePayload(order),
            `invoice-create-${order.orderNumber}`
        );
        if (onInvoice) await onInvoice(invoice);
    }

    if (invoice.status === 'DRAFT') {
        // Attiva la fattura senza email PayPal al cliente: ha gia' pagato,
        // una richiesta di pagamento lo confonderebbe.
        await paypalRequest(
            accessToken, 'post', `/v2/invoicing/invoices/${invoice.id}/send`,
            { send_to_recipient: false, send_to_invoicer: false },
            `invoice-send-${order.orderNumber}`
        );
        invoice = await paypalRequest(accessToken, 'get', `/v2/invoicing/invoices/${invoice.id}`);
        if (onInvoice) await onInvoice(invoice);
    }

    if (!['PAID', 'MARKED_AS_PAID'].includes(invoice.status)) {
        let captureId = extractCaptureId(captureData);
        if (!captureId && order.paymentId) {
            const remoteOrder = await getOrder(order.paymentId);
            captureId = extractCaptureId(remoteOrder);
        }
        await paypalRequest(
            accessToken, 'post', `/v2/invoicing/invoices/${invoice.id}/payments`,
            {
                ...(captureId ? { payment_id: captureId } : {}),
                method: 'PAYPAL',
                payment_date: romeDate(order.completedAt ? new Date(order.completedAt) : new Date()),
                note: `Pagamento PayPal gia' incassato al checkout per l'ordine ${order.orderNumber}.`,
                amount: money(order.total)
            },
            `invoice-payment-${order.orderNumber}`
        );
        invoice = await paypalRequest(accessToken, 'get', `/v2/invoicing/invoices/${invoice.id}`);
        if (onInvoice) await onInvoice(invoice);
    }

    return invoice;
};

module.exports = {
    createOrder,
    captureOrder,
    getOrder,
    buildPaidInvoicePayload,
    createPaidInvoiceForOrder
};
