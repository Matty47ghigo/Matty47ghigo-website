const mongoose = require('mongoose');
require('dotenv').config();

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/m47g_studios';

// Unico account admin reale (Mattia). Tutti gli altri utenti sono
// normali, anche se in passato qualche record era segnato isAdmin.
const ADMIN_EMAIL = 'mattiaghigo60@gmail.com';
const isAdminEmail = (email) => String(email || '').trim().toLowerCase() === ADMIN_EMAIL;

// Permessi assegnabili al personale tramite ruoli personalizzati.
// Il proprietario (Mattia) li ha tutti; nessun permesso qui dentro
// permette di gestire ruoli/personale o di diventare admin.
const PERMISSIONS = [
    'tickets.view', 'tickets.reply',
    'downloads.view', 'downloads.send',
    'orders.view', 'orders.manage',
    'products.view', 'products.manage',
    'coupons.view', 'coupons.manage',
    'users.view',
    'newsletter.view', 'newsletter.manage',
    'quotes.view', 'quotes.reply',
    'jobs.view', 'jobs.manage',
    'analytics.view',
    'maintenance.manage',
    'teammedia.use',
];

// --- Schemas ---

const UserSchema = new mongoose.Schema({
    name: String,
    surname: String,
    email: { type: String, unique: true },
    // Numero di telefono per accedere anche col telefono (stessa
    // password dell'account). Formato internazionale normalizzato
    // (+39...), unico tra gli account. Numeri nuovi/modificati da
    // registrazione o Profilo richiedono verifica SMS TopSMS
    // quando TOPSMS_API_KEY e' configurata; Telegram condivide il
    // numero gia' verificato e non richiede SMS. Numeri gia'
    // collegati prima restano validi per il login.
    phone: { type: String, default: null },
    phoneUpdatedAt: Date,
    phoneVerifiedAt: { type: Date, default: null },
    phoneVerificationMethod: { type: String, default: null },
    // Da dove arrivano email/telefono salvati: email, registrazione,
    // profilo, google, github, discord, telegram.
    emailSource: { type: String, default: null },
    phoneSource: { type: String, default: null },
    passwordHash: String,
    // Immagine profilo effettiva mostrata ovunque (dashboard,
    // header, ticket). Priorita' stabile: manuale > Google >
    // altro social. I campi separati sotto impediscono che un
    // login Telegram/GitHub/Discord sostituisca foto manuale o
    // Google; al login Google la foto Google si aggiorna.
    picture: String,
    pictureSource: { type: String, default: null },
    manualPicture: { type: String, default: null },
    googlePicture: { type: String, default: null },
    fallbackPicture: { type: String, default: null },
    fallbackPictureSource: { type: String, default: null },
    address: String,
    cap: String,
    // Dati di fatturazione salvati per l'utente loggato (riusati al checkout).
    // Stessi campi di Order.billingInfo; niente localStorage.
    billingInfo: {
        firstName: String,
        lastName: String,
        fullName: String,
        email: String,
        receiptEmail: String,
        phone: String,
        company: String,
        address: String,
        city: String,
        postalCode: String,
        country: String,
        vatNumber: String
    },
    provider: { type: String, default: 'standard' },
    isAdmin: { type: Boolean, default: false },
    // Ruolo personale assegnato dal proprietario (null = cliente normale).
    staffRoleId: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffRole', default: null },
    isVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    verificationToken: String,
    isBanned: { type: Boolean, default: false },
    linkedAccounts: {
        google: { type: String, default: null },
        github: { type: String, default: null },
        discord: { type: String, default: null },
        telegram: { type: String, default: null }
    },
    paymentMethods: [{
        type: { type: String },
        last4: String,
        brand: String
    }],
    twoFactorSecret: String,
    // Secret di setup in attesa di conferma: non sostituisce mai
    // quello attivo finche' l'utente non conferma col codice.
    twoFactorPendingSecret: String,
    twoFactorPendingExpires: Date,
    isTwoFactorEnabled: { type: Boolean, default: false },
    // Codici backup salvati come hash SHA-256 (prefisso sha256:).
    // I vecchi codici in chiaro restano accettati e vengono
    // migrati a hash al primo login 2FA riuscito.
    twoFactorBackupCodes: [String],
    twoFactorType: { type: String, enum: ['totp', 'email', 'sms'], default: 'totp' },
    // Metodi 2FA attivi: l'utente puo' abilitarli tutti e tre
    // (app, email, SMS) e scegliere al login. Array vuoto su
    // account vecchi con 2FA attiva = app + email (comportamento
    // precedente), risolto in effectiveTwoFactorMethods.
    twoFactorMethods: [{ type: String, enum: ['totp', 'email', 'sms'] }],
    tempAuthCode: String,
    tempAuthCodeExpires: Date,
    resetPasswordToken: String,
    resetPasswordExpires: Date,
    stripeCustomerId: String,
    lastLogin: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now }
});

// Un numero puo' stare su un solo account. Indice parziale: chi non
// ha il telefono (null/mancante) non entra nell'indice.
UserSchema.index(
    { phone: 1 },
    { unique: true, partialFilterExpression: { phone: { $type: 'string' } } },
);

// Tentativi di login falliti (rate limit email/telefono, IP e
// identificativo solo hashata, pulizia automatica dopo un'ora).
const LoginAttemptSchema = new mongoose.Schema({
    ipHash: { type: String, required: true, index: true },
    identifierHash: { type: String, required: true, index: true },
    createdAt: { type: Date, default: Date.now, expires: 3600 }
});

// Verifica SMS del numero (TopSMS Verify API). Qui non sta mai il
// codice: TopSMS lo genera e lo controlla. Salviamo solo l'id
// verifica provider, un token nostro hashato che lega la verifica
// a scopo/utente/email/numero, e i contatori anti-abuso.
const PhoneVerificationSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    providerVerificationId: { type: String, required: true },
    purpose: { type: String, enum: ['profile', 'register', 'complete'], required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    emailHash: { type: String, default: null, index: true },
    completionTokenHash: { type: String, default: null, index: true },
    phone: { type: String, required: true },
    phoneHash: { type: String, required: true, index: true },
    ipHash: { type: String, default: '', index: true },
    checkAttempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    verifiedAt: { type: Date, default: null },
    verifiedExpiresAt: { type: Date, default: null },
    consumedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, expires: 86400 }
});

