/* AACM admin dashboard.
   Admins sign in with GitHub (through the sign-in gateway in tools/oauth-worker). Each Publish makes
   one commit to the site's repository; the "Build site" GitHub Action then rebuilds the pages.
   Open /admin/?demo on 127.0.0.1 or localhost to try it with nothing published. */
'use strict';

const CONFIG = {
  repo: 'eoforidanso/asantemanchicago',
  branch: 'main',
  // The sign-in gateway's address, for example https://aacm-admin-sign-in.yourname.workers.dev
  authUrl: 'https://aacm-admin-sign-in.eoforid.workers.dev',
  site: 'https://chicagoasanteman.org',
};

const FILES = {
  gallery: 'src/data/gallery-uploads.json',
  events: 'src/data/events.json',
  people: 'src/data/leadership.json',
  settings: 'src/data/settings.json',
};
const GROUPS = [
  ['exec-stool', 'The Stool'], ['exec-chiefs', 'Chiefs'], ['exec-queens', 'Queen mothers'],
  ['exec-officers', 'Officers'], ['exec-hospitality', 'Hospitality'], ['elders', 'Council of Elders'],
  ['royalty', 'Enstooled royalty'], ['former', 'Past executives'],
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEMO = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && new URLSearchParams(location.search).has('demo');
const TOKEN_KEY = 'aacm-admin-token';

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
const sessionGet = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
const sessionSet = (k, v) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } };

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

