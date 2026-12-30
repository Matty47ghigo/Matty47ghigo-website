const nodemailer = require('nodemailer');
require('dotenv').config();

const emailPass = (process.env.EMAIL_PASSWORD || process.env.EMAIL_PASS || '').replace(/\s+/g, '');

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER || 'business.matty47ghigo@gmail.com',
        pass: emailPass
    }
});

const APP_URL = process.env.APP_URL || 'https://matty47ghigo-studios.it';
const BUSINESS_EMAIL = 'business.matty47ghigo@gmail.com';
// Notifiche a Mattia (preventivi, candidature): mail principale,
// NON la business. La business resta mittente e casella da cui si
// importano le risposte email dei clienti preventivi.
const ADMIN_NOTIFICATION_EMAIL = process.env.ADMIN_EMAIL || 'mattiaghigo60@gmail.com';

// I dati inseriti dai visitatori (modulo preventivo) non devono mai
// finire grezzi nell'HTML delle email.
const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const textToHtml = (value) => escapeHtml(value).replace(/\n/g, '<br>');

const sendVerificationEmail = async (email, name, token) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
        <div style="background-color: #050505; padding: 30px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -1px;">Matty47ghigo Studios</h1>
        </div>
        <div style="padding: 40px; line-height: 1.6; color: #333333;">
            <h2 style="color: #050505; margin-top: 0;">Benvenuto, ${name}!</h2>
            <p>Grazie per esserti registrato su Matty47ghigo Studios. Per attivare il tuo account e iniziare a esplorare la tua dashboard, clicca sul pulsante qui sotto:</p>
            <div style="text-align: center; margin: 35px 0;">
                <a href="${APP_URL}/verify?token=${token}" style="display: inline-block; padding: 14px 30px; background-color: #00e5ff; color: #050505; text-decoration: none; border-radius: 50px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 15px rgba(0, 229, 255, 0.3);">Attiva Account</a>
            </div>
            <p style="font-size: 14px; color: #666;">Se il pulsante non funziona, copia e incolla questo link nel tuo browser:</p>
            <p style="font-size: 12px; word-break: break-all; color: #007BFF;">${APP_URL}/verify?token=${token}</p>
        </div>
        <div style="background-color: #f9f9f9; padding: 20px; text-align: center; font-size: 12px; color: #999; border-top: 1px solid #eeeeee;">
            © 2026 Matty47ghigo Studios. Tutti i diritti riservati.<br>
            Professional Web Development
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: 'Attiva il tuo account su Matty47ghigo Studios 🚀',
        html
    });
};

const sendTicketClosedEmail = async (email, name, ticketId) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff; box-shadow: 0 4px 24px rgba(0,0,0,0.04);">
        <div style="background: linear-gradient(135deg, #050505 0%, #1a1a1a 100%); padding: 40px 20px; text-align: center;">
            <div style="display: inline-block; padding: 8px 16px; background: rgba(0, 229, 255, 0.1); border-radius: 32px; color: #00e5ff; font-size: 12px; font-weight: 700; margin-bottom: 16px; text-transform: uppercase; letter-spacing: 1px;">Update Support</div>
            <h1 style="color: #ffffff; margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.5px;">Ticket Risolto 🏁</h1>
        </div>
        <div style="padding: 48px 40px; color: #1e293b;">
            <p style="font-size: 16px; line-height: 1.6;">Ciao <b>${name}</b>, il tuo ticket di assistenza è stato chiuso con successo dall'amministratore.</p>
            <div style="margin: 32px 0; padding: 24px; background-color: #f8fafc; border-radius: 12px; border: 1px solid #f1f5f9; text-align: center;">
                <p style="margin: 0 0 16px 0; font-weight: 700; color: #0f172a; font-size: 18px;">Come è stata la tua esperienza?</p>
                <div style="display: flex; justify-content: center; gap: 8px; margin-bottom: 20px;">
                    <a href="${APP_URL}/feedback?ticketId=${ticketId}&rating=1" style="text-decoration: none; font-size: 32px;">⭐</a>
                    <a href="${APP_URL}/feedback?ticketId=${ticketId}&rating=2" style="text-decoration: none; font-size: 32px;">⭐</a>
                    <a href="${APP_URL}/feedback?ticketId=${ticketId}&rating=3" style="text-decoration: none; font-size: 32px;">⭐</a>
                    <a href="${APP_URL}/feedback?ticketId=${ticketId}&rating=4" style="text-decoration: none; font-size: 32px;">⭐</a>
                    <a href="${APP_URL}/feedback?ticketId=${ticketId}&rating=5" style="text-decoration: none; font-size: 32px;">⭐</a>
                </div>
                <p style="font-size: 13px; color: #64748b; margin: 0;">Clicca su una stella per inviare istantaneamente il tuo feedback.</p>
            </div>
            <div style="text-align: center;">
                <a href="${APP_URL}/dashboard/support" style="display: inline-block; padding: 14px 32px; background-color: #050505; color: #00e5ff; text-decoration: none; border-radius: 12px; font-weight: 700; border: 1px solid #00e5ff; transition: all 0.2s;">Dettagli Ticket</a>
            </div>
        </div>
        <div style="background-color: #f1f5f9; padding: 24px; text-align: center; font-size: 12px; color: #94a3b8;">
            © 2026 Matty47ghigo Studios. Inviato da business.matty47ghigo@gmail.com
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Supporto Matty47ghigo" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: `[STUDIOS] Ticket Risolto: Verificato e Chiuso`,
        html
    });
};

