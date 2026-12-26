const nodemailer = require('nodemailer');
const { buildPayPalInvoicePdfAttachment } = require('./invoicePdfService');

const emailPass = (process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || '').replace(/\s+/g, '');

// Cal.com: un tipo di evento "Consulenza 1 o 2 ore" con
// duration_options [60, 120] (il piano permette un solo tipo attivo).
// Il pulsante dipende dalle ore acquistate; su Cal.com va selezionata
// la durata corrispondente al checkout: 1 ora o 2 ore.
const CALENDLY_LINKS = {
    1: 'https://cal.com/matty47ghigo/consulenza-1-ora',
    2: 'https://cal.com/matty47ghigo/consulenza-2-ore'
};
// Un link per ciascuna consulenza acquistata, in base alle sue ore (1-2).
const getConsultationBookings = (items = []) => items
    .filter(item => (item.options && item.options.ore) || /consulenza/i.test(item.name || ''))
    .flatMap(item => {
        let remaining = Number(item.options && item.options.ore) || Number(item.quantity) || 0;
        const bookings = [];
        while (remaining > 0) {
            const hours = Math.min(2, remaining);
            bookings.push({ name: item.name || 'Consulenza', hours, url: CALENDLY_LINKS[hours] });
            remaining -= hours;
        }
        return bookings;
    });

// Scarica il PDF della fattura Stripe da allegare all'email al cliente.
// Solo URL Stripe, dimensione limitata e controllo magic bytes %PDF:
// se qualcosa non va restituisce null e l'email parte comunque con il link.
const downloadInvoicePdfAttachment = async (order) => {
    if (!order || !order.invoicePdfUrl) return null;
    const url = new URL(order.invoicePdfUrl);
    if (url.protocol !== 'https:' || !(url.hostname === 'stripe.com' || url.hostname.endsWith('.stripe.com'))) {
        throw new Error(`URL PDF fattura non Stripe: ${url.hostname}`);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
        if (!response.ok) throw new Error(`Download PDF fattura HTTP ${response.status}`);
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
            throw new Error(`PDF fattura dimensione non valida: ${buffer.length} byte`);
        }
        if (buffer.subarray(0, 4).toString('latin1') !== '%PDF') {
            throw new Error('Il file scaricato non e\' un PDF');
        }
        const label = String(order.invoiceNumber || order.orderNumber || 'ordine')
            .replace(/[^A-Za-z0-9._-]+/g, '-');
        return {
            filename: `fattura-${label}.pdf`,
            content: buffer,
            contentType: 'application/pdf'
        };
    } finally {
        clearTimeout(timeout);
    }
};

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER || 'business.matty47ghigo@gmail.com',
        pass: emailPass
    }
});

/**
 * Sends an order confirmation email to the customer.
 * @param {Object} order - The order document from MongoDB.
 */
