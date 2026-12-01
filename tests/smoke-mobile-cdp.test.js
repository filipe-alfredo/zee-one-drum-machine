import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, stat, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const BROWSER_CANDIDATES = [
  process.env.CDP_BROWSER,
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
].filter(Boolean);

async function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    try {
      const s = await stat(candidate);
      if (s.isFile()) return candidate;
    } catch (_) {}
  }
  return null;
}

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.wav', 'audio/wav'],
]);

function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      let rel = urlPath.replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      let filePath = path.resolve(ROOT, rel);
      if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      let data;
      try {
        data = await readFile(filePath);
      } catch (_) {
        filePath = path.join(filePath, 'index.html');
        data = await readFile(filePath);
      }
      res.writeHead(200, { 'Content-Type': MIME.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (_) {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function waitForWsUrl(proc, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for browser CDP endpoint. Output:\n${buf.slice(-500)}`));
    }, timeoutMs);
    const onData = chunk => {
      buf += String(chunk);
      const match = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        proc.stderr.off('data', onData);
        proc.stdout.off('data', onData);
        resolve(match[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Browser exited before CDP ready (code ${code}). Output:\n${buf.slice(-500)}`));
    });
  });
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
  }
  open() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', e => reject(e.error || new Error('WebSocket error')));
      ws.addEventListener('message', event => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      });
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = sessionId ? { id, sessionId, method, params } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  close() {
    try { this.ws && this.ws.close(); } catch (_) {}
  }
}

async function waitFor(fn, { timeoutMs = 15000, intervalMs = 150 } = {}) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) { lastErr = e; }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timeout${lastErr ? `: ${lastErr.message}` : ''}`);
}

test('mobile smoke: app loads and key UI renders (CDP)', { timeout: 60000 }, async t => {
  const browser = await findBrowser();
  if (!browser) {
    t.skip('No CDP browser found. Set CDP_BROWSER or install Edge/Chrome.');
    return;
  }
  if (typeof WebSocket === 'undefined') {
    t.skip('Global WebSocket unavailable in this Node runtime.');
    return;
  }

  const server = await startStaticServer();
  const port = server.address().port;
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'zeeone-cdp-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];
  const proc = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  let cdp;
  try {
    const wsUrl = await waitForWsUrl(proc);
    cdp = new Cdp(wsUrl);
    await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    const ssend = (method, params) => cdp.send(method, params, sessionId);
    await ssend('Runtime.enable');
    await ssend('Page.enable');

    await ssend('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 3, mobile: true,
    });
    await ssend('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

    await ssend('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await waitFor(async () => {
      const r = await ssend('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      return r.result && r.result.value === 'complete';
    }, { timeoutMs: 20000 });

    await waitFor(async () => {
      const r = await ssend('Runtime.evaluate', {
        expression: `JSON.stringify({
          hasMatrix: !!document.getElementById('sequencerMatrix'),
          hasPlay: !!document.getElementById('btnPlay'),
          hasSidebar: !!document.getElementById('patternsSidebar'),
        })`,
        returnByValue: true,
      });
      const v = JSON.parse(r.result.value);
      return v.hasMatrix && v.hasPlay && v.hasSidebar;
    }, { timeoutMs: 20000 });

    const check = await ssend('Runtime.evaluate', {
      expression: `JSON.stringify({
        title: document.title,
        hasMatrix: !!document.getElementById('sequencerMatrix'),
        hasPlay: !!document.getElementById('btnPlay'),
        hasSidebar: !!document.getElementById('patternsSidebar'),
        hasLoopPanel: !!document.getElementById('loopPanel'),
        sidebarCollapsed: document.body.classList.contains('sidebar-collapsed'),
        viewportWidth: window.innerWidth,
      })`,
      returnByValue: true,
    });
    const v = JSON.parse(check.result.value);
    assert.equal(v.hasMatrix, true, 'sequencer matrix should render');
    assert.equal(v.hasPlay, true, 'play button should exist');
    assert.equal(v.hasSidebar, true, 'patterns sidebar should exist');
    assert.equal(v.hasLoopPanel, true, 'loop panel should exist');
    assert.ok(v.viewportWidth <= 640, `expected mobile viewport, got ${v.viewportWidth}`);
    assert.equal(v.sidebarCollapsed, true, 'sidebar should be collapsed by default on mobile viewport');
  } finally {
    try { cdp && cdp.close(); } catch (_) {}
    try { proc.kill(); } catch (_) {}
    await new Promise(r => setTimeout(r, 300));
    try { await new Promise(res => server.close(res)); } catch (_) {}
    try { await rm(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
});
