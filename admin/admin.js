/* AACM admin dashboard.
   It runs on the admin gateway's address (tools/oauth-worker/worker.js), where Cloudflare Access signs
   admins in with an emailed code. Each Publish goes through the gateway as one commit to the site's
   repository; the "Build site" GitHub Action then rebuilds the pages.
   Open /admin/?demo on 127.0.0.1 or localhost to try it with nothing published. */
'use strict';

const CONFIG = {
  repo: 'eoforidanso/asantemanchicago',
  branch: 'main',
  // Where the dashboard lives (the admin gateway). The copy at chicagoasanteman.org/admin/ sends people there.
  adminUrl: 'https://aacm-admin-sign-in.eoforid.workers.dev/',
  site: 'https://chicagoasanteman.org',
};

const FILES = {
  gallery: 'src/data/gallery-uploads.json',
  hero: 'src/data/hero.json',
  events: 'src/data/events.json',
  people: 'src/data/leadership.json',
  business: 'src/data/businesses.json',
  settings: 'src/data/settings.json',
};
const GROUPS = [
  ['exec-stool', 'The Stool'], ['exec-chiefs', 'Chiefs'], ['exec-queens', 'Queen mothers'],
  ['exec-officers', 'Officers'], ['exec-hospitality', 'Hospitality'], ['elders', 'Council of Elders'],
  ['royalty', 'Enstooled royalty'], ['former', 'Past executives'],
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEMO = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && new URLSearchParams(location.search).has('demo');

/* ---------- small helpers ---------- */
const $ = (s, root = document) => root.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const b64encode = (str) => { const bytes = new TextEncoder().encode(str); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
const slug = (s) => (s || 'photo').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'photo';
const baseName = (p) => String(p || '').split('/').pop();
const isHttps = (v) => /^https:\/\/[^\s"'<>]+$/.test(v);

let toastTimer;
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (kind ? ' ' + kind : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, kind === 'bad' ? 9000 : 5000);
}

/* Images are shown from the repository, so a fresh upload appears before the site rebuilds. */
const localPreviews = new Map();
function imageUrl(path) {
  if (localPreviews.has(path)) return localPreviews.get(path);
  if (DEMO) return '../' + path;
  return `https://raw.githubusercontent.com/${CONFIG.repo}/${CONFIG.branch}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/* Resize a chosen photo in the browser so the repository stays small. */
async function preparePhoto(file, maxWidth) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = null; }
  if (!bmp) throw new Error(`"${file.name}" is not a photo this browser can open. Use a JPG or PNG.`);
  const scale = Math.min(1, maxWidth / bmp.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
  const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  return { base64: dataUrl.split(',')[1], preview: URL.createObjectURL(blob) };
}

/* ---------- storage: the gateway's API, or memory in demo mode ---------- */
let user = null;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-AACM-Admin': '1', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((body && body.error) || `The dashboard answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

const demoFiles = new Map();
const store = {
  async read(path) {
    if (DEMO) {
      if (!demoFiles.has(path)) {
        const res = await fetch('../' + path, { cache: 'no-store' });
        demoFiles.set(path, { data: await res.json(), sha: 'demo-1' });
      }
      return clone(demoFiles.get(path));
    }
    const r = await api('/api/file?path=' + encodeURIComponent(path));
    return { data: JSON.parse(b64decode(r.content)), sha: r.sha };
  },
  /* files: [{path, base64}] published together; expect: {path: sha} that must still be current */
  async commit(files, section, expect) {
    if (DEMO) {
      for (const f of files) {
        if (f.path.endsWith('.json')) demoFiles.set(f.path, { data: JSON.parse(b64decode(f.base64)), sha: 'demo-' + Date.now() });
      }
      console.info('[demo] would publish:', section, files.map((f) => f.path));
      return;
    }
    await api('/api/commit', { method: 'POST', body: JSON.stringify({ files, section, expect }) });
  },
  async lastBuild() {
    if (DEMO) return { status: 'completed', conclusion: 'success', updated_at: new Date().toISOString(), html_url: '#' };
    return api('/api/last-build');
  },
};

/* ---------- sign-in (Cloudflare Access does the email code before this page loads) ---------- */
function showGate(message) {
  $('#app').hidden = true;
  $('#savebar').hidden = true;
  $('#gate').hidden = false;
  $('#gate-msg').textContent = message || '';
}

async function start() {
  if (DEMO) {
    user = { login: 'demo', name: 'Demo admin' };
    $('#demo-banner').hidden = false;
  } else if (location.origin + '/' !== CONFIG.adminUrl) {
    location.replace(CONFIG.adminUrl); // the dashboard only works on the gateway's address
    return;
  } else {
    try {
      const me = await api('/api/me');
      user = { login: me.email, name: me.name || me.email };
    } catch (e) {
      showGate(e.status === 401 ? 'Your sign-in has expired. Reload this page to get a new code.' : e.message);
      return;
    }
  }
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who-name').textContent = user.name;
  route();
  refreshAlerts();
}

/* ---------- editing state shared by the sections ---------- */
let current = null; // { key, path, sha, saved, draft, uploads: [{path, base64}], render() }

function dirty() {
  return !!current && (current.uploads.length > 0 || JSON.stringify(current.draft) !== JSON.stringify(current.saved));
}
function refreshSaveBar() {
  const bar = $('#savebar');
  const d = dirty();
  bar.hidden = !d;
  if (d) $('#savebar-text').textContent = current.uploads.length
    ? `${current.uploads.length} new photo${current.uploads.length > 1 ? 's' : ''} and changes, not yet published.`
    : 'You have changes that are not yet published.';
}
function changed() { refreshSaveBar(); current.render(); }

async function openSection(key, path, render) {
  const view = $('#view');
  view.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  try {
    const { data, sha } = await store.read(path);
    current = { key, path, sha, saved: data, draft: clone(data), uploads: [], render: () => render(current) };
    current.render();
    refreshSaveBar();
  } catch (e) {
    view.replaceChildren(h('div', { class: 'card' }, h('h2', null, 'This could not be loaded.'), h('p', { class: 'muted' }, e.message)));
  }
}

async function publish() {
  if (!dirty()) return;
  const btn = $('#publish');
  if (current.validate) {
    const problem = current.validate(current.draft);
    if (problem) { toast(problem, 'bad'); return; }
  }
  btn.disabled = true; btn.textContent = 'Publishing…';
  try {
    const json = JSON.stringify(current.draft, null, 2) + '\n';
    await store.commit([...current.uploads, { path: current.path, base64: b64encode(json) }], current.key, { [current.path]: current.sha });
    current.saved = clone(current.draft);
    current.uploads = [];
    current.sha = (await store.read(current.path)).sha;
    refreshSaveBar();
    current.render();
    refreshAlerts();
    toast(DEMO ? 'Saved in demo mode. Nothing was published.' : 'Published. The website updates in about a minute.', 'ok');
  } catch (e) {
    toast('Publishing failed: ' + e.message, 'bad');
  } finally {
    btn.disabled = false; btn.textContent = 'Publish';
  }
}

function discard() {
  if (!current) return;
  current.draft = clone(current.saved);
  current.uploads = [];
  refreshSaveBar();
  current.render();
}

/* ---------- dialog ---------- */
function openDialog(title, fields, onSave, extra) {
  const dlg = $('#dlg');
  const form = h('form', { method: 'dialog', class: 'form' });
  const errBox = h('p', { class: 'err', role: 'alert' });
  form.append(h('h2', null, title), ...fields, errBox,
    h('div', { class: 'foot' },
      h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'submit', class: 'btn btn--gold' }, 'Done')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const problem = await onSave(new FormData(form));
    if (problem) { errBox.textContent = problem; return; }
    dlg.close();
  });
  dlg.replaceChildren(form);
  if (extra) extra(form);
  dlg.showModal();
  const first = form.querySelector('input, textarea, select');
  if (first) first.focus();
}
function field(label, name, value, opts = {}) {
  const input = opts.multiline
    ? h('textarea', { name, id: 'f-' + name }, value || '')
    : h('input', { type: opts.type || 'text', name, id: 'f-' + name, value: value || '', required: opts.required, placeholder: opts.placeholder || null });
  return h('label', { for: 'f-' + name }, h('b', null, label), input, opts.hint ? h('span', { class: 'hint' }, opts.hint) : null);
}
function moveBtns(list, i) {
  const move = (d) => () => { const [x] = list.splice(i, 1); list.splice(i + d, 0, x); changed(); };
  return [
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: move(-1) }, '↑'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: move(1) }, '↓'),
  ];
}
function removeBtn(list, i, what) {
  return h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': 'Remove ' + what,
    onclick: () => { if (window.confirm(`Remove ${what}? It leaves the website when you publish.`)) { list.splice(i, 1); changed(); } } }, '✕');
}

