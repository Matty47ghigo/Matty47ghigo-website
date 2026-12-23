// Logica pura "Ricorda questo dispositivo per 30 giorni".
// Il token in chiaro sta solo nel cookie httpOnly del browser;
// nel DB viene salvato esclusivamente il suo hash SHA-256.
const REMEMBERED_DEVICE_COOKIE = 'remembered_device';
const REMEMBERED_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const isRememberedDeviceToken = (token) => /^[A-Za-z0-9_-]{43}$/.test(String(token || ''));

const rememberedDeviceCookieOptions = (maxAge = REMEMBERED_DEVICE_TTL_MS) => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
});

const rememberedDeviceExpiresAt = (now = Date.now()) => new Date(now + REMEMBERED_DEVICE_TTL_MS);

const rememberedSessionTtlMs = (expiresAt, now = Date.now()) => {
    const remaining = new Date(expiresAt).getTime() - now;
    if (!Number.isFinite(remaining) || remaining <= 0) return 0;
    return Math.min(REMEMBERED_DEVICE_TTL_MS, remaining);
};

module.exports = {
    REMEMBERED_DEVICE_COOKIE,
    REMEMBERED_DEVICE_TTL_MS,
    DEFAULT_SESSION_TTL_MS,
    isRememberedDeviceToken,
    rememberedDeviceCookieOptions,
    rememberedDeviceExpiresAt,
    rememberedSessionTtlMs,
};
