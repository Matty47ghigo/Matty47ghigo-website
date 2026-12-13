// Import/classificazione delle Checkout Session Stripe storiche senza
// ordine sul sito (usato da POST /api/admin/sync-all).
//
// Classi:
// - real_paid: pagata con importo > 0 -> importata in MongoDB
// - real_free: pagata a 0 euro con codice reale (es. consulenza gratuita
//   newsletter CONSULENZA-*) o senza codice -> importata
// - refunded / partially_refunded: importata con nota di rimborso
//   (rimborso totale = status 'cancelled', parziale = 'completed')
// - test_zero: 0 euro con BENVENUTO100, il codice 100% usato per gli
//   ordini di prova a 0 euro -> classificata, NON importata (non deve
//   inquinare gli ordini ne consumare lo sconto per-utente)
// - duplicate: stessa sessione/pagamento/numero ordine gia presente
//   -> classificata, NON importata una seconda volta
//
// Gli ordini importati nascono con emailSent/adminEmailSent = true:
// le ricevute storiche non vengono mai reinviate dalla sincronizzazione.

const TEST_ZERO_CODE = 'BENVENUTO100';

const normalizeCode = (code) => String(code || '').trim().toUpperCase();

// Codice sconto usato nella sessione: metadata del checkout (sessioni
// recenti), altrimenti promotion code Stripe, altrimenti coupon diretto
// quando il suo id e il codice stesso (BENVENUTO100, SCONTO30, ...).
// Gli id coupon casuali (es. knGhjRVf) non sono codici e vengono scartati.
function couponCodeFromSession(session, promotionCodeById = {}) {
    const fromMetadata = normalizeCode(session?.metadata?.couponCode);
    if (fromMetadata) return fromMetadata;
    const discounts = session?.total_details?.breakdown?.discounts || [];
    for (const entry of discounts) {
        const discount = entry?.discount || {};
        if (discount.promotion_code && promotionCodeById[discount.promotion_code]) {
            return normalizeCode(promotionCodeById[discount.promotion_code]);
        }
    }
    for (const entry of discounts) {
        const couponId = entry?.discount?.source?.coupon || entry?.discount?.coupon;
        if (couponId && /^[A-Z0-9][A-Z0-9_-]*$/.test(couponId) && /[A-Z]/.test(couponId)) {
            return normalizeCode(couponId);
        }
    }
    return null;
}

function stripeDiscountIds(session) {
    const discounts = session?.total_details?.breakdown?.discounts || [];
    const first = discounts[0]?.discount || {};
    return {
        stripeCouponId: first.source?.coupon || first.coupon || null,
        stripePromotionCodeId: first.promotion_code || null
    };
}

function classifyPaidSession(session, { couponCode = null, refundedAmount = 0, isDuplicate = false } = {}) {
    if (isDuplicate) return 'duplicate';
    const total = Number(session?.amount_total) || 0;
    if (total > 0 && refundedAmount >= total) return 'refunded';
    if (total > 0 && refundedAmount > 0) return 'partially_refunded';
    if (total === 0 && normalizeCode(couponCode) === TEST_ZERO_CODE) return 'test_zero';
    if (total === 0) return 'real_free';
    return 'real_paid';
}

const centsToEuros = (cents) => Math.round(Number(cents) || 0) / 100;

// Dati ordine MongoDB da una sessione Stripe pagata. productByStripeId
// collega i prodotti Stripe a quelli del sito quando possibile; userId
// e gia risolto dal chiamante (metadata, email o cliente Stripe).
function buildImportedOrder(session, { couponCode = null, classification, refundedAmount = 0, productByStripeId = {}, userId = null } = {}) {
    const createdAt = new Date((Number(session.created) || 0) * 1000);
    const customer = session.customer_details || {};
    const email = String(customer.email || session.customer_email || '').trim().toLowerCase() || null;
    const fullName = String(customer.name || '').trim();
    const [firstName, ...restName] = fullName.split(/\s+/).filter(Boolean);
    const address = customer.address || {};

    const items = (session.line_items?.data || []).map((line) => {
        const quantity = Number(line.quantity) || 1;
        const stripeProductId = typeof line.price?.product === 'string'
            ? line.price.product
            : line.price?.product?.id;
        const siteProduct = stripeProductId ? productByStripeId[stripeProductId] : null;
        return {
            productId: siteProduct?.id || stripeProductId || undefined,
            name: line.description || siteProduct?.title || 'Prodotto Stripe',
            // Prezzo unitario lordo (prima dello sconto), come negli
            // ordini creati dal checkout del sito.
            price: centsToEuros((Number(line.amount_subtotal) || 0) / quantity),
            quantity,
            image: siteProduct?.image || undefined,
            options: { stripePriceId: line.price?.id || null, stripeProductId: stripeProductId || null }
        };
    });

    const metadataOrderId = String(session.metadata?.orderId || '');
    const order = {
        // Ripristina l'id originale dell'ordine se la sessione lo porta
        // nei metadata: le sincronizzazioni successive lo ritrovano.
        ...( /^[a-f0-9]{24}$/i.test(metadataOrderId) ? { _id: metadataOrderId } : {} ),
        orderNumber: session.metadata?.orderNumber
            || `ORD-STRIPE-${String(session.id || '').replace(/[^a-z0-9]/gi, '').slice(-12).toUpperCase()}`,
        ...(userId ? { userId } : {}),
        items,
        billingInfo: {
            firstName: firstName || undefined,
            lastName: restName.join(' ') || undefined,
            fullName: fullName || undefined,
            email: email || undefined,
            receiptEmail: email || undefined,
            phone: customer.phone || undefined,
            address: [address.line1, address.line2].filter(Boolean).join(', ') || undefined,
            city: address.city || undefined,
            postalCode: address.postal_code || undefined,
            country: address.country || undefined
        },
        receiptEmail: email || undefined,
        paymentMethod: session.mode === 'subscription' ? 'stripe_subscription' : 'stripe',
        subtotal: centsToEuros(session.amount_subtotal),
        discount: centsToEuros(session.total_details?.amount_discount),
        couponCode: couponCode || null,
        total: centsToEuros(session.amount_total),
        status: classification === 'refunded' ? 'cancelled' : 'completed',
        paymentId: session.payment_intent || session.subscription || session.id,
        notes: [
            'Ordine storico importato da Stripe (sync admin).',
            classification === 'refunded' ? `Rimborsato integralmente su Stripe: €${centsToEuros(refundedAmount).toFixed(2)}.` : null,
            classification === 'partially_refunded' ? `Rimborso parziale su Stripe: €${centsToEuros(refundedAmount).toFixed(2)}.` : null,
            'Ricevuta storica non reinviata.'
        ].filter(Boolean).join(' '),
        completedAt: createdAt,
        // Mai reinviare ricevute/notifiche per ordini storici importati.
        emailSent: true,
        adminEmailSent: true,
        importedFromStripe: true,
        stripeSessionId: session.id,
        stripeCustomerId: typeof session.customer === 'string' ? session.customer : session.customer?.id || undefined,
        stripeClassification: classification,
        importedAt: new Date(),
        createdAt,
        updatedAt: new Date()
    };
    return order;
}

module.exports = {
    TEST_ZERO_CODE,
    couponCodeFromSession,
    stripeDiscountIds,
    classifyPaidSession,
    buildImportedOrder
};