const sendAdminNotification = async (userName, ticketSubject, problem, ticketId) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff; box-shadow: 0 4px 24px rgba(0,0,0,0.04);">
        <div style="background: #050505; padding: 32px 20px; text-align: center; border-bottom: 4px solid #00e5ff;">
            <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800;">Nuovo Ticket 🎫</h1>
        </div>
        <div style="padding: 40px 32px; color: #1e293b;">
            <p style="font-size: 14px; color: #64748b; margin-bottom: 8px;">Mittente: <b>${userName}</b></p>
            <h2 style="color: #0f172a; margin: 0 0 24px 0; font-size: 20px; border-left: 4px solid #00e5ff; padding-left: 16px;">${ticketSubject}</h2>
            
            <div style="background: #f8fafc; padding: 24px; border-radius: 12px; border: 1px solid #f1f5f9; margin-bottom: 32px;">
                <p style="margin: 0; line-height: 1.6; color: #334155; font-style: italic;">"${problem}"</p>
            </div>
            
            <div style="text-align: center;">
                <a href="${APP_URL}/dashboard/admin-stats" style="display: inline-block; padding: 14px 40px; background-color: #050505; color: #ffffff; text-decoration: none; border-radius: 12px; font-weight: 700; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);">Gestisci Ticket</a>
            </div>
        </div>
        <div style="background-color: #f1f5f9; padding: 16px; text-align: center; font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">
            System Notification - Matty47ghigo Studios
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"System Matty47ghigo" <business.matty47ghigo@gmail.com>',
        to: 'mattiaghigo60@gmail.com',
        subject: `🔥 NUOVO TICKET: ${ticketSubject}`,
        html
    });
};

const send2FACodeEmail = async (email, name, code) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 500px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
        <div style="background-color: #050505; padding: 25px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 24px; font-weight: 800;">SICUREZZA ACCOUNT</h1>
        </div>
        <div style="padding: 35px; line-height: 1.6; color: #333333; text-align: center;">
            <h2 style="color: #050505; margin-top: 0;">Codice di Verifica</h2>
            <p>Ciao ${name}, usa il codice qui sotto per completare l'accesso al tuo account.</p>
            <div style="margin: 30px 0; background-color: #f4f4f5; padding: 20px; border-radius: 10px; font-size: 32px; font-weight: 900; letter-spacing: 15px; color: #050505; border: 1px dashed #00e5ff;">
                ${code}
            </div>
            <p style="font-size: 13px; color: #999;">Il codice è valido per 5 minuti. Se non hai richiesto tu l'accesso, ignora questa email.</p>
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Sicurezza Matty47ghigo" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: `${code} è il tuo codice di verifica`,
        html
    });
};

const sendPasswordResetEmail = async (email, name, token) => {
    const resetUrl = `${APP_URL}/reset-password?token=${token}`;

    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; background-color: #ffffff;">
        <div style="background-color: #050505; padding: 25px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 24px; font-weight: 800;">RECUPERO PASSWORD</h1>
        </div>
        <div style="padding: 35px; line-height: 1.6; color: #333333;">
            <p>Ciao ${name},</p>
            <p>Abbiamo ricevuto una richiesta di reset della password per il tuo account Matty47ghigo Studios.</p>
            <p>Clicca sul pulsante qui sotto per impostare una nuova password:</p>
            <div style="text-align: center; margin: 30px 0;">
                <a href="${resetUrl}" style="display: inline-block; padding: 14px 30px; background-color: #00e5ff; color: #050505; text-decoration: none; border-radius: 50px; font-weight: 700; box-shadow: 0 4px 15px rgba(0, 229, 255, 0.3);">Resetta Password</a>
            </div>
            <p style="font-size: 13px; color: #666;">Se non hai richiesto il reset, puoi ignorare questa email. Il link scadrà tra 1 ora.</p>
        </div>
        <div style="background-color: #f9f9f9; padding: 15px; text-align: center; font-size: 12px; color: #999;">
            © 2026 Matty47ghigo Studios
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Sicurezza Matty47ghigo" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: 'Reset Password - Matty47ghigo Studios',
        html
    });
};

