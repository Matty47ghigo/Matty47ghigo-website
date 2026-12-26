// Genera il PDF della fattura PayPal da allegare all'email al cliente,
// come avviene per Stripe. Nessuna dipendenza esterna: PDF minimo con
// font Helvetica standard. I dati sono quelli dell'ordine gia' pagato;
// il link alla fattura PayPal resta nell'email come riferimento.

const toWinAnsi = (value) => String(value ?? '')
    .replace(/€/g, 'EUR')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/–|—/g, '-')
    .replace(/[^\x00-\xFF]/g, '');

const escapePdfText = (value) => toWinAnsi(value)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

const money = (value) => `EUR ${Number(value || 0).toFixed(2).replace('.', ',')}`;

const buildInvoiceLines = (order) => {
    const billing = order.billingInfo || {};
    const customerName = [billing.firstName, billing.lastName].filter(Boolean).join(' ')
        || billing.fullName || billing.company || 'Cliente';
    const date = new Date(order.completedAt || order.createdAt || Date.now())
        .toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' });
    const lines = [
        { text: 'Matty47ghigo Studios', size: 20, bold: true },
        { text: 'business.matty47ghigo@gmail.com - matty47ghigo-studios.it', size: 10 },
        { text: '', size: 12 },
        { text: 'FATTURA GIÀ PAGATA TRAMITE PAYPAL', size: 14, bold: true },
        { text: `Numero fattura: ${order.paypalInvoiceNumber || order.orderNumber || ''}`, size: 11 },
        { text: `Ordine: ${order.orderNumber || ''}`, size: 11 },
        { text: `Data: ${date}`, size: 11 },
        { text: '', size: 12 },
        { text: 'Cliente', size: 12, bold: true },
        { text: customerName, size: 11 },
    ];
    if (billing.company && billing.company !== customerName) lines.push({ text: billing.company, size: 11 });
    const address = [billing.address, billing.city, billing.postalCode, billing.country].filter(Boolean).join(', ');
    if (address) lines.push({ text: address, size: 11 });
    const email = order.receiptEmail || billing.receiptEmail || billing.email;
    if (email) lines.push({ text: email, size: 11 });
    if (billing.vatId || billing.taxId) lines.push({ text: `P.IVA/CF: ${billing.vatId || billing.taxId}`, size: 11 });
    lines.push({ text: '', size: 12 }, { text: 'Articoli', size: 12, bold: true });
    for (const item of order.items || []) {
        const qty = item.quantity || 1;
        const hours = item.options && item.options.ore ? ` (${item.options.ore} ore)` : '';
        lines.push({ text: `${item.name || 'Servizio'}${hours} x ${qty} - ${money((item.price || 0) * qty)}`, size: 11 });
    }
    lines.push({ text: '', size: 12 });
    lines.push({ text: `Subtotale: ${money(order.subtotal)}`, size: 11 });
    if (Number(order.discount) > 0) {
        lines.push({ text: `Sconto${order.couponCode ? ` (${order.couponCode})` : ''}: -${money(order.discount)}`, size: 11 });
    }
    lines.push({ text: `TOTALE PAGATO: ${money(order.total)}`, size: 13, bold: true });
    lines.push({ text: '', size: 12 });
    lines.push({ text: 'Pagamento già effettuato tramite PayPal. Non è richiesto nessun altro pagamento.', size: 11 });
    if (order.paypalInvoiceId) lines.push({ text: `ID fattura PayPal: ${order.paypalInvoiceId}`, size: 10 });
    if (order.paypalInvoiceUrl) lines.push({ text: `Fattura PayPal online: ${order.paypalInvoiceUrl}`, size: 9 });
    return lines;
};

const buildPayPalInvoicePdf = (order) => {
    const lines = buildInvoiceLines(order);
    let y = 800;
    const content = lines.map((line) => {
        const font = line.bold ? 'F2' : 'F1';
        const row = `BT /${font} ${line.size} Tf 50 ${y} Td (${escapePdfText(line.text)}) Tj ET`;
        y -= line.size + 7;
        return row;
    }).join('\n');

    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
        `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    ];

    let pdf = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((object, index) => {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
        pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return Buffer.from(pdf, 'latin1');
};

const buildPayPalInvoicePdfAttachment = (order) => {
    if (!order || order.paymentMethod !== 'paypal' || !(Number(order.total) > 0)) return null;
    const label = String(order.paypalInvoiceNumber || order.orderNumber || 'ordine')
        .replace(/[^A-Za-z0-9._-]+/g, '-');
    return {
        filename: `fattura-paypal-${label}.pdf`,
        content: buildPayPalInvoicePdf(order),
        contentType: 'application/pdf',
    };
};

module.exports = { buildPayPalInvoicePdf, buildPayPalInvoicePdfAttachment, buildInvoiceLines };
