// Merre jártam: kis Node-szerver külső csomagok nélkül (Node 20+).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { findLinks } from './links.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PASSWORD = process.env.APP_PASSWORD || '';
const GUEST = process.env.GUEST_PASSWORD || ''; // nem kötelező: csak olvasó belépés, a privát jegyzetek nélkül
const PROD = !!process.env.RENDER || process.env.NODE_ENV === 'production';
const PRIVATE = process.env.PRIVATE_PASSWORD || ''; // a privát jegyzetek külön jelszava
if (PRIVATE && (PRIVATE === PASSWORD || PRIVATE === GUEST)) { console.error('A PRIVATE_PASSWORD legyen más, mint a belépési jelszavak.'); process.exit(1); }
if (GUEST && GUEST === PASSWORD) { console.error('A GUEST_PASSWORD nem lehet ugyanaz, mint az APP_PASSWORD.'); process.exit(1); }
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
const token = (exp, role) => exp + role + '.' + sign(role ? exp + role + GUEST : exp);
// '' = nincs belépve, 'admin' vagy 'guest'
function authed(req) {
  const m = /(?:^|;\s*)mj=(\d+)(g?)\.([\w-]+)/.exec(req.headers.cookie || '');
  if (!m || +m[1] <= Date.now() || (m[2] && !GUEST) || !same(m[0].split('=')[1], token(m[1], m[2]))) return '';
  return m[2] ? 'guest' : 'admin';
}
// Privát jegyzetek: külön, rövid életű süti. Nélküle csak annyi látszik, hogy van ilyen jegyzet.
const PRIV_MIN = 30, trash = new Map();
const privToken = exp => exp + '.' + sign(exp + 'p' + PRIVATE);
const privUntil = req => { const m = /(?:^|;\s*)mjp=(\d+)\.[\w-]+/.exec(req.headers.cookie || ''); return PRIVATE && m && +m[1] > Date.now() && same(m[0].split('=')[1], privToken(m[1])) ? +m[1] : 0; };
const privCookie = (v, age) => cookie(v, age).replace(/^mj=/, 'mjp=');
let privFails = [];
const view = (all, role, open) => Object.fromEntries(Object.entries(all).map(([k, { priv, ...e }]) => [k, role !== 'admin' || !priv ? e : open ? { ...e, priv, hasPriv: true } : { ...e, hasPriv: true }]));
let fails = []; // hibás próbálkozások az utolsó 15 percben, összesen
const blocked = () => (fails = fails.filter(t => t > Date.now() - 9e5)).length >= 20;