// Verifica email con codice (registrazione, completamento social,
// aggiunta email dal Profilo). Nel DB solo hash del codice e del
// token che lega la verifica a scopo/email/utente/completamento.
const EmailVerificationSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    purpose: { type: String, enum: ['register', 'profile', 'complete'], required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    completionTokenHash: { type: String, default: null, index: true },
    email: { type: String, required: true },
    emailHash: { type: String, required: true, index: true },
    codeHash: { type: String, required: true },
    ipHash: { type: String, default: '', index: true },
    checkAttempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    verifiedAt: { type: Date, default: null },
    verifiedExpiresAt: { type: Date, default: null },
    consumedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, expires: 86400 }
});

// Nuovo utente social in attesa di completamento obbligatorio
// (email e numero verificati): l'account NON viene creato finche'
// manca qualcosa. Token monouso hashato, scadenza 30 minuti.
const SocialCompletionSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    provider: { type: String, required: true },
    externalId: { type: String, default: null },
    name: String,
    surname: String,
    email: { type: String, default: null },
    emailVerified: { type: Boolean, default: false },
    phone: { type: String, default: null },
    phoneVerifiedMethod: { type: String, default: null },
    picture: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, expires: 86400 }
});

// Backup numeri scollegati dalla migrazione una tantum del
// 20/12/2026 (richiesta Mattia): solo lato DB, mai esposto da API.
const PhoneUnlinkBackupSchema = new mongoose.Schema({
    batchId: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    phone: { type: String, required: true },
    phoneSource: { type: String, default: null },
    phoneVerifiedAt: { type: Date, default: null },
    phoneVerificationMethod: { type: String, default: null },
    unlinkedAt: { type: Date, default: Date.now }
});
const MigrationMarkerSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, index: true },
    accountsWithPhone: { type: Number, default: 0 },
    accountsUnlinked: { type: Number, default: 0 },
    completedAt: { type: Date, default: Date.now }
});

const TicketSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Ordine collegato (opzionale): il cliente apre il ticket dopo
    // l'acquisto per dire come vuole il prodotto/servizio.
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    orderNumber: { type: String, default: null },
    subject: String,
    status: { type: String, enum: ['open', 'answered', 'closed'], default: 'open' },
    messages: [{
        senderId: mongoose.Schema.Types.ObjectId,
        role: { type: String, enum: ['user', 'admin', 'bot'] },
        content: String,
        date: { type: Date, default: Date.now }
    }],
    rating: { type: Number, default: null },
    feedbackComment: { type: String, default: null },
    createdAt: { type: Date, default: Date.now }
});

const OrderSchema = new mongoose.Schema({
    orderNumber: { type: String, unique: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    items: [{
        productId: { type: String, ref: 'Product' },
        name: String,
        price: Number,
        quantity: { type: Number, default: 1 },
        image: String,
        options: { type: mongoose.Schema.Types.Mixed, default: {} }
    }],
    billingInfo: {
        firstName: String,
        lastName: String,
        fullName: String,
        email: String,
        receiptEmail: String,
        phone: String,
        company: String,
        address: String,
        city: String,
        postalCode: String,
        country: String,
        vatNumber: String
    },
    receiptEmail: String,
    paymentMethod: { type: String, enum: ['stripe', 'stripe_subscription', 'paypal', 'bank_transfer', 'pending'], default: 'pending' },
    subtotal: Number,
    discount: { type: Number, default: 0 },
    couponCode: { type: String, default: null },
    total: Number,
    status: { type: String, enum: ['pending', 'processing', 'completed', 'cancelled'], default: 'pending' },
    // Stato consegna separato dal pagamento: pending = In attesa
    // (lavoro/consegna in preparazione), completed = Ordine completato
    // (Mattia ha inviato tutto nell'Area Download). Non toccare da webhook.
    deliveryStatus: { type: String, enum: ['pending', 'completed'], default: 'pending' },
    deliveryCompletedAt: Date,
    paymentId: String,
    // Prenotazione Calendly dell'ordine (solo consulenze). Compilata
    // dall'admin in dashboard dopo aver verificato la prenotazione in
    // Calendly: il link Meet è nel campo location.join_url dell'evento
    // Calendly (GET /scheduled_events/{uuid}) e i dati invitato da
    // GET /scheduled_events/{uuid}/invitees. Su Calendly c'è l'evento
    // "Consulenza 1 o 2 ore" (consulenza-1-o-2-ore, duration_options
    // 60/120; il piano permette un solo tipo attivo): la durata va
    // selezionata in base alle ore acquistate al checkout.
    // slotsBooked = numero di appuntamenti prenotati.
    booking: {
        calendlyUrl: String,
        calendlyEventUri: String,
        meetUrl: String,
        inviteeName: String,
        inviteeEmail: String,
        startTime: Date,
        endTime: Date,
        status: { type: String, default: 'booked' },
        slotsBooked: Number
    },
    invoiceUrl: String,
    // Fattura Stripe collegata all'ordine: PDF da allegare all'email
    // al cliente (conferma ordine o email separata se arriva dopo).
    invoiceId: String,
    invoicePdfUrl: String,
    invoiceNumber: String,
    // Id dell'ultima fattura il cui PDF e' gia' stato inviato via email
    // al cliente: evita doppioni tra conferma e webhook invoice.paid,
    // ma un rinnovo (nuovo id) viene inviato di nuovo.
    invoicePdfEmailedId: String,
    // Fattura PayPal creata dopo il pagamento (come Stripe): id, stato
    // (PAID/MARKED_AS_PAID), link cliente e numero. Salvati appena la
    // fattura esiste, cosi' un retry la riprende senza doppioni.
    paypalInvoiceId: String,
    paypalInvoiceStatus: String,
    paypalInvoiceUrl: String,
    paypalInvoiceNumber: String,
    paypalInvoiceEmailedId: String,
    notes: String,
    expiresAt: Date,
    completedAt: Date,
    emailSent: { type: Boolean, default: false },
    // Notifica mail di nuovo ordine gia inviata all'admin (mattiaghigo60@gmail.com).
    // Flag separato da emailSent: se l'invio fallisce, finalizeOrder riprova
    // alla prossima finalizzazione senza rimandare la conferma al cliente.
    adminEmailSent: { type: Boolean, default: false },
    // Ordine storico importato da Stripe dalla sync admin (sessione
    // pagata senza ordine sul sito): marcato per non confonderlo con
    // gli ordini nati dal checkout e per non reinviare ricevute vecchie
    // (emailSent/adminEmailSent nascono gia true per gli importati).
    importedFromStripe: { type: Boolean, default: false },
    stripeSessionId: String,
    stripeCustomerId: String,
    // real_paid | real_free | refunded | partially_refunded
    stripeClassification: String,
    importedAt: Date,
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});
// Una sessione Stripe puo generare al massimo un ordine importato:
// rerun della sync senza duplicati.
OrderSchema.index({ stripeSessionId: 1 }, { unique: true, sparse: true });

const StatsSchema = new mongoose.Schema({
    visitors: { type: Number, default: 0 },
    guestVisitors: { type: Number, default: 0 },
    loggedVisitors: { type: Number, default: 0 },
    registeredUsers: { type: Number, default: 0 },
    orders: { type: Number, default: 0 },
    lastUpdated: { type: Date, default: Date.now }
});

const AdminConfigSchema = new mongoose.Schema({
    isSetup: { type: Boolean, default: false },
    passwordHash: String,
    email: { type: String, default: "mattiaghigo60@gmail.com" },
    // Modalita' manutenzione: persistente su MongoDB, codice solo
    // hashata (bcrypt), mai in chiaro.
    maintenance: {
        enabled: { type: Boolean, default: false },
        message: { type: String, default: '' },
        codeHash: { type: String, default: '' },
        // Identifica la singola attivazione: bypass validi solo per
        // questa sessionId. Riattivare/cambiare password la rigenera.
        sessionId: { type: String, default: '' },
        updatedAt: Date,
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
    },
    // Festività commerciali (Dashboard -> Festività): effetto,
    // intensità, striscia, colori e sconto per festività, riusati
    // identici ogni anno. Forma gestita da server/holidays.js.
    holidays: { type: mongoose.Schema.Types.Mixed, default: null }
});

// Tentativi codice manutenzione falliti (rate limit per IP hashata).
const MaintenanceAttemptSchema = new mongoose.Schema({
    ipHash: { type: String, required: true, index: true },
    createdAt: { type: Date, default: Date.now, expires: 3600 }
});

const ProductSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    category: { type: String, required: true },
    categoryLabel: { type: String, default: '' },
    title: { type: String, required: true },
    description: { type: String, required: true },
    price: { type: String, required: true },
    priceValue: { type: Number, required: true },
    image: { type: String, default: '' },
    // product = una tantum, hourly = consulenza a ore (1-2h), subscription = mensile
    type: { type: String, enum: ['product', 'hourly', 'subscription'], default: 'product' },
    unitLabel: { type: String, default: '' },
    color: { type: String, default: '' }, // hex #RRGGBB, vuoto = colore categoria/brand
    stripeProductId: { type: String, default: '' },
    stripePriceId: { type: String, default: '' },
    features: [String],
    plans: [{
        name: String,
        slots: Number,
        price: String
    }],
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

const CategorySchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    label: { type: String, required: true },
    color: { type: String, default: '#3b82f6' },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 100 },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

const NewsletterSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    isVerified: { type: Boolean, default: false },
    // Legacy: vecchi token in chiaro, accettati una sola volta e poi rimossi.
    verificationToken: String,
    // Verifica newsletter sicura: token link e codice email solo hashata,
    // monouso, con scadenza e limite tentativi/reinvii.
    verificationTokenHash: String,
    verificationCodeHash: String,
    verificationExpiresAt: Date,
    verificationAttempts: { type: Number, default: 0 },
    verificationLastSentAt: Date,
    verificationSendCount: { type: Number, default: 0 },
    verificationSendWindowStartedAt: Date,
    verifiedAt: Date,
    // Regalo di benvenuto scelto nel pop-up newsletter:
    // 'sconto30' = 30€ di sconto (SCONTO30),
    // 'gratis' = consulenza gratuita (codice CONSULENZA-<PRODOTTO>-<ORE>H, es. CONSULENZA-SVILUPPO-2H)
    gift: { type: String, enum: ['sconto30', 'gratis'], default: 'sconto30' },
    // Scelta "consulenza gratuita": quale consulenza e quante ore (1-2)
    giftProduct: { type: String, enum: ['consulenza-sviluppo', 'consulenza-infra', 'consulenza-gaming', 'consulenza-social-media-manager', 'consulenza-strategia-contenuti-tendenze', 'consulenza-gestione-profilo-instagram-tiktok'], default: 'consulenza-sviluppo' },
    giftHours: { type: Number, min: 1, max: 8, default: 1 },
    // Codice Stripe corrispondente alla scelta (SCONTO30 oppure CONSULENZA-...-NH)
    giftCode: { type: String, default: 'SCONTO30' },
    subscribedAt: { type: Date, default: Date.now }
});

// Sconti una tantum per singolo utente registrato: ogni codice puo essere
// usato una sola volta da ciascun utente, mentre altri utenti possono
// usarlo una volta a testa. Stripe non offre questa regola nativamente
// (max_redemptions e globale), quindi l'enforcement vive qui; su Stripe
// restano coupon/promotion code con metadata per_user_one_time=true.
// status: reserved = checkout in corso (scade), redeemed = ordine pagato/
// completato, released = checkout annullato/scaduto, riutilizzabile.
const DiscountRedemptionSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, lowercase: true, trim: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    status: { type: String, enum: ['reserved', 'redeemed', 'released'], default: 'reserved' },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: String,
    stripeCouponId: String,
    stripePromotionCodeId: String,
    source: { type: String, default: 'checkout' },
    reservedAt: Date,
    expiresAt: Date,
    redeemedAt: Date,
    releasedAt: Date,
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});
DiscountRedemptionSchema.index({ userId: 1, code: 1 }, { unique: true });
DiscountRedemptionSchema.index({ code: 1, status: 1 });

const NewsletterPostSchema = new mongoose.Schema({
    title: { type: String, required: true },
    content: { type: String, required: true },
    status: { type: String, enum: ['draft', 'sent'], default: 'draft' },
    sentAt: Date,
    createdAt: { type: Date, default: Date.now }
});

