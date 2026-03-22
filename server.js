/**
 * Panel Domowy - Dashboard Server
 * Node.js HTTP server with reverse proxy to n8n, Panel API, and static file serving.
 * Only uses built-in modules: http, https, fs, path, url
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Wrażliwe dane — wczytaj z config.js (patrz config.example.js, plik w .gitignore)
let _cfg = {};
try { _cfg = require('./config'); } catch (_) {}

const PORT = 8080;
const M3U_FILE = (_cfg.M3U_FILE) || 'C:\\AI\\M3U\\rpl.m3u';
const N8N_HOST = 'localhost';
const N8N_PORT = 5678;
const COMFY_HOST = 'localhost';
const COMFY_PORT = 8188;        // oficjalny ComfyUI AI engine
const COMFY_PANEL_PORT = 8001;  // Twój custom panel (serwer_comfy.py)
const COMFY_PANEL_DIR = 'C:\\AI\\Mobile_ComfyUI';
const COMFY_AI_DIR = 'C:\\AI\\New_Comfy';
const COMFY_AI_BAT = 'run_nvidia_gpu \u2014 NEW.bat';
const PYTHON_EXE = 'C:\\AI\\New_Comfy\\python_embeded\\python.exe';
const HA_BASE = 'http://192.168.1.92:8123';
const COMFY_USERS_FILE = 'C:\\AI\\Mobile_ComfyUI\\users.json';

let comfyProcess = null;
const HA_TOKEN = _cfg.HA_TOKEN || process.env.HA_TOKEN || '';
const STATIC_DIR   = path.join('C:', 'AI', 'panel', 'public');
const SKLEP_DIR    = path.join('C:', 'AI', 'Bartnik Bartek');
const EVENTS_FILE  = path.join(SKLEP_DIR, 'events.json');
// Klucz do zapisu wydarzeń — musi być identyczny w index.html (EVENTS_SECRET)
const EVENTS_SECRET = _cfg.EVENTS_SECRET || 'bartnik-events-2025';
const FORMS_CONFIG_FILE  = path.join('C:', 'AI', 'panel', 'forms_config.json');
const PRODUCTS_FILE      = path.join(SKLEP_DIR, 'products.json');
const ADMIN_HASH_FILE    = path.join(SKLEP_DIR, 'admin_hash.json');
// SHA-256("admin") — same builtin as in index.html
const ADMIN_HASH_BUILTIN = '8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918';

function loadFormsConfig() {
  try { return JSON.parse(fs.readFileSync(FORMS_CONFIG_FILE, 'utf8')); }
  catch (_) { return { recipient: '' }; }
}
function saveFormsConfig(cfg) {
  fs.writeFileSync(FORMS_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}
function loadBartnikHash() {
  try { const d = JSON.parse(fs.readFileSync(ADMIN_HASH_FILE, 'utf8')); return d.hash || ADMIN_HASH_BUILTIN; }
  catch (_) { return ADMIN_HASH_BUILTIN; }
}
function saveBartnikHash(hash) {
  fs.writeFileSync(ADMIN_HASH_FILE, JSON.stringify({ hash }), 'utf8');
}

// ─── Auth / Sessions ──────────────────────────────────────────────────────────
const SESSION_DURATION_MS = 7 * 24 * 3600 * 1000; // 7 days
const SESSIONS_FILE = path.join('C:', 'AI', 'panel', 'sessions.json');
const sessions = new Map(); // token → { expires }

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function saveSessions() {
  try {
    const now = Date.now();
    const obj = {};
    for (const [token, sess] of sessions) {
      if (sess.expires > now) obj[token] = sess;
    }
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(obj), 'utf8');
  } catch (_) {}
}

function loadSessions() {
  try {
    const obj = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    const now = Date.now();
    for (const [token, sess] of Object.entries(obj)) {
      if (sess.expires > now) sessions.set(token, sess);
    }
  } catch (_) {}
}
loadSessions();

function loadAdminHash() {
  try {
    const users = JSON.parse(fs.readFileSync(COMFY_USERS_FILE, 'utf8'));
    const admin = Object.values(users).find(u => u.role === 'admin');
    return admin ? admin.password_hash : null;
  } catch (_) { return null; }
}

function checkSession(req) {
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)panel_session=([^;]+)/);
  if (!match) return false;
  const sess = sessions.get(match[1]);
  if (!sess || sess.expires < Date.now()) { sessions.delete(match[1]); return false; }
  return true;
}

function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { expires: Date.now() + SESSION_DURATION_MS });
  saveSessions();
  return token;
}

function parseCookieMaxAge(ms) { return Math.floor(ms / 1000); }

// ─── n8n Auto-Login ───────────────────────────────────────────────────────────
const N8N_CONFIG_FILE = path.join('C:', 'AI', 'panel', 'n8n_config.json');
let n8nAuthToken = null;
let n8nAuthExpires = 0;

function loadN8nConfig() {
  try { return JSON.parse(fs.readFileSync(N8N_CONFIG_FILE, 'utf8')); } catch (_) { return null; }
}

async function n8nAutoLogin() {
  const cfg = loadN8nConfig();
  if (!cfg || !cfg.email || !cfg.password) return null;
  return new Promise((resolve) => {
    const body = JSON.stringify({ emailOrLdapLoginId: cfg.email, password: cfg.password });
    const req = http.request({ hostname: N8N_HOST, port: N8N_PORT, path: '/rest/login', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        let raw = '';
        res.on('data', c => raw += c);
        res.on('end', () => {
          const setCookie = res.headers['set-cookie'] || [];
          const authCookie = setCookie.find(c => c.startsWith('n8n-auth='));
          if (authCookie) {
            const token = authCookie.split(';')[0].split('=').slice(1).join('=');
            const maxAge = parseInt((authCookie.match(/Max-Age=(\d+)/i) || [])[1] || '604800', 10);
            n8nAuthToken = token;
            n8nAuthExpires = Date.now() + maxAge * 1000 - 60000;
            console.log('[n8n] Auto-logged in, token valid for', Math.round(maxAge/3600), 'h');
            resolve(token);
          } else { resolve(null); }
        });
      });
    req.on('error', () => resolve(null));
    req.write(body);
    req.end();
  });
}

async function getN8nToken() {
  if (n8nAuthToken && n8nAuthExpires > Date.now()) return n8nAuthToken;
  return n8nAutoLogin();
}

const PUBLIC_PATHS = new Set(['/login', '/logout', '/favicon.ico']);

function isPublicPath(p) {
  return PUBLIC_PATHS.has(p) || p === '/sklep' || p.startsWith('/sklep/');
}

function serveLogin(res, error = '') {
  const html = `<!DOCTYPE html><html lang="pl"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Panel Domowy – Logowanie</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.card{background:#1e293b;border-radius:16px;padding:40px 36px;width:100%;max-width:380px;box-shadow:0 8px 32px rgba(0,0,0,.4)}
h1{font-size:22px;font-weight:700;margin-bottom:8px;color:#f8fafc}
p{color:#94a3b8;font-size:13px;margin-bottom:28px}
label{display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;font-weight:600;text-transform:uppercase;letter-spacing:.05em}
input{width:100%;padding:11px 14px;background:#0f172a;border:1px solid #334155;border-radius:10px;color:#f1f5f9;font-size:15px;margin-bottom:18px;outline:none}
input:focus{border-color:#3b82f6}
button{width:100%;padding:12px;background:#3b82f6;color:#fff;border:none;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer}
button:hover{background:#2563eb}
.err{background:#450a0a;border:1px solid #7f1d1d;color:#fca5a5;padding:10px 14px;border-radius:8px;font-size:13px;margin-bottom:18px}
</style></head><body>
<div class="card">
  <h1>🏠 Panel Domowy</h1>
  <p>Zaloguj się, aby uzyskać dostęp</p>
  ${error ? `<div class="err">${error}</div>` : ''}
  <form method="POST" action="/login">
    <label>Hasło</label>
    <input type="password" name="password" placeholder="••••••••" autofocus required>
    <button type="submit">Zaloguj się</button>
  </form>
</div>
</body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html) });
  res.end(html);
}

function parseFormBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const params = new URLSearchParams(body);
      resolve(Object.fromEntries(params.entries()));
    });
  });
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

// ─── Helpers ────────────────────────────────────────────────────────────────

function log(method, urlPath, status) {
  const ts = new Date().toISOString();
  console.log(`[${ts}] ${method} ${urlPath} → ${status}`);
}

function sendJSON(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJSON(res, statusCode, { error: message });
}

/**
 * Fetch a URL (http or https), returns Promise<{status, body}>
 */