const sendNewsletterVerificationEmail = async (email, token, gift = 'sconto30', giftCode = 'SCONTO30', giftLabel = '') => {
    const isFreeGift = gift === 'gratis';
    const giftLine = isFreeGift
        ? `Conferma la tua iscrizione alla newsletter di Matty47ghigo Studios per ricevere la tua <b>consulenza gratuita (${giftLabel})</b>! Il codice del regalo ti arriva solo dopo la verifica.`
        : 'Conferma la tua iscrizione alla newsletter di Matty47ghigo Studios per ricevere immediatamente un <b>codice sconto da 30€</b> da utilizzare sul nostro store!';
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff;">
        <div style="background: #050505; padding: 32px 20px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 26px; font-weight: 800;">NEWSLETTER ACTIVATION</h1>
        </div>
        <div style="padding: 40px; text-align: center;">
            <h2 style="color: #050505; margin-bottom: 20px;">Un regalo ti aspetta! 🎁</h2>
            <p style="color: #475569; font-size: 16px; line-height: 1.6;">${giftLine}</p>
            <div style="margin: 35px 0;">
                <a href="${APP_URL}/newsletter-verify?token=${token}" style="display: inline-block; padding: 16px 36px; background-color: #00e5ff; color: #050505; text-decoration: none; border-radius: 50px; font-weight: 800; font-size: 16px; box-shadow: 0 10px 15px -3px rgba(0, 229, 255, 0.3);">${isFreeGift ? 'Conferma e Ricevi la Consulenza Gratis' : 'Conferma e Ricevi lo Sconto'}</a>
            </div>
            <p style="font-size:13px;color:#94a3b8;">Il link vale 24 ore e può essere usato una sola volta.</p>
            <div style="margin-top: 24px; padding: 16px 20px; background-color: #fffbeb; border-radius: 8px; border-left: 4px solid #f59e0b;"><p style="margin: 0; font-size: 14px; color: #92400e; line-height: 1.6;"><strong>Controlla Spam e Promozioni:</strong> le nostre email partono da un mittente Gmail/Google, non da un dominio ufficiale, quindi potrebbero finire in Spam o Promozioni. Controlla sempre anche quelle cartelle e, se trovi una nostra email lì, segna «Non è spam» così le prossime arriveranno in posta in arrivo.</p></div>
            <p style="font-size: 12px; color: #94a3b8;">Se non hai richiesto tu l'iscrizione, puoi ignorare questa email.</p>
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: isFreeGift ? 'Conferma la tua iscrizione (Consulenza gratuita Inside! 🎁)' : 'Conferma la tua iscrizione (Sconto 30€ Inside! 🎁)',
        html
    });
};

