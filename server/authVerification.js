// Logica pura verifica contatti + metodi 2FA (testabile senza DB).
// L'utente puo' abilitare TUTTI e tre i metodi 2FA (app, email,
// SMS) e scegliere al login quale usare in quel momento.
const TWO_FACTOR_METHODS = ['totp', 'email', 'sms'];

const isRealEmail = (email) => {
    const clean = String(email || '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && !clean.endsWith('@telegram.user');
};

// Metodi 2FA effettivi: array salvato se presente; account vecchi
// con 2FA attiva e array vuoto = app + email (comportamento prima
// di questa modifica, nessuna chiusura fuori).
const effectiveTwoFactorMethods = (user) => {
    if (!user?.isTwoFactorEnabled) return [];
    const saved = (user.twoFactorMethods || []).filter((m) => TWO_FACTOR_METHODS.includes(m));
    if (saved.length) return [...new Set(saved)];
    return ['totp', 'email'];
};

const emailIsVerified = (user) => !!(
    user && isRealEmail(user.email)
    && (user.emailVerifiedAt || user.isVerified)
);

// Disponibilita' reale di ciascun metodo per questo account.
const twoFactorAvailability = (user, { smsConfigured = false } = {}) => ({
    totp: !!user?.twoFactorSecret,
    email: emailIsVerified(user),
    sms: !!(user?.phone && user?.phoneVerifiedAt && smsConfigured),
});

const maskEmail = (email) => {
    const clean = String(email || '');
    const [local, domain] = clean.split('@');
    if (!local || !domain) return null;
    return `${local.slice(0, 2)}***@${domain}`;
};
const maskPhone = (phone) => {
    const clean = String(phone || '');
    if (clean.length < 6) return null;
    return `${clean.slice(0, 3)} *** *** ${clean.slice(-3)}`;
};

// Cosa manca per email+numero verificati (prompt gentile account
// esistenti, completamento obbligatorio nuovi social).
const contactCompletion = (user) => {
    const needsEmail = !emailIsVerified(user);
    const needsPhone = !(user?.phone && user?.phoneVerifiedAt);
    return {
        needsEmail,
        needsPhone,
        complete: !needsEmail && !needsPhone,
        emailVerified: emailIsVerified(user),
        phoneVerified: !!(user?.phone && user?.phoneVerifiedAt),
    };
};

module.exports = {
    TWO_FACTOR_METHODS,
    isRealEmail,
    effectiveTwoFactorMethods,
    emailIsVerified,
    twoFactorAvailability,
    maskEmail,
    maskPhone,
    contactCompletion,
};
