// Madi content system: guest site + admin dashboard + API.
// Node.js 22.13+ (uses the built-in node:sqlite). No npm packages required.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const DATA_DIR = process.env.MADI_DATA || path.join(ROOT, 'data');
const UPLOADS = process.env.MADI_UPLOADS || path.join(ROOT, 'uploads');
const TZ = process.env.MADI_TZ || 'Indian/Maldives';
const STALE_DAYS = 60;
const SESSION_HOURS = 12;
const SECURE_COOKIE = process.env.MADI_SECURE_COOKIE === '1';
const TRUST_PROXY = process.env.MADI_TRUST_PROXY === '1';
// Behind Cloudflare every request arrives from the tunnel, so use the visitor address Cloudflare passes on.
const clientIp = (req) => (TRUST_PROXY && String(req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0]).trim()) || req.socket.remoteAddress;
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

// ---------------------------------------------------------------- database
const db = new DatabaseSync(path.join(DATA_DIR, 'madi.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
  sections TEXT NOT NULL DEFAULT '[]', pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sections(id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, intro TEXT, link TEXT, sort INTEGER);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, section TEXT NOT NULL REFERENCES sections(id),
  draft TEXT NOT NULL, live TEXT, status TEXT NOT NULL DEFAULT 'draft', review_note TEXT,
  visible_from TEXT, visible_until TEXT, sort INTEGER DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER, updated_at TEXT, reviewed_at TEXT, published_at TEXT);
CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  data TEXT NOT NULL, action TEXT NOT NULL, comment TEXT, user_id INTEGER, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, section TEXT NOT NULL, title TEXT NOT NULL, venue TEXT, time TEXT NOT NULL,
  days TEXT NOT NULL DEFAULT '[]', date TEXT, item_slug TEXT, kids INTEGER DEFAULT 0, hiyani INTEGER DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, updated_by INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS facilities(id INTEGER PRIMARY KEY, key TEXT UNIQUE, name TEXT NOT NULL, hours TEXT, open_from INTEGER, open_to INTEGER,
  x REAL, y REAL, item_slug TEXT, sort INTEGER DEFAULT 0, updated_by INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY, text TEXT NOT NULL, starts TEXT, ends TEXT, created_by INTEGER, created_at TEXT);
CREATE TABLE IF NOT EXISTS media(id INTEGER PRIMARY KEY, file TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, uploaded_by INTEGER, at TEXT);
CREATE TABLE IF NOT EXISTS stats(slug TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(slug,kind,day));
-- Butlers (Hiyani). code = the random part of the link on their personal QR card; a new code makes old cards stop working.
CREATE TABLE IF NOT EXISTS butlers(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, photo TEXT, wa TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, updated_by INTEGER, updated_at TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT, target TEXT, at TEXT);
-- Anonymous guest activity. visitor = random id kept on the guest's phone; no names, IPs or room numbers are stored.
CREATE TABLE IF NOT EXISTS guest_activity(id INTEGER PRIMARY KEY, at TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER, dow INTEGER, kind TEXT NOT NULL,
  page TEXT, slug TEXT, ref TEXT, src TEXT, q TEXT, n INTEGER, visitor TEXT, session TEXT, dev TEXT, lang TEXT, demo INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS activity_day ON guest_activity(day, kind);
CREATE INDEX IF NOT EXISTS activity_slug ON guest_activity(slug, kind);
`);
const q = (sql) => db.prepare(sql);
const now = () => new Date().toISOString();
const J = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
// Today's date at the resort (YYYY-MM-DD), not UTC.
const resortDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const audit = (uid, action, target) => q('INSERT INTO audit(user_id,action,target,at) VALUES(?,?,?,?)').run(uid ?? null, action, String(target ?? ''), now());

// ---------------------------------------------------------------- passwords & sessions
function hashPass(p) { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(p, salt, 64); return 'scrypt$' + salt.toString('hex') + '$' + h.toString('hex'); }
function checkPass(p, stored) {
  const [, s, h] = String(stored).split('$'); if (!s || !h) return false;
  const a = crypto.scryptSync(p, Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function parseCookies(req) { const o = {}; for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } return o; }
function currentUser(req) {
  const t = parseCookies(req).madi_session; if (!t) return null;
  const r = q('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1').get(t, Date.now());
  if (!r) return null; r.sections = J(r.sections, []); delete r.pass; return r;
}
const cookie = (v, maxAge) => `madi_session=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SECURE_COOKIE ? '; Secure' : ''}`;
const loginTries = new Map(); // ip -> [count, firstAt]

// ---------------------------------------------------------------- roles
// admin: IT, everything. approver: Digital Marketing, edit + publish all content.
// editor: department head, edit own sections, submit for review, own What's On events.
// ops: Front Office / duty managers, directory, essentials, notices (publish immediately).
// viewer: management, read-only dashboard and stats.
const ROLES = ['admin', 'approver', 'editor', 'ops', 'viewer'];
// No user means no permission (need() then answers 401), never a crash.
const can = {
  editSection: (u, s) => !!u && (u.role === 'admin' || u.role === 'approver' || (u.role === 'editor' && u.sections.includes(s))),
  publish: (u) => !!u && (u.role === 'admin' || u.role === 'approver'),
  directory: (u) => !!u && ['admin', 'approver', 'ops'].includes(u.role),
  notices: (u) => !!u && ['admin', 'approver', 'ops'].includes(u.role),
  users: (u) => !!u && u.role === 'admin',
  settings: (u) => !!u && (u.role === 'admin' || u.role === 'approver'),
};

// ---------------------------------------------------------------- content helpers
const ITEM_FIELDS = ['n', 'k', 'p', 'tm', 'loc', 'd', 'inc', 'tc', 'promo', 'pair', 'sig', 'photos', 'menu'];
function cleanItemData(d) {
  const o = {};
  const str = (v, max = 2000) => String(v ?? '').slice(0, max).trim();
  o.n = str(d.n, 120); o.k = str(d.k, 30) || 'star'; o.p = str(d.p, 200); o.tm = str(d.tm, 300); o.loc = str(d.loc, 200);
  o.d = str(d.d, 4000); o.tc = str(d.tc, 3000); o.promo = str(d.promo, 300);
  o.inc = (Array.isArray(d.inc) ? d.inc : []).map(x => str(x, 200)).filter(Boolean).slice(0, 30);
  o.pair = (Array.isArray(d.pair) ? d.pair : []).map(x => str(x, 80)).filter(Boolean).slice(0, 6);
  o.photos = (Array.isArray(d.photos) ? d.photos : []).map(x => str(x, 200)).filter(x => x.startsWith('/uploads/')).slice(0, 10);
  o.menu = str(d.menu, 200); if (o.menu && !o.menu.startsWith('/uploads/')) o.menu = '';
  o.sig = !!d.sig;
  return o;
}
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'item';
function itemRow(r, withVersions) {
  if (!r) return null;
  const o = { id: r.id, slug: r.slug, section: r.section, status: r.status, review_note: r.review_note, visible_from: r.visible_from, visible_until: r.visible_until,
    sort: r.sort, archived: !!r.archived, updated_at: r.updated_at, reviewed_at: r.reviewed_at, published_at: r.published_at,
    updated_by: r.updated_by_name || null, draft: J(r.draft, {}), live: J(r.live, null) };
  o.has_changes = !!o.live && JSON.stringify(o.live) !== JSON.stringify(o.draft);
  o.stale = !!r.reviewed_at && (Date.now() - Date.parse(r.reviewed_at)) > STALE_DAYS * 864e5;
  if (withVersions) o.versions = q('SELECT v.id,v.action,v.comment,v.at,u.name user FROM versions v LEFT JOIN users u ON u.id=v.user_id WHERE item_id=? ORDER BY v.id DESC LIMIT 50').all(r.id);
  return o;
}
const getItem = (id) => q('SELECT i.*, u.name updated_by_name FROM items i LEFT JOIN users u ON u.id=i.updated_by WHERE i.id=?').get(id);
const addVersion = (id, data, action, uid, comment) => q('INSERT INTO versions(item_id,data,action,comment,user_id,at) VALUES(?,?,?,?,?,?)').run(id, JSON.stringify(data), action, comment || null, uid ?? null, now());

function publicContent() {
  const today = resortDate();
  const kv = Object.fromEntries(q('SELECT key,value FROM kv').all().map(r => [r.key, J(r.value, null)]));
  const sections = q('SELECT * FROM sections ORDER BY sort').all().map(s => ({ id: s.id, n: s.name, k: s.icon, intro: s.intro || '', link: s.link || undefined }));
  const items = q(`SELECT slug,section,live FROM items WHERE live IS NOT NULL AND archived=0
     AND (visible_from IS NULL OR visible_from='' OR visible_from<=?) AND (visible_until IS NULL OR visible_until='' OR visible_until>=?) ORDER BY section,sort,id`).all(today, today)
    .map(r => ({ id: r.slug, s: r.section, ...J(r.live, {}) }));
  const live = new Set(items.map(i => i.id));
  for (const i of items) i.pair = (i.pair || []).filter(p => live.has(p));
  // Build the next 7 days of What's On, indexed by weekday (0 = Sunday).
  const evs = q('SELECT * FROM events WHERE active=1 ORDER BY time').all();
  const week = [[], [], [], [], [], [], []];
  const base = new Date(today + 'T12:00:00Z');
  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getTime() + i * 864e5), dow = d.getUTCDay(), ds = d.toISOString().slice(0, 10);
    for (const e of evs) {
      const days = J(e.days, []);
      if (e.date ? e.date === ds : days.includes(dow)) week[dow].push([e.time, e.title, e.venue || '', live.has(e.item_slug) ? e.item_slug : '', e.kids ? 'kids' : '', e.hiyani ? 1 : 0]);
    }
    week[dow].sort((a, b) => a[0].localeCompare(b[0]));
  }
  const fac = q('SELECT * FROM facilities ORDER BY sort,id').all().map(f => ({ id: f.key, n: f.name, h: f.hours || '', o: [f.open_from ?? 0, f.open_to ?? 24], x: f.x, y: f.y, e: live.has(f.item_slug) ? f.item_slug : undefined }));
  const notices = q(`SELECT text FROM notices WHERE (starts IS NULL OR starts='' OR starts<=?) AND (ends IS NULL OR ends='' OR ends>=?) ORDER BY id DESC`).all(today, today).map(r => r.text);
  return { HIYANI: kv.hiyani || {}, SECTIONS: sections, X: items, WEEK: week, FAC: fac, PLANS: kv.plans || [], ESS: kv.essentials || [], BROCHURES: kv.brochures || [], MAP: kv.map || null, NOTICES: notices, generated: now() };
}

// ---------------------------------------------------------------- seeding
function seed() {
  if (q('SELECT COUNT(*) c FROM sections').get().c) return;
  const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed-data.json'), 'utf8'));
  const t = now();
  tx(() => {
    S.SECTIONS.forEach((s, i) => q('INSERT INTO sections(id,name,icon,intro,link,sort) VALUES(?,?,?,?,?,?)').run(s.id, s.n, s.k, s.intro || '', s.link || null, i));
    S.X.forEach((x, i) => {
      const data = cleanItemData(x);
      const r = q('INSERT INTO items(slug,section,draft,live,status,sort,updated_at,reviewed_at,published_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(x.id, x.s, JSON.stringify(data), JSON.stringify(data), 'published', i, t, t, t);
      addVersion(Number(r.lastInsertRowid), data, 'imported', null, 'Sample content from the prototype');
    });
    const secOf = Object.fromEntries(S.X.map(x => [x.id, x.s]));
    const merged = new Map();
    S.WEEK.forEach((day, dow) => day.forEach(e => {
      const key = e.slice(0, 4).join('|');
      if (!merged.has(key)) merged.set(key, { e, days: [] });
      merged.get(key).days.push(dow);
    }));
    for (const { e, days } of merged.values())
      q('INSERT INTO events(section,title,venue,time,days,item_slug,kids,hiyani,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(secOf[e[3]] || 'recreation', e[1], e[2], e[0], JSON.stringify(days), e[3] || null, e[4] === 'kids' ? 1 : 0, e[5] ? 1 : 0, t);
    S.FAC.forEach((f, i) => q('INSERT INTO facilities(key,name,hours,open_from,open_to,x,y,item_slug,sort,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(f.id, f.n, f.h, f.o[0], f.o[1], f.x, f.y, f.e || null, i, t));
    const setKV = (k, v) => q('INSERT OR REPLACE INTO kv(key,value,updated_at) VALUES(?,?,?)').run(k, JSON.stringify(v), t);
    setKV('hiyani', S.HIYANI); setKV('plans', S.PLANS); setKV('essentials', S.ESS);
    setKV('brochures', [{ n: 'Spa menu', url: '' }, { n: 'In-villa dining menu', url: '' }, { n: 'Wine list', url: '' }, { n: 'Excursions brochure', url: '' }]);
  });
  console.log('Seeded sample content.');
}
function seedUsers() {
  if (q('SELECT COUNT(*) c FROM users').get().c) return;
  const file = path.join(ROOT, 'seed-users.json');
  if (!fs.existsSync(file)) { console.log('No users yet. Create one with:  node server.js --create-admin you@example.com "Your Name"'); return; }
  for (const u of JSON.parse(fs.readFileSync(file, 'utf8')))
    q('INSERT INTO users(email,name,role,sections,pass,created_at) VALUES(?,?,?,?,?,?)').run(u.email.toLowerCase(), u.name, u.role, JSON.stringify(u.sections || []), hashPass(u.password), now());
  console.log('Created test accounts from seed-users.json (change these before going live).');
}

// ---------------------------------------------------------------- http helpers
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ico': 'image/x-icon' };
const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };
function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { ...SEC_HEADERS, 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new HttpError(code, msg); };
function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Upload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!size) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
    req.on('error', reject);
  });
}
function serveStatic(res, dir, rel, cache) {
  const file = path.normalize(path.join(dir, rel));
  if (!file.startsWith(dir + path.sep) && file !== dir) return send(res, 404, 'Not found');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache || 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------------------------------------------------------------- branding
// Logo, icon, names, colours and home page welcome, set under Admin > Branding. The server writes them into the
// page itself, so guests never see the old colours first and shared links get a proper title and picture.
const BRAND = { name: 'Madi', resort: 'Madifushi', resort_full: 'Madifushi Private Island', logo: '', logo_dark: '', header: 'both', logo_h: 34, icon: '', touch: '',
  main: '#0b4a55', accent: '#37c2bb', button: '#ff6b55', login_photo: '', hero_photo: '', hero_title: 'Welcome to Madifushi',
  hero_text: 'Everything the island offers, in one place. Explore, save what you love, and your Hiyani will arrange it.' };
function cleanBrand(v) {
  v = v && typeof v === 'object' ? v : {};
  // A field that was never set gets the default; one that was emptied stays empty (the portal name is always needed).
  const text = (k, n) => { const t = String(v[k] ?? BRAND[k]).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); return t || (k === 'name' ? BRAND.name : ''); };
  const img = (k) => /^\/uploads\/[\w.-]+\.(png|jpg|webp)$/.test(String(v[k] || '')) ? String(v[k]) : '';
  const hex = (k) => /^#[0-9a-f]{6}$/i.test(String(v[k] || '')) ? String(v[k]).toLowerCase() : BRAND[k];
  return { name: text('name', 30), resort: text('resort', 40), resort_full: text('resort_full', 60), logo: img('logo'), logo_dark: img('logo_dark'),
    header: ['both', 'logo', 'name'].includes(v.header) ? v.header : 'both', logo_h: Math.max(22, Math.min(60, Math.round(+v.logo_h) || BRAND.logo_h)), icon: img('icon'), touch: img('touch'),
    main: hex('main'), accent: hex('accent'), button: hex('button'), login_photo: img('login_photo'), hero_photo: img('hero_photo'), hero_title: text('hero_title', 80), hero_text: text('hero_text', 240) };
}
const getBrand = () => cleanBrand(J(q("SELECT value FROM kv WHERE key='brand'").get()?.value, null));
const escHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function servePage(req, res, file, admin) {
  const b = getBrand(), t = escHtml(admin ? b.name + ' content system' : [b.name, b.resort].filter(Boolean).join(' · ')), m = b.main;
  // Tints and the dark theme follow the main colour once it has been changed.
  const tints = m === BRAND.main ? '' : admin ? `--sea2:color-mix(in srgb,${m} 9%,#fff);`
    : `--sea2:light-dark(color-mix(in srgb,${m} 9%,#fff),color-mix(in srgb,${m} 34%,#0a0d10));--bg:light-dark(#fff,color-mix(in srgb,${m} 18%,#0a0d10));--card:light-dark(#fff,color-mix(in srgb,${m} 27%,#0a0d10));--line:light-dark(color-mix(in srgb,${m} 16%,#fff),color-mix(in srgb,${m} 45%,#14181c));`;
  const host = /^[\w.-]+(:\d+)?$/.test(req.headers.host || '') ? req.headers.host : '', pic = b.hero_photo || b.touch;
  const head = `<title>${t}</title>
<link rel="icon" href="${b.icon || '/icon.svg'}">${b.touch ? `<link rel="apple-touch-icon" href="${b.touch}">` : ''}
<meta name="theme-color" content="${m}"><meta name="brand" content="${escHtml(JSON.stringify(b))}">${admin ? '' : `
<meta property="og:title" content="${t}">${b.hero_text ? `<meta property="og:description" content="${escHtml(b.hero_text)}">` : ''}${pic && host ? `<meta property="og:image" content="${SECURE_COOKIE ? 'https' : 'http'}://${host}${pic}">` : ''}`}`;
  const html = fs.readFileSync(file, 'utf8').replace(/<title>[^<]*<\/title>/, () => head)
    .replace('</head>', () => `<style>:root{--sea:${m};--turq:${b.accent};--coral:${b.button};${tints}}</style>\n</head>`);
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }); res.end(html);
}