/* ---------- Overview and the pages around it ---------- */
const GH_API = `https://api.github.com/repos/${CONFIG.repo}`;
async function ghPublic(path) {
  const r = await fetch(GH_API + path, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(r.status === 403 ? 'GitHub is limiting requests for a moment. Try again shortly.' : `GitHub answered ${r.status}`);
  return r.json();
}
async function recentCommits(n, path) {
  const q = path ? '&path=' + encodeURIComponent(path) : '';
  const list = await ghPublic(`/commits?sha=${CONFIG.branch}&per_page=${n}${q}`);
  return list.map((c) => {
    const msg = c.commit.message.split('\n')[0];
    const m = /^Admin \(([^)]+)\): update (.+)$/.exec(msg);
    return { url: c.html_url, date: c.commit.author.date, admin: !!m, by: m ? m[1] : 'Website developer', what: m ? 'Updated ' + m[2] : msg };
  });
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' hr ago';
  if (s < 86400 * 14) return Math.round(s / 86400) + ' days ago';
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
const stamp = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const pill = (kind, text) => h('span', { class: 'pill ' + kind }, text);
const card = (title, sub, ...kids) => h('div', { class: 'card' }, h('h2', null, title), sub ? h('p', { class: 'muted' }, sub) : null, ...kids);
const metric = (n, label, href, opts = {}) => h('a', { class: 'tile' + (opts.off ? ' off' : ''), href }, h('span', { class: 'n' + (opts.small ? ' small' : '') }, String(n)), h('span', { class: 'l' }, label));
const NOT_CONNECTED = 'Not connected';

async function galleryTotal() {
  try {
    const r = await fetch(DEMO ? '../media.html' : CONFIG.site + '/media.html', { cache: 'no-store' });
    return (await r.text()).split('data-large=').length - 1;
  } catch (e) { return null; }
}
async function siteOnline() {
  try { await fetch(CONFIG.site + '/?ping=' + Date.now(), { mode: 'no-cors', cache: 'no-store' }); return true; } catch (e) { return false; }
}
async function loadAll() {
  const [g, ev, ppl, st] = await Promise.all([FILES.gallery, FILES.events, FILES.people, FILES.settings].map((p) => store.read(p)));
  return { g: g.data, ev: ev.data, ppl: ppl.data, st: st.data };
}
function rosterStats(ppl) {
  const groups = GROUPS.filter(([k]) => k !== 'former').map(([k, l]) => ({ k, l, n: (ppl[k] || []).length }));
  const missing = GROUPS.reduce((s, [k]) => s + (ppl[k] || []).filter((p) => !p.photo).length, 0);
  const chiefs = (ppl['exec-chiefs'] || []).length + (ppl['exec-stool'] || []).length + (ppl['exec-queens'] || []).length;
  const officers = (ppl['exec-officers'] || []).length + (ppl['exec-hospitality'] || []).length;
  const profiles = GROUPS.filter(([k]) => k !== 'former').reduce((n, [k]) => n + (ppl[k] || []).filter((p) => p.bio || p.clan || p.hometown || p.since).length, 0);
  return { profiles, groups, missing, chiefs, officers, total: groups.reduce((s, x) => s + x.n, 0), former: (ppl.former || []).length };
}
function daysUntil(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  if (!m) return null;
  return Math.round((new Date(+m[1], m[2] - 1, +m[3]) - new Date(new Date().toDateString())) / 86400000);
}

/* things an admin should look at, worked out from the real data */
function computeAlerts(d, run) {
  const out = [];
  if (run && run.status === 'completed' && run.conclusion && run.conclusion !== 'success') out.push(['bad', 'The last website update failed', 'Open Publishing to see details.', '#publishing']);
  const noAlt = (d.g.photos || []).filter((p) => !String(p.alt || '').trim()).length;
  if (noAlt) out.push(['warn', `${noAlt} gallery photo${noAlt > 1 ? 's have' : ' has'} no description`, 'Screen readers need it.', '#gallery']);
  const miss = rosterStats(d.ppl).missing;
  if (miss) out.push(['warn', `${miss} ${miss > 1 ? 'people have' : 'person has'} no portrait`, 'Add one on Chiefs and officers.', '#people']);
  for (const e of d.ev.upcoming || []) {
    const n = daysUntil(e.date);
    if (n !== null && n >= 0 && n <= 7) out.push(['warn', `"${e.title}" ${n === 0 ? 'is today' : n === 1 ? 'starts tomorrow' : `starts in ${n} days`}`, '', '#events']);
    if (n !== null && n < 0) out.push(['info', `"${e.title}" has passed`, 'Move it to Past events.', '#events']);
  }
  if (!(d.ev.upcoming || []).length) out.push(['info', 'No upcoming events are listed', 'The website asks visitors to subscribe for news.', '#events']);
  if (!d.st.donate_url) out.push(['info', 'No donation link is set', 'The Donate page says online giving opens soon.', '#settings']);
  if (!d.st.mailchimp_action) out.push(['info', 'Newsletter form is not connected', 'It opens the visitor\'s email app for now.', '#settings']);
  return out;
}
let alertState = [];
function paintBell() {
  const n = alertState.filter((a) => a[0] !== 'info').length;
  const badge = $('#bell-n');
  badge.textContent = n; badge.hidden = !n;
  const panel = $('#bell-panel');
  panel.replaceChildren(h('b', { class: 'bp-h' }, 'Needs attention'),
    ...(alertState.length ? alertState.map(([k, t, s, href]) => h('a', { class: 'bp-item ' + k, href, onclick: () => { panel.hidden = true; } }, h('span', null, t), s ? h('small', null, s) : null))
      : [h('p', { class: 'muted', style: 'margin:8px 0 0' }, 'Nothing needs attention.')]));
}
async function refreshAlerts() {
  try {
    const [d, run] = await Promise.all([loadAll(), store.lastBuild().catch(() => null)]);
    alertState = computeAlerts(d, run);
  } catch (e) { alertState = []; }
  paintBell();
}

async function viewHome() {
  current = null; refreshSaveBar();
  const view = $('#view');
  const first = DEMO ? 'Demo' : user.name.split('@')[0].split(/[\s._-]/)[0].replace(/^./, (c) => c.toUpperCase());
  const hero = h('div', { class: 'hero' }, h('span', { class: 'muted' }, 'Checking the website…'));
  const metrics = h('div', { class: 'tiles' });
  const publishing = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  const feed = h('div', null, h('p', { class: 'muted' }, 'Loading…'));
  const evCard = h('div', { class: 'card' }); const ppCard = h('div', { class: 'card' }); const gCard = h('div', { class: 'card' });
  const healthCard = h('div', { class: 'card' });

  view.replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Overview'), h('h1', null, 'Akwaaba, ', h('em', null, first + '.')),
      h('p', null, 'Everything you change here goes on chicagoasanteman.org when you press Publish.'))),
    h('div', { class: 'stack' },
      hero, metrics,
      card('Quick actions', 'The things admins do most.', h('div', { class: 'actions' },
        h('a', { class: 'action', href: '#gallery' }, h('b', null, 'Upload photos'), h('span', null, 'Add to the Gallery page.')),
        h('a', { class: 'action', href: '#events' }, h('b', null, 'Create an event'), h('span', null, 'Shows on the home and Events pages.')),
        h('a', { class: 'action', href: '#people' }, h('b', null, 'Add a chief or officer'), h('span', null, 'Name, stool and portrait.')),
        h('a', { class: 'action', href: '#settings' }, h('b', null, 'Set the donation link'), h('span', null, 'Also the newsletter and contacts.')),
        h('a', { class: 'action', href: '#publishing' }, h('b', null, 'See what is live'), h('span', null, 'Last publish for each part.')),
        h('a', { class: 'action', href: CONFIG.site, target: '_blank', rel: 'noopener' }, h('b', null, 'Open the website ↗'), h('span', null, 'See it as visitors do.')))),
      h('div', { class: 'grid2' },
        h('div', { class: 'card' }, h('h2', null, 'Publishing center'), h('p', { class: 'muted' }, 'When each part of the website was last published, and by whom.'), publishing),
        h('div', { class: 'card' }, h('h2', null, 'Recent activity'), h('p', { class: 'muted' }, 'Every publish is recorded with who made it.'), feed)),
      h('div', { class: 'grid2' }, evCard, ppCard),
      h('div', { class: 'grid2' }, gCard, healthCard),
      h('div', { class: 'grid2' },
        card('Donations', 'Online giving', h('p', { class: 'off-note' }, 'Totals are not shown here yet.'), h('p', { class: 'muted small' }, 'Once a donation page (Zeffy, PayPal…) is linked, its own dashboard holds the amounts. This dashboard will not show figures it cannot verify.'), h('a', { class: 'btn btn--ghost btn--sm', href: '#donations' }, 'How giving is set up')),
        card('Website visitors', 'Last 30 days', h('p', { class: 'off-note' }, 'Visitor counts are not connected.'), h('p', { class: 'muted small' }, 'The site has no analytics yet. Cloudflare Web Analytics is free and needs one snippet added.'), h('a', { class: 'btn btn--ghost btn--sm', href: '#analytics' }, 'How to turn it on')))));

  /* data-driven sections */
  let d, run;
  try { [d, run] = await Promise.all([loadAll(), store.lastBuild().catch(() => null)]); } catch (e) {
    metrics.replaceChildren(h('p', { class: 'muted', style: 'padding:18px;margin:0' }, 'Figures could not be loaded: ' + e.message)); return;
  }
  const r = rosterStats(d.ppl);
  const uploaded = (d.g.photos || []).length;
  const onPage = await galleryTotal();
  const total = onPage === null ? null : onPage;
  const upcoming = d.ev.upcoming || []; const past = d.ev.recent || [];
  metrics.replaceChildren(
    metric(total === null ? '–' : total, 'Gallery photos', '#gallery'),
    metric(upcoming.length, 'Upcoming events', '#events'),
    metric(past.length, 'Past events listed', '#events'),
    metric(r.total, 'People on the roster', '#people'),
    metric(r.missing, 'Missing portraits', '#people', { off: !r.missing }),
    metric(d.st.donate_url ? 'Linked' : 'Not set', 'Online donations', '#settings', { small: true }),
    metric(NOT_CONNECTED, 'Newsletter subscribers', '#communications', { small: true, off: true }),
    metric(NOT_CONNECTED, 'Contact messages', '#communications', { small: true, off: true }));

  const online = await siteOnline();
  const runPill = !run ? pill('warn', 'Update status unknown') : run.status !== 'completed' ? pill('warn run', 'Update going live') : run.conclusion === 'success' ? pill('ok', 'Last update live') : pill('bad', 'Last update failed');
  hero.replaceChildren(
    h('div', null, h('p', { class: 'eyebrow' }, 'Chicago Asanteman website'), h('p', { class: 'hero-line' }, 'Signed in as ', h('b', null, user.name), ' · Admin')),
    h('div', { class: 'status' }, online ? pill('ok', 'Website online') : pill('bad', 'Website not reachable'), runPill,
      h('span', { class: 'muted' }, run && run.status === 'completed' ? 'Last update ' + ago(run.updated_at) : ''),
      h('span', { class: 'muted' }, 'Unpublished changes: none (changes go live the moment you press Publish)')));

  evCard.replaceChildren(h('h2', null, 'Events'),
    h('p', { class: 'muted' }, `${upcoming.length} upcoming · ${past.length} past`),
    upcoming.length ? h('div', { class: 'list' }, upcoming.slice(0, 3).map((e) => h('div', { class: 'item mini' }, h('div', { class: 'body' }, h('div', { class: 't' }, e.title), h('div', { class: 's' }, [e.when || e.date, e.place].filter(Boolean).join(' · ')))))) : h('p', { class: 'empty' }, 'No upcoming events yet.'),
    h('p', { class: 'muted small' }, 'RSVP counts are not tracked: event links go to the pages you set.'),
    h('a', { class: 'btn btn--gold btn--sm', href: '#events' }, '+ Create event'));

  ppCard.replaceChildren(h('h2', null, 'Leadership overview'),
    h('p', { class: 'muted' }, `${r.total} people across ${r.groups.length} groups, plus ${r.former} past executives`),
    h('ul', { class: 'kv' }, h('li', null, 'Chiefs, queen mothers and stool', h('b', null, String(r.chiefs))), h('li', null, 'Officers and hospitality', h('b', null, String(r.officers))),
      h('li', null, 'Council of Elders', h('b', null, String((d.ppl.elders || []).length))), h('li', null, 'Enstooled royalty', h('b', null, String((d.ppl.royalty || []).length))),
      h('li', null, 'Missing portraits', h('b', { class: r.missing ? 'bad' : 'ok' }, String(r.missing))),
      h('li', null, 'Profiles written', h('b', null, `${r.profiles} of ${r.total}`))),
    h('p', { class: 'muted small' }, 'Phone and email are not stored for people, so those gaps cannot be checked.'),
    h('a', { class: 'btn btn--ghost btn--sm', href: '#people' }, 'Update leadership'));

  const recent = (d.g.photos || []).slice(0, 6);
  gCard.replaceChildren(h('h2', null, 'Gallery'), h('p', { class: 'muted' }, `${total === null ? 'Some' : total} photos on the Gallery page (${uploaded} added through this dashboard)`),
    recent.length ? h('div', { class: 'thumbs' }, recent.map((p) => h('img', { src: imageUrl(String(p.image || '').replace(/^\//, '')), alt: p.alt || '', loading: 'lazy' }))) : h('p', { class: 'empty' }, 'Nothing added here yet.'),
    h('a', { class: 'btn btn--gold btn--sm', href: '#gallery' }, 'Upload photos'));

  const dot = (ok, text, note) => h('li', { class: ok === null ? 'na' : ok ? 'ok' : 'bad' }, h('span', { class: 'dot' }), h('span', null, text, note ? h('small', null, note) : null));
  healthCard.replaceChildren(h('h2', null, 'Website health'), h('p', { class: 'muted' }, 'Checked just now from this dashboard.'),
    h('ul', { class: 'health' },
      dot(online, online ? 'Website online' : 'Website not reachable', 'chicagoasanteman.org'),
      dot(online ? true : null, 'Secure connection (https)', 'The site only loads over https'),
      dot(!run ? null : run.status !== 'completed' ? null : run.conclusion === 'success', run && run.status !== 'completed' ? 'Update in progress' : 'Latest publish ' + (run && run.conclusion === 'success' ? 'successful' : run ? 'failed' : 'unknown'), run ? stamp(run.updated_at) : ''),
      dot(d.st.donate_url ? true : null, d.st.donate_url ? 'Donation link set' : 'Donation link not set', d.st.donate_url ? '' : 'Add it in Site settings'),
      dot(null, 'Contact form', 'Opens the visitor\'s email app; cannot be tested from here')));

  alertState = computeAlerts(d, run); paintBell();

  try {
    const commits = await recentCommits(30);
    const areas = [['Gallery', FILES.gallery], ['Events', FILES.events], ['Chiefs & officers', FILES.people], ['Businesses', FILES.business], ['Site settings', FILES.settings]];
    const last = await Promise.all(areas.map(([, p]) => recentCommits(1, p).then((x) => x[0] || null).catch(() => null)));
    publishing.replaceChildren(h('table', { class: 'tbl' }, h('tbody', null, areas.map(([name], i) => h('tr', null,
      h('td', null, name), h('td', null, last[i] ? pill('ok', 'Live') : pill('warn', 'Original')), h('td', { class: 'muted' }, last[i] ? `${ago(last[i].date)} · ${last[i].by}` : 'never edited here'))))),
      h('div', { class: 'row-btns' }, h('a', { class: 'btn btn--ghost btn--sm', href: '#publishing' }, 'Review history')));
    feed.replaceChildren(h('ul', { class: 'feed' }, commits.filter((c) => c.admin).slice(0, 6).map((c) => h('li', null, h('span', { class: 'ck' }, '✓'), h('span', null, c.what, h('small', null, `${c.by} · ${ago(c.date)}`)))) ),
      commits.some((c) => c.admin) ? h('a', { class: 'btn btn--ghost btn--sm', href: '#activity' }, 'All activity') : h('p', { class: 'empty' }, 'Nothing published from the dashboard yet.'));
  } catch (e) {
    publishing.replaceChildren(h('p', { class: 'muted' }, 'Could not load: ' + e.message));
    feed.replaceChildren(h('p', { class: 'muted' }, 'Could not load: ' + e.message));
  }
}

async function viewPublishing() {
  current = null; refreshSaveBar();
  const body = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading…'));
  $('#view').replaceChildren(h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'System'), h('h1', null, 'Publishing ', h('em', null, 'center.')),
    h('p', null, 'What is live, when each part was last published, and who published it. Each part publishes on its own with its Publish button.'))), body);
  const areas = [['Gallery photos', FILES.gallery, '#gallery'], ['Events', FILES.events, '#events'], ['Chiefs & officers', FILES.people, '#people'], ['Businesses', FILES.business, '#business'], ['Site settings', FILES.settings, '#settings']];
  try {
    const [run, ...last] = await Promise.all([store.lastBuild().catch(() => null), ...areas.map(([, p]) => recentCommits(1, p).then((x) => x[0] || null).catch(() => null))]);
    const status = !run ? pill('warn', 'Unknown') : run.status !== 'completed' ? pill('warn run', 'Going live now') : run.conclusion === 'success' ? pill('ok', 'Live') : pill('bad', 'Update failed');
    body.replaceChildren(
      card('Website', 'The result of the most recent publish.', h('div', { class: 'status' }, status, run ? h('span', { class: 'muted' }, stamp(run.updated_at)) : null,
        run && run.html_url && run.html_url !== '#' ? h('a', { href: run.html_url, target: '_blank', rel: 'noopener' }, 'Details on GitHub ↗') : null)),
      card('Parts of the website', 'A part says "Original" until it is first edited here.', h('table', { class: 'tbl' }, h('tbody', null, areas.map(([name, , href], i) => h('tr', null,
        h('td', null, h('a', { href }, name)), h('td', null, last[i] ? pill('ok', 'Live') : pill('warn', 'Original')),
        h('td', { class: 'muted' }, last[i] ? `${stamp(last[i].date)} · ${last[i].by}` : '—'), h('td', null, last[i] ? h('a', { href: last[i].url, target: '_blank', rel: 'noopener' }, 'View change ↗') : null)))))),
      card('Undo a publish', 'The dashboard does not undo changes itself. Open the change above on GitHub and press "Revert", or ask the site developer. Nothing is ever lost: every version is kept.'));
  } catch (e) { body.replaceChildren(card('Could not load', e.message)); }
}

async function viewActivity() {
  current = null; refreshSaveBar();
  const body = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
  $('#view').replaceChildren(h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'System'), h('h1', null, 'Activity ', h('em', null, 'log.')),
    h('p', null, 'The 30 most recent changes to the website, newest first.'))), body);
  try {
    const list = await recentCommits(30);
    body.replaceChildren(h('ul', { class: 'feed big' }, list.map((c) => h('li', null, h('span', { class: 'ck' + (c.admin ? '' : ' dev') }, c.admin ? '✓' : '•'),
      h('span', null, c.what, h('small', null, `${c.by} · ${stamp(c.date)}`)), h('a', { href: c.url, target: '_blank', rel: 'noopener', class: 'muted' }, 'View ↗')))));
  } catch (e) { body.replaceChildren(h('p', { class: 'muted' }, 'Could not load: ' + e.message)); }
}

