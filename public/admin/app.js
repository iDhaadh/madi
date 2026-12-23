'use strict';
{
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, boot: null, sideOpen: false };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const ROLE_NAMES = { admin: 'IT administrator', approver: 'Digital Marketing (approver)', editor: 'Department editor', ops: 'Front Office / duty manager', viewer: 'Viewer (management)' };
const STATUS = { published: 'Live', draft: 'Draft', in_review: 'Awaiting review', changes: 'Changes requested' };
const ILLUS = ['dine', 'cocktail', 'wine', 'chef', 'dive', 'snorkel', 'surf', 'manta', 'turtle', 'boat', 'fish', 'village', 'sandbank', 'tray', 'music', 'guitar', 'cinema', 'mic', 'ball', 'spa', 'yoga', 'gym', 'heart', 'ring', 'cake', 'kite', 'moon', 'drum', 'leaf', 'stars', 'star'];
// Branding, written into the page head by the server.
const BR = (() => { try { return JSON.parse(document.querySelector('meta[name=brand]').content); } catch { return { name: 'Madi', resort: 'Madifushi', resort_full: 'Madifushi Private Island', logo: '', logo_dark: '', header: 'both', main: '#0b4a55', accent: '#37c2bb', button: '#ff6b55' }; } })();
const RAY = '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="#fff"/><path d="M20 11c6 0 12 3 16 8-5 0-9 2-12 4l-4 9-4-9c-3-2-7-4-12-4 4-5 10-8 16-8z" fill="' + BR.main + '"/><path d="M20 32v5" stroke="' + BR.main + '" stroke-width="1.5"/></svg>';

// ------------------------------------------------------------ api & ui helpers
async function api(method, url, body) {
  const opt = { method, credentials: 'same-origin', headers: {} };
  if (method !== 'GET') { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body || {}); }
  const r = await fetch(url, opt);
  let j = {}; try { j = await r.json(); } catch {}
  if (r.status === 401 && url !== '/api/login') { S.me = null; render(); throw new Error(j.error || 'Please sign in'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
let toastT;
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), bad ? 4000 : 2200); }
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
function modal(html, onReady) { $('#dlg').innerHTML = html; $('#modal').classList.add('on'); onReady && onReady($('#dlg')); setTimeout(() => $('#dlg input, #dlg textarea, #dlg select, #dlg button')?.focus(), 30); }
const closeModal = () => $('#modal').classList.remove('on');
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.closest('[data-x]')) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
function confirmBox(title, text, okLabel, danger) {
  return new Promise(res => {
    modal(`<h2>${esc(title)}</h2><p class="muted" style="margin-top:8px">${esc(text)}</p><div class="btns"><button class="btn o" data-x>Cancel</button><button class="btn ${danger ? 'c' : ''}" id="cfOk">${esc(okLabel)}</button></div>`,
      d => { $('#cfOk', d).onclick = () => { closeModal(); res(true); }; $$('[data-x]', d).forEach(b => b.addEventListener('click', () => res(false))); });
  });
}
const fmtDate = (iso) => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }); };
const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : fmtDate(iso); };
const pills = (i) => `<span class="pill p-${i.status}">${STATUS[i.status] || i.status}</span>${i.has_changes ? ' <span class="pill p-edit">Edited since live</span>' : ''}${i.stale ? ' <span class="pill p-stale">Review due</span>' : ''}${i.archived ? ' <span class="pill p-off">Archived</span>' : ''}`;
const secName = (id) => S.boot?.sections.find(s => s.id === id)?.name || id;
const canEdit = (sec) => ['admin', 'approver'].includes(S.me.role) || (S.me.role === 'editor' && S.me.sections.includes(sec));
const P = () => S.boot.permissions;
const thumb = (d) => d.photos?.[0] ? `<span class="thumb" style="background-image:url('${esc(d.photos[0])}')"></span>` : `<span class="thumb">${esc((d.n || '?').slice(0, 2))}</span>`;
const editable = () => S.boot.sections.filter(s => !s.link && canEdit(s.id));

