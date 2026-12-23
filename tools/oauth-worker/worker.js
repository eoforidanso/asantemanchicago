// AACM admin gateway (a Cloudflare Worker, free plan).
//
// Admins open this Worker's address. Cloudflare Access asks for their email and sends a 6-digit code;
// only addresses on the Access list get through. The Worker then:
//   - serves the admin dashboard (it fetches admin/index.html, admin.css, admin.js and site images
//     from the live website, so the dashboard is still edited in the website's repository), and
//   - publishes changes to the website's GitHub repository with one stored key, recording the
//     admin's name (never their email, the repository is public). Only the listed data files and new .jpg photos can be written.
//
// Settings (Cloudflare > this Worker > Settings > Variables and Secrets):
//   GITHUB_TOKEN        Secret. A fine-grained GitHub token for eoforidanso/asantemanchicago only,
//                       with Contents: Read and write, and Actions: Read.
//   ACCESS_TEAM_DOMAIN  Text. Your Zero Trust team domain, for example aacm.cloudflareaccess.com
//   ACCESS_AUD          Text. The Access application's "Application Audience (AUD) Tag".
//   ADMIN_NAMES         Secret, optional. Names shown on publishes: email=Name; email=Name

const SITE = 'https://chicagoasanteman.org';
const REPO = 'eoforidanso/asantemanchicago';
const BRANCH = 'main';
const DATA_FILES = new Set([
  'src/data/gallery-uploads.json',
  'src/data/events.json',
  'src/data/leadership.json',
  'src/data/settings.json',
  'src/data/hero.json',
  'src/data/businesses.json',
]);
const PHOTO_PATH = /^assets\/img\/(gallery\/uploads|hero\/uploads|people|businesses)\/[a-z0-9][a-z0-9-]{0,80}\.jpg$/;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const UNNAMED = 'AACM admin'; // shown when a sign-in carries no name
const PUBLIC_EMAIL = 'info@chicagoasanteman.org'; // GitHub requires an address on every change

/* ---------- responses ---------- */
const SECURITY = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY },
  });
}
const fail = (status, message) => json({ error: message }, status);

/* ---------- Cloudflare Access: check the signed token on every API call ---------- */
const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
let certCache = { at: 0, keys: [] };

async function accessKeys(env) {
  if (Date.now() - certCache.at < 10 * 60 * 1000 && certCache.keys.length) return certCache.keys;
  const res = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  const body = await res.json();
  certCache = { at: Date.now(), keys: body.keys || [] };
  return certCache.keys;
}

async function adminEmail(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const jwt = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try { header = b64urlJson(parts[0]); payload = b64urlJson(parts[1]); } catch (e) { return null; }
  const jwk = (await accessKeys(env)).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  return typeof payload.email === 'string' && payload.email.includes('@') ? payload.email.toLowerCase() : null;
}

/* The repository is public, so publishes carry a display name, never the email: first the ADMIN_NAMES
   setting, then the name from the sign-in, then a plain "AACM admin". */