const sendNewsletterWelcomeEmail = async (email, gift = 'sconto30', giftCode = 'SCONTO30', giftLabel = '') => {
    // Regalo scelto nel pop-up newsletter: 'sconto30' = 30€ di sconto (SCONTO30),
    // 'gratis' = consulenza gratuita: il codice copre il prodotto e le ore scelti
    // (es. CONSULENZA-SVILUPPO-2H = 2 ore di Sviluppo Software, 60€, gratis).
    // Tetto consulenza gratuita: al massimo 2 ore.
    const isFreeGift = gift === 'gratis';
    const giftTitle = isFreeGift ? `La tua consulenza gratuita (${giftLabel})` : 'Il tuo codice sconto';
    const giftText = isFreeGift
        ? `Usa questo codice al checkout per ottenere <b>la tua consulenza gratuita (${giftLabel})</b>: aggiungi al carrello quella consulenza per quelle ore e applica il codice, il totale diventa 0€. Il codice vale solo per quella consulenza e quelle ore (la consulenza gratuita copre al massimo 2 ore). Dopo l'ordine potrai prenotare l'appuntamento su Calendly. Il codice vale una sola volta per il tuo account registrato con la stessa email della newsletter.`
        : 'Utilizza questo codice al checkout per ottenere <b>30€ di sconto</b> su qualsiasi servizio o prodotto dello store. Attenzione: lo sconto di 30€ vale solo per il sito e non per le consulenze, una sola volta per utente registrato.';
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff;">
        <div style="background: #050505; padding: 32px 20px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 26px; font-weight: 800;">BENVENUTO NELLO STUDIO</h1>
        </div>
        <div style="padding: 40px; text-align: center;">
            <h2 style="color: #050505; margin-bottom: 10px;">Iscrizione Confermata!</h2>
            <p style="color: #475569; margin-bottom: 30px;">Grazie per esserti unito alla nostra community. Ecco il tuo regalo di benvenuto:</p>
            
            <div style="background: #f8fafc; padding: 30px; border-radius: 12px; border: 2px dashed #00e5ff; margin-bottom: 30px;">
                <p style="margin: 0 0 10px 0; font-size: 14px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">${giftTitle}</p>
                <h3 style="margin: 0; font-size: 42px; font-weight: 900; color: #050505; letter-spacing: 2px;">${giftCode}</h3>
            </div>
            
            <p style="color: #475569; margin-bottom: 30px;">${giftText}</p>
            
            <a href="${APP_URL}/shop" style="display: inline-block; padding: 14px 32px; background-color: #050505; color: #ffffff; text-decoration: none; border-radius: 12px; font-weight: 700;">Vai allo Shop</a>
            <div style="margin-top: 24px; padding: 16px 20px; background-color: #fffbeb; border-radius: 8px; border-left: 4px solid #f59e0b;"><p style="margin: 0; font-size: 14px; color: #92400e; line-height: 1.6;"><strong>Controlla Spam e Promozioni:</strong> le nostre email partono da un mittente Gmail/Google, non da un dominio ufficiale, quindi potrebbero finire in Spam o Promozioni. Controlla sempre anche quelle cartelle e, se trovi una nostra email lì, segna «Non è spam» così le prossime arriveranno in posta in arrivo.</p></div>
        </div>
        <div style="background-color: #f1f5f9; padding: 20px; text-align: center; font-size: 11px; color: #94a3b8;">
            © 2026 Matty47ghigo Studios. Professional Web Development.
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: isFreeGift ? 'Benvenuto! La tua consulenza gratuita ti aspetta 🎁' : 'Benvenuto! Ecco il tuo sconto di 30€ 🎁',
        html
    });
};

const sendNewsletterPostEmail = async (email, title, content) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff;">
        <div style="background: #050505; padding: 32px 20px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.5px;">Matty47ghigo Studios News</h1>
        </div>
        <div style="padding: 40px; color: #1e293b;">
            <h2 style="color: #050505; margin-top: 0; font-size: 22px; border-bottom: 3px solid #00e5ff; padding-bottom: 10px; display: inline-block;">${title}</h2>
            <div style="margin-top: 25px; line-height: 1.7; font-size: 16px;">
                ${content}
            </div>
            <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f1f5f9; text-align: center;">
                <p style="font-size: 14px; color: #94a3b8;">Restiamo in contatto per i prossimi aggiornamenti!</p>
                <div style="margin-top: 15px;">
                    <a href="${APP_URL}" style="color: #00e5ff; font-weight: 700; text-decoration: none;">Visita il Sito</a>
                </div>
            </div>
        </div>
        <div style="background-color: #f8fafc; padding: 20px; text-align: center; font-size: 11px; color: #94a3b8;">
            Ricevi questa email perché sei iscritto alla newsletter di Matty47ghigo Studios.<br>
            © 2026 Matty47ghigo Studios
        </div>
    </div>
    `;

    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: email,
        subject: title,
        html
    });
};

// Notifica immediata a Mattia: nuovo preventivo dal modulo pubblico.
// La gestione e la risposta avvengono in Dashboard -> Preventivi.
const sendQuoteNotificationEmail = async (quote) => {
    const projectLabels = {
        'sito-web': 'Sito web',
        ecommerce: 'E-commerce',
        'bot-automazioni': 'Bot e automazioni',
        consulenza: 'Consulenza',
        social: 'Social media',
        'check-instagram-identitai': 'Check profilo Instagram — collaborazione IdentitAI (valido fino al 30 aprile 2027)',
        altro: 'Altro'
    };
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff;">
        <div style="background: #050505; padding: 32px 20px; text-align: center; border-bottom: 4px solid #00e5ff;">
            <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 800;">Nuovo preventivo 📩</h1>
        </div>
        <div style="padding: 36px 32px; color: #1e293b;">
            <p style="margin: 0 0 8px;"><b>${escapeHtml(quote.name)}</b> ha chiesto un preventivo.</p>
            <p style="margin: 0 0 4px;">Email: <b>${escapeHtml(quote.email)}</b></p>
            ${quote.phone ? `<p style="margin: 0 0 4px;">Telefono: <b>${escapeHtml(quote.phone)}</b></p>` : ''}
            <p style="margin: 0 0 4px;">Tipo di progetto: <b>${escapeHtml(projectLabels[quote.projectType] || quote.projectType)}</b></p>
            ${quote.budget ? `<p style="margin: 0 0 4px;">Budget indicativo: <b>${escapeHtml(quote.budget)}</b></p>` : ''}
            <div style="background: #f8fafc; padding: 20px; border-radius: 12px; border: 1px solid #f1f5f9; margin: 24px 0; line-height: 1.6;">${textToHtml(quote.description)}</div>
            <div style="text-align: center;">
                <a href="${APP_URL}/dashboard/quotes" style="display: inline-block; padding: 14px 36px; background-color: #050505; color: #00e5ff; text-decoration: none; border-radius: 12px; font-weight: 700;">Apri Dashboard Preventivi</a>
            </div>
            <p style="font-size: 13px; color: #64748b; margin-top: 24px;">Rispondi direttamente dalla dashboard: la risposta parte via email al cliente e resta salvata nella cronologia.</p>
        </div>
    </div>`;
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: ADMIN_NOTIFICATION_EMAIL,
        replyTo: quote.email,
        subject: `📩 Nuovo preventivo da ${String(quote.name).slice(0, 80)}`,
        html,
        text: `Nuovo preventivo da ${quote.name} (${quote.email})${quote.phone ? `, tel. ${quote.phone}` : ''}\nTipo: ${projectLabels[quote.projectType] || quote.projectType}${quote.budget ? `\nBudget: ${quote.budget}` : ''}\n\n${quote.description}\n\nGestiscilo in ${APP_URL}/dashboard/quotes`
    });
};