function fetchURL(rawUrl, options = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new url.URL(rawUrl);
    const lib = parsed.protocol === 'https:' ? https : http;
    const reqOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + (parsed.search || ''),
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: options.timeout || 8000,
    };
    const req = lib.request(reqOptions, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out')); });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// ─── Reverse Proxy ──────────────────────────────────────────────────────────

const PROXY_PREFIXES = ['/webhook/', '/rest/', '/api/v1/', '/healthz', '/form/', '/oauth2/', '/n8n/'];

function isN8NProxyRequest(urlPath) {
  return PROXY_PREFIXES.some((prefix) => urlPath === prefix.replace(/\/$/, '') || urlPath.startsWith(prefix));
}

function proxyTo(req, res, targetHost, targetPort, stripPrefix, extraHeaders) {
  let targetPath = req.url;
  if (stripPrefix) {
    targetPath = targetPath.slice(stripPrefix.length) || '/';
    if (!targetPath.startsWith('/')) targetPath = '/' + targetPath;
  }
  const options = {
    hostname: targetHost,
    port: targetPort,
    path: targetPath,
    method: req.method,
    headers: { ...req.headers, host: `${targetHost}:${targetPort}`, ...(extraHeaders || {}) },
  };
  const proxyReq = http.request(options, (proxyRes) => {
    const headers = { ...CORS_HEADERS, ...proxyRes.headers };
    // Rewrite Location header so redirects stay within the proxy prefix
    if (stripPrefix && headers.location && headers.location.startsWith('/') && !headers.location.startsWith(stripPrefix)) {
      headers.location = stripPrefix + headers.location;
    }
    res.writeHead(proxyRes.statusCode, headers);
    proxyRes.pipe(res, { end: true });
  });
  proxyReq.on('error', (err) => {
    console.error(`Proxy error (${targetHost}:${targetPort}):`, err.message);
    sendError(res, 502, `${targetHost}:${targetPort} unreachable`);
  });
  req.pipe(proxyReq, { end: true });
}

// ─── Proxy with HTML rewrite (for ComfyUI mobile panel) ─────────────────────

const FETCH_XHR_INTERCEPTOR = (prefix) => `<script>
(function(){var P='${prefix}';
function rw(u){return(typeof u==='string'&&u.startsWith('/')&&!u.startsWith(P))?P+u:u;}
var _f=window.fetch;window.fetch=function(u,o){return _f.call(this,rw(u),o);};
var _x=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(m,u){return _x.apply(this,[m,rw(u)].concat([].slice.call(arguments,2)));};
try{Object.defineProperty(window,'BASE_PATH',{get:function(){return P+'/';},set:function(){},configurable:true});}catch(e){}
var _ph=history.pushState,_rh=history.replaceState;
history.pushState=function(s,t,u){return _ph.call(this,s,t,u&&u.startsWith('/')&&!u.startsWith(P)?P+u:u);};
history.replaceState=function(s,t,u){return _rh.call(this,s,t,u&&u.startsWith('/')&&!u.startsWith(P)?P+u:u);};
})();</script>`;

function rewriteHtml(html, prefix) {
  // Rewrite HTML attribute paths: href="/  action="/  src="/  data-src="/  data-url="/
  let out = html.replace(/((?:href|action|src|data-src|data-url)=)"(\/(?!\/))/g, `$1"${prefix}$2`);
  out = out.replace(/((?:href|action|src|data-src|data-url)=)'(\/(?!\/))/g, `$1'${prefix}$2`);
  // Inject fetch/XHR interceptor right after <head> (or before </head> fallback)
  const inj = FETCH_XHR_INTERCEPTOR(prefix);
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/(<head[^>]*>)/i, `$1${inj}`);
  } else {
    out = inj + out;
  }
  return out;
}

function proxyWithRewrite(req, res, targetHost, targetPort, stripPrefix) {
  let targetPath = req.url;
  if (stripPrefix) {
    targetPath = targetPath.slice(stripPrefix.length) || '/';
    if (!targetPath.startsWith('/')) targetPath = '/' + targetPath;
  }
  const headers = { ...req.headers, host: `${targetHost}:${targetPort}` };
  delete headers['accept-encoding']; // prevent gzip so we can rewrite HTML
  const opts = {
    hostname: targetHost, port: targetPort, path: targetPath,
    method: req.method,
    headers,
  };
  const proxyReq = http.request(opts, (proxyRes) => {
    const headers = { ...CORS_HEADERS, ...proxyRes.headers };
    if (stripPrefix && headers.location && headers.location.startsWith('/') && !headers.location.startsWith(stripPrefix)) {
      headers.location = stripPrefix + headers.location;
    }
    const ct = headers['content-type'] || '';
    if (ct.includes('text/html')) {
      const chunks = [];
      proxyRes.on('data', c => chunks.push(c));
      proxyRes.on('end', () => {
        const rewritten = Buffer.from(rewriteHtml(Buffer.concat(chunks).toString('utf8'), stripPrefix), 'utf8');
        headers['content-length'] = String(rewritten.length);
        delete headers['transfer-encoding'];
        res.writeHead(proxyRes.statusCode, headers);
        res.end(rewritten);
      });
    } else {
      res.writeHead(proxyRes.statusCode, headers);
      proxyRes.pipe(res, { end: true });
    }
  });
  proxyReq.on('error', (err) => {
    console.error(`Proxy error (${targetHost}:${targetPort}):`, err.message);
    sendError(res, 502, `${targetHost}:${targetPort} unreachable`);
  });
  req.pipe(proxyReq, { end: true });
}

// ─── Panel API ──────────────────────────────────────────────────────────────

async function handleStatus(res) {
  const checks = await Promise.allSettled([
    fetchURL(`http://${N8N_HOST}:${N8N_PORT}/rest/settings`),
    fetchURL('http://localhost:8188/system_stats'),
    fetchURL(`${HA_BASE}/api/`, { headers: { Authorization: `Bearer ${HA_TOKEN}` } }),
  ]);

  const n8nOk = checks[0].status === 'fulfilled' && checks[0].value.status < 400;
  const comfyOk = checks[1].status === 'fulfilled' && checks[1].value.status < 400;
  const haOk = checks[2].status === 'fulfilled' && checks[2].value.status < 400;

  sendJSON(res, 200, { n8n: n8nOk, ha: haOk, comfy: comfyOk });
}

async function handleWeather(req, res) {
  try {
    const qp = new url.URL(req.url, 'http://localhost').searchParams;
    const lat = parseFloat(qp.get('lat')) || 52.23;
    const lon = parseFloat(qp.get('lon')) || 21.01;
    const weatherUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,apparent_temperature,weathercode,windspeed_10m,precipitation' +
      '&daily=temperature_2m_max,temperature_2m_min,weathercode,precipitation_sum' +
      '&timezone=auto&forecast_days=5';
    const { status, body } = await fetchURL(weatherUrl);
    if (status >= 400) return sendError(res, 502, 'Weather API error');
    sendJSON(res, 200, JSON.parse(body));
  } catch (err) {
    sendError(res, 502, `Weather fetch failed: ${err.message}`);
  }
}

const KEYWORDS_FILE = 'C:\\Users\\ricky\\keywords.json';

function readKeywords() {
  try {
    return JSON.parse(fs.readFileSync(KEYWORDS_FILE, 'utf8'));
  } catch (_) {
    return ['AI agents', 'Home Assistant', 'smart home'];
  }
}

function decodeXMLEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'");
}

function parseRSSItems(xml) {
  const items = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const getTag = (tag) => {
      const r = new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>|<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`);
      const match = r.exec(block);
      return match ? decodeXMLEntities((match[1] || match[2] || '').trim()) : '';
    };
    const srcMatch = /<source[^>]*url="([^"]*)"[^>]*>([\s\S]*?)<\/source>/.exec(block);
    const srcName = srcMatch ? decodeXMLEntities(srcMatch[2].trim()) : '';
    let title = getTag('title');
    // Strip trailing " - Source Name" that Google News appends to titles
    if (srcName && title.endsWith(' - ' + srcName)) title = title.slice(0, -(srcName.length + 3));
    items.push({
      title,
      url: getTag('link'),
      publishedAt: getTag('pubDate') ? new Date(getTag('pubDate')).toISOString() : null,
      source: { name: srcName },
    });
  }
  return items;
}

async function handleNews(res) {
  try {
    const keywords = readKeywords();
    // Fetch per-keyword from Google News RSS, merge and deduplicate
    const seen = new Set();
    let articles = [];
    await Promise.all(keywords.slice(0, 6).map(async (kw) => {
      const q = encodeURIComponent(kw);
      const rssUrl = `https://news.google.com/rss/search?q=${q}&hl=pl&gl=PL&ceid=PL:pl`;
      try {
        const { status, body } = await fetchURL(rssUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 12000 });
        if (status < 400) {
          const items = parseRSSItems(body);
          items.forEach(a => {
            if (a.url && !seen.has(a.url)) { seen.add(a.url); articles.push(a); }
          });
        }
      } catch (_) {}
    }));
    // Filter to last 3 days and sort oldest first (chronological)
    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    articles = articles.filter(a => a.publishedAt && a.publishedAt >= cutoff);
    articles.sort((a, b) => (b.publishedAt || '') > (a.publishedAt || '') ? 1 : -1);
    sendJSON(res, 200, { articles: articles.slice(0, 60), keywords });
  } catch (err) {
    sendError(res, 502, `News fetch failed: ${err.message}`);
  }
}