async function viewInfo(eyebrow, titleA, titleB, intro, build) {
  current = null; refreshSaveBar();
  const body = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading…'));
  $('#view').replaceChildren(h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, eyebrow), h('h1', null, titleA, h('em', null, titleB)), h('p', null, intro))), body);
  try { const { st } = await loadAll(); body.replaceChildren(...build(st)); } catch (e) { body.replaceChildren(card('Could not load', e.message)); }
}
const viewCommunications = () => viewInfo('Communications', 'Contact & ', 'newsletter.', 'Where messages and sign-ups from the website arrive.', (st) => [
  card('Contact messages', 'Not connected', h('p', null, 'The Contact form opens the visitor\'s own email app, so messages arrive in the AACM inbox (', h('b', null, st.email || 'not set'), '), not here. A form service would be needed to list them in this dashboard.')),
  card('Newsletter', st.mailchimp_action ? 'Mailchimp is connected' : 'Not connected', h('p', null, st.mailchimp_action ? 'Sign-ups go to Mailchimp. Subscriber counts are in Mailchimp.' : 'Until a Mailchimp form address is added in Site settings, the forms open the visitor\'s email app.'),
    h('a', { class: 'btn btn--ghost btn--sm', href: '#settings' }, 'Open Site settings'))]);
const viewDonations = () => viewInfo('Finance', 'Online ', 'giving.', 'How donations reach AACM.', (st) => [
  card('Donation link', st.donate_url ? 'Set' : 'Not set', st.donate_url ? h('p', { class: 'muted' }, 'Visitors are sent to: ' + st.donate_url) : h('p', null, 'The Donate page says online giving opens soon.'), h('a', { class: 'btn btn--gold btn--sm', href: '#settings' }, 'Change in Site settings')),
  card('Totals and recent gifts', 'Not shown here', h('p', null, 'Donations are handled by the provider you link (for example Zeffy or PayPal). Amounts, donor names and receipts live in that provider\'s own dashboard. This dashboard shows no dollar figures because it cannot read them reliably.'))]);
