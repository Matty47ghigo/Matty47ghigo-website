// Better Stack heartbeats: verifica i servizi Studios e pinga Better Stack
// solo se il controllo corrispondente va a buon fine.
// Gli URL di ping sono segreti e vivono solo nelle env vars su Vercel.
const SITE_URL = process.env.SITE_URL || 'https://matty47ghigo-studios.it';

const SERVICES = [
  { name: 'Sito web', env: 'BETTERSTACK_HEARTBEAT_SITO_WEB', path: '/', expect: [200] },
  { name: 'API prodotti', env: 'BETTERSTACK_HEARTBEAT_API_PRODOTTI', path: '/api/products', expect: [200] },
  { name: 'API Newsletter', env: 'BETTERSTACK_HEARTBEAT_API_NEWSLETTER', path: '/api/newsletter/posts', expect: [200] },
  { name: 'API Auth', env: 'BETTERSTACK_HEARTBEAT_API_AUTH', path: '/api/auth/status', expect: [200] },
  { name: 'API Feedback', env: 'BETTERSTACK_HEARTBEAT_API_FEEDBACK', path: '/api/feedback/recent', expect: [200] },
  // Le statistiche sono protette: senza token la route risponde 401.
  { name: 'API Statistiche', env: 'BETTERSTACK_HEARTBEAT_API_STATISTICHE', path: '/api/stats', expect: [200, 401] },
  { name: 'Shop', env: 'BETTERSTACK_HEARTBEAT_SHOP', path: '/api/categories', expect: [200] },
  { name: 'Consulenze', env: 'BETTERSTACK_HEARTBEAT_CONSULENZE', path: '/api/categories', expect: [200], includes: 'consulenze' },
];

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkAndPing(service) {
  const pingUrl = process.env[service.env];
  const result = { service: service.name, ok: false, status: null, pinged: false };
  if (!pingUrl) {
    result.error = 'missing env ' + service.env;
    return result;
  }
  try {
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetchWithTimeout(SITE_URL + service.path, {
        headers: { 'User-Agent': 'Studios-Heartbeat/1.0' },
      });
      if (service.expect.includes(response.status)) break;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 3000));
    }
    result.status = response.status;
    const body = await response.text();
    result.ok = service.expect.includes(response.status) &&
      (!service.includes || body.toLowerCase().includes(service.includes));
    if (result.ok) {
      const ping = await fetchWithTimeout(pingUrl, {
        headers: { 'User-Agent': 'Studios-Heartbeat/1.0' },
      });
      result.pinged = ping.ok;
      if (!ping.ok) result.error = 'ping status ' + ping.status;
    }
  } catch (error) {
    result.error = error && error.message ? error.message : 'check failed';
  }
  return result;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== 'Bearer ' + secret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const results = await Promise.all(SERVICES.map(checkAndPing));
  const allOk = results.every((r) => r.ok && r.pinged);
  return res.status(allOk ? 200 : 502).json({ ok: allOk, results });
};