// Consegne personalizzate (Area Download): file caricati dall'admin
// per un singolo cliente (zip, plugin, bot, sito...). Il file vero sta
// in DeliveryChunk a pezzi su MongoDB (upload a chunk per stare sotto
// il limite payload Vercel ~4.5MB/richiesta); qui solo i metadati.
// Mai esporre questi documenti nelle API pubbliche.
const DeliverySchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Tipo consegna: file caricato, link esterno (GitHub, sito sul
    // dominio del cliente, zip esterno...) o nota privata/accessi.
    type: { type: String, enum: ['file', 'link', 'note'], default: 'file' },
    title: { type: String, required: true, trim: true },
    notes: { type: String, default: '' },
    // Solo type=link. Solo type=note: testo privato (accessi, appunti),
    // sensibile: mai in API pubbliche/log, solo proprietario/admin.
    url: { type: String, default: '' },
    content: { type: String, default: '' },
    fileName: { type: String, default: '' },
    mimeType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    orderNumber: { type: String, default: null },
    ticketId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket', default: null },
    status: { type: String, enum: ['uploading', 'ready'], default: 'uploading', index: true },
    downloadCount: { type: Number, default: 0 },
    lastDownloadedAt: Date,
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

const DeliveryChunkSchema = new mongoose.Schema({
    deliveryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Delivery', required: true, index: true },
    index: { type: Number, required: true },
    data: { type: Buffer, required: true }
});
DeliveryChunkSchema.index({ deliveryId: 1, index: 1 }, { unique: true });

// Richieste di preventivo dal modulo pubblico (senza login).
// Mattia le gestisce da Dashboard -> Preventivi e risponde da li':
// la risposta parte via email al cliente e resta in cronologia.
const QuoteRequestSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, default: '', trim: true, maxlength: 40 },
    projectType: {
        type: String,
        enum: ['sito-web', 'ecommerce', 'bot-automazioni', 'consulenza', 'social', 'check-instagram-identitai', 'altro'],
        default: 'sito-web'
    },
    description: { type: String, required: true, trim: true, maxlength: 4000 },
    budget: { type: String, default: '', trim: true, maxlength: 80 },
    status: { type: String, enum: ['new', 'read', 'replied'], default: 'new', index: true },
    // Codice univoco conversazione email: sta in oggetto e nel
    // Reply-To business.matty47ghigo+preventivo-<codice>@gmail.com,
    // cosi' la risposta email del cliente si aggancia a questo
    // preventivo e a nessun altro.
    threadCode: { type: String, unique: true, sparse: true, index: true },
    outboundMessageIds: [{ type: String }],
    inboundMessageIds: [{ type: String }],
    inboundDedupeKeys: [{ type: String }],
    unreadClientMessages: { type: Number, default: 0 },
    lastClientReplyAt: Date,
    messages: [{
        sender: { type: String, enum: ['client', 'staff'], required: true },
        authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        authorName: { type: String, default: '' },
        content: { type: String, required: true, maxlength: 8000 },
        emailMessageId: { type: String, default: '' },
        dedupeKey: { type: String, default: '' },
        date: { type: Date, default: Date.now }
    }],
    // Notifica email immediata a Mattia su mattiaghigo60@gmail.com
    // (mittente business; risposte cliente importate dalla casella business).
    shareTokenHash: { type: String, default: '' },
    shareExpiresAt: { type: Date, default: null },
    notificationEmailSent: { type: Boolean, default: false },
    notificationEmailError: { type: String, default: '' },
    readAt: Date,
    repliedAt: Date,
    lastMessageAt: { type: Date, default: Date.now },
    // Solo hash dell'IP, per rate limit antispam (mai IP in chiaro).
    ipHash: { type: String, default: '', index: true },
    createdAt: { type: Date, default: Date.now, index: true },
    updatedAt: { type: Date, default: Date.now }
});
QuoteRequestSchema.index({ status: 1, createdAt: -1 });
QuoteRequestSchema.index({ ipHash: 1, createdAt: -1 });
QuoteRequestSchema.index({ email: 1, createdAt: -1 });


// Posizioni lavorative per il team, gestite da Dashboard -> Candidature.
// status: draft = nascosta, open = visibile e candidabile su /candidature,
// closed = chiusa/nascosta. All'inizio nessuna posizione: le crea Mattia.
const JobPositionSchema = new mongoose.Schema({
    title: { type: String, required: true, trim: true, maxlength: 120 },
    department: { type: String, default: '', trim: true, maxlength: 80 },
    category: { type: String, default: 'Altro', trim: true, maxlength: 80, index: true },
    openings: { type: Number, default: 1, min: 1, max: 99 },
    lookingFor: { type: String, default: '', trim: true, maxlength: 4000 },
    location: { type: String, default: 'Da remoto (Italia)', trim: true, maxlength: 120 },
    employmentType: { type: String, default: '', trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 6000 },
    requirements: { type: String, default: '', trim: true, maxlength: 4000 },
    status: { type: String, enum: ['draft', 'open', 'closed'], default: 'draft', index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdAt: { type: Date, default: Date.now, index: true },
    updatedAt: { type: Date, default: Date.now }
});
JobPositionSchema.index({ status: 1, createdAt: -1 });

// Candidature raccolte dal modulo pubblico /candidature (senza login).
// Il CV sta in JobApplicationCv, mai esposto nelle API pubbliche.
const JobApplicationSchema = new mongoose.Schema({
    positionId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobPosition', required: true, index: true },
    positionTitle: { type: String, default: '', trim: true, maxlength: 120 },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, default: '', trim: true, maxlength: 40 },
    city: { type: String, default: '', trim: true, maxlength: 100 },
    experience: { type: String, default: '', trim: true, maxlength: 4000 },
    skills: { type: String, default: '', trim: true, maxlength: 2000 },
    portfolioUrl: { type: String, default: '', trim: true, maxlength: 500 },
    coverLetter: { type: String, default: '', trim: true, maxlength: 4000 },
    cvFileName: { type: String, default: '' },
    cvMimeType: { type: String, default: '' },
    cvSize: { type: Number, default: 0 },
    status: {
        type: String,
        enum: ['new', 'reviewing', 'interview', 'accepted', 'rejected'],
        default: 'new',
        index: true
    },
    notes: { type: String, default: '', trim: true, maxlength: 4000 },
    replies: { type: [{ subject: String, message: String, bookingUrl: String, emailMessageId: String, sentAt: { type: Date, default: Date.now } }], default: [] },
    // Conversazione email candidato: codice univoco in oggetto e
    // Reply-To business+ candidatura-<codice>, risposte importate
    // dalla casella business (come i preventivi), dedupe atomica.
    threadCode: { type: String, unique: true, sparse: true, index: true },
    outboundMessageIds: [{ type: String }],
    inboundMessageIds: [{ type: String }],
    inboundDedupeKeys: [{ type: String }],
    unreadCandidateMessages: { type: Number, default: 0 },
    lastCandidateReplyAt: Date,
    candidateReplies: { type: [{
        subject: String, message: String, emailMessageId: String,
        dedupeKey: String, attachmentNames: [String],
        attachments: [{ attachmentId: { type: mongoose.Schema.Types.ObjectId }, fileName: String, mimeType: String, size: Number }],
        receivedAt: { type: Date, default: Date.now },
    }], default: [] },
    shareTokenHash: { type: String, default: '' },
    shareExpiresAt: { type: Date, default: null },
    notificationEmailSent: { type: Boolean, default: false },
    notificationEmailError: { type: String, default: '' },
    confirmationEmailSent: { type: Boolean, default: false },
    ipHash: { type: String, default: '', index: true },
    createdAt: { type: Date, default: Date.now, index: true },
    updatedAt: { type: Date, default: Date.now }
});
JobApplicationSchema.index({ status: 1, createdAt: -1 });
JobApplicationSchema.index({ positionId: 1, email: 1, createdAt: -1 });
JobApplicationSchema.index({ ipHash: 1, createdAt: -1 });
JobApplicationSchema.index({ positionId: 1, status: 1, createdAt: -1 });
JobApplicationSchema.index({ email: 1, createdAt: -1 });
JobApplicationSchema.index({ outboundMessageIds: 1 });
JobApplicationSchema.index({ inboundMessageIds: 1 });