const viewAnalytics = () => viewInfo('Analytics', 'Website ', 'visitors.', 'Visits, devices and the pages people read.', (st) => [
  st.analytics_token
    ? card('Counting is on', 'Cloudflare Web Analytics', h('p', null, 'Visits are being counted without cookies. Open the figures in Cloudflare: Analytics & Logs, then Web Analytics, then chicagoasanteman.org.'), h('a', { class: 'btn btn--ghost btn--sm', href: 'https://dash.cloudflare.com/?to=/:account/web-analytics', target: '_blank', rel: 'noopener' }, 'Open Cloudflare ↗'))
    : card('Not connected', 'No visitor figures yet', h('p', null, 'Add the Web Analytics token in Site settings to start counting visits. It is free and uses no cookies.'), h('a', { class: 'btn btn--gold btn--sm', href: '#settings' }, 'Open Site settings'))]);

/* the bell */
$('#bell').addEventListener('click', () => { const p = $('#bell-panel'); p.hidden = !p.hidden; });
document.addEventListener('click', (e) => { if (!e.target.closest('.bellwrap')) $('#bell-panel').hidden = true; });

/* ---------- Gallery ---------- */
/* Gallery themes. The photos that came with the site belong to two built-in themes. */
const BUILTIN_THEMES = ['Akwasidae', 'Community meetings'];
function themeList(d) {
  const t = d.themes || (d.themes = []);
  for (const b of BUILTIN_THEMES) if (!t.includes(b)) t.unshift(b);
  return t;
}
function themeDialog(c, oldName) {
  const d = c.draft; const themes = themeList(d);
  openDialog(oldName ? 'Rename theme' : 'New theme', [field('Theme name', 'name', oldName || '', { required: true, hint: 'For example: Christmas party, Inauguration 2026.' })], (fd) => {
    const name = String(fd.get('name') || '').trim().replace(/\s+/g, ' ');
    if (!name) return 'Give the theme a name.';
    if (name.length > 40) return 'Keep the name under 40 characters.';
    if (themes.some((t) => t.toLowerCase() === name.toLowerCase() && t !== oldName)) return 'There is already a theme with that name.';
    if (oldName) {
      themes[themes.indexOf(oldName)] = name;
      (d.photos || []).forEach((p) => { if (p.theme === oldName) p.theme = name; });
    } else themes.push(name);
    changed();
    return '';
  });
}
function themeBar(c) {
  const d = c.draft; const themes = themeList(d);
  const count = (t) => (d.photos || []).filter((p) => p.theme === t).length;
  return h('div', { class: 'card' },
    h('div', { class: 'subhead' }, h('h2', null, 'Themes'), h('button', { type: 'button', class: 'btn btn--gold btn--sm', onclick: () => themeDialog(c) }, '+ New theme')),
    h('p', { class: 'muted' }, 'Visitors can filter the Gallery page by theme. Choose a theme for each photo below. The photos that came with the site are already sorted into Akwasidae and Community meetings.'),
    h('div', { class: 'chips' }, themes.map((t) => {
      const builtin = BUILTIN_THEMES.includes(t);
      return h('span', { class: 'chip chip--static' }, t, h('span', { class: 'c' }, String(count(t))),
        builtin ? null : h('button', { type: 'button', class: 'chip-x', 'aria-label': 'Rename ' + t, onclick: () => themeDialog(c, t) }, '✎'),
        builtin ? null : h('button', { type: 'button', class: 'chip-x', 'aria-label': 'Delete ' + t, onclick: () => {
          if (!window.confirm(`Delete the theme "${t}"? Its photos stay on the page, with no theme.`)) return;
          themes.splice(themes.indexOf(t), 1); (d.photos || []).forEach((p) => { if (p.theme === t) delete p.theme; }); changed();
        } }, '✕'));
    })));
}

