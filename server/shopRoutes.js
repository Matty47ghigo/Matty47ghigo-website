const express = require('express');
const router = express.Router();
const { Order, User, Product, DiscountRedemption, Newsletter } = require('./db');
const { logActivity } = require('./activityLog');
const jwt = require('jsonwebtoken');
const Stripe = require('stripe');
const { verifyToken, requirePermission } = require('./authMiddleware');

// Initialize Stripe with secret key
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_live_placeholder');

// ============ STRIPE CHECKOUT ROUTES ============
const { sendOrderConfirmation, sendInvoicePdfEmail, sendPayPalInvoiceEmail, sendNewOrderAdminNotification } = require('./services/emailService');
const payPalService = require('./services/payPalService');
const { parseConsultationGiftCode, isIssuableGiftCode, MAX_FREE_CONSULTATION_HOURS, isConsultationItem, validateConsultationHours } = require('./utils/consultationGifts');

// Cal.com: un tipo di evento "Consulenza 1 o 2 ore" con
// duration_options [60, 120] (il piano permette un solo tipo attivo).
// La durata va selezionata su Cal.com in base alle ore del checkout.
const CALENDLY_LINKS = {
    1: 'https://cal.com/matty47ghigo/consulenza-1-ora',
    2: 'https://cal.com/matty47ghigo/consulenza-2-ore'
};
const normalizeReceiptEmail = (body) => {
    if (!body || typeof body !== 'object') return null;
    const billing = body.billingInfo || body.billing || {};
    const receiptEmail = String(body.receiptEmail || billing.receiptEmail || billing.email || '').trim().toLowerCase();
    if (receiptEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptEmail)) return 'Email per il resoconto acquisto non valida.';
    if (body.billingInfo) body.billingInfo = { ...billing, receiptEmail };
    if (body.billing) body.billing = { ...billing, receiptEmail };
    body.receiptEmail = receiptEmail;
    return null;
};
// ============ SCONTI UNA TANTUM PER UTENTE REGISTRATO ============
// Ogni codice vale una sola volta per ciascun utente registrato: chi lo ha
// gia usato in un ordine pagato/completato non puo riutilizzarlo, gli altri
// utenti possono usarlo una volta a testa. Stripe non supporta nativamente
// il limite per-cliente (max_redemptions e globale e bloccherebbe tutti),
// quindi la regola e applicata qui con DiscountRedemption (unique
// userId+code) e su Stripe sincronizziamo solo metadata
// per_user_one_time / requires_registered_user.
const PER_USER_METADATA = {
    per_user_one_time: 'true',
    requires_registered_user: 'true',
    redemption_enforcement: 'site_discount_redemptions'
};
const RESERVATION_MS = 30 * 60 * 1000;
const normalizeCode = (code) => String(code || '').trim().toUpperCase();
const discountError = (message, status = 400) => Object.assign(new Error(message), { status });

// Utente solo dal JWT (cookie), mai da body/header: un codice sconto non
// deve poter essere attribuito a un altro utente.
async function getAuthUser(req) {
    try {
        const decoded = jwt.verify(req.cookies?.token, process.env.JWT_SECRET);
        const user = await User.findById(decoded.userId);
        if (!user || user.isBanned) return null;
        return user;
    } catch (e) { return null; }
}