// Resize photos in the browser before upload (keeps pages fast on resort Wi-Fi).
// Maps are kept larger (max 2600 px) and sharper so small labels stay readable when guests zoom in.
async function fileToData(file, max = 1600, quality = 0.82) {
  if (file.type === 'application/pdf') return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  if (!/^image\//.test(file.type)) throw new Error('Please choose a photo or a PDF');
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // transparent PNGs get white, not black
  g.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/jpeg', quality), w: c.width, h: c.height };
}
async function upload(file, max, quality) {
  const d = await fileToData(file, max, quality), data = typeof d === 'string' ? d : d.data;
  const r = await api('POST', '/api/admin/media', { name: file.name, data });
  return typeof d === 'string' ? r : { ...r, w: d.w, h: d.h };
}

// ------------------------------------------------------------ shell
async function start() {
  try { const r = await api('GET', '/api/me'); S.me = r.user; S.boot = await api('GET', '/api/admin/bootstrap'); } catch { S.me = null; }
  render();
}
const sideMark = () => BR.logo_dark ? `<img src="${esc(BR.logo_dark)}" alt="${esc(BR.name)}">` : BR.logo ? `<img class="plate" src="${esc(BR.logo)}" alt="${esc(BR.name)}">` : RAY;
window.addEventListener('hashchange', () => { S.sideOpen = false; render(); });

function render() {
  if (!S.me) return renderLogin();
  const h = (location.hash || '#dashboard').slice(1);
  const [view, arg] = h.split('/');
  const reviewN = S.boot.counts.filter(c => c.status === 'in_review').reduce((a, b) => a + b.c, 0);
  const nav = (href, label, extra = '') => `<a href="#${href}" class="${(view === href.split('/')[0] && (!href.includes('/') || arg === href.split('/')[1])) ? 'on' : ''}">${label}${extra}</a>`;
  $('#root').innerHTML = `
  <div class="mtop"><button id="menuB" aria-label="Menu"><svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" fill="none" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button><b>${esc(BR.name)}</b></div>
  <div class="shell">
   <nav class="side ${S.sideOpen ? 'open' : ''}" aria-label="Content system">
    <div class="brand">${sideMark()}<div>${BR.header === 'logo' && BR.logo ? '' : `<b>${esc(BR.name)}</b>`}<small>Content system</small></div></div>
    ${nav('dashboard', 'Overview', P().publish && reviewN ? `<span class="n">${reviewN}</span>` : '')}
    ${nav('analytics', 'Guest analytics')}
    <div class="grp">Guest sections</div>
    ${S.boot.sections.map(s => s.link ? '' : nav('section/' + s.id, esc(s.name) + (canEdit(s.id) ? '' : ' <small style="opacity:.6;margin-left:auto">view</small>'))).join('')}
    <div class="grp">Schedules and information</div>
    ${nav('events', 'What’s On')}${nav('directory', 'Resort Directory')}${nav('butlers', 'Hiyani butlers')}${nav('notices', 'Notices')}
    <div class="grp">Admin</div>
    ${P().users ? nav('users', 'Users') : ''}${P().settings ? nav('branding', 'Branding') : ''}${['admin', 'approver', 'viewer'].includes(S.me.role) ? nav('activity', 'Activity log') : ''}${nav('account', 'My account')}
    <a href="/" target="_blank" rel="noopener">Open guest site ↗</a>
    <div class="me"><b>${esc(S.me.name)}</b>${esc(ROLE_NAMES[S.me.role])}<br><a href="#" id="logout" style="color:#fff">Sign out</a></div>
   </nav>
   <div class="mcol"><main class="main" id="main"><p class="muted">Loading…</p></main>${copyright()}</div>
  </div>`;
  $('#menuB').onclick = () => { S.sideOpen = !S.sideOpen; $('.side').classList.toggle('open', S.sideOpen); };
  $('#logout').onclick = run(async (e) => { e.preventDefault(); await api('POST', '/api/logout'); S.me = null; location.hash = ''; render(); });
  const views = { analytics: vAnalytics, dashboard: vDash, section: vSection, item: vItem, new: vNew, events: vEvents, directory: vDirectory, butlers: vButlers, notices: vNotices, users: vUsers, branding: vBranding, activity: vActivity, account: vAccount };
  run(views[view] || vDash)(arg);
}
async function refreshBoot() { S.boot = await api('GET', '/api/admin/bootstrap'); }

// First made in 2026: shows 2026, then 2026–2027 and so on. The year changes at midnight on 1 January, Maldives time.
const copyright = (d = new Date()) => {
  const y = +new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Indian/Maldives' }).format(d);
  return `<footer class="copy">Copyright © 2026${y > 2026 ? '–' + y : ''} Dhaadh. All rights reserved.</footer>`;
};
function renderLogin() {
  $('#root').innerHTML = `<div class="login">
   <div class="art">${BR.login_photo ? `<img class="bg" src="${esc(BR.login_photo)}" alt="">` : `<svg class="bg" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb38a"/><stop offset=".5" stop-color="#ff7b6b"/></linearGradient><linearGradient id="lw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b8a99"/><stop offset="1" stop-color="#0b4a55"/></linearGradient></defs><rect width="400" height="300" fill="url(#lg)"/><circle cx="290" cy="120" r="34" fill="#fff" opacity=".35"/><path d="M0 170 Q100 160 200 170 T400 168 V300 H0Z" fill="url(#lw)"/><path d="M200 150c20 0 40 8 56 20-18 0-30 6-40 12l-16 30-16-30c-10-6-22-12-40-12 16-12 36-20 56-20z" fill="#073840" opacity=".85"/></svg>`}
    <div><h1>${esc(BR.name)}</h1><p>Content system for department heads. Keep menus, experiences, schedules and resort information up to date for every guest.</p></div></div>
   <div class="lr"><form id="lf" novalidate><h2 style="margin-bottom:6px">Sign in</h2><p class="muted">Use the account IT set up for you.</p>
    <label class="f" for="em">Work email</label><input class="in" id="em" type="email" autocomplete="username" required>
    <label class="f" for="pw">Password</label><input class="in" id="pw" type="password" autocomplete="current-password" required>
    <div id="lerr"></div><button class="btn" style="width:100%;margin-top:18px">Sign in</button>
    <p class="hint" style="margin-top:14px">Forgotten your password? Ask IT to reset it.</p></form>${copyright()}</div></div>`;
  $('#em').focus();
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); $('#lerr').innerHTML = '';
    try { await api('POST', '/api/login', { email: $('#em').value, password: $('#pw').value }); await start(); }
    catch (er) { $('#lerr').innerHTML = `<div class="err">${esc(er.message)}</div>`; }
  };
}

// ------------------------------------------------------------ overview
async function vDash() {
  const d = await api('GET', '/api/admin/dashboard');
  const isAp = P().publish;
  const list = (items, empty, sub) => items.length ? `<div class="rows">${items.map(i => `<a class="row" href="#item/${i.id}">${thumb(i.draft)}<span class="t"><b>${esc(i.draft.n)}</b><span>${esc(secName(i.section))} · ${sub ? sub(i) : 'updated ' + ago(i.updated_at) + (i.updated_by ? ' by ' + esc(i.updated_by) : '')}</span></span>${pills(i)}</a>`).join('')}</div>` : `<p class="empty">${empty}</p>`;
  const mine = (i) => isAp || canEdit(i.section);
  $('#main').innerHTML = `
  <div class="head"><div><h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${esc(S.me.name.split(' ')[0])}</h1><p class="muted">${isAp ? 'Review what departments have sent, and keep the guest site fresh.' : S.me.role === 'editor' ? 'Your sections: ' + esc(S.me.sections.map(secName).join(', ')) : 'An overview of guest content.'}</p></div>
  ${editable().length ? `<a class="btn c" href="#new/${editable()[0].id}">+ Add experience</a>` : ''}</div>
  <div class="kpis">
   <div class="kpi ${isAp && d.review.length ? 'hot' : ''}"><b>${d.review.length}</b><span>${isAp ? 'Waiting for your review' : 'Waiting for Digital Marketing'}</span></div>
   <div class="kpi"><b>${d.totals.published}</b><span>Live on the guest site</span></div>
   <div class="kpi"><b>${d.totals.views.toLocaleString()}</b><span>Experience views, last 30 days</span></div>
   <div class="kpi"><b>${d.totals.hiyani.toLocaleString()}</b><span>“Contact my Hiyani” taps, last 30 days</span></div>
  </div>
  <div class="grid g2">
   <section class="panel"><div class="ph"><h2>${isAp ? 'Review and publish' : 'With Digital Marketing'}</h2></div>${list(d.review, isAp ? 'Nothing waiting. Departments’ changes appear here when they press “Send for review”.' : 'Nothing waiting for review.', i => 'sent ' + ago(i.updated_at) + (i.updated_by ? ' by ' + esc(i.updated_by) : ''))}</section>
   <section class="panel"><div class="ph"><h2>Sent back for changes</h2></div>${list(d.changes, 'Nothing has been sent back.', i => '“' + esc(i.review_note || '') + '”')}</section>
   <section class="panel"><div class="ph"><h2>Drafts not yet sent</h2></div>${list(d.drafts.filter(mine), 'No unsent drafts.')}</section>
   <section class="panel"><div class="ph"><h2>Due for a check</h2></div><p class="hint" style="margin:-4px 0 8px">Live items not confirmed as accurate in the last 60 days, and offers ending within 14 days.</p>${list([...d.expiring, ...d.stale.filter(i => !d.expiring.includes(i))].filter(mine).slice(0, 12), 'Everything has been checked recently.', i => i.visible_until ? 'ends ' + fmtDate(i.visible_until) : 'last checked ' + fmtDate(i.reviewed_at))}</section>
   <section class="panel"><div class="ph"><h2>Most viewed, last 30 days</h2><a href="#analytics" class="small">Full analytics</a></div>${d.top.length ? `<div class="tw"><table><thead><tr><th>Experience</th><th>Views</th><th>Hiyani taps</th></tr></thead><tbody>${d.top.map(t => `<tr><td>${esc(S.boot.slugs.find(s => s.slug === t.slug)?.n || t.slug)}</td><td>${t.view}</td><td>${t.hiyani}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Guest visits will show here once the site is in use.</p>'}</section>
   <section class="panel"><div class="ph"><h2>Recent changes</h2></div>${d.recent.length ? `<div class="rows">${d.recent.map(a => `<div class="row"><span class="t"><b>${esc(a.target)}</b><span>${esc(a.action)} by ${esc(a.user || 'system')} · ${ago(a.at)}</span></span></div>`).join('')}</div>` : '<p class="empty">No changes yet.</p>'}</section>
  </div>`;
}

// ------------------------------------------------------------ section
async function vSection(id) {
  const sec = S.boot.sections.find(s => s.id === id); if (!sec) return vDash();
  const showArch = sessionStorage.getItem('arch') === '1';
  const { items } = await api('GET', `/api/admin/items?section=${encodeURIComponent(id)}${showArch ? '&archived=1' : ''}`);
  const ed = canEdit(id);
  $('#main').innerHTML = `
  <div class="crumb"><a href="#dashboard">Overview</a> / Guest sections</div>
  <div class="head"><div><h1>${esc(sec.name)}</h1><p class="muted">${items.length} ${showArch ? 'archived' : ''} item${items.length === 1 ? '' : 's'}${ed ? '' : ' · view only'}</p></div>
   <div class="btns"><button class="btn o" id="arch">${showArch ? 'Show current' : 'Show archived'}</button>${ed ? `<a class="btn c" href="#new/${id}">+ Add experience</a>` : ''}</div></div>
  <section class="panel" style="margin-bottom:16px"><label class="f" for="intro" style="margin-top:0">Section introduction <small>shown at the top of this section on the guest site</small></label>
   <textarea class="in" id="intro" style="min-height:70px" ${ed ? '' : 'disabled'}>${esc(sec.intro || '')}</textarea>${ed ? '<div class="btns" style="margin-top:8px"><button class="btn o s" id="saveIntro">Save introduction</button></div>' : ''}</section>
  <section class="panel">${items.length ? `<div class="rows" id="rows">${items.map((i, n) => `<div class="row" data-id="${i.id}">${thumb(i.draft)}<a class="t" href="#item/${i.id}" style="text-decoration:none;color:inherit"><b>${esc(i.draft.n)}</b><span>${esc(i.draft.p || 'No price yet')} · ${esc((i.draft.tm || '').split(' · ')[0])}</span></a>${pills(i)}
    ${ed && !showArch ? `<button class="iconb" data-mv="-1" aria-label="Move up" ${n ? '' : 'disabled'}>↑</button><button class="iconb" data-mv="1" aria-label="Move down" ${n < items.length - 1 ? '' : 'disabled'}>↓</button>` : ''}<a class="btn o s" href="#item/${i.id}">${ed ? 'Edit' : 'View'}</a></div>`).join('')}</div>`
    : `<p class="empty">${showArch ? 'Nothing archived.' : 'No experiences yet.'}</p>`}</section>
  ${ed && !showArch ? '<p class="hint" style="margin-top:8px">Use the arrows to set the order guests see. The order is saved straight away.</p>' : ''}`;
  $('#arch').onclick = () => { sessionStorage.setItem('arch', showArch ? '0' : '1'); vSection(id); };
  if (ed) {
    $('#saveIntro') && ($('#saveIntro').onclick = run(async () => { await api('PUT', '/api/admin/sections/' + id, { intro: $('#intro').value }); sec.intro = $('#intro').value; toast('Introduction saved and live'); }));
    $$('[data-mv]').forEach(b => b.onclick = run(async () => {
      const ids = $$('#rows .row').map(r => +r.dataset.id); const i = ids.indexOf(+b.closest('.row').dataset.id), j = i + +b.dataset.mv;
      [ids[i], ids[j]] = [ids[j], ids[i]]; await api('POST', `/api/admin/sections/${id}/order`, { ids }); vSection(id);
    }));
  }
}

// ------------------------------------------------------------ experience editor
function vNew(section) {
  if (!canEdit(section)) { toast('You can only add to your own sections', true); return vDash(); }
  return editor({ id: null, section, status: 'draft', draft: { n: '', k: 'star', inc: [], pair: [], photos: [] }, versions: [] }, true);
}
async function vItem(id) { const r = await api('GET', '/api/admin/items/' + id); return editor(r.item, r.canEdit); }

function editor(item, ed) {
  const d = item.draft, isNew = !item.id, ap = P().publish;
  const others = S.boot.slugs.filter(s => s.slug !== item.slug);
  let photos = [...(d.photos || [])], menu = d.menu || '';
  const dis = ed ? '' : 'disabled';
  $('#main').innerHTML = `
  <div class="crumb"><a href="#dashboard">Overview</a> / <a href="#section/${esc(item.section)}">${esc(secName(item.section))}</a></div>
  <div class="head"><div><h1>${isNew ? 'New experience' : esc(d.n)}</h1>${isNew ? '' : `<p>${pills(item)}${item.live ? ` · <a href="/#e-${esc(item.slug)}" target="_blank" rel="noopener">See it on the guest site ↗</a>` : ''}</p>`}</div></div>
  ${item.status === 'changes' && item.review_note ? `<div class="note c"><b>Digital Marketing asked for changes:</b> ${esc(item.review_note)}</div>` : ''}
  ${item.status === 'in_review' ? `<div class="note">${ap ? 'This was sent for review. Check it, then publish it or send it back with a comment.' : 'Sent to Digital Marketing for review. You can still make changes; they will need sending again.'}</div>` : ''}
  ${item.has_changes ? '<div class="note i">Guests still see the last published version. Your changes go live once they are published.</div>' : ''}
  ${!ed ? '<div class="note i">You can view this item but only its department and Digital Marketing can change it.</div>' : ''}
  <div class="ed"><form class="panel" id="ef" novalidate>
   <h2>Guest details</h2>
   <label class="f" for="n">Name</label><input class="in" id="n" value="${esc(d.n)}" maxlength="120" required ${dis}>
   <div class="two"><div><label class="f" for="sec">Section</label><select class="in" id="sec" ${dis}>${(ed ? editable() : S.boot.sections).map(s => `<option value="${s.id}" ${s.id === item.section ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
   <div><label class="f" for="k">Illustration <small>used when there is no photo</small></label><select class="in" id="k" ${dis}>${ILLUS.map(k => `<option ${k === d.k ? 'selected' : ''}>${k}</option>`).join('')}</select></div></div>
   <label class="f">Photos <small>the first photo is the cover; resized automatically</small></label>
   <div class="photos" id="ph"></div>
   <label class="f" for="d">Description</label><textarea class="in" id="d" maxlength="4000" ${dis}>${esc(d.d)}</textarea>
   <div class="two"><div><label class="f" for="p">Price</label><input class="in" id="p" value="${esc(d.p)}" placeholder="USD 95 per adult · USD 50 per child" ${dis}></div>
   <div><label class="f" for="loc">Where</label><input class="in" id="loc" value="${esc(d.loc)}" placeholder="Main jetty" ${dis}></div></div>
   <label class="f" for="tm">When <small>days, times and duration; separate parts with “ · ”</small></label><input class="in" id="tm" value="${esc(d.tm)}" placeholder="Daily 17:00, 90 minutes" ${dis}>
   <label class="f" for="inc">What’s included <small>one per line</small></label><textarea class="in" id="inc" style="min-height:90px" ${dis}>${esc((d.inc || []).join('\n'))}</textarea>
   <label class="f" for="tc">Good to know <small>terms, age limits, cancellation, dress code</small></label><textarea class="in" id="tc" style="min-height:90px" ${dis}>${esc(d.tc)}</textarea>
   <h2 style="margin-top:24px">Promotion and visibility</h2>
   <label class="f" for="promo">Offer text <small>optional; shows an “Offer” badge and a home-screen banner</small></label><input class="in" id="promo" value="${esc(d.promo)}" placeholder="20% off treatments before 12:00 this week" ${dis}>
   <div class="two"><div><label class="f" for="vf">Show from <small>optional</small></label><input class="in" type="date" id="vf" value="${esc(item.visible_from || '')}" ${dis}></div>
   <div><label class="f" for="vu">Hide after <small>optional</small></label><input class="in" type="date" id="vu" value="${esc(item.visible_until || '')}" ${dis}></div></div>
   <label class="chk"><input type="checkbox" id="sig" ${d.sig ? 'checked' : ''} ${dis}> Signature experience (also listed under Signature Experiences)</label>
   <h2 style="margin-top:24px">Extras</h2>
   <label class="f">Menu or brochure <small>PDF, optional</small></label><div id="menuBox"></div>
   <label class="f">Pairs well with <small>up to 3 suggestions shown at the bottom of the page</small></label>
   <div class="pairs">${others.map(s => `<label class="chk"><input type="checkbox" name="pair" value="${esc(s.slug)}" ${(d.pair || []).includes(s.slug) ? 'checked' : ''} ${dis}> ${esc(s.n)} <span class="muted small">· ${esc(secName(s.section))}</span></label>`).join('')}</div>
   <div id="ferr"></div>
   ${ed ? `<div class="btns" style="margin-top:20px"><button class="btn" id="save">${isNew ? 'Create draft' : 'Save changes'}</button>${isNew ? '' : '<span class="hint" id="dirty" style="align-self:center"></span>'}</div>` : ''}
  </form>
  <aside class="edside">
   ${isNew ? '' : `<section class="panel"><h3 style="margin-bottom:10px">Publishing</h3><div class="btns" id="acts" style="flex-direction:column;align-items:stretch"></div></section>`}
   <section class="panel"><h3 style="margin-bottom:10px">Guest preview</h3><div class="prev" id="prev"></div></section>
   ${isNew ? '' : `<section class="panel"><h3 style="margin-bottom:6px">History</h3><div class="rows hist">${item.versions.map(v => `<div class="row"><span class="t"><b>${esc(v.action)}</b><span>${esc(v.user || 'system')} · ${ago(v.at)}${v.comment ? ' · “' + esc(v.comment) + '”' : ''}</span></span>${ed && ['saved', 'imported', 'publish', 'created'].includes(v.action) ? `<button class="btn o s" data-restore="${v.id}">Restore</button>` : ''}</div>`).join('')}</div></section>`}
  </aside></div>`;

  const form = $('#ef');
  const read = () => ({
    n: $('#n').value.trim(), k: $('#k').value, d: $('#d').value, p: $('#p').value, loc: $('#loc').value, tm: $('#tm').value,
    inc: $('#inc').value.split('\n').map(s => s.trim()).filter(Boolean), tc: $('#tc').value, promo: $('#promo').value, sig: $('#sig').checked,
    pair: $$('input[name=pair]:checked').map(c => c.value), photos, menu });
  const original = JSON.stringify({ ...read(), vf: $('#vf').value, vu: $('#vu').value, sec: $('#sec').value });
  const isDirty = () => JSON.stringify({ ...read(), vf: $('#vf').value, vu: $('#vu').value, sec: $('#sec').value }) !== original;
  const drawPhotos = () => {
    $('#ph').innerHTML = photos.map((u, i) => `<div class="photo" style="background-image:url('${esc(u)}')">${i === 0 ? '<span class="cov">Cover</span>' : ''}${ed ? `<button type="button" data-rm="${i}" aria-label="Remove photo">×</button>` : ''}</div>`).join('')
      + (ed ? `<label class="up">+ Add photos<input type="file" id="phf" accept="image/jpeg,image/png,image/webp" multiple></label>` : '');
    $$('[data-rm]').forEach(b => b.onclick = () => { photos.splice(+b.dataset.rm, 1); drawPhotos(); upd(); });
    $('#phf') && ($('#phf').onchange = run(async (e) => { for (const f of e.target.files) { toast('Uploading ' + f.name + '…'); photos.push((await upload(f)).url); } drawPhotos(); upd(); toast('Photos added; remember to save'); }));
  };
  const drawMenu = () => {
    $('#menuBox').innerHTML = (menu ? `<p><a href="${esc(menu)}" target="_blank" rel="noopener">Current PDF ↗</a> ${ed ? '<button type="button" class="btn o s" id="mrm">Remove</button>' : ''}</p>` : '<p class="muted small">No PDF attached.</p>')
      + (ed ? `<label class="btn o s" style="cursor:pointer">Upload PDF<input type="file" id="mf" accept="application/pdf" hidden></label>` : '');
    $('#mrm') && ($('#mrm').onclick = () => { menu = ''; drawMenu(); upd(); });
    $('#mf') && ($('#mf').onchange = run(async (e) => { const f = e.target.files[0]; if (!f) return; menu = (await upload(f)).url; drawMenu(); upd(); toast('PDF attached; remember to save'); }));
  };
  const upd = () => {
    const x = read();
    $('#prev').innerHTML = `<div class="im" style="${x.photos[0] ? `background-image:url('${esc(x.photos[0])}')` : ''}"></div><div class="bd"><h3>${esc(x.n || 'Name')}</h3><div class="m">${esc(x.p || 'Price')} · ${esc((x.tm || 'When').split(' · ')[0])}</div>${x.promo ? `<p class="small" style="color:var(--coral);margin:6px 0 0;font-weight:600">${esc(x.promo)}</p>` : ''}<p class="small" style="margin:8px 0 0">${esc(x.d.slice(0, 160))}${x.d.length > 160 ? '…' : ''}</p><div class="hy">Contact my Hiyani to reserve</div></div>`;
    $('#dirty') && ($('#dirty').textContent = isDirty() ? 'Unsaved changes' : '');
  };
  drawPhotos(); drawMenu(); upd();
  form.addEventListener('input', upd);

  const save = async () => {
    const draft = read();
    if (!draft.n) throw new Error('Please give it a name');
    if (draft.pair.length > 3) throw new Error('Choose up to 3 “pairs well with” suggestions');
    const body = { draft, section: $('#sec').value, visible_from: $('#vf').value || null, visible_until: $('#vu').value || null };
    if (isNew) { const r = await api('POST', '/api/admin/items', body); if (body.visible_from || body.visible_until) await api('PUT', '/api/admin/items/' + r.item.id, body); await refreshBoot(); location.hash = 'item/' + r.item.id; toast('Draft created'); return null; }
    const r = await api('PUT', '/api/admin/items/' + item.id, body); return r.item;
  };
  if (ed) $('#save').onclick = run(async (e) => { e.preventDefault(); const it = await save(); if (it) { await refreshBoot(); toast(it.status === 'published' ? 'No changes to publish' : 'Saved as draft'); editor(it, ed); } });
  form.onsubmit = (e) => e.preventDefault();

  if (isNew) return;
  // Publishing actions, shown according to role and status.
  const acts = [];
  const doAct = (action, opts = {}) => run(async () => {
    let comment;
    if (action === 'reject') { comment = await askComment(); if (comment == null) return; }
    if (opts.confirm && !(await confirmBox(...opts.confirm))) return;
    if (ed && isDirty() && !['unpublish', 'archive', 'unarchive', 'discard'].includes(action)) await save();
    const r = await api('POST', `/api/admin/items/${item.id}/${action}`, { comment });
    await refreshBoot(); toast(opts.done || 'Done'); editor(r.item, ed);
  });
  // Publish and Send for review save any unsaved edits first, so one click is enough.
  if (ed && ap) acts.push(['Publish to guest site', 'c', 'publish', { done: 'Published. Guests see it now.' }]);
  if (ed && ap && item.status === 'in_review') acts.push(['Send back with a comment', 'o', 'reject', { done: 'Sent back to the department' }]);
  if (ed && !ap && item.status !== 'in_review') acts.push(['Send for review', 'c', 'submit', { done: 'Sent to Digital Marketing' }]);
  if (ed && item.live && item.has_changes) acts.push(['Discard changes', 'o', 'discard', { confirm: ['Discard your changes?', 'The draft goes back to what guests see now.', 'Discard changes', true], done: 'Changes discarded' }]);
  if (ed && item.live && !item.has_changes) acts.push(['Confirm it’s still accurate', 'o', 'reviewed', { done: 'Marked as checked today' }]);
  if (ed && ap && item.live) acts.push(['Take offline', 'd', 'unpublish', { confirm: ['Take this offline?', 'Guests will no longer see it. The content is kept as a draft.', 'Take offline', true], done: 'Taken offline' }]);
  if (ed) acts.push(item.archived ? ['Restore from archive', 'o', 'unarchive', { done: 'Restored as a draft' }] : ['Archive', 'd', 'archive', { confirm: ['Archive this experience?', 'It is removed from the guest site and the section list. You can restore it from “Show archived”.', 'Archive', true], done: 'Archived' }]);
  $('#acts').innerHTML = acts.length ? acts.map((a, i) => `<button class="btn ${a[1]}" data-a="${i}">${a[0]}</button>`).join('') + (ap ? '' : '<p class="hint">Digital Marketing reviews and publishes changes, usually within one working day.</p>') : '<p class="muted small">No actions available.</p>';
  $$('[data-a]').forEach(b => { const a = acts[+b.dataset.a]; b.onclick = doAct(a[2], a[3]); });
  $$('[data-restore]').forEach(b => b.onclick = run(async () => {
    if (!(await confirmBox('Restore this version?', 'It replaces the current draft. Guests are not affected until it is published.', 'Restore'))) return;
    const r = await api('POST', `/api/admin/items/${item.id}/restore`, { version: +b.dataset.restore }); toast('Version restored as the draft'); editor(r.item, ed);
  }));
}
function askComment() {
  return new Promise(res => {
    modal(`<h2>Send back for changes</h2><label class="f" for="cm">What needs changing?</label><textarea class="in" id="cm" placeholder="For example: please add the cancellation policy and a better cover photo"></textarea>
      <div class="btns"><button class="btn o" data-x>Cancel</button><button class="btn c" id="cmOk">Send back</button></div>`, d => {
      $('#cmOk', d).onclick = () => { const v = $('#cm').value.trim(); if (!v) return toast('Please write a comment', true); closeModal(); res(v); };
      $$('[data-x]', d).forEach(b => b.addEventListener('click', () => res(null)));
    });
  });
}

// ------------------------------------------------------------ What's On
async function vEvents() {
  const { events } = await api('GET', '/api/admin/events');
  const f = sessionStorage.getItem('evf') || '';
  const shown = events.filter(e => !f || e.section === f);
  const recurring = shown.filter(e => !e.date), dated = shown.filter(e => e.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const anyEdit = editable().length > 0;
  const card = (e) => `<button class="evc ${e.active ? '' : 'off'} ${e.kids ? 'kids' : ''}" data-ev="${e.id}" ${canEdit(e.section) ? '' : 'disabled'}><b>${esc(e.time)} ${esc(e.title)}</b><span>${esc(e.venue || '')}${e.active ? '' : ' · hidden'}${e.hiyani ? ' · via Hiyani' : ''}</span></button>`;
  $('#main').innerHTML = `
  <div class="head"><div><h1>What’s On</h1><p class="muted">The weekly programme. Changes here are live on the guest site straight away.</p></div>
   <div class="btns"><select class="in" id="evf" style="width:auto"><option value="">All sections</option>${S.boot.sections.filter(s => !s.link).map(s => `<option value="${s.id}" ${f === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>${anyEdit ? '<button class="btn c" id="addEv">+ Add event</button>' : ''}</div></div>
  <section class="panel" style="margin-bottom:16px"><div class="week">${ORDER.map(dw => `<div class="day"><h3>${DAYS[dw]}</h3>${recurring.filter(e => e.days.includes(dw)).map(card).join('') || '<p class="empty small">Nothing scheduled</p>'}</div>`).join('')}</div></section>
  <section class="panel"><div class="ph"><h2>Special dates</h2></div><p class="hint" style="margin-top:-4px">One-off events such as festive dinners, guest performers and holidays.</p>${dated.length ? `<div class="rows">${dated.map(e => `<div class="row"><span class="t"><b>${fmtDate(e.date + 'T12:00')} · ${esc(e.time)} ${esc(e.title)}</b><span>${esc(e.venue || '')}</span></span>${canEdit(e.section) ? `<button class="btn o s" data-ev="${e.id}">Edit</button>` : ''}</div>`).join('')}</div>` : '<p class="empty">No special dates yet.</p>'}</section>`;
  $('#evf').onchange = () => { sessionStorage.setItem('evf', $('#evf').value); vEvents(); };
  $('#addEv') && ($('#addEv').onclick = () => eventForm(null));
  $$('[data-ev]').forEach(b => b.onclick = () => eventForm(events.find(e => e.id === +b.dataset.ev)));
}
function eventForm(e) {
  const isNew = !e; e = e || { title: '', section: editable()[0]?.id, time: '19:00', days: [], date: '', venue: '', item_slug: '', kids: 0, hiyani: 0, active: 1 };
  const once = !!e.date;
  modal(`<h2>${isNew ? 'Add event' : 'Edit event'}</h2>
   <label class="f" for="et">Title</label><input class="in" id="et" value="${esc(e.title)}" maxlength="120">
   <div class="two"><div><label class="f" for="es">Section</label><select class="in" id="es">${editable().map(s => `<option value="${s.id}" ${s.id === e.section ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
   <div><label class="f" for="etm">Start time</label><input class="in" id="etm" type="time" value="${esc(e.time)}"></div></div>
   <label class="f">Runs</label><div class="btns"><label class="chk"><input type="radio" name="rep" value="w" ${once ? '' : 'checked'}> Every week on</label><label class="chk"><input type="radio" name="rep" value="o" ${once ? 'checked' : ''}> One date only</label></div>
   <div id="repW" class="days" ${once ? 'hidden' : ''}>${ORDER.map(d => `<label><input type="checkbox" name="ed" value="${d}" ${e.days.includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('')}</div>
   <div id="repO" ${once ? '' : 'hidden'}><input class="in" type="date" id="edt" value="${esc(e.date || '')}"></div>
   <label class="f" for="ev">Venue</label><input class="in" id="ev" value="${esc(e.venue || '')}" maxlength="120">
   <label class="f" for="ei">Links to experience <small>optional; guests tap through to its page</small></label><select class="in" id="ei"><option value="">None</option>${S.boot.slugs.map(s => `<option value="${esc(s.slug)}" ${s.slug === e.item_slug ? 'selected' : ''}>${esc(s.n)}</option>`).join('')}</select>
   <label class="chk"><input type="checkbox" id="ek" ${e.kids ? 'checked' : ''}> Kids and family</label>
   <label class="chk"><input type="checkbox" id="eh" ${e.hiyani ? 'checked' : ''}> Needs a reservation through the Hiyani</label>
   <label class="chk"><input type="checkbox" id="ea" ${e.active ? 'checked' : ''}> Show on the guest site</label>
   <div class="btns">${isNew ? '' : '<button class="btn d" id="edel" style="margin-right:auto">Delete</button>'}<button class="btn o" data-x>Cancel</button><button class="btn" id="esave">${isNew ? 'Add event' : 'Save'}</button></div>`, d => {
    $$('input[name=rep]', d).forEach(r => r.onchange = () => { const o = $('input[name=rep]:checked').value === 'o'; $('#repW').hidden = o; $('#repO').hidden = !o; });
    $('#esave').onclick = run(async () => {
      const o = $('input[name=rep]:checked').value === 'o';
      const body = { title: $('#et').value, section: $('#es').value, time: $('#etm').value, days: o ? [] : $$('input[name=ed]:checked').map(c => +c.value), date: o ? $('#edt').value : '',
        venue: $('#ev').value, item_slug: $('#ei').value, kids: $('#ek').checked, hiyani: $('#eh').checked, active: $('#ea').checked };
      await api(isNew ? 'POST' : 'PUT', '/api/admin/events' + (isNew ? '' : '/' + e.id), body); closeModal(); toast('Saved. Live on What’s On.'); vEvents();
    });
    $('#edel') && ($('#edel').onclick = run(async () => { if (!(await confirmBox('Delete this event?', 'It is removed from What’s On. This cannot be undone.', 'Delete', true))) return; await api('DELETE', '/api/admin/events/' + e.id); toast('Event deleted'); vEvents(); }));
  });
}

// ------------------------------------------------------------ directory
async function vDirectory() {
  const D = await api('GET', '/api/admin/directory');
  const ed = P().directory, hy = P().settings || P().directory;
  const dis = ed ? '' : 'disabled';
  let fac = D.facilities.map(f => ({ ...f })), M = D.map;
  const drawMap = () => {
    $('#mapov').innerHTML = mapSvg(M, fac, { labels: true }); sizeMapPins($('#mapov svg'));
    if (!ed) return;
    $('#mapLbl').textContent = M ? 'Replace map' : 'Upload map'; $('#mapRm').hidden = !M;
  };
  const pairRows = (key, rows, a, b) => `<div class="tw"><table><thead><tr><th>${a}</th><th>${b}</th>${ed ? '<th></th>' : ''}</tr></thead><tbody id="${key}">${rows.map(r => `<tr><td><input class="in" value="${esc(r[0])}" ${dis}></td><td><input class="in" value="${esc(r[1])}" ${dis}></td>${ed ? '<td><button class="iconb" data-del aria-label="Remove row">×</button></td>' : ''}</tr>`).join('')}</tbody></table></div>${ed ? `<div class="btns" style="margin-top:10px"><button class="btn o s" data-addrow="${key}">+ Add row</button><button class="btn s" data-savekv="${key}">Save</button></div>` : ''}`;
  $('#main').innerHTML = `
  <div class="head"><div><h1>Resort Directory</h1><p class="muted">Facilities, opening hours, meal plans and essential information. ${ed ? 'Saving here updates the guest site straight away.' : 'View only: Front Office, Digital Marketing and IT can edit.'}</p></div></div>
  <section class="panel" style="margin-bottom:16px"><div class="ph"><h2>Hiyani desk</h2><a href="#butlers" class="small">Butlers and QR cards</a></div><p class="hint" style="margin-top:-4px">Guests who have scanned their butler’s card message that butler directly. Everyone else reaches this desk number.</p>
   <div class="two"><div><label class="f" for="hwa">WhatsApp number <small>country code first, digits only</small></label><input class="in" id="hwa" inputmode="tel" value="${esc(D.hiyani.wa || '')}" ${hy ? '' : 'disabled'}></div>
   <div><label class="f" for="hext">Villa phone extension</label><input class="in" id="hext" value="${esc(D.hiyani.ext || '')}" ${hy ? '' : 'disabled'}></div>
   <div><label class="f" for="hhr">Hours</label><input class="in" id="hhr" value="${esc(D.hiyani.hours || '')}" ${hy ? '' : 'disabled'}></div>
   <div><label class="f" for="hld">Card link lasts <small>days; longer than your longest usual stay</small></label><input class="in" id="hld" type="number" min="1" max="60" value="${D.hiyani.link_days || 14}" ${hy ? '' : 'disabled'}></div></div>
   ${hy ? '<div class="btns" style="margin-top:12px"><button class="btn s" id="saveHy">Save Hiyani contact</button></div>' : ''}</section>
  <section class="panel" style="margin-bottom:16px"><div class="ph"><h2>Island map</h2></div>
   <p class="hint" style="margin-top:-4px">Upload the resort’s illustrated map as a JPEG or PNG. Then use <b>Place pin</b> on each outlet and public area below and save. Guests see the map and pins in Resort Directory.</p>
   <div class="mapov" id="mapov"></div>
   ${ed ? `<div class="btns" style="margin-top:10px"><label class="btn o s" style="cursor:pointer"><span id="mapLbl"></span><input type="file" accept="image/jpeg,image/png,image/webp" id="mapF" hidden></label><button class="btn o s" id="mapRm" hidden>Use the placeholder</button></div>` : ''}</section>
  <section class="panel" style="margin-bottom:16px"><div class="ph"><h2>Facilities and opening hours</h2></div>
   <div class="tw"><table><thead><tr><th>Name</th><th>Hours shown to guests</th><th>Opens</th><th>Closes</th><th>Links to</th><th>Map</th>${ed ? '<th></th>' : ''}</tr></thead><tbody id="fac"></tbody></table></div>
   <p class="hint">Opens and Closes are hours from 0 to 24 and drive the “Open now” label. Use 0 and 24 for places that never close.</p>
   ${ed ? '<div class="btns" style="margin-top:10px"><button class="btn o s" id="addFac">+ Add facility</button><button class="btn s" id="saveFac">Save facilities</button></div>' : ''}</section>
  <div class="grid g2">
   <section class="panel"><div class="ph"><h2>Meal plans</h2></div>${pairRows('plans', D.plans, 'Plan', 'What’s included')}</section>
   <section class="panel"><div class="ph"><h2>Essential information</h2></div>${pairRows('essentials', D.essentials, 'Topic', 'Details')}</section>
  </div>
  <section class="panel" style="margin-top:16px"><div class="ph"><h2>Brochures and menus</h2></div><div class="rows" id="bro"></div>
   ${ed ? '<div class="btns" style="margin-top:10px"><button class="btn o s" id="addBro">+ Add brochure</button><button class="btn s" id="saveBro">Save brochures</button></div>' : ''}</section>`;
  const drawFac = () => {
    $('#fac').innerHTML = fac.map((f, i) => `<tr data-i="${i}"><td><input class="in" data-k="name" value="${esc(f.name)}" ${dis}></td><td><input class="in" data-k="hours" value="${esc(f.hours || '')}" ${dis}></td>
      <td><input class="in" data-k="open_from" type="number" min="0" max="24" style="width:70px" value="${f.open_from ?? 0}" ${dis}></td><td><input class="in" data-k="open_to" type="number" min="0" max="24" style="width:70px" value="${f.open_to ?? 24}" ${dis}></td>
      <td><select class="in" data-k="item_slug" ${dis}><option value="">None</option>${S.boot.slugs.map(s => `<option value="${esc(s.slug)}" ${s.slug === f.item_slug ? 'selected' : ''}>${esc(s.n)}</option>`).join('')}</select></td>
      <td><button class="btn o s" data-pin="${i}" ${dis}>${hasPin(f) ? 'Move pin' : 'Place pin'}</button>${hasPin(f) ? '' : '<div class="muted small">Not on map</div>'}</td>${ed ? `<td><button class="iconb" data-fdel="${i}" aria-label="Remove">×</button></td>` : ''}</tr>`).join('');
    $$('#fac [data-k]').forEach(inp => inp.oninput = () => { fac[+inp.closest('tr').dataset.i][inp.dataset.k] = inp.value; if (inp.dataset.k === 'name') drawMap(); });
    $$('[data-fdel]').forEach(b => b.onclick = () => { fac.splice(+b.dataset.fdel, 1); drawFac(); });
    $$('[data-pin]').forEach(b => b.onclick = () => pinPicker(fac, +b.dataset.pin, M, drawFac));
    drawMap();
  };
  let bro = D.brochures.map(b => ({ ...b }));
  const drawBro = () => {
    $('#bro').innerHTML = bro.length ? bro.map((b, i) => `<div class="row" data-i="${i}"><input class="in" value="${esc(b.n)}" data-bn="${i}" style="max-width:340px" ${dis}><span class="t">${b.url ? `<a href="${esc(b.url)}" target="_blank" rel="noopener">PDF attached ↗</a>` : '<span class="muted small">No PDF yet</span>'}</span>${ed ? `<label class="btn o s" style="cursor:pointer">Upload PDF<input type="file" accept="application/pdf" data-bf="${i}" hidden></label><button class="iconb" data-bdel="${i}" aria-label="Remove">×</button>` : ''}</div>`).join('') : '<p class="empty">No brochures yet.</p>';
    $$('[data-bn]').forEach(inp => inp.oninput = () => { bro[+inp.dataset.bn].n = inp.value; });
    $$('[data-bf]').forEach(inp => inp.onchange = run(async () => { const f = inp.files[0]; if (!f) return; bro[+inp.dataset.bf].url = (await upload(f)).url; drawBro(); toast('PDF attached; remember to save'); }));
    $$('[data-bdel]').forEach(b => b.onclick = () => { bro.splice(+b.dataset.bdel, 1); drawBro(); });
  };
  drawFac(); drawBro();
  if (hy) $('#saveHy').onclick = run(async () => { await api('PUT', '/api/admin/kv/hiyani', { value: { wa: $('#hwa').value, ext: $('#hext').value, hours: $('#hhr').value, link_days: $('#hld').value } }); toast('Hiyani desk saved'); });
  if (!ed) return;
  $('#mapF').onchange = run(async () => {
    const f = $('#mapF').files[0]; if (!f) return; $('#mapF').value = '';
    toast('Uploading the map…');
    const r = await upload(f, 2600, 0.88);
    await api('PUT', '/api/admin/kv/map', { value: { url: r.url, w: r.w, h: r.h } });
    M = { url: r.url, w: r.w, h: r.h }; drawMap(); toast('Map saved. Now check each pin is in the right place.');
  });
  $('#mapRm').onclick = run(async () => {
    if (!(await confirmBox('Go back to the placeholder drawing?', 'Guests will see the simple island drawing instead of the uploaded map. Pins stay where they are.', 'Use the placeholder'))) return;
    await api('PUT', '/api/admin/kv/map', { value: null }); M = null; drawMap(); toast('Placeholder map restored');
  });
  $('#addFac').onclick = () => { fac.push({ name: '', hours: '', open_from: 0, open_to: 24, x: null, y: null, item_slug: '' }); drawFac(); $('#fac tr:last-child input').focus(); };
  $('#saveFac').onclick = run(async () => { await api('PUT', '/api/admin/facilities', { facilities: fac }); toast('Facilities saved'); vDirectory(); });
  $('#addBro').onclick = () => { bro.push({ n: '', url: '' }); drawBro(); };
  $('#saveBro').onclick = run(async () => { await api('PUT', '/api/admin/kv/brochures', { value: bro }); toast('Brochures saved'); });
  $$('[data-addrow]').forEach(b => b.onclick = () => { const tb = $('#' + b.dataset.addrow); tb.insertAdjacentHTML('beforeend', '<tr><td><input class="in"></td><td><input class="in"></td><td><button class="iconb" data-del aria-label="Remove row">×</button></td></tr>'); tb.lastElementChild.querySelector('input').focus(); });
  $('#main').addEventListener('click', (e) => { if (e.target.matches('[data-del]')) e.target.closest('tr').remove(); });
  $$('[data-savekv]').forEach(b => b.onclick = run(async () => {
    const k = b.dataset.savekv; const rows = $$('#' + k + ' tr').map(tr => $$('input', tr).map(i => i.value.trim())).filter(r => r[0]);
    await api('PUT', '/api/admin/kv/' + k, { value: rows }); toast('Saved');
  }));
}
// The island map: the uploaded picture (M = {url,w,h}) or the placeholder drawing.
// Pins are percentages: x of the width, y of the height, so they stay put at any size.
const MAP_PLACEHOLDER = '<rect width="100" height="100" fill="#9fe3dc"/><ellipse cx="50" cy="50" rx="44" ry="30" fill="#fff1d6"/><ellipse cx="50" cy="49" rx="38" ry="24" fill="#9bd68a"/><rect x="52.6" y="73" width="2.8" height="16" fill="#b98a5a"/>';
const hasPin = (o) => o.x != null && o.y != null && o.x !== '' && o.y !== '';
function mapSvg(M, fac, { sel = -1, labels = false, id = '', dim = false } = {}) {
  const H = M ? +(100 * M.h / M.w).toFixed(3) : 100;
  const bg = M ? `<image href="${esc(M.url)}" width="100" height="${H}" preserveAspectRatio="none"/>` : MAP_PLACEHOLDER;
  const pins = fac.map((o, j) => {
    if (!hasPin(o)) return ''; // no pin yet, or removed
    const x = +o.x, y = +o.y * H / 100, on = j === sel;
    // data-px / data-fs are sizes in screen pixels; sizeMapPins() turns them into map units once the map is on screen.
    if (!on && dim) return `<circle cx="${x}" cy="${y}" data-px="5" r="1" fill="#0b4a55" stroke="#fff" stroke-width=".3" opacity=".7"/>`;
    return `<circle cx="${x}" cy="${y}" data-px="${on ? 10 : 7}" r="${on ? 2 : 1.4}" fill="${on ? '#ff6b55' : '#0b4a55'}" stroke="#fff" stroke-width=".4"/>${labels || on ? `<text x="${x}" y="${y - 3}" data-cy="${y}" data-fs="${on ? 14 : 12}" data-gap="${on ? 15 : 12}" text-anchor="middle" font-size="2" font-family="Jost, sans-serif" font-weight="500" fill="#0b2f36" stroke="#fff" stroke-width=".6" paint-order="stroke">${esc(o.name || o.n || '')}</text>` : ''}`;
  }).join('');
  // Width capped so a tall map still fits the screen without scrolling.
  return `<svg viewBox="0 0 100 ${H}" ${id ? `id="${id}"` : ''} style="width:min(100%, ${(70 * 100 / H).toFixed(2)}vh)" role="img" aria-label="Island map">${bg}${pins}</svg>`;
}
// Keep pins and labels the same size on screen whatever the map's width.
function sizeMapPins(svg) {
  if (!svg) return; const w = svg.getBoundingClientRect().width; if (!w) return; const k = 100 / w; // map units per screen pixel
  svg.querySelectorAll('circle[data-px]').forEach(c => { c.setAttribute('r', c.dataset.px * k); c.setAttribute('stroke-width', 2 * k); });
  svg.querySelectorAll('text[data-cy]').forEach(t => { t.setAttribute('font-size', t.dataset.fs * k); t.setAttribute('stroke-width', 3 * k); t.setAttribute('y', t.dataset.cy - t.dataset.gap * k); });
}
addEventListener('resize', () => document.querySelectorAll('.mapov svg, #pm').forEach(sizeMapPins));
function pinPicker(fac, i, M, after) {
  const f = fac[i];
  const map = (x, y) => mapSvg(M, fac.map((o, j) => j === i ? { ...o, x, y } : o), { sel: i, dim: true, id: 'pm' });
  let x = hasPin(f) ? +f.x : null, y = hasPin(f) ? +f.y : null;
  modal(`<h2>Place “${esc(f.name || 'facility')}” on the map</h2><p class="muted small" style="margin-top:6px">Click where it is. Small dots are the other places.${M ? '' : ' This is the placeholder drawing: upload the resort’s map under Island map first.'}</p><div class="mappick" id="mpw">${map(x, y)}</div>
   <div class="btns">${hasPin(f) ? '<button class="btn o" id="pmRm" style="margin-right:auto">Remove pin</button>' : ''}<button class="btn o" data-x>Cancel</button><button class="btn" id="pmOk" ${hasPin(f) ? '' : 'disabled'}>Use this position</button></div>`, d => {
    const bind = () => (sizeMapPins($('#pm')), $('#pm').onclick = (e) => { const r = $('#pm').getBoundingClientRect(); x = +((e.clientX - r.left) / r.width * 100).toFixed(1); y = +((e.clientY - r.top) / r.height * 100).toFixed(1); $('#mpw').innerHTML = map(x, y); $('#pmOk').disabled = false; bind(); });
    bind(); $('#pmOk').onclick = () => { f.x = x; f.y = y; closeModal(); after && after(); toast('Pin placed; remember to save facilities'); };
    if ($('#pmRm')) $('#pmRm').onclick = () => { f.x = null; f.y = null; closeModal(); after && after(); toast('Pin removed; remember to save facilities'); };
  });
}

// ------------------------------------------------------------ butlers
const initials = (n) => String(n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const face = (b, cls = 'face') => b.photo ? `<img class="${cls}" src="${esc(b.photo)}" alt="">` : `<span class="${cls}">${esc(initials(b.name))}</span>`;
const cardUrl = (b) => location.origin + '/?h=' + b.code;
function butlerCard(b) {
  const first = esc(String(b.name).trim().split(/\s+/)[0]);
  return `<div class="bcard"><div class="bc-top">${BR.header === 'name' ? '' : BR.logo ? `<img src="${esc(BR.logo)}" alt="">` : RAY}${BR.header === 'logo' ? '' : `<span>${esc(BR.name)}</span>`}</div>${face(b, 'bc-face')}<p class="bc-k">Your Hiyani</p><h2>${esc(b.name)}</h2>
   <div class="bc-qr">${window.madiQR ? madiQR.svg(cardUrl(b)) : ''}</div><p class="bc-s">Scan with your phone camera to open ${esc(BR.name)}, your island guide.<br>Your messages will go straight to ${first}.</p></div>`;
}
function printCards(list) {
  // One card: a full A4 page. Several: four to a page, ready to cut out.
  const per = list.length === 1 ? 1 : 4, sheets = [];
  for (let i = 0; i < list.length; i += per) sheets.push(`<div class="sheet ${per === 1 ? 'one' : 'four'}">${list.slice(i, i + per).map(butlerCard).join('')}</div>`);
  $('#print').innerHTML = sheets.join('');
  const imgs = $$('#print img').filter(i => !i.complete);
  if (!imgs.length) return window.print();
  let left = imgs.length; const done = () => { if (--left === 0) window.print(); };
  imgs.forEach(i => { i.onload = i.onerror = done; });
}
// ---- card pictures for WhatsApp Business (drawn on a canvas, saved as PNG)
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function cardPicture(b, kind) {
  await Promise.all(['40px Marcellus', '400 40px Jost', '600 40px Jost'].map(f => document.fonts.load(f).catch(() => {})));
  const logo = (BR.logo && await loadImg(BR.logo).catch(() => null)) || await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(RAY.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')));
  const photo = b.photo ? await loadImg(b.photo).catch(() => null) : null;
  const qr = madiQR.matrix(cardUrl(b)), first = String(b.name).trim().split(/\s+/)[0];
  const W = 1080, H = kind === 'square' ? 1080 : 1920, cv = document.createElement('canvas');
  cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const font = (px, fam = 'Jost', wt = 400) => { g.font = `${wt} ${px}px ${fam === 'M' ? 'Marcellus, Georgia, serif' : 'Jost, sans-serif'}`; };
  const spaced = (txt, x, y, em) => { if ('letterSpacing' in g) { g.letterSpacing = em + 'px'; g.fillText(txt, x + em / 2, y); g.letterSpacing = '0px'; } else g.fillText(txt, x, y); };
  const fit = (txt, px, fam, wt, max) => { do { font(px, fam, wt); } while (g.measureText(txt).width > max && --px > 10); return px; };
  const drawQR = (x, y, size) => { const n = qr.length, q = size / (n + 8); g.fillStyle = '#fff'; g.fillRect(x, y, size, size); g.fillStyle = '#0b2f36';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr[r][c]) g.fillRect(Math.floor(x + (c + 4) * q), Math.floor(y + (r + 4) * q), Math.ceil(q), Math.ceil(q)); };
  const brand = (cx, y, h) => { const pic = BR.header !== 'name', txt = BR.header !== 'logo' ? BR.name : ''; font(h * 0.78, 'M');
    let lh = h, lw = pic ? h * (logo.naturalWidth || 1) / (logo.naturalHeight || 1) : 0; const max = txt ? 420 : 560; if (lw > max) { lh *= max / lw; lw = max; }
    const tw = txt ? g.measureText(txt).width : 0, gap = pic && txt ? h * 0.3 : 0, x0 = cx - (lw + gap + tw) / 2;
    if (pic) g.drawImage(logo, x0, y + (h - lh) / 2, lw, lh); g.fillStyle = BR.main; g.textAlign = 'left'; if (txt) g.fillText(txt, x0 + lw + gap, y + h * 0.78); g.textAlign = 'center'; };
  const drawFace = (cx, cy, r) => { g.save(); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip();
    if (photo) { const s = Math.max(2 * r / photo.width, 2 * r / photo.height), w = photo.width * s, h = photo.height * s; g.drawImage(photo, cx - w / 2, cy - h / 2, w, h); }
    else { g.fillStyle = '#e1f3f2'; g.fillRect(cx - r, cy - r, 2 * r, 2 * r); g.fillStyle = BR.main; font(r * 0.72, 'J', 600); g.textBaseline = 'middle'; g.fillText(initials(b.name), cx, cy + r * 0.04); g.textBaseline = 'alphabetic'; }
    g.restore(); };
  const wrap = (txt, max) => { const out = []; let line = ''; for (const w of txt.split(' ')) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > max && line) { out.push(line); line = w; } else line = t; } out.push(line); return out; };
  if (kind === 'square') {
    // WhatsApp shows a profile photo as a circle: everything stays inside it.
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    brand(540, 120, 74); drawQR(305, 255, 470);
    g.fillStyle = '#4c7a7f'; font(26, 'J', 500); spaced('YOUR HIYANI', 540, 792, 26 * 0.16);
    g.fillStyle = '#0b2f36'; fit(b.name, 64, 'M', 400, 760); g.fillText(b.name, 540, 868);
  } else {
    // Status / sharing: the printed card on the resort's sea colour.
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, BR.main); bg.addColorStop(1, BR.main === '#0b4a55' ? '#0b2f36' : BR.main); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,.82)'; font(30, 'J', 500); spaced(BR.resort_full.toUpperCase(), 540, 250, 30 * 0.22);
    const s = 10, cx = 540, x = 90, y = 320; // 10 px per mm: the 90 × 128 mm card becomes 900 × 1280
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect ? g.roundRect(x, y, 90 * s, 128 * s, 5 * s) : g.rect(x, y, 90 * s, 128 * s); g.fill();
    brand(cx, y + 7 * s, 8 * s); drawFace(cx, y + 32 * s, 12 * s);
    g.fillStyle = '#4c7a7f'; font(2.65 * s, 'J', 500); spaced('YOUR HIYANI', cx, y + 49.5 * s, 2.65 * s * 0.16);
    g.fillStyle = '#0b2f36'; fit(b.name, 6.7 * s, 'M', 400, 78 * s); g.fillText(b.name, cx, y + 57.5 * s);
    drawQR(cx - 23 * s, y + 61 * s, 46 * s);
    g.fillStyle = '#3d5f63'; font(3 * s, 'J', 400);
    const lines = [...wrap('Scan with your phone camera to open ' + BR.name + ', your island guide.', 76 * s), `Your messages will go straight to ${first}.`];
    lines.forEach((l, i) => g.fillText(l, cx, y + 112 * s + i * 4.4 * s));
  }
  return new Promise(ok => cv.toBlob(ok, 'image/png'));
}
async function savePicture(b, kind) {
  try {
    const blob = await cardPicture(b, kind), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `Madi ${kind === 'square' ? 'profile photo' : 'card'} - ${String(b.name).trim()}.png`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { toast('Could not make the picture', true); }
}
async function vButlers() {
  const [{ butlers }, D] = await Promise.all([api('GET', '/api/admin/butlers'), api('GET', '/api/admin/directory')]);
  const ed = P().directory, days = D.hiyani.link_days || 14, active = butlers.filter(b => b.active);
  $('#main').innerHTML = `
  <div class="head"><div><h1>Hiyani butlers</h1><p class="muted">Each butler has a personal QR card. When the guest scans it at the welcome, Madi sends their messages straight to that butler for the next ${days} days. Guests who haven’t scanned a card reach the <a href="#directory">Hiyani desk</a>.</p></div>
   <div class="btns">${active.length ? '<button class="btn o" id="prAll">Print all cards</button>' : ''}${ed ? '<button class="btn c" id="addB">+ Add butler</button>' : ''}</div></div>
  <section class="panel">${butlers.length ? `<div class="rows">${butlers.map(b => `<div class="row">${face(b)}<span class="t"><b>${esc(b.name)}</b><span>+${esc(b.wa)} · ${b.linked30} guest${b.linked30 === 1 ? '' : 's'} linked in the last 30 days</span></span>${b.active ? '<span class="pill p-published">Active</span>' : '<span class="pill p-off">Off duty</span>'}${b.active ? `<button class="btn o s" data-card="${b.id}">QR card</button>` : ''}${ed ? `<button class="btn o s" data-be="${b.id}">Edit</button>` : ''}</div>`).join('')}</div>`
   : '<p class="empty">No butlers yet. Add each butler with their work WhatsApp number, then print their QR card.</p>'}</section>
  <section class="panel" style="margin-top:16px"><h3>How it works</h3><ol class="steps">
   <li>Add each butler with a resort work WhatsApp number, not a personal one, and print their card.</li>
   <li>At the villa welcome, the butler asks the guest to scan the card with their phone camera. Madi opens and shows, for example, “Ahmed is your Hiyani”.</li>
   <li>Every “Contact my Hiyani” message from that phone now goes to that butler on WhatsApp, until the link ends after ${days} days or the guest scans another butler’s card.</li>
   <li>When a butler is off for several days, set them to <b>Off duty</b>: their guests reach the Hiyani desk instead. If a card is lost, give the butler a new card; the old one stops working.</li></ol></section>`;
  $$('[data-card]').forEach(x => x.onclick = () => {
    const b = butlers.find(y => y.id === +x.dataset.card);
    modal(`<h2>${esc(b.name)}’s card</h2><div class="cardprev">${butlerCard(b)}</div><p class="hint">Link: <code>${esc(cardUrl(b))}</code></p>
     <div class="btns"><button class="btn o" data-x>Close</button><button class="btn o" id="cpL">Copy link</button><button class="btn" id="prOne">Print card</button></div>
     <div class="savepic">Picture for WhatsApp Business: <button class="btn o s" id="pcSq">Profile photo</button><button class="btn o s" id="pcSt">Status or sharing</button></div>
     <p class="hint">In WhatsApp Business, paste the link into <b>Business profile → Website</b>. Guests who open the butler’s profile can then tap it to link Madi without scanning.</p>`, () => {
      $('#prOne').onclick = () => { closeModal(); printCards([b]); };
      $('#pcSq').onclick = () => savePicture(b, 'square');
      $('#pcSt').onclick = () => savePicture(b, 'story');
      $('#cpL').onclick = () => navigator.clipboard.writeText(cardUrl(b)).then(() => toast('Link copied'), () => toast('Copy is not available here', true));
    });
  });
  if ($('#prAll')) $('#prAll').onclick = () => printCards(active);
  if (!ed) return;
  $('#addB').onclick = () => butlerForm(null);
  $$('[data-be]').forEach(x => x.onclick = () => butlerForm(butlers.find(y => y.id === +x.dataset.be)));
}
function butlerForm(b) {
  const isNew = !b; b = b ? { ...b } : { name: '', wa: '960', photo: '', active: 1 };
  modal(`<h2>${isNew ? 'Add butler' : 'Edit ' + esc(b.name)}</h2>
   <div class="bf"><div id="bph">${face(b, 'face lg')}</div><label class="btn o s" style="cursor:pointer">Choose photo<input type="file" accept="image/*" id="bfile" hidden></label>${b.photo ? '<button class="btn d s" id="bnp">Remove photo</button>' : ''}</div>
   <label class="f" for="bn">Name shown to guests</label><input class="in" id="bn" value="${esc(b.name)}" placeholder="For example Ahmed">
   <label class="f" for="bw">Work WhatsApp number <small>country code first, digits only</small></label><input class="in" id="bw" inputmode="tel" value="${esc(b.wa)}">
   <label class="chk"><input type="checkbox" id="ba" ${b.active ? 'checked' : ''}> On duty <small class="muted">(untick while away: their guests reach the Hiyani desk)</small></label>
   <div class="btns">${isNew ? '' : '<button class="btn d" id="bdel" style="margin-right:auto">Remove</button><button class="btn o" id="bcode">New card</button>'}<button class="btn o" data-x>Cancel</button><button class="btn" id="bsave">${isNew ? 'Add butler' : 'Save'}</button></div>`, () => {
    const drawPh = () => { $('#bph').innerHTML = face({ ...b, name: $('#bn').value || b.name }, 'face lg'); };
    $('#bfile').onchange = run(async () => { const f = $('#bfile').files[0]; if (!f) return; b.photo = (await upload(f)).url; drawPh(); });
    if ($('#bnp')) $('#bnp').onclick = () => { b.photo = ''; drawPh(); };
    $('#bsave').onclick = run(async () => {
      await api(isNew ? 'POST' : 'PUT', '/api/admin/butlers' + (isNew ? '' : '/' + b.id), { name: $('#bn').value, wa: $('#bw').value, photo: b.photo, active: $('#ba').checked });
      closeModal(); toast(isNew ? 'Butler added. Print their card next.' : 'Saved'); vButlers();
    });
    if (isNew) return;
    $('#bcode').onclick = run(async () => {
      if (!await confirmBox('Give ' + b.name + ' a new card?', 'The current card stops working straight away. Guests already linked through it will reach the Hiyani desk until they scan the new card.', 'Make new card', true)) return;
      await api('POST', '/api/admin/butlers/' + b.id + '/newcode'); toast('New card ready to print'); vButlers();
    });
    $('#bdel').onclick = run(async () => {
      if (!await confirmBox('Remove ' + b.name + '?', 'Their card stops working and their guests will reach the Hiyani desk. Use Off duty instead if they are only away for a while.', 'Remove butler', true)) return;
      await api('DELETE', '/api/admin/butlers/' + b.id); toast('Butler removed'); vButlers();
    });
  });
}

// ------------------------------------------------------------ notices
async function vNotices() {
  const { notices, today } = await api('GET', '/api/admin/notices');
  const ed = P().notices;
  const state = (n) => n.ends && n.ends < today ? ['Ended', 'p-off'] : n.starts && n.starts > today ? ['Scheduled', 'p-in_review'] : ['Showing now', 'p-published'];
  $('#main').innerHTML = `
  <div class="head"><div><h1>Notices</h1><p class="muted">Urgent or timely messages shown in a banner on the guest home screen, for example a weather closure or a change of venue. They go live straight away.</p></div></div>
  ${ed ? `<section class="panel" style="margin-bottom:16px"><h2>New notice</h2><label class="f" for="nt">Message <small>keep it to one or two short sentences</small></label><textarea class="in" id="nt" style="min-height:70px" maxlength="300" placeholder="Due to strong winds, this afternoon’s sandbank trips move to tomorrow. Your Hiyani will contact you."></textarea>
   <div class="two"><div><label class="f" for="ns">Show from</label><input class="in" type="date" id="ns" value="${today}"></div><div><label class="f" for="ne">Until <small>leave empty to keep showing</small></label><input class="in" type="date" id="ne"></div></div>
   <div class="btns" style="margin-top:12px"><button class="btn c" id="npost">Post notice</button></div></section>` : ''}
  <section class="panel">${notices.length ? `<div class="rows">${notices.map(n => { const s = state(n); return `<div class="row"><span class="t"><b style="white-space:normal">${esc(n.text)}</b><span>${fmtDate(n.starts + 'T12:00')}${n.ends ? ' to ' + fmtDate(n.ends + 'T12:00') : ' onwards'} · ${esc(n.by_name || '')}</span></span><span class="pill ${s[1]}">${s[0]}</span>${ed ? `<button class="btn d s" data-nd="${n.id}">Remove</button>` : ''}</div>`; }).join('')}</div>` : '<p class="empty">No notices.</p>'}</section>`;
  if (!ed) return;
  $('#npost').onclick = run(async () => { await api('POST', '/api/admin/notices', { text: $('#nt').value, starts: $('#ns').value, ends: $('#ne').value }); toast('Notice posted'); vNotices(); });
  $$('[data-nd]').forEach(b => b.onclick = run(async () => { await api('DELETE', '/api/admin/notices/' + b.dataset.nd); toast('Notice removed'); vNotices(); }));
}

// ------------------------------------------------------------ users
// ------------------------------------------------------------ branding
// Logos and icons keep their transparency (photos become JPEG in fileToData).
async function drawable(file) {
  if (!/^image\//.test(file.type)) throw new Error('Please choose a PNG, SVG, JPEG or WebP picture');
  const url = URL.createObjectURL(file);
  try { return await loadImg(url); } catch { throw new Error('This picture could not be read. Try a PNG.'); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
const sizeOf = (i) => ({ w: i.naturalWidth || 600, h: i.naturalHeight || 600 });
const sendPng = async (c, name) => (await api('POST', '/api/admin/media', { name, data: c.toDataURL('image/png') })).url;
async function uploadLogo(file) {
  const img = await drawable(file), { w, h } = sizeOf(img), k = file.type === 'image/svg+xml' ? Math.min(1200 / w, 500 / h) : Math.min(1, 1200 / w, 500 / h);
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, c.width, c.height);
  // Trim empty space around the logo so its size in the header is the size you see.
  const d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1, clear = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } else clear++;
  if (x1 < 0) throw new Error('This picture is empty');
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, -x0, -y0);
  return { url: await sendPng(o, file.name), solid: clear < c.width * c.height * 0.02 };
}
async function uploadIcon(file) {
  const img = await drawable(file), { w, h } = sizeOf(img);
  const make = (size, pad, bg) => { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); if (bg) { g.fillStyle = bg; g.fillRect(0, 0, size, size); }
    const k = size * (1 - 2 * pad) / Math.max(w, h); g.drawImage(img, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k); return c; };
  return { icon: await sendPng(make(256, 0), 'icon ' + file.name), touch: await sendPng(make(180, 0.1, '#ffffff'), 'home screen icon ' + file.name) };
}
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const onWhite = (hex) => 1.05 / (lum(hex) + 0.05); // contrast of white text on this colour

async function vBranding() {
  if (!P().settings) { $('#main').innerHTML = '<p class="empty">Digital Marketing and IT look after the branding.</p>'; return; }
  const { brand, defaults } = await api('GET', '/api/admin/brand'); const b = { ...brand };
  const pic = (id, label, hint, dark) => `<div class="bup"><div class="bupv ${dark ? 'dark' : ''}" id="v-${id}"></div><div><b>${label}</b><p class="hint" style="margin:2px 0 8px">${hint}</p>
    <div class="btns"><label class="btn o s" style="cursor:pointer">Upload<input type="file" id="f-${id}" accept="image/png,image/svg+xml,image/webp,image/jpeg" hidden></label><button class="btn o s" id="x-${id}">Remove</button></div></div></div>`;
  const text = (k, label, hint, max) => `<label class="f" for="b-${k}">${label} <small>${hint}</small></label><input class="in" id="b-${k}" data-b="${k}" maxlength="${max}" value="${esc(b[k])}">`;
  const col = (k, label, hint) => `<div><label class="f" for="b-${k}">${label} <small>${hint}</small></label><div class="colr"><input type="color" id="b-${k}" data-c="${k}" value="${b[k]}"><input class="in" data-h="${k}" value="${b[k]}" maxlength="7" aria-label="${label} colour code"></div></div>`;
  $('#main').innerHTML = `
  <div class="head"><div><h1>Branding</h1><p class="muted">Logo, icon, colours and the home page welcome. Guests see changes as soon as you save.</p></div>
   <div class="btns"><button class="btn o" id="brDef">Restore defaults</button><button class="btn" id="brSave">Save branding</button></div></div>
  <div class="brg"><div>
   <section class="panel"><h2>Logo and header</h2>
    ${pic('logo', 'Logo', 'A PNG or SVG with a transparent background works best. Empty space around it is trimmed.')}
    ${pic('logo_dark', 'Logo for dark backgrounds', 'Optional: a white or light version, for phones in dark mode and this admin menu. Without it, your logo sits on a white plate there.', true)}
    <div class="two"><div><label class="f" for="b-header">Header shows</label><select class="in" id="b-header"><option value="both">Logo and name</option><option value="logo">Logo only</option><option value="name">Name only</option></select></div>
    <div><label class="f" for="b-logo_h">Logo height <small id="lhv"></small></label><input type="range" id="b-logo_h" min="22" max="60" value="${b.logo_h}" style="width:100%"></div></div></section>
   <section class="panel"><h2>Browser and home screen icon</h2>
    ${pic('icon', 'Icon (favicon)', 'A simple square symbol. Shown on the browser tab, and when a guest adds the site to their home screen.')}</section>
   <section class="panel"><h2>Names</h2><div class="two"><div>${text('name', 'Portal name', '', 30)}</div><div>${text('resort', 'Resort name', 'beside the portal name; leave empty to hide', 40)}</div></div>${text('resort_full', 'Full resort name', 'on butler card pictures; leave empty to hide', 60)}</section>
   <section class="panel"><h2>Colours</h2><div class="two">${col('main', 'Main', 'menus, bands')}${col('accent', 'Accent', 'highlights')}${col('button', 'Buttons', 'and offers')}</div><div id="cwarn"></div></section>
   <section class="panel"><h2>Home page welcome</h2>
    ${pic('hero_photo', 'Header photo', 'A wide landscape photo. Without one, guests see the sunset illustration.')}
    ${text('hero_title', 'Title', '', 80)}<label class="f" for="b-hero_text">Text</label><textarea class="in" id="b-hero_text" data-b="hero_text" rows="3" maxlength="240">${esc(b.hero_text)}</textarea></section>
   <section class="panel"><h2>Admin sign-in page</h2>
    ${pic('login_photo', 'Sign-in photo', 'Fills the left half of the staff sign-in page, so a tall or square photo works best. Without one, staff see the sunset illustration.')}</section>
  </div><aside class="panel brprev"><h2>Preview</h2><div id="brp"></div></aside></div>`;
  let dirty = false;
  const emblem = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="MAIN"/><path d="M20 11c6 0 12 3 16 8-5 0-9 2-12 4l-4 9-4-9c-3-2-7-4-12-4 4-5 10-8 16-8z" fill="ACC"/><path d="M20 32v5" stroke="ACC" stroke-width="1.5"/></svg>`;
  const draw = () => {
    const em = emblem.replace('MAIN', b.main).replaceAll('ACC', b.accent);
    for (const k of ['logo', 'logo_dark', 'icon', 'hero_photo', 'login_photo']) { $('#v-' + k).innerHTML = b[k] ? `<img src="${esc(b[k])}" alt="">` : k === 'icon' || k === 'logo' ? em : '<span>None</span>'; $('#x-' + k).hidden = !b[k]; }
    $('#lhv').textContent = b.logo_h + ' px'; $('#b-logo_h').disabled = !b.logo || b.header === 'name';
    const bar = (dark) => { const src = dark && b.logo_dark ? b.logo_dark : b.logo;
      const m = b.header === 'name' ? '' : src ? `<img src="${esc(src)}" alt="" style="height:${b.logo_h}px${dark && !b.logo_dark ? ';background:#fff;padding:4px 8px;border-radius:8px' : ''}">` : em;
      return `<div class="pbar ${dark ? 'dark' : ''}">${m}${b.header === 'logo' ? '' : `<span>${esc(b.name)}</span>${b.resort ? `<small>${esc(b.resort)}</small>` : ''}`}</div>`; };
    $('#brp').innerHTML = `<div class="ptab">${b.icon ? `<img src="${esc(b.icon)}" alt="">` : em}<span>${esc([b.name, b.resort].filter(Boolean).join(' · '))}</span></div>
     <div class="pph">${bar(false)}<div class="phero" style="${b.hero_photo ? `background-image:linear-gradient(180deg,transparent 30%,rgba(4,30,36,.8)),url('${esc(b.hero_photo)}')` : ''}"><b>${esc(b.hero_title)}</b><p>${esc(b.hero_text)}</p></div>
      <div class="pband" style="background:${b.main}">Reservations through your Hiyani<i style="background:${b.accent}"></i></div><div class="pbtn" style="background:${b.button}">Message on WhatsApp</div></div>
     <p class="hint">Header in dark mode</p><div class="pph">${bar(true)}</div>`;
    const w = [];
    if (b.main !== defaults.main && onWhite(b.main) < 4.5) w.push('White text on the main colour is hard to read. Choose a darker shade.');
    if (b.button !== defaults.button && onWhite(b.button) < 2.8) w.push('White text on the button colour is hard to read. Choose a darker or stronger shade.');
    $('#cwarn').innerHTML = w.map(t => `<p class="cw">${t}</p>`).join('');
  };
  const set = (o) => { Object.assign(b, o); dirty = true; draw(); };
  $('#b-header').value = b.header; $('#b-header').onchange = (e) => set({ header: e.target.value });
  $('#b-logo_h').oninput = (e) => set({ logo_h: +e.target.value });
  $$('[data-b]').forEach(i => i.oninput = () => set({ [i.dataset.b]: i.value }));
  $$('[data-c]').forEach(i => i.oninput = () => { $(`[data-h=${i.dataset.c}]`).value = i.value; set({ [i.dataset.c]: i.value }); });
  $$('[data-h]').forEach(i => i.onchange = () => { let v = i.value.trim().toLowerCase(); if (v && v[0] !== '#') v = '#' + v; if (!/^#[0-9a-f]{6}$/.test(v)) { i.value = b[i.dataset.h]; return toast('Use a colour code such as #0b4a55', true); } i.value = v; $(`[data-c=${i.dataset.h}]`).value = v; set({ [i.dataset.h]: v }); });
  const up = (k, fn) => { $('#f-' + k).onchange = run(async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; toast('Uploading…'); await fn(f); }); $('#x-' + k).onclick = () => set(k === 'icon' ? { icon: '', touch: '' } : { [k]: '' }); };
  for (const k of ['logo', 'logo_dark']) up(k, async (f) => { const r = await uploadLogo(f); set({ [k]: r.url }); r.solid ? toast('This logo has a solid background. A transparent PNG or SVG will look better.', true) : toast('Logo added; remember to save'); });
  up('icon', async (f) => { set(await uploadIcon(f)); toast('Icon added; remember to save'); });
  for (const k of ['hero_photo', 'login_photo']) up(k, async (f) => { set({ [k]: (await upload(f, 2000)).url }); toast('Photo added; remember to save'); });
  const save = async (value, msg) => { await api('PUT', '/api/admin/kv/brand', { value }); dirty = false; toast(msg); setTimeout(() => location.reload(), 700); };
  $('#brSave').onclick = run(() => save(b, 'Branding saved'));
  $('#brDef').onclick = run(async () => { if (await confirmBox('Restore the original branding?', 'The logo, icon, names, colours and home page welcome go back to how Madi started. Guests see this straight away.', 'Restore defaults', true)) await save(defaults, 'Original branding restored'); });
  window.onbeforeunload = () => (dirty && $('#brSave') ? true : undefined);
  draw();
}

async function vUsers() {
  if (!P().users) return vDash();
  const { users } = await api('GET', '/api/admin/users');
  $('#main').innerHTML = `<div class="head"><div><h1>Users</h1><p class="muted">Give each department head their own account, limited to their sections.</p></div><button class="btn c" id="addU">+ Add user</button></div>
  <div class="tw"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Sections</th><th>Status</th><th></th></tr></thead><tbody>${users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(ROLE_NAMES[u.role])}</td><td>${u.role === 'editor' ? esc(u.sections.map(secName).join(', ')) : '<span class="muted">—</span>'}</td><td>${u.active ? '<span class="pill p-published">Active</span>' : '<span class="pill p-off">Disabled</span>'}</td><td><button class="btn o s" data-u="${u.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>
  <section class="panel" style="margin-top:16px"><h3>Roles</h3><div class="rows">${Object.entries({ admin: 'Everything, including users and settings.', approver: 'Edits any section, reviews and publishes, sends items back with comments.', editor: 'Edits their own sections and What’s On events; sends changes for review.', ops: 'Directory, opening hours, essentials and notices; published straight away.', viewer: 'Reads everything, including guest statistics; cannot change anything.' }).map(([k, v]) => `<div class="row"><span class="t"><b>${ROLE_NAMES[k]}</b><span>${v}</span></span></div>`).join('')}</div></section>`;
  $('#addU').onclick = () => userForm(null);
  $$('[data-u]').forEach(b => b.onclick = () => userForm(users.find(u => u.id === +b.dataset.u)));
}
function userForm(u) {
  const isNew = !u; u = u || { name: '', email: '', role: 'editor', sections: [], active: 1 };
  modal(`<h2>${isNew ? 'Add user' : 'Edit ' + esc(u.name)}</h2>
   <label class="f" for="un">Name</label><input class="in" id="un" value="${esc(u.name)}">
   <label class="f" for="ue">Work email</label><input class="in" id="ue" type="email" value="${esc(u.email)}" ${isNew ? '' : 'disabled'}>
   <label class="f" for="ur">Role</label><select class="in" id="ur">${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select>
   <div id="usec"><label class="f">Sections they can edit</label>${S.boot.sections.filter(s => !s.link).map(s => `<label class="chk"><input type="checkbox" name="us" value="${s.id}" ${u.sections.includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>
   <label class="f" for="up">${isNew ? 'Temporary password' : 'Reset password'} <small>${isNew ? 'at least 10 characters; share it privately' : 'leave empty to keep the current one'}</small></label><input class="in" id="up" type="text" autocomplete="new-password">
   ${isNew ? '' : `<label class="chk"><input type="checkbox" id="ua" ${u.active ? 'checked' : ''}> Account active</label>`}
   <div class="btns"><button class="btn o" data-x>Cancel</button><button class="btn" id="usave">${isNew ? 'Add user' : 'Save'}</button></div>`, d => {
    const sync = () => { $('#usec').hidden = $('#ur').value !== 'editor'; }; sync(); $('#ur').onchange = sync;
    $('#usave').onclick = run(async () => {
      const body = { name: $('#un').value, email: $('#ue').value, role: $('#ur').value, sections: $('#ur').value === 'editor' ? $$('input[name=us]:checked').map(c => c.value) : [], password: $('#up').value || undefined, active: isNew ? true : $('#ua').checked };
      await api(isNew ? 'POST' : 'PUT', '/api/admin/users' + (isNew ? '' : '/' + u.id), body); closeModal(); toast('Saved'); vUsers();
    });
  });
}

// ------------------------------------------------------------ analytics
const PAGE_NAMES = { home: 'Home screen', explore: 'Explore (all sections)', section: 'Section lists', exp: 'Experience pages', whatson: 'What’s On', map: 'Resort Directory and map', mylist: 'My list', search: 'Search', direct: 'Opened directly (link or QR)' };
const REF_NAMES = { home: 'Home screen', explore: 'Explore', section: 'Browsing a section', exp: '“Pairs well with” on another experience', whatson: 'What’s On schedule', map: 'Directory', mylist: 'My list', search: 'Search', direct: 'Direct link or QR code' };
const SRC_NAMES = { direct: 'Direct (typed or bookmarked)', 'pre-arrival-email': 'Pre-arrival email', 'welcome-card': 'Welcome card at check-in', 'villa-qr': 'QR in the villa', 'restaurant-qr': 'QR at restaurants', 'spa-qr': 'QR at the spa', 'jetty-qr': 'QR at the jetty' };
const langName = (() => { let dn; try { dn = new Intl.DisplayNames(['en'], { type: 'language' }); } catch {} return (c) => c === 'unknown' ? 'Unknown' : (dn?.of(c) || c); })();
let AN = { days: 30, sort: 'views', dir: -1, sec: '', all: false };
const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
function delta(cur, prev) {
  if (!prev && !cur) return '<span class="dl flat">no change</span>';
  if (!prev) return '<span class="dl rise">new</span>';
  const d = Math.round((cur - prev) / prev * 100);
  return `<span class="dl ${d > 2 ? 'rise' : d < -2 ? 'fall' : 'flat'}">${d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''}${Math.abs(d)}% vs previous</span>`;
}
const hbars = (rows, cls = '') => { const max = Math.max(1, ...rows.map(r => r[1])); return `<div class="hb">${rows.map(r => `<span class="lb" title="${esc(r[0])}">${esc(r[0])}</span><span class="tr"><i class="${cls}" style="width:${(r[1] / max * 100).toFixed(1)}%"></i></span><span class="v">${r[2] ?? r[1].toLocaleString()}</span>`).join('')}</div>`; };

async function vAnalytics() {
  $('#main').innerHTML = '<p class="muted">Loading analytics…</p>';
  const A = await api('GET', '/api/admin/analytics?days=' + AN.days);
  const t = A.totals, p = A.prev;
  const secN = Object.fromEntries(A.sections.map(s => [s.id, s.name]));
  const rate = (x) => x.views ? x.hiyani / x.views : 0;
  // section interest = section list views + experience views in that section
  const secInt = {}; for (const s of A.sectionPages) secInt[s.slug] = (secInt[s.slug] || 0) + s.n;
  for (const e of A.experiences) if (e.section) secInt[e.section] = (secInt[e.section] || 0) + e.views;
  const exps = A.experiences.filter(e => e.views || e.hiyani);
  const views = exps.map(e => e.views).sort((a, b) => a - b), med = views[Math.floor(views.length / 2)] || 0, p75 = views[Math.floor(views.length * .75)] || 0;
  const rates = exps.filter(e => e.views >= 10 && e.price && !/Complimentary|Included/.test(e.price)).map(rate).sort((a, b) => a - b), rmed = rates[Math.floor(rates.length / 2)] || 0;
  const flag = (e) => { const paid = e.price && !/Complimentary|Included/.test(e.price); if (!paid || e.views < Math.max(10, p75)) return rate(e) >= rmed * 1.6 && e.views >= Math.max(10, med) && paid ? '<span class="pill p-published">Converts well</span>' : ''; return rate(e) < rmed * 0.6 ? '<span class="pill p-changes">Interest, few requests</span>' : rate(e) >= rmed * 1.4 ? '<span class="pill p-published">Converts well</span>' : ''; };

  // ---- insights (plain-language findings)
  const ins = [];
  const heatMap = {}; for (const h of A.heat) heatMap[h.dow + '-' + h.hour] = h.n;
  const blocks = [[6, 10, 'early morning (6–10)'], [10, 14, 'late morning and lunch (10–14)'], [14, 17, 'afternoon (14–17)'], [17, 21, 'evening (17–21)'], [21, 24, 'late evening (21–24)']];
  const blockN = blocks.map(b => A.heat.filter(h => h.hour >= b[0] && h.hour < b[1]).reduce((a, h) => a + h.n, 0));
  const totalHeat = blockN.reduce((a, b) => a + b, 0);
  if (totalHeat) { const i = blockN.indexOf(Math.max(...blockN)); ins.push(['', 'Busiest time', `Guests browse most in the <b>${blocks[i][2]}</b>: ${pct(blockN[i], totalHeat)}% of all screens viewed. Post offers and What’s On changes before then.`]); }
  const top = [...exps].sort((a, b) => b.views - a.views)[0];
  if (top) ins.push(['', 'Most viewed experience', `<b>${esc(top.n)}</b> was viewed ${top.views.toLocaleString()} times by ${top.visitors.toLocaleString()} guests; ${pct(top.hiyani, top.views)}% of views led to a “Contact my Hiyani” tap.`]);
  const opp = exps.filter(e => e.views >= Math.max(10, p75) && e.price && !/Complimentary|Included/.test(e.price)).sort((a, b) => rate(a) - rate(b))[0];
  if (opp && rate(opp) < rmed) ins.push(['c', 'Biggest opportunity', `<b>${esc(opp.n)}</b> attracts a lot of interest (${opp.views} views) but only ${pct(opp.hiyani, opp.views)}% ask to reserve, against ${Math.round(rmed * 100)}% typically. Check its price, photos, timings and terms.`]);
  const best = exps.filter(e => e.views >= Math.max(10, med) && e.price && !/Complimentary|Included/.test(e.price)).sort((a, b) => rate(b) - rate(a))[0];
  if (best && best !== opp) ins.push(['', 'Converts best', `<b>${esc(best.n)}</b> turns ${pct(best.hiyani, best.views)}% of views into Hiyani requests. Consider featuring it on the home screen or in pre-arrival emails.`]);
  const rise = exps.filter(e => e.prev >= 5).map(e => [e, (e.views - e.prev) / e.prev]).sort((a, b) => b[1] - a[1])[0];
  if (rise && rise[1] > 0.2) ins.push(['', 'Rising interest', `Views of <b>${esc(rise[0].n)}</b> are up ${Math.round(rise[1] * 100)}% on the previous period.`]);
  const zero = A.searches.filter(s => s.zero > 0).sort((a, b) => b.zero - a.zero);
  if (zero.length) ins.push(['c', 'Guests can’t find', `Searches for ${zero.slice(0, 3).map(z => '<b>“' + esc(z.q) + '”</b>').join(', ')} returned nothing (${zero.slice(0, 3).reduce((a, z) => a + z.zero, 0)} times). Add a page, a Directory entry or wording that matches.`]);
  const srcs = A.sources.filter(s => s.src !== 'direct').sort((a, b) => b.sessions - a.sessions);
  if (srcs.length) ins.push(['a', 'Best entry point', `<b>${esc(SRC_NAMES[srcs[0].src] || srcs[0].src)}</b> started ${pct(srcs[0].sessions, t.sessions)}% of visits.`]);
  const langs = A.languages.filter(l => l.lang !== 'unknown');
  if (langs.length > 1) ins.push(['a', 'Guest languages', `Top phone languages: ${langs.slice(0, 3).map(l => `<b>${esc(langName(l.lang))}</b> ${pct(l.n, t.visitors)}%`).join(', ')}. A guide to which translations to add first.`]);

  const kpi = (v, label, prev, fmt = (x) => x.toLocaleString()) => `<div class="kpi"><b>${fmt(v)}</b><span>${label}</span><br>${delta(v, prev)}</div>`;
  const convNow = t.exp_sessions ? t.hiyani_sessions / t.exp_sessions : 0, convPrev = p.exp_sessions ? p.hiyani_sessions / p.exp_sessions : 0;
  const sortCols = [['n', 'Experience'], ['section', 'Section'], ['views', 'Views', 1], ['visitors', 'Guests', 1], ['hiyani', 'Hiyani taps', 1], ['rate', 'Contact rate', 1], ['saves', 'Saved', 1], ['trend', 'Trend', 1]];
  const val = (e, k) => k === 'rate' ? rate(e) : k === 'trend' ? (e.prev ? (e.views - e.prev) / e.prev : e.views ? 9 : 0) : k === 'section' ? secN[e.section] || '' : e[k];
  const list = exps.filter(e => !AN.sec || e.section === AN.sec).sort((a, b) => { const x = val(a, AN.sort), y = val(b, AN.sort); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * AN.dir; });
  const shown = AN.all ? list : list.slice(0, 15);
  const hiyaniTotal = t.hiyani || 0;
  const ranges = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']];

  $('#main').innerHTML = `
  <div class="head"><div><h1>Guest analytics</h1><p class="muted">${fmtDate(A.range.from + 'T12:00')} to ${fmtDate(A.range.to + 'T12:00')} · compared with the ${A.range.days === 1 ? 'day' : A.range.days + ' days'} before. Anonymous: no names, villa numbers or phone numbers are recorded.</p></div>
   <div class="btns"><div class="rng" role="group" aria-label="Date range">${ranges.map(r => `<button data-days="${r[0]}" class="${AN.days === r[0] ? 'on' : ''}" aria-pressed="${AN.days === r[0]}">${r[1]}</button>`).join('')}</div><button class="btn o" id="csv">Download CSV</button></div></div>
  ${A.hasDemo ? `<div class="demo"><span><b>Includes simulated demo data.</b> These figures are generated to show how the page works, not real guest activity.</span>${P().users ? '<button class="btn o s" id="rmDemo">Remove demo data</button>' : ''}</div>` : ''}
  ${!t.pages ? `<section class="panel"><h2>No guest activity yet</h2><p class="muted" style="margin-top:8px">Figures appear as soon as guests open Madi. ${P().users ? 'To preview this page with simulated data, run <code>node server.js --demo-traffic</code> while the server is stopped.' : ''}</p></section>` : `
  <section style="margin-bottom:18px"><div class="ph"><h2>What the data says</h2></div><div class="ins">${ins.map(i => `<div class="${i[0]}"><span class="tt">${i[1]}</span>${i[2]}</div>`).join('')}</div></section>
  <div class="kpis">
   ${kpi(t.visitors, 'Guests (phones)', p.visitors)}${kpi(t.sessions, 'Visits', p.sessions)}${kpi(t.pages, 'Screens viewed', p.pages)}
   ${kpi(t.hiyani, '“Contact my Hiyani” taps', p.hiyani)}${kpi(convNow, 'Visits that asked the Hiyani, of visits that viewed an experience', convPrev, x => Math.round(x * 100) + '%')}${kpi(t.saves, 'Saved to My list', p.saves)}
  </div>
  <section class="panel" style="margin-bottom:16px"><div class="ph"><h2>Daily guests and Hiyani requests</h2><span class="muted small">${t.returning.toLocaleString()} guests came back on more than one day · ${t.sessions ? (t.pages / t.sessions).toFixed(1) : 0} screens per visit</span></div><svg class="chart" id="daily" role="img" aria-label="Guests and Hiyani taps per day"></svg></section>
  <div class="grid g2" style="margin-bottom:16px">
   <section class="panel"><div class="ph"><h2>When guests browse</h2></div><div class="heat" id="heat"></div><div class="legend">Fewer <i style="background:var(--sea2)"></i><i style="background:color-mix(in srgb,var(--sea) 35%,var(--sea2))"></i><i style="background:color-mix(in srgb,var(--sea) 70%,var(--sea2))"></i><i style="background:var(--sea)"></i> More screens viewed (resort time)</div></section>
   <section class="panel"><div class="ph"><h2>Most interesting sections</h2></div>${hbars(Object.entries(secInt).filter(([k]) => secN[k]).sort((a, b) => b[1] - a[1]).map(([k, v]) => [secN[k], v]))}<p class="hint" style="margin-top:10px">Section list views plus views of the experiences in it.</p></section>
  </div>
  <section class="panel" style="margin-bottom:16px"><div class="ph"><h2>Experiences: interest and requests</h2>
   <select class="in" id="ansec" style="width:auto"><option value="">All sections</option>${A.sections.filter(s => !s.link).map(s => `<option value="${s.id}" ${AN.sec === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
   <p class="hint" style="margin-top:-4px">Contact rate is Hiyani taps per view. “Interest, few requests” marks popular paid experiences that rarely turn into a request; “Converts well” marks the opposite. Click a heading to sort.</p>
   <div class="tw"><table><thead><tr>${sortCols.map(c => `<th class="sort ${c[2] ? 'num' : ''} ${AN.sort === c[0] ? 'on' : ''}" data-sort="${c[0]}" aria-sort="${AN.sort === c[0] ? (AN.dir > 0 ? 'ascending' : 'descending') : 'none'}">${c[1]}${AN.sort === c[0] ? (AN.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}<th></th></tr></thead>
   <tbody>${shown.map(e => `<tr><td>${esc(e.n)}${e.live ? '' : ' <span class="pill p-off">offline</span>'}</td><td>${esc(secN[e.section] || '')}</td><td class="num">${e.views.toLocaleString()}</td><td class="num">${e.visitors.toLocaleString()}</td><td class="num">${e.hiyani.toLocaleString()}</td><td class="num">${pct(e.hiyani, e.views)}%</td><td class="num">${e.saves}</td><td class="num">${e.prev ? (e.views >= e.prev ? '▲ ' : '▼ ') + Math.abs(Math.round((e.views - e.prev) / e.prev * 100)) + '%' : e.views ? 'new' : ''}</td><td>${flag(e)}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">No activity for this section yet.</td></tr>'}</tbody></table></div>
   ${list.length > 15 ? `<div class="btns" style="margin-top:10px"><button class="btn o s" id="anall">${AN.all ? 'Show top 15' : 'Show all ' + list.length}</button></div>` : ''}
  </section>
  <div class="grid g2" style="margin-bottom:16px">
   <section class="panel"><div class="ph"><h2>What guests search for</h2></div>${A.searches.length ? hbars(A.searches.slice(0, 12).map(s => [s.q, s.n])) : '<p class="empty">No searches yet.</p>'}</section>
   <section class="panel"><div class="ph"><h2>Searches that found nothing</h2></div><p class="hint" style="margin-top:-4px">Things guests look for that Madi doesn’t cover yet.</p>${zero.length ? hbars(zero.slice(0, 12).map(s => [s.q, s.zero]), 'c') : '<p class="empty">Every search found something.</p>'}</section>
  </div>
  <div class="grid g2" style="margin-bottom:16px">
   <section class="panel"><div class="ph"><h2>How guests find experiences</h2></div>${hbars(A.refs.map(r => [REF_NAMES[r.ref] || r.ref, r.n, pct(r.n, t.exp) + '%']), 't')}</section>
   <section class="panel"><div class="ph"><h2>Where visits start</h2></div>${hbars(A.sources.map(s => [SRC_NAMES[s.src] || s.src, s.sessions, pct(s.sessions, t.sessions) + '%']))}
    <p class="hint" style="margin-top:10px">Tag each QR code or link with <code>?src=</code> and a short name, for example <code>/?src=spa-qr#s-spa</code>, so its visits show here.</p></section>
  </div>
  <div class="grid g3">
   <section class="panel"><div class="ph"><h2>Most used areas</h2></div>${hbars(A.pages.map(x => [PAGE_NAMES[x.page] || x.page, x.n, pct(x.n, t.pages) + '%']))}</section>
   <section class="panel"><div class="ph"><h2>After opening “Contact my Hiyani”</h2></div>${hiyaniTotal ? hbars([['Messaged on WhatsApp', t.wa, pct(t.wa, hiyaniTotal) + '%'], ['Copied the message', t.copy, pct(t.copy, hiyaniTotal) + '%'], ['Called or closed', Math.max(0, hiyaniTotal - t.wa - t.copy), pct(Math.max(0, hiyaniTotal - t.wa - t.copy), hiyaniTotal) + '%']], 'c') : '<p class="empty">No Hiyani requests yet.</p>'}
   ${t.wa ? `<p class="hint">${pct(t.wa_butler, t.wa)}% of WhatsApp messages went straight to the guest’s own butler; the rest went to the Hiyani desk. ${t.linked.toLocaleString()} guest${t.linked === 1 ? '' : 's'} scanned a butler’s card in this period.</p>` : ''}
    <p class="hint" style="margin-top:10px">${t.listsend} guests sent their whole My list to their Hiyani.</p></section>
   <section class="panel"><div class="ph"><h2>Guests’ phones</h2></div>${hbars(langs.slice(0, 8).map(l => [langName(l.lang), l.n, pct(l.n, t.visitors) + '%']))}<div style="margin-top:14px">${hbars(A.devices.map(d => [d.dev[0].toUpperCase() + d.dev.slice(1), d.n, pct(d.n, t.visitors) + '%']), 't')}</div></section>
  </div>`}`;

  $$('[data-days]').forEach(b => b.onclick = () => { AN.days = +b.dataset.days; vAnalytics(); });
  $('#rmDemo') && ($('#rmDemo').onclick = run(async () => { if (!(await confirmBox('Remove demo data?', 'All simulated activity is deleted. Real guest activity is kept.', 'Remove', true))) return; await api('DELETE', '/api/admin/analytics/demo'); toast('Demo data removed'); vAnalytics(); }));
  $('#csv').onclick = () => {
    const rows = [['Experience', 'Section', 'Views', 'Unique guests', 'Hiyani taps', 'Contact rate %', 'Saved', 'Views previous period'], ...list.map(e => [e.n, secN[e.section] || '', e.views, e.visitors, e.hiyani, pct(e.hiyani, e.views), e.saves, e.prev])];
    const csv = rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = `madi-analytics-${A.range.from}-to-${A.range.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  if (!t.pages) return;
  $('#ansec').onchange = () => { AN.sec = $('#ansec').value; vAnalytics(); };
  $('#anall') && ($('#anall').onclick = () => { AN.all = !AN.all; vAnalytics(); });
  $$('[data-sort]').forEach(th => th.onclick = () => { const k = th.dataset.sort; if (AN.sort === k) AN.dir *= -1; else { AN.sort = k; AN.dir = ['n', 'section'].includes(k) ? 1 : -1; } vAnalytics(); });

  // heatmap
  const hmax = Math.max(1, ...A.heat.map(h => h.n));
  $('#heat').innerHTML = '<b></b>' + [...Array(24).keys()].map(h => `<em>${h % 3 === 0 ? h : ''}</em>`).join('') + ORDER.map(dw => `<b>${DAYS[dw]}</b>` + [...Array(24).keys()].map(h => { const n = heatMap[dw + '-' + h] || 0; return `<span title="${DAYS[dw]} ${String(h).padStart(2, '0')}:00 · ${n} screens" style="background:${n ? `color-mix(in srgb,var(--sea) ${Math.round(12 + n / hmax * 88)}%,var(--sea2))` : 'var(--sea2)'}"></span>`; }).join('')).join('');

  // daily chart: guests (bars) and Hiyani taps (coral bars beneath), drawn at the chart's real width
  const byDay = Object.fromEntries(A.daily.map(d => [d.day, d]));
  const dayList = []; for (let i = 0; i < A.range.days; i++) { const ds = new Date(Date.parse(A.range.from + 'T12:00:00Z') + i * 864e5).toISOString().slice(0, 10); dayList.push(byDay[ds] || { day: ds, visitors: 0, hiyani: 0 }); }
  const svg = $('#daily');
  const draw = () => {
    const W = svg.clientWidth || 600, H1 = 170, H2 = 60, top = 14, gap = 26, L = 36, B = 22, H = top + H1 + gap + H2 + B;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H);
    const n = dayList.length, bw = (W - L) / n, mv = Math.max(1, ...dayList.map(d => d.visitors)), mh = Math.max(1, ...dayList.map(d => d.hiyani));
    const tick = (m) => { const s = Math.pow(10, Math.floor(Math.log10(m))); return [1, 2, 5, 10].map(k => k * s).find(x => m / x <= 4) || s * 10; };
    const tv = tick(mv), th = tick(mh);
    let g = '';
    for (let v = 0; v <= mv; v += tv) { const y = top + H1 - v / mv * H1; g += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--mute)">${v}</text>`; }
    const y2 = top + H1 + gap;
    g += `<text x="${L}" y="${top - 2}" font-size="12" fill="var(--mute)">Guests per day</text><text x="${L}" y="${y2 - 6}" font-size="12" fill="var(--coral)">Hiyani taps per day</text>`;
    for (let v = 0; v <= mh; v += th) { const y = y2 + H2 - v / mh * H2; g += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--mute)">${v}</text>`; }
    const every = Math.ceil(n / Math.max(2, Math.floor((W - L) / 70)));
    dayList.forEach((d, i) => {
      const x = L + i * bw + bw * 0.15, w = Math.max(1, bw * 0.7), h = d.visitors / mv * H1, hh = d.hiyani / mh * H2;
      const label = fmtDate(d.day + 'T12:00');
      g += `<rect x="${x}" y="${top + H1 - h}" width="${w}" height="${h}" rx="${Math.min(3, w / 3)}" fill="var(--sea)"><title>${label}: ${d.visitors} guests</title></rect>`;
      g += `<rect x="${x}" y="${y2 + H2 - hh}" width="${w}" height="${hh}" rx="${Math.min(3, w / 3)}" fill="var(--coral)"><title>${label}: ${d.hiyani} Hiyani taps</title></rect>`;
      if (i % every === 0) g += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--mute)">${label}</text>`;
    });
    svg.innerHTML = g;
  };
  draw(); const ro = new ResizeObserver(draw); ro.observe(svg);
}

// ------------------------------------------------------------ activity & account
async function vActivity() {
  const { audit } = await api('GET', '/api/admin/audit');
  $('#main').innerHTML = `<div class="head"><div><h1>Activity log</h1><p class="muted">The last 300 actions, newest first.</p></div></div>
  <div class="tw"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What</th></tr></thead><tbody>${audit.map(a => `<tr><td style="white-space:nowrap">${new Date(a.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${esc(a.user || 'system')}</td><td>${esc(a.action)}</td><td>${esc(a.target)}</td></tr>`).join('')}</tbody></table></div>`;
}
function vAccount() {
  $('#main').innerHTML = `<div class="head"><div><h1>My account</h1><p class="muted">${esc(S.me.name)} · ${esc(S.me.email)} · ${esc(ROLE_NAMES[S.me.role])}</p></div></div>
  <form class="panel" id="pf" style="max-width:480px"><h2>Change password</h2>
   <label class="f" for="pc">Current password</label><input class="in" id="pc" type="password" autocomplete="current-password">
   <label class="f" for="pn">New password <small>at least 10 characters</small></label><input class="in" id="pn" type="password" autocomplete="new-password">
   <div class="btns" style="margin-top:14px"><button class="btn">Change password</button></div></form>`;
  $('#pf').onsubmit = run(async (e) => { e.preventDefault(); await api('POST', '/api/me/password', { current: $('#pc').value, next: $('#pn').value }); $('#pc').value = $('#pn').value = ''; toast('Password changed'); });
}

start();
}