const sendOrderConfirmation = async (order) => {
    const { items, total, billingInfo, orderNumber } = order;

    // Fattura Stripe in PDF allegata direttamente a questa email.
    let invoiceAttachment = null;
    try {
        invoiceAttachment = order.paymentMethod === 'paypal'
            ? buildPayPalInvoicePdfAttachment(order)
            : await downloadInvoicePdfAttachment(order);
    } catch (error) {
        console.error(`Invoice PDF attachment failed for order ${orderNumber}:`, error.message);
    }

    const itemsHtml = items.map(item => `
        <div style="padding: 10px 0; border-bottom: 1px solid #eee;">
            <p style="margin: 0; font-weight: bold;">${item.name} x ${item.quantity}</p>
            <p style="margin: 5px 0 0; color: #666; font-size: 14px;">€ ${item.price.toFixed(2)}</p>
        </div>
    `).join('');

    const consultationBookings = getConsultationBookings(items);
    const calendlyHtml = consultationBookings.length > 0 ? `
                    <div style="margin-top: 30px; padding: 20px; background-color: #eef7ff; border-radius: 8px; border-left: 4px solid #3a7bd5;">
                        <h3 style="margin: 0 0 10px; font-size: 16px; color: #333;">Prenota la tua consulenza</h3>
                        <p style="margin: 0 0 12px; font-size: 14px; color: #555; line-height: 1.6;">Prenota su Cal.com selezionando la durata acquistata al checkout (1 ora o 2 ore). L'incontro è in videochiamata su Google Meet.</p>
                        ${consultationBookings.map(booking => `<p style="margin: 8px 0;"><a href="${booking.url}" style="color: #3a7bd5; font-weight: bold; text-decoration: none;">Prenota ${booking.hours} ${booking.hours === 1 ? 'ora' : 'ore'}${consultationBookings.length > 1 ? ` — ${booking.name}` : ''} su Cal.com</a></p>`).join('')}
                    </div>` : '';

    const mailOptions = {
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: order.receiptEmail || billingInfo.receiptEmail || billingInfo.email,
        subject: `Conferma Ordine #${orderNumber} - Matty47ghigo Studios`,
        html: `
            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div style="background: linear-gradient(135deg, #00d2ff 0%, #3a7bd5 100%); padding: 30px; text-align: center; color: white;">
                    <h1 style="margin: 0; font-size: 24px;">Grazie per il tuo acquisto!</h1>
                    <p style="margin: 10px 0 0; opacity: 0.9;">Il tuo ordine #${orderNumber} è confermato.</p>
                </div>
                
                <div style="padding: 30px;">
                    <h2 style="font-size: 18px; color: #333; margin-top: 0;">Riepilogo Servizi</h2>
                    ${itemsHtml}
                    
                    <div style="padding: 20px 0; display: flex; justify-content: space-between; font-weight: bold; font-size: 18px; color: #333;">
                        <span>Totale:</span>
                        <span>€ ${total.toFixed(2)}</span>
                    </div>

                    ${calendlyHtml}

                    <div style="margin-top: 30px; padding: 20px; background-color: #f0fdf4; border-radius: 8px; border-left: 4px solid #22c55e;">
                        <h3 style="margin: 0 0 10px; font-size: 16px; color: #333;">Fattura</h3>
                        <p style="margin: 0; font-size: 14px; color: #555; line-height: 1.6;">${order.paymentMethod === 'paypal'
                            ? (order.paypalInvoiceUrl
                                ? `La fattura PayPal del tuo acquisto è <strong>allegata a questa email in PDF</strong>, già pagata, e puoi aprirla anche da qui: <a href="${order.paypalInvoiceUrl}" style="color: #16a34a; font-weight: bold; text-decoration: none;">Apri la fattura PayPal</a>. Non è richiesto nessun altro pagamento`
                                : 'La fattura PayPal del tuo acquisto è <strong>allegata a questa email in PDF</strong> ed è già pagata')
                            : `${invoiceAttachment ? 'La fattura Stripe del tuo acquisto è <strong>allegata a questa email in PDF</strong>' : 'La fattura Stripe del tuo acquisto ti viene inviata via email in PDF all\'indirizzo usato al checkout'}${order.invoiceUrl ? ` e puoi aprirla anche da qui: <a href="${order.invoiceUrl}" style="color: #16a34a; font-weight: bold; text-decoration: none;">Apri la fattura</a>` : ''}`}.</p>
                    </div>

                    <div style="margin-top: 30px; padding: 20px; background-color: #f8f9fa; border-radius: 8px; border-left: 4px solid #00d2ff;">
                        <h3 style="margin: 0 0 10px; font-size: 16px; color: #333;">Prossimi Passaggi:</h3>
                        <p style="margin: 0; font-size: 14px; color: #555; line-height: 1.6;">
                            Per iniziare a lavorare sul tuo progetto, ti chiediamo gentilmente di <strong>aprire un ticket di assistenza</strong> nella tua <a href="${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/dashboard/support" style="color: #3a7bd5; text-decoration: none;">dashboard personale</a> per spiegarci i dettagli e le tue esigenze.
                        </p>
                    </div>

                    <div style="margin-top: 24px; padding: 16px 20px; background-color: #fffbeb; border-radius: 8px; border-left: 4px solid #f59e0b;"><p style="margin: 0; font-size: 14px; color: #92400e; line-height: 1.6;"><strong>Controlla Spam e Promozioni:</strong> le nostre email partono da un mittente Gmail/Google, non da un dominio ufficiale, quindi potrebbero finire in Spam o Promozioni. Controlla sempre anche quelle cartelle e, se trovi una nostra email lì, segna «Non è spam» così le prossime arriveranno in posta in arrivo.</p></div>

                    <div style="margin-top: 30px; text-align: center;">
                        <a href="${process.env.APP_URL || 'https://matty47ghigo-studios.it'}/dashboard/orders" style="background-color: #333; color: white; padding: 12px 25px; border-radius: 50px; text-decoration: none; font-weight: bold; display: inline-block;">Visualizza Ordine</a>
                    </div>
                </div>
                
                <div style="padding: 20px; text-align: center; color: #999; font-size: 12px; border-top: 1px solid #eee;">
                    &copy; ${new Date().getFullYear()} Matty47ghigo Studios. Tutti i diritti riservati.
                </div>
            </div>
        `,
        ...(invoiceAttachment ? { attachments: [invoiceAttachment] } : {})
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`Confirmation email sent for order ${orderNumber}${invoiceAttachment ? ' with invoice PDF attached' : ''}`);
        return { success: true, invoiceAttached: Boolean(invoiceAttachment), paypalInvoiceLinked: Boolean(order.paypalInvoiceUrl) };
    } catch (error) {
        console.error('Email sending failed:', error);
        return { success: false, error: error.message };
    }
};


