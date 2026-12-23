// Linkjavaslatok: webkeresés (Tavily), majd szigorú szűrés az adott eseményre.
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[łø]/g, c => c === 'ł' ? 'l' : 'o').replace(/[^a-z0-9]+/g, ' ').trim();
const HU = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sze', 'okt', 'nov', 'dec'];
const EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HUL = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
// Más néven is ismert csapatok: normalizált névrészlet → további alakok.
const ALIAS = { ferencvaros: ['fradi', 'ftc'], ftc: ['ferencvaros', 'fradi'], fradi: ['ferencvaros', 'ftc'], debrecen: ['dvsc', 'loki'], dvsc: ['debrecen', 'loki'], diosgyor: ['dvtk'], dvtk: ['diosgyor'], videoton: ['fehervar', 'vidi'], fehervar: ['videoton', 'vidi'], zalaegerszeg: ['zte'], zte: ['zalaegerszeg'], magyarorszag: ['hungary'], nemetorszag: ['germany'], franciaorszag: ['france', 'francia'], olaszorszag: ['italy', 'olasz'], spanyolorszag: ['spain'], anglia: ['england', 'angol'], ausztria: ['austria', 'osztrak'], svajc: ['switzerland'], szlovakia: ['slovakia', 'szlovak'], romania: ['roman'], horvatorszag: ['croatia'], szerbia: ['serbia', 'szerb'], szlovenia: ['slovenia', 'szloven'], lengyelorszag: ['poland'], dania: ['denmark', 'dan'], svedorszag: ['sweden'], norvegia: ['norway', 'norveg'], izland: ['iceland'], hollandia: ['netherlands', 'holland'], belgium: ['belga'], gorogorszag: ['greece', 'gorog'], torokorszag: ['turkey'], csehorszag: ['czech'], portugalia: ['portugal'] };
const GENERIC = new Set(['arena', 'stadion', 'sportarena', 'park', 'csarnok', 'sportcsarnok', 'klub', 'club', 'hajo', 'kert', 'koncert', 'team', 'sport', 'football', 'handball']);
const SKIP = ['jegy.hu', 'eventim.hu', 'ticketmaster.com', 'ticketmaster.hu', 'livenation.hu', 'viagogo.com', 'stubhub.com', 'tippmix.hu', 'tippmixpro.hu', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'pinterest.com', 'tiktok.com', 'amazon.com', 'songkick.com', 'bandsintown.com'];
const GOOD = ['nemzetisport.hu', 'nso.hu', 'm4sport.hu', 'handball.hu', 'mksz.hu', 'mlsz.hu', 'magyarfutball.hu', 'uefa.com', 'youtube.com', 'setlist.fm', 'recorder.hu', 'langologitarok.blog.hu', 'rockstation.hu', 'hammerworld.hu', 'telex.hu', '444.hu', 'index.hu', 'origo.hu', '24.hu', 'port.hu'];
const host = u => new URL(u).hostname.replace(/^(www|m)\./, '');
const inDomain = (h, l) => l.some(d => h === d || h.endsWith('.' + d));
const words = s => norm(s).split(' ').filter(w => w.length > 2 && !GENERIC.has(w));

// Szerepel-e a név a szövegben? A magyar ragozás miatt a szavak elejét nézzük.
function named(name, text) {
  const n = norm(name), pad = ' ' + text;
  if (!n) return false;
  if ((' ' + text + ' ').includes(' ' + n + ' ')) return true;
  const w = words(name);
  if (!w.length) return false;
  const one = x => pad.includes(' ' + (x.length > 7 ? x.slice(0, x.endsWith('orszag') ? Math.max(4, x.length - 6) : 7) : x)) || (ALIAS[Object.keys(ALIAS).find(k => x.startsWith(k))] || []).some(a => new RegExp(' ' + a + (a.length < 4 ? '\\b' : '')).test(pad));
  return w.every(one);
}
function datesIn(text, [y, m, d]) {
  if (!d) return false;
  const M = +m, D = +d, dd = `0?${D}`, mm = `0?${M}`, th = '(?: ?(?:st|nd|rd|th|en|an|i))?';
  return new RegExp(`\\b(?:${y} ${mm} ${dd}|${dd} ${mm} ${y}|${y} ${HU[M - 1]}[a-z]* ${dd}|${EN[M - 1]}[a-z]* ${dd}${th} ${y}|${dd}${th} ${EN[M - 1]}[a-z]* ${y}|${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')})\\b`).test(text);
}
const urlDate = u => { const m = /(?:^|\D)((?:19|20)\d\d)[/_-]?(\d\d)[/_-]?(\d\d)(?:\D|$)/.exec(u); if (!m) return null; const t = Date.UTC(+m[1], m[2] - 1, +m[3]); return +m[2] < 13 && +m[3] < 32 ? t : null; };

// Sok hírportál (például a Nemzeti Sport) címében csak év és hónap van: /2016/06/cikk-cime
const urlMonth = u => { const m = /\/((?:19|20)\d\d)\/(0[1-9]|1[0-2])(?:\/|$)(?!\d\d\/)/.exec(u); return m ? +m[1] * 12 + +m[2] - 1 : null; };