// File CV (max 3MB, PDF/DOC/DOCX validati lato server): scaricabile
// solo da dashboard con permesso jobs.view, nessun URL pubblico.
const JobApplicationCvSchema = new mongoose.Schema({
    applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobApplication', required: true, unique: true, index: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
});

// Allegati delle risposte email candidato (esempi lavori, screenshot):
// su MongoDB, scaricabili solo da dashboard con jobs.view.
const JobApplicationAttachmentSchema = new mongoose.Schema({
    applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobApplication', required: true, index: true },
    attachmentKey: { type: String, required: true, unique: true, index: true },
    emailMessageId: { type: String, default: '' },
    fileName: { type: String, required: true },
    mimeType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
});

// Ruoli personalizzati per il personale assunto (Assistenza,
// Sviluppatore, Moderatore, Vendite...). Creati e assegnati solo
// dal proprietario; i permessi sono quelli in PERMISSIONS.
const StaffRoleSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, unique: true },
    description: { type: String, default: '', trim: true },
    permissions: [{ type: String, enum: PERMISSIONS }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

// Challenge 2FA pre-login: creata solo dopo il primo fattore
// (password/social/Telegram), monouso, scadenza 5 minuti.
// Nel DB sta solo l'hash SHA-256 del token di challenge e
// dell'eventuale codice email, mai i valori in chiaro.
const TwoFactorChallengeSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attempts: { type: Number, default: 0 },
    emailCodeHash: { type: String, default: null },
    emailCodeExpires: Date,
    emailCodeSends: { type: Number, default: 0 },
    emailCodeLastSentAt: Date,
    // Codice SMS 2FA via TopSMS Verify: qui solo id provider,
    // mai il codice. Max invii limitati lato endpoint.
    smsVerificationId: { type: String, default: null },
    smsCodeSends: { type: Number, default: 0 },
    smsCodeLastSentAt: Date,
    ipHash: { type: String, default: '', index: true },
    expiresAt: { type: Date, required: true },
    usedAt: Date,
    createdAt: { type: Date, default: Date.now }
});
TwoFactorChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

// Dispositivo ricordato dopo login 2FA riuscito (checkbox
// "Ricorda questo dispositivo per 30 giorni"). Nel DB sta solo
// l'hash SHA-256 del token cookie, legato all'utente, con
// scadenza 30 giorni. Revoca: logout, cambio password,
// modifica/disattivazione 2FA o revoca manuale da Sicurezza.
const RememberedDeviceSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userAgent: { type: String, default: '' },
    ipHash: { type: String, default: '', index: true },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now }
});
RememberedDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
RememberedDeviceSchema.index({ userId: 1, expiresAt: 1 });

// Login Telegram tramite bot: token monouso generato dal sito,
// confermato quando l'utente preme Avvia sul bot (/start login_<token>).
// Nel DB sta solo l'hash SHA-256 del token, mai il token in chiaro.
const TelegramLoginTokenSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    // pending = aspetta Avvia; awaiting-contact = aspetta la
    // condivisione obbligatoria del numero; blocked = conflitto.
    status: { type: String, enum: ['pending', 'awaiting-contact', 'confirmed', 'used', 'expired', 'blocked'], default: 'pending', index: true },
    // Numero condiviso col bot (contatto proprio verificato).
    phone: { type: String, default: null },
    // Hash dell'IP che ha chiesto il token (rate limit, niente IP in chiaro).
    ipHash: { type: String, default: '', index: true },
    telegramId: { type: String, default: null },
    telegramUsername: { type: String, default: '' },
    telegramFirstName: { type: String, default: '' },
    telegramLastName: { type: String, default: '' },
    expiresAt: { type: Date, required: true },
    confirmedAt: Date,
    usedAt: Date,
    createdAt: { type: Date, default: Date.now }
});
// Pulizia automatica dei token vecchi (un'ora dopo la scadenza).
TelegramLoginTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });


// Registro attività Dashboard («Attività recente»): eventi
// leggibili (accessi, ticket, account, assistenza, shop,
// preventivi, candidature, sistema). Mai password/codici/token
// o contenuti interi. Retention 365 giorni (TTL su createdAt).
const ActivityLogSchema = new mongoose.Schema({
    category: { type: String, required: true, index: true },
    type: { type: String, required: true },
    description: { type: String, required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorName: { type: String, default: '' },
    actorEmail: { type: String, default: '' },
    targetUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Backfill storico: chiave dedupe unica, rieseguire non duplica.
    dedupeKey: { type: String, default: null },
    historical: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now, expires: 365 * 24 * 3600 },
});
ActivityLogSchema.index({ createdAt: -1 });
ActivityLogSchema.index({ category: 1, createdAt: -1 });
ActivityLogSchema.index({ actorId: 1, createdAt: -1 });
ActivityLogSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });


// Team Media: sezione comune (chat di gruppo + progetti condivisi
// a pipeline) piu' bozze singole e chat singola col proprietario.
// Il membro con permesso teammedia.use vede l'area comune e, per le
// bozze singole, solo le proprie.
const MediaDraftSchema = new mongoose.Schema({
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    authorName: { type: String, default: '' },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    caption: { type: String, default: '', trim: true, maxlength: 5000 },
    attachmentName: { type: String, default: '', maxlength: 200 },
    attachmentUrl: { type: String, default: '', trim: true, maxlength: 500 },
    proposedDate: { type: Date, default: null },
    status: { type: String, enum: ['submitted','approved','changes_requested','rejected'], default: 'submitted', index: true },
    reviewComment: { type: String, default: '', trim: true, maxlength: 2000 },
    reviewedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});
// File allegato a una bozza Team Media (immagine/video, max 3MB):
// su MongoDB, visibile solo ad admin e autore della bozza.
const MediaDraftFileSchema = new mongoose.Schema({
    draftId: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaDraft', required: true, unique: true, index: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
});
// Progetto condiviso Team Media: passa Strategist -> Copywriter ->
// Designer -> Social Media Manager -> Mattia. Le fasi di ruoli senza
// membri vengono saltate (vedi teamMediaPipeline.js): oggi collabora
// solo il Social Media Manager, quindi Mattia -> SMM -> Mattia.
const MediaProjectContributionSchema = new mongoose.Schema({
    text: { type: String, default: '', trim: true, maxlength: 5000 },
    attachmentUrl: { type: String, default: '', trim: true, maxlength: 500 },
    byId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String, default: '' },
    round: { type: Number, default: 1 },
    updatedAt: { type: Date, default: null }
}, { _id: false });
const MediaProjectSchema = new mongoose.Schema({
    title: { type: String, required: true, trim: true, maxlength: 160 },
    brief: { type: String, default: '', trim: true, maxlength: 5000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, default: '' },
    proposedDate: { type: Date, default: null },
    // Fase corrente: strategist|copywriter|designer|social|owner|approved|rejected
    stage: { type: String, default: 'social', index: true },
    round: { type: Number, default: 1 },
    contributions: {
        strategist: { type: MediaProjectContributionSchema, default: () => ({}) },
        copywriter: { type: MediaProjectContributionSchema, default: () => ({}) },
        designer: { type: MediaProjectContributionSchema, default: () => ({}) },
        social: { type: MediaProjectContributionSchema, default: () => ({}) }
    },
    history: [{
        action: { type: String, default: '' },
        fromStage: { type: String, default: '' },
        toStage: { type: String, default: '' },
        byId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        byName: { type: String, default: '' },
        byRole: { type: String, default: '' },
        comment: { type: String, default: '', trim: true, maxlength: 2000 },
        round: { type: Number, default: 1 },
        at: { type: Date, default: Date.now }
    }],
    reviewComment: { type: String, default: '', trim: true, maxlength: 2000 },
    reviewedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});
// Chat di gruppo Team Media: Mattia scrive a tutti i ruoli insieme.
const MediaGroupMessageSchema = new mongoose.Schema({
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    authorName: { type: String, default: '' },
    authorRole: { type: String, default: '' },
    fromOwner: { type: Boolean, default: false },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaProject', default: null },
    text: { type: String, required: true, trim: true, maxlength: 3000 },
    createdAt: { type: Date, default: Date.now, index: true }
});
const MediaMessageSchema = new mongoose.Schema({
    memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    draftId: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaDraft', default: null },
    fromOwner: { type: Boolean, default: false },
    authorName: { type: String, default: '' },
    text: { type: String, required: true, trim: true, maxlength: 3000 },
    createdAt: { type: Date, default: Date.now, index: true }
});

// --- Models ---

const User = mongoose.model('User', UserSchema);
const Ticket = mongoose.model('Ticket', TicketSchema);
const Order = mongoose.model('Order', OrderSchema);
const Stats = mongoose.model('Stats', StatsSchema);
const AdminConfig = mongoose.model('AdminConfig', AdminConfigSchema);
const Product = mongoose.model('Product', ProductSchema);
const Category = mongoose.model('Category', CategorySchema);
const Newsletter = mongoose.model('Newsletter', NewsletterSchema);
const NewsletterPost = mongoose.model('NewsletterPost', NewsletterPostSchema);
const DiscountRedemption = mongoose.model('DiscountRedemption', DiscountRedemptionSchema);
const Delivery = mongoose.model('Delivery', DeliverySchema);
const DeliveryChunk = mongoose.model('DeliveryChunk', DeliveryChunkSchema);
const QuoteRequest = mongoose.model('QuoteRequest', QuoteRequestSchema);
const JobPosition = mongoose.model('JobPosition', JobPositionSchema);
const JobApplication = mongoose.model('JobApplication', JobApplicationSchema);
const JobApplicationCv = mongoose.model('JobApplicationCv', JobApplicationCvSchema);
const JobApplicationAttachment = mongoose.model('JobApplicationAttachment', JobApplicationAttachmentSchema);
const StaffRole = mongoose.model('StaffRole', StaffRoleSchema);
const TelegramLoginToken = mongoose.model('TelegramLoginToken', TelegramLoginTokenSchema);
const TwoFactorChallenge = mongoose.model('TwoFactorChallenge', TwoFactorChallengeSchema);
const RememberedDevice = mongoose.model('RememberedDevice', RememberedDeviceSchema);
const MaintenanceAttempt = mongoose.model('MaintenanceAttempt', MaintenanceAttemptSchema);
const LoginAttempt = mongoose.model('LoginAttempt', LoginAttemptSchema);
const PhoneVerification = mongoose.model('PhoneVerification', PhoneVerificationSchema);
const EmailVerification = mongoose.model('EmailVerification', EmailVerificationSchema);
const SocialCompletion = mongoose.model('SocialCompletion', SocialCompletionSchema);
const PhoneUnlinkBackup = mongoose.model('PhoneUnlinkBackup', PhoneUnlinkBackupSchema);
const MigrationMarker = mongoose.model('MigrationMarker', MigrationMarkerSchema);
const ActivityLog = mongoose.model('ActivityLog', ActivityLogSchema);
const MediaDraft = mongoose.model('MediaDraft', MediaDraftSchema);
const MediaDraftFile = mongoose.model('MediaDraftFile', MediaDraftFileSchema);
const MediaMessage = mongoose.model('MediaMessage', MediaMessageSchema);
const MediaProject = mongoose.model('MediaProject', MediaProjectSchema);
const MediaGroupMessage = mongoose.model('MediaGroupMessage', MediaGroupMessageSchema);