// Risposta scritta da Mattia in dashboard, inviata al cliente.
const quoteReplyTo = (quote) => quote.threadCode
    ? `business.matty47ghigo+preventivo-${String(quote.threadCode).toLowerCase()}@gmail.com`
    : BUSINESS_EMAIL;

const sendQuoteReplyEmail = async (quote, content, messageId) => {
    const html = `
    <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; background-color: #ffffff;">
        <div style="background: #050505; padding: 32px 20px; text-align: center;">
            <h1 style="color: #00e5ff; margin: 0; font-size: 24px; font-weight: 800;">Matty47ghigo Studios</h1>
        </div>
        <div style="padding: 36px 32px; color: #1e293b; line-height: 1.7;">
            <p>Ciao <b>${escapeHtml(quote.name)}</b>,</p>
            <p>grazie per la tua richiesta di preventivo. Ecco la nostra risposta:</p>
            <div style="background: #f8fafc; padding: 20px; border-radius: 12px; border: 1px solid #f1f5f9; margin: 24px 0;">${textToHtml(content)}</div>
            <p><b>Rispondi direttamente a questa email</b> per continuare la conversazione: la tua risposta arriva nella nostra dashboard e ti rispondiamo da lì.</p>
            <p>A presto,<br><b>Matty47ghigo Studios</b></p>
        </div>
        <div style="background-color: #f1f5f9; padding: 16px; text-align: center; font-size: 11px; color: #94a3b8;">© 2026 Matty47ghigo Studios</div>
    </div>`;
    const references = [...(quote.outboundMessageIds || []), ...(quote.inboundMessageIds || [])].filter(Boolean);
    return transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: quote.email,
        // Plus-addressing Gmail: la risposta del cliente arriva nella
        // stessa casella business ma porta il codice univoco del
        // preventivo, per agganciarla in dashboard senza login cliente.
        replyTo: quoteReplyTo(quote),
        subject: `Risposta alla tua richiesta di preventivo${quote.threadCode ? ` [${quote.threadCode}]` : ''} — Matty47ghigo Studios`,
        messageId,
        inReplyTo: references[references.length - 1] || undefined,
        references: references.length ? references : undefined,
        headers: quote.threadCode ? { 'X-Preventivo-Codice': quote.threadCode } : undefined,
        html,
        text: `Ciao ${quote.name},\n\ngrazie per la tua richiesta di preventivo. Ecco la nostra risposta:\n\n${content}\n\nRispondi direttamente a questa email per continuare la conversazione: la tua risposta arriva nella nostra dashboard e ti rispondiamo da lì.\n\nA presto,\nMatty47ghigo Studios`
    });
};

