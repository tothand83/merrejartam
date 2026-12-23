// Merre jártam: kis Node-szerver külső csomagok nélkül (Node 20+).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PASSWORD = process.env.APP_PASSWORD || '';
const PROD = !!process.env.RENDER || process.env.NODE_ENV === 'production';
if (!PASSWORD) { console.error('Hiányzik az APP_PASSWORD környezeti változó, enélkül nem indulok el.'); process.exit(1); }

/* ---- tárolás: egyetlen JSON fájl, napi biztonsági másolattal ---- */
const FILE = path.join(DATA, 'events.json'), BACK = path.join(DATA, 'backup');
fs.mkdirSync(BACK, { recursive: true });
// Hibás fájlnál inkább álljon le, mint hogy üres adatokkal felülírja.
let events = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
function persist(next) {
  const day = path.join(BACK, `events-${new Date().toISOString().slice(0, 10)}.json`);
  if (fs.existsSync(FILE) && !fs.existsSync(day)) {
    fs.copyFileSync(FILE, day);
    for (const f of fs.readdirSync(BACK).sort().slice(0, -30)) fs.unlinkSync(path.join(BACK, f));
  }
  const tmp = FILE + '.tmp', fd = fs.openSync(tmp, 'w');
  fs.writeFileSync(fd, JSON.stringify(next, null, 1)); fs.fsyncSync(fd); fs.closeSync(fd);
  fs.renameSync(tmp, FILE);
  events = next;
}

/* ---- belépés: aláírt süti, jelszócserénél minden belépés érvényét veszti ---- */
const KEY = crypto.createHash('sha256').update((process.env.SESSION_SECRET || '') + '\0' + PASSWORD).digest();
const sign = s => crypto.createHmac('sha256', KEY).update(s).digest('base64url');
const same = (a, b) => { const h = x => crypto.createHmac('sha256', KEY).update(String(x)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };
const DAYS = 60;
const cookie = (v, age) => `mj=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${PROD ? '; Secure' : ''}`;
function authed(req) {
  const m = /(?:^|;\s*)mj=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
  return !!m && +m[1] > Date.now() && same(m[2], sign(m[1]));
}
let fails = []; // hibás próbálkozások az utolsó 15 percben, összesen
const blocked = () => (fails = fails.filter(t => t > Date.now() - 9e5)).length >= 20;

/* ---- helykereső: OpenStreetMap Nominatim, legfeljebb 1 kérés/mp ---- */
const geoCache = new Map(); let queue = Promise.resolve();
const geocode = q => geoCache.has(q) ? Promise.resolve(geoCache.get(q)) : (queue = queue.catch(() => {}).then(async () => {
  if (geoCache.has(q)) return geoCache.get(q);
  await new Promise(r => setTimeout(r, 1100));
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', limit: '1', 'accept-language': 'hu' }),
    { headers: { 'User-Agent': `merre-jartam/1.0 (${process.env.RENDER_EXTERNAL_URL || 'sajat hasznalat'})` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('nominatim ' + r.status);
  const x = (await r.json())[0], out = x ? { lat: +x.lat, lon: +x.lon } : null;
  geoCache.set(q, out); return out;
}));

const page = f => fs.readFileSync(path.join(ROOT, 'public', f));
const INDEX = page('index.html'), LOGIN = page('login.html').toString();
const send = (res, code, body, type = 'application/json; charset=utf-8', h = {}) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...h });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const html = 'text/html; charset=utf-8';
async function read(req, max = 262144) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('túl nagy'), { status: 413 }); parts.push(c); }
  return Buffer.concat(parts).toString('utf8');
}
const login = (res, code, msg = '') => send(res, code, LOGIN.replace('<!--msg-->', msg), html);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname, M = req.method;
    if (p === '/healthz') return send(res, 200, { ok: true });
    if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', 'text/plain');
    if (p === '/login' && M === 'POST') {
      if (blocked()) return login(res, 429, 'Túl sok hibás próbálkozás. Várj 15 percet.');
      const pw = new URLSearchParams(await read(req, 4096)).get('password') || '';
      if (!same(pw, PASSWORD)) { fails.push(Date.now()); return login(res, 401, 'Hibás jelszó.'); }
      const exp = String(Date.now() + DAYS * 864e5);
      return send(res, 303, '', html, { Location: '/', 'Set-Cookie': cookie(exp + '.' + sign(exp), DAYS * 86400) });
    }
    if (p === '/logout' && M === 'POST') return send(res, 303, '', html, { Location: '/', 'Set-Cookie': cookie('', 0) });
    if (!authed(req)) return p.startsWith('/api/') ? send(res, 401, { error: 'login' }) : login(res, p === '/' ? 200 : 404);

    if (p === '/' && M === 'GET') return send(res, 200, INDEX, html);
    if (p === '/api/events' && M === 'GET') return send(res, 200, events);
    if (p === '/api/geocode' && M === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
      if (!q) return send(res, 400, { error: 'q' });
      try { return send(res, 200, { hit: await geocode(q) }); } catch (e) { console.warn(e.message); return send(res, 502, { error: 'geocode' }); }
    }
    const id = /^\/api\/events\/([a-zA-Z0-9][\w-]{0,63})$/.exec(p)?.[1];
    if (id && M === 'PUT') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'json' });
      let d; try { d = JSON.parse(await read(req)); } catch (e) { return send(res, e.status || 400, { error: 'body' }); }
      if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.title !== 'string') return send(res, 400, { error: 'body' });
      persist({ ...events, [id]: d }); return send(res, 200, { ok: true });
    }
    if (id && M === 'DELETE') { if (Object.hasOwn(events, id)) { const { [id]: _, ...rest } = events; persist(rest); } return send(res, 200, { ok: true }); }
    send(res, 404, { error: 'not found' });
  } catch (e) { console.error(e); if (!res.headersSent) send(res, e.status || 500, { error: 'server' }); }
});
server.listen(PORT, '0.0.0.0', () => console.log(`Merre jártam: http://localhost:${PORT} (adatok: ${DATA})`));
process.on('SIGTERM', () => process.exit(0)); // az írások szinkronok, nincs mit bevárni