async function handleNewsKeywords(req, res) {
  if (req.method === 'GET') {
    sendJSON(res, 200, { keywords: readKeywords() });
  } else if (req.method === 'POST') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      try {
        const { keywords } = JSON.parse(body);
        if (!Array.isArray(keywords)) return sendError(res, 400, 'keywords must be array');
        fs.writeFileSync(KEYWORDS_FILE, JSON.stringify(keywords, null, 2), 'utf8');
        sendJSON(res, 200, { ok: true, keywords });
      } catch (e) {
        sendError(res, 400, 'Invalid JSON: ' + e.message);
      }
    });
  } else {
    sendError(res, 405, 'Method not allowed');
  }
}

// Domains skipped from HA context (internal/not useful for Claude)
const HA_SKIP_DOMAINS = new Set([
  'persistent_notification', 'zone', 'sun', 'update', 'conversation',
  'stt', 'tts', 'wake_word', 'assist_satellite',
]);

function isAllowedEntity(entity) {
  const domain = entity.entity_id.split('.')[0];
  return !HA_SKIP_DOMAINS.has(domain);
}

async function handleHA(res) {
  try {
    const { status, body } = await fetchURL(`${HA_BASE}/api/states`, {
      headers: { Authorization: `Bearer ${HA_TOKEN}`, 'Content-Type': 'application/json' },
    });
    if (status >= 400) return sendError(res, 502, 'HA API error');
    const all = JSON.parse(body);
    const filtered = all.filter(isAllowedEntity);
    sendJSON(res, 200, filtered);
  } catch (err) {
    sendError(res, 502, `HA fetch failed: ${err.message}`);
  }
}

// GET /panel-api/ha/states?entities=id1,id2,...
async function handleHAStates(req, res) {
  const q = url.parse(req.url, true).query;
  const ids = (q.entities || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!ids.length) return sendJSON(res, 200, []);
  const { status, body } = await fetchURL(`${HA_BASE}/api/states`, {
    headers: { Authorization: `Bearer ${HA_TOKEN}` },
    timeout: 5000,
  });
  if (status >= 400) return sendError(res, 502, 'HA error');
  const all = JSON.parse(body);
  const result = all.filter(e => ids.includes(e.entity_id))
    .map(e => ({ entity_id: e.entity_id, state: e.state, attributes: e.attributes }));
  sendJSON(res, 200, result);
}