// Notifica a Mattia: il cliente ha risposto via email e la risposta
// e' gia' stata sincronizzata in Dashboard -> Preventivi.
const sendQuoteClientReplyNotificationEmail = async (quote, content) => {
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: ADMIN_NOTIFICATION_EMAIL,
        subject: `💬 Nuova risposta preventivo da ${String(quote.name).slice(0, 80)}${quote.threadCode ? ` [${quote.threadCode}]` : ''}`,
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:28px 20px;text-align:center;border-bottom:4px solid #00e5ff"><h1 style="color:#fff;margin:0;font-size:23px">Nuova risposta preventivo 💬</h1></div><div style="padding:32px;color:#1e293b"><p><b>${escapeHtml(quote.name)}</b> (${escapeHtml(quote.email)}) ha risposto via email.</p><div style="background:#f8fafc;padding:20px;border-radius:12px;border:1px solid #f1f5f9;margin:22px 0;line-height:1.6">${textToHtml(content)}</div><div style="text-align:center"><a href="${APP_URL}/dashboard/quotes" style="display:inline-block;padding:14px 34px;background:#050505;color:#00e5ff;text-decoration:none;border-radius:12px;font-weight:700">Rispondi dalla Dashboard</a></div></div></div>`,
        text: `${quote.name} (${quote.email}) ha risposto al preventivo${quote.threadCode ? ` ${quote.threadCode}` : ''}:\n\n${content}\n\nRispondi dalla dashboard: ${APP_URL}/dashboard/quotes`
    });
};


// Notifica a Mattia (mail principale): nuova candidatura da /candidature.
const sendJobApplicationNotificationEmail = async (application, position) => {
    const rows = [
        ['Posizione', position?.title || application.positionTitle],
        ['Nome', application.name],
        ['Email', application.email],
        ['Telefono', application.phone],
        ['Città', application.city],
        ['Competenze', application.skills],
        ['Portfolio/social', application.portfolioUrl],
        ['CV', application.cvFileName ? `${application.cvFileName} (${Math.max(1, Math.round(application.cvSize / 1024))} KB)` : 'Non allegato'],
    ].filter(([, v]) => v);
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: ADMIN_NOTIFICATION_EMAIL,
        replyTo: application.email,
        subject: `🧑‍💻 Nuova candidatura: ${String(application.name).slice(0, 60)} per ${String(position?.title || application.positionTitle || '').slice(0, 60)}`,
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:28px 20px;text-align:center;border-bottom:4px solid #00e5ff"><h1 style="color:#fff;margin:0;font-size:23px">Nuova candidatura 🧑‍💻</h1></div><div style="padding:32px;color:#1e293b">${rows.map(([k, v]) => `<p style="margin:0 0 6px"><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</p>`).join('')}${application.experience ? `<div style="background:#f8fafc;padding:18px;border-radius:12px;border:1px solid #f1f5f9;margin:20px 0;line-height:1.6"><b>Esperienza</b><br>${textToHtml(application.experience)}</div>` : ''}${application.coverLetter ? `<div style="background:#f8fafc;padding:18px;border-radius:12px;border:1px solid #f1f5f9;margin:20px 0;line-height:1.6"><b>Presentazione</b><br>${textToHtml(application.coverLetter)}</div>` : ''}<div style="text-align:center"><a href="${APP_URL}/dashboard/jobs" style="display:inline-block;padding:14px 34px;background:#050505;color:#00e5ff;text-decoration:none;border-radius:12px;font-weight:700">Apri Dashboard Candidature</a></div><p style="font-size:13px;color:#64748b;margin-top:20px">Il CV si scarica dalla dashboard (non è allegato a questa email).</p></div></div>`,
        text: `Nuova candidatura per ${position?.title || application.positionTitle}
${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nEsperienza:\n${application.experience || '-'}\n\nPresentazione:\n${application.coverLetter || '-'}\n\nGestiscila in ${APP_URL}/dashboard/jobs (CV scaricabile da lì).`
    });
};

const jobReplyTo = (application) => application.threadCode
    ? `business.matty47ghigo+candidatura-${String(application.threadCode).toLowerCase()}@gmail.com`
    : 'business.matty47ghigo@gmail.com';