/** Kiválogatja azokat a találatokat, amelyek tényleg erről az eseményről szólnak. */
export function pick(ev, results) {
  const D = ev.date.split('-'), [y, m, d] = D, year = new RegExp(`\\b${y}\\b`), seen = new Set(), per = {}, out = [];
  const start = d ? Date.UTC(+y, m - 1, +d) : 0, late = start && new Date(start + 5 * 864e5), M0 = m ? +y * 12 + +m - 1 : null, M1 = late ? late.getUTCFullYear() * 12 + late.getUTCMonth() : M0;
  const place = [...new Set(words(ev.place))];
  const sc = /(\d+)\s*[:\-–]\s*(\d+)/.exec(ev.score || '');
  for (const r of results) {
    let h; try { h = host(r.url); } catch { continue; }
    if (!/^https?:/.test(r.url) || inDomain(h, SKIP)) continue;
    let path = r.url; try { path = decodeURIComponent(r.url); } catch { }
    const text = norm(`${r.title} ${path} ${r.content}`);
    const ok = ev.type === 'sport' && ev.sport !== 'darts' ? ev.names.every(n => named(n, text)) : ev.names.some(n => named(n, text));
    if (!ok) continue;
    const u = urlDate(path), exact = datesIn(text, D), here = place.some(w => (' ' + text).includes(' ' + w));
    // A címben lévő dátum elárulja, ha a cikk más alkalomról szól (a videók feltöltése lehet későbbi).
    if (start && u !== null && (u < start - 864e5 || u > start + 14 * 864e5)) continue;
    const um = u === null ? urlMonth(path) : null;
    if (M0 !== null && um !== null && (um < M0 || um > M1)) continue;
    const pub = Date.parse(r.published_date || ''), onTime = start && pub >= start - 432e5 && pub < start + 4 * 864e5;
    const fresh = start && (u !== null || onTime), month = M0 !== null && um !== null;
    const score = sc && new RegExp(`\\b(?:${sc[1]} ${sc[2]}|${sc[2]} ${sc[1]})\\b`).test(text);
    if (!(exact || fresh || month || (year.test(text) && (here || score)))) continue;
    const key = h + path.replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, h.includes('youtube') ? '$&' : '').replace(/\/(amp\/?)?$/, '');
    if (seen.has(key)) continue; seen.add(key);
    const video = /youtube\.com$|youtu\.be$|videa\.hu$|vimeo\.com$/.test(h);
    const kind = video ? 'Videó' : h === 'setlist.fm' ? 'Setlist' : /kritika|review/.test(text) && ev.type === 'koncert' ? 'Kritika' : /galeria|fotok|photos|kepek/.test(norm(r.title)) ? 'Képek' : /wikipedia\.org$/.test(h) ? 'Wikipédia' : 'Beszámoló';
    out.push({ url: r.url, title: String(r.title || h).slice(0, 140), site: h, kind, sure: !!(exact || fresh || (month && (score || here))), s: (exact ? 4 : 0) + (fresh ? 3 : 0) + (month ? 2 : 0) + (h === 'nemzetisport.hu' ? 2 : 0) + (h.endsWith('.hu') ? 2 : 0) + (inDomain(h, GOOD) ? 2 : 0) + (score ? 3 : 0) + (here ? 1 : 0) + (r.score || 0) });
  }
  return out.sort((a, b) => b.s - a.s).filter(x => (per[x.site] = (per[x.site] || 0) + 1) <= 2).slice(0, 6).map(({ s, ...x }) => x);
}

export function queries(ev) {
  const [y, m, d] = ev.date.split('-'), when = [y + '.', m && HUL[m - 1], d && +d + '.'].filter(Boolean).join(' ');
  if (ev.type === 'sport') {
    const t = ev.names.join(' '), sp = { foci: 'labdarúgás', kezi: 'kézilabda', darts: 'darts' }[ev.sport] || '';
    return [{ query: `${t} ${ev.score || ''} ${when} ${sp} beszámoló összefoglaló`.replace(/\s+/g, ' ') }, { query: `${t} ${ev.score || ''} ${[y, m && HUL[m - 1]].filter(Boolean).join(' ')} ${sp}`.replace(/\s+/g, ' '), include_domains: ['nemzetisport.hu'] },
      { query: `${t} ${y} ${sp} összefoglaló`.replace(/\s+/g, ' '), include_domains: ['m4sport.hu', 'youtube.com'] }];
  }
  const a = ev.names.slice(0, 2).join(' ');
  return [{ query: `${a} koncert ${ev.place} ${when} kritika beszámoló` }, { query: `${a} ${ev.place} ${y} live`, include_domains: ['youtube.com', 'setlist.fm'] }];
}

export async function findLinks(ev, key) {
  const run = async q => {
    const r = await fetch('https://api.tavily.com/search', { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ search_depth: 'basic', max_results: 15, include_published_date: true, ...(q.include_domains ? {} : { exclude_domains: SKIP }), ...q }) });
    if (!r.ok) throw Object.assign(new Error('tavily ' + r.status), { status: [429, 432, 433].includes(r.status) ? 429 : r.status === 401 ? 424 : 502 });
    return (await r.json()).results || [];
  };
  const res = await Promise.allSettled(queries(ev).map(run)), ok = res.filter(x => x.status === 'fulfilled');
  if (!ok.length) throw res[0].reason;
  return pick(ev, ok.flatMap(x => x.value));
}