/* Frame a gallery photo: keep it as it is, or crop it to a shape and choose what stays in view. */
const SHAPES = [['', 'As taken (not cropped)', null], ['square', 'Square', '1 / 1'], ['wide', 'Wide (4 : 3)', '4 / 3'], ['tall', 'Tall (3 : 4)', '3 / 4']];
function frameDialog(c, photos, i) {
  const ph = photos[i];
  const path = String(ph.image || '').replace(/^\//, '');
  const pos = { x: ph.x ?? 50, y: ph.y ?? 50 };
  let shape = ph.shape || '';
  const sx = h('input', { type: 'range', min: 0, max: 100, value: pos.x, 'aria-label': 'Left to right' });
  const sy = h('input', { type: 'range', min: 0, max: 100, value: pos.y, 'aria-label': 'Up and down' });
  const stage = h('div', { class: 'pos-stage' });
  const sliders = h('div', { class: 'two' }, h('label', null, h('b', null, 'Left ⟷ right'), sx), h('label', null, h('b', null, 'Up ↕ down'), sy));
  const note = h('p', { class: 'hint' });
  const refresh = () => stage.querySelectorAll('.pos-frame').forEach((f) => f.refresh());
  pos.onchange = () => { sx.value = pos.x; sy.value = pos.y; refresh(); };
  sx.addEventListener('input', () => { pos.x = +sx.value; refresh(); });
  sy.addEventListener('input', () => { pos.y = +sy.value; refresh(); });
  const paint = () => {
    const ratio = (SHAPES.find((x) => x[0] === shape) || [])[2];
    sliders.hidden = !ratio;
    note.textContent = ratio ? 'Drag the photo, or use the sliders, to choose what stays in view. Visitors can still open the whole photo.' : 'The whole photo shows on the page.';
    stage.replaceChildren(ratio ? positioner(imageUrl(path), pos, ratio, 'Photo') : h('img', { class: 'whole', src: imageUrl(path), alt: '' }));
  };
  const select = h('select', { name: 'shape', id: 'f-shape' }, SHAPES.map(([v, l]) => h('option', { value: v, selected: v === shape }, l)));
  select.addEventListener('change', () => { shape = select.value; paint(); });
  paint();
  openDialog('Frame this photo', [h('label', { for: 'f-shape' }, h('b', null, 'Shape on the Gallery page'), select), stage, sliders, note], () => {
    if (shape) { ph.shape = shape; ph.x = pos.x; ph.y = pos.y; } else { delete ph.shape; delete ph.x; delete ph.y; }
    changed();
    return '';
  });
}

function renderGallery(c) {
  const photos = c.draft.photos || (c.draft.photos = []);
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true });
  const drop = h('label', { class: 'drop' }, input, h('b', null, 'Add photos'), h('span', { class: 'muted' }, 'Choose photos or drop them here. JPG or PNG; large photos are resized.'));
  const addFiles = async (files) => {
    for (const file of files) {
      try {
        const { base64, preview } = await preparePhoto(file, 2400);
        const path = `assets/img/gallery/uploads/${slug(file.name.replace(/\.[^.]+$/, ''))}-${Date.now().toString(36)}.jpg`;
        localPreviews.set(path, preview);
        c.uploads.push({ path, base64 });
        photos.unshift({ image: '/' + path, alt: '' });
      } catch (e) { toast(e.message, 'bad'); }
    }
    changed();
  };
  input.addEventListener('change', () => addFiles([...input.files]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });

  const newPaths = new Set(c.uploads.map((u) => u.path));
  const grid = photos.length
    ? h('div', { class: 'photos' }, photos.map((p, i) => {
      const path = String(p.image || '').replace(/^\//, '');
      const alt = h('input', { type: 'text', value: p.alt || '', placeholder: 'What the photo shows', 'aria-label': 'What the photo shows' });
      alt.addEventListener('input', () => { p.alt = alt.value; refreshSaveBar(); });
      const themeSel = h('select', { 'aria-label': 'Theme' }, h('option', { value: '' }, 'No theme'), themeList(c.draft).map((t) => h('option', { value: t, selected: t === p.theme }, t)));
      themeSel.addEventListener('change', () => { if (themeSel.value) p.theme = themeSel.value; else delete p.theme; changed(); });
      return h('div', { class: 'photo' + (newPaths.has(path) ? ' new' : '') },
        h('img', { src: imageUrl(path), alt: p.alt || '', loading: 'lazy', style: p.shape ? `aspect-ratio:${(SHAPES.find((x) => x[0] === p.shape) || [, , '4 / 3'])[2]};object-position:${p.x ?? 50}% ${p.y ?? 50}%` : null }),
        newPaths.has(path) ? h('span', { class: 'tag' }, 'New, not yet published') : null,
        alt, themeSel,
        h('div', { class: 'row' }, h('span', { class: 'grow hint' }, `Photo ${i + 1} of ${photos.length}`), h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => frameDialog(c, photos, i) }, 'Frame'), ...moveBtns(photos, i), removeBtn(photos, i, 'this photo')));
    }))
    : h('p', { class: 'empty' }, 'No photos added here yet. The Gallery page still shows its original photos.');

  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Gallery'), h('h1', null, 'Gallery ', h('em', null, 'photos.')),
      h('p', null, 'Photos added here appear first on the Gallery page, in this order. The photos already on the page stay below them.')),
      h('a', { class: 'btn btn--ghost btn--sm', href: CONFIG.site + '/media.html', target: '_blank', rel: 'noopener' }, 'Open the Gallery page ↗')),
    h('div', { class: 'stack' }, themeBar(c), drop, grid));
}
const validateGallery = (d) => ((d.photos || []).some((p) => !String(p.alt || '').trim()) ? 'Describe every photo before publishing (the "What the photo shows" box).' : '');

/* ---------- Hero pictures ---------- */
const HERO_LABELS = ['Heritage', 'Our work', 'Our impact'];
const clamp100 = (n) => Math.max(0, Math.min(100, Math.round(n)));