const jobSubjectCode = (application) => application.threadCode ? ` [${application.threadCode}]` : '';
const jobHeaders = (application) => application.threadCode ? { 'X-Candidatura-Codice': application.threadCode } : undefined;
const jobThreadMessages = (application) => [
    ...(application.replies || []).map((r) => ({ id: r.emailMessageId, date: r.sentAt })),
    ...(application.candidateReplies || []).map((r) => ({ id: r.emailMessageId, date: r.receivedAt })),
].filter((m) => m.id).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
const jobReferences = (application) => {
    const ids = jobThreadMessages(application).map((m) => m.id);
    return ids.length ? ids : [...(application.outboundMessageIds || []), ...(application.inboundMessageIds || [])].filter(Boolean);
};
// In-Reply-To: ultima email DEL CANDIDATO (rispondi nel suo thread),
// altrimenti ultima nostra.
const jobInReplyTo = (application) => {
    const inbound = [...(application.candidateReplies || [])]
        .filter((r) => r.emailMessageId)
        .sort((a, b) => new Date(a.receivedAt || 0) - new Date(b.receivedAt || 0));
    if (inbound.length) return inbound[inbound.length - 1].emailMessageId;
    const refs = jobReferences(application);
    return refs[refs.length - 1] || undefined;
};
// Oggetto nel thread: Re: oggetto candidato, senza doppioni Re:/codice.
const jobThreadSubject = (application, subject) => {
    const last = [...(application.candidateReplies || [])]
        .sort((a, b) => new Date(a.receivedAt || 0) - new Date(b.receivedAt || 0)).pop();
    let base = String(subject || '').trim();
    if (last?.subject && (!base || /^aggiornamento candidatura/i.test(base))) {
        base = String(last.subject).replace(/\s*\[CAND-[A-Z0-9]{6}\]\s*/gi, '').trim();
        if (!/^re\s*:/i.test(base)) base = `Re: ${base}`;
    }
    if (application.threadCode && !base.toUpperCase().includes(application.threadCode)) {
        base = `${base} [${application.threadCode}]`;
    }
    return base;
};

// Conferma al candidato: candidatura ricevuta.
const sendJobApplicationConfirmationEmail = async (application, position) => {
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: application.email,
        replyTo: jobReplyTo(application),
        headers: jobHeaders(application),
        subject: `Candidatura ricevuta — ${String(position?.title || application.positionTitle || 'Matty47ghigo Studios').slice(0, 80)}${jobSubjectCode(application)}`,
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:28px 20px;text-align:center"><h1 style="color:#00e5ff;margin:0;font-size:24px">Matty47ghigo Studios</h1></div><div style="padding:36px 32px;color:#1e293b;line-height:1.7"><p>Ciao <b>${escapeHtml(String(application.name).split(' ')[0])}</b>,</p><p>grazie per esserti candidato/a per la posizione <b>${escapeHtml(position?.title || application.positionTitle)}</b>. Abbiamo ricevuto la tua candidatura${application.cvFileName ? ' e il tuo CV' : ''} e la valuteremo con calma.</p><p>Se il tuo profilo sarà in linea con quello che cerchiamo, ti ricontatteremo a questa email.</p><p>A presto,<br><b>Matty47ghigo Studios</b></p></div><div style="background:#f1f5f9;padding:16px;text-align:center;font-size:11px;color:#94a3b8">© 2026 Matty47ghigo Studios</div></div>`,
        text: `Ciao ${String(application.name).split(' ')[0]},\n\ngrazie per esserti candidato/a per la posizione ${position?.title || application.positionTitle}. Abbiamo ricevuto la tua candidatura${application.cvFileName ? ' e il tuo CV' : ''} e la valuteremo con calma. Se il tuo profilo sarà in linea, ti ricontatteremo a questa email.\n\nA presto,\nMatty47ghigo Studios`
    });
};

// Risposta dashboard -> candidato (con eventuale link prenotazione colloquio).
const sendJobCandidateReplyEmail = async (application, { subject, message, bookingUrl, messageId }) => {
    const booking = bookingUrl ? `<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(bookingUrl)}" style="display:inline-block;padding:14px 30px;background:#050505;color:#00e5ff;text-decoration:none;border-radius:12px;font-weight:700">Prenota il colloquio</a></p><p style="font-size:13px;color:#64748b">Oppure copia questo link: ${escapeHtml(bookingUrl)}</p>` : '';
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: application.email,
        replyTo: jobReplyTo(application),
        headers: jobHeaders(application),
        messageId,
        inReplyTo: jobInReplyTo(application),
        references: jobReferences(application).length ? jobReferences(application) : undefined,
        subject: jobThreadSubject(application, subject || `Aggiornamento candidatura — ${application.positionTitle}`),
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:24px;text-align:center"><h1 style="color:#00e5ff;margin:0;font-size:23px">Matty47ghigo Studios</h1></div><div style="padding:32px;color:#1e293b;line-height:1.7"><p>Ciao <b>${escapeHtml(String(application.name).split(' ')[0])}</b>,</p>${textToHtml(message)}${booking}<p>A presto,<br><b>Mattia — Matty47ghigo Studios</b></p></div></div>`,
        text: `Ciao ${String(application.name).split(' ')[0]},

${message}${bookingUrl ? `

Prenota il colloquio: ${bookingUrl}` : ''}

Rispondi direttamente a questa email per continuare la conversazione: la tua risposta arriva nella nostra dashboard e ti rispondiamo da lì.

A presto,
Mattia — Matty47ghigo Studios`
    });
};