// Indirizzo admin che riceve le notifiche di nuovo ordine.
// Sovrascrivibile con ADMIN_EMAIL in ambiente; default: mail principale di Mattia.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'mattiaghigo60@gmail.com';

// Escape minimo per i dati inseriti dal cliente (nome, email, nomi articolo).
const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Notifica all'admin (Mattia) di un nuovo ordine pagato.
 * Si invia solo da finalizeOrder, quindi solo per ordini con status
 * 'completed' (pagati o gratuiti a 0 euro): mai per carrelli abbandonati
 * o sessioni di checkout non pagate.
 * @param {Object} order - The order document from MongoDB.
 */
const sendNewOrderAdminNotification = async (order) => {
    const { items = [], total = 0, subtotal = 0, discount = 0, couponCode, billingInfo = {}, orderNumber, paymentMethod, completedAt, createdAt } = order;
    const customerName = [billingInfo.firstName, billingInfo.lastName].filter(Boolean).join(' ')
        || billingInfo.fullName || 'Cliente';
    const orderDate = new Date(completedAt || createdAt || Date.now());
    const orderDateLabel = orderDate.toLocaleString('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const appUrl = process.env.APP_URL || 'https://matty47ghigo-studios.it';

    const itemsHtml = items.map(item => {
        const options = item.options && Object.keys(item.options).length > 0
            ? Object.entries(item.options).map(([k, v]) => `${k}: ${v}`).join(', ')
            : '';
        // Per le consulenze la quantità = ore acquistate (1-2 per consulenza).
        const hoursNote = item.options && item.options.ore ? ` (${item.options.ore} ore)` : '';
        return `
        <tr>
            <td style="padding: 10px 8px; border-bottom: 1px solid #eee;">${escapeHtml(item.name)}${escapeHtml(hoursNote)}${options ? `<br><span style="color: #666; font-size: 13px;">${escapeHtml(options)}</span>` : ''}</td>
            <td style="padding: 10px 8px; border-bottom: 1px solid #eee; text-align: center;">${item.quantity || 1}</td>
            <td style="padding: 10px 8px; border-bottom: 1px solid #eee; text-align: right;">€ ${(item.price || 0).toFixed(2)}</td>
            <td style="padding: 10px 8px; border-bottom: 1px solid #eee; text-align: right;">€ ${((item.price || 0) * (item.quantity || 1)).toFixed(2)}</td>
        </tr>`;
    }).join('');

    const consultationBookings = getConsultationBookings(items);
    const calendlyHtml = consultationBookings.length > 0 ? `
                    <p style="margin: 16px 0 4px; color: #333;"><strong>Cal.com atteso (in base alle ore acquistate):</strong></p>
                    ${consultationBookings.map(booking => `<p style="margin: 4px 0;"><a href="${booking.url}" style="color: #3a7bd5;">${booking.name} — ${booking.hours} ${booking.hours === 1 ? 'ora' : 'ore'}</a></p>`).join('')}` : '';

    const mailOptions = {
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: ADMIN_EMAIL,
        subject: `🛒 NUOVO ORDINE #${orderNumber} - € ${(total || 0).toFixed(2)} - Matty47ghigo Studios`,
        html: `
            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div style="background: #050505; padding: 30px; text-align: center; border-bottom: 4px solid #00e5ff;">
                    <h1 style="color: #ffffff; margin: 0; font-size: 24px;">🛒 Nuovo ordine ricevuto!</h1>
                    <p style="margin: 10px 0 0; color: #00e5ff; font-size: 16px;">Ordine #${escapeHtml(orderNumber)} &bull; ${escapeHtml(orderDateLabel)}</p>
                </div>
                <div style="padding: 30px;">
                    <h2 style="font-size: 18px; color: #333; margin-top: 0;">Cliente</h2>
                    <p style="margin: 4px 0; color: #333;"><strong>${escapeHtml(customerName)}</strong></p>
                    <p style="margin: 4px 0; color: #555;">Email: ${escapeHtml(billingInfo.email || '')}</p>
                    <p style="margin: 4px 0; color: #555;">Email resoconto/ricevuta: ${escapeHtml(order.receiptEmail || billingInfo.receiptEmail || billingInfo.email || '')}</p>
                    ${billingInfo.phone ? `<p style="margin: 4px 0; color: #555;">Telefono: ${escapeHtml(billingInfo.phone)}</p>` : ''}
                    <p style="margin: 4px 0; color: #555;">Pagamento: ${escapeHtml(paymentMethod || 'non indicato')}</p>

                    <h2 style="font-size: 18px; color: #333; margin-top: 28px;">Articoli</h2>
                    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                        <thead>
                            <tr style="text-align: left; color: #666;">
                                <th style="padding: 8px; border-bottom: 2px solid #eee;">Articolo</th>
                                <th style="padding: 8px; border-bottom: 2px solid #eee; text-align: center;">Qt&agrave;</th>
                                <th style="padding: 8px; border-bottom: 2px solid #eee; text-align: right;">Prezzo</th>
                                <th style="padding: 8px; border-bottom: 2px solid #eee; text-align: right;">Totale</th>
                            </tr>
                        </thead>
                        <tbody>${itemsHtml}</tbody>
                    </table>

                    <div style="margin-top: 20px; font-size: 15px; color: #333;">
                        <p style="margin: 4px 0; display: flex; justify-content: space-between;"><span>Subtotale:</span><span>€ ${(subtotal || 0).toFixed(2)}</span></p>
                        ${(discount || 0) > 0 ? `<p style="margin: 4px 0; display: flex; justify-content: space-between;"><span>Sconto${couponCode ? ` (codice ${escapeHtml(couponCode)})` : ''}:</span><span>- € ${(discount || 0).toFixed(2)}</span></p>` : (couponCode ? `<p style="margin: 4px 0;">Codice sconto usato: <strong>${escapeHtml(couponCode)}</strong></p>` : '')}
                        <p style="margin: 12px 0 0; display: flex; justify-content: space-between; font-weight: bold; font-size: 18px;"><span>Totale pagato:</span><span>€ ${(total || 0).toFixed(2)}</span></p>
                    </div>

                    ${calendlyHtml}

                    <div style="margin-top: 30px; text-align: center;">
                        <a href="${appUrl}/dashboard/admin-orders" style="background-color: #050505; color: white; padding: 12px 25px; border-radius: 50px; text-decoration: none; font-weight: bold; display: inline-block;">Vedi l'ordine in dashboard</a>
                    </div>
                </div>
                <div style="padding: 20px; text-align: center; color: #999; font-size: 12px; border-top: 1px solid #eee;">
                    Notifica automatica nuovo ordine &bull; Matty47ghigo Studios
                </div>
            </div>
        `
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`New-order admin notification sent for order ${orderNumber} to ${ADMIN_EMAIL}`);
        return { success: true };
    } catch (error) {
        console.error('Admin notification email sending failed:', error);
        return { success: false, error: error.message };
    }
};