// POST /panel-api/ha/call - {entity_id, service, data}
function handleHACall(req, res) {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', async () => {
    try {
      const { entity_id, service, data } = JSON.parse(body);
      if (!entity_id || !service) return sendError(res, 400, 'Missing entity_id or service');
      let domain, svc;
      if (service.includes('/')) { [domain, svc] = service.split('/'); }
      else { domain = entity_id.split('.')[0]; svc = service; }
      const payload = JSON.stringify({ entity_id, ...(data || {}) });
      const result = await fetchURL(`${HA_BASE}/api/services/${domain}/${svc}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${HA_TOKEN}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        body: payload,
        timeout: 5000,
      });
      sendJSON(res, result.status < 400 ? 200 : result.status, { ok: result.status < 400 });
    } catch (e) { sendError(res, 500, e.message); }
  });
}

async function handleLightToggle(res, entityId) {
  try {
    const bodyStr = JSON.stringify({ entity_id: entityId });
    const { status, body } = await fetchURL(`${HA_BASE}/api/services/light/toggle`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${HA_TOKEN}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
      },
      body: bodyStr,
    });
    if (status >= 400) return sendError(res, 502, 'HA toggle error');
    sendJSON(res, 200, { ok: true, entity_id: entityId, response: JSON.parse(body || '{}') });
  } catch (err) {
    sendError(res, 502, `HA toggle failed: ${err.message}`);
  }
}

// ─── EPG (XMLTV from epg_cache.gz) ───────────────────────────────────────────
const zlib = require('zlib');
const EPG_FILE = 'C:\\Users\\ricky\\Claude\\M3U\\epg_cache.gz';
let epgMap = null;
let epgLoadPromise = null;

function parseXMLTVDate(str) {
  const m = str.match(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-])(\d{2})(\d{2})/);
  if (!m) return null;
  const [,Y,Mo,D,H,Mi,S,sign,tzH,tzM] = m;
  const off = (sign === '+' ? 1 : -1) * (parseInt(tzH) * 60 + parseInt(tzM));
  return Date.UTC(+Y, +Mo-1, +D, +H, +Mi, +S) - off * 60000;
}

function loadEPGOnce() {
  if (epgMap) return Promise.resolve(epgMap);
  if (epgLoadPromise) return epgLoadPromise;
  epgLoadPromise = new Promise((resolve) => {
    const result = new Map();
    let buf = '';
    const stream = fs.createReadStream(EPG_FILE).pipe(zlib.createGunzip());
    stream.on('data', chunk => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('</programme>')) !== -1) {
        const s = buf.lastIndexOf('<programme', idx);
        if (s < 0) { buf = buf.slice(idx + 12); continue; }
        const xml = buf.slice(s, idx + 12);
        buf = buf.slice(idx + 12);
        const ch    = (xml.match(/channel="([^"]+)"/)             || [])[1];
        const start = parseXMLTVDate((xml.match(/start="([^"]+)"/) || [])[1]);
        const stop  = parseXMLTVDate((xml.match(/stop="([^"]+)"/)  || [])[1]);
        const title = (xml.match(/<title[^>]*>([^<]+)<\/title>/)  || [])[1];
        if (!ch || !start || !stop || !title) continue;
        const desc = (xml.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)  || [])[1]?.trim() || '';
        const icon = (xml.match(/<icon src="([^"]+)"/)            || [])[1] || '';
        const cat  = (xml.match(/<category[^>]*>([^<]+)<\/category>/) || [])[1] || '';
        if (!result.has(ch)) result.set(ch, []);
        result.get(ch).push({ start, stop, title, desc, icon, cat });
      }
    });
    stream.on('end', () => {
      epgMap = result;
      const total = [...result.values()].reduce((a, b) => a + b.length, 0);
      console.log(`[EPG] Loaded: ${result.size} channels, ${total} programmes`);
      resolve(result);
    });
    stream.on('error', e => { console.error('[EPG]', e.message); epgMap = new Map(); resolve(epgMap); });
  });
  return epgLoadPromise;
}

const EPG_REMOTE_URL = 'http://list.plusx.tv/pl10.gz';
let epgUpdateStatus = { state: 'idle', msg: '', progress: 0 };

function downloadEPG() {
  return new Promise((resolve, reject) => {
    const tmpFile = EPG_FILE + '.tmp';
    const file = fs.createWriteStream(tmpFile);
    const req = http.get(EPG_REMOTE_URL, { timeout: 90000 }, (resp) => {
      const total = parseInt(resp.headers['content-length'] || '0');
      let downloaded = 0;
      resp.on('data', chunk => {
        downloaded += chunk.length;
        epgUpdateStatus.progress = total ? Math.round(downloaded / total * 100) : 0;
        epgUpdateStatus.msg = `Pobieranie: ${(downloaded / 1048576).toFixed(1)} MB${total ? ' / ' + (total/1048576).toFixed(1) + ' MB' : ''}`;
      });
      resp.pipe(file);
      file.on('finish', () => file.close(() => {
        try { fs.renameSync(tmpFile, EPG_FILE); } catch(_) { fs.copyFileSync(tmpFile, EPG_FILE); fs.unlinkSync(tmpFile); }
        epgMap = null; epgLoadPromise = null;
        epgUpdateStatus = { state: 'done', msg: 'EPG zaktualizowane pomyślnie', progress: 100 };
        console.log('[EPG] Updated from remote');
        resolve();
      }));
    });
    req.on('error', e => { fs.unlink(tmpFile, ()=>{}); epgUpdateStatus = { state: 'error', msg: e.message, progress: 0 }; reject(e); });
    req.on('timeout', () => { req.destroy(); epgUpdateStatus = { state: 'error', msg: 'Timeout pobierania', progress: 0 }; reject(new Error('Timeout')); });
  });
}

function handleEPGUpdateRequest(req, res) {
  if (epgUpdateStatus.state === 'downloading') {
    return sendJSON(res, 200, { ok: false, msg: 'Pobieranie już trwa', status: epgUpdateStatus });
  }
  epgUpdateStatus = { state: 'downloading', msg: 'Łączenie z serwerem EPG…', progress: 0 };
  sendJSON(res, 200, { ok: true, msg: 'Pobieranie EPG rozpoczęte' });
  downloadEPG().catch(e => console.error('[EPG] Update failed:', e.message));
}

async function handleEPGRequest(req, res) {
  const q = url.parse(req.url, true).query;
  const channelId = q.channel;
  if (!channelId) return sendError(res, 400, 'Missing channel');
  const epg = await loadEPGOnce();
  const progs = epg.get(channelId) || [];
  const now = Date.now();
  // Try current window first, fall back to all available if EPG is outdated
  let filtered = progs
    .filter(p => p.stop > now - 12 * 3600000 && p.start < now + 24 * 3600000)
    .sort((a, b) => a.start - b.start);
  if (!filtered.length && progs.length) {
    // EPG outdated — return last available day
    const lastStop = Math.max(...progs.map(p => p.stop));
    filtered = progs.filter(p => p.stop > lastStop - 24 * 3600000).sort((a, b) => a.start - b.start);
  }
  sendJSON(res, 200, { channelId, programmes: filtered, outdated: !progs.find(p => p.stop > now - 12*3600000) });
}

// ─── HLS Proxy (HTTP→HTTPS bridge for IPTV) ──────────────────────────────────

function handleHLSProxy(req, res) {
  const parsedReq = url.parse(req.url, true);
  const targetUrl = decodeURIComponent(parsedReq.query.url || '');

  if (!targetUrl.startsWith('http://cdnx1.plusx.tv:4000/')) {
    return sendError(res, 403, 'Forbidden');
  }

  const isM3U8 = targetUrl.includes('.m3u8');
  let parsed;
  try { parsed = new url.URL(targetUrl); } catch(_) { return sendError(res, 400, 'Bad URL'); }

  const proxyReq = http.request({
    hostname: parsed.hostname,
    port: parseInt(parsed.port) || 80,
    path: parsed.pathname + (parsed.search || ''),
    method: 'GET',
    headers: { 'User-Agent': 'Mozilla/5.0', 'Connection': 'keep-alive' },
    timeout: 20000,
  }, (proxyRes) => {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    };

    if (proxyRes.statusCode !== 200) {
      log('HLS-PROXY', proxyRes.statusCode, targetUrl.substring(0, 80));
    }

    if (isM3U8) {
      const chunks = [];
      proxyRes.on('data', c => chunks.push(c));
      proxyRes.on('end', () => {
        if (proxyRes.statusCode !== 200) {
          const errBody = Buffer.concat(chunks).toString('utf8').substring(0, 200);
          log('HLS-PROXY ERR BODY:', errBody);
          return sendError(res, proxyRes.statusCode, 'CDN error ' + proxyRes.statusCode);
        }
        const baseUrl = targetUrl.substring(0, targetUrl.lastIndexOf('/') + 1);
        const origSearch = parsed.search || ''; // preserve ?token=... for relative URLs
        const body = Buffer.concat(chunks).toString('utf8')
          .split('\n').map(line => {
            const t = line.trim();
            if (!t || t.startsWith('#')) return line;
            let abs;
            if (t.startsWith('http')) {
              abs = t; // already absolute
            } else {
              // relative URL — inherit token from parent if not already present
              abs = baseUrl + t + (t.includes('?') ? '' : origSearch);
            }
            return `/panel-api/hls-proxy?url=${encodeURIComponent(abs)}`;
          }).join('\n');
        const buf = Buffer.from(body, 'utf8');
        res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': buf.length });
        res.end(buf);
      });
    } else {
      res.writeHead(proxyRes.statusCode, { ...corsHeaders, 'Content-Type': proxyRes.headers['content-type'] || 'video/mp2t' });
      proxyRes.pipe(res, { end: true });
    }
  });

  proxyReq.on('error', (err) => { if (!res.headersSent) sendError(res, 502, err.message); });
  proxyReq.on('timeout', () => { proxyReq.destroy(); if (!res.headersSent) sendError(res, 504, 'Proxy timeout'); });
  proxyReq.end();
}

// ─── IPTV / M3U ──────────────────────────────────────────────────────────────

function parseM3U(content) {
  const lines = content.split(/\r?\n/);
  const channels = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF:')) continue;
    const url = lines[i + 1]?.trim();
    if (!url || url.startsWith('#')) continue;
    const name  = (line.match(/,(.+)$/)         || [])[1]?.trim() || 'Kanał';
    const group = (line.match(/group-title="([^"]*)"/) || [])[1] || 'Inne';
    const logo  = (line.match(/tvg-logo="([^"]*)"/)    || [])[1] || '';
    const id    = (line.match(/tvg-id="([^"]*)"/)      || [])[1] || '';
    channels.push({ name, group, logo, id, url });
    i++;
  }
  return channels;
}

function handleIPTV(res) {
  fs.readFile(M3U_FILE, 'utf8', (err, data) => {
    if (err) return sendError(res, 500, 'Nie można odczytać pliku M3U');
    const channels = parseM3U(data);
    const groups = [...new Set(channels.map(c => c.group))].sort();
    sendJSON(res, 200, { channels, groups });
  });
}

// ─── Claude Code Chat + Home Assistant Integration ───────────────────────────

async function fetchComfyContext() {
  try {
    const [statsRes, queueRes] = await Promise.allSettled([
      fetchURL(`http://${COMFY_HOST}:${COMFY_PORT}/system_stats`, { timeout: 3000 }),
      fetchURL(`http://${COMFY_HOST}:${COMFY_PORT}/queue`, { timeout: 3000 }),
    ]);

    if (statsRes.status !== 'fulfilled' || statsRes.value.status >= 400) return null;

    const stats = JSON.parse(statsRes.value.body);
    const lines = ['\n=== COMFYUI ==='];

    const d = stats.devices && stats.devices[0];
    if (d) {
      const vramUsed  = d.vram_used  != null ? (d.vram_used  / 1024 / 1024 / 1024).toFixed(1) : '?';
      const vramTotal = d.vram_total != null ? (d.vram_total / 1024 / 1024 / 1024).toFixed(1) : '?';
      lines.push(`  GPU: ${d.name || 'unknown'}`);
      lines.push(`  VRAM: ${vramUsed} GB / ${vramTotal} GB`);
    }
    if (stats.system) {
      const ramUsed  = stats.system.ram_used  != null ? (stats.system.ram_used  / 1024 / 1024 / 1024).toFixed(1) : '?';
      const ramTotal = stats.system.ram_total != null ? (stats.system.ram_total / 1024 / 1024 / 1024).toFixed(1) : '?';
      lines.push(`  RAM: ${ramUsed} GB / ${ramTotal} GB`);
    }

    if (queueRes.status === 'fulfilled' && queueRes.value.status < 400) {
      const q = JSON.parse(queueRes.value.body);
      const running = (q.queue_running || []).length;
      const pending = (q.queue_pending || []).length;
      lines.push(`  Kolejka: ${running} generuje, ${pending} oczekuje`);
    }

    lines.push(`  Status: ONLINE`);
    return lines.join('\n');
  } catch (_) {
    return '\n=== COMFYUI ===\n  Status: OFFLINE';
  }
}

async function processComfyCommands(text) {
  const COMFY_CMD = /\{\{COMFY:([^}]+)\}\}/g;
  const matches = [...text.matchAll(COMFY_CMD)];
  for (const [, cmd] of matches) {
    try {
      if (cmd === 'start') {
        const fakeRes = { writeHead: () => {}, end: () => {} };
        await handleComfyStart(fakeRes);
      } else if (cmd === 'stop') {
        const fakeRes = { writeHead: () => {}, end: () => {} };
        await handleComfyStop(fakeRes);
      }
    } catch (_) {}
  }
  return text.replace(COMFY_CMD, '').replace(/\n{3,}/g, '\n\n').trim();
}

