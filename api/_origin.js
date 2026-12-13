// Which pages may call this site's /api: its own pages, and the BolKhata Android app
// (Capacitor serves the app's files from https://localhost on the phone).
// A brake, not a lock: a non-browser client can send any Origin.
const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

export function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  try {
    if (new URL(origin).host === req.headers.host || APP_ORIGINS.has(origin)) return origin;
  } catch { /* not a URL */ }
  return null;
}

// CORS for the Android app. Returns true when the request was a preflight and is answered.
export function cors(req, res) {
  const origin = allowedOrigin(req);
  if (origin) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
  }
  if (req.method === 'OPTIONS') {
    res.status(origin ? 204 : 403).end();
    return true;
  }
  return false;
}