/* A photo in a frame the shape of the website's hero. Drag the photo, or use the sliders, to choose what stays in view. */
function positioner(src, pos, aspect, label) {
  const frame = h('div', { class: 'pos-frame', style: `aspect-ratio:${aspect}`, tabindex: 0, role: 'group', 'aria-label': label + ' preview. Drag the photo, or use the arrow keys.' },
    h('img', { src, alt: '', draggable: 'false' }));
  const img = frame.firstChild;
  const apply = () => { img.style.objectPosition = `${pos.x}% ${pos.y}%`; };
  apply();
  let drag = null;
  frame.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; frame.setPointerCapture(e.pointerId); });
  frame.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = frame.getBoundingClientRect();
    const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1;
    const scale = Math.max(r.width / iw, r.height / ih);
    const slackX = iw * scale - r.width, slackY = ih * scale - r.height;
    // moving the pointer right should move the photo right, so the focus point moves left
    if (slackX > 1) pos.x = clamp100(drag.px - ((e.clientX - drag.x) / slackX) * 100);
    if (slackY > 1) pos.y = clamp100(drag.py - ((e.clientY - drag.y) / slackY) * 100);
    apply(); pos.onchange && pos.onchange();
  });
  const end = () => { drag = null; };
  frame.addEventListener('pointerup', end); frame.addEventListener('pointercancel', end);
  frame.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[e.key];
    if (!d) return;
    e.preventDefault(); pos.x = clamp100(pos.x + d[0]); pos.y = clamp100(pos.y + d[1]); apply(); pos.onchange && pos.onchange();
  });
  frame.refresh = apply;
  return frame;
}

function heroDialog(c, index) {
  const list = c.draft.slides || (c.draft.slides = []);
  const sl = index === undefined ? {} : list[index];
  const pos = { x: sl.x ?? 50, y: sl.y ?? 14 };
  let fresh = null; // a newly chosen photo
  const startPath = sl.image ? String(sl.image).replace(/^\//, '') : '';
  let src = startPath ? imageUrl(startPath) : '';
  const frames = h('div', { class: 'pos-pair' });
  const makeFrames = () => {
    frames.replaceChildren(
      h('div', null, positioner(src, pos, '16 / 9', 'Computer'), h('span', { class: 'hint' }, 'Computer screen')),
      h('div', { class: 'phone' }, positioner(src, pos, '3 / 4', 'Phone'), h('span', { class: 'hint' }, 'Phone')));
  };
  const sx = h('input', { type: 'range', min: 0, max: 100, value: pos.x, 'aria-label': 'Left to right' });
  const sy = h('input', { type: 'range', min: 0, max: 100, value: pos.y, 'aria-label': 'Up and down' });
  const sync = () => { sx.value = pos.x; sy.value = pos.y; };
  const refresh = () => frames.querySelectorAll('.pos-frame').forEach((f) => f.refresh());
  pos.onchange = () => { sync(); refresh(); };
  sx.addEventListener('input', () => { pos.x = +sx.value; refresh(); });
  sy.addEventListener('input', () => { pos.y = +sy.value; refresh(); });
  if (src) makeFrames(); else frames.append(h('p', { class: 'empty' }, 'Choose a photo to position it.'));
  const file = h('input', { type: 'file', accept: 'image/*', id: 'f-hero' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try {
      fresh = await preparePhoto(file.files[0], 2400);
      src = fresh.preview;
      const im = new Image(); im.src = fresh.preview; await im.decode().catch(() => {});
      fresh.w = im.naturalWidth; fresh.h = im.naturalHeight;
      makeFrames();
    } catch (e) { toast(e.message, 'bad'); }
  });
  openDialog(index === undefined ? 'New hero picture' : 'Edit hero picture', [
    h('label', { for: 'f-hero' }, h('b', null, startPath ? 'Replace the photo' : 'Photo'), file, h('span', { class: 'hint' }, 'A wide photo works best. Large photos are resized.')),
    frames,
    h('div', { class: 'two' },
      h('label', null, h('b', null, 'Left ⟷ right'), sx), h('label', null, h('b', null, 'Up ↕ down'), sy)),
    h('p', { class: 'hint' }, 'Drag the photo in either preview, or use the sliders. Each preview shows what visitors will see on that screen.'),
    h('div', { class: 'two' }, h('label', { for: 'f-label' }, h('b', null, 'Group'), h('select', { name: 'label', id: 'f-label' }, HERO_LABELS.slice(0, 2).map((l) => h('option', { value: l, selected: l === (sl.label || 'Heritage') }, l)))),
      field('Caption under the photo', 'cap', sl.cap, { required: true, hint: 'One short line.' })),
    field('What the photo shows', 'alt', sl.alt, { required: true, multiline: true, hint: 'For visitors who cannot see it.' }),
  ], (fd) => {
    const out = { ...sl };
    out.label = String(fd.get('label') || 'Heritage');
    out.cap = String(fd.get('cap') || '').trim();
    out.alt = String(fd.get('alt') || '').trim();
    if (!out.cap || !out.alt) return 'Fill in the caption and what the photo shows.';
    if (!fresh && !sl.image) return 'Choose a photo.';
    if (fresh) {
      const path = `assets/img/hero/uploads/${slug(out.cap)}-${Date.now().toString(36)}.jpg`;
      localPreviews.set(path, fresh.preview);
      c.uploads.push({ path, base64: fresh.base64 });
      out.image = path; out.w = fresh.w; out.h = fresh.h;
      delete out.srcset; delete out.phone;
    }
    out.x = pos.x; out.y = pos.y;
    if (index === undefined) list.push(out); else list[index] = out;
    changed();
    return '';
  });
}
function renderHero(c) {
  const list = c.draft.slides || (c.draft.slides = []);
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Content'), h('h1', null, 'Hero ', h('em', null, 'pictures.')),
      h('p', null, 'The photos that fade in and out across the top of the home page, in this order. Choose what stays in view on a computer and on a phone. The hospital and books slide always comes last.')),
      h('a', { class: 'btn btn--ghost btn--sm', href: CONFIG.site, target: '_blank', rel: 'noopener' }, 'Open the home page ↗')),
    h('div', { class: 'card' },
      h('div', { class: 'subhead' }, h('h2', null, 'Slides'), h('button', { type: 'button', class: 'btn btn--gold btn--sm', onclick: () => heroDialog(c) }, '+ Add picture')),
      list.length ? h('div', { class: 'list' }, list.map((s, i) => {
        const p = String(s.image || '').replace(/^\//, '');
        return h('div', { class: 'item' },
          h('img', { class: 'wide', src: imageUrl(p), alt: '', loading: 'lazy', style: `object-position:${s.x ?? 50}% ${s.y ?? 14}%` }),
          h('div', { class: 'body' }, h('div', { class: 't' }, s.cap), h('div', { class: 's' }, `${s.label || 'Heritage'} · slide ${i + 1} of ${list.length}`)),
          h('div', { class: 'ctl' }, h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => heroDialog(c, i) }, 'Edit & position'),
            ...moveBtns(list, i), removeBtn(list, i, `"${s.cap}"`)));
      })) : h('p', { class: 'empty' }, 'No pictures. Add at least one.')));
}
const validateHero = (d) => ((d.slides || []).length ? '' : 'Keep at least one hero picture.');