// --- Helpers ---

const getAdminStatus = async () => {
    let config = await AdminConfig.findOne();
    if (!config) {
        config = await AdminConfig.create({});
    }
    return config;
};

const incrementVisitors = async (isLogged = false) => {
    const update = { $inc: { visitors: 1 } };
    if (isLogged) {
        update.$inc.loggedVisitors = 1;
    } else {
        update.$inc.guestVisitors = 1;
    }
    await Stats.findOneAndUpdate({}, update, { upsert: true, new: true });
};

// --- Seed Products Function ---

async function seedProducts() {
    try {
        const defaultProducts = [
            { id: 'creazione-sito-web', category: 'web-editing', title: 'Creazione Sito Web', description: 'Sito web moderno e responsivo.', price: 'Da €299', priceValue: 299, features: ['Design personalizzato', 'Responsivo', 'SEO base'] },
            { id: 'modernizzazione-sito', category: 'web-editing', title: 'Modernizzazione Sito Web', description: 'Rinnovo completo del tuo sito esistente.', price: 'Da €149', priceValue: 149, features: ['Restyling', 'Performance', 'Mobile'] },
            { id: 'sitoweb-minecraft-rp', category: 'web-editing', title: 'Sito Web Minecraft/Roleplay', description: 'Sito web dedicato a server Minecraft.', price: 'Da €199', priceValue: 199, features: ['Autenticazione', 'Store', 'Status live'] },
            { id: 'bot-discord', category: 'bot', title: 'Bot Discord', description: 'Bot Discord personalizzato.', price: 'Da €49', priceValue: 49, features: ['Comandi', 'Moderazione'] },
            { id: 'bot-telegram', category: 'bot', title: 'Bot Telegram', description: 'Bot Telegram per community.', price: 'Da €39', priceValue: 39, features: ['Comandi', 'Notifiche'] },
            { id: 'bot-minecraft', category: 'bot', title: 'Plugin Discord-MC', description: 'Bridge Minecraft-Discord.', price: 'Da €29', priceValue: 29, features: ['Chat sync', 'Rich presence'] },
            { id: 'setup-database', category: 'settaggi', title: 'Configurazione Database', description: 'Setup database MySQL/PostgreSQL.', price: 'Da €29', priceValue: 29, features: ['Installazione', 'Backup'] },
            { id: 'setup-discord-server', category: 'settaggi', title: 'Setup Discord Server', description: 'Configurazione server Discord.', price: 'Da €49', priceValue: 49, features: ['Canali', 'Ruoli'] },
            { id: 'setup-vps', category: 'settaggi', title: 'Configurazione VPS', description: 'Setup e ottimizzazione VPS.', price: 'Da €59', priceValue: 59, features: ['Firewall', 'SSL', 'Nginx'] },
            { id: 'setup-web-server', category: 'settaggi', title: 'Setup Web Server', description: 'Configurazione Nginx/Apache.', price: 'Da €49', priceValue: 49, features: ['Server ottimizzato', 'Cache'] },
            { id: 'setup-minecraft-server', category: 'settaggi', title: 'Setup Minecraft Server', description: 'Server Minecraft ottimizzato.', price: 'Da €39', priceValue: 39, features: ['Paper/Spigot', 'Anti-lag'] },
            { id: 'server-minecraft', category: 'server', title: 'Minecraft Hosting', description: 'Hosting server Minecraft.', price: '€5-25/mese', priceValue: 5, features: ['DDoS protection'], plans: [{ name: 'Basic', slots: 10, price: '€5/mese' }, { name: 'Standard', slots: 25, price: '€10/mese' }] },
            { id: 'server-discord', category: 'server', title: 'Discord Server Pro', description: 'Setup server Discord professionale.', price: 'Da €79', priceValue: 79, features: ['Design premium', 'Bot'] },
            { id: 'consulenza-sviluppo', category: 'consulenze', title: 'Consulenza Sviluppo', description: 'Sessione consulenza software.', price: '€30/ora', priceValue: 30, features: ['Code review', 'Architettura'] },
            { id: 'consulenza-infra', category: 'consulenze', title: 'Consulenza Infrastruttura', description: 'Consulenza IT e sicurezza.', price: '€40/ora', priceValue: 40, features: ['Cloud', 'Sicurezza'] },
            { id: 'consulenza-gaming', category: 'consulenze', title: 'Consulenza Gaming', description: 'Per community gaming.', price: '€25/ora', priceValue: 25, features: ['Strategia', 'Monetizzazione'] }
        ];

        const count = await Product.countDocuments();
        if (count === 0) {
            console.log('Seeding products...');
            await Product.insertMany(defaultProducts);
            console.log(`✅ ${defaultProducts.length} products seeded!`);
        } else {
            console.log(`Products: ${count} items`);
        }
    } catch (error) {
        console.error('Seed error:', error.message);
    }
}

// --- Connect & Seed ---

// Correzione dati mirata e reversibile: admin solo Mattia.
// Non cancella utenti/ordini; rimette isAdmin=false agli altri
// account segnati admin e isAdmin=true all'account di Mattia.
let adminRolesFixPromise = null;
function fixAdminRoles() {
    // Una sola volta per istanza; chi chiama puo' attenderla.
    if (!adminRolesFixPromise) adminRolesFixPromise = fixAdminRolesOnce();
    return adminRolesFixPromise;
}
async function fixAdminRolesOnce() {
    try {
        const before = await User.countDocuments({ isAdmin: true });
        const demoted = await User.updateMany(
            { isAdmin: true, email: { $not: new RegExp(`^${ADMIN_EMAIL.replace(/\./g, '\\.')}$`, 'i') } },
            { $set: { isAdmin: false } },
        );
        await User.updateOne(
            { email: new RegExp(`^${ADMIN_EMAIL.replace(/\./g, '\\.')}$`, 'i') },
            { $set: { isAdmin: true } },
        );
        const after = await User.countDocuments({ isAdmin: true });
        console.log(`Admin roles: prima=${before} rimossi=${demoted.modifiedCount || 0} dopo=${after}`);
    } catch (error) {
        console.error('Admin roles fix error:', error.message);
    }
}