/* ---- helykereső: OpenStreetMap (Nominatim, legfeljebb 1 kérés/mp; ha nincs találat, Photon) ---- */
const cache = new Map(); let queue = Promise.resolve();
const get = async u => {
  const r = await fetch(u, { headers: { 'User-Agent': `merre-jartam/1.1 (${process.env.RENDER_EXTERNAL_URL || 'sajat hasznalat'})` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(new URL(u).host + ' ' + r.status);
  return r.json();
};
const uniq = l => [...new Set(l.filter(Boolean))];
const hit = (name, city, rest, lat, lon) => ({ name: uniq([name || rest[0], city]).join(', '), label: uniq([...rest]).join(', '), lat: +(+lat).toFixed(6), lon: +(+lon).toFixed(6) });
async function lookup(q) {
  let out = [], err;
  try {
    out = (await get('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', limit: '6', addressdetails: '1', 'accept-language': 'hu' })))
      .map(x => { const a = x.address || {}, city = a.city || a.town || a.village || a.municipality; return hit(x.name, city, String(x.display_name).split(', ').slice(0, 7), x.lat, x.lon); });
  } catch (e) { err = e; console.warn('Helykereső:', e.message); }
  if (!out.length) try {
    out = (await get('https://photon.komoot.io/api/?' + new URLSearchParams({ q, limit: '6' }))).features
      .map(({ properties: a, geometry: g }) => hit(a.name, a.city, [a.name, [a.street, a.housenumber].filter(Boolean).join(' '), a.city, a.country], g.coordinates[1], g.coordinates[0]));
    err = null;
  } catch (e) { err ||= e; }
  if (err) throw err;
  return out.filter((h, i) => Number.isFinite(h.lat) && Number.isFinite(h.lon) && out.findIndex(o => o.name === h.name && Math.abs(o.lat - h.lat) < .003 && Math.abs(o.lon - h.lon) < .003) === i);
}
const search = q => cache.has(q) ? Promise.resolve(cache.get(q)) : (queue = queue.catch(() => {}).then(async () => {
  if (cache.has(q)) return cache.get(q);
  await new Promise(r => setTimeout(r, 1100));
  const out = await lookup(q);
  if (cache.size > 2000) cache.clear();
  cache.set(q, out); return out;
}));

/* ---- linkjavaslatok ---- */
const LINK_KEY = process.env.TAVILY_API_KEY || '', linkCache = new Map();
async function links(b) {
  const str = (x, n) => String(x ?? '').trim().slice(0, n);
  const ev = { type: b?.type === 'sport' ? 'sport' : 'koncert', sport: str(b?.sport, 20), date: str(b?.date, 10), place: str(b?.place, 120), score: str(b?.score, 40), names: (Array.isArray(b?.names) ? b.names : []).map(x => str(x, 80)).filter(Boolean).slice(0, 3) };
  if (!/^\d{4}(-\d\d){0,2}$/.test(ev.date) || !ev.names.length) throw Object.assign(new Error('hiányos adatok'), { status: 400 });
  const k = JSON.stringify({ ...ev, score: '' }), c = linkCache.get(k);
  if (c && c.until > Date.now() && !b.fresh) return c.hits;
  const hits = await findLinks(ev, LINK_KEY);
  if (linkCache.size > 1000) linkCache.clear();
  linkCache.set(k, { hits, until: Date.now() + (hits.length ? 30 : 1) * 864e5 });
  return hits;
}

/* ---- cégikonok: előbb a public/ikonok mappa, aztán a cég oldalának saját ikonja (30 napig tárolva) ---- */
const SITES = { appello: 'https://appello.hu/', finshape: 'https://finshape.com/' };
const MIME = { png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', jpg: 'image/jpeg', webp: 'image/webp' };
const ICONS = path.join(DATA, 'icons'), iconMiss = new Map(), iconBusy = new Map();
const findIcon = (dir, name) => { for (const e of Object.keys(MIME)) { const f = path.join(dir, `${name}.${e}`); if (fs.existsSync(f)) return { f, type: MIME[e] }; } return null; };
async function download(name) {
  const get = u => fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (merre-jartam)' }, signal: AbortSignal.timeout(10000) });
  const urls = []; let base = SITES[name];
  try {
    const r = await get(base); base = r.url || base;
    const links = [...(await r.text()).slice(0, 400000).matchAll(/<link\b[^>]*>/gi)].map(m => m[0]).filter(l => /\brel\s*=\s*["']?[^"'>]*icon/i.test(l) && !/mask-icon/i.test(l));
    const size = l => /\.svg/i.test(l) ? 999 : /apple-touch/i.test(l) ? 180 : +(/sizes\s*=\s*["']?(\d+)/i.exec(l)?.[1] || 16);
    for (const l of links.sort((a, b) => size(b) - size(a))) { const h = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(l)?.[1]; if (h) urls.push(new URL(h.replace(/&amp;/g, '&'), base).href); }
  } catch (e) { console.warn('Ikon:', name, e.message); }
  urls.push(new URL('/favicon.ico', base).href);
  for (const u of urls.filter(u => u.startsWith('https://')).slice(0, 5)) try {
    const r = await get(u), t = (r.headers.get('content-type') || '').split(';')[0].trim();
    const ext = { 'image/png': 'png', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[t];
    if (!r.ok || !ext) continue;
    const buf = Buffer.from(await r.arrayBuffer()); if (!buf.length || buf.length > 300000) continue;
    fs.mkdirSync(ICONS, { recursive: true });
    for (const e of Object.keys(MIME)) fs.rmSync(path.join(ICONS, `${name}.${e}`), { force: true });
    fs.writeFileSync(path.join(ICONS, `${name}.${ext}`), buf); return true;
  } catch (e) { console.warn('Ikon:', u, e.message); }
  return false;
}
async function icon(name) {
  const own = findIcon(path.join(ROOT, 'public', 'ikonok'), name); if (own) return own;
  const hit = findIcon(ICONS, name), old = hit && Date.now() - fs.statSync(hit.f).mtimeMs > 30 * 864e5;
  if ((!hit || old) && !(iconMiss.get(name) > Date.now())) {
    if (!iconBusy.has(name)) iconBusy.set(name, download(name).then(ok => { if (!ok) iconMiss.set(name, Date.now() + 36e5); }, () => iconMiss.set(name, Date.now() + 36e5)).finally(() => iconBusy.delete(name)));
    if (!hit) await iconBusy.get(name);
  }
  return findIcon(ICONS, name);
}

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
      const role = same(pw, PASSWORD) ? '' : GUEST && same(pw, GUEST) ? 'g' : null;
      if (role === null) { fails.push(Date.now()); return login(res, 401, 'Hibás jelszó.'); }
      const exp = String(Date.now() + DAYS * 864e5);
      return send(res, 303, '', html, { Location: '/', 'Set-Cookie': cookie(token(exp, role), DAYS * 86400) });
    }
    if (p === '/logout' && M === 'POST') return send(res, 303, '', html, { Location: '/', 'Set-Cookie': [cookie('', 0), privCookie('', 0)] });
    const who = authed(req);
    if (!who) return p.startsWith('/api/') ? send(res, 401, { error: 'login' }) : login(res, p === '/' ? 200 : 404);

    if (p === '/' && M === 'GET') return send(res, 200, INDEX, html);
    if (p === '/api/events' && M === 'GET') return send(res, 200, view(events, who, privUntil(req)));
    const ic = /^\/ikon\/([a-z]+)$/.exec(p)?.[1];
    if (ic && M === 'GET') {
      const i = Object.hasOwn(SITES, ic) ? await icon(ic) : null;
      return i ? send(res, 200, fs.readFileSync(i.f), i.type, { 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }) : send(res, 404, { error: 'icon' });
    }
    if (p === '/api/config' && M === 'GET') return send(res, 200, { links: !!LINK_KEY && who === 'admin', guest: who !== 'admin', priv: !PRIVATE ? 'none' : privUntil(req) ? 'open' : 'locked', until: privUntil(req) });
    if (who !== 'admin') return send(res, 403, { error: 'guest' });
    if (p === '/api/unlock' && M === 'POST') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'json' });
      if (!PRIVATE) return send(res, 503, { error: 'none' });
      privFails = privFails.filter(t => t > Date.now() - 9e5);
      if (privFails.length >= 10) return send(res, 429, { error: 'wait' });
      let pw = ''; try { pw = String(JSON.parse(await read(req, 4096)).password || ''); } catch { }
      if (!same(pw, PRIVATE)) { privFails.push(Date.now()); return send(res, 403, { error: 'password' }); }
      const exp = Date.now() + PRIV_MIN * 6e4;
      return send(res, 200, { until: exp }, undefined, { 'Set-Cookie': privCookie(privToken(String(exp)), PRIV_MIN * 60) });
    }
    if (p === '/api/lock' && M === 'POST') return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': privCookie('', 0) });
    if (p === '/api/links' && M === 'POST') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'json' });
      if (!LINK_KEY) return send(res, 503, { error: 'key' });
      try { return send(res, 200, { hits: await links(JSON.parse(await read(req, 8192))) }); } catch (e) { console.warn('Linkkereső:', e.message); return send(res, e.status || 502, { error: 'links' }); }
    }
    if (p === '/api/search' && M === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
      if (!q) return send(res, 400, { error: 'q' });
      try { return send(res, 200, { hits: await search(q) }); } catch (e) { console.warn(e.message); return send(res, 502, { error: 'search' }); }
    }
    const id = /^\/api\/events\/([a-zA-Z0-9][\w-]{0,63})$/.exec(p)?.[1];
    if (id && M === 'PUT') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'json' });
      let d; try { d = JSON.parse(await read(req)); } catch (e) { return send(res, e.status || 400, { error: 'body' }); }
      if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.title !== 'string') return send(res, 400, { error: 'body' });
      const { hasPriv, ...e } = d, old = events[id]?.priv || (hasPriv && !e.priv ? trash.get(id) : '');
      if (old && !privUntil(req)) {   // zárolva: a meglévő privát jegyzet érintetlen marad
        if (e.priv && e.priv !== old) return send(res, 423, { error: 'locked' });
        e.priv = old;
      } else if (old && !events[id]) e.priv = old;
      persist({ ...events, [id]: e }); return send(res, 200, { ok: true });
    }
    if (id && M === 'DELETE') { if (Object.hasOwn(events, id)) { const { [id]: gone, ...rest } = events; if (gone.priv) trash.set(id, gone.priv); persist(rest); } return send(res, 200, { ok: true }); }
    send(res, 404, { error: 'not found' });
  } catch (e) { console.error(e); if (!res.headersSent) send(res, e.status || 500, { error: 'server' }); }
});
server.listen(PORT, '0.0.0.0', () => console.log(`Merre jártam: http://localhost:${PORT} (adatok: ${DATA})`));
process.on('SIGTERM', () => process.exit(0)); // az írások szinkronok, nincs mit bevárni