/* ---------- Events ---------- */
function eventDialog(c, listKey, index) {
  const list = c.draft[listKey] || (c.draft[listKey] = []);
  const e = index === undefined ? {} : list[index];
  openDialog(index === undefined ? 'New event' : 'Edit event', [
    field('Event name', 'title', e.title, { required: true }),
    h('div', { class: 'two' }, field('Date', 'date', e.date, { type: 'date', hint: 'Shows as the date badge. Optional.' }), field('When (as written)', 'when', e.when, { hint: 'For example: Saturday, 7 pm' })),
    field('Place', 'place', e.place),
    field('Short description', 'blurb', e.blurb, { multiline: true }),
    h('div', { class: 'two' }, field('Link', 'href', e.href, { hint: 'A page such as events.html, or https://…' }), field('Link button text', 'cta', e.cta, { hint: 'For example: Register' })),
  ], (fd) => {
    const out = {};
    for (const k of ['title', 'date', 'when', 'place', 'blurb', 'href', 'cta']) { const v = String(fd.get(k) || '').trim(); if (v) out[k] = v; }
    if (!out.title) return 'Give the event a name.';
    if (out.href && !(isHttps(out.href) || /^[a-z0-9-]+\.html(#[\w-]+)?$/i.test(out.href))) return 'The link must start with https:// or be a page of this site, such as events.html.';
    if (index === undefined) list.push(out); else list[index] = out;
    changed();
    return '';
  });
}
function renderEvents(c) {
  const d = c.draft;
  const section = (key, title, empty, moveLabel, moveTo) => {
    const list = d[key] || (d[key] = []);
    return h('div', { class: 'card' },
      h('div', { class: 'subhead' }, h('h2', null, title), h('button', { type: 'button', class: 'btn btn--gold btn--sm', onclick: () => eventDialog(c, key) }, '+ Add event')),
      list.length ? h('div', { class: 'list' }, list.map((e, i) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(e.date || '');
        return h('div', { class: 'item' },
          m ? h('div', { class: 'badge' }, h('b', null, String(+m[3])), h('span', null, MONTHS[+m[2] - 1])) : h('div', { class: 'badge' }, h('span', null, 'No date')),
          h('div', { class: 'body' }, h('div', { class: 't' }, e.title), h('div', { class: 's' }, [e.when, e.place].filter(Boolean).join(' · ') || 'No time or place yet')),
          h('div', { class: 'ctl' },
            h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => eventDialog(c, key, i) }, 'Edit'),
            h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => { const [x] = list.splice(i, 1); (d[moveTo] || (d[moveTo] = [])).unshift(x); changed(); } }, moveLabel),
            ...moveBtns(list, i), removeBtn(list, i, `"${e.title}"`)));
      })) : h('p', { class: 'empty' }, empty));
  };
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Events'), h('h1', null, 'Events ', h('em', null, '& gatherings.')),
      h('p', null, 'Upcoming events show on the home page and the Events page. When an event is over, move it to Past events.'))),
    h('div', { class: 'stack' },
      section('upcoming', 'Upcoming events', 'No upcoming events. The website asks visitors to subscribe for news until you add one.', 'Move to past', 'recent'),
      section('recent', 'Past events', 'No past events listed.', 'Move to upcoming', 'upcoming')));
}

/* ---------- Chiefs & officers ---------- */
let peopleGroup = 'exec-chiefs';
function personDialog(c, index) {
  const list = c.draft[peopleGroup] || (c.draft[peopleGroup] = []);
  const p = index === undefined ? {} : list[index];
  let newPhoto = null;
  const currentPath = p.photo ? 'assets/img/people/' + baseName(p.photo) : '';
  const pos = { x: p.x ?? 50, y: p.y ?? 0 };
  let src = currentPath ? imageUrl(currentPath) : '';
  const frames = h('div', { class: 'pos-pair pos-person' });
  const sx = h('input', { type: 'range', min: 0, max: 100, value: pos.x, 'aria-label': 'Left to right' });
  const sy = h('input', { type: 'range', min: 0, max: 100, value: pos.y, 'aria-label': 'Up and down' });
  const refresh = () => frames.querySelectorAll('.pos-frame').forEach((f) => f.refresh());
  pos.onchange = () => { sx.value = pos.x; sy.value = pos.y; refresh(); };
  sx.addEventListener('input', () => { pos.x = +sx.value; refresh(); });
  sy.addEventListener('input', () => { pos.y = +sy.value; refresh(); });
  const makeFrames = () => frames.replaceChildren(
    h('div', null, positioner(src, pos, '9 / 10', 'Portrait'), h('span', { class: 'hint' }, 'Executive Team page')),
    h('div', { class: 'round' }, positioner(src, pos, '1 / 1', 'Round'), h('span', { class: 'hint' }, 'Register of Stools')));
  if (src) makeFrames(); else frames.append(h('p', { class: 'empty' }, 'Choose a portrait to position it.'));
  const file = h('input', { type: 'file', accept: 'image/*', id: 'f-photo' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { newPhoto = await preparePhoto(file.files[0], 1200); src = newPhoto.preview; pos.x = 50; pos.y = 0; pos.onchange(); makeFrames(); } catch (e) { toast(e.message, 'bad'); }
  });
  openDialog(index === undefined ? 'Add a person' : 'Edit ' + (p.name || 'person'), [
    field('Name', 'name', p.name, { required: true, placeholder: 'Nana …' }),
    field('Stool or office', 'title', p.title, { required: true, placeholder: 'For example: Akwamuhene' }),
    h('label', { for: 'f-photo' }, h('b', null, currentPath ? 'Replace the portrait' : 'Portrait'), file, h('span', { class: 'hint' }, 'A portrait taller than wide works best.')),
    frames,
    h('div', { class: 'two' }, h('label', null, h('b', null, 'Left ⟷ right'), sx), h('label', null, h('b', null, 'Up ↕ down'), sy)),
    h('p', { class: 'hint' }, 'Drag the portrait, or use the sliders, so the face sits where you want it in each frame.'),
    h('fieldset', { class: 'prof' }, h('legend', null, 'Profile (optional)'),
      field('About', 'bio', p.bio, { multiline: true, hint: 'A few sentences. Leave a blank line between paragraphs. Shown under "Profile" on the Executive Team page.' }),
      h('div', { class: 'two' }, field('Clan (Abusua)', 'clan', p.clan), field('Hometown', 'hometown', p.hometown)),
      field('Enstooled / in office since', 'since', p.since, { placeholder: 'For example: 2026' })),
  ], (fd) => {
    const name = String(fd.get('name') || '').trim();
    const title = String(fd.get('title') || '').trim();
    if (!name || !title) return 'Fill in the name and the stool or office.';
    if (!newPhoto && !p.photo) return 'Add a portrait.';
    const out = { name, title, photo: p.photo ? baseName(p.photo) : '' };
    if (newPhoto) {
      const fileName = `${slug(title + '-' + name)}-${Date.now().toString(36)}.jpg`;
      const path = 'assets/img/people/' + fileName;
      localPreviews.set(path, newPhoto.preview);
      c.uploads.push({ path, base64: newPhoto.base64 });
      out.photo = fileName;
    }
    for (const k of ['bio', 'clan', 'hometown', 'since']) { const v = String(fd.get(k) || '').trim(); if (v) out[k] = v; }
    if (out.bio && out.bio.length > 2000) return 'Keep the About text under 2,000 characters.';
    if (p.x !== undefined || pos.x !== 50 || pos.y !== 0) { out.x = pos.x; out.y = pos.y; }
    if (index === undefined) list.push(out); else list[index] = out;
    changed();
    return '';
  });
}
function renderPeople(c) {
  const d = c.draft;
  const list = d[peopleGroup] || (d[peopleGroup] = []);
  const label = (GROUPS.find(([k]) => k === peopleGroup) || [, ''])[1];
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Leadership'), h('h1', null, 'Chiefs ', h('em', null, '& officers.')),
      h('p', null, 'These lists fill the Executive Team, Council of Elders, Enstooled Royalty, Past Executives and Register of Stools pages. The order here is the order on the website.'))),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Group' }, GROUPS.map(([k, l]) =>
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(k === peopleGroup), onclick: () => { peopleGroup = k; c.render(); } }, l, h('span', { class: 'c' }, String((d[k] || []).length))))),
    h('div', { class: 'card' },
      h('div', { class: 'subhead' }, h('h2', null, label), h('button', { type: 'button', class: 'btn btn--gold btn--sm', onclick: () => personDialog(c) }, '+ Add person')),
      list.length ? h('div', { class: 'list' }, list.map((p, i) =>
        h('div', { class: 'item' },
          h('img', { class: 'face', src: imageUrl('assets/img/people/' + baseName(p.photo)), alt: '', loading: 'lazy', style: p.x !== undefined ? `object-position:${p.x}% ${p.y}%` : null }),
          h('div', { class: 'body' }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, p.title), (p.bio || p.clan || p.hometown || p.since) ? h('span', { class: 'pill ok', style: 'margin-top:6px' }, 'Profile added') : h('span', { class: 'hint' }, 'No profile yet')),
          h('div', { class: 'ctl' }, h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => personDialog(c, i) }, p.bio || p.clan || p.hometown || p.since ? 'Edit' : 'Edit / add profile'),
            ...moveBtns(list, i), removeBtn(list, i, p.name))))) : h('p', { class: 'empty' }, 'Nobody in this group yet.')));
}