const cleanName = (v) => (typeof v !== 'string' || v.includes('@') ? ''
  : v.replace(/[^\p{L}\p{M}\p{N} .'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60));
function listedName(env, email) {
  for (const entry of String(env.ADMIN_NAMES || '').split(/[;\n]/)) {
    const at = entry.indexOf('=');
    if (at > 0 && entry.slice(0, at).trim().toLowerCase() === email) return cleanName(entry.slice(at + 1));
  }
  return '';
}
async function adminName(request, env, email) {
  const listed = listedName(env, email);
  if (listed) return listed;
  try {
    const jwt = request.headers.get('Cf-Access-Jwt-Assertion') || '';
    const res = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/get-identity`, { headers: { Cookie: `CF_Authorization=${jwt}` } });
    if (!res.ok) return UNNAMED;
    const { name } = await res.json();
    return cleanName(name) || UNNAMED;
  } catch (e) { return UNNAMED; }
}

/* ---------- GitHub ---------- */
async function gh(env, path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + env.GITHUB_TOKEN,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'aacm-admin-gateway',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.message || `GitHub answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
const contents = (env, path) => gh(env, `/repos/${REPO}/contents/${path}?ref=${BRANCH}`);

function decodeBase64(b64) {
  try { return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch (e) { return null; }
}

async function commit(env, name, body) {
  const files = Array.isArray(body.files) ? body.files : [];
  if (!files.length || files.length > 30) return fail(400, 'Nothing to publish.');
  for (const f of files) {
    if (typeof f.path !== 'string' || typeof f.base64 !== 'string') return fail(400, 'A file was missing its contents.');
    const bytes = decodeBase64(f.base64);
    if (!bytes) return fail(400, `${f.path} could not be read.`);
    if (DATA_FILES.has(f.path)) {
      try { JSON.parse(new TextDecoder().decode(bytes)); } catch (e) { return fail(400, `${f.path} is not valid.`); }
    } else if (PHOTO_PATH.test(f.path)) {
      if (bytes.length > MAX_PHOTO_BYTES) return fail(400, 'A photo is too large.');
      if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) return fail(400, 'Photos must be JPEG.');
    } else {
      return fail(403, `The dashboard may not change ${f.path}.`);
    }
  }
  // Refuse if someone else published the same data file since this admin opened it.
  for (const [path, sha] of Object.entries(body.expect || {})) {
    if (!DATA_FILES.has(path)) continue;
    const now = await contents(env, path);
    if (now.sha !== sha) return fail(409, 'Someone else published this section a moment ago. Discard your changes to see theirs, then try again.');
  }
  const ref = await gh(env, `/repos/${REPO}/git/ref/heads/${BRANCH}`);
  const head = ref.object.sha;
  const parent = await gh(env, `/repos/${REPO}/git/commits/${head}`);
  const tree = [];
  for (const f of files) {
    const blob = await gh(env, `/repos/${REPO}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: f.base64, encoding: 'base64' }) });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const t = await gh(env, `/repos/${REPO}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
  const what = String(body.section || 'the website').replace(/[^\w &-]/g, '').slice(0, 40);
  const c = await gh(env, `/repos/${REPO}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: `Admin (${name}): update ${what}`,
      tree: t.sha,
      parents: [head],
      author: { name, email: PUBLIC_EMAIL, date: new Date().toISOString() },
    }),
  });
  await gh(env, `/repos/${REPO}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
  return json({ ok: true });
}

async function api(request, env, url) {
  const email = await adminEmail(request, env);
  if (!email) return fail(401, 'Your sign-in has expired. Reload the page to sign in again.');
  if (!env.GITHUB_TOKEN) return fail(500, 'The dashboard has no GitHub key yet. The site owner needs to finish the setup.');

  if (request.method === 'POST') {
    // Only the dashboard on this address may publish.
    if (request.headers.get('Origin') !== url.origin || request.headers.get('X-AACM-Admin') !== '1') return fail(403, 'Refused.');
  }
  try {
    if (url.pathname === '/api/me' && request.method === 'GET') return json({ email, name: await adminName(request, env, email) });
    if (url.pathname === '/api/file' && request.method === 'GET') {
      const path = url.searchParams.get('path') || '';
      if (!DATA_FILES.has(path)) return fail(403, 'Not allowed.');
      const r = await contents(env, path);
      return json({ content: r.content, sha: r.sha });
    }
    if (url.pathname === '/api/last-build' && request.method === 'GET') {
      const r = await gh(env, `/repos/${REPO}/actions/workflows/build.yml/runs?per_page=1`);
      const run = r.workflow_runs && r.workflow_runs[0];
      return json(run ? { status: run.status, conclusion: run.conclusion, updated_at: run.updated_at, html_url: run.html_url } : null);
    }
    if (url.pathname === '/api/commit' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body) return fail(400, 'Nothing to publish.');
      return await commit(env, await adminName(request, env, email), body);
    }
    return fail(404, 'Not found.');
  } catch (e) {
    return fail(502, 'GitHub refused the change: ' + e.message);
  }
}

/* ---------- the dashboard's files, fetched from the live website ---------- */
async function asset(url) {
  let upstream;
  if (url.pathname === '/' || url.pathname === '/index.html') upstream = `${SITE}/admin/index.html`;
  else if (url.pathname === '/admin.css' || url.pathname === '/admin.js') upstream = `${SITE}/admin${url.pathname}`;
  else if (url.pathname.startsWith('/assets/img/')) upstream = SITE + url.pathname;
  else return new Response('Not found', { status: 404 });
  const res = await fetch(upstream, { cf: { cacheTtl: 60 } });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY)) headers.set(k, v);
  if (upstream.endsWith('.html')) headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return api(request, env, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    return asset(url);
  },
};