/**
 * Invia al cliente la fattura Stripe in PDF come allegato email.
 * Usata quando la fattura diventa disponibile dopo la conferma ordine
 * (webhook invoice.paid) e per i rinnovi degli abbonamenti.
 * @param {Object} order - The order document from MongoDB.
 */
const sendInvoicePdfEmail = async (order) => {
    const billingInfo = order.billingInfo || {};
    const to = order.receiptEmail || billingInfo.receiptEmail || billingInfo.email;
    if (!to) return { success: false, error: 'Email cliente mancante' };
    let invoiceAttachment;
    try {
        invoiceAttachment = await downloadInvoicePdfAttachment(order);
    } catch (error) {
        console.error(`Invoice PDF download failed for order ${order.orderNumber}:`, error.message);
        return { success: false, error: error.message };
    }
    if (!invoiceAttachment) return { success: false, error: 'PDF fattura non disponibile' };

    const invoiceLabel = order.invoiceNumber ? ` ${order.invoiceNumber}` : '';
    const mailOptions = {
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to,
        subject: `Fattura${invoiceLabel} - Ordine #${order.orderNumber} - Matty47ghigo Studios`,
        html: `
            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div style="background: linear-gradient(135deg, #00d2ff 0%, #3a7bd5 100%); padding: 30px; text-align: center; color: white;">
                    <h1 style="margin: 0; font-size: 24px;">La tua fattura</h1>
                    <p style="margin: 10px 0 0; opacity: 0.9;">Ordine #${order.orderNumber} - Matty47ghigo Studios</p>
                </div>
                <div style="padding: 30px;">
                    <p style="margin: 0; font-size: 14px; color: #555; line-height: 1.6;">
                        In allegato trovi la fattura Stripe${invoiceLabel} del tuo acquisto, già in PDF.
                        ${order.invoiceUrl ? `Puoi aprirla anche da qui: <a href="${order.invoiceUrl}" style="color: #16a34a; font-weight: bold; text-decoration: none;">Apri la fattura</a>.` : ''}
                    </p>
                    <p style="margin: 16px 0 0; font-size: 14px; color: #555; line-height: 1.6;">Grazie per il tuo acquisto!</p>
                </div>
                <div style="padding: 20px; text-align: center; color: #999; font-size: 12px; border-top: 1px solid #eee;">
                    &copy; ${new Date().getFullYear()} Matty47ghigo Studios. Tutti i diritti riservati.
                </div>
            </div>
        `,
        attachments: [invoiceAttachment]
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`Invoice PDF email sent for order ${order.orderNumber}`);
        return { success: true, invoiceAttached: true };
    } catch (error) {
        console.error('Invoice PDF email sending failed:', error);
        return { success: false, error: error.message };
    }
};