// Controllo duplicati account multi-metodo: solo conteggi nei log,
// nessun dato personale. Email duplicate esatte sono gia' impedite
// dall'indice unique; qui cerchiamo varianti maiuscole/minuscole e
// identita' social collegate a piu' account.
async function logAccountDuplicates() {
    try {
        const emailGroups = await User.aggregate([
            { $group: { _id: { $toLower: '$email' }, count: { $sum: 1 } } },
            { $match: { count: { $gt: 1 } } },
            { $count: 'groups' },
        ]);
        let linkedDuplicates = 0;
        for (const provider of ['google', 'github', 'discord', 'telegram']) {
            const groups = await User.aggregate([
                { $match: { [`linkedAccounts.${provider}`]: { $nin: [null, ''] } } },
                { $group: { _id: `$linkedAccounts.${provider}`, count: { $sum: 1 } } },
                { $match: { count: { $gt: 1 } } },
                { $count: 'groups' },
            ]);
            linkedDuplicates += groups[0]?.groups || 0;
        }
        console.log(`Account duplicati: email=${emailGroups[0]?.groups || 0} identitaSocial=${linkedDuplicates}`);
    } catch (error) {
        console.error('Account duplicates check error:', error.message);
    }
}

// --- Immagine profilo: priorita' manuale > Google > altro social ---
// Gli avatar generati con le iniziali non sono una foto vera e non
// devono mai sostituire una foto esistente.
const isGeneratedAvatar = (picture) => /^https?:\/\/ui-avatars\.com\//i.test(String(picture || ''))
    || /cdn\.discordapp\.com\/embed\/avatars\//i.test(String(picture || ''));
const cleanPicture = (picture) => {
    const value = String(picture || '').trim();
    return value && !isGeneratedAvatar(value) ? value : null;
};

// Account creati prima dei campi separati: riconosci l'origine
// della foto gia' salvata, senza perderla.
const inferLegacyPicture = (user) => {
    if (!user || user.manualPicture || user.googlePicture || user.fallbackPicture) return;
    const picture = cleanPicture(user.picture);
    if (!picture) {
        user.picture = null;
        user.pictureSource = null;
        return;
    }
    if (picture.startsWith('data:image/')) {
        user.manualPicture = picture;
        user.pictureSource = 'manual';
    } else if (/googleusercontent\.com/i.test(picture)) {
        user.googlePicture = picture;
        user.pictureSource = 'google';
    } else if (/avatars\.githubusercontent\.com/i.test(picture)) {
        user.fallbackPicture = picture;
        user.fallbackPictureSource = 'github';
        user.pictureSource = 'github';
    } else if (/cdn\.discordapp\.com\/avatars\//i.test(picture)) {
        user.fallbackPicture = picture;
        user.fallbackPictureSource = 'discord';
        user.pictureSource = 'discord';
    } else if (user.linkedAccounts?.google || user.provider === 'google') {
        // Foto esterna su account Google: era quella Google prima
        // che altri login potessero sovrascriverla.
        user.googlePicture = picture;
        user.pictureSource = 'google';
    } else {
        user.fallbackPicture = picture;
        user.fallbackPictureSource = user.provider && user.provider !== 'standard' ? user.provider : null;
        user.pictureSource = user.fallbackPictureSource;
    }
};

const refreshEffectivePicture = (user) => {
    if (!user) return user;
    inferLegacyPicture(user);
    if (user.manualPicture) {
        user.picture = user.manualPicture;
        user.pictureSource = 'manual';
    } else if (user.googlePicture) {
        user.picture = user.googlePicture;
        user.pictureSource = 'google';
    } else if (user.fallbackPicture) {
        user.picture = user.fallbackPicture;
        user.pictureSource = user.fallbackPictureSource || null;
    } else {
        user.picture = null;
        user.pictureSource = null;
    }
    return user;
};

// Login/collegamento social: Google aggiorna la sua foto (se
// Mattia la cambia su Google, al prossimo login Google il sito
// segue); Telegram/GitHub/Discord aggiornano solo la riserva e
// non toccano mai foto manuale o Google.
const applySocialPicture = (user, provider, picture) => {
    if (!user) return user;
    inferLegacyPicture(user);
    const value = cleanPicture(picture);
    if (value && provider === 'google') {
        user.googlePicture = value;
    } else if (value && provider && provider !== 'google') {
        user.fallbackPicture = value;
        user.fallbackPictureSource = provider;
    }
    return refreshEffectivePicture(user);
};

let mongoConnectPromise = null;
let mongoStartupDone = false;
function ensureMongoConnection() {
    if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose.connection);
    if (!mongoConnectPromise) {
        mongoConnectPromise = mongoose.connect(MONGODB_URI, {
            serverSelectionTimeoutMS: 8000,
            connectTimeoutMS: 8000,
            maxPoolSize: 5,
            family: 4,
        }).then(async () => {
            console.log('Connected to MongoDB');
            if (!mongoStartupDone) {
                mongoStartupDone = true;
                await fixAdminRoles();
                await logAccountDuplicates();
                await seedProducts();
            }
            return mongoose.connection;
        }).catch(err => {
            mongoConnectPromise = null;
            console.error('MongoDB connection error:', err.message);
            throw err;
        });
    }
    return mongoConnectPromise;
}
ensureMongoConnection().catch(() => {});

module.exports = {
    User,
    Ticket,
    Order,
    Stats,
    AdminConfig,
    Product,
    Category,
    Newsletter,
    NewsletterPost,
    DiscountRedemption,
    Delivery,
    DeliveryChunk,
    QuoteRequest,
    JobPosition,
    JobApplication,
    JobApplicationCv,
    JobApplicationAttachment,
    StaffRole,
    TelegramLoginToken,
    TwoFactorChallenge,
    RememberedDevice,
    MaintenanceAttempt,
    LoginAttempt,
    PhoneVerification,
    EmailVerification,
    SocialCompletion,
    PhoneUnlinkBackup,
    MigrationMarker,
    ActivityLog,
    MediaDraft,
    MediaDraftFile,
    MediaMessage,
    MediaProject,
    MediaGroupMessage,
    PERMISSIONS,
    getAdminStatus,
    incrementVisitors,
    ADMIN_EMAIL,
    isAdminEmail,
    fixAdminRoles,
    cleanPicture,
    refreshEffectivePicture,
    applySocialPicture,
    mongoose,
    ensureMongoConnection
};
