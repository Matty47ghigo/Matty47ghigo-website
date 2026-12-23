// Tipi di progetto del modulo preventivo pubblico.
// Il check gratuito della collaborazione IdentitAI e' selezionabile
// solo fino al 30 aprile 2027, fine giornata Europe/Rome (CEST).
const PROJECT_TYPES = [
    'sito-web',
    'ecommerce',
    'bot-automazioni',
    'consulenza',
    'social',
    'check-instagram-identitai',
    'altro',
];
const IDENTITAI_CHECK_VALUE = 'check-instagram-identitai';
const IDENTITAI_CHECK_LABEL = 'Check profilo Instagram — collaborazione IdentitAI (valido fino al 30 aprile 2027)';
const IDENTITAI_CHECK_EXPIRES_AT = Date.UTC(2027, 3, 30, 21, 59, 59, 999);
const isIdentitaiCheckExpired = (now = Date.now()) => now > IDENTITAI_CHECK_EXPIRES_AT;

module.exports = {
    PROJECT_TYPES,
    IDENTITAI_CHECK_VALUE,
    IDENTITAI_CHECK_LABEL,
    IDENTITAI_CHECK_EXPIRES_AT,
    isIdentitaiCheckExpired,
};