async function fetchHAContext() {
  try {
    const { status, body } = await fetchURL(`${HA_BASE}/api/states`, {
      headers: { Authorization: `Bearer ${HA_TOKEN}`, 'Content-Type': 'application/json' },
      timeout: 5000,
    });
    if (status >= 400) return null;
    const all = JSON.parse(body).filter(isAllowedEntity);

    // Group all entities by domain
    const byDomain = {};
    for (const e of all) {
      const d = e.entity_id.split('.')[0];
      if (!byDomain[d]) byDomain[d] = [];
      byDomain[d].push(e);
    }

    const fmt = (e) => {
      const name = e.attributes.friendly_name || e.entity_id;
      return `  ${e.entity_id} | ${name}: ${e.state}`;
    };

    const lines = [`=== HOME ASSISTANT (${new Date().toLocaleString('pl-PL')}) ===`];

    const domainConfig = [
      { key: 'light',         icon: '💡', label: 'ŚWIATŁA', fn: e => {
        const name = e.attributes.friendly_name || e.entity_id;
        const br = (e.state === 'on' && e.attributes.brightness)
          ? ` jasność:${Math.round(e.attributes.brightness / 255 * 100)}%` : '';
        const ct = e.attributes.color_temp ? ` temp_kol:${e.attributes.color_temp}` : '';
        return `  ${e.entity_id} | ${name}: ${e.state}${br}${ct}`;
      }},
      { key: 'switch',        icon: '🔌', label: 'PRZEŁĄCZNIKI', fn: fmt },
      { key: 'climate',       icon: '🌡️', label: 'KLIMAT / GRZEJNIKI', fn: e => {
        const name = e.attributes.friendly_name || e.entity_id;
        const cur  = e.attributes.current_temperature != null ? ` aktualna:${e.attributes.current_temperature}°C` : '';
        const tgt  = e.attributes.temperature        != null ? ` cel:${e.attributes.temperature}°C` : '';
        const mode = e.attributes.hvac_mode ? ` tryb:${e.attributes.hvac_mode}` : '';
        return `  ${e.entity_id} | ${name}: ${e.state}${cur}${tgt}${mode}`;
      }},
      { key: 'cover',         icon: '🪟', label: 'ROLETY / ZASŁONY', fn: e => {
        const pos = e.attributes.current_position != null ? ` pozycja:${e.attributes.current_position}%` : '';
        return fmt(e) + pos;
      }},
      { key: 'media_player',  icon: '📺', label: 'MEDIA', fn: e => {
        const name = e.attributes.friendly_name || e.entity_id;
        const title = e.attributes.media_title ? ` | ${e.attributes.media_title}` : '';
        const vol   = e.attributes.volume_level != null ? ` vol:${Math.round(e.attributes.volume_level*100)}%` : '';
        return `  ${e.entity_id} | ${name}: ${e.state}${title}${vol}`;
      }},
      { key: 'fan',           icon: '💨', label: 'WENTYLATORY', fn: e => {
        const spd = e.attributes.percentage != null ? ` ${e.attributes.percentage}%` : '';
        return fmt(e) + spd;
      }},
      { key: 'vacuum',        icon: '🤖', label: 'ODKURZACZE', fn: fmt },
      { key: 'lock',          icon: '🔒', label: 'ZAMKI', fn: fmt },
      { key: 'alarm_control_panel', icon: '🚨', label: 'ALARM', fn: fmt },
      { key: 'camera',        icon: '📷', label: 'KAMERY', fn: fmt },
      { key: 'sensor',        icon: '📊', label: 'CZUJNIKI', fn: e => {
        const unit = e.attributes.unit_of_measurement || '';
        return `  ${e.entity_id} | ${e.attributes.friendly_name || e.entity_id}: ${e.state}${unit ? ' '+unit : ''}`;
      }},
      { key: 'binary_sensor', icon: '🔍', label: 'CZUJNIKI BINARNE', fn: fmt },
      { key: 'input_boolean', icon: '☑️',  label: 'PRZEŁĄCZNIKI WEJŚCIOWE', fn: fmt },
      { key: 'input_number',  icon: '🔢', label: 'LICZBY WEJŚCIOWE', fn: e => {
        const unit = e.attributes.unit_of_measurement || '';
        return `  ${e.entity_id} | ${e.attributes.friendly_name || e.entity_id}: ${e.state}${unit ? ' '+unit : ''}`;
      }},
      { key: 'input_select',  icon: '📋', label: 'LISTY WEJŚCIOWE', fn: e => {
        const opts = (e.attributes.options || []).join(', ');
        return `  ${e.entity_id} | ${e.attributes.friendly_name || e.entity_id}: ${e.state} [${opts}]`;
      }},
      { key: 'input_text',    icon: '📝', label: 'TEKST WEJŚCIOWY', fn: fmt },
      { key: 'number',        icon: '🔢', label: 'LICZBY', fn: fmt },
      { key: 'select',        icon: '📋', label: 'WYBORY', fn: fmt },
      { key: 'button',        icon: '🔘', label: 'PRZYCISKI', fn: fmt },
      { key: 'scene',         icon: '🎭', label: 'SCENY', fn: fmt },
      { key: 'script',        icon: '📜', label: 'SKRYPTY', fn: fmt },
      { key: 'automation',    icon: '⚡', label: 'AUTOMATYZACJE', fn: null },
      { key: 'device_tracker',icon: '📍', label: 'ŚLEDZENIE URZĄDZEŃ', fn: fmt },
      { key: 'person',        icon: '👤', label: 'OSOBY', fn: fmt },
      { key: 'weather',       icon: '🌤️', label: 'POGODA', fn: e => {
        const t = e.attributes.temperature != null ? ` temp:${e.attributes.temperature}°C` : '';
        return fmt(e) + t;
      }},
    ];

    for (const { key, icon, label, fn } of domainConfig) {
      const items = byDomain[key];
      if (!items || !items.length) continue;
      if (key === 'automation') {
        const on = items.filter(a => a.state === 'on').length;
        lines.push(`\n${icon} AUTOMATYZACJE: ${on}/${items.length} aktywnych`);
        continue;
      }
      lines.push(`\n${icon} ${label}:`);
      items.forEach(e => lines.push(fn(e)));
    }

    // Any remaining domains not in domainConfig
    const handled = new Set(domainConfig.map(d => d.key));
    for (const [domain, items] of Object.entries(byDomain)) {
      if (handled.has(domain)) continue;
      lines.push(`\n🔧 ${domain.toUpperCase()}:`);
      items.forEach(e => lines.push(fmt(e)));
    }

    return lines.join('\n');
  } catch (_) { return null; }
}