// ---------------------------------------------------------------- routes
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });
const need = (u, ok, msg = 'You do not have permission to do this') => { if (!u) fail(401, 'Please sign in'); if (!ok) fail(403, msg); };

// public
route('GET', '/api/public/content', () => publicContent(), { pub: true });
// Guest activity. Kinds: page (a screen was opened), hiyani (Contact my Hiyani opened), wa (WhatsApp tapped),
// copy (message copied), save / unsave (My list), search (q + number of results n), listsend (whole list sent),
// link (guest scanned a butler's card; slug = the card code). For wa, ref says whether it went to the guest's own butler or the desk.
const KINDS = new Set(['page', 'hiyani', 'wa', 'copy', 'save', 'unsave', 'search', 'listsend', 'link']);
const PAGES = new Set(['home', 'explore', 'section', 'exp', 'whatson', 'map', 'mylist', 'search']);
const trackRate = new Map(); // ip -> [count, windowStart]
function resortParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const insEvent = (e, at = new Date(), demo = 0) => {
  const t = resortParts(at);
  q('INSERT INTO guest_activity(at,day,hour,dow,kind,page,slug,ref,src,q,n,visitor,session,dev,lang,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(at.toISOString(), t.day, t.hour, t.dow, e.kind, e.page || null, e.slug || null, e.ref || null, e.src || null, e.q || null, e.n ?? null, e.v || null, e.s || null, e.dev || null, e.lang || null, demo);
};
route('POST', '/api/public/track', ({ body, req }) => {
  const ip = clientIp(req), r = trackRate.get(ip) || [0, Date.now()];
  if (Date.now() - r[1] > 60e3) { r[0] = 0; r[1] = Date.now(); }
  if (++r[0] > 240) return { ok: false }; trackRate.set(ip, r);
  if (!KINDS.has(body.kind)) return { ok: false };
  const t = (v, m) => v == null || v === '' ? null : String(v).slice(0, m).replace(/[\u0000-\u001f]/g, '');
  insEvent({ kind: body.kind, page: PAGES.has(body.page) ? body.page : null, slug: t(body.slug, 80), ref: PAGES.has(body.ref) || ['direct', 'butler', 'desk'].includes(body.ref) ? body.ref : null,
    src: t(String(body.src || '').toLowerCase().replace(/[^a-z0-9_-]/g, ''), 40), q: body.kind === 'search' ? t(String(body.q || '').toLowerCase().trim(), 60) : null,
    n: Number.isFinite(+body.n) ? Math.min(999, Math.max(0, +body.n)) : null, v: t(body.v, 40), s: t(body.s, 40),
    dev: ['phone', 'tablet', 'desktop'].includes(body.dev) ? body.dev : null, lang: t(String(body.lang || '').toLowerCase().replace(/[^a-z-]/g, ''), 10) });
  return { ok: true };
}, { pub: true });

// One butler, looked up by the code on their card. The guest site never receives the full list of numbers.
const butlerRate = new Map();
route('GET', '/api/public/hiyani/:code', ({ params, req }) => {
  const ip = clientIp(req), r = butlerRate.get(ip) || [0, Date.now()];
  if (Date.now() - r[1] > 60e3) { r[0] = 0; r[1] = Date.now(); }
  if (++r[0] > 30) fail(429, 'Too many requests'); butlerRate.set(ip, r);
  const b = q('SELECT code,name,photo,wa FROM butlers WHERE code=? AND active=1').get(String(params.code).toLowerCase());
  if (!b) fail(404, 'This card is no longer active');
  return { code: b.code, name: b.name, photo: b.photo || '', wa: b.wa };
}, { pub: true });

// auth
route('POST', '/api/login', ({ body, req, res }) => {
  const ip = clientIp(req); const t = loginTries.get(ip) || [0, Date.now()];
  if (Date.now() - t[1] > 15 * 60e3) { t[0] = 0; t[1] = Date.now(); }
  if (t[0] >= 10) fail(429, 'Too many attempts. Try again in 15 minutes.');
  const u = q('SELECT * FROM users WHERE email=? AND active=1').get(String(body.email || '').toLowerCase().trim());
  if (!u || !checkPass(String(body.password || ''), u.pass)) { t[0]++; loginTries.set(ip, t); fail(401, 'Email or password is incorrect'); }
  loginTries.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  q('DELETE FROM sessions WHERE expires<?').run(Date.now());
  q('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(token, u.id, Date.now() + SESSION_HOURS * 36e5);
  audit(u.id, 'login', u.email);
  res.setHeader('Set-Cookie', cookie(token, SESSION_HOURS * 3600));
  return { ok: true };
}, { pub: true });
route('POST', '/api/logout', ({ req, res }) => { const t = parseCookies(req).madi_session; if (t) q('DELETE FROM sessions WHERE token=?').run(t); res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true }; }, { pub: true });
route('GET', '/api/me', ({ user }) => { need(user, true); return { user }; });
route('POST', '/api/me/password', ({ user, body }) => {
  need(user, true);
  const row = q('SELECT pass FROM users WHERE id=?').get(user.id);
  if (!checkPass(String(body.current || ''), row.pass)) fail(400, 'Current password is incorrect');
  if (String(body.next || '').length < 10) fail(400, 'New password must be at least 10 characters');
  q('UPDATE users SET pass=? WHERE id=?').run(hashPass(body.next), user.id); audit(user.id, 'password', user.email); return { ok: true };
});

// bootstrap for the dashboard
route('GET', '/api/admin/bootstrap', ({ user }) => {
  need(user, true);
  const sections = q('SELECT * FROM sections ORDER BY sort').all();
  const counts = q('SELECT section, status, COUNT(*) c FROM items WHERE archived=0 GROUP BY section,status').all();
  const slugs = q(`SELECT slug, section, json_extract(draft,'$.n') n FROM items WHERE archived=0 ORDER BY section,sort`).all();
  return { user, sections, counts, slugs, roles: ROLES, permissions: { publish: can.publish(user), directory: can.directory(user), notices: can.notices(user), users: can.users(user), settings: can.settings(user) } };
});
route('GET', '/api/admin/dashboard', ({ user }) => {
  need(user, true);
  const mine = (r) => can.editSection(user, r.section) || user.role === 'viewer' || user.role === 'ops';
  const all = q('SELECT i.*, u.name updated_by_name FROM items i LEFT JOIN users u ON u.id=i.updated_by WHERE archived=0 ORDER BY updated_at DESC').all().filter(mine).map(r => itemRow(r));
  const today = resortDate(), soon = resortDate(new Date(Date.now() + 14 * 864e5));
  const since = resortDate(new Date(Date.now() - 30 * 864e5));
  const stats = q(`SELECT slug, CASE kind WHEN 'page' THEN 'view' ELSE kind END kind, COUNT(*) n FROM guest_activity WHERE day>=? AND slug IS NOT NULL AND ((kind='page' AND page='exp') OR kind='hiyani') GROUP BY 1,2`).all(since);
  const st = {}; for (const s of stats) (st[s.slug] ||= { view: 0, hiyani: 0 })[s.kind] = s.n;
  const top = Object.entries(st).map(([slug, v]) => ({ slug, ...v })).sort((a, b) => b.view - a.view).slice(0, 10);
  return {
    review: all.filter(i => i.status === 'in_review'),
    changes: all.filter(i => i.status === 'changes'),
    drafts: all.filter(i => i.status === 'draft'),
    stale: all.filter(i => i.stale && i.live),
    expiring: all.filter(i => i.visible_until && i.visible_until >= today && i.visible_until <= soon),
    recent: q(`SELECT a.action,a.target,a.at,u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.action!='login' ORDER BY a.id DESC LIMIT 15`).all(),
    top, totals: { published: all.filter(i => i.live).length, views: top.reduce((a, b) => a + b.view, 0), hiyani: Object.values(st).reduce((a, b) => a + (b.hiyani || 0), 0) }
  };
});

// analytics
const shiftDay = (ds, n) => new Date(Date.parse(ds + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
route('GET', '/api/admin/analytics', ({ user, url }) => {
  need(user, true);
  const today = resortDate();
  let to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : today;
  let from = url.searchParams.get('from');
  const days = Math.max(1, Math.min(400, +url.searchParams.get('days') || 30));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '')) from = shiftDay(to, -(days - 1));
  if (from > to) [from, to] = [to, from];
  const len = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const pto = shiftDay(from, -1), pfrom = shiftDay(pto, -(len - 1));
  const W = 'day BETWEEN ? AND ?';
  const R = (sql, a = from, b = to) => q(sql).all(a, b);
  const totals = (a, b) => {
    const t = q(`SELECT COUNT(DISTINCT visitor) visitors, COUNT(DISTINCT session) sessions, SUM(kind='page') pages, SUM(kind='page' AND page='exp') exp,
      SUM(kind='hiyani') hiyani, SUM(kind='wa') wa, SUM(kind='wa' AND ref='butler') wa_butler, COUNT(DISTINCT CASE WHEN kind='link' THEN visitor END) linked, SUM(kind='copy') copy, SUM(kind='save') saves, SUM(kind='search') searches, SUM(kind='listsend') listsend,
      COUNT(DISTINCT CASE WHEN kind='page' AND page='exp' THEN session END) exp_sessions, COUNT(DISTINCT CASE WHEN kind='hiyani' THEN session END) hiyani_sessions
      FROM guest_activity WHERE ${W}`).get(a, b);
    t.returning = q(`SELECT COUNT(*) c FROM (SELECT visitor FROM guest_activity WHERE ${W} AND visitor IS NOT NULL GROUP BY visitor HAVING COUNT(DISTINCT day)>1)`).get(a, b).c;
    for (const k in t) t[k] = t[k] || 0;
    return t;
  };
  const items = Object.fromEntries(q('SELECT slug, section, json_extract(draft,\'$.n\') n, json_extract(draft,\'$.p\') p, live IS NOT NULL live FROM items').all().map(r => [r.slug, r]));
  const prevViews = Object.fromEntries(R(`SELECT slug, COUNT(*) n FROM guest_activity WHERE ${W} AND kind='page' AND page='exp' GROUP BY slug`, pfrom, pto).map(r => [r.slug, r.n]));
  return {
    range: { from, to, days: len, prevFrom: pfrom, prevTo: pto, today },
    hasDemo: q('SELECT COUNT(*) c FROM guest_activity WHERE demo=1').get().c > 0,
    totals: totals(from, to), prev: totals(pfrom, pto),
    daily: R(`SELECT day, COUNT(DISTINCT visitor) visitors, SUM(kind='page') pages, SUM(kind='hiyani') hiyani FROM guest_activity WHERE ${W} GROUP BY day ORDER BY day`),
    heat: R(`SELECT dow, hour, COUNT(*) n FROM guest_activity WHERE ${W} AND kind='page' GROUP BY dow, hour`),
    experiences: R(`SELECT slug, SUM(kind='page') views, COUNT(DISTINCT CASE WHEN kind='page' THEN visitor END) visitors, SUM(kind='hiyani') hiyani, SUM(kind='save') saves
      FROM guest_activity WHERE ${W} AND slug IS NOT NULL AND (kind IN ('hiyani','save') OR (kind='page' AND page='exp')) GROUP BY slug`)
      .map(r => ({ ...r, prev: prevViews[r.slug] || 0, n: items[r.slug]?.n || r.slug, section: items[r.slug]?.section || '', price: items[r.slug]?.p || '', live: !!items[r.slug]?.live })),
    sectionPages: R(`SELECT slug, COUNT(*) n FROM guest_activity WHERE ${W} AND kind='page' AND page='section' GROUP BY slug`),
    pages: R(`SELECT page, COUNT(*) n FROM guest_activity WHERE ${W} AND kind='page' GROUP BY page ORDER BY n DESC`),
    refs: R(`SELECT COALESCE(ref,'direct') ref, COUNT(*) n FROM guest_activity WHERE ${W} AND kind='page' AND page='exp' GROUP BY 1 ORDER BY n DESC`),
    searches: R(`SELECT q, COUNT(*) n, SUM(n=0) zero FROM guest_activity WHERE ${W} AND kind='search' AND q IS NOT NULL GROUP BY q ORDER BY n DESC LIMIT 60`),
    sources: R(`SELECT COALESCE(src,'direct') src, COUNT(DISTINCT session) sessions, COUNT(DISTINCT visitor) visitors FROM guest_activity WHERE ${W} GROUP BY 1 ORDER BY sessions DESC`),
    devices: R(`SELECT COALESCE(dev,'unknown') dev, COUNT(DISTINCT visitor) n FROM guest_activity WHERE ${W} GROUP BY 1 ORDER BY n DESC`),
    languages: R(`SELECT COALESCE(substr(lang,1,2),'unknown') lang, COUNT(DISTINCT visitor) n FROM guest_activity WHERE ${W} GROUP BY 1 ORDER BY n DESC`),
    sections: q('SELECT id, name, link FROM sections ORDER BY sort').all(),
  };
});
route('DELETE', '/api/admin/analytics/demo', ({ user }) => {
  need(user, can.users(user), 'Only IT can remove demo data');
  const n = q('DELETE FROM guest_activity WHERE demo=1').run().changes; audit(user.id, 'demo data removed', n + ' events'); return { removed: n };
});

// Demo traffic: realistic but simulated guest activity, flagged demo=1 so it is always labelled and can be removed.
function demoTraffic(days = 60) {
  let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (arr, w) => { let t = w.reduce((a, b) => a + b, 0) * rnd(); for (let i = 0; i < arr.length; i++) { if ((t -= w[i]) <= 0) return arr[i]; } return arr[arr.length - 1]; };
  const items = q('SELECT slug, section, live FROM items WHERE live IS NOT NULL AND archived=0').all().map(r => ({ slug: r.slug, section: r.section, ...J(r.live, {}) }));
  if (!items.length) return 0;
  const hot = { 'sunset-cruise': 9, 'sandbank-dinner': 7, 'spa-ritual': 8, 'house-reef-snorkel': 6, 'discover-scuba': 5, 'main-restaurant': 7, 'floating-breakfast': 6, kokko: 5, 'couples': 5, 'manta-safari': 5, 'teppanyaki': 4, 'sunset-bar': 4, 'proposal': 3 };
  const w = items.map(i => hot[i.slug] || 1 + rnd() * 2.5);
  const rate = Object.fromEntries(items.map(i => [i.slug, /Complimentary|Included/.test(i.p) ? 0.03 + rnd() * 0.06 : i.slug === 'sandbank-dinner' ? 0.09 : i.slug === 'spa-ritual' ? 0.32 : 0.12 + rnd() * 0.2]));
  const secs = [...new Set(items.map(i => i.section))];
  const terms = [['massage', 1], ['dolphin', 1], ['dinner', 1], ['snorkel', 1], ['sunset', 1], ['kids', 1], ['yoga', 1], ['fishing', 1], ['birthday', 1], ['diving', 1],
    ['laundry', 0], ['airport transfer', 0], ['halal', 0], ['gluten free', 0], ['wifi password', 0], ['tennis lesson', 0], ['seaplane', 0], ['vegan menu', 0]];
  const termW = [9, 8, 7, 6, 6, 5, 4, 3, 3, 3, 5, 6, 3, 3, 4, 2, 4, 3];
  const langs = ['en', 'de', 'ru', 'it', 'zh', 'fr', 'ar', 'ja', 'es'], langW = [38, 12, 14, 8, 10, 6, 4, 3, 5];
  const srcs = ['villa-qr', 'restaurant-qr', 'spa-qr', 'jetty-qr', 'direct'], srcW = [40, 15, 8, 7, 30];
  const hourW = [0, 0, 0, 0, 0, 0, 2, 7, 9, 6, 4, 4, 6, 6, 4, 4, 6, 9, 11, 10, 8, 5, 2, 1];
  const off = (() => { const m = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' }).format(new Date()).match(/GMT([+-]\d+)?/); return m && m[1] ? +m[1] : 0; })();
  const today = resortDate(); let count = 0;
  const visitors = [];
  for (let d = -days - 10; d <= 0; d++) { // arrivals
    const day = shiftDay(today, d), dec = +day.slice(5, 7) === 12 ? 1.35 : 1;
    const arrivals = Math.round((5 + rnd() * 6) * dec);
    for (let i = 0; i < arrivals; i++) visitors.push({ id: 'demo-' + crypto.randomBytes(5).toString('hex'), arr: d, stay: 4 + Math.floor(rnd() * 7),
      lang: pick(langs, langW), dev: pick(['phone', 'tablet', 'desktop'], [84, 10, 6]), saved: new Set() });
  }
  tx(() => {
    for (let d = -days + 1; d <= 0; d++) {
      const day = shiftDay(today, d), [y, mo, da] = day.split('-').map(Number);
      for (const v of visitors) {
        const pre = d >= v.arr - 3 && d < v.arr, inHouse = d >= v.arr && d < v.arr + v.stay;
        if (!pre && !inHouse) continue;
        const nSess = pre ? (rnd() < 0.35 ? 1 : 0) : (rnd() < 0.55 ? 1 : 0) + (rnd() < 0.25 ? 1 : 0);
        for (let s = 0; s < nSess; s++) {
          const sid = 'demo-' + crypto.randomBytes(5).toString('hex');
          const src = pre ? 'pre-arrival-email' : d === v.arr && s === 0 ? 'welcome-card' : pick(srcs, srcW);
          const hour = pre ? 8 + Math.floor(rnd() * 14) : pick([...Array(24).keys()], hourW);
          let t = Date.UTC(y, mo - 1, da, hour - off, Math.floor(rnd() * 60), Math.floor(rnd() * 60));
          const base = { v: v.id, s: sid, src, dev: pre && rnd() < 0.4 ? 'desktop' : v.dev, lang: v.lang };
          const ev = (e) => { insEvent({ ...base, ...e }, new Date(t), 1); count++; t += (20 + rnd() * 80) * 1000; };
          let prev = 'direct', page = 'home'; ev({ kind: 'page', page: 'home', ref: 'direct' });
          const steps = 2 + Math.floor(rnd() * 8);
          for (let k = 0; k < steps; k++) {
            const nextPage = pick(['section', 'exp', 'whatson', 'map', 'search', 'mylist', 'home'], [22, 38, 12, 8, 7, 4, 9]);
            if (nextPage === 'exp') {
              const it = page === 'section' && rnd() < 0.8 ? pick(items.filter(i => i.section === prev), items.filter(i => i.section === prev).map(i => w[items.indexOf(i)])) || pick(items, w) : pick(items, w);
              ev({ kind: 'page', page: 'exp', slug: it.slug, ref: page });
              if (!v.saved.has(it.slug) && rnd() < 0.11) { v.saved.add(it.slug); ev({ kind: 'save', slug: it.slug }); }
              if (rnd() < rate[it.slug] * (pre ? 0.6 : 1)) { ev({ kind: 'hiyani', slug: it.slug }); const m = rnd(); if (m < 0.72) ev({ kind: 'wa', slug: it.slug }); else if (m < 0.86) ev({ kind: 'copy', slug: it.slug }); }
              page = 'exp'; prev = it.section; continue;
            }
            if (nextPage === 'section') { const sec = pick(secs, secs.map(sc => items.filter(i => i.section === sc).reduce((a, i) => a + w[items.indexOf(i)], 0))); ev({ kind: 'page', page: 'section', slug: sec, ref: page }); page = 'section'; prev = sec; continue; }
            if (nextPage === 'search') {
              ev({ kind: 'page', page: 'search', ref: page });
              const [term, has] = pick(terms, termW);
              const n = has ? items.filter(i => (i.n + ' ' + i.d).toLowerCase().includes(term.split(' ')[0])).length || 1 : 0;
              ev({ kind: 'search', q: term, n }); page = 'search'; continue;
            }
            if (nextPage === 'mylist' && v.saved.size) { ev({ kind: 'page', page: 'mylist', ref: page }); if (rnd() < 0.25) { ev({ kind: 'listsend' }); for (const sl of v.saved) ev({ kind: 'hiyani', slug: sl }); } page = 'mylist'; continue; }
            if (nextPage === 'mylist') continue;
            ev({ kind: 'page', page: nextPage, ref: page }); page = nextPage;
          }
        }
      }
    }
  });
  return count;
}

// items
route('GET', '/api/admin/items', ({ user, url }) => {
  need(user, true);
  const s = url.searchParams.get('section'), archived = url.searchParams.get('archived') === '1' ? 1 : 0;
  const rows = s ? q('SELECT i.*, u.name updated_by_name FROM items i LEFT JOIN users u ON u.id=i.updated_by WHERE section=? AND archived=? ORDER BY sort,id').all(s, archived)
    : q('SELECT i.*, u.name updated_by_name FROM items i LEFT JOIN users u ON u.id=i.updated_by WHERE archived=? ORDER BY section,sort,id').all(archived);
  return { items: rows.map(r => itemRow(r)) };
});
route('GET', '/api/admin/items/:id', ({ user, params }) => { need(user, true); const r = getItem(+params.id); if (!r) fail(404, 'Not found'); return { item: itemRow(r, true), canEdit: can.editSection(user, r.section) }; });
route('POST', '/api/admin/items', ({ user, body }) => {
  need(user, can.editSection(user, body.section), 'You can only add items to your own sections');
  if (!q('SELECT 1 FROM sections WHERE id=?').get(body.section)) fail(400, 'Unknown section');
  const data = cleanItemData(body.draft || {}); if (!data.n) fail(400, 'Please give it a name');
  let slug = slugify(body.slug || data.n), n = 2; const base = slug;
  while (q('SELECT 1 FROM items WHERE slug=?').get(slug)) slug = base + '-' + n++;
  const max = q('SELECT COALESCE(MAX(sort),0) m FROM items WHERE section=?').get(body.section).m;
  const r = q('INSERT INTO items(slug,section,draft,status,sort,updated_by,updated_at,reviewed_at) VALUES(?,?,?,?,?,?,?,?)').run(slug, body.section, JSON.stringify(data), 'draft', max + 1, user.id, now(), now());
  const id = Number(r.lastInsertRowid); addVersion(id, data, 'created', user.id); audit(user.id, 'created', data.n);
  return { item: itemRow(getItem(id), true) };
});
route('PUT', '/api/admin/items/:id', ({ user, params, body }) => {
  const r = getItem(+params.id); if (!r) fail(404, 'Not found');
  need(user, can.editSection(user, r.section), 'You can only edit your own sections');
  if (body.section && body.section !== r.section) need(user, can.editSection(user, body.section), 'You cannot move items to that section');
  const data = cleanItemData(body.draft || {}); if (!data.n) fail(400, 'Please give it a name');
  const vf = body.visible_from || null, vu = body.visible_until || null;
  if (vf && vu && vu < vf) fail(400, 'The end date is before the start date');
  // Any change that differs from the live version becomes a draft until Digital Marketing publishes it.
  const status = r.live && JSON.stringify(data) === r.live ? 'published' : 'draft';
  q('UPDATE items SET draft=?, section=?, visible_from=?, visible_until=?, status=?, updated_by=?, updated_at=?, reviewed_at=? WHERE id=?')
    .run(JSON.stringify(data), body.section || r.section, vf, vu, status, user.id, now(), now(), r.id);
  addVersion(r.id, data, 'saved', user.id); audit(user.id, 'saved', data.n);
  return { item: itemRow(getItem(r.id), true) };
});
const transition = (action) => ({ user, params, body }) => {
  const r = getItem(+params.id); if (!r) fail(404, 'Not found');
  const data = J(r.draft, {}), t = now(), comment = String(body.comment || '').slice(0, 1000);
  if (action === 'submit') {
    need(user, can.editSection(user, r.section));
    if (r.live && r.live === r.draft) fail(400, 'Nothing has changed since it was published. Edit and save first.');
    q(`UPDATE items SET status='in_review', review_note=NULL, updated_at=? WHERE id=?`).run(t, r.id);
  } else if (action === 'publish') {
    need(user, can.publish(user), 'Only Digital Marketing can publish');
    if (!data.n) fail(400, 'Missing name');
    q(`UPDATE items SET live=draft, status='published', review_note=NULL, published_at=?, reviewed_at=?, updated_at=? WHERE id=?`).run(t, t, t, r.id);
  } else if (action === 'reject') {
    need(user, can.publish(user), 'Only Digital Marketing can send items back');
    if (!comment) fail(400, 'Please say what needs changing');
    q(`UPDATE items SET status='changes', review_note=?, updated_at=? WHERE id=?`).run(comment, t, r.id);
  } else if (action === 'unpublish') {
    need(user, can.publish(user), 'Only Digital Marketing can take items offline');
    q(`UPDATE items SET live=NULL, status='draft', updated_at=? WHERE id=?`).run(t, r.id);
  } else if (action === 'discard') {
    need(user, can.editSection(user, r.section)); if (!r.live) fail(400, 'Nothing published to go back to');
    q(`UPDATE items SET draft=live, status='published', review_note=NULL, updated_at=? WHERE id=?`).run(t, r.id);
  } else if (action === 'archive' || action === 'unarchive') {
    need(user, can.publish(user) || can.editSection(user, r.section));
    q(`UPDATE items SET archived=?, live=CASE WHEN ?=1 THEN NULL ELSE live END, status=CASE WHEN ?=1 THEN 'draft' ELSE status END, updated_at=? WHERE id=?`)
      .run(action === 'archive' ? 1 : 0, action === 'archive' ? 1 : 0, action === 'archive' ? 1 : 0, t, r.id);
  } else if (action === 'reviewed') {
    need(user, can.editSection(user, r.section)); q('UPDATE items SET reviewed_at=? WHERE id=?').run(t, r.id);
  } else if (action === 'restore') {
    need(user, can.editSection(user, r.section));
    const v = q('SELECT data FROM versions WHERE id=? AND item_id=?').get(+body.version, r.id); if (!v) fail(404, 'Version not found');
    q(`UPDATE items SET draft=?, status=CASE WHEN live=? THEN 'published' ELSE 'draft' END, updated_by=?, updated_at=? WHERE id=?`).run(v.data, v.data, user.id, t, r.id);
    addVersion(r.id, J(v.data, {}), 'restored', user.id, 'Restored version ' + body.version);
  }
  if (!['reviewed', 'restore'].includes(action)) addVersion(r.id, data, action, user.id, comment);
  audit(user.id, action, data.n);
  return { item: itemRow(getItem(r.id), true) };
};
for (const a of ['submit', 'publish', 'reject', 'unpublish', 'discard', 'archive', 'unarchive', 'reviewed', 'restore']) route('POST', '/api/admin/items/:id/' + a, transition(a));
route('POST', '/api/admin/sections/:id/order', ({ user, params, body }) => {
  need(user, can.editSection(user, params.id));
  tx(() => (body.ids || []).forEach((id, i) => q('UPDATE items SET sort=? WHERE id=? AND section=?').run(i, +id, params.id)));
  return { ok: true };
});
route('PUT', '/api/admin/sections/:id', ({ user, params, body }) => {
  need(user, can.editSection(user, params.id));
  q('UPDATE sections SET intro=? WHERE id=?').run(String(body.intro || '').slice(0, 600), params.id); audit(user.id, 'section intro', params.id); return { ok: true };
});

// events (What's On): live as soon as saved
const cleanEvent = (b) => {
  const time = String(b.time || ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(400, 'Time must look like 19:30');
  const days = (Array.isArray(b.days) ? b.days : []).map(Number).filter(d => d >= 0 && d <= 6);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : null;
  if (!days.length && !date) fail(400, 'Choose the days it runs, or a single date');
  if (!String(b.title || '').trim()) fail(400, 'Please give it a title');
  return { title: String(b.title).slice(0, 120).trim(), venue: String(b.venue || '').slice(0, 120), time, days: JSON.stringify(date ? [] : [...new Set(days)].sort()), date,
    item_slug: String(b.item_slug || '') || null, kids: b.kids ? 1 : 0, hiyani: b.hiyani ? 1 : 0, active: b.active === false ? 0 : 1, section: String(b.section || '') };
};
route('GET', '/api/admin/events', ({ user }) => { need(user, true); return { events: q('SELECT e.*, u.name updated_by_name FROM events e LEFT JOIN users u ON u.id=e.updated_by ORDER BY time').all().map(e => ({ ...e, days: J(e.days, []) })) }; });
route('POST', '/api/admin/events', ({ user, body }) => {
  const e = cleanEvent(body); need(user, can.editSection(user, e.section), 'You can only add events for your own sections');
  q('INSERT INTO events(section,title,venue,time,days,date,item_slug,kids,hiyani,active,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(e.section, e.title, e.venue, e.time, e.days, e.date, e.item_slug, e.kids, e.hiyani, e.active, user.id, now());
  audit(user.id, 'event added', e.title); return { ok: true };
});
route('PUT', '/api/admin/events/:id', ({ user, params, body }) => {
  const old = q('SELECT * FROM events WHERE id=?').get(+params.id); if (!old) fail(404, 'Not found');
  const e = cleanEvent(body); need(user, can.editSection(user, old.section) && can.editSection(user, e.section), 'You can only edit events for your own sections');
  q('UPDATE events SET section=?,title=?,venue=?,time=?,days=?,date=?,item_slug=?,kids=?,hiyani=?,active=?,updated_by=?,updated_at=? WHERE id=?')
    .run(e.section, e.title, e.venue, e.time, e.days, e.date, e.item_slug, e.kids, e.hiyani, e.active, user.id, now(), old.id);
  audit(user.id, 'event updated', e.title); return { ok: true };
});
route('DELETE', '/api/admin/events/:id', ({ user, params }) => {
  const old = q('SELECT * FROM events WHERE id=?').get(+params.id); if (!old) fail(404, 'Not found');
  need(user, can.editSection(user, old.section)); q('DELETE FROM events WHERE id=?').run(old.id); audit(user.id, 'event deleted', old.title); return { ok: true };
});

// directory, settings, notices
route('GET', '/api/admin/directory', ({ user }) => {
  need(user, true);
  const kv = Object.fromEntries(q('SELECT key,value FROM kv').all().map(r => [r.key, J(r.value, null)]));
  return { facilities: q('SELECT * FROM facilities ORDER BY sort,id').all(), hiyani: kv.hiyani || {}, plans: kv.plans || [], essentials: kv.essentials || [], brochures: kv.brochures || [], map: kv.map || null };
});
// A facility may have no pin (x and y empty): it is listed for guests but not drawn on the map.
const pinXY = (f) => { const x = f.x, y = f.y; if (x == null || y == null || x === '' || y === '' || !isFinite(+x) || !isFinite(+y)) return [null, null]; return [Math.max(0, Math.min(100, +x)), Math.max(0, Math.min(100, +y))]; };
route('PUT', '/api/admin/facilities', ({ user, body }) => {
  need(user, can.directory(user), 'Only Front Office, Digital Marketing and IT can edit the directory');
  const list = (body.facilities || []).slice(0, 100);
  tx(() => {
    const keep = [];
    list.forEach((f, i) => {
      const name = String(f.name || '').trim().slice(0, 120); if (!name) return;
      const vals = [name, String(f.hours || '').slice(0, 200), Math.max(0, Math.min(24, +f.open_from || 0)), Math.max(0, Math.min(24, f.open_to === '' || f.open_to == null ? 24 : +f.open_to)),
        ...pinXY(f), String(f.item_slug || '') || null, i, user.id, now()];
      if (f.id) { q('UPDATE facilities SET name=?,hours=?,open_from=?,open_to=?,x=?,y=?,item_slug=?,sort=?,updated_by=?,updated_at=? WHERE id=?').run(...vals, +f.id); keep.push(+f.id); }
      else { const r = q('INSERT INTO facilities(key,name,hours,open_from,open_to,x,y,item_slug,sort,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(slugify(name) + '-' + Date.now().toString(36), ...vals); keep.push(Number(r.lastInsertRowid)); }
    });
    for (const r of q('SELECT id FROM facilities').all()) if (!keep.includes(r.id)) q('DELETE FROM facilities WHERE id=?').run(r.id);
  });
  audit(user.id, 'directory updated', 'facilities'); return { ok: true };
});
route('GET', '/api/admin/brand', ({ user }) => { need(user, can.settings(user)); return { brand: getBrand(), defaults: BRAND }; });
route('PUT', '/api/admin/kv/:key', ({ user, params, body }) => {
  const k = params.key;
  if (!['hiyani', 'plans', 'essentials', 'brochures', 'map', 'brand'].includes(k)) fail(404, 'Unknown setting');
  if (k === 'brand') { need(user, can.settings(user), 'Only Digital Marketing and IT can change the branding'); if (body.value && body.value.name !== undefined && !String(body.value.name).trim()) fail(400, 'The portal name cannot be empty. To hide it, set Header shows to Logo only.'); }
  need(user, k === 'hiyani' || k === 'plans' ? can.settings(user) || can.directory(user) : can.directory(user));
  let v = body.value;
  if (k === 'hiyani') v = { wa: String(v.wa || '').replace(/\D/g, '').slice(0, 15), ext: String(v.ext || '').slice(0, 10), hours: String(v.hours || '').slice(0, 60), link_days: Math.max(1, Math.min(60, Math.round(+v.link_days) || 14)) };
  // The island map: an uploaded picture and its size. Pins are kept as percentages of it; null puts the placeholder back.
  else if (k === 'map') { const u = String(v?.url || ''), w = Math.round(+v?.w), h = Math.round(+v?.h); v = u.startsWith('/uploads/') && w > 0 && h > 0 && w <= 20000 && h <= 20000 ? { url: u.slice(0, 200), w, h } : null; }
  else if (k === 'brand') v = cleanBrand(v);
  else if (k === 'brochures') v = (Array.isArray(v) ? v : []).map(b => ({ n: String(b.n || '').slice(0, 120), url: String(b.url || '').startsWith('/uploads/') ? String(b.url) : '' })).filter(b => b.n);
  else v = (Array.isArray(v) ? v : []).map(r => [String(r[0] || '').slice(0, 120), String(r[1] || '').slice(0, 500)]).filter(r => r[0]);
  q('INSERT OR REPLACE INTO kv(key,value,updated_by,updated_at) VALUES(?,?,?,?)').run(k, JSON.stringify(v), user.id, now());
  audit(user.id, 'updated', k); return { ok: true };
});
// butlers: Front Office, Digital Marketing and IT keep the list; changes are live straight away
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newCode = () => { let c; do { c = [...crypto.randomBytes(6)].map(x => CODE_CHARS[x % CODE_CHARS.length]).join(''); } while (q('SELECT 1 FROM butlers WHERE code=?').get(c)); return c; };
const cleanButler = (b) => {
  const name = String(b.name || '').trim().slice(0, 60); if (!name) fail(400, 'Enter the butler’s name');
  const wa = String(b.wa || '').replace(/\D/g, '').slice(0, 15); if (wa.length < 7) fail(400, 'Enter a WhatsApp number with the country code, for example 9607xxxxxx');
  const photo = String(b.photo || ''); return { name, wa, photo: photo.startsWith('/uploads/') ? photo.slice(0, 200) : '', active: b.active === false ? 0 : 1 };
};
route('GET', '/api/admin/butlers', ({ user }) => {
  need(user, true);
  const since = resortDate(new Date(Date.now() - 30 * 864e5));
  const links = Object.fromEntries(q(`SELECT slug, COUNT(DISTINCT visitor) n FROM guest_activity WHERE kind='link' AND day>=? GROUP BY slug`).all(since).map(r => [r.slug, r.n]));
  return { butlers: q('SELECT b.*, u.name updated_by_name FROM butlers b LEFT JOIN users u ON u.id=b.updated_by ORDER BY b.active DESC, b.name').all().map(b => ({ ...b, linked30: links[b.code] || 0 })) };
});
route('POST', '/api/admin/butlers', ({ user, body }) => {
  need(user, can.directory(user), 'Only Front Office, Digital Marketing and IT can manage butlers');
  const b = cleanButler(body);
  q('INSERT INTO butlers(code,name,photo,wa,active,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)').run(newCode(), b.name, b.photo, b.wa, b.active, user.id, now());
  audit(user.id, 'butler added', b.name); return { ok: true };
});
route('PUT', '/api/admin/butlers/:id', ({ user, params, body }) => {
  need(user, can.directory(user), 'Only Front Office, Digital Marketing and IT can manage butlers');
  const old = q('SELECT * FROM butlers WHERE id=?').get(+params.id); if (!old) fail(404, 'Not found');
  const b = cleanButler(body);
  q('UPDATE butlers SET name=?,photo=?,wa=?,active=?,updated_by=?,updated_at=? WHERE id=?').run(b.name, b.photo, b.wa, b.active, user.id, now(), old.id);
  audit(user.id, 'butler updated', b.name); return { ok: true };
});
route('POST', '/api/admin/butlers/:id/newcode', ({ user, params }) => {
  need(user, can.directory(user)); const old = q('SELECT * FROM butlers WHERE id=?').get(+params.id); if (!old) fail(404, 'Not found');
  q('UPDATE butlers SET code=?,updated_by=?,updated_at=? WHERE id=?').run(newCode(), user.id, now(), old.id);
  audit(user.id, 'butler card replaced', old.name); return { ok: true };
});
route('DELETE', '/api/admin/butlers/:id', ({ user, params }) => {
  need(user, can.directory(user)); const old = q('SELECT * FROM butlers WHERE id=?').get(+params.id); if (!old) fail(404, 'Not found');
  q('DELETE FROM butlers WHERE id=?').run(old.id); audit(user.id, 'butler removed', old.name); return { ok: true };
});
route('GET', '/api/admin/notices', ({ user }) => { need(user, true); return { notices: q('SELECT n.*, u.name by_name FROM notices n LEFT JOIN users u ON u.id=n.created_by ORDER BY id DESC').all(), today: resortDate() }; });
route('POST', '/api/admin/notices', ({ user, body }) => {
  need(user, can.notices(user)); const text = String(body.text || '').trim().slice(0, 300); if (!text) fail(400, 'Write the notice');
  q('INSERT INTO notices(text,starts,ends,created_by,created_at) VALUES(?,?,?,?,?)').run(text, body.starts || resortDate(), body.ends || null, user.id, now());
  audit(user.id, 'notice posted', text); return { ok: true };
});
route('DELETE', '/api/admin/notices/:id', ({ user, params }) => { need(user, can.notices(user)); q('DELETE FROM notices WHERE id=?').run(+params.id); audit(user.id, 'notice removed', params.id); return { ok: true }; });

// media
const SIGS = [['image/jpeg', '.jpg', [0xff, 0xd8, 0xff]], ['image/png', '.png', [0x89, 0x50, 0x4e, 0x47]], ['image/webp', '.webp', [0x52, 0x49, 0x46, 0x46]], ['application/pdf', '.pdf', [0x25, 0x50, 0x44, 0x46]]];
route('POST', '/api/admin/media', ({ user, body }) => {
  need(user, ['admin', 'approver', 'editor', 'ops'].includes(user?.role));
  const buf = Buffer.from(String(body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) fail(400, 'Empty file'); if (buf.length > 8 * 1024 * 1024) fail(413, 'Files must be under 8 MB');
  const sig = SIGS.find(s => s[2].every((b, i) => buf[i] === b)); if (!sig) fail(400, 'Use JPEG, PNG, WebP or PDF files');
  const file = Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex') + sig[1];
  fs.writeFileSync(path.join(UPLOADS, file), buf);
  q('INSERT INTO media(file,name,mime,size,uploaded_by,at) VALUES(?,?,?,?,?,?)').run(file, String(body.name || file).slice(0, 200), sig[0], buf.length, user.id, now());
  return { url: '/uploads/' + file, mime: sig[0] };
});
route('GET', '/api/admin/media', ({ user }) => { need(user, true); return { media: q('SELECT m.*, u.name by_name FROM media m LEFT JOIN users u ON u.id=m.uploaded_by ORDER BY id DESC LIMIT 200').all().map(m => ({ ...m, url: '/uploads/' + m.file })) }; });

// users
route('GET', '/api/admin/users', ({ user }) => { need(user, can.users(user)); return { users: q('SELECT id,email,name,role,sections,active,created_at FROM users ORDER BY name').all().map(u => ({ ...u, sections: J(u.sections, []) })) }; });
route('POST', '/api/admin/users', ({ user, body }) => {
  need(user, can.users(user));
  const email = String(body.email || '').toLowerCase().trim(); if (!/^[^@\s]+@[^@\s]+$/.test(email)) fail(400, 'Enter a valid email');
  if (!ROLES.includes(body.role)) fail(400, 'Choose a role'); if (String(body.password || '').length < 10) fail(400, 'Temporary password must be at least 10 characters');
  if (q('SELECT 1 FROM users WHERE email=?').get(email)) fail(400, 'That email already has an account');
  q('INSERT INTO users(email,name,role,sections,pass,created_at) VALUES(?,?,?,?,?,?)').run(email, String(body.name || email).slice(0, 80), body.role, JSON.stringify(body.sections || []), hashPass(body.password), now());
  audit(user.id, 'user added', email); return { ok: true };
});
route('PUT', '/api/admin/users/:id', ({ user, params, body }) => {
  need(user, can.users(user)); const u = q('SELECT * FROM users WHERE id=?').get(+params.id); if (!u) fail(404, 'Not found');
  if (u.id === user.id && (body.role !== 'admin' || body.active === false)) fail(400, 'You cannot remove your own admin access');
  if (!ROLES.includes(body.role)) fail(400, 'Choose a role');
  q('UPDATE users SET name=?, role=?, sections=?, active=? WHERE id=?').run(String(body.name || u.name).slice(0, 80), body.role, JSON.stringify(body.sections || []), body.active === false ? 0 : 1, u.id);
  if (body.password) { if (String(body.password).length < 10) fail(400, 'Password must be at least 10 characters'); q('UPDATE users SET pass=? WHERE id=?').run(hashPass(body.password), u.id); }
  if (body.active === false) q('DELETE FROM sessions WHERE user_id=?').run(u.id);
  audit(user.id, 'user updated', u.email); return { ok: true };
});
route('GET', '/api/admin/audit', ({ user }) => { need(user, can.publish(user) || user?.role === 'admin' || user?.role === 'viewer'); return { audit: q('SELECT a.*, u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300').all() }; });

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  try {
    if (p.startsWith('/api/')) {
      const r = routes.find(r => r.method === req.method && r.re.test(p));
      if (!r) return send(res, 404, { error: 'Not found' });
      // Writes must be JSON (blocks simple cross-site form posts alongside SameSite cookies).
      if (req.method !== 'GET' && !String(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, { error: 'JSON required' });
      const body = req.method === 'GET' ? {} : await readBody(req);
      const user = currentUser(req);
      const out = await r.handler({ req, res, url, body, user, params: p.match(r.re).groups || {} });
      return send(res, 200, out);
    }
    if (p.startsWith('/uploads/')) return serveStatic(res, UPLOADS, p.slice(9), 'public, max-age=31536000, immutable');
    if (p === '/admin' ) { res.writeHead(302, { Location: '/admin/' }); return res.end(); }
    if (p === '/admin/' || p === '/admin/index.html') return servePage(req, res, path.join(ROOT, 'public', 'admin', 'index.html'), true);
    if (p.startsWith('/admin/')) return serveStatic(res, path.join(ROOT, 'public', 'admin'), p.slice(7) || 'index.html');
    if (p === '/' || p === '/index.html') return servePage(req, res, path.join(ROOT, 'public', 'index.html'));
    return serveStatic(res, path.join(ROOT, 'public'), p.slice(1));
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.code, { error: e.message });
    console.error(e); return send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
});

// CLI: node server.js --create-admin email "Name"   (prompts for nothing; prints a one-time password)
if (process.argv[2] === '--create-admin') {
  const email = String(process.argv[3] || '').toLowerCase(), name = process.argv[4] || 'Administrator';
  if (!email.includes('@')) { console.error('Usage: node server.js --create-admin you@example.com "Your Name"'); process.exit(1); }
  const pw = crypto.randomBytes(9).toString('base64url');
  q('INSERT OR REPLACE INTO users(email,name,role,sections,pass,created_at) VALUES(?,?,?,?,?,?)').run(email, name, 'admin', '[]', hashPass(pw), now());
  console.log(`Admin ${email} created. One-time password: ${pw}\nSign in at /admin and change it under My account.`); process.exit(0);
}
seed(); seedUsers();
q('DELETE FROM guest_activity WHERE day < ?').run(resortDate(new Date(Date.now() - 400 * 864e5))); // keep about 13 months
if (process.argv[2] === '--demo-traffic') {
  const removed = q('DELETE FROM guest_activity WHERE demo=1').run().changes;
  const n = demoTraffic(Math.max(7, Math.min(365, +process.argv[3] || 60)));
  console.log(`Demo traffic: removed ${removed} old demo events, added ${n} new ones (labelled as demo; remove them from the Analytics page or with --clear-demo).`); process.exit(0);
}
if (process.argv[2] === '--clear-demo') { console.log('Removed', q('DELETE FROM guest_activity WHERE demo=1').run().changes, 'demo events.'); process.exit(0); }
server.listen(PORT, HOST, () => console.log(`Madi running:  guest site http://${HOST}:${PORT}/   content system http://${HOST}:${PORT}/admin/`));
module.exports = { server, db };
