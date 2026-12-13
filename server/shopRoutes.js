const express = require('express');
const router = express.Router();
const { Order, User, Product } = require('./db');
const Stripe = require('stripe');
const { verifyToken, isAdmin } = require('./authMiddleware');

// Initialize Stripe with secret key
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_live_placeholder');

// ============ STRIPE CHECKOUT ROUTES ============
const { sendOrderConfirmation, sendNewOrderAdminNotification } = require('./services/emailService');
const payPalService = require('./services/payPalService');
const { parseConsultationGiftCode, isIssuableGiftCode, MAX_FREE_CONSULTATION_HOURS, isConsultationItem, validateConsultationHours } = require('./utils/consultationGifts');

// Calendly: un tipo di evento "Consulenza 1 o 2 ore" con
// duration_options [60, 120] (il piano permette un solo tipo attivo).
// La durata va selezionata su Calendly in base alle ore del checkout.
const CALENDLY_LINKS = {
    1: 'https://calendly.com/mattiaghigo60/consulenza-1-o-2-ore',
    2: 'https://calendly.com/mattiaghigo60/consulenza-1-o-2-ore'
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
const defaultCalendlyUrlForOrder = (order) => {
    const item = (order?.items || []).find(
        (entry) => (entry.options && entry.options.ore) || /consulenza/i.test(entry.name || '')
    );
    const hours = Number(item?.options?.ore) || Number(item?.quantity) || 1;
    return CALENDLY_LINKS[Math.min(2, Math.max(1, hours))];
};

// Prezzi autorevoli dal DB: se l'admin cambia un prezzo, checkout e PayPal
// usano quello nuovo anche con carrelli vecchi; il client non puo abbassarlo.
// Prodotti non in DB (fallback storico) restano col prezzo del carrello.
async function resolveCatalogItems(items) {
    if (!Array.isArray(items)) return items;
    const ids = items.map(i => i.productId || i.id || i._id).filter(Boolean);
    if (!ids.length) return items;
    let catalog = [];
    try { catalog = await Product.find({ id: { $in: ids }, isActive: true }); } catch (e) { return items; }
    const byId = Object.fromEntries(catalog.map(p => [p.id, p]));
    return items.map(item => {
        const p = byId[item.productId || item.id || item._id];
        if (!p) return item;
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
// Finalizza un ordine pagato: conferma al cliente + notifica all'admin.
// Punto unico di finalizzazione (webhook Stripe, verify-session, capture
// PayPal, ordini gratuiti a 0 euro): si attiva solo con status 'completed',
// mai per carrelli abbandonati o sessioni non pagate. I due invii hanno
// flag separati (emailSent / adminEmailSent): se uno fallisce, l'altro non
// viene rimandato e il fallito viene riprovato alla prossima finalizzazione.
const finalizeOrder = async (order) => {
    if (order.status !== 'completed') return;
    let changed = false;
    if (!order.emailSent) {
        console.log(`Sending confirmation email for order ${order.orderNumber}`);
        const result = await sendOrderConfirmation(order);
        if (result.success) {
            order.emailSent = true;
            changed = true;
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

        // SCONTO30 (30€, codice creato da Mattia per il sito) NON vale per le
        // consulenze: resta valido solo per il sito / gli altri prodotti.
        // Il coupon Stripe non si può restringere a posteriori (l'update
        // permette solo nome/metadata) e applies_to non funzionerebbe con i
        // line item ad hoc, quindi l'esclusione è applicata qui.
        if (upperCode === 'SCONTO30' && items.some(isConsultationItem)) {
            return res.status(400).json({ error: 'Il codice SCONTO30 vale solo per il sito e non per le consulenze. Per la consulenza gratuita usa il codice che hai ricevuto via email.' });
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
        const total = Math.max(0, subtotal - (discountAmount || 0));

        // Create pending order in database
        const order = await Order.create({
            orderNumber,
            userId: userId || null,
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
            discount: discountAmount || 0,
            total,
            couponCode: couponCode || null,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes to pay
            metadata: {
                stripeCustomerEmail: billingInfo.email
            }
        });

        // Get or create Stripe Customer
        const stripeCustomerId = await getOrCreateStripeCustomer(userId, billingInfo);

        // Create Stripe checkout session
        const session = await stripe.checkout.sessions.create({
            ...(discountAmount >= subtotal ? {} : {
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
            success_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.vercel.app'}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order_id=${order._id}`,
            cancel_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.vercel.app'}/checkout/cancel?order_id=${order._id}`,
            ...(stripeCustomerId ? { customer: stripeCustomerId } : { customer_email: billingInfo.email }),
            metadata: {
                orderId: order._id.toString(),
                orderNumber: orderNumber
            },
            billing_address_collection: 'required',
            ...(stripePromotionCode ? {
                discounts: [{ promotion_code: stripePromotionCode }]
            } : couponCode ? {
                discounts: [{ coupon: couponCode }]
            } : {
                allow_promotion_codes: true
            })
        });

        res.json({
            sessionId: session.id,
            url: session.url,
            orderId: order._id
        });
    } catch (error) {
        console.error('Stripe checkout session error:', error);
        res.status(500).json({ error: 'Errore creazione sessione pagamento: ' + error.message });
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

        const item = items[0];
        const periodDays = billingPeriod === 'year' ? 365 : 30;

        // Generate order number
        const orderNumber = 'SUB-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        const subtotal = item.price;
        const total = Math.max(0, subtotal - (discount || 0));

        // Create pending subscription order in database
        const order = await Order.create({
            orderNumber,
            userId: userId || null,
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
            discount: discount || 0,
            total,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
            metadata: {
                stripeCustomerEmail: billingInfo.email,
                billingPeriod: billingPeriod
            }
        });

        // Get or create Stripe Customer
        const stripeCustomerId = await getOrCreateStripeCustomer(userId, billingInfo);

        // In production, you would create Stripe products and prices first
        // For now, we create a checkout session with custom data
        const session = await stripe.checkout.sessions.create({
            ...(discount >= subtotal ? {} : { payment_method_types: ['card'] }),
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
            success_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.vercel.app'}/checkout/success?session_id={CHECKOUT_SESSION_ID}&order_id=${order._id}`,
            cancel_url: `${process.env.APP_URL || 'https://matty47ghigo-studios.vercel.app'}/checkout/cancel?order_id=${order._id}`,
            ...(stripeCustomerId ? { customer: stripeCustomerId } : { customer_email: billingInfo.email }),
            metadata: {
                orderId: order._id.toString(),
                orderNumber: orderNumber,
                billingPeriod: billingPeriod
            },
            billing_address_collection: 'required',
            ...(stripePromotionCode ? {
                discounts: [{ promotion_code: stripePromotionCode }]
            } : couponCode ? {
                discounts: [{ coupon: couponCode }]
            } : {
                allow_promotion_codes: true
            })
        });

        res.json({
            sessionId: session.id,
            url: session.url,
            orderId: order._id
        });
    } catch (error) {
        console.error('Stripe subscription session error:', error);
        res.status(500).json({ error: 'Errore creazione sessione sottoscrizione: ' + error.message });
    }
});

// ============ PAYPAL CHECKOUT ROUTES ============

// Create PayPal Order
router.post('/paypal/create-order', async (req, res) => {
    try {
        const receiptEmailError = normalizeReceiptEmail(req.body); if (receiptEmailError) return res.status(400).json({ error: receiptEmailError });
        const { items, billingInfo, userId, discount: discountAmount } = req.body;

        if (!items || items.length === 0) {
            return res.status(400).json({ error: 'Il carrello è vuoto' });
        }

        // Consulenze a ore: solo da 1 a 2 ore per ciascuna consulenza.
        const consultationHoursError = validateConsultationHours(items);
        if (consultationHoursError) {
            return res.status(400).json({ error: consultationHoursError });
        }

        const catalogItems = await resolveCatalogItems(items);
        const subtotal = catalogItems.reduce((sum, i) => sum + (i.price * (i.quantity || 1)), 0);
        const total = Math.max(0, subtotal - (discountAmount || 0));

        // Generate order number
        const orderNumber = 'ORD-PY-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

        // Create pending order in database
        const order = await Order.create({
            orderNumber,
            userId: userId || null,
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
            discount: discountAmount || 0,
            total,
            status: 'pending',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000)
        });

        if (total > 0) {
            const paypalOrder = await payPalService.createOrder(total);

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
        res.status(500).json({ error: 'Errore creazione ordine PayPal: ' + error.message });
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
                await finalizeOrder(order);
            }

            res.json(captureData);
        } else {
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
                // Send confirmation email if not already sent
                console.log(`Finalizing order ${order.orderNumber} via success page verification`);
                await finalizeOrder(order);
            }
        }

        // Articoli dell'ordine: servono alla pagina di conferma per calcolare
        // le ore di consulenza acquistate (options.ore / quantity) e quindi
        // quale pulsante Calendly mostrare (1 ora o 2 ore; l'evento
        // Calendly unico ha duration_options 60/120).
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

            if (orderId) {
                const order = await Order.findByIdAndUpdate(orderId, {
                    status: 'completed',
                    paymentId: session.payment_intent || session.subscription,
                    completedAt: new Date()
                }, { new: true });

                if (order) {
                    console.log(`Order ${order.orderNumber} marked as completed (Event: ${event.type})`);
                    await finalizeOrder(order);
                }
            }
            break;

        case 'checkout.session.async_payment_failed':
            const failedSession = event.data.object;
            const failedOrderId = failedSession.metadata?.orderId;
            if (failedOrderId) {
                console.log(`Async payment failed for order ${failedOrderId}`);
                // Optional: validare e inviare email di fallimento
                await Order.findByIdAndUpdate(failedOrderId, {
                    status: 'cancelled', // o 'payment_failed'
                    notes: 'Bank transfer failed'
                });
            }
            break;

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

        case 'invoice.payment_succeeded':
            const invoice = event.data.object;
            console.log('Invoice paid:', invoice.id);
            break;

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
        const computedSubtotal = items.reduce((sum, i) => sum + ((i.price || 0) * (i.quantity || 1)), 0);
        const effectiveSubtotal = typeof subtotal === 'number' ? subtotal : computedSubtotal;
        const effectiveDiscount = discount || 0;
        const effectiveTotal = Math.max(0, effectiveSubtotal - effectiveDiscount);

        const order = await Order.create({
            orderNumber,
            userId: userId || null,
            items: items.map(item => ({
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
            couponCode: couponCode || null,
            status: 'pending',
            expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) // 5 days to pay
        });

        // If userId provided, update user info
        if (userId) {
            await User.findByIdAndUpdate(userId, {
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
        res.status(500).json({ message: 'Errore creazione ordine: ' + error.message });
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
        const itemsSubtotal = Array.isArray(items) ? items.reduce((sum, i) => sum + ((i && i.price ? i.price : 0) * (i && i.quantity ? i.quantity : 1)), 0) : 0;
        const effectiveDiscount = discount || 0;
        const effectiveSubtotal = itemsSubtotal > 0 ? itemsSubtotal : (typeof total === 'number' ? total + effectiveDiscount : 0);
        const effectiveTotal = Math.max(0, effectiveSubtotal - effectiveDiscount);

        const order = await Order.create({
            orderNumber,
            userId: userId || null,
            items,
            total: effectiveTotal,
            billingInfo: billing,
            receiptEmail: req.body.receiptEmail || billing?.receiptEmail || billing?.email,
            paymentMethod: 'pending',
            subtotal: effectiveSubtotal,
            discount: effectiveDiscount,
            status: 'pending',
            couponCode: couponCode || null,
            expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
        });

        // If userId provided, update user info
        if (userId) {
            await User.findByIdAndUpdate(userId, {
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
        res.status(500).json({ message: 'Errore creazione ordine' });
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
router.patch('/orders/:id/status', verifyToken, isAdmin, async (req, res) => {
    try {
        const { status } = req.body;

        const order = await Order.findByIdAndUpdate(
            req.params.id,
            { status },
            { new: true }
        );

        res.json(order);
    } catch (error) {
        console.error('Update order status error:', error);
        res.status(500).json({ message: 'Errore aggiornamento ordine' });
    }
});

// Salva la prenotazione Calendly di un ordine (admin).
// Il server non ha un token Calendly: la prenotazione va verificata in Calendly
// (evento + invitato + link Google Meet) e registrata qui dall'admin.
// Il link Meet si trova nell'evento Calendly (location.join_url) e
// nell'email di conferma Calendly; nome/email invitato da /invitees.
router.patch('/orders/:id/booking', verifyToken, isAdmin, async (req, res) => {
    try {
        const { calendlyUrl, calendlyEventUri, meetUrl, inviteeName, inviteeEmail, startTime, endTime, status, slotsBooked } = req.body || {};

        const existingOrder = await Order.findById(req.params.id);
        if (!existingOrder) return res.status(404).json({ message: 'Ordine non trovato' });

        const booking = {
            calendlyUrl: calendlyUrl && !calendlyUrl.includes('/30min')
                && !calendlyUrl.includes('/consulenza-1-ora')
                && !calendlyUrl.includes('/consulenza-2-ore')
                ? calendlyUrl
                : defaultCalendlyUrlForOrder(existingOrder),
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
router.get('/admin/orders', verifyToken, isAdmin, async (req, res) => {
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
    if (id === 'SCONTO30') {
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

// Get all coupons (admin)
router.get('/admin/coupons', verifyToken, isAdmin, async (req, res) => {
    try {
        const stripeCoupons = await stripe.coupons.list({ limit: 100 });
        res.json({ coupons: stripeCoupons.data.map((c) => ({ ...c, display: couponDisplayInfo(c) })) });
    } catch (error) {
        console.error('Get coupons error:', error);
        // Return empty list if Stripe is not configured
        res.json({ coupons: [], error: 'Stripe non configurato' });
    }
});

// Create coupon (admin)
router.post('/admin/coupons/create', verifyToken, isAdmin, async (req, res) => {
    try {
        const {
            code,
            type,
            value,
            duration,
            maxRedemptions,
            minAmount,
            currency
        } = req.body;

        // Build Stripe coupon data
        const couponData = {
            duration: duration === 'once' ? 'once' : duration === 'repeating' ? 'repeating' : 'forever',
            max_redemptions: maxRedemptions || undefined,
        };

        // Set either percentage or fixed amount off
        if (type === 'percentage') {
            couponData.percent_off = value;
        } else {
            couponData.amount_off = Math.round(value * 100); // Convert to cents
            couponData.currency = currency || 'eur';
        }

        // For repeating duration, default to 3 months
        if (duration === 'repeating') {
            couponData.duration_in_months = 3;
        }

        // Create the coupon in Stripe
        try {
            // Using the code as the ID so it's user-friendly
            couponData.id = code.toUpperCase();

            const stripeCoupon = await stripe.coupons.create(couponData);

            // Create promotion code for the coupon
            const promotionCode = await stripe.promotionCodes.create({
                coupon: stripeCoupon.id,
                code: code.toUpperCase(),
                max_redemptions: maxRedemptions || undefined,
            });

            res.json({
                success: true,
                message: 'Coupon creato con successo su Stripe',
                coupon: {
                    id: stripeCoupon.id,
                    code: code.toUpperCase(),
                    promotion_code_id: promotionCode.id,
                    percent_off: stripeCoupon.percent_off,
                    amount_off: stripeCoupon.amount_off,
                    currency: stripeCoupon.currency,
                    max_redemptions: stripeCoupon.max_redemptions,
                    times_redeemed: stripeCoupon.times_redeemed,
                    created: stripeCoupon.created
                }
            });
        } catch (stripeError) {
            console.error('Stripe coupon creation error:', stripeError);
            res.status(500).json({
                error: 'Errore Stripe: ' + stripeError.message
            });
        }
    } catch (error) {
        console.error('Create coupon error:', error);
        res.status(500).json({ message: 'Errore creazione coupon' });
    }
});

// Delete coupon (admin)
router.delete('/admin/coupons/:id', verifyToken, isAdmin, async (req, res) => {
    try {
        const couponId = req.params.id;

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

// Validate coupon (for checkout)
router.post('/coupons/validate', async (req, res) => {
    try {
        const { code } = req.body;

        if (!code) {
            return res.json({ valid: false, message: 'Codice non inserito' });
        }

        // Tetto 2 ore: i codici consulenza gratuita 3-8H non sono più validi
        // e vanno rifiutati qui, prima ancora della verifica su Stripe (i
        // coupon 3-8H sono stati cancellati da Stripe il 10/12/2026 e i loro
        // promotion code sono disattivati in automatico).
        const upperValidateCode = code.toUpperCase();
        if (parseConsultationGiftCode(upperValidateCode) && !isIssuableGiftCode(upperValidateCode)) {
            return res.json({ valid: false, message: `Il codice ${upperValidateCode} non è più valido: la consulenza gratuita copre al massimo ${MAX_FREE_CONSULTATION_HOURS} ore.` });
        }

        // First check Stripe for the coupon code
        try {
            // Search for promotion codes
            const promotionCodes = await stripe.promotionCodes.list({
                code: code.toUpperCase(),
                active: true,
                expand: ['data.coupon']
            });

            if (promotionCodes.data.length > 0) {
                const promoCode = promotionCodes.data[0];
                const coupon = promoCode.coupon;

                if (coupon.percent_off) {
                    return res.json({
                        valid: true,
                        coupon: {
                            type: 'percentage',
                            value: coupon.percent_off,
                            stripeId: promoCode.id,
                            code: promoCode.code
                        },
                        message: `Sconto del ${coupon.percent_off}% applicato!`
                    });
                } else if (coupon.amount_off) {
                    return res.json({
                        valid: true,
                        coupon: {
                            type: 'fixed',
                            value: coupon.amount_off / 100,
                            stripeId: promoCode.id,
                            code: promoCode.code
                        },
                        message: `Sconto di ${(coupon.amount_off / 100).toFixed(2)}€ applicato!`
                    });
                }
            }
        } catch (stripeError) {
            console.log('Stripe coupon lookup failed:', stripeError.message);
        }

        // No fallback - only valid Stripe coupons are accepted
        res.json({ valid: false, message: 'Codice sconto non valido o scaduto' });
    } catch (error) {
        console.error('Validate coupon error:', error);
        res.status(500).json({ message: 'Errore validazione coupon' });
    }
});

module.exports = router;