/* ---------- Member businesses ---------- */
const BIZ_KEYS = ['name', 'category', 'owner', 'blurb', 'phone', 'email', 'website', 'address'];
const bizImage = (b) => 'assets/img/businesses/' + baseName(b.image);
function bizDialog(c, index) {
  const list = c.draft.businesses || (c.draft.businesses = []);
  const b = index === undefined ? {} : list[index];
  let newPhoto = null;
  const file = h('input', { type: 'file', accept: 'image/*', id: 'f-image' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { newPhoto = await preparePhoto(file.files[0], 1200); } catch (e) { newPhoto = null; toast(e.message, 'bad'); }
  });
  openDialog(index === undefined ? 'Add a business' : 'Edit ' + (b.name || 'business'), [
    field('Business name', 'name', b.name, { required: true }),
    h('div', { class: 'two' }, field('Type of business', 'category', b.category, { placeholder: 'For example: Catering' }), field('Owner', 'owner', b.owner)),
    field('What they offer', 'blurb', b.blurb, { multiline: true }),
    h('div', { class: 'two' }, field('Phone', 'phone', b.phone, { type: 'tel' }), field('Email', 'email', b.email, { type: 'email' })),
    field('Website', 'website', b.website, { hint: 'Must start with https://' }),
    field('Address or area served', 'address', b.address),
    h('label', { for: 'f-image' }, h('b', null, b.image ? 'Replace the photo or logo' : 'Photo or logo (optional)'), file, h('span', { class: 'hint' }, 'A wide picture works best.')),
    h('p', { class: 'hint' }, 'Only publish details the owner has agreed to show.'),
  ], (fd) => {
    const out = {};
    for (const k of BIZ_KEYS) { const v = String(fd.get(k) || '').trim(); if (v) out[k] = v; }
    if (!out.name) return 'Give the business a name.';
    if (out.website && !isHttps(out.website)) return 'The website must start with https://';
    if (b.image) out.image = b.image;
    if (newPhoto) {
      out.image = `${slug(out.name)}-${Date.now().toString(36)}.jpg`;
      localPreviews.set(bizImage(out), newPhoto.preview);
      c.uploads.push({ path: bizImage(out), base64: newPhoto.base64 });
    }
    if (index === undefined) list.push(out); else list[index] = out;
    changed();
    return '';
  });
}
function renderBusiness(c) {
  const list = c.draft.businesses || (c.draft.businesses = []);
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Community'), h('h1', null, 'Member ', h('em', null, 'businesses.')),
      h('p', null, 'These fill the Business page of the website, in this order. Listing requests arrive by email.'))),
    h('div', { class: 'card' },
      h('div', { class: 'subhead' }, h('h2', null, 'Businesses'), h('button', { type: 'button', class: 'btn btn--gold btn--sm', onclick: () => bizDialog(c) }, '+ Add business')),
      list.length ? h('div', { class: 'list' }, list.map((b, i) =>
        h('div', { class: 'item' },
          b.image ? h('img', { class: 'face', src: imageUrl(bizImage(b)), alt: '', loading: 'lazy' }) : null,
          h('div', { class: 'body' }, h('div', { class: 't' }, b.name), h('div', { class: 's' }, [b.category, b.owner].filter(Boolean).join(' · ') || 'No details yet')),
          h('div', { class: 'ctl' }, h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => bizDialog(c, i) }, 'Edit'),
            ...moveBtns(list, i), removeBtn(list, i, `"${b.name}"`))))) : h('p', { class: 'empty' }, 'No businesses listed yet. The website invites members to send theirs.')));
}

/* ---------- Settings ---------- */
const SETTING_FIELDS = [
  ['donate_url', 'Donation link', 'url', 'The web address of AACM\'s donation page (Zeffy, PayPal, Stripe…). Must start with https://. Leave empty and the Donate page says online giving opens soon.'],
  ['mailchimp_action', 'Newsletter form address (Mailchimp)', 'url', 'The "action" address from a Mailchimp signup form. Must start with https://. Leave empty and the forms open the visitor\'s email app.'],
  ['analytics_token', 'Visitor counting token (Cloudflare Web Analytics)', 'text', 'The 32-character token from Cloudflare Web Analytics. Leave empty to count no visits. No cookies are used.'],
  ['phone', 'Phone', 'tel', 'For example: (224) 334-6661'],
  ['email', 'Email', 'email', ''],
  ['address', 'Address', 'text', ''],
  ['facebook_url', 'Facebook page', 'url', ''],
  ['youtube_url', 'YouTube channel', 'url', ''],
];
function renderSettings(c) {
  const d = c.draft;
  const input = ([k, l, type, hint]) => {
    const el = h('input', { type, id: 's-' + k, value: d[k] || '' });
    el.addEventListener('input', () => { d[k] = el.value.trim(); refreshSaveBar(); });
    return h('label', { for: 's-' + k }, h('b', null, l), el, hint ? h('span', { class: 'hint' }, hint) : null);
  };
  const [donate, mail, analytics, ...contact] = SETTING_FIELDS;
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Settings'), h('h1', null, 'Site ', h('em', null, 'settings.')),
      h('p', null, 'These appear in the footer, on the Contact and Donate pages, and in every newsletter form.'))),
    h('div', { class: 'card form' },
      h('fieldset', null, h('legend', null, 'Giving & newsletter'), input(donate), input(mail), input(analytics)),
      h('fieldset', null, h('legend', null, 'Contact & social'), h('div', { class: 'two' }, input(contact[0]), input(contact[1])), input(contact[2]), h('div', { class: 'two' }, input(contact[3]), input(contact[4])))));
}
function validateSettings(d) {
  for (const k of ['donate_url', 'mailchimp_action', 'facebook_url', 'youtube_url']) {
    if (d[k] && !isHttps(d[k])) return `${SETTING_FIELDS.find((f) => f[0] === k)[1]} must start with https://`;
  }
  if (d.analytics_token && !/^[a-f0-9]{32}$/.test(d.analytics_token)) return 'The visitor counting token should be 32 letters and numbers, copied from Cloudflare.';
  if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return 'The email address does not look right.';
  if (d.phone && ![10, 11].includes(d.phone.replace(/\D/g, '').length)) return 'The phone number needs 10 digits.';
  return '';
}

/* ---------- routing ---------- */
const VIEWS = {
  home: () => viewHome(),
  publishing: () => viewPublishing(),
  activity: () => viewActivity(),
  communications: () => viewCommunications(),
  donations: () => viewDonations(),
  analytics: () => viewAnalytics(),
  hero: () => openSection('hero pictures', FILES.hero, renderHero).then(() => { if (current) current.validate = validateHero; }),
  gallery: () => openSection('gallery photos', FILES.gallery, renderGallery).then(() => { if (current) current.validate = validateGallery; }),
  events: () => openSection('events', FILES.events, renderEvents),
  people: () => openSection('chiefs and officers', FILES.people, renderPeople),
  business: () => openSection('businesses', FILES.business, renderBusiness),
  settings: () => openSection('site settings', FILES.settings, renderSettings).then(() => { if (current) current.validate = validateSettings; }),
};
let lastHash = '';
function route() {
  if (!user) return;
  const key = (location.hash || '#home').slice(1);
  if (dirty() && key !== lastHash && !window.confirm('You have changes that are not published. Leave them?')) {
    history.replaceState(null, '', '#' + lastHash);
    return;
  }
  const view = VIEWS[key] ? key : 'home';
  lastHash = view;
  document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  VIEWS[view]();
  $('#main').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
$('#signout').addEventListener('click', () => { location.href = DEMO ? '../index.html' : '/cdn-cgi/access/logout'; });
$('#publish').addEventListener('click', publish);
$('#discard').addEventListener('click', () => { if (window.confirm('Discard your unpublished changes?')) discard(); });
start();