/**
 * Invia al cliente il link alla fattura PayPal gia' pagata.
 * Usata quando la fattura PayPal viene creata dopo la conferma ordine
 * (primo tentativo fallito e retry riuscito): niente doppioni, il flag
 * paypalInvoiceEmailedId e' gestito da chi chiama.
 */
const sendPayPalInvoiceEmail = async (order) => {
    const billingInfo = order.billingInfo || {};
    const to = order.receiptEmail || billingInfo.receiptEmail || billingInfo.email;
    if (!to) return { success: false, error: 'Email cliente mancante' };
    if (!order.paypalInvoiceUrl) return { success: false, error: 'Link fattura PayPal non disponibile' };

    const mailOptions = {
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to,
        subject: `Fattura PayPal - Ordine #${order.orderNumber} - Matty47ghigo Studios`,
        html: `
            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div style="background: linear-gradient(135deg, #00d2ff 0%, #3a7bd5 100%); padding: 30px; text-align: center; color: white;">
                    <h1 style="margin: 0; font-size: 24px;">La tua fattura PayPal</h1>
                    <p style="margin: 10px 0 0; opacity: 0.9;">Ordine #${order.orderNumber} - Matty47ghigo Studios</p>
                </div>
                <div style="padding: 30px;">
                    <p style="margin: 0; font-size: 14px; color: #555; line-height: 1.6;">
                        La fattura PayPal del tuo acquisto è <strong>allegata a questa email in PDF</strong> ed è già pagata: puoi aprirla anche da qui:
                        <a href="${order.paypalInvoiceUrl}" style="color: #16a34a; font-weight: bold; text-decoration: none;">Apri la fattura PayPal</a>.
                        Non è richiesto nessun altro pagamento.
                    </p>
                    <p style="margin: 16px 0 0; font-size: 14px; color: #555; line-height: 1.6;">Grazie per il tuo acquisto!</p>
                </div>
                <div style="padding: 20px; text-align: center; color: #999; font-size: 12px; border-top: 1px solid #eee;">
                    &copy; ${new Date().getFullYear()} Matty47ghigo Studios. Tutti i diritti riservati.
                </div>
            </div>
        `,
        attachments: [buildPayPalInvoicePdfAttachment(order)].filter(Boolean)
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`PayPal invoice email sent for order ${order.orderNumber} with PDF attached`);
        return { success: true };
    } catch (error) {
        console.error('PayPal invoice email sending failed:', error);
        return { success: false, error: error.message };
    }
};

module.exports = { sendOrderConfirmation, sendInvoicePdfEmail, sendPayPalInvoiceEmail,
    sendNewOrderAdminNotification };