async function executeHACommand(entityId, service, jsonDataStr) {
  const domain = entityId.split('.')[0];
  const data = { entity_id: entityId };
  if (jsonDataStr) { try { Object.assign(data, JSON.parse(jsonDataStr)); } catch(_) {} }
  const bodyStr = JSON.stringify(data);
  try {
    const result = await fetchURL(`${HA_BASE}/api/services/${domain}/${service}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${HA_TOKEN}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
      },
      body: bodyStr,
      timeout: 5000,
    });
    console.log(`[HA] ${domain}/${service} ${entityId} → ${result.status}`);
    return result.status < 400;
  } catch(e) {
    console.error(`[HA] command failed: ${e.message}`);
    return false;
  }
}

async function processHACommands(text) {
  // Format: {{HA:entity_id:service}} or {{HA:entity_id:service:{"key":"val"}}}
  const HA_CMD = /\{\{HA:([^:{}]+):([^:{}]+)(?::(\{[^{}]*\}))?\}\}/g;
  const matches = [...text.matchAll(HA_CMD)];
  for (const [, entityId, service, jsonData] of matches) {
    await executeHACommand(entityId, service, jsonData);
  }
  return text.replace(HA_CMD, '').replace(/\n{3,}/g, '\n\n').trim();
}

function buildContext(haContext, comfyContext, userMessage) {
  const hasContext = haContext || comfyContext;
  if (!hasContext) return userMessage;

  const ctx = [haContext, comfyContext].filter(Boolean).join('\n');

  return `${ctx}

=== INSTRUKCJE STEROWANIA ===
Możesz sterować urządzeniami umieszczając tagi w odpowiedzi (są wykonywane i usuwane automatycznie):

Home Assistant:
  {{HA:light.nazwa:turn_on}} / {{HA:light.nazwa:turn_off}} / {{HA:light.nazwa:toggle}}
  {{HA:switch.nazwa:turn_on}} / {{HA:switch.nazwa:turn_off}}
  {{HA:climate.nazwa:turn_on}} / {{HA:climate.nazwa:turn_off}}
  {{HA:climate.nazwa:set_temperature:{"temperature":22}}}
  {{HA:climate.nazwa:set_hvac_mode:{"hvac_mode":"heat"}}}

ComfyUI:
  {{COMFY:start}} — uruchom ComfyUI
  {{COMFY:stop}}  — zatrzymaj ComfyUI

Używaj entity_id dokładnie tak jak podano w kontekście. Odpowiadaj zawsze po polsku.

=== PYTANIE UŻYTKOWNIKA ===
${userMessage}`;
}

function handleClaudeChat(req, res) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      let message;
      try { message = JSON.parse(body).message; } catch (_) { sendError(res, 400, 'Invalid JSON'); return resolve(); }
      if (!message || typeof message !== 'string' || !message.trim()) {
        sendError(res, 400, 'Missing message'); return resolve();
      }

      const [haContext, comfyContext] = await Promise.all([fetchHAContext(), fetchComfyContext()]);
      const fullMessage = buildContext(haContext, comfyContext, message.trim());

      let done = false;
      const childEnv = { ...process.env };
      delete childEnv.CLAUDECODE;
      delete childEnv.CLAUDE_CODE_ENTRYPOINT;
      const claude = spawn('claude', ['-p', '--dangerously-skip-permissions'], {
        cwd: 'C:\\AI\\panel',
        windowsHide: true,
        shell: true,
        env: childEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      claude.stdin.end(fullMessage);

      let output = '';
      let errorOut = '';
      claude.stdout.on('data', d => output += d.toString());
      claude.stderr.on('data', d => errorOut += d.toString());

      const timer = setTimeout(() => {
        if (!done) { done = true; claude.kill(); sendError(res, 504, 'Timeout (120s)'); resolve(); }
      }, 120000);

      claude.on('close', async (code) => {
        if (done) return; done = true; clearTimeout(timer);
        if (code !== 0 && !output.trim()) {
          sendError(res, 500, errorOut.trim() || `claude exited with code ${code}`);
        } else {
          let cleaned = await processHACommands(output.trim());
          cleaned = await processComfyCommands(cleaned);
          sendJSON(res, 200, { response: cleaned });
        }
        resolve();
      });

      claude.on('error', (err) => {
        if (done) return; done = true; clearTimeout(timer);
        sendError(res, 500, `Nie można uruchomić claude: ${err.message}`);
        resolve();
      });
    });
  });
}

// ─── ComfyUI Control ─────────────────────────────────────────────────────────

let comfyPanelProcess = null;
let comfyAiProcess = null;

async function handleComfyStart(res) {
  try {
    const panelLogStream = fs.createWriteStream('C:\\AI\\panel\\logs\\comfy_panel.log', { flags: 'a' });

    // 1. Start web panel (serwer_comfy.py via uvicorn) if not running
    const panelCheck = await fetchURL(`http://${COMFY_HOST}:${COMFY_PANEL_PORT}/api/status`).catch(() => null);
    if (!panelCheck || !panelCheck.status) {
      comfyPanelProcess = spawn(PYTHON_EXE, ['-m', 'uvicorn', 'serwer_comfy:app', '--host', '0.0.0.0', '--port', String(COMFY_PANEL_PORT)], {
        cwd: COMFY_PANEL_DIR,
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      comfyPanelProcess.on('error', (e) => console.error('[ComfyPanel] error:', e.message));
      comfyPanelProcess.unref();
      console.log(`[ComfyPanel] Started PID=${comfyPanelProcess.pid}`);

      // Set Cloudflare public URL after startup
      setTimeout(async () => {
        try {
          await fetchURL(`http://${COMFY_HOST}:${COMFY_PANEL_PORT}/api/set_remote_url`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://panel.bartnik-bartek.pl/comfyui' }),
          });
        } catch (_) {}
      }, 8000);
    }

    // 2. Start ComfyUI AI engine if not running
    const aiCheck = await fetchURL(`http://${COMFY_HOST}:${COMFY_PORT}/system_stats`).catch(() => null);
    if (!aiCheck || aiCheck.status >= 400) {
      const comfyLogStream = fs.createWriteStream('C:\\AI\\panel\\logs\\comfyui.log', { flags: 'a' });
      comfyAiProcess = spawn(PYTHON_EXE, [
        '-s', 'ComfyUI\\main.py',
        '--windows-standalone-build', '--normalvram',
        '--preview-method', 'taesd',
        '--listen', '--disable-auto-launch',
        '--async-offload', '--use-sage-attention'
      ], {
        cwd: COMFY_AI_DIR,
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      comfyAiProcess.on('error', (e) => console.error('[ComfyAI] error:', e.message));
      comfyAiProcess.unref();
      console.log(`[ComfyAI] Started PID=${comfyAiProcess.pid}`);
    }

    sendJSON(res, 200, { ok: true, status: 'starting' });
  } catch (err) {
    sendError(res, 500, `ComfyUI start failed: ${err.message}`);
  }
}

function killByPid(pid) {
  if (!pid) return;
  try { spawn('C:\\Windows\\System32\\taskkill.exe', ['/F', '/PID', String(pid), '/T'], { windowsHide: true }); } catch (_) {}
}

function killByPort(port) {
  return new Promise((resolve) => {
    const net = require('net');
    // Find PID listening on port via netstat, then taskkill
    const p = spawn('C:\\Windows\\System32\\netstat.exe', ['-ano'], { windowsHide: true });
    let out = '';
    p.stdout.on('data', d => out += d);
    p.on('close', () => {
      const re = new RegExp(`:${port}\\s.*LISTENING\\s+(\\d+)`, 'g');
      let m;
      while ((m = re.exec(out)) !== null) {
        killByPid(m[1]);
      }
      resolve();
    });
    p.on('error', resolve);
  });
}

async function handleComfyStop(res) {
  try {
    if (comfyPanelProcess) { killByPid(comfyPanelProcess.pid); comfyPanelProcess = null; }
    if (comfyAiProcess)    { killByPid(comfyAiProcess.pid);    comfyAiProcess = null; }
    // Also kill by port in case process was started externally
    await killByPort(COMFY_PANEL_PORT);
    await killByPort(COMFY_PORT);
    sendJSON(res, 200, { ok: true, status: 'stopped' });
  } catch (err) {
    sendError(res, 500, `ComfyUI stop failed: ${err.message}`);
  }
}

async function handleComfyStatus(res) {
  const [panelCheck, aiCheck] = await Promise.all([
    fetchURL(`http://${COMFY_HOST}:${COMFY_PANEL_PORT}/api/status`).catch(() => null),
    fetchURL(`http://${COMFY_HOST}:${COMFY_PORT}/system_stats`).catch(() => null),
  ]);
  const panelRunning = !!(panelCheck && panelCheck.status);  // any HTTP response = running
  const aiRunning = !!(aiCheck && aiCheck.status < 400);
  sendJSON(res, 200, { running: panelRunning, ai: aiRunning });
}

// ─── Static Files ────────────────────────────────────────────────────────────

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, urlPath) {
  let filePath = path.join(STATIC_DIR, urlPath === '/' ? 'index.html' : urlPath);

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // Fallback to index.html for SPA-style routing
      filePath = path.join(STATIC_DIR, 'index.html');
    }
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const extraHeaders = ext === '.html' ? { 'Cache-Control': 'no-cache, no-store, must-revalidate' } : {};
      res.writeHead(200, { ...CORS_HEADERS, ...extraHeaders, 'Content-Type': contentType });
      res.end(data);
    });
  });
}

// ─── Main Router ─────────────────────────────────────────────────────────────

