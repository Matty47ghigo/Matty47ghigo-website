// Verifica numero via SMS con TopSMS Verify API.
// Documentazione ufficiale: https://topsms.eu/docs (sezione Verify API)
// - POST https://www.topsms.cz/api/verify/send  { to, brand, locale, length, ttl }
// - POST https://www.topsms.cz/api/verify/check { id, code }
// Auth: Authorization: Bearer <clientId>:<secret>
// La chiave completa (clientId:secret) sta SOLO nella env
// TOPSMS_API_KEY su Vercel, mai nel repo e mai nei log.
// TopSMS genera il codice e ne conserva solo un fingerprint HMAC:
// noi non generiamo, non salviamo e non logghiamo mai il codice.
// Nessun campo "from": senza alias AGCOM l'SMS parte col mittente
// predefinito/numerico, il nome Studios e' nel testo (brand).
const axios = require('axios');

const TOPSMS_BASE_URL = 'https://www.topsms.cz';
const BRAND = 'Matty47ghigo Studios';

// Normalizza la env: tollera virgolette, prefisso "Bearer " e spazi/a
// capo incollati per errore da dashboard. Formato atteso clientId:secret.
const getApiKey = () => String(process.env.TOPSMS_API_KEY || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/\s+/g, '');

// Attiva solo con chiave nel formato clientId:secret.
const isSmsVerificationConfigured = () => {
    const key = getApiKey();
    const sep = key.indexOf(':');
    return sep > 0 && sep < key.length - 1;
};

class TopSmsError extends Error {
    constructor(message, { status = 502, code = 'sms_provider_error', retryAfterSeconds = null } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

// Traduce gli errori TopSMS in messaggi italiani sicuri, senza
// esporre dettagli interni o la chiave.
const mapProviderError = (status, data) => {
    const providerCode = String(data?.code || '');
    if (status === 429 || providerCode.includes('rate')) {
        return new TopSmsError('Troppi codici richiesti: aspetta un po\' e riprova.', { status: 429, code: 'sms_rate_limited', retryAfterSeconds: 60 });
    }
    if (status === 402 || providerCode === 'insufficient_credit') {
        return new TopSmsError('Verifica SMS temporaneamente non disponibile. Riprova piu\' tardi.', { status: 503, code: 'sms_insufficient_credit' });
    }
    if (status === 401 || status === 403) {
        // Chiave/scope/account non approvato/mittente: configurazione
        // da sistemare lato Studios, non colpa dell'utente.
        return new TopSmsError('Verifica SMS non ancora attiva. Riprova piu\' tardi.', { status: 503, code: 'sms_configuration_error' });
    }
    if (status === 400) {
        return new TopSmsError('Numero di telefono non valido per l\'invio SMS: controllalo e riprova.', { status: 400, code: 'sms_invalid_number' });
    }
    return new TopSmsError('Invio SMS non riuscito. Riprova tra qualche minuto.', { status: 502, code: 'sms_provider_error' });
};

const callTopSms = async (pathName, body, { idempotencyKey = null, httpClient = axios } = {}) => {
    if (!isSmsVerificationConfigured()) {
        throw new TopSmsError('Verifica SMS non ancora attiva.', { status: 503, code: 'sms_not_configured' });
    }
    let response;
    try {
        response = await httpClient.post(`${TOPSMS_BASE_URL}${pathName}`, body, {
            timeout: 10000,
            validateStatus: () => true,
            headers: {
                Authorization: `Bearer ${getApiKey()}`,
                'Content-Type': 'application/json',
                ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
            },
        });
    } catch (err) {
        console.error(`TopSMS ${pathName} network error: ${String(err?.code || 'unknown').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`);
        throw new TopSmsError('Invio SMS non riuscito. Riprova tra qualche minuto.', { status: 502, code: 'sms_provider_error' });
    }
    const data = response?.data || {};
    if (response.status < 200 || response.status >= 300 || data.ok === false) {
        // Log diagnostico sanitizzato: solo endpoint, HTTP status e
        // codice macchina provider. Mai chiave, numero, codice o body.
        const providerCode = String(data?.code || 'none').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
        const keyParts = getApiKey().split(':');
        console.error(`TopSMS ${pathName} failed: http=${response.status} providerCode=${providerCode} keyParts=${keyParts.length} clientLen=${(keyParts[0] || '').length} secretLen=${(keyParts[1] || '').length}`);
        throw mapProviderError(response.status, data);
    }
    return data;
};

// Invia un codice di 6 cifre, valido 5 minuti, testo in italiano
// con brand Matty47ghigo Studios (un solo segmento SMS).
const sendPhoneVerificationCode = async (phone, { idempotencyKey = null, httpClient } = {}) => {
    const data = await callTopSms('/api/verify/send', {
        to: phone,
        brand: BRAND,
        locale: 'it',
        length: 6,
        ttl: 300,
    }, { idempotencyKey, httpClient });
    if (!data.id) {
        throw new TopSmsError('Invio SMS non riuscito. Riprova tra qualche minuto.', { status: 502, code: 'sms_provider_error' });
    }
    return { verificationId: String(data.id), expiresAt: data.expiresAt || null };
};

// Controlla il codice inserito dall'utente. Un codice sbagliato
// torna HTTP 200 con valid:false: si decide dal campo valid.
const checkPhoneVerificationCode = async (verificationId, code, { httpClient } = {}) => {
    const data = await callTopSms('/api/verify/check', {
        id: verificationId,
        code: String(code || '').trim(),
    }, { httpClient });
    return {
        valid: data.valid === true && data.status === 'approved',
        status: String(data.status || ''),
        attemptsLeft: typeof data.attemptsLeft === 'number' ? data.attemptsLeft : null,
    };
};

module.exports = {
    isSmsVerificationConfigured,
    sendPhoneVerificationCode,
    checkPhoneVerificationCode,
    TopSmsError,
};