const sendJobAcceptedEmail = async (application) => {
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: application.email,
        replyTo: jobReplyTo(application),
        headers: jobHeaders(application),
        inReplyTo: jobInReplyTo(application),
        references: jobReferences(application).length ? jobReferences(application) : undefined,
        subject: `Candidatura accettata — ${application.positionTitle}${jobSubjectCode(application)}`,
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:24px;text-align:center"><h1 style="color:#00e5ff;margin:0">Matty47ghigo Studios</h1></div><div style="padding:32px;color:#1e293b;line-height:1.7"><p>Ciao <b>${escapeHtml(String(application.name).split(' ')[0])}</b>,</p><p>siamo felici di dirti che la tua candidatura per <b>${escapeHtml(application.positionTitle)}</b> è stata <b>accettata</b> 🎉</p><p>Ti ricontatteremo presto a questa email con i prossimi passi.</p><p>A presto,<br><b>Mattia — Matty47ghigo Studios</b></p></div></div>`,
        text: `Ciao ${String(application.name).split(' ')[0]},

siamo felici di dirti che la tua candidatura per ${application.positionTitle} è stata accettata. Ti ricontatteremo presto con i prossimi passi.

A presto,
Mattia — Matty47ghigo Studios`
    });
};

// Notifica a Mattia: candidato ha risposto via email, gia' in dashboard.
const sendJobCandidateReplyNotificationEmail = async (application, content) => {
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to: ADMIN_NOTIFICATION_EMAIL,
        subject: `💬 Nuova risposta candidatura da ${String(application.name).slice(0, 80)}${jobSubjectCode(application)}`,
        html: `<div style="font-family:'Inter',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#fff"><div style="background:#050505;padding:28px 20px;text-align:center;border-bottom:4px solid #00e5ff"><h1 style="color:#fff;margin:0;font-size:23px">Nuova risposta candidatura 💬</h1></div><div style="padding:32px;color:#1e293b"><p><b>${escapeHtml(application.name)}</b> (${escapeHtml(application.email)}) ha risposto per <b>${escapeHtml(application.positionTitle)}</b>.</p><div style="background:#f8fafc;padding:20px;border-radius:12px;border:1px solid #f1f5f9;margin:22px 0;line-height:1.6">${textToHtml(content)}</div><div style="text-align:center"><a href="${APP_URL}/dashboard/jobs" style="display:inline-block;padding:14px 34px;background:#050505;color:#00e5ff;text-decoration:none;border-radius:12px;font-weight:700">Rispondi dalla Dashboard</a></div></div></div>`,
        text: `${application.name} (${application.email}) ha risposto alla candidatura ${application.positionTitle}:\n\n${content}\n\nRispondi dalla dashboard: ${APP_URL}/dashboard/jobs`
    });
};

// Codice verifica email (registrazione/completamento/profilo):
// stessa email del codice 2FA, testo gia' generico.
const sendEmailVerificationCodeEmail = async (email, name, code) => send2FACodeEmail(email, name || 'utente', code);


// Notifiche Team Media: nessun dato sensibile, si risponde dalla
// chat di gruppo in Dashboard (sezione comune Team Media).
// Destinatario delle notifiche per Mattia, admin principale
// (scelta sua del 30/12/2026: mail personale, non business).
const TEAM_MEDIA_ADMIN_EMAIL = 'mattiaghigo60@gmail.com';
const sendTeamMediaNotificationEmail = async (to, subject, body) => {
    await transporter.sendMail({
        from: '"Matty47ghigo Studios" <business.matty47ghigo@gmail.com>',
        to,
        subject,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:auto"><h2>${escapeHtml(subject)}</h2><p>${textToHtml(body)}</p><p>Si risponde dalla chat di gruppo in Dashboard, sezione comune Team Media:</p><p><a href="https://matty47ghigo-studios.it/dashboard/team-media">Apri la sezione Team Media</a></p></div>`
    });
};

module.exports = {
    sendVerificationEmail,
    sendTicketClosedEmail,
    sendAdminNotification,
    send2FACodeEmail,
    sendEmailVerificationCodeEmail,
    sendPasswordResetEmail,
    sendNewsletterVerificationEmail,
    sendNewsletterWelcomeEmail,
    sendNewsletterPostEmail,
    sendQuoteNotificationEmail,
    sendQuoteReplyEmail,
    sendQuoteClientReplyNotificationEmail,
    sendJobApplicationNotificationEmail,
    sendJobApplicationConfirmationEmail,
    sendJobCandidateReplyEmail,
    sendJobAcceptedEmail,
    sendJobCandidateReplyNotificationEmail,
    sendTeamMediaNotificationEmail,
    TEAM_MEDIA_ADMIN_EMAIL
};