// ─── Bartnik Bartek domain router ────────────────────────────────────────────
function handleBartnikDomain(req, res) {
  const parsedUrl = url.parse(req.url);
  const urlPath = parsedUrl.pathname;

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Secret-Key');
    res.writeHead(204); res.end(); return;
  }

  // Sklep form API (public)
  if (urlPath === '/sklep-api/form' && req.method === 'POST') {
    log(req.method, urlPath, 'bartnik/form');
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const cfg = loadFormsConfig();
        const payload = { ...data, recipient: cfg.recipient };
        const payloadStr = JSON.stringify(payload);
        const webhookRes = await fetchURL(
          `http://${N8N_HOST}:${N8N_PORT}/webhook/bartnik-form`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payloadStr) }, body: payloadStr, timeout: 10000 }
        );
        sendJSON(res, webhookRes.status >= 200 && webhookRes.status < 300 ? 200 : 502,
          webhookRes.status >= 200 && webhookRes.status < 300 ? { ok: true } : { error: 'Webhook error' });
      } catch (e) { sendJSON(res, 500, { error: e.message }); }
    });
    return;
  }

  // Sklep products API
  if (urlPath === '/sklep-api/products') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') {
      fs.readFile(PRODUCTS_FILE, 'utf8', (err, data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(err ? JSON.stringify({ products: [] }) : data);
      });
      return;
    }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.products)) throw new Error('Invalid');
          fs.writeFile(PRODUCTS_FILE, JSON.stringify(data), 'utf8', (err) => {
            sendJSON(res, err ? 500 : 200, err ? { error: 'Write failed' } : { ok: true });
          });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // Sklep products API
  if (urlPath === '/sklep-api/products') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') {
      fs.readFile(PRODUCTS_FILE, 'utf8', (err, data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(err ? JSON.stringify({ products: [] }) : data);
      });
      return;
    }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.products)) throw new Error('Invalid');
          fs.writeFile(PRODUCTS_FILE, JSON.stringify(data), 'utf8', (err) => {
            sendJSON(res, err ? 500 : 200, err ? { error: 'Write failed' } : { ok: true });
          });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // Sklep events API (public)
  if (urlPath === '/sklep-api/events') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') {
      fs.readFile(EVENTS_FILE, 'utf8', (err, data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(err ? JSON.stringify({ events: [] }) : data);
      });
      return;
    }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.events)) throw new Error('Invalid');
          fs.writeFile(EVENTS_FILE, JSON.stringify(data, null, 2), 'utf8', (err) => {
            sendJSON(res, err ? 500 : 200, err ? { error: 'Write failed' } : { ok: true });
          });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // Sklep admin hash API
  if (urlPath === '/sklep-api/admin-hash') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') { sendJSON(res, 200, { hash: loadBartnikHash() }); return; }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!data.hash || typeof data.hash !== 'string') throw new Error('Invalid');
          saveBartnikHash(data.hash);
          sendJSON(res, 200, { ok: true });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // Panel API: forms-config (for Bartnik admin panel)
  if (urlPath === '/panel-api/forms-config') {
    if (req.method === 'GET') { sendJSON(res, 200, loadFormsConfig()); return; }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!data.recipient || !data.recipient.includes('@')) { sendJSON(res, 400, { error: 'Nieprawidłowy e-mail' }); return; }
          const cfg = { ...loadFormsConfig(), ...data };
          saveFormsConfig(cfg);
          sendJSON(res, 200, { ok: true, config: cfg });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
  }

  // Static files from SKLEP_DIR
  // Support both /foo.html (bartnik-bartek.pl) and /sklep/foo.html (localhost dev)
  let subPath = urlPath === '/' ? '/index.html' : decodeURIComponent(urlPath);
  if (subPath.startsWith('/sklep/')) subPath = subPath.slice('/sklep'.length);
  const filePath = path.resolve(SKLEP_DIR, '.' + subPath);
  if (!filePath.startsWith(path.resolve(SKLEP_DIR))) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not Found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url);
  const urlPath = parsedUrl.pathname;

  // Route bartnik-bartek.pl domain to shop only
  const host = (req.headers.host || '').split(':')[0];
  if (host === 'bartnik-bartek.pl' || host === 'www.bartnik-bartek.pl') {
    log(req.method, urlPath, '→bartnik');
    handleBartnikDomain(req, res);
    return;
  }

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    log('OPTIONS', urlPath, 204);
    return;
  }

  // Fix n8n double-prefix redirect bug (/n8n/n8n/... → /n8n/...)
  if (urlPath.startsWith('/n8n/n8n/') || urlPath === '/n8n/n8n') {
    const fixed = urlPath.replace('/n8n/n8n', '/n8n');
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.writeHead(302, { ...CORS_HEADERS, Location: fixed + qs });
    res.end();
    log('REDIRECT', urlPath, `→ ${fixed}`);
    return;
  }

  // ── Auth: login / logout ──────────────────────────────────────────────────
  if (urlPath === '/login') {
    if (req.method === 'GET') { serveLogin(res); return; }
    if (req.method === 'POST') {
      parseFormBody(req).then(({ password }) => {
        const hash = loadAdminHash();
        if (hash && sha256(password || '') === hash) {
          const token = createSession();
          const maxAge = parseCookieMaxAge(SESSION_DURATION_MS);
          res.writeHead(302, { 'Set-Cookie': `panel_session=${token}; HttpOnly; Path=/; Max-Age=${maxAge}`, Location: '/' });
          res.end();
        } else {
          serveLogin(res, 'Nieprawidłowe hasło.');
        }
      });
      return;
    }
  }

  if (urlPath === '/logout') {
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)panel_session=([^;]+)/);
    if (match) sessions.delete(match[1]);
    res.writeHead(302, { 'Set-Cookie': 'panel_session=; HttpOnly; Path=/; Max-Age=0', Location: '/login' });
    res.end();
    return;
  }

  // Reverse proxy to n8n — public, no auth required
  // Auto-injects n8n auth cookie if missing so user never needs to log into n8n manually
  if (isN8NProxyRequest(urlPath)) {
    log(req.method, urlPath, '→n8n-proxy');
    const strip = urlPath.startsWith('/n8n') ? '/n8n' : null;
    const hasN8nCookie = (req.headers.cookie || '').includes('n8n-auth=');
    if (!hasN8nCookie) {
      getN8nToken().then((token) => {
        const extra = token ? { cookie: (req.headers.cookie ? req.headers.cookie + '; ' : '') + `n8n-auth=${token}` } : {};
        proxyTo(req, res, N8N_HOST, N8N_PORT, strip, extra);
      });
    } else {
      proxyTo(req, res, N8N_HOST, N8N_PORT, strip);
    }
    return;
  }

  // ── Sklep Bartnik — public, no auth ─────────────────────────────────────
  if (urlPath === '/sklep' || urlPath.startsWith('/sklep/')) {
    const subPath = urlPath === '/sklep' ? '/index.html' : urlPath.slice('/sklep'.length);
    // Security: block path traversal
    const filePath = path.resolve(SKLEP_DIR, '.' + subPath);
    if (!filePath.startsWith(path.resolve(SKLEP_DIR))) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(data);
    });
    return;
  }

  // ── Sklep Products API ───────────────────────────────────────────────────
  if (urlPath === '/sklep-api/products') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') {
      fs.readFile(PRODUCTS_FILE, 'utf8', (err, data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(err ? JSON.stringify({ products: [] }) : data);
      });
      return;
    }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.products)) throw new Error('Invalid');
          fs.writeFile(PRODUCTS_FILE, JSON.stringify(data), 'utf8', (err) => {
            sendJSON(res, err ? 500 : 200, err ? { error: 'Write failed' } : { ok: true });
          });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // ── Sklep Events API — GET public, POST wymaga klucza ───────────────────
  if (urlPath === '/sklep-api/events') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Secret-Key');

    if (req.method === 'OPTIONS') {
      res.writeHead(204); res.end(); return;
    }

    if (req.method === 'GET') {
      log(req.method, urlPath, 'sklep-api');
      fs.readFile(EVENTS_FILE, 'utf8', (err, data) => {
        if (err) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ events: [] }));
          return;
        }
        try {
          const parsed = JSON.parse(data);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(parsed));
        } catch {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ events: [] }));
        }
      });
      return;
    }

    if (req.method === 'POST') {
      log(req.method, urlPath, 'sklep-api');
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.events)) throw new Error('Invalid format');
          const json = JSON.stringify(data, null, 2);
          fs.writeFile(EVENTS_FILE, json, 'utf8', (err) => {
            if (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Write failed' }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          });
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    res.writeHead(405); res.end(); return;
  }

  // ── Sklep Admin Hash API ────────────────────────────────────────────────────
  if (urlPath === '/sklep-api/admin-hash') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'GET') { sendJSON(res, 200, { hash: loadBartnikHash() }); return; }
    if (req.method === 'POST') {
      const key = req.headers['x-secret-key'] || '';
      if (key !== EVENTS_SECRET) { sendJSON(res, 403, { error: 'Unauthorized' }); return; }
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!data.hash || typeof data.hash !== 'string') throw new Error('Invalid');
          saveBartnikHash(data.hash);
          sendJSON(res, 200, { ok: true });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  // ── Sklep Form — public POST endpoint ─────────────────────────────────────
  if (urlPath === '/sklep-api/form' && req.method === 'POST') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    log(req.method, urlPath, 'sklep-api/form');
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const cfg = loadFormsConfig();
        const payload = { ...data, recipient: cfg.recipient };
        const payloadStr = JSON.stringify(payload);
        const webhookRes = await fetchURL(
          `http://${N8N_HOST}:${N8N_PORT}/webhook/bartnik-form`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payloadStr) }, body: payloadStr, timeout: 10000 }
        );
        if (webhookRes.status >= 200 && webhookRes.status < 300) {
          sendJSON(res, 200, { ok: true });
        } else {
          sendJSON(res, 502, { error: 'Webhook error: ' + webhookRes.status });
        }
      } catch (e) {
        sendJSON(res, 500, { error: e.message });
      }
    });
    return;
  }
  if (urlPath === '/sklep-api/form' && req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.writeHead(204); res.end(); return;
  }

  // ── Sklep AI description generation proxy ─────────────────────────────────
  if (urlPath === '/sklep-api/generate-desc' && req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.writeHead(204); res.end(); return;
  }
  if (urlPath === '/sklep-api/generate-desc' && req.method === 'POST') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', async () => {
      try {
        const { name, category, key, provider = 'claude' } = JSON.parse(body);
        if (!key || !name) { sendJSON(res, 400, { error: 'Missing name or key' }); return; }
        const prompt = `Napisz krótki opis (2-3 zdania, max 90 słów) produktu pszczelarskiego z ekologicznej pasieki Bartnik Bartek z Pelplina (Polska). Produkt: "${name}", typ: ${category||''}. Opis ma być naturalny, zachęcający, podkreślający lokalność i jakość. Odpowiedz TYLKO opisem, bez wstępu i bez zakończenia.`;
        let text = '';

        if (provider === 'claude') {
          const payload = JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 200, messages: [{ role: 'user', content: prompt }] });
          const r = await fetchURL('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Length': Buffer.byteLength(payload) },
            body: payload, timeout: 20000,
          });
          if (r.status !== 200) { sendJSON(res, r.status, { error: 'Claude error ' + r.status + ': ' + r.body.slice(0,200) }); return; }
          text = JSON.parse(r.body).content?.[0]?.text || '';

        } else if (provider === 'gemini') {
          const payload = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 200 } });
          const r = await fetchURL(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
            body: payload, timeout: 20000,
          });
          if (r.status !== 200) { sendJSON(res, r.status, { error: 'Gemini error ' + r.status + ': ' + r.body.slice(0,200) }); return; }
          text = JSON.parse(r.body).candidates?.[0]?.content?.parts?.[0]?.text || '';

        } else if (provider === 'alibaba') {
          const payload = JSON.stringify({ model: 'qwen-turbo', messages: [{ role: 'user', content: prompt }], max_tokens: 200 });
          const r = await fetchURL('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key, 'Content-Length': Buffer.byteLength(payload) },
            body: payload, timeout: 20000,
          });
          if (r.status !== 200) { sendJSON(res, r.status, { error: 'Alibaba error ' + r.status + ': ' + r.body.slice(0,200) }); return; }
          text = JSON.parse(r.body).choices?.[0]?.message?.content || '';

        } else {
          sendJSON(res, 400, { error: 'Unknown provider: ' + provider }); return;
        }

        // Strip any HTML tags (mainly Alibaba may return them)
        text = text.replace(/<[^>]+>/g, '').trim();
        sendJSON(res, 200, { text });
      } catch (e) { sendJSON(res, 500, { error: e.message }); }
    });
    return;
  }

  // ComfyUI proxy — before auth (serwer_comfy.py has its own auth)
  if (urlPath === '/comfyui' || urlPath.startsWith('/comfyui/')) {
    log(req.method, urlPath, '→comfyui');
    proxyWithRewrite(req, res, COMFY_HOST, COMFY_PANEL_PORT, '/comfyui');
    return;
  }

  // ComfyUI image routes — /mobile_image/ and /gallery_thumb/ returned by serwer_comfy.py API
  if (urlPath.startsWith('/mobile_image/') || urlPath.startsWith('/gallery_thumb/')) {
    log(req.method, urlPath, '→comfyui-img');
    proxyTo(req, res, COMFY_HOST, COMFY_PANEL_PORT, null);
    return;
  }

  // ── Auth: guard all other routes ─────────────────────────────────────────
  if (!checkSession(req)) {
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
    } else {
      res.writeHead(302, { Location: '/login' });
      res.end();
    }
    log(req.method, urlPath, '→401');
    return;
  }

  // Panel API routes
  if (urlPath === '/panel-api/status') {
    log(req.method, urlPath, 'api');
    handleStatus(res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/weather') {
    log(req.method, urlPath, 'api');
    handleWeather(req, res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/forms-config') {
    log(req.method, urlPath, 'api');
    if (req.method === 'GET') {
      sendJSON(res, 200, loadFormsConfig());
      return;
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (!data.recipient || !data.recipient.includes('@')) {
            sendJSON(res, 400, { error: 'Nieprawidłowy adres e-mail' }); return;
          }
          const cfg = { ...loadFormsConfig(), ...data };
          saveFormsConfig(cfg);
          sendJSON(res, 200, { ok: true, config: cfg });
        } catch (e) { sendJSON(res, 400, { error: e.message }); }
      });
      return;
    }
  }

  if (urlPath === '/panel-api/news' && req.method === 'GET') {
    log(req.method, urlPath, 'api');
    handleNews(res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/news/keywords') {
    log(req.method, urlPath, 'api');
    handleNewsKeywords(req, res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/ha' && req.method === 'GET') {
    log(req.method, urlPath, 'api');
    handleHA(res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/ha/states' && req.method === 'GET') {
    log(req.method, urlPath, 'api');
    handleHAStates(req, res).catch(e => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/ha/call' && req.method === 'POST') {
    log(req.method, urlPath, 'api');
    handleHACall(req, res);
    return;
  }

  // GET /panel-api/ha/lights/toggle/:entity_id
  const toggleMatch = urlPath.match(/^\/panel-api\/ha\/lights\/toggle\/(.+)$/);
  if (toggleMatch && req.method === 'GET') {
    const entityId = decodeURIComponent(toggleMatch[1]);
    log(req.method, urlPath, 'api');
    handleLightToggle(res, entityId).catch((e) => sendError(res, 500, e.message));
    return;
  }

  // ComfyUI control
  // HLS proxy — must be after auth check but keep it simple, session required
  if (urlPath === '/panel-api/hls-proxy') {
    log(req.method, urlPath, 'hls-proxy');
    handleHLSProxy(req, res);
    return;
  }

  if (urlPath === '/iptv') {
    res.writeHead(302, { Location: '/iptv.html' });
    res.end();
    return;
  }

  if (urlPath === '/panel-api/epg/update' && req.method === 'POST') {
    log(req.method, urlPath, 'api');
    handleEPGUpdateRequest(req, res);
    return;
  }

  if (urlPath === '/panel-api/epg/update-status' && req.method === 'GET') {
    sendJSON(res, 200, epgUpdateStatus);
    return;
  }

  if (urlPath === '/panel-api/epg' && req.method === 'GET') {
    log(req.method, urlPath, 'api');
    handleEPGRequest(req, res).catch(e => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/iptv' && req.method === 'GET') {
    log(req.method, urlPath, 'api');
    handleIPTV(res);
    return;
  }

  if (urlPath === '/panel-api/claude' && req.method === 'POST') {
    log(req.method, urlPath, 'api');
    handleClaudeChat(req, res).catch(e => sendError(res, 500, e.message));
    return;
  }

  if (urlPath === '/panel-api/comfy/start') {
    log(req.method, urlPath, 'api');
    handleComfyStart(res).catch((e) => sendError(res, 500, e.message));
    return;
  }
  if (urlPath === '/panel-api/comfy/stop') {
    log(req.method, urlPath, 'api');
    handleComfyStop(res).catch((e) => sendError(res, 500, e.message));
    return;
  }
  if (urlPath === '/panel-api/comfy/status') {
    log(req.method, urlPath, 'api');
    handleComfyStatus(res).catch((e) => sendError(res, 500, e.message));
    return;
  }

  // Static files
  log(req.method, urlPath, 'static');
  serveStatic(req, res, urlPath);
});

server.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════╗`);
  console.log(`║   Panel Domowy Server - port ${PORT}   ║`);
  console.log(`╚══════════════════════════════════════╝`);
  console.log(`Static files: ${STATIC_DIR}`);
  console.log(`Proxying to n8n: http://${N8N_HOST}:${N8N_PORT}`);
  console.log(`Started at: ${new Date().toISOString()}\n`);
});

server.on('error', (err) => {
  console.error('Server error:', err);
});