// Ordini storici gia pagati con quel codice: contano come uso consumato
// anche se precedono questa regola.
async function backfillHistoricalRedemption(user, code) {
    const historical = await Order.findOne({
        userId: user._id,
        status: { $in: ['completed', 'processing'] },
        couponCode: { $regex: `^${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    }).sort({ completedAt: 1, createdAt: 1 });
    if (!historical) return null;
    return DiscountRedemption.findOneAndUpdate(
        { userId: user._id, code },
        { $set: { email: user.email, status: 'redeemed', orderId: historical._id, orderNumber: historical.orderNumber, redeemedAt: historical.completedAt || historical.createdAt, source: 'historical_order', updatedAt: new Date() } },
        { upsert: true, new: true }
    );
}

async function assertDiscountAvailable(user, code) {
    let record = await DiscountRedemption.findOne({ userId: user._id, code });
    if (!record || record.status !== 'redeemed') {
        record = await backfillHistoricalRedemption(user, code) || record;
    }
    if (record?.status === 'redeemed') {
        throw discountError(`Hai già usato il codice ${code}: ogni sconto vale una sola volta per utente registrato.`, 409);
    }
    if (record?.status === 'reserved' && record.expiresAt && record.expiresAt > new Date()) {
        throw discountError(`Il codice ${code} è già in uso in un tuo checkout in corso. Completalo o attendi la scadenza della prenotazione (30 minuti).`, 409);
    }
    // Consulenza gratuita newsletter: il codice e legato all'email iscritta
    // e verificata, quindi l'account deve avere la stessa email.
    if (parseConsultationGiftCode(code)) {
        const subscriber = await Newsletter.findOne({ email: String(user.email || '').toLowerCase(), isVerified: true, giftCode: code });
        if (!subscriber) {
            throw discountError('Questo codice di consulenza gratuita è legato all’email iscritta alla newsletter: accedi con un account con la stessa email.', 403);
        }
    }
    return record;
}

// Prenotazione atomica all'avvio del checkout: impedisce due checkout
// contemporanei dello stesso utente con lo stesso codice. Scade dopo
// 30 minuti se il pagamento non viene completato.
async function reserveDiscount(user, code, extra = {}) {
    await assertDiscountAvailable(user, code);
    const now = new Date();
    const fields = {
        email: user.email, status: 'reserved', reservedAt: now,
        expiresAt: new Date(now.getTime() + RESERVATION_MS),
        redeemedAt: null, releasedAt: null, source: extra.source || 'checkout',
        stripeCouponId: extra.stripeCouponId || code,
        stripePromotionCodeId: extra.stripePromotionCodeId || null,
        updatedAt: now
    };
    try {
        return await DiscountRedemption.create({ userId: user._id, code, ...fields });
    } catch (e) {
        if (e.code !== 11000) throw e;
    }
    const updated = await DiscountRedemption.findOneAndUpdate(
        { userId: user._id, code, $or: [{ status: 'released' }, { status: 'reserved', expiresAt: { $lte: now } }] },
        { $set: fields },
        { new: true }
    );
    if (!updated) {
        throw discountError(`Hai già usato il codice ${code}, oppure è in uso in un tuo checkout in corso: ogni sconto vale una sola volta per utente registrato.`, 409);
    }
    return updated;
}

async function attachReservationOrder(userId, code, order) {
    if (!userId || !code || !order) return;
    await DiscountRedemption.findOneAndUpdate(
        { userId, code: normalizeCode(code), status: 'reserved' },
        { $set: { orderId: order._id, orderNumber: order.orderNumber, updatedAt: new Date() } }
    );
}

// Consumo definitivo: solo ordine pagato/completato (webhook Stripe,
// verify-session, capture PayPal, ordine gratuito).
async function redeemDiscountForOrder(order) {
    const code = normalizeCode(order?.couponCode);
    if (!code || !order.userId) return;
    const now = new Date();
    await DiscountRedemption.findOneAndUpdate(
        { userId: order.userId, code },
        { $set: { status: 'redeemed', orderId: order._id, orderNumber: order.orderNumber, redeemedAt: order.completedAt || now, expiresAt: null, updatedAt: now }, $setOnInsert: { source: 'completed_order' } },
        { upsert: true }
    );
}

async function releaseDiscountForOrder(order) {
    const code = normalizeCode(order?.couponCode);
    if (!code || !order.userId) return;
    await DiscountRedemption.findOneAndUpdate(
        { userId: order.userId, code, status: 'reserved' },
        { $set: { status: 'released', releasedAt: new Date(), expiresAt: null, updatedAt: new Date() } }
    );
}

// Valido fino al (data Europe/Rome, fine giornata) -> epoch secondi Stripe.
function validUntilToEpoch(validUntil) {
    if (!validUntil) return null;
    const m = String(validUntil).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw discountError('Data di validità non valida: usa il formato AAAA-MM-GG.');
    const [, y, mo, d] = m.map(Number);
    // Offset Europe/Rome a quella data, calcolato con Intl (gestisce ora legale).
    const probe = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', timeZoneName: 'longOffset' }).formatToParts(probe);
    const off = (parts.find((x) => x.type === 'timeZoneName')?.value || 'GMT+01:00').match(/GMT([+-]\d{2}):(\d{2})/);
    const offsetMin = off ? (Number(off[1]) * 60 + Math.sign(Number(off[1])) * Number(off[2])) : 60;
    const epoch = Math.floor(Date.UTC(y, mo - 1, d, 23, 59, 59) / 1000) - offsetMin * 60;
    if (epoch * 1000 <= Date.now()) throw discountError('La data di validità deve essere futura.');
    return epoch;
}
function epochToRomeDate(epoch) {
    if (!epoch) return null;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epoch * 1000));
}

// Risolve il codice su Stripe (promotion code attivo o coupon diretto) e
// calcola lo sconto lato server: mai fidarsi dell'importo del client.
// Se esiste un promotion code per quel codice, deve essere attivo e non
// scaduto: niente fallback al coupon diretto, altrimenti scadenza e
// disattivazione da Dashboard verrebbero aggirate.
async function resolveStripeDiscount(code, subtotal) {
    const upper = normalizeCode(code);
    let promo = null;
    let coupon = null;
    const nowSec = Math.floor(Date.now() / 1000);
    let promos = [];
    try {
        const list = await stripe.promotionCodes.list({ code: upper, limit: 100, expand: ['data.coupon'] });
        promos = list.data || [];
    } catch (e) { /* prova il coupon diretto sotto */ }
    if (promos.length) {
        promo = promos.find((x) => x.active && (!x.expires_at || x.expires_at > nowSec)) || null;
        if (!promo) throw discountError('Codice sconto non valido, disattivato o scaduto');
        coupon = typeof promo.coupon === 'object' ? promo.coupon : await stripe.coupons.retrieve(promo.coupon);
    } else {
        try { coupon = await stripe.coupons.retrieve(upper); } catch (e) { coupon = null; }
    }
    if (!coupon || coupon.valid === false || (coupon.redeem_by && coupon.redeem_by <= nowSec)) {
        throw discountError('Codice sconto non valido o scaduto');
    }
    const amount = coupon.percent_off
        ? Math.round(subtotal * coupon.percent_off) / 100
        : Math.min((coupon.amount_off || 0) / 100, subtotal);
    return { promo, coupon, amount, code: upper };
}

// Prepara lo sconto per un checkout: richiede login, verifica la regola
// una-tantum e (se reserve=true) prenota il codice per questo utente.
async function prepareDiscount(req, { code, clientDiscount, subtotal, reserve = true, source, items = [] }) {
    const upper = normalizeCode(code);
    if (!upper) {
        if (Number(clientDiscount) > 0) throw discountError('Per usare uno sconto inserisci un codice valido ed effettua l’accesso.');
        return { user: await getAuthUser(req), code: null, amount: 0, promo: null, coupon: null };
    }
    const user = await getAuthUser(req);
    if (!user) throw discountError('Per usare un codice sconto devi accedere con un account registrato: ogni sconto vale una sola volta per utente.', 401);
    const resolved = await resolveStripeDiscount(upper, subtotal);
    // Esclusione consulenze dinamica da metadata Stripe (codici creati da
    // Dashboard con «solo sito»), oltre alla lista fissa (SCONTO30).
    // Il metadata del coupon è autorevole: un 'false' esplicito (es.
    // IDENTITAI, valido per tutto il sito) vince su un 'true' residuo
    // nel promotion code, che Stripe non lascia sempre aggiornare.
    const couponExcludes = resolved.coupon?.metadata?.excludes_consultations;
    const excludesConsultations = couponExcludes === 'true'
        || (couponExcludes !== 'false' && resolved.promo?.metadata?.excludes_consultations === 'true');
    if (excludesConsultations && (items || []).some(isConsultationItem)) {
        throw discountError(`Il codice ${upper} vale solo per il sito e non per le consulenze.`);
    }
    if (reserve) {
        await reserveDiscount(user, upper, { source, stripeCouponId: resolved.coupon.id, stripePromotionCodeId: resolved.promo?.id || null });
    } else {
        await assertDiscountAvailable(user, upper);
    }
    return { user, ...resolved };
}

// Codici validi solo per sito/altri prodotti, mai per le consulenze:
// SCONTO30 (newsletter). IDENTITAI (20%, Reel IdentitAI, scadenza
// 30/04/2027 su Stripe) vale invece per tutto il sito, consulenze
// incluse (decisione Mattia 23/12/2026). L'esclusione è lato server
// perché il checkout usa line item ad hoc e applies_to di Stripe non
// troverebbe corrispondenza.
const SITE_ONLY_DISCOUNT_CODES = new Set(['SCONTO30']);

// Regole prodotto dei codici (codici solo-sito e consulenze gratuite),
// valide per ogni metodo di pagamento, non solo Stripe.
function validateCouponRules(items, code) {
    const upper = normalizeCode(code);
    if (!upper) return;
    if (SITE_ONLY_DISCOUNT_CODES.has(upper) && items.some(isConsultationItem)) {
        throw discountError(`Il codice ${upper} vale solo per il sito e non per le consulenze. Per la consulenza gratuita usa il codice che hai ricevuto via email.`);
    }
    const parsedGift = parseConsultationGiftCode(upper);
    if (parsedGift && !isIssuableGiftCode(upper)) {
        throw discountError(`Il codice ${upper} non è più valido: la consulenza gratuita copre al massimo ${MAX_FREE_CONSULTATION_HOURS} ore.`);
    }
    if (parsedGift) {
        const consultationItems = items.filter(isConsultationItem);
        const otherItems = items.filter((item) => !isConsultationItem(item));
        const totalHours = consultationItems.reduce((sum, i) => sum + (i.quantity || 1), 0);
        const sameProduct = consultationItems.length > 0 && consultationItems.every((i) => (i.productId || i.id || i._id || '') === parsedGift.product);
        if (!sameProduct || otherItems.length > 0 || totalHours !== parsedGift.hours) {
            throw discountError(`Il codice ${upper} vale solo per ${parsedGift.hours} ${parsedGift.hours === 1 ? 'ora' : 'ore'} di ${parsedGift.name}: metti nel carrello solo quella consulenza per quelle ore.`);
        }
    }
}

const defaultCalcomUrlForOrder = (order) => {
    const item = (order?.items || []).find(
        (entry) => (entry.options && entry.options.ore) || /consulenza/i.test(entry.name || '')
    );
    const hours = Number(item?.options?.ore) || Number(item?.quantity) || 1;
    return CALENDLY_LINKS[Math.min(2, Math.max(1, hours))];
};

// Quantità valide lato server: intero tra 1 e 99 per ogni articolo.
// Le consulenze a ore hanno già il loro tetto più stretto (1-2 ore).
const MAX_ITEM_QUANTITY = 99;
function validateItemQuantities(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
        const quantity = item?.quantity === undefined ? 1 : item.quantity;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
            throw discountError(`Quantità non valida per "${item?.name || 'prodotto'}": deve essere un numero intero tra 1 e ${MAX_ITEM_QUANTITY}.`);
        }
    }
}

// Prezzi autorevoli dal DB: se l'admin cambia un prezzo, checkout e PayPal
// usano quello nuovo anche con carrelli vecchi; il client non puo abbassarlo.
// Prodotti non in catalogo vengono rifiutati: mai accettare il prezzo
// arrivato dal carrello/browser.
async function resolveCatalogItems(items) {
    if (!Array.isArray(items) || items.length === 0) return items;
    validateItemQuantities(items);
    const ids = items.map(i => i.productId || i.id || i._id).filter(Boolean);
    let catalog = [];
    try {
        catalog = await Product.find({ id: { $in: ids }, isActive: true });
    } catch (e) {
        throw discountError('Catalogo prodotti non disponibile in questo momento: riprova tra qualche minuto.', 503);
    }
    const byId = Object.fromEntries(catalog.map(p => [p.id, p]));
    return items.map(item => {
        const p = byId[item.productId || item.id || item._id];
        if (!p) {
            throw discountError(`Prodotto non disponibile: "${item.name || item.productId || item.id || 'sconosciuto'}" non è nel catalogo. Rimuovilo dal carrello e riprova.`);
        }
        if (!Number.isFinite(p.priceValue) || p.priceValue < 0) {
            throw discountError(`Prodotto non disponibile: "${p.title || item.name || 'sconosciuto'}" non ha un prezzo valido nel catalogo.`);
        }
        let price = p.priceValue;
        const planName = item.options?.plan;
        if (planName && Array.isArray(p.plans) && p.plans.length) {
            const plan = p.plans.find(pl => pl.name === planName);
            const planPrice = plan ? parseFloat(String(plan.price).replace(/[^0-9.,]/g, '').replace(',', '.')) : NaN;
            if (Number.isFinite(planPrice)) price = planPrice;
            if (item.options?.billingPeriod === 'year') price = price * 10;
        } else if ((p.type === 'subscription' || item.isSubscription) && item.options?.billingPeriod === 'year') {
            price = price * 10;
        }
        return { ...item, productId: p.id, name: p.title, price, image: p.image || item.image, stripeProductId: p.stripeProductId || item.stripeId, stripePriceId: p.stripePriceId || undefined, type: p.type, isHourly: p.type === 'hourly' };
    });
}

// Helper to get or create Stripe customer
// Collega una fattura Stripe all'ordine: link hosted + PDF da allegare
// all'email al cliente.
const linkStripeInvoice = (order, invoice) => {
    if (!order || !invoice) return false;
    let changed = false;
    const fields = {
        invoiceId: invoice.id,
        invoiceUrl: invoice.hosted_invoice_url,
        invoicePdfUrl: invoice.invoice_pdf,
        invoiceNumber: invoice.number
    };
    for (const [key, value] of Object.entries(fields)) {
        if (value && order[key] !== value) { order[key] = value; changed = true; }
    }
    return changed;
};

// Invia il PDF della fattura via email se non e' gia' stato inviato per
// questa fattura (conferma ordine o email separata): niente doppioni,
// ma un rinnovo con nuovo id fattura viene inviato di nuovo.
const ensureInvoicePdfEmailed = async (order) => {
    if (!order || order.status !== 'completed') return false;
    if (!order.invoiceId || !order.invoicePdfUrl) return false;
    if (order.invoicePdfEmailedId === order.invoiceId) return false;
    const invoiceId = order.invoiceId;
    const result = await sendInvoicePdfEmail(order);
    if (!result.success) {
        console.error(`Invoice PDF email failed for order ${order.orderNumber}:`, result.error);
        return false;
    }
    order.invoicePdfEmailedId = invoiceId;
    await order.save();
    return true;
};

// Fattura PayPal dopo il pagamento, come Stripe: creata e marcata pagata
// prima della conferma, cosi' il link entra nella stessa email. Se la
// creazione fallisce (es. Invoicing non attivo sull'app PayPal) l'ordine
// resta valido e si riprova alla prossima finalizzazione; se la fattura
// arriva dopo la conferma, il link parte in una email separata, una volta.
const ensurePayPalInvoice = async (order, captureData = null) => {
    if (!order || order.paymentMethod !== 'paypal' || order.status !== 'completed') return false;
    if (!(Number(order.total) > 0)) return false;
    if (order.paypalInvoiceId && ['PAID', 'MARKED_AS_PAID'].includes(order.paypalInvoiceStatus)) return true;
    try {
        const invoice = await payPalService.createPaidInvoiceForOrder(order, captureData, async (inv) => {
            order.paypalInvoiceId = inv.id;
            order.paypalInvoiceStatus = inv.status;
            order.paypalInvoiceNumber = inv.detail?.invoice_number || order.orderNumber;
            order.paypalInvoiceUrl = inv.detail?.metadata?.recipient_view_url || order.paypalInvoiceUrl;
            await order.save();
        });
        if (!invoice) return false;
        order.paypalInvoiceId = invoice.id;
        order.paypalInvoiceStatus = invoice.status;
        order.paypalInvoiceNumber = invoice.detail?.invoice_number || order.orderNumber;
        order.paypalInvoiceUrl = invoice.detail?.metadata?.recipient_view_url || order.paypalInvoiceUrl;
        await order.save();
        return ['PAID', 'MARKED_AS_PAID'].includes(invoice.status);
    } catch (error) {
        console.error(`PayPal invoice failed for order ${order.orderNumber}:`, error.message);
        return false;
    }
};

// Finalizza un ordine pagato: conferma al cliente + notifica all'admin.
// Punto unico di finalizzazione (webhook Stripe, verify-session, capture
// PayPal, ordini gratuiti a 0 euro): si attiva solo con status 'completed',
// mai per carrelli abbandonati o sessioni non pagate. I due invii hanno
// flag separati (emailSent / adminEmailSent): se uno fallisce, l'altro non
// viene rimandato e il fallito viene riprovato alla prossima finalizzazione.
const finalizeOrder = async (order, captureData = null) => {
    if (order.status !== 'completed') return;
    // Solo ora (ordine pagato/completato) il codice risulta consumato
    // per questo utente e non potra piu riutilizzarlo.
    try { await redeemDiscountForOrder(order); } catch (e) { console.error('Discount redemption error:', e); }
    // Fattura PayPal pagata prima della conferma: il link entra nella
    // stessa email, come il PDF Stripe. Un fallimento non blocca l'ordine.
    await ensurePayPalInvoice(order, captureData);
    let changed = false;
    if (!order.emailSent) {
        console.log(`Sending confirmation email for order ${order.orderNumber}`);
        const result = await sendOrderConfirmation(order);
        if (result.success) {
            order.emailSent = true;
            // PDF gia' allegato alla conferma: il webhook invoice.paid
            // non deve rimandarlo in una seconda email.
            if (result.invoiceAttached && order.invoiceId) {
                order.invoicePdfEmailedId = order.invoiceId;
            }
            // Link fattura PayPal gia' nella conferma: niente seconda email.
            if (result.paypalInvoiceLinked && order.paypalInvoiceId) {
                order.paypalInvoiceEmailedId = order.paypalInvoiceId;
            }
            changed = true;
        }
    }
    // Fattura arrivata dopo la conferma (o allegato fallito): PDF in
    // email separata. Gli ordini importati da Stripe non vengono
    // disturbati da finalizeOrder; i loro rinnovi passano dal webhook.
    if (order.emailSent && !order.importedFromStripe) {
        try { await ensureInvoicePdfEmailed(order); }
        catch (e) { console.error('Invoice PDF email error:', e); }
        // Fattura PayPal creata dopo la conferma: link in email separata.
        if (order.paypalInvoiceId && order.paypalInvoiceUrl
            && order.paypalInvoiceEmailedId !== order.paypalInvoiceId) {
            try {
                const result = await sendPayPalInvoiceEmail(order);
                if (result.success) {
                    order.paypalInvoiceEmailedId = order.paypalInvoiceId;
                    changed = true;
                }
            } catch (e) { console.error('PayPal invoice email error:', e); }
        }
    }
    if (!order.adminEmailSent) {
        console.log(`Sending new-order admin notification for order ${order.orderNumber}`);
        try {
            const result = await sendNewOrderAdminNotification(order);
            if (result.success) {
                order.adminEmailSent = true;
                changed = true;
            }
        } catch (error) {
            // La notifica admin non deve mai bloccare la finalizzazione
            // dell'ordine o la conferma gia inviata al cliente.
            console.error(`Admin notification failed for order ${order.orderNumber}:`, error);
        }
    }
    if (changed) await order.save();
};

const getOrCreateStripeCustomer = async (userId, billingInfo) => {
    if (!userId) return null;

    const user = await User.findById(userId);
    if (!user) return null;

    if (user.stripeCustomerId) {
        return user.stripeCustomerId;
    }

    // Create new Stripe customer
    const customer = await stripe.customers.create({
        email: billingInfo.email,
        name: `${billingInfo.firstName || ''} ${billingInfo.lastName || ''}`.trim() || user.name,
        metadata: {
            userId: userId.toString()
        }
    });

    user.stripeCustomerId = customer.id;
    await user.save();

    return customer.id;
};

// Create Stripe Checkout Session (one-time payment)
router.post('/checkout/create-session', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const {
            items,
            billingInfo,
            userId,
            couponCode,
            stripePromotionCode,
            discount: discountAmount // Aliasing discount from frontend to discountAmount
        } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ error: 'Il carrello è vuoto' });
        }

        // Consulenze a ore: solo da 1 a 2 ore per ciascuna consulenza.
        const consultationHoursError = validateConsultationHours(items);
        if (consultationHoursError) {
            return res.status(400).json({ error: consultationHoursError });
        }

        // Il checkout Stripe usa line item ad hoc (price_data), quindi una
        // restrizione per prodotto di Stripe (applies_to) non troverebbe mai
        // corrispondenza: le regole sui codici si applicano qui, lato server,
        // prima di creare la sessione.
        const upperCode = (couponCode || '').toUpperCase();

        // I codici solo-sito (SCONTO30) NON valgono per le
        // consulenze. Il coupon Stripe non si può restringere a posteriori
        // e applies_to non funzionerebbe con i line item ad hoc, quindi
        // l'esclusione è applicata qui.
        if (SITE_ONLY_DISCOUNT_CODES.has(upperCode) && items.some(isConsultationItem)) {
            return res.status(400).json({ error: `Il codice ${upperCode} vale solo per il sito e non per le consulenze. Per la consulenza gratuita usa il codice che hai ricevuto via email.` });
        }

        // Codici consulenza gratuita CONSULENZA-<PRODOTTO>-<ORE>H (es.
        // CONSULENZA-SVILUPPO-2H): validi solo se il carrello contiene
        // esattamente quel prodotto per quelle ore, e nient'altro.
        // Tetto 2 ore: i codici 3-8H sono stati cancellati da Stripe il
        // 10/12/2026 e vengono rifiutati anche qui, così non possono essere
        // usati nemmeno conoscendo il codice a mano.
        const parsedGift = parseConsultationGiftCode(upperCode);
        if (parsedGift && !isIssuableGiftCode(upperCode)) {
            return res.status(400).json({ error: `Il codice ${upperCode} non è più valido: la consulenza gratuita copre al massimo ${MAX_FREE_CONSULTATION_HOURS} ore. Iscriviti di nuovo alla newsletter per ricevere un codice da 1 o 2 ore.` });
        }
        if (parsedGift) {
            const consultationItems = items.filter(isConsultationItem);
            const otherItems = items.filter((item) => !isConsultationItem(item));
            const totalHours = consultationItems.reduce((sum, i) => sum + (i.quantity || 1), 0);
            const sameProduct = consultationItems.length > 0 && consultationItems.every((i) => (i.productId || i.id || i._id || '') === parsedGift.product);
            if (!sameProduct || otherItems.length > 0 || totalHours !== parsedGift.hours) {
                return res.status(400).json({ error: `Il codice ${upperCode} vale solo per ${parsedGift.hours} ${parsedGift.hours === 1 ? 'ora' : 'ore'} di ${parsedGift.name}: metti nel carrello solo quella consulenza per quelle ore.` });
            }
        }


        const catalogItems = await resolveCatalogItems(items);
        // Build line items for Stripe
        const lineItems = catalogItems.map(item => ({
            price_data: {
                currency: 'eur',
                product_data: {
                    name: item.name,
                    description: item.options && Object.keys(item.options).length > 0
                        ? Object.entries(item.options).map(([k, v]) => `${k}: ${v}`).join(', ')
                        : undefined,
                    // Filter images to only include absolute URLs
                    images: item.image && (item.image.startsWith('http://') || item.image.startsWith('https://'))
                        ? [item.image]
                        : undefined,
                },
                unit_amount: Math.round(item.price * 100), // Stripe uses cents
            },
            quantity: item.quantity || 1,
        }));

        // Generate order number
        const orderNumber = 'ORD-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        const subtotal = catalogItems.reduce((sum, i) => sum + (i.price * (i.quantity || 1)), 0);
        // Sconto una tantum per utente registrato: login obbligatorio,
        // importo ricalcolato da Stripe, codice prenotato per 30 minuti.
        const prepared = await prepareDiscount(req, { code: couponCode, clientDiscount: discountAmount, subtotal, source: 'stripe_checkout', items: catalogItems });
        const authUserId = prepared.user?._id || null;
        const total = Math.max(0, subtotal - prepared.amount);

        // Create pending order in database
        const order = await Order.create({
            orderNumber,
            userId: authUserId,
            items: catalogItems.map(item => ({
                productId: item.productId || item._id,
                name: item.name,
                price: item.price,
                quantity: item.quantity || 1,
                image: item.image,
                options: item.options || {}
            })),
            billingInfo,
            receiptEmail: req.body.receiptEmail || billingInfo?.receiptEmail || billingInfo?.email,
            paymentMethod: 'stripe',
            subtotal,
            discount: prepared.amount,
            total,
            couponCode: prepared.code,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes to pay
            metadata: {
                stripeCustomerEmail: billingInfo.email
            }
        });

        await attachReservationOrder(authUserId, prepared.code, order);

        // Get or create Stripe Customer
        const stripeCustomerId = await getOrCreateStripeCustomer(authUserId, billingInfo);

        // Create Stripe checkout session
        let session;
        try {
        session = await stripe.checkout.sessions.create({
            expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
            ...(prepared.amount >= subtotal ? {} : {
                // Solo carta: customer_balance / bonifico SEPA rimosso.
                // Stripe richiedeva eu_bank_transfer con country (DE/FR/IE/NL),
                // quindi la sessione falliva per i clienti italiani con:
                // "A value is required for payment_method_options[customer_balance]..."
                payment_method_types: ['card'],
            }),
            line_items: lineItems,
            mode: 'payment',
            // Line items gia in EUR; locale italiana cosi Stripe mostra il checkout in italiano e in euro.
            locale: 'it',
            success_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order_id=${order._id}`,
            cancel_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/checkout/cancel?order_id=${order._id}`,
            ...(stripeCustomerId ? { customer: stripeCustomerId, customer_update: { name: 'auto', address: 'auto' } } : { customer_email: billingInfo.email, customer_creation: 'always' }),
            metadata: {
                orderId: order._id.toString(),
                orderNumber: orderNumber,
                ...(prepared.code ? { couponCode: prepared.code, userId: String(authUserId), per_user_one_time: 'true' } : {})
            },
            billing_address_collection: 'required',
            // Fattura Stripe OBBLIGATORIA per ogni acquisto (non opzionale):
            // Stripe crea sempre la fattura pagata e ne invia il riepilogo
            // con PDF all'email del cliente (receipt_email qui sotto).
            invoice_creation: {
                enabled: true,
                invoice_data: {
                    description: `Ordine ${orderNumber} - Matty47ghigo Studios`,
                    metadata: { orderId: order._id.toString(), orderNumber },
                    footer: 'Grazie per il tuo acquisto su Matty47ghigo Studios.'
                }
            },
            // P.IVA facoltativa per le aziende: finisce sulla fattura.
            tax_id_collection: { enabled: true },
            ...(total > 0 ? {
                payment_intent_data: {
                    receipt_email: req.body.receiptEmail || billingInfo.receiptEmail || billingInfo.email,
                    metadata: { orderId: order._id.toString(), orderNumber }
                }
            } : {}),
            // Niente allow_promotion_codes: un codice inserito direttamente
            // su Stripe bypasserebbe la regola una-tantum per utente.
            ...(prepared.promo ? {
                discounts: [{ promotion_code: prepared.promo.id }]
            } : prepared.coupon ? {
                discounts: [{ coupon: prepared.coupon.id }]
            } : {})
        });
        } catch (sessionError) {
            await releaseDiscountForOrder(order);
            await Order.findByIdAndUpdate(order._id, { status: 'cancelled' });
            throw sessionError;
        }

        res.json({
            sessionId: session.id,
            url: session.url,
            orderId: order._id
        });
    } catch (error) {
        console.error('Stripe checkout session error:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Errore creazione sessione pagamento: ' + error.message });
    }
});

// Create Stripe Checkout Session (subscription)
router.post('/checkout/create-subscription', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const {
            items,
            billingInfo,
            userId,
            billingPeriod, // 'month' or 'year'
            couponCode,
            stripePromotionCode,
            discount
        } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ error: 'Nessun prodotto selezionato' });
        }

        if (items.length > 1) {
            return res.status(400).json({ error: 'Per le sottoscrizioni è possibile selezionare un solo prodotto' });
        }

        validateCouponRules(items, couponCode);
        const [item] = await resolveCatalogItems(items);
        const periodDays = billingPeriod === 'year' ? 365 : 30;

        // Generate order number
        const orderNumber = 'SUB-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        const subtotal = item.price;
        const prepared = await prepareDiscount(req, { code: couponCode, clientDiscount: discount, subtotal, source: 'stripe_subscription', items: [item] });
        const authUserId = prepared.user?._id || null;
        const total = Math.max(0, subtotal - prepared.amount);

        // Create pending subscription order in database
        const order = await Order.create({
            orderNumber,
            userId: authUserId,
            items: [{
                productId: item.productId || item._id,
                name: item.name,
                price: item.price,
                quantity: 1,
                image: item.image,
                options: { ...(item.options || {}), billingPeriod: billingPeriod }
            }],
            billingInfo,
            receiptEmail: req.body.receiptEmail || billingInfo?.receiptEmail || billingInfo?.email,
            paymentMethod: 'stripe_subscription',
            subtotal,
            discount: prepared.amount,
            couponCode: prepared.code,
            total,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
            metadata: {
                stripeCustomerEmail: billingInfo.email,
                billingPeriod: billingPeriod
            }
        });

        await attachReservationOrder(authUserId, prepared.code, order);
        const stripeCustomerId = await getOrCreateStripeCustomer(authUserId, billingInfo);
        let session;
        try {
        session = await stripe.checkout.sessions.create({
            expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
            ...(prepared.amount >= subtotal ? {} : { payment_method_types: ['card'] }),
            line_items: [{
                price_data: {
                    currency: 'eur',
                    product_data: {
                        name: item.name + ` (${billingPeriod === 'year' ? 'Annuale' : 'Mensile'})`,
                        description: item.description || 'Sottoscrizione ricorrente',
                        // Filter images to only include absolute URLs
                        images: item.image && (item.image.startsWith('http://') || item.image.startsWith('https://'))
                            ? [item.image]
                            : undefined,
                    },
                    unit_amount: Math.round(item.price * 100),
                    recurring: {
                        interval: billingPeriod === 'year' ? 'year' : 'month'
                    }
                },
                quantity: 1,
            }],
            mode: 'subscription',
            success_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order_id=${order._id}`,
            cancel_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/checkout/cancel?order_id=${order._id}`,
            ...(stripeCustomerId ? { customer: stripeCustomerId, customer_update: { name: 'auto', address: 'auto' } } : { customer_email: billingInfo.email, customer_creation: 'always' }),
            metadata: {
                orderId: order._id.toString(),
                orderNumber: orderNumber,
                billingPeriod: billingPeriod,
                ...(prepared.code ? { couponCode: prepared.code, userId: String(authUserId), per_user_one_time: 'true' } : {})
            },
            billing_address_collection: 'required',
            // Abbonamenti: Stripe emette fattura a ogni rinnovo (obbligatoria);
            // P.IVA facoltativa per le aziende, finisce sulla fattura.
            tax_id_collection: { enabled: true },
            subscription_data: {
                metadata: { orderId: order._id.toString(), orderNumber }
            },
            ...(prepared.promo ? {
                discounts: [{ promotion_code: prepared.promo.id }]
            } : prepared.coupon ? {
                discounts: [{ coupon: prepared.coupon.id }]
            } : {})
        });
        } catch (sessionError) {
            await releaseDiscountForOrder(order);
            await Order.findByIdAndUpdate(order._id, { status: 'cancelled' });
            throw sessionError;
        }

        res.json({
            sessionId: session.id,
            url: session.url,
            orderId: order._id
        });
    } catch (error) {
        console.error('Stripe subscription session error:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Errore creazione sessione sottoscrizione: ' + error.message });
    }
});

// ============ PAYPAL CHECKOUT ROUTES ============

// Create PayPal Order
router.post('/paypal/create-order', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const { items, billingInfo, userId, couponCode, discount: discountAmount } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ error: 'Il carrello è vuoto' });
        }

        // Consulenze a ore: solo da 1 a 2 ore per ciascuna consulenza.
        const consultationHoursError = validateConsultationHours(items);
        if (consultationHoursError) {
            return res.status(400).json({ error: consultationHoursError });
        }

        validateCouponRules(items, couponCode);
        const catalogItems = await resolveCatalogItems(items);
        const subtotal = catalogItems.reduce((sum, i) => sum + (i.price * (i.quantity || 1)), 0);
        const prepared = await prepareDiscount(req, { code: couponCode, clientDiscount: discountAmount, subtotal, source: 'paypal_checkout', items: catalogItems });
        const authUserId = prepared.user?._id || null;
        const total = Math.max(0, subtotal - prepared.amount);

        // Generate order number
        const orderNumber = 'ORD-PY-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        // Create pending order in database
        const order = await Order.create({
            orderNumber,
            userId: authUserId,
            items: catalogItems.map(item => ({
                productId: item.productId || item._id,
                name: item.name,
                price: item.price,
                quantity: item.quantity || 1,
                image: item.image,
                options: item.options || {}
            })),
            billingInfo,
            receiptEmail: req.body.receiptEmail || billingInfo?.receiptEmail || billingInfo?.email,
            paymentMethod: 'paypal',
            subtotal,
            discount: prepared.amount,
            couponCode: prepared.code,
            total,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000)
        });

        await attachReservationOrder(authUserId, prepared.code, order);
        if (total > 0) {
            let paypalOrder;
            try {
                paypalOrder = await payPalService.createOrder(total);
            } catch (paypalError) {
                await releaseDiscountForOrder(order);
                await Order.findByIdAndUpdate(order._id, { status: 'cancelled' });
                throw paypalError;
            }

            // Link PayPal order ID to our order
            order.paymentId = paypalOrder.id;
            await order.save();

            res.json({
                id: paypalOrder.id,
                orderId: order._id
            });
        } else {
            // Free order handling
            order.status = 'completed';
            order.paymentId = 'free_order_paypal_intent';
            order.completedAt = new Date();
            await order.save();

            // Send confirmation email
            await finalizeOrder(order);

            res.json({
                id: 'FREE_ORDER',
                orderId: order._id,
                free: true
            });
        }
    } catch (error) {
        console.error('PayPal create order error:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Errore creazione ordine PayPal: ' + error.message });
    }
});

// Capture PayPal Order
router.post('/paypal/capture-order', async (req, res) => {
    try {
        const { paypalOrderId, orderId } = req.body;

        const captureData = await payPalService.captureOrder(paypalOrderId);

        if (captureData.status === 'COMPLETED') {
            // Update order status in database
            const order = await Order.findByIdAndUpdate(orderId, {
                status: 'completed',
                completedAt: new Date()
            }, { new: true });

            if (order) {
                console.log(`Finalizing PayPal order ${order.orderNumber}`);
                await finalizeOrder(order, captureData);
            }

            res.json(captureData);
        } else {
            const failedOrder = await Order.findById(orderId);
            if (failedOrder && failedOrder.status !== 'completed') {
                await releaseDiscountForOrder(failedOrder);
                await Order.findByIdAndUpdate(orderId, { status: 'cancelled' });
            }
            res.status(400).json({ error: 'Pagamento PayPal non completato', status: captureData.status });
        }
    } catch (error) {
        console.error('PayPal capture order error:', error);
        res.status(500).json({ error: 'Errore finalizzazione pagamento PayPal: ' + error.message });
    }
});

// Helper: Get internal order ID by payment ID
router.get('/orders/by-payment/:paymentId', async (req, res) => {
    try {
        const { paymentId } = req.params;
        const order = await Order.findOne({ paymentId });

        if (!order) {
            return res.status(404).json({ error: 'Ordine non trovato' });
        }

        res.json({ orderId: order._id });
    } catch (error) {
        res.status(500).json({ error: 'Errore recupero ordine' });
    }
});

// Verify Stripe Checkout Session
router.get('/checkout/verify-session/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;

        const session = await stripe.checkout.sessions.retrieve(sessionId, {
            expand: ['payment_intent', 'subscription']
        });

        const orderId = session.metadata?.orderId;
        let order = null;

        if (orderId && (session.payment_status === 'paid' || session.amount_total === 0)) {
            // Update order status to completed
            order = await Order.findByIdAndUpdate(orderId, {
                status: 'completed',
                paymentId: session.payment_intent?.id || session.subscription?.id || 'free_order',
                completedAt: new Date()
            }, { new: true });

            if (order && order.status === 'completed') {
                // Collega la fattura Stripe (link + PDF) prima della
                // conferma, cosi' il PDF finisce allegato all'email.
                try {
                    let invoiceId = session.invoice || null;
                    if (!invoiceId && session.subscription) {
                        const subId = typeof session.subscription === 'string'
                            ? session.subscription : session.subscription.id;
                        const sub = await stripe.subscriptions.retrieve(subId);
                        invoiceId = sub.latest_invoice || null;
                    }
                    if (invoiceId) {
                        const invoice = await stripe.invoices.retrieve(invoiceId);
                        if (linkStripeInvoice(order, invoice)) await order.save();
                    }
                } catch (invoiceError) {
                    console.error(`Invoice link failed for order ${order.orderNumber}:`, invoiceError.message);
                }
                // Send confirmation email if not already sent
                console.log(`Finalizing order ${order.orderNumber} via success page verification`);
                await finalizeOrder(order);
            }
        }

        // Articoli dell'ordine: servono alla pagina di conferma per calcolare
        // le ore di consulenza acquistate (options.ore / quantity) e quindi
        // quale pulsante Cal.com mostrare (1 ora o 2 ore; l'evento
        // Cal.com unico ha duration_options 60/120).
        res.json({
            status: session.payment_status,
            customerEmail: session.customer_details?.email,
            amountTotal: session.amount_total,
            orderId: orderId,
            orderNumber: order?.orderNumber || null,
            subscriptionId: session.subscription?.id,
            subscriptionStatus: session.subscription?.status,
            orderStatus: order?.status || 'pending',
            items: order?.items || []
        });
    } catch (error) {
        console.error('Verify session error:', error);
        res.status(500).json({ error: 'Errore verifica sessione' });
    }
});

// Stripe Webhook Handler
router.post('/webhook/stripe', async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    console.log('Received Stripe Webhook. Signature present:', !!sig);

    try {
        event = stripe.webhooks.constructEvent(
            req.body,
            sig,
            process.env.STRIPE_WEBHOOK_SECRET || 'whsec_placeholder'
        );
    } catch (err) {
        console.error('Webhook signature verification failed:', err.message);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Handle the event
    switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
            const session = event.data.object;
            const orderId = session.metadata?.orderId;

            if (orderId && (session.payment_status === 'paid' || session.payment_status === 'no_payment_required' || session.amount_total === 0)) {
                const order = await Order.findByIdAndUpdate(orderId, {
                    status: 'completed',
                    paymentId: session.payment_intent || session.subscription,
                    completedAt: new Date()
                }, { new: true });

                if (order) {
                    console.log(`Order ${order.orderNumber} marked as completed (Event: ${event.type})`);
                    // Collega la fattura Stripe obbligatoria all'ordine, cosi
                    // il link finisce anche nell'email di conferma al cliente.
                    try {
                        let invoiceId = session.invoice || null;
                        if (!invoiceId && session.subscription) {
                            const sub = await stripe.subscriptions.retrieve(session.subscription);
                            invoiceId = sub.latest_invoice || null;
                        }
                        if (invoiceId) {
                            const invoice = await stripe.invoices.retrieve(invoiceId);
                            if (linkStripeInvoice(order, invoice)) await order.save();
                        }
                    } catch (invoiceError) {
                        console.error(`Invoice link failed for order ${order.orderNumber}:`, invoiceError.message);
                    }
                    await finalizeOrder(order);
                }
            }
            break;

        case 'checkout.session.async_payment_failed':
        case 'checkout.session.expired': {
            const failedSession = event.data.object;
            const failedOrderId = failedSession.metadata?.orderId;
            if (failedOrderId) {
                const failedOrder = await Order.findById(failedOrderId);
                if (failedOrder && failedOrder.status !== 'completed') {
                    // Pagamento non completato: il codice torna disponibile
                    // per questo utente (non risulta consumato).
                    await releaseDiscountForOrder(failedOrder);
                    await Order.findByIdAndUpdate(failedOrderId, {
                        status: 'cancelled',
                        notes: event.type === 'checkout.session.expired' ? 'Checkout scaduto' : 'Pagamento fallito'
                    });
                }
            }
            break;
        }

        case 'customer.subscription.created':
        case 'customer.subscription.updated':
            const subscription = event.data.object;
            // Handle subscription updates
            console.log('Subscription event:', event.type, subscription.id);
            break;

        case 'customer.subscription.deleted':
            const canceledSub = event.data.object;
            console.log('Subscription canceled:', canceledSub.id);
            break;

        case 'invoice.paid':
        case 'invoice.payment_succeeded': {
            const invoice = event.data.object;
            console.log('Invoice paid:', invoice.id);
            {
                const linkedOrder = await Order.findOne({
                    $or: [
                        ...(invoice.metadata?.orderId ? [{ _id: invoice.metadata.orderId }] : []),
                        { paymentId: invoice.id },
                        ...(invoice.subscription ? [{ paymentId: invoice.subscription }] : [])
                    ]
                }).catch(() => null);
                if (linkedOrder) {
                    if (linkStripeInvoice(linkedOrder, invoice)) await linkedOrder.save();
                    // Se la conferma e' gia' partita senza PDF (o e' un
                    // rinnovo), il PDF parte ora in email separata. Se
                    // l'ordine non e' ancora completato, lo alleghera'
                    // finalizeOrder alla conferma.
                    if (linkedOrder.emailSent) {
                        try { await ensureInvoicePdfEmailed(linkedOrder); }
                        catch (e) { console.error('Invoice PDF email error:', e); }
                    }
                }
            }
            break;
        }

        case 'invoice.payment_failed':
            const failedInvoice = event.data.object;
            console.log('Invoice payment failed:', failedInvoice.id);
            break;

        default:
            console.log(`Unhandled event type: ${event.type}`);
    }

    res.json({ received: true });
});

// ============ EXISTING CART & ORDER ROUTES ============

// Cart sync from client
router.post('/cart/sync', async (req, res) => {
    try {
        const { items, cartId } = req.body;

        // Utente solo dal JWT (cookie), mai da header/body
        let userId = null;
        try { userId = require('jsonwebtoken').verify(req.cookies?.token, process.env.JWT_SECRET).userId; } catch (e) { userId = null; }

        if (userId) {
            // Save pending cart as order draft
            let existingDraft = await Order.findOne({
                userId,
                status: 'pending',
                expiresAt: { $gt: new Date() }
            });

            if (existingDraft) {
                existingDraft.items = items;
                existingDraft.expiresAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000); // 5 days
                await existingDraft.save();
                return res.json({ cartId: existingDraft._id, order: existingDraft });
            }

            const newOrder = await Order.create({
                userId,
                items,
                status: 'pending',
                expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
            });

            return res.json({ cartId: newOrder._id, order: newOrder });
        }

        // Return without saving if not logged in
        res.json({ cartId: cartId || null });
    } catch (error) {
        console.error('Cart sync error:', error);
        res.status(500).json({ message: 'Errore sincronizzazione carrello' });
    }
});

// Create order (main endpoint called from checkout)
router.post('/orders', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const {
            userId,
            items,
            billingInfo,
            paymentMethod,
            subtotal,
            discount,
            total,
            couponCode
        } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ message: 'Il carrello è vuoto' });
        }

        // Consulenze a ore: solo da 1 a 2 ore per ciascuna consulenza.
        const consultationHoursError = validateConsultationHours(items);
        if (consultationHoursError) {
            return res.status(400).json({ message: consultationHoursError });
        }

        // Generate order number
        const orderNumber = 'ORD-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        // Totale ricalcolato lato server: mai fidarsi del totale del client.
        // Con un coupon 100% (es. BENVENUTO100 su €299 o €199) il totale
        // salvato deve essere €0, non il prezzo di listino.
        validateCouponRules(items, couponCode);
        const catalogItems = await resolveCatalogItems(items);
        const effectiveSubtotal = catalogItems.reduce((sum, i) => sum + ((i.price || 0) * (i.quantity || 1)), 0);
        const prepared = await prepareDiscount(req, { code: couponCode, clientDiscount: discount, subtotal: effectiveSubtotal, source: 'order', items: catalogItems });
        const authUserId = prepared.user?._id || null;
        const effectiveDiscount = prepared.amount;
        const effectiveTotal = Math.max(0, effectiveSubtotal - effectiveDiscount);

        const order = await Order.create({
            orderNumber,
            userId: authUserId,
            items: catalogItems.map(item => ({
                productId: item.productId || item._id,
                name: item.name,
                price: item.price,
                quantity: item.quantity || 1,
                image: item.image,
                options: item.options || {}
            })),
            billingInfo,
            receiptEmail: req.body.receiptEmail || billingInfo?.receiptEmail || billingInfo?.email,
            paymentMethod,
            subtotal: effectiveSubtotal,
            discount: effectiveDiscount,
            total: effectiveTotal,
            couponCode: prepared.code,
            status: 'pending',
            expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) // 5 days to pay
        });
        await attachReservationOrder(authUserId, prepared.code, order);
        logActivity({ category: 'shop', type: 'order_created', description: `Nuovo ordine ${orderNumber} creato`, targetUserId: authUserId, actorName: billingInfo?.fullName || billingInfo?.firstName || '', actorEmail: order.receiptEmail || '', meta: { orderNumber, total: effectiveTotal } });
        if (authUserId) {
            await User.findByIdAndUpdate(authUserId, {
                lastOrderId: order._id,
                lastOrderDate: new Date()
            });
        }

        res.json({
            success: true,
            order: order
        });
    } catch (error) {
        console.error('Order create error:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Errore creazione ordine: ' + error.message });
    }
});

// Create order (legacy endpoint)
router.post('/orders/create', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const { userId, items, total, billing, couponCode, discount } = req.body;

        // Consulenze a ore: solo da 1 a 2 ore per ciascuna consulenza.
        const consultationHoursError = validateConsultationHours(items);
        if (consultationHoursError) {
            return res.status(400).json({ message: consultationHoursError });
        }

        // Generate order number
        const orderNumber = 'ORD-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        // Prima lo sconto era forzato a 0 e subtotal = total: un ordine con
        // coupon 100% veniva salvato a prezzo pieno (€299/€199 invece di €0).
        // Ora il totale e ricalcolato: total = max(0, subtotal - discount).
        validateCouponRules(items || [], couponCode);
        const catalogItems = await resolveCatalogItems(items || []);
        const effectiveSubtotal = catalogItems.reduce((sum, i) => sum + ((i.price || 0) * (i.quantity || 1)), 0);
        const prepared = await prepareDiscount(req, { code: couponCode, clientDiscount: discount, subtotal: effectiveSubtotal, source: 'order_legacy', items: catalogItems });
        const authUserId = prepared.user?._id || null;
        const effectiveDiscount = prepared.amount;
        const effectiveTotal = Math.max(0, effectiveSubtotal - effectiveDiscount);

        const order = await Order.create({
            orderNumber,
            userId: authUserId,
            items: catalogItems,
            total: effectiveTotal,
            billingInfo: billing,
            receiptEmail: req.body.receiptEmail || billing?.receiptEmail || billing?.email,
            paymentMethod: 'pending',
            subtotal: effectiveSubtotal,
            discount: effectiveDiscount,
            status: 'pending',
            couponCode: prepared.code,
            expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
        });
        await attachReservationOrder(authUserId, prepared.code, order);
        if (authUserId && billing) {
            await User.findByIdAndUpdate(authUserId, {
                address: billing.address,
                cap: billing.cap
            });
        }

        res.json({
            success: true,
            orderId: order._id,
            orderNumber: order.orderNumber,
            expiresAt: order.expiresAt
        });
    } catch (error) {
        console.error('Order create error:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Errore creazione ordine' });
    }
});

// Get user orders
router.get('/orders', verifyToken, async (req, res) => {
    try {
        const userId = req.userId;

        const orders = await Order.find({ userId })
            .sort({ createdAt: -1 });

        res.json(orders);
    } catch (error) {
        console.error('Get orders error:', error);
        res.status(500).json({ message: 'Errore recupero ordini' });
    }
});

// Get single order
router.get('/orders/:id', verifyToken, async (req, res) => {
    try {
        const userId = req.userId;
        const order = await Order.findById(req.params.id)
            .populate('userId', 'name email');

        if (!order) {
            return res.status(404).json({ message: 'Ordine non trovato' });
        }

        // Check if user owns order or is admin
        if (!order.userId || order.userId._id.toString() !== String(userId)) {
            // Check if user is admin
            const user = await User.findById(userId);
            if (!user || !user.isAdmin) {
                return res.status(403).json({ message: 'Non autorizzato' });
            }
        }

        res.json(order);
    } catch (error) {
        console.error('Get order error:', error);
        res.status(500).json({ message: 'Errore recupero ordine' });
    }
});

// Update order status (admin)
router.patch('/orders/:id/status', verifyToken, requirePermission('orders.manage'), async (req, res) => {
    try {
        const { status } = req.body;

        const order = await Order.findByIdAndUpdate(
            req.params.id,
            { status, ...(status === 'completed' ? { completedAt: new Date() } : {}) },
            { new: true }
        );
        if (order) logActivity({ category: 'shop', type: 'order_status', description: `Ordine ${order.orderNumber || ''}: stato ${status}`, actor: req.user, targetUserId: order.userId, meta: { orderNumber: order.orderNumber || '', status } });
        if (order && status === 'completed') await finalizeOrder(order);
        if (order && status === 'cancelled') await releaseDiscountForOrder(order);

        res.json(order);
    } catch (error) {
        console.error('Update order status error:', error);
        res.status(500).json({ message: 'Errore aggiornamento ordine' });
    }
});

// Salva la prenotazione Cal.com di un ordine (admin).
// Il server non ha un token Cal.com: la prenotazione va verificata in Cal.com
// (evento + invitato + link Google Meet) e registrata qui dall'admin.
// Il link Meet si trova nell'evento Cal.com (location.join_url) e
// nell'email di conferma Cal.com; nome/email invitato da /invitees.
router.patch('/orders/:id/booking', verifyToken, requirePermission('orders.manage'), async (req, res) => {
    try {
        const { calendlyUrl, calendlyEventUri, meetUrl, inviteeName, inviteeEmail, startTime, endTime, status, slotsBooked } = req.body || {};

        const existingOrder = await Order.findById(req.params.id);
        if (!existingOrder) return res.status(404).json({ message: 'Ordine non trovato' });

        const booking = {
            calendlyUrl: calendlyUrl && !calendlyUrl.includes('/30min')
                && !calendlyUrl.includes('/consulenza-1-ora')
                && !calendlyUrl.includes('/consulenza-2-ore')
                ? calendlyUrl
                : defaultCalcomUrlForOrder(existingOrder),
            calendlyEventUri: calendlyEventUri || null,
            meetUrl: meetUrl || null,
            inviteeName: inviteeName || null,
            inviteeEmail: inviteeEmail || null,
            startTime: startTime ? new Date(startTime) : null,
            endTime: endTime ? new Date(endTime) : null,
            status: status || 'booked',
            slotsBooked: slotsBooked ? Number(slotsBooked) : null
        };

        const order = await Order.findByIdAndUpdate(
            req.params.id,
            { booking },
            { new: true }
        );
        if (!order) return res.status(404).json({ message: 'Ordine non trovato' });

        res.json(order);
    } catch (error) {
        console.error('Update order booking error:', error);
        res.status(500).json({ message: 'Errore salvataggio prenotazione' });
    }
});

// Get all orders (admin)
router.get('/admin/orders', verifyToken, requirePermission('orders.view'), async (req, res) => {
    try {
        const orders = await Order.find()
            .populate('userId', 'name email')
            .sort({ createdAt: -1 });

        res.json(orders);
    } catch (error) {
        console.error('Get all orders error:', error);
        res.status(500).json({ message: 'Errore recupero ordini' });
    }
});

// ============ COUPON ROUTES ============

// Info di visualizzazione per la dashboard admin (stesse regole applicate
// in create-session): a cosa si applica il coupon e se vale per le
// consulenze. I coupon sono letti live da Stripe; qui si interpreta solo
// id/metadata del coupon e le regole applicate dal server — nessuna lista
// scritta a mano dei codici.
const CONSULTATION_PRODUCT_IDS = {
    'consulenza-sviluppo': 'prod_VmTG2WY7SYUDQQ',
    'consulenza-infra': 'prod_VmTGYD40JtJo4t',
    'consulenza-gaming': 'prod_VmTGsp4Ty7j3ZQ',
};
function couponDisplayInfo(coupon) {
    const id = (coupon.id || '').toUpperCase();
    const parsed = parseConsultationGiftCode(id);
    if (parsed) {
        const noLongerIssuable = parsed.hours > MAX_FREE_CONSULTATION_HOURS;
        return {
            appliesTo: `Consulenza gratuita: ${parsed.name}, ${parsed.hours} ${parsed.hours === 1 ? 'ora' : 'ore'} (${parsed.amount}€)${noLongerIssuable ? ' — non più emettibile (tetto max 2 ore gratuite)' : ''}`,
            validForConsultations: !noLongerIssuable,
            consultationDetail: `Solo ${parsed.name} per ${parsed.hours} ${parsed.hours === 1 ? 'ora' : 'ore'}${noLongerIssuable ? ' — non più emettibile (tetto max 2 ore gratuite)' : ''}`,
        };
    }
    if (SITE_ONLY_DISCOUNT_CODES.has(id) || coupon.metadata?.excludes_consultations === 'true') {
        return {
            appliesTo: 'Solo sito e altri prodotti (escluse le consulenze)',
            validForConsultations: false,
            consultationDetail: 'Non valido per le consulenze',
        };
    }
    const restricted = coupon.applies_to && Array.isArray(coupon.applies_to.products) && coupon.applies_to.products.length > 0;
    if (restricted) {
        const ids = coupon.applies_to.products;
        const coversConsultations = Object.values(CONSULTATION_PRODUCT_IDS).some((pid) => ids.includes(pid));
        return {
            appliesTo: `Solo ${ids.length} ${ids.length === 1 ? 'prodotto' : 'prodotti'} Stripe: ${ids.join(', ')}`,
            validForConsultations: coversConsultations,
            consultationDetail: coversConsultations ? 'Vale anche per le consulenze incluse' : 'Non valido per le consulenze',
        };
    }
    return {
        appliesTo: 'Tutti i prodotti (sito e consulenze)',
        validForConsultations: true,
        consultationDetail: 'Vale per tutti i prodotti, consulenze incluse',
    };
}

// Backfill usi storici + sync metadata Stripe della regola per-utente.
// max_redemptions NON viene impostato: e un limite globale Stripe e
// bloccherebbe il codice per tutti dopo il primo uso.
async function syncPerUserCouponMetadata() {
    const historical = await Order.find({
        status: { $in: ['completed', 'processing'] },
        couponCode: { $nin: [null, ''] },
        userId: { $ne: null }
    }).select('userId couponCode orderNumber completedAt createdAt')
        .sort({ completedAt: 1, createdAt: 1 });
    for (const order of historical) {
        const code = normalizeCode(order.couponCode);
        // L'uso consumato resta attribuito al primo ordine storico:
        // gli ordini successivi con lo stesso codice non lo riscrivono.
        const existing = await DiscountRedemption.findOne({ userId: order.userId, code }).select('status');
        if (existing?.status === 'redeemed') continue;
        const user = await User.findById(order.userId).select('email');
        await DiscountRedemption.findOneAndUpdate(
            { userId: order.userId, code },
            { $set: { email: user?.email, status: 'redeemed', orderId: order._id, orderNumber: order.orderNumber, redeemedAt: order.completedAt || order.createdAt, source: 'historical_order', updatedAt: new Date() } },
            { upsert: true }
        );
    }
    const coupons = await stripe.coupons.list({ limit: 100 });
    for (const coupon of coupons.data) {
        if (coupon.metadata?.per_user_one_time !== 'true') {
            await stripe.coupons.update(coupon.id, { metadata: { ...(coupon.metadata || {}), ...PER_USER_METADATA } });
        }
    }
    const promos = await stripe.promotionCodes.list({ limit: 100, active: true });
    for (const promo of promos.data) {
        if (promo.metadata?.per_user_one_time !== 'true') {
            await stripe.promotionCodes.update(promo.id, { metadata: { ...(promo.metadata || {}), ...PER_USER_METADATA } });
        }
    }
    return { historicalOrders: historical.length, coupons: coupons.data.length, promotionCodes: promos.data.length };
}

// Get all coupons (admin), con uso per singolo utente
router.get('/admin/coupons', verifyToken, requirePermission('coupons.view'), async (req, res) => {
    try {
        const stripeCoupons = await stripe.coupons.list({ limit: 100 });
        const allPromos = await stripe.promotionCodes.list({ limit: 100 });
        const promosByCode = {};
        for (const promo of allPromos.data) {
            const key = normalizeCode(promo.code);
            promosByCode[key] = promosByCode[key] || [];
            promosByCode[key].push(promo);
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const redemptions = await DiscountRedemption.find()
            .populate('userId', 'name surname email')
            .sort({ redeemedAt: -1, updatedAt: -1 });
        const byCode = {};
        for (const r of redemptions) {
            const code = normalizeCode(r.code);
            byCode[code] = byCode[code] || { redeemed: 0, reserved: 0, users: [] };
            if (r.status === 'redeemed') byCode[code].redeemed += 1;
            if (r.status === 'reserved' && r.expiresAt > new Date()) byCode[code].reserved += 1;
            if (r.status !== 'released') {
                byCode[code].users.push({
                    name: [r.userId?.name, r.userId?.surname].filter(Boolean).join(' ') || null,
                    email: r.userId?.email || r.email || null,
                    status: r.status,
                    orderNumber: r.orderNumber || null,
                    redeemedAt: r.redeemedAt || null,
                    expiresAt: r.expiresAt || null
                });
            }
        }
        res.json({
            perUserOneTime: true,
            note: 'Ogni codice vale una sola volta per utente registrato. Stripe non supporta il limite per-cliente: max_redemptions e globale, quindi la regola e applicata dal sito e sincronizzata su Stripe via metadata.',
            coupons: stripeCoupons.data.map((c) => {
                const promos = promosByCode[normalizeCode(c.id)] || [];
                const activePromo = promos.find((x) => x.active && (!x.expires_at || x.expires_at > nowSec)) || null;
                const latestPromo = promos.slice().sort((a, b) => b.created - a.created)[0] || null;
                const expiresAt = Math.min(...[activePromo?.expires_at, latestPromo?.expires_at, c.redeem_by].filter(Boolean), Infinity);
                const validityExpiresAt = Number.isFinite(expiresAt) ? expiresAt : null;
                const status = activePromo && c.valid !== false ? 'active'
                    : (validityExpiresAt && validityExpiresAt <= nowSec) || c.valid === false ? 'expired'
                    : promos.length ? 'inactive' : (c.valid === false ? 'expired' : 'active');
                return {
                    ...c,
                    display: couponDisplayInfo(c),
                    perUserUsage: byCode[normalizeCode(c.id)] || { redeemed: 0, reserved: 0, users: [] },
                    promotionCodes: promos.map((x) => ({ id: x.id, code: x.code, active: x.active, expires_at: x.expires_at, times_redeemed: x.times_redeemed })),
                    validity: {
                        status,
                        expiresAt: validityExpiresAt,
                        validUntil: epochToRomeDate(validityExpiresAt),
                        activePromotionCodeId: activePromo?.id || null,
                    },
                };
            })
        });
    } catch (error) {
        console.error('Get coupons error:', error);
        res.json({ coupons: [], error: 'Stripe non configurato' });
    }
});

// Sincronizza regola per-utente su Stripe (metadata) + backfill storico
router.post('/admin/coupons/sync-per-user', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const result = await syncPerUserCouponMetadata();
        res.json({ success: true, message: 'Regola una-tantum per utente sincronizzata con Stripe (metadata, senza limite globale).', ...result });
    } catch (error) {
        console.error('Sync per-user coupons error:', error);
        res.status(500).json({ error: 'Errore sincronizzazione Stripe: ' + error.message });
    }
});

// Create coupon (admin): sempre una tantum per utente registrato
router.post('/admin/coupons/create', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const { code, type, value, duration, currency, validUntil, excludesConsultations } = req.body;
        if (!code || !value) return res.status(400).json({ error: 'Codice e valore richiesti' });
        const expiresAt = validUntilToEpoch(validUntil);
        const metadata = { ...PER_USER_METADATA,
            ...(excludesConsultations ? { excludes_consultations: 'true' } : {}),
            ...(validUntil ? { valid_until: String(validUntil) } : {}) };
        const couponData = {
            id: normalizeCode(code),
            duration: duration === 'once' ? 'once' : duration === 'repeating' ? 'repeating' : 'forever',
            metadata,
            ...(expiresAt ? { redeem_by: expiresAt } : {}),
            // Niente max_redemptions: limite globale Stripe, bloccherebbe tutti.
        };
        if (type === 'percentage') {
            couponData.percent_off = value;
        } else {
            couponData.amount_off = Math.round(value * 100);
            couponData.currency = currency || 'eur';
        }
        if (duration === 'repeating') couponData.duration_in_months = 3;
        const stripeCoupon = await stripe.coupons.create(couponData);
        const promotionCode = await stripe.promotionCodes.create({
            coupon: stripeCoupon.id,
            code: normalizeCode(code),
            active: true,
            ...(expiresAt ? { expires_at: expiresAt } : {}),
            metadata
        });
        res.json({
            success: true,
            message: 'Coupon creato su Stripe: valido una sola volta per utente registrato.',
            coupon: {
                id: stripeCoupon.id,
                code: normalizeCode(code),
                promotion_code_id: promotionCode.id,
                percent_off: stripeCoupon.percent_off,
                amount_off: stripeCoupon.amount_off,
                currency: stripeCoupon.currency,
                max_redemptions: null,
                times_redeemed: stripeCoupon.times_redeemed,
                created: stripeCoupon.created,
                valid_until: validUntil || null,
                expires_at: expiresAt,
                excludes_consultations: !!excludesConsultations
            }
        });
    } catch (error) {
        console.error('Create coupon error:', error);
        res.status(500).json({ error: 'Errore Stripe: ' + error.message });
    }
});



// I coupon festività si gestiscono solo da Dashboard -> Festività,
// così codice/percentuale/attivazione restano sincronizzati con Stripe.
async function holidayCouponGuard(code) {
    try {
        const coupon = await stripe.coupons.retrieve(code);
        if (coupon.metadata?.holiday_id) {
            return `Il codice ${code} è lo sconto festività ${coupon.metadata.holiday_name || coupon.metadata.holiday_id}: gestiscilo da Dashboard → Festività, così resta sincronizzato con Stripe.`;
        }
    } catch (_) {}
    return null;
}

// Modifica validità: Stripe non permette di modificare expires_at di un
// promotion code né redeem_by di un coupon. Ricreazione trasparente:
// disattiva i promotion code attivi e ne crea uno nuovo stesso codice con
// la nuova scadenza; se serve andare oltre redeem_by (o togliere la
// scadenza) ricrea anche il coupon con lo stesso id/valore/metadata.
// L'uso per-utente è sul sito per codice, quindi resta intatto.
router.post('/admin/coupons/:id/validity', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const code = normalizeCode(req.params.id);
        const guard = await holidayCouponGuard(code);
        if (guard) return res.status(400).json({ error: guard });
        const { validUntil } = req.body || {};
        const expiresAt = validUntil ? validUntilToEpoch(validUntil) : null;
        let coupon = await stripe.coupons.retrieve(code);
        const promos = (await stripe.promotionCodes.list({ code, limit: 100 })).data;
        const metadata = { ...(coupon.metadata || {}), ...PER_USER_METADATA };
        if (validUntil) metadata.valid_until = String(validUntil); else delete metadata.valid_until;

        const needsCouponRecreate = coupon.redeem_by && (!expiresAt || expiresAt > coupon.redeem_by);
        if (needsCouponRecreate) {
            const saved = {
                id: coupon.id, name: coupon.name || undefined,
                duration: coupon.duration,
                ...(coupon.duration === 'repeating' ? { duration_in_months: coupon.duration_in_months } : {}),
                ...(coupon.percent_off ? { percent_off: coupon.percent_off } : { amount_off: coupon.amount_off, currency: coupon.currency }),
                metadata,
                ...(expiresAt ? { redeem_by: expiresAt } : {}),
            };
            await stripe.coupons.del(coupon.id);
            try {
                coupon = await stripe.coupons.create(saved);
            } catch (e) {
                // Ripristina il coupon precedente senza scadenza nuova.
                try { await stripe.coupons.create({ ...saved, redeem_by: undefined }); } catch (_) {}
                throw e;
            }
        } else if (JSON.stringify(coupon.metadata || {}) !== JSON.stringify(metadata)) {
            coupon = await stripe.coupons.update(coupon.id, { metadata });
        }
        for (const promo of promos.filter((x) => x.active)) {
            try { await stripe.promotionCodes.update(promo.id, { active: false }); } catch (_) {}
        }
        const promotionCode = await stripe.promotionCodes.create({
            coupon: coupon.id, code, active: true,
            ...(expiresAt ? { expires_at: expiresAt } : {}),
            metadata,
        });
        res.json({ success: true, message: validUntil ? `Validità aggiornata su Stripe: ${code} valido fino al ${validUntil} (Europe/Rome).` : `Scadenza rimossa su Stripe: ${code} senza data di fine.`,
            coupon: { id: coupon.id, code, promotion_code_id: promotionCode.id, expires_at: expiresAt, valid_until: validUntil || null, percent_off: coupon.percent_off, amount_off: coupon.amount_off } });
    } catch (error) {
        console.error('Coupon validity error:', error);
        res.status(error.status || 500).json({ error: 'Errore Stripe validità: ' + error.message });
    }
});

// Disattiva un codice: promotion code active=false su Stripe. Il checkout
// rifiuta i codici con promotion code inattivo/scaduto (niente fallback).
router.post('/admin/coupons/:id/deactivate', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const code = normalizeCode(req.params.id);
        const guard = await holidayCouponGuard(code);
        if (guard) return res.status(400).json({ error: guard });
        const promos = (await stripe.promotionCodes.list({ code, limit: 100 })).data;
        let deactivated = 0;
        for (const promo of promos.filter((x) => x.active)) {
            await stripe.promotionCodes.update(promo.id, { active: false });
            deactivated += 1;
        }
        if (!promos.length) {
            await stripe.coupons.del(code);
            return res.json({ success: true, message: `Coupon ${code} senza promotion code eliminato da Stripe.` });
        }
        res.json({ success: true, message: `Codice ${code} disattivato su Stripe (${deactivated} promotion code).`, deactivated });
    } catch (error) {
        console.error('Coupon deactivate error:', error);
        res.status(500).json({ error: 'Errore Stripe: ' + error.message });
    }
});

// Delete coupon (admin)
router.delete('/admin/coupons/:id', verifyToken, requirePermission('coupons.manage'), async (req, res) => {
    try {
        const couponId = req.params.id;
        const guard = await holidayCouponGuard(normalizeCode(couponId));
        if (guard) return res.status(400).json({ error: guard });

        // Delete from Stripe
        try {
            await stripe.coupons.del(couponId);
            res.json({
                success: true,
                message: 'Coupon eliminato con successo'
            });
        } catch (stripeError) {
            console.error('Stripe delete error:', stripeError);
            res.status(500).json({
                error: 'Errore Stripe: ' + stripeError.message
            });
        }
    } catch (error) {
        console.error('Delete coupon error:', error);
        res.status(500).json({ message: 'Errore eliminazione coupon' });
    }
});

// Validate coupon (for checkout): solo utenti registrati, una volta a testa
router.post('/coupons/validate', async (req, res) => {
    try {
        const code = normalizeCode(req.body?.code);
        if (!code) return res.json({ valid: false, message: 'Codice non inserito' });
        const user = await getAuthUser(req);
        if (!user) {
            return res.status(401).json({ valid: false, requiresLogin: true, message: 'Per usare un codice sconto devi accedere con un account registrato: ogni sconto vale una sola volta per utente.' });
        }
        if (parseConsultationGiftCode(code) && !isIssuableGiftCode(code)) {
            return res.json({ valid: false, message: `Il codice ${code} non è più valido: la consulenza gratuita copre al massimo ${MAX_FREE_CONSULTATION_HOURS} ore.` });
        }
        try {
            await assertDiscountAvailable(user, code);
        } catch (e) {
            return res.status(e.status || 400).json({ valid: false, message: e.message });
        }
        let resolved;
        try {
            resolved = await resolveStripeDiscount(code, Number.MAX_SAFE_INTEGER / 100);
        } catch (e) {
            return res.json({ valid: false, message: e.message });
        }
        const { promo, coupon } = resolved;
        if (coupon.percent_off) {
            return res.json({
                valid: true,
                coupon: { type: 'percentage', value: coupon.percent_off, stripeId: promo?.id || null, code },
                message: `Sconto del ${coupon.percent_off}% applicato! Vale una sola volta per il tuo account.`
            });
        }
        return res.json({
            valid: true,
            coupon: { type: 'fixed', value: (coupon.amount_off || 0) / 100, stripeId: promo?.id || null, code },
            message: `Sconto di ${((coupon.amount_off || 0) / 100).toFixed(2)}€ applicato! Vale una sola volta per il tuo account.`
        });
    } catch (error) {
        console.error('Validate coupon error:', error);
        res.status(500).json({ valid: false, message: 'Errore validazione coupon' });
    }
});

router.syncPerUserCouponMetadata = syncPerUserCouponMetadata;
router.validUntilToEpoch = validUntilToEpoch;
router.epochToRomeDate = epochToRomeDate;
router.finalizeOrder = finalizeOrder;
router.redeemDiscountForOrder = redeemDiscountForOrder;
router.releaseDiscountForOrder = releaseDiscountForOrder;
module.exports = router;