/* ---------- storage: GitHub, or memory in demo mode ---------- */
let token = sessionGet(TOKEN_KEY);
let user = null;

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.message || `GitHub answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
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
    const r = await gh(`/repos/${CONFIG.repo}/contents/${path}?ref=${CONFIG.branch}`);
    return { data: JSON.parse(b64decode(r.content)), sha: r.sha };
  },
  async sha(path) {
    if (DEMO) return demoFiles.get(path).sha;
    return (await gh(`/repos/${CONFIG.repo}/contents/${path}?ref=${CONFIG.branch}`)).sha;
  },
  /* files: [{path, base64}] all in one commit */
  async commit(files, message) {
    if (DEMO) {
      for (const f of files) {
        if (f.path.endsWith('.json')) demoFiles.set(f.path, { data: JSON.parse(b64decode(f.base64)), sha: 'demo-' + Date.now() });
      }
      console.info('[demo] would commit:', message, files.map((f) => f.path));
      return;
    }
    const ref = await gh(`/repos/${CONFIG.repo}/git/ref/heads/${CONFIG.branch}`);
    const head = ref.object.sha;
    const commit = await gh(`/repos/${CONFIG.repo}/git/commits/${head}`);
    const tree = [];
    for (const f of files) {
      const blob = await gh(`/repos/${CONFIG.repo}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.base64, encoding: 'base64' }) });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const t = await gh(`/repos/${CONFIG.repo}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree }) });
    const c = await gh(`/repos/${CONFIG.repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [head] }) });
    await gh(`/repos/${CONFIG.repo}/git/refs/heads/${CONFIG.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
  },
  async lastBuild() {
    if (DEMO) return { status: 'completed', conclusion: 'success', updated_at: new Date().toISOString(), html_url: '#' };
    const r = await gh(`/repos/${CONFIG.repo}/actions/workflows/build.yml/runs?per_page=1`);
    return r.workflow_runs[0] || null;
  },
};

/* ---------- sign-in ---------- */
function signIn() {
  const msg = $('#gate-msg');
  if (!CONFIG.authUrl) { msg.textContent = 'Sign-in is not set up yet. The site owner needs to finish docs/admin-setup.md.'; return; }
  const authOrigin = new URL(CONFIG.authUrl).origin;
  const popup = window.open(`${CONFIG.authUrl}/auth?provider=github&site_id=${encodeURIComponent(location.hostname)}&scope=public_repo`,
    'aacm-signin', 'width=600,height=720');
  if (!popup) { msg.textContent = 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'; return; }
  msg.textContent = 'Finish signing in in the GitHub window…';
  const receive = (e) => {
    if (e.origin !== authOrigin || typeof e.data !== 'string') return;
    if (e.data === 'authorizing:github') { e.source.postMessage('authorizing:github', e.origin); return; }
    const m = e.data.match(/^authorization:github:(success|error):(.*)$/s);
    if (!m) return;
    window.removeEventListener('message', receive);
    let body = {};
    try { body = JSON.parse(m[2]); } catch (err) { /* ignore */ }
    if (m[1] === 'success' && body.token) { token = body.token; sessionSet(TOKEN_KEY, token); start(); }
    else msg.textContent = body.message || 'Sign-in did not finish. Try again.';
  };
  window.addEventListener('message', receive);
}

function signOut() {
  token = null; user = null; sessionSet(TOKEN_KEY, null);
  location.hash = '';
  showGate('You are signed out.');
}

function showGate(message) {
  $('#app').hidden = true;
  $('#savebar').hidden = true;
  $('#gate').hidden = false;
  $('#gate-msg').textContent = message || '';
}

async function start() {
  if (DEMO) {
    user = { login: 'demo', name: 'Demo admin', avatar_url: '../assets/img/crest-mark.png' };
    $('#demo-banner').hidden = false;
  } else {
    if (!token) { showGate(); return; }
    try {
      user = await gh('/user');
      const repo = await gh(`/repos/${CONFIG.repo}`);
      if (!repo.permissions || !repo.permissions.push) {
        token = null; sessionSet(TOKEN_KEY, null);
        showGate(`${user.login} is not on the AACM admin list yet. Ask the site owner to add you.`);
        return;
      }
    } catch (e) {
      token = null; sessionSet(TOKEN_KEY, null);
      showGate(e.status === 401 ? 'Your sign-in has expired. Sign in again.' : 'Could not reach GitHub. Check your connection and try again.');
      return;
    }
  }
  $('#gate').hidden = true;
  $('#app').hidden = false;
  $('#who-img').src = user.avatar_url;
  $('#who-name').textContent = user.name || user.login;
  route();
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
    const now = await store.sha(current.path);
    if (now !== current.sha) {
      toast('Someone else published this section a moment ago. Discard your changes to see theirs, then try again.', 'bad');
      return;
    }
    const json = JSON.stringify(current.draft, null, 2) + '\n';
    const who = user.login;
    await store.commit([...current.uploads, { path: current.path, base64: b64encode(json) }],
      `Admin (${who}): update ${current.key}`);
    current.saved = clone(current.draft);
    current.uploads = [];
    current.sha = await store.sha(current.path);
    refreshSaveBar();
    current.render();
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

/* ---------- Overview ---------- */
async function viewHome() {
  current = null; refreshSaveBar();
  const view = $('#view');
  const first = (user.name || user.login).split(' ')[0];
  const tiles = h('div', { class: 'tiles' });
  const build = h('div', { class: 'status' }, h('span', { class: 'muted' }, 'Checking…'));
  view.replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Overview'), h('h1', null, 'Akwaaba, ', h('em', null, first + '.')),
      h('p', null, 'Everything you change here goes on chicagoasanteman.org when you press Publish.'))),
    h('div', { class: 'stack' },
      tiles,
      h('div', { class: 'card' }, h('h2', null, 'Quick actions'), h('p', { class: 'muted' }, 'The things admins do most.'),
        h('div', { class: 'actions' },
          h('a', { class: 'action', href: '#gallery' }, h('b', null, 'Add photos'), h('span', null, 'Upload to the Gallery page.')),
          h('a', { class: 'action', href: '#events' }, h('b', null, 'Add an event'), h('span', null, 'Shows on the home and Events pages.')),
          h('a', { class: 'action', href: '#people' }, h('b', null, 'Update chiefs & officers'), h('span', null, 'Names, stools and portraits.')),
          h('a', { class: 'action', href: '#settings' }, h('b', null, 'Donation & contact'), h('span', null, 'Donate link, newsletter, phone.')))),
      h('div', { class: 'card' }, h('h2', null, 'Latest website update'), h('p', { class: 'muted' }, 'Each Publish rebuilds the website. This shows how the last rebuild went.'), build)));

  const tile = (n, label, href, small) => h('a', { class: 'tile', href }, h('span', { class: 'n' + (small ? ' small' : '') }, String(n)), h('span', { class: 'l' }, label));
  try {
    const [g, ev, ppl, st] = await Promise.all([FILES.gallery, FILES.events, FILES.people, FILES.settings].map((p) => store.read(p)));
    const roster = GROUPS.filter(([k]) => k !== 'former').reduce((s, [k]) => s + (ppl.data[k] || []).length, 0);
    tiles.replaceChildren(
      tile((g.data.photos || []).length, 'Photos added here', '#gallery'),
      tile((ev.data.upcoming || []).length, 'Upcoming events', '#events'),
      tile(roster, 'People on the roster', '#people'),
      tile(st.data.donate_url ? 'On' : 'Not set', 'Online donations', '#settings', true));
  } catch (e) {
    tiles.replaceChildren(h('p', { class: 'muted', style: 'padding:18px;margin:0' }, 'Figures could not be loaded: ' + e.message));
  }
  try {
    const run = await store.lastBuild();
    if (!run) { build.replaceChildren(h('span', { class: 'muted' }, 'No updates yet.')); return; }
    const when = new Date(run.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const [cls, label] = run.status !== 'completed' ? ['warn run', 'Updating now'] : run.conclusion === 'success' ? ['ok', 'Live'] : ['bad', 'Update failed'];
    build.replaceChildren(...[h('span', { class: 'pill ' + cls }, label), h('span', { class: 'muted' }, when),
      run.html_url && run.html_url !== '#' ? h('a', { href: run.html_url, target: '_blank', rel: 'noopener' }, 'Details on GitHub ↗') : null].filter(Boolean));
  } catch (e) {
    build.replaceChildren(h('span', { class: 'muted' }, 'Could not check: ' + e.message));
  }
}

/* ---------- Gallery ---------- */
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
      return h('div', { class: 'photo' + (newPaths.has(path) ? ' new' : '') },
        h('img', { src: imageUrl(path), alt: p.alt || '', loading: 'lazy' }),
        newPaths.has(path) ? h('span', { class: 'tag' }, 'New, not yet published') : null,
        alt,
        h('div', { class: 'row' }, h('span', { class: 'grow hint' }, `Photo ${i + 1} of ${photos.length}`), ...moveBtns(photos, i), removeBtn(photos, i, 'this photo')));
    }))
    : h('p', { class: 'empty' }, 'No photos added here yet. The Gallery page still shows its original photos.');

  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Gallery'), h('h1', null, 'Gallery ', h('em', null, 'photos.')),
      h('p', null, 'Photos added here appear first on the Gallery page, in this order. The photos already on the page stay below them.')),
      h('a', { class: 'btn btn--ghost btn--sm', href: CONFIG.site + '/media.html', target: '_blank', rel: 'noopener' }, 'Open the Gallery page ↗')),
    h('div', { class: 'stack' }, drop, grid));
}
const validateGallery = (d) => ((d.photos || []).some((p) => !String(p.alt || '').trim()) ? 'Describe every photo before publishing (the "What the photo shows" box).' : '');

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
  const img = h('img', { src: currentPath ? imageUrl(currentPath) : '../assets/img/crest-mark.png', alt: '' });
  const file = h('input', { type: 'file', accept: 'image/*', id: 'f-photo' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { newPhoto = await preparePhoto(file.files[0], 1200); img.src = newPhoto.preview; } catch (e) { toast(e.message, 'bad'); }
  });
  openDialog(index === undefined ? 'Add a person' : 'Edit ' + (p.name || 'person'), [
    field('Name', 'name', p.name, { required: true, placeholder: 'Nana …' }),
    field('Stool or office', 'title', p.title, { required: true, placeholder: 'For example: Akwamuhene' }),
    h('div', { class: 'pic' }, img, h('label', { for: 'f-photo' }, h('b', null, currentPath ? 'Replace the portrait' : 'Portrait'), file,
      h('span', { class: 'hint' }, 'A portrait taller than wide works best.'))),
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
          h('img', { class: 'face', src: imageUrl('assets/img/people/' + baseName(p.photo)), alt: '', loading: 'lazy' }),
          h('div', { class: 'body' }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, p.title)),
          h('div', { class: 'ctl' }, h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => personDialog(c, i) }, 'Edit'),
            ...moveBtns(list, i), removeBtn(list, i, p.name))))) : h('p', { class: 'empty' }, 'Nobody in this group yet.')));
}

/* ---------- Settings ---------- */
const SETTING_FIELDS = [
  ['donate_url', 'Donation link', 'url', 'The web address of AACM\'s donation page (Zeffy, PayPal, Stripe…). Must start with https://. Leave empty and the Donate page says online giving opens soon.'],
  ['mailchimp_action', 'Newsletter form address (Mailchimp)', 'url', 'The "action" address from a Mailchimp signup form. Must start with https://. Leave empty and the forms open the visitor\'s email app.'],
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
  const [donate, mail, ...contact] = SETTING_FIELDS;
  $('#view').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('p', { class: 'eyebrow' }, 'Settings'), h('h1', null, 'Site ', h('em', null, 'settings.')),
      h('p', null, 'These appear in the footer, on the Contact and Donate pages, and in every newsletter form.'))),
    h('div', { class: 'card form' },
      h('fieldset', null, h('legend', null, 'Giving & newsletter'), input(donate), input(mail)),
      h('fieldset', null, h('legend', null, 'Contact & social'), h('div', { class: 'two' }, input(contact[0]), input(contact[1])), input(contact[2]), h('div', { class: 'two' }, input(contact[3]), input(contact[4])))));
}
function validateSettings(d) {
  for (const k of ['donate_url', 'mailchimp_action', 'facebook_url', 'youtube_url']) {
    if (d[k] && !isHttps(d[k])) return `${SETTING_FIELDS.find((f) => f[0] === k)[1]} must start with https://`;
  }
  if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) return 'The email address does not look right.';
  if (d.phone && ![10, 11].includes(d.phone.replace(/\D/g, '').length)) return 'The phone number needs 10 digits.';
  return '';
}

/* ---------- routing ---------- */
const VIEWS = {
  home: () => viewHome(),
  gallery: () => openSection('gallery photos', FILES.gallery, renderGallery).then(() => { if (current) current.validate = validateGallery; }),
  events: () => openSection('events', FILES.events, renderEvents),
  people: () => openSection('chiefs and officers', FILES.people, renderPeople),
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
$('#signin').addEventListener('click', signIn);
$('#signout').addEventListener('click', signOut);
$('#publish').addEventListener('click', publish);
$('#discard').addEventListener('click', () => { if (window.confirm('Discard your unpublished changes?')) discard(); });
start();
