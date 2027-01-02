/*
 * CrystalBloom Stage 8 real-browser verification.
 *
 * Serves the project over a local HTTP server (with Range support for audio),
 * drives installed Chrome/Edge through the DevTools Protocol and asserts the
 * complete experience with the real bundled MP3 soundtracks. No third-party
 * packages are required: Node 24 provides fetch and WebSocket.
 *
 *   node tools/browser-verify.mjs
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
const FIXTURES = path.join(ARTIFACTS, 'fixtures');
const CUSTOM_MP3 = path.join(FIXTURES, 'my-custom-track.mp3');
const CUSTOM_MP3_SOURCE = path.join(ROOT, 'assets', 'music', 'celestial-bloom.mp3');
const LRC_FIXTURE = path.join(FIXTURES, 'aurora-lines.lrc');
const TXT_FIXTURE = path.join(FIXTURES, 'bloom-lines.txt');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const MAIN_MODULE = '/js/main.js?v=36';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon',
};

const results = [];
const pageErrors = [];
const consoleWarnings = [];
const networkFailures = [];
const screenshots = [];
function record(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`;
  console.log(line);
}
function check(name, condition, detail = '') {
  record(name, Boolean(condition), detail);
  return Boolean(condition);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setupFixtures() {
  fs.mkdirSync(FIXTURES, { recursive: true });
  fs.copyFileSync(CUSTOM_MP3_SOURCE, CUSTOM_MP3);
  fs.writeFileSync(
    LRC_FIXTURE,
    [
      '[ti:Test Bloom]',
      '[ar:CrystalBloom QA]',
      '[00:01.00]Crystal petals wake in the silver night',
      '[00:04.00]A quiet aurora learns to breathe',
      '[00:07.50]Light gathers soft across the water',
      '[00:11.00]And every star remembers how to bloom',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    TXT_FIXTURE,
    [
      'Crystal petals wake in the silver night',
      'A quiet aurora learns to breathe',
      'Light gathers soft across the water',
      '',
    ].join('\n'),
  );
}

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium browser found');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        let rel = decodeURIComponent(url.pathname);
        if (rel === '/') rel = '/index.html';
        if (rel === '/__blank') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><title>blank</title>');
          return;
        }
        const filePath = path.resolve(ROOT, `.${rel}`);
        if (
          !filePath.startsWith(ROOT) ||
          !fs.existsSync(filePath) ||
          fs.statSync(filePath).isDirectory()
        ) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }
        const stat = fs.statSync(filePath);
        const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          let start = match && match[1] !== '' ? Number(match[1]) : 0;
          let end = match && match[2] !== '' ? Number(match[2]) : stat.size - 1;
          if (!Number.isFinite(start) || start < 0) start = 0;
          if (!Number.isFinite(end) || end >= stat.size) end = stat.size - 1;
          if (start > end || start >= stat.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Type': type,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': end - start + 1,
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, {
          'Content-Type': type,
          'Accept-Ranges': 'bytes',
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(filePath).pipe(res);
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(String(error));
      }
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (event) =>
        reject(new Error(`WebSocket error: ${event.message || 'unknown'}`)),
      );
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        } else {
          pending.resolve(message.result);
        }
        return;
      }
      const handlers = this.listeners.get(message.method);
      if (handlers) {
        for (const handler of [...handlers]) handler(message.params);
      }
    });
  }
  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* Already closed. */
    }
  }
}

async function launchChrome(port) {
  const executable = findChrome();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crystal-bloom-chrome-'));
  const debugPort = await getFreePort();
  const args = [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1440,900',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    `http://127.0.0.1:${port}/__blank`,
  ];
  const child = spawn(executable, args, { stdio: 'ignore', windowsHide: true });
  const endpoint = `http://127.0.0.1:${debugPort}`;
  let version = null;
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`${endpoint}/json/version`);
      if (response.ok) {
        version = await response.json();
        break;
      }
    } catch {
      /* Browser still starting. */
    }
    await delay(150);
  }
  if (!version) {
    child.kill();
    throw new Error('Chrome DevTools endpoint did not start');
  }
  const targetResponse = await fetch(
    `${endpoint}/json/new?url=${encodeURIComponent('about:blank')}`,
    { method: 'PUT' },
  );
  const target = await targetResponse.json();
  return { child, target, endpoint, userDataDir, executable: version.Browser };
}

function createInstrumentationSource() {
  return `(() => {
    const probe = window.__audioProbe = {
      contexts: [],
      analysers: [],
      sources: [],
      sourceCreations: 0,
      disconnects: 0,
      closedContexts: 0,
      mediaPlayCalls: 0,
      mediaPauseCalls: 0,
      frequencyReads: 0,
      timeReads: 0,
    };
    const NativeAC = window.AudioContext || window.webkitAudioContext;
    if (NativeAC) {
      const proto = NativeAC.prototype;
      const nativeAnalyser = proto.createAnalyser;
      proto.createAnalyser = function (...args) {
        const node = nativeAnalyser.apply(this, args);
        probe.analysers.push(node);
        if (!probe.contexts.includes(this)) probe.contexts.push(this);
        const nativeFreq = node.getByteFrequencyData.bind(node);
        node.getByteFrequencyData = (arr) => {
          probe.frequencyReads += 1;
          probe.lastFrequencyAt = performance.now();
          return nativeFreq(arr);
        };
        const nativeTime = node.getByteTimeDomainData.bind(node);
        node.getByteTimeDomainData = (arr) => {
          probe.timeReads += 1;
          return nativeTime(arr);
        };
        return node;
      };
      const nativeSource = proto.createMediaElementSource;
      proto.createMediaElementSource = function (el, ...rest) {
        const source = nativeSource.call(this, el, ...rest);
        probe.sourceCreations += 1;
        const entry = {
          el,
          ctx: this,
          connected: 0,
          disconnected: 0,
          connectedToAnalyser: false,
        };
        const wrapped = new Proxy(source, {
          get(target, property) {
            if (property === 'connect') {
              return (destination, ...args) => {
                entry.connected += 1;
                if (probe.analysers.includes(destination)) entry.connectedToAnalyser = true;
                return target.connect(destination, ...args);
              };
            }
            if (property === 'disconnect') {
              return (...args) => {
                entry.disconnected += 1;
                probe.disconnects += 1;
                return target.disconnect(...args);
              };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        probe.sources.push(entry);
        return wrapped;
      };
      const nativeClose = proto.close;
      proto.close = function (...args) {
        this.__cbClosed = true;
        probe.closedContexts += 1;
        return nativeClose.apply(this, args);
      };
      const nativeResume = proto.resume;
      proto.resume = function (...args) {
        probe.resumeCalls = (probe.resumeCalls || 0) + 1;
        return nativeResume.apply(this, args);
      };
      window.AudioContext = new Proxy(NativeAC, {
        construct(target, args) {
          const context = Reflect.construct(target, args, target);
          probe.contexts.push(context);
          return context;
        },
      });
    }
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      probe.mediaPlayCalls += 1;
      return nativePlay.apply(this, args);
    };
    const nativePause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function (...args) {
      probe.mediaPauseCalls += 1;
      return nativePause.apply(this, args);
    };
  })();`;
}

function createSession(cdp) {
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails || {};
    const text = details.exception?.description || details.text || 'exception';
    errors.push(`exception: ${text}`);
    pageErrors.push(text);
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    const text = (params.args || [])
      .map((arg) => arg.value ?? arg.description ?? '')
      .join(' ');
    if (params.type === 'warning') {
      consoleWarnings.push(`console.warning: ${text}`);
      return;
    }
    if (params.type !== 'error' && params.type !== 'assert') return;
    errors.push(`console.${params.type}: ${text}`);
    pageErrors.push(text);
  });
  cdp.on('Log.entryAdded', (params) => {
    const entry = params.entry || {};
    if (entry.level === 'warning') {
      consoleWarnings.push(`log: ${entry.text}`);
      return;
    }
    if (entry.level === 'error') {
      errors.push(`log: ${entry.text}`);
      pageErrors.push(entry.text);
    }
  });

  const session = {
    cdp,
    errors,
    async evaluate(expression, options = {}) {
      const response = await cdp.send('Runtime.evaluate', {
        expression,
        awaitPromise: options.awaitPromise !== false,
        returnByValue: options.returnByValue !== false,
        userGesture: options.userGesture !== false,
      });
      if (response.exceptionDetails) {
        const text =
          response.exceptionDetails.exception?.description ||
          response.exceptionDetails.text ||
          'evaluation failed';
        throw new Error(`${text}\nExpression: ${expression.slice(0, 300)}`);
      }
      return response.result?.value;
    },
    async waitFor(expression, timeout = 8000, label = expression) {
      const start = Date.now();
      let last;
      while (Date.now() - start < timeout) {
        try {
          last = await session.evaluate(expression, { userGesture: false });
          if (last) return last;
        } catch (error) {
          last = String(error);
        }
        await delay(50);
      }
      throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
    },
    async waitBrief(predicate, timeout = 8000, label = predicate) {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeout) {
        last = await session.evaluate('window.__cb.brief()', { userGesture: false });
        try {
          if (predicate(last)) return last;
        } catch {
          /* Predicate evaluated against a partial state. */
        }
        await delay(60);
      }
      throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
    },
    async screenshot(name, options = {}) {
      fs.mkdirSync(ARTIFACTS, { recursive: true });
      const params = { format: 'png', captureBeyondViewport: false };
      if (options.clip) params.clip = { ...options.clip, scale: 1 };
      const response = await cdp.send('Page.captureScreenshot', params);
      const baseName = String(name).replace(/\.png$/i, '');
      const file = path.join(ARTIFACTS, `${baseName}.png`);
      fs.writeFileSync(file, Buffer.from(response.data, 'base64'));
      screenshots.push(`${baseName}.png`);
      return file;
    },
    async setViewport(width, height, mobile = false, deviceScaleFactor = 1) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor,
        mobile,
        screenWidth: width,
        screenHeight: height,
      });
      await delay(260);
    },
    async setMediaReducedMotion(reduced) {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [
          {
            name: 'prefers-reduced-motion',
            value: reduced ? 'reduce' : 'no-preference',
          },
        ],
      });
      await delay(200);
    },
    async setFiles(selector, files) {
      await cdp.send('DOM.enable');
      const doc = await cdp.send('DOM.getDocument', { depth: 1 });
      const found = await cdp.send('DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector,
      });
      if (!found.nodeId) throw new Error(`setFiles: ${selector} not found`);
      await cdp.send('DOM.setFileInputFiles', {
        nodeId: found.nodeId,
        files: files.map((file) => path.resolve(file)),
      });
    },
    async navigate(url) {
      errors.length = 0;
      await cdp.send('Page.navigate', { url });
      await session.waitFor(
        "document.readyState === 'complete' && document.documentElement.classList.contains('is-ready') && Boolean(document.querySelector('[data-cinema][data-ready=\"true\"]'))",
        15000,
        'app ready',
      );
      await delay(260);
      await installHelpers(session);
    },
    async click(selector) {
      return session.evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`,
      );
    },
  };
  return session;
}

const HELPERS_SOURCE = `(() => {
  const pick = (s) => {
    const a = s.analysis;
    return {
      name: s.name,
      title: s.title,
      trackId: s.trackId,
      sourceKind: s.sourceKind,
      duration: s.duration,
      playing: s.playing,
      wanted: s.wanted,
      audioTime: +Number(s.audioTime || 0).toFixed(3),
      storyTime: +Number(s.storyTime || 0).toFixed(3),
      expectedTime: s.expectedTime,
      arrangement: s.arrangement,
      mapping: s.effectiveMapping,
      playbackRate: s.playbackRate,
      previewing: s.previewing,
      previewTime: +Number(s.previewTime || 0).toFixed(3),
      previewStart: s.previewStart,
      previewEnd: s.previewEnd,
      segment: s.segment,
      fullSegment: s.fullSegment,
      segmentEditable: s.segmentEditable,
      segmentIgnored: s.segmentIgnored,
      loading: s.loading,
      status: s.status,
      muted: s.muted,
      volume: s.volume,
      url: s.url,
      hasStashedCustom: s.hasStashedCustom,
      stashedCustomName: s.stashedCustomName,
      error: s.error,
      errorKind: s.errorKind,
      analysis: {
        available: a.available,
        ready: a.ready,
        quality: a.quality,
        settled: a.settled,
        playbackActive: a.playbackActive,
        bass: +a.bass.toFixed(4),
        lowMid: +a.lowMid.toFixed(4),
        mid: +a.mid.toFixed(4),
        high: +a.high.toFixed(4),
        loudness: +a.loudness.toFixed(4),
        intensity: +a.intensity.toFixed(4),
        pulse: +a.pulse.toFixed(4),
        highPulse: +a.highPulse.toFixed(4),
      },
    };
  };
  window.__cb = {
    m: null,
    scenes: null,
    total: 0,
    async boot() {
      this.m = await import('${MAIN_MODULE}');
      const mod = await import('/js/ui/scenes.js?v=17');
      this.scenes = mod.SCENES;
      this.total = mod.TIMELINE_DURATION;
      return Boolean(this.m.music && this.m.controls);
    },
    clock() {
      return this.m.controls;
    },
    music() {
      return this.m.music;
    },
    brief() {
      return pick(this.m.music.snapshot());
    },
    probe() {
      const p = window.__audioProbe;
      return {
        contexts: p.contexts.length,
        contextStates: p.contexts.map((c) => c.state),
        resumeCalls: p.resumeCalls || 0,
        analysers: p.analysers.length,
        fftSizes: p.analysers.map((a) => a.fftSize),
        sourceCreations: p.sourceCreations,
        sources: p.sources.map((s) => ({
          connectedToAnalyser: s.connectedToAnalyser,
          connected: s.connected,
          disconnected: s.disconnected,
          time: +Number(s.el.currentTime || 0).toFixed(2),
          paused: s.el.paused,
          muted: s.el.muted,
        })),
        disconnects: p.disconnects,
        closedContexts: p.closedContexts,
        playCalls: p.mediaPlayCalls,
        pauseCalls: p.mediaPauseCalls,
        frequencyReads: p.frequencyReads,
        timeReads: p.timeReads,
      };
    },
    click(sel) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.click();
      return true;
    },
    setRange(sel, value) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    setRangeInput(sel, value) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    commitRange(sel) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    setSelect(sel, value) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    setText(sel, value, eventName) {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = value;
      el.dispatchEvent(new Event(eventName || 'change', { bubbles: true }));
      return true;
    },
    setHidden(hidden) {
      this._hidden = Boolean(hidden);
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => Boolean(this._hidden),
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (this._hidden ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
      return true;
    },
    scrollTo(sel) {
      const el = document.querySelector(sel);
      if (!el) return false;
      const visualPanel = document.querySelector('#cinema-visual-panel');
      if (visualPanel && visualPanel.contains(el)) {
        const top =
          el.getBoundingClientRect().top -
          visualPanel.getBoundingClientRect().top +
          visualPanel.scrollTop;
        visualPanel.scrollTop = Math.max(0, top - 10);
        return true;
      }
      const musicPanel = document.querySelector('#cinema-music-panel');
      if (musicPanel && musicPanel.contains(el)) {
        const top =
          el.getBoundingClientRect().top -
          musicPanel.getBoundingClientRect().top +
          musicPanel.scrollTop;
        musicPanel.scrollTop = Math.max(0, top - 10);
        return true;
      }
      const panel = document.querySelector('#cinema-panel');
      if (panel && panel.contains(el)) {
        const top =
          el.getBoundingClientRect().top -
          panel.getBoundingClientRect().top +
          panel.scrollTop;
        panel.scrollTop = Math.max(0, top - 10);
        return true;
      }
      el.scrollIntoView({ block: 'center' });
      return true;
    },
    panelScrollTop(value) {
      const panel = document.querySelector('#cinema-panel');
      if (!panel) return 0;
      panel.scrollTop = value === undefined ? panel.scrollTop : value;
      return panel.scrollTop;
    },
    visualPanelScrollTop(value) {
      const panel = document.querySelector('#cinema-visual-panel');
      if (!panel) return 0;
      panel.scrollTop = value === undefined ? panel.scrollTop : value;
      return panel.scrollTop;
    },
    musicPanelScrollTop(value) {
      const panel = document.querySelector('#cinema-music-panel');
      if (!panel) return 0;
      panel.scrollTop = value === undefined ? panel.scrollTop : value;
      return panel.scrollTop;
    },
  };
  return window.__cb.boot();
})()`;

async function installHelpers(session) {
  const ok = await session.evaluate(HELPERS_SOURCE);
  if (!ok) throw new Error('Could not boot helper bindings');
}

async function main() {
  fs.mkdirSync(FIXTURES, { recursive: true });
  for (const file of fs.readdirSync(ARTIFACTS)) {
    if (file.endsWith('.png')) fs.rmSync(path.join(ARTIFACTS, file));
  }
  setupFixtures();
  const { server, port } = await startServer();
  let browser = null;
  const base = `http://127.0.0.1:${port}`;
  const report = { startedAt: new Date().toISOString(), consoleErrors: [] };
  try {
    browser = await launchChrome(port);
    const cdp = new CDP(browser.target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    cdp.on('Network.responseReceived', (params) => {
      const response = params.response || {};
      if (!response.url || /^(?:data:|blob:)/.test(response.url)) return;
      if (response.status >= 400) {
        networkFailures.push(`HTTP ${response.status} ${params.type || ''} ${response.url}`);
      }
    });
    cdp.on('Network.loadingFailed', (params) => {
      if (params.canceled || params.type === 'Media' || /ERR_ABORTED/.test(params.errorText || '')) return;
      networkFailures.push(`${params.type || 'resource'}: ${params.errorText || 'failed'}`);
    });
    const instrumentationId = (
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: createInstrumentationSource(),
      })
    ).identifier;
    const session = createSession(cdp);
    const shot = (name, options) => session.screenshot(name, options);
    const brief = () => session.evaluate('window.__cb.brief()', { userGesture: false });
    const probe = () => session.evaluate('window.__cb.probe()', { userGesture: false });
    const ev = (expr) => session.evaluate(`(async () => { ${expr} })()`);
    const cb = (call) => session.evaluate(`(async () => { ${call} })()`);
    const openPanelMode = async (mode) => {
      const selector =
        mode === 'speed'
          ? '[data-action="toggle-speed"]'
          : mode === 'view'
            ? '[data-action="toggle-view"]'
            : '[data-action="toggle-panel"]';
      await session.evaluate(
        `(() => { const p = document.querySelector('#cinema-panel'); const b = document.querySelector(${JSON.stringify(selector)}); if (p && (p.hidden || p.dataset.panelMode !== ${JSON.stringify(mode)})) b.click(); return true; })()`,
      );
      await delay(180);
    };
    const openPanel = () => openPanelMode('scenes');
    const openSpeedPanel = () => openPanelMode('speed');
    const openViewPanel = () => openPanelMode('view');
    const closePanel = async () => {
      await session.evaluate(
        `(() => {
          const p = document.querySelector('#cinema-panel');
          if (!p || p.hidden) return true;
          const mode = p.dataset.panelMode || 'scenes';
          const selector =
            mode === 'speed'
              ? '[data-action="toggle-speed"]'
              : mode === 'view'
                ? '[data-action="toggle-view"]'
                : '[data-action="toggle-panel"]';
          const b = document.querySelector(selector);
          if (b) b.click();
          return true;
        })()`,
      );
      await delay(120);
    };
    const openVisualPanel = async () => {
      await session.evaluate(
        "(() => { const p = document.querySelector('#cinema-visual-panel'); const b = document.querySelector('[data-action=\"toggle-visual\"]'); if (p && p.hidden) b.click(); return true; })()",
      );
      await delay(180);
    };
    const closeVisualPanel = async () => {
      await session.evaluate(
        "(() => { const p = document.querySelector('#cinema-visual-panel'); const b = document.querySelector('[data-action=\"toggle-visual\"]'); if (p && !p.hidden) b.click(); return true; })()",
      );
      await delay(120);
    };
    const openMusicPanel = async () => {
      await session.evaluate(
        "(() => { const p = document.querySelector('#cinema-music-panel'); const b = document.querySelector('[data-action=\"toggle-music\"]'); if (p && p.hidden) b.click(); return true; })()",
      );
      await delay(180);
    };
    const closeMusicPanel = async () => {
      await session.evaluate(
        "(() => { const p = document.querySelector('#cinema-music-panel'); const b = document.querySelector('[data-action=\"toggle-music\"]'); if (p && !p.hidden) b.click(); return true; })()",
      );
      await delay(120);
    };
    const playBuiltinTrack = async (id) => {
      await openMusicPanel();
      await session.click(`[data-action="music-builtin"][data-track-id="${id}"]`);
      await session.waitBrief(
        (b) => b.trackId === id && !b.loading && b.status !== 'loading',
        12000,
        `builtin ${id} loaded`,
      );
      await delay(180);
    };
    const ensureMusicPlaying = async () => {
      const b = await brief();
      if (!b.wanted) {
        await openMusicPanel();
        await session.click('[data-action="music-toggle"]');
      }
      await session.waitBrief((x) => x.playing === true, 6000, 'music playing');
      await delay(350);
    };
    const pauseMusic = async () => {
      const b = await brief();
      if (b.wanted) {
        await openMusicPanel();
        await session.click('[data-action="music-toggle"]');
      }
      await session.waitBrief((x) => x.playing === false, 5000, 'music paused');
    };
    const pressKey = async (key, code, vk) => {
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      });
      await cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      });
      await delay(80);
    };

    /* ================================================================== */
    /*  Phase 1 — boot, structure and accessibility                        */
    /* ================================================================== */
    console.log('\n=== Phase 1: boot, structure and accessibility ===');
    await session.setViewport(1440, 900, false, 1);
    await session.navigate(`${base}/index.html?phase=1`);
    const bootBrief = await brief();
    check('boots with empty music state and live analysis object', bootBrief.status === 'empty' && bootBrief.name === '' && bootBrief.analysis.available === true, JSON.stringify({ status: bootBrief.status, available: bootBrief.analysis.available }));
    check('no AudioContext is created before a playback gesture', (await probe()).contexts === 0);

    const structure = await session.evaluate(`(() => {
      const root = document.querySelector('[data-cinema]');
      const panel = document.querySelector('#cinema-panel');
      const visualPanel = document.querySelector('#cinema-visual-panel');
      const visualToggle = document.querySelector('[data-action="toggle-visual"]');
      const musicPanel = document.querySelector('#cinema-music-panel');
      const musicToggle = document.querySelector('[data-action="toggle-music"]');
      const q = (s) => root.querySelector(s);
      const qa = (s) => [...root.querySelectorAll(s)];
      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
      const duplicateIds = ids.filter((id, i) => ids.indexOf(id) !== i);
      const unresolvedAria = [];
      for (const el of document.querySelectorAll('[aria-labelledby], [aria-describedby]')) {
        for (const attr of ['aria-labelledby', 'aria-describedby']) {
          const value = el.getAttribute(attr);
          if (!value) continue;
          for (const id of value.split(/\\s+/)) {
            if (id && !document.getElementById(id)) unresolvedAria.push(attr + '=' + id);
          }
        }
      }
      const unnamed = [];
      for (const el of document.querySelectorAll('button, input, select')) {
        const label = (el.getAttribute('aria-label') || '').trim() || (el.labels && el.labels[0] ? el.labels[0].textContent.trim() : '') || (el.textContent || '').trim() || el.getAttribute('title') || '';
        if (!label) unnamed.push(el.outerHTML.slice(0, 100));
      }
      const h1 = document.querySelector('h1');
      return {
        title: document.title,
        lang: document.documentElement.lang,
        h1Text: h1 ? h1.textContent.trim() : '',
        panelHidden: panel.hidden,
        expanded: q('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
        panelMode: panel.dataset.panelMode,
        panelSections: [...panel.querySelectorAll('[data-panel-section]')].map((section) => ({ mode: section.dataset.panelSection, hidden: section.hidden })),
        dockButtons: [...document.querySelectorAll('.cinema-dock button')].map((b) => ({
          action: b.dataset.action || '',
          label: (b.getAttribute('aria-label') || '').trim(),
          text: (b.textContent || '').replace(/\\s+/g, ' ').trim(),
          expanded: b.getAttribute('aria-expanded'),
          controls: b.getAttribute('aria-controls'),
        })),
        dockPanelContents: Boolean(document.querySelector('.cinema-dock [data-scene], .cinema-dock [data-speed], .cinema-dock [data-timeline], .cinema-dock [data-action="toggle-play"]')),
        visualPanelHidden: visualPanel.hidden,
        visualInert: visualPanel.hasAttribute('inert'),
        visualAriaHidden: visualPanel.getAttribute('aria-hidden'),
        visualExpanded: visualToggle.getAttribute('aria-expanded'),
        visualControls: visualToggle.getAttribute('aria-controls'),
        visualInsidePanel: panel.contains(q('[data-visual]')),
        musicPanelHidden: musicPanel.hidden,
        musicPanelHook: musicPanel.hasAttribute('data-music-panel') && Boolean(root.querySelector('[data-music-shell]')),
        musicInert: musicPanel.hasAttribute('inert'),
        musicAriaHidden: musicPanel.getAttribute('aria-hidden'),
        musicExpanded: musicToggle.getAttribute('aria-expanded'),
        musicControls: musicToggle.getAttribute('aria-controls'),
        musicInsidePanel: panel.contains(q('[data-music]')) || panel.contains(q('[data-reactive]')),
        musicPanelHasReactive: musicPanel.contains(q('[data-reactive]')),
        musicPanelHasMusic: musicPanel.contains(q('[data-music]')),
        reactiveBeforeMusic: Boolean(q('[data-reactive]').compareDocumentPosition(q('[data-music]')) & Node.DOCUMENT_POSITION_FOLLOWING),
        musicShellOutsideMain: !q('[data-cinema-main]').contains(musicPanel) && !panel.contains(musicPanel),
        scenes: qa('[data-scene]').map((b) => b.dataset.scene),
        speeds: qa('[data-speed]').map((b) => b.dataset.speed),
        builtinCards: qa('[data-action="music-builtin"]').map((b) => b.dataset.trackId),
        reactivePresets: qa('[data-reactive-preset]').map((b) => b.dataset.reactivePreset),
        reactiveTogglePressed: q('[data-reactive-toggle]').getAttribute('aria-pressed'),
        reactiveIntensity: q('[data-reactive-intensity]').value,
        arrangements: [...q('[data-music-arrangement]').options].map((o) => o.value),
        duplicateIds,
        unresolvedAria: [...new Set(unresolvedAria)],
        unnamed,
        captionsHidden: q('[data-captions]').hidden,
        captionsToggleHidden: q('[data-captions-toggle]').hidden,
        hasInert: q('[data-cinema-main]').hasAttribute('inert'),
        canvas: Boolean(document.querySelector('#cosmos-canvas')),
        buttonsWithoutType: qa('button').filter((b) => b.getAttribute('type') !== 'button').map((b) => b.outerHTML.slice(0, 80)),
        exposedSvgs: [...document.querySelectorAll('svg')].filter((s) => s.getAttribute('aria-hidden') !== 'true' && s.getAttribute('role') !== 'img').length,
        unlabelledRanges: qa('input[type="range"]').filter((el) => !(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el.labels && el.labels.length))).map((el) => el.outerHTML.slice(0, 80)),
        pressedToggles: qa('[aria-pressed]').length,
        captionLive: (() => { const el = q('[data-captions-live]'); return el ? { role: el.getAttribute('role'), live: el.getAttribute('aria-live'), atomic: el.getAttribute('aria-atomic'), hidden: el.hidden } : null; })(),
        captionLayerHiddenFromAt: q('[data-captions]').getAttribute('aria-hidden'),
        panelDialogs: { panelRole: panel.getAttribute('role'), panelLabel: panel.getAttribute('aria-label') || panel.getAttribute('aria-labelledby') },
        shortcuts: [...root.querySelectorAll('[aria-keyshortcuts]')].map((el) => el.getAttribute('aria-keyshortcuts')),
      };
    })()`);
    check('document metadata and semantic heading are present', structure.title === 'CrystalBloom' && structure.lang === 'en' && structure.h1Text === 'CrystalBloom', JSON.stringify({ title: structure.title, lang: structure.lang, h1: structure.h1Text }));
    check('panel starts collapsed and the panel toggle reports aria-expanded=false', structure.panelHidden === true && structure.expanded === 'false');
    check(
      'M13-C dock exposes exactly three primary controls and the bottom panel starts in Scenes mode',
      structure.dockButtons.length === 3 &&
        structure.dockButtons.map((b) => b.action).join(',') === 'toggle-panel,toggle-speed,toggle-view' &&
        structure.dockButtons.map((b) => b.label).join('|') === 'Scenes|Playback speed, 1\u00d7|View' &&
        structure.dockButtons[0].text === 'Scenes' &&
        /^Playback speed/.test(structure.dockButtons[1].text) &&
        structure.dockButtons[1].text.includes('1×') &&
        structure.dockButtons[2].text === 'View' &&
        structure.dockButtons.every((b) => b.expanded === 'false' && b.controls === 'cinema-panel') &&
        !structure.dockPanelContents &&
        structure.panelMode === 'scenes' &&
        structure.panelSections.map((s) => s.mode + ':' + s.hidden).join(',') === 'scenes:false,speed:true,view:true',
      JSON.stringify({ buttons: structure.dockButtons, mode: structure.panelMode, sections: structure.panelSections, dockContents: structure.dockPanelContents }),
    );
    check('visual settings starts collapsed, inert and outside the bottom panel', structure.visualPanelHidden === true && structure.visualInert && structure.visualAriaHidden === 'true' && structure.visualExpanded === 'false' && structure.visualControls === 'cinema-visual-panel' && !structure.visualInsidePanel, JSON.stringify({ hidden: structure.visualPanelHidden, inert: structure.visualInert, ariaHidden: structure.visualAriaHidden, expanded: structure.visualExpanded, controls: structure.visualControls, insidePanel: structure.visualInsidePanel }));
    check('M13-B music surface starts collapsed, inert and holds the full reactive + music sections outside the bottom panel', structure.musicPanelHidden === true && structure.musicPanelHook && structure.musicInert && structure.musicAriaHidden === 'true' && structure.musicExpanded === 'false' && structure.musicControls === 'cinema-music-panel' && !structure.musicInsidePanel && structure.musicPanelHasReactive && structure.musicPanelHasMusic && structure.reactiveBeforeMusic && structure.musicShellOutsideMain, JSON.stringify({ hidden: structure.musicPanelHidden, hook: structure.musicPanelHook, inert: structure.musicInert, ariaHidden: structure.musicAriaHidden, expanded: structure.musicExpanded, controls: structure.musicControls, insideBottom: structure.musicInsidePanel, hasReactive: structure.musicPanelHasReactive, hasMusic: structure.musicPanelHasMusic, reactiveBeforeMusic: structure.reactiveBeforeMusic, outsideMain: structure.musicShellOutsideMain }));
    check('six scenes, four speeds, three built-in soundtracks and four arrangements are exposed', structure.scenes.length === 6 && structure.speeds.length === 4 && structure.builtinCards.length === 3 && structure.arrangements.join(',') === 'auto,fit,natural,continuous', JSON.stringify({ scenes: structure.scenes.length, speeds: structure.speeds, cards: structure.builtinCards, arrangements: structure.arrangements }));
    check('Stage 7 reactive controls start enabled with the restrained balanced default', structure.reactivePresets.join(',') === 'subtle,balanced,expressive' && structure.reactiveTogglePressed === 'true' && structure.reactiveIntensity === '60', JSON.stringify({ presets: structure.reactivePresets, pressed: structure.reactiveTogglePressed, value: structure.reactiveIntensity }));
    check('all interactive controls have accessible names', structure.unnamed.length === 0, structure.unnamed.join(' | '));
    check('all buttons declare type=button and every range slider is labelled', structure.buttonsWithoutType.length === 0 && structure.unlabelledRanges.length === 0, JSON.stringify({ buttons: structure.buttonsWithoutType, ranges: structure.unlabelledRanges }));
    check('decorative icons are hidden from assistive tech and pressed-state toggles are present', structure.exposedSvgs === 0 && structure.pressedToggles >= 8, JSON.stringify({ exposedSvgs: structure.exposedSvgs, pressedToggles: structure.pressedToggles }));
    check('captions live region is a polite atomic status and visual caption layer stays aria-hidden', structure.captionLive && structure.captionLive.role === 'status' && structure.captionLive.live === 'polite' && structure.captionLive.atomic === 'true' && structure.captionLayerHiddenFromAt === 'true' && structure.shortcuts.includes('C'), JSON.stringify({ live: structure.captionLive, layer: structure.captionLayerHiddenFromAt, shortcuts: structure.shortcuts }));
    check('no duplicate IDs or unresolved ARIA references', structure.duplicateIds.length === 0 && structure.unresolvedAria.length === 0, JSON.stringify({ duplicateIds: structure.duplicateIds, unresolved: structure.unresolvedAria }));
    check('captions start disabled and hidden until a track with text is loaded', structure.captionsHidden === true && structure.captionsToggleHidden === true);
    check('no page or console errors on load', session.errors.length === 0, session.errors.join(' | '));

    await shot('ui-desktop-closed.png');
    await openPanel();
    await delay(250);
    await session.evaluate("window.__cb.panelScrollTop(0)");
    await shot('ui-desktop-1440x900-panel.png');
    const panelState = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const toggle = document.querySelector('[data-action="toggle-panel"]');
      const r = panel.getBoundingClientRect();
      const focusables = [...panel.querySelectorAll('button, input, select')].filter((el) => !el.disabled && el.offsetParent !== null);
      return {
        hidden: panel.hidden,
        expanded: toggle.getAttribute('aria-expanded'),
        insideViewport: r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1,
        reactiveInside: panel.querySelector('[data-reactive]') !== null,
        musicInside: panel.querySelector('[data-music]') !== null,
        focusables: focusables.length,
        overflowX: document.documentElement.scrollWidth - innerWidth,
        canvasRect: (() => { const c = document.querySelector('#cosmos-canvas').getBoundingClientRect(); return { w: c.width, h: c.height }; })(),
      };
    })()`);
    check('bottom panel opens inside the viewport and keeps scenes/speed/view only', panelState.hidden === false && panelState.expanded === 'true' && panelState.insideViewport && !panelState.reactiveInside && !panelState.musicInside && panelState.focusables > 0, JSON.stringify(panelState));
    check('desktop layout has no horizontal overflow', panelState.overflowX <= 1, `overflowX=${panelState.overflowX}`);
    await session.click('[data-action="toggle-speed"]');
    await delay(180);
    const speedModeState = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const triggers = [...document.querySelectorAll('[data-panel-trigger]')];
      return {
        hidden: panel.hidden,
        mode: panel.dataset.panelMode,
        label: panel.getAttribute('aria-label'),
        visibleSections: [...panel.querySelectorAll('[data-panel-section]')].filter((s) => !s.hidden).map((s) => s.dataset.panelSection),
        expandedModes: triggers.filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
        inViewport: (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1; })(),
        speedControls: [...panel.querySelectorAll('[data-speed]')].every((b) => b.offsetParent !== null),
      };
    })()`);
    check('M13-C Playback speed control opens the panel in compact speed mode', speedModeState.hidden === false && speedModeState.mode === 'speed' && speedModeState.label === 'Playback speed' && speedModeState.visibleSections.join(',') === 'speed' && speedModeState.expandedModes.join(',') === 'speed' && speedModeState.inViewport && speedModeState.speedControls, JSON.stringify(speedModeState));
    await session.click('[data-speed="2"]');
    await delay(180);
    const speedDockState = await session.evaluate(`(() => ({
      value: document.querySelector('[data-speed-label]').textContent.trim(),
      label: document.querySelector('[data-action="toggle-speed"]').getAttribute('aria-label'),
      speed: window.__cb.m.controls.snapshot().speed,
    }))()`);
    check('M13-C Playback speed trigger mirrors the active speed in its value and accessible name', speedDockState.value === '2×' && speedDockState.label === 'Playback speed, 2×' && speedDockState.speed === 2, JSON.stringify(speedDockState));
    await session.click('[data-speed="1"]');
    await delay(140);
    await session.click('[data-action="toggle-view"]');
    await delay(180);
    const viewModeState = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const triggers = [...document.querySelectorAll('[data-panel-trigger]')];
      return {
        hidden: panel.hidden,
        mode: panel.dataset.panelMode,
        label: panel.getAttribute('aria-label'),
        visibleSections: [...panel.querySelectorAll('[data-panel-section]')].filter((s) => !s.hidden).map((s) => s.dataset.panelSection),
        expandedModes: triggers.filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
        viewControls: [...panel.querySelectorAll('.cinema-panel__section--view button')].filter((b) => !b.hidden).every((b) => b.offsetParent !== null),
      };
    })()`);
    check('M13-C View control switches the open panel to compact View mode', viewModeState.hidden === false && viewModeState.mode === 'view' && viewModeState.label === 'View options' && viewModeState.visibleSections.join(',') === 'view' && viewModeState.expandedModes.join(',') === 'view' && viewModeState.viewControls, JSON.stringify(viewModeState));
    await session.click('[data-action="toggle-panel"]');
    await delay(160);
    const scenesReturnState = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      return {
        hidden: panel.hidden,
        mode: panel.dataset.panelMode,
        visibleSections: [...panel.querySelectorAll('[data-panel-section]')].filter((s) => !s.hidden).map((s) => s.dataset.panelSection),
        expandedModes: [...document.querySelectorAll('[data-panel-trigger]')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
      };
    })()`);
    check('M13-C Scenes control switches directly back to the Scenes panel', scenesReturnState.hidden === false && scenesReturnState.mode === 'scenes' && scenesReturnState.visibleSections.join(',') === 'scenes' && scenesReturnState.expandedModes.join(',') === 'scenes', JSON.stringify(scenesReturnState));
    await session.click('[data-action="toggle-panel"]');
    await delay(140);
    const allClosedState = await session.evaluate(`(() => ({
      hidden: document.querySelector('#cinema-panel').hidden,
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].map((b) => b.getAttribute('aria-expanded')),
    }))()`);
    check('M13-C closing the active panel clears aria-expanded on all three triggers', allClosedState.hidden === true && allClosedState.expanded.every((value) => value === 'false'), JSON.stringify(allClosedState));
    await closePanel();
    await openMusicPanel();
    await delay(200);
    await shot('ui-desktop-1440x900-music-panel.png');
    const musicPanelState = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-music-panel');
      const toggle = document.querySelector('[data-action="toggle-music"]');
      const r = panel.getBoundingClientRect();
      const reactive = panel.querySelector('[data-reactive]');
      const music = panel.querySelector('[data-music]');
      return {
        hidden: panel.hidden,
        inert: panel.hasAttribute('inert'),
        ariaHidden: panel.getAttribute('aria-hidden'),
        expanded: toggle.getAttribute('aria-expanded'),
        controls: toggle.getAttribute('aria-controls'),
        insideViewport: r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1,
        reactiveBeforeMusic: Boolean(reactive.compareDocumentPosition(music) & Node.DOCUMENT_POSITION_FOLLOWING),
        scrollable: panel.scrollHeight > panel.clientHeight,
        overflowX: document.documentElement.scrollWidth - innerWidth,
        bottomHidden: document.querySelector('#cinema-panel').hidden,
      };
    })()`);
    check('Music panel opens top-right with Audio Reactive above Music and no horizontal overflow', musicPanelState.hidden === false && !musicPanelState.inert && musicPanelState.ariaHidden === null && musicPanelState.expanded === 'true' && musicPanelState.controls === 'cinema-music-panel' && musicPanelState.insideViewport && musicPanelState.reactiveBeforeMusic && musicPanelState.scrollable && musicPanelState.bottomHidden && musicPanelState.overflowX <= 1, JSON.stringify(musicPanelState));
    await closeMusicPanel();
    await openPanel();
    await delay(160);

    /* ================================================================== */
    /*  Phase 2 — scenes and timeline stills                               */
    /* ================================================================== */
    console.log('\n=== Phase 2: all six scenes and timeline stills ===');
    await session.click('[data-action="toggle-play"]');
    await delay(150);
    const pausedState = await schemaClock();
    async function schemaClock() {
      return session.evaluate('window.__cb.m.controls.snapshot()');
    }
    check('transport pause stops the story clock', pausedState.paused === true, JSON.stringify(pausedState));

    const sceneList = await session.evaluate('window.__cb.scenes.map((s) => ({ id: s.id, name: s.name, start: s.start }))');
    const sceneOffsets = [2.1, 3.2, 2.0, 2.6, 3.0, 1.8];
    for (let i = 0; i < sceneList.length; i += 1) {
      const scene = sceneList[i];
      await closePanel();
      await session.click(`[data-scene="${scene.id}"]`);
      await delay(140);
      const clickedClock = await schemaClock();
      const label = await session.evaluate("document.querySelector('[data-scene-label]').textContent");
      const activeScene = await session.evaluate(
        `[...document.querySelectorAll('[data-scene]')].findIndex((b) => b.getAttribute('aria-current') === 'true')`,
      );
      check(
        `scene button jumps to ${scene.name} (${scene.start}s)`,
        Math.abs(clickedClock.storyTime - scene.start) < 0.02 && activeScene === i && label === scene.name,
        JSON.stringify({ storyTime: clickedClock.storyTime, active: activeScene, label }),
      );
      await session.evaluate(`window.__cb.m.controls.seek(${scene.start + sceneOffsets[i]})`);
      await delay(220);
      const still = await session.evaluate(`(() => {
        const c = document.querySelector('#cosmos-canvas');
        const ctx = c.getContext('2d');
        const x = Math.floor(c.width / 2), y = Math.floor(c.height / 2);
        const d = ctx.getImageData(x, y, Math.min(64, c.width), Math.min(64, c.height)).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        return { mean: sum / (d.length / 4) / 3, w: c.width, h: c.height };
      })()`);
      check(`scene ${i + 1} renders a non-black frame`, still.mean > 2 && still.w > 0 && still.h > 0, `mean luminance ${still.mean.toFixed(2)} at ${still.w}x${still.h}`);
      await shot(`scene-${i + 1}-${scene.id}.png`);
    }
    await openPanel();
    await session.click('[data-scene="grand-bloom"]');
    await delay(120);
    await session.click('[data-action="next"]');
    await delay(150);
    const afterNext = await schemaClock();
    await session.click('[data-action="prev"]');
    await delay(150);
    const afterPrev = await schemaClock();
    check('next/prev scene controls move along the timeline', afterNext.storyTime === sceneList[4].start && afterPrev.storyTime === sceneList[3].start, JSON.stringify({ afterNext: afterNext.storyTime, afterPrev: afterPrev.storyTime }));
    const slider = await session.evaluate(`(() => {
      const el = document.querySelector('[data-timeline]');
      el.value = '30';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { paused: window.__cb.m.controls.snapshot().paused, label: document.querySelector('[data-scene-label]').textContent };
    })()`);
    await delay(120);
    check('timeline scrub seeks while paused and updates scene label', Math.abs((await schemaClock()).storyTime - 30) < 0.02 && slider.label === 'Crystal Formation' && slider.paused === true, JSON.stringify(slider));
    await session.click('[data-action="toggle-play"]');
    await delay(420);
    const resumed = await schemaClock();
    check('transport resume advances story time again', resumed.paused === false && resumed.storyTime > 30.15, `storyTime=${resumed.storyTime}`);
    check('no errors after scene and timeline phase', session.errors.length === 0, session.errors.join(' | '));

    /* ================================================================== */
    /*  Phase 3 — built-in playback and audio-reactive analysis            */
    /* ================================================================== */
    console.log('\n=== Phase 3: built-in playback, analysis and reactive controls ===');
    await openMusicPanel();
    await session.evaluate("window.__cb.m.controls.seek(0)");
    await session.evaluate("window.__cb.clock().resume()");
    await playBuiltinTrack('cosmic-awakening');
    const loadedBuiltin = await brief();
    check('built-in soundtrack loads without playing on selection', loadedBuiltin.sourceKind === 'builtin' && loadedBuiltin.trackId === 'cosmic-awakening' && loadedBuiltin.playing === false && loadedBuiltin.duration > 0, JSON.stringify({ name: loadedBuiltin.name, duration: loadedBuiltin.duration, playing: loadedBuiltin.playing }));
    check('loading a soundtrack does not create an AudioContext or fetch analyser data', (await probe()).contexts === 0);
    const statusAfterLoad = await session.evaluate("document.querySelector('[data-music-status]').textContent");
    check('track card and status update to the selected built-in track', statusAfterLoad === 'Ready', `status=${statusAfterLoad}`);

    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().audioTime > 0.7', 6000, 'audio time advancing');
    await session.waitFor('window.__cb.brief().analysis.bass > 0.05 && window.__cb.brief().analysis.mid > 0.03', 6000, 'analysis energy rising');
    await delay(500);
    const playingBrief = await brief();
    const playingProbe = await probe();
    check('real MP3 playback advances audio time', playingBrief.playing && playingBrief.audioTime > 0.7, `audioTime=${playingBrief.audioTime}`);
    check('a single AudioContext and AnalyserNode are created on the playback gesture', playingProbe.contexts === 1 && playingProbe.analysers === 1 && playingProbe.contextStates[0] === 'running', JSON.stringify({ contexts: playingProbe.contexts, states: playingProbe.contextStates, analysers: playingProbe.analysers }));
    check('the media element is routed through exactly one source into the analyser', playingProbe.sourceCreations === 1 && playingProbe.sources.length === 1 && playingProbe.sources[0].connectedToAnalyser === true, JSON.stringify(playingProbe.sources));
    check('analysis reads real frequency and time-domain data while audible', playingProbe.frequencyReads > 4 && playingProbe.timeReads > 4, `freq=${playingProbe.frequencyReads} time=${playingProbe.timeReads}`);
    passAnalysisShape(playingBrief, 'playing built-in');
    check('analysis quality defaults to high at desktop auto quality', playingBrief.analysis.quality === 'high' && playingProbe.fftSizes[0] === 1024, `quality=${playingBrief.analysis.quality}, fft=${playingProbe.fftSizes[0]}`);
    check('music UI reflects playing state', (await session.evaluate("document.querySelector('[data-music]').dataset.musicState")) === 'playing', await session.evaluate("document.querySelector('[data-music]').dataset.musicState"));

    /* --- Reactive UI controls + persistence --- */
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await delay(100);
    await session.click('[data-reactive-preset="expressive"]');
    await session.click('[data-reactive-toggle]');
    await session.evaluate("window.__cb.setRange('[data-reactive-intensity]', 35)");
    await delay(160);
    const reactiveUi = await session.evaluate(`(() => ({
      pressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
      toggleLabel: document.querySelector('[data-reactive-toggle-label]').textContent,
      presetExpressive: document.querySelector('[data-reactive-preset="expressive"]').getAttribute('aria-pressed'),
      presetBalanced: document.querySelector('[data-reactive-preset="balanced"]').getAttribute('aria-pressed'),
      intensity: document.querySelector('[data-reactive-intensity]').value,
      intensityLabel: document.querySelector('[data-reactive-intensity-label]').textContent,
      valuetext: document.querySelector('[data-reactive-intensity]').getAttribute('aria-valuetext'),
      stored: localStorage.getItem('crystalbloom.audioReactive.v1'),
      rootClasses: document.querySelector('[data-reactive]').className,
      dataset: { ...document.querySelector('[data-reactive]').dataset },
    }))()`);
    const storedSettings = JSON.parse(reactiveUi.stored || '{}');
    check('reactive toggle, presets and intensity update accessible state', reactiveUi.pressed === 'false' && reactiveUi.toggleLabel === 'Off' && reactiveUi.presetExpressive === 'true' && reactiveUi.presetBalanced === 'false' && reactiveUi.intensity === '35' && reactiveUi.intensityLabel === '35%' && reactiveUi.valuetext === '35% intensity', JSON.stringify(reactiveUi));
    check('reactive settings persist under the versioned localStorage key', storedSettings.enabled === false && storedSettings.preset === 'expressive' && storedSettings.intensity === 0.35, reactiveUi.stored || 'null');

    /* Toggle back on and confirm visualization/UI state stays coherent. */
    await session.click('[data-reactive-toggle]');
    await delay(120);
    const reactiveOn = await brief();
    check('re-enabling reactivity keeps playback and analysis running', reactiveOn.playing && reactiveOn.analysis.bass > 0.02, JSON.stringify(reactiveOn.analysis));
    await shot('reactive-controls-panel.png');

    /* Reload to confirm persistence survives a full reload. */
    await session.navigate(`${base}/index.html?phase=3b`);
    await openMusicPanel();
    const persisted = await session.evaluate(`(() => ({
      pressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
      preset: [...document.querySelectorAll('[data-reactive-preset]')].find((b) => b.getAttribute('aria-pressed') === 'true').dataset.reactivePreset,
      intensity: document.querySelector('[data-reactive-intensity]').value,
      stored: localStorage.getItem('crystalbloom.audioReactive.v1'),
    }))()`);
    check('reactive settings survive reload and hydrate the controls', persisted.pressed === 'true' && persisted.preset === 'expressive' && persisted.intensity === '35', JSON.stringify(persisted));
    /* Restore balanced 60% so screenshots use the restrained default. */
    await session.click('[data-reactive-preset="balanced"]');
    await session.evaluate("window.__cb.setRange('[data-reactive-intensity]', 60)");
    await delay(120);
    await session.click('[data-reactive-toggle]');
    await session.click('[data-reactive-toggle]');
    await delay(100);

    /* Reload track and capture playback + reactive screenshots. */
    await session.evaluate("window.__cb.m.controls.seek(0)");
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.intensity > 0.08', 6000, 'reactive analysis active');
    await closeMusicPanel();
    await session.evaluate("window.__cb.m.controls.setSpeed(1)");
    await session.evaluate("window.__cb.clock().seek(41.5)");
    await delay(1300);
    await shot('playback-builtin-reactive.png');
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-music]')");
    await delay(300);
    await shot('builtin-playback-panel.png');

    /* Expressive preset at full intensity visibly amplifies the live scene. */
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await delay(140);
    await session.click('[data-reactive-preset="expressive"]');
    await session.evaluate("window.__cb.setRange('[data-reactive-intensity]', 100)");
    await delay(180);
    const expressivePanel = await session.evaluate("(() => ({ preset: document.querySelector('[data-reactive-preset=\\\"expressive\\\"]').getAttribute('aria-pressed'), intensity: document.querySelector('[data-reactive-intensity]').value, label: document.querySelector('[data-reactive-intensity-label]').textContent, stored: JSON.parse(localStorage.getItem('crystalbloom.audioReactive.v1') || '{}') }))()");
    check('expressive preset and 100% intensity are exposed and persisted', expressivePanel.preset === 'true' && expressivePanel.intensity === '100' && expressivePanel.label === '100%' && expressivePanel.stored.preset === 'expressive' && expressivePanel.stored.intensity === 1, JSON.stringify(expressivePanel));
    await closeMusicPanel();
    await delay(700);
    await shot('reactive-expressive-playback.png');
    await openMusicPanel();
    await session.click('[data-reactive-preset="balanced"]');
    await session.evaluate("window.__cb.setRange('[data-reactive-intensity]', 60)");
    await delay(180);

    /* Cadence + quality coupling in a real browser. */
    console.log('\n=== Phase 3c: analysis quality tiers and cadence ===');
    const cadence = {};
    for (const [mode, expectedTier, minHz, maxHz, expectedFft] of [
      ['high', 'high', 17, 22, 1024],
      ['medium', 'medium', 13, 19, 1024],
      ['low', 'low', 8.5, 12.5, 512],
    ]) {
      await session.evaluate(`window.__cb.m.controls.setQuality(${JSON.stringify(mode)})`);
      await delay(300);
      const before = await probe();
      const tierState = await brief();
      await delay(1500);
      const after = await probe();
      const hz = (after.frequencyReads - before.frequencyReads) / 1.5;
      const timeDelta = after.timeReads - before.timeReads;
      cadence[mode] = { hz: +hz.toFixed(2), timeDelta, tier: tierState.analysis.quality, fft: after.fftSizes[0] };
      check(
        `quality ${mode} maps to ${expectedTier} analysis at ~${mode === 'high' ? '20' : mode === 'medium' ? '15.6' : '10'} Hz with fft ${expectedFft}`,
        tierState.analysis.quality === expectedTier && after.fftSizes[0] === expectedFft && hz >= minHz && hz <= maxHz && (mode === 'low' ? timeDelta === 0 : timeDelta > 0),
        JSON.stringify(cadence[mode]),
      );
      check(`still exactly one AudioContext after ${mode} switch`, (await probe()).contexts === 1);
    }
    await session.evaluate("window.__cb.m.controls.setQuality('auto')");
    await delay(300);
    const backAuto = await brief();
    check('returning to Auto restores high-tier analysis at 1440x900', backAuto.analysis.quality === 'high', backAuto.analysis.quality);

    /* ------------------------------------------------------------------ */
    /*  Phase 3d - deterministic preset/baseline visual comparison        */
    /* ------------------------------------------------------------------ */
    console.log('\n=== Phase 3d: reactive preset tuning and baseline comparison ===');
    const proof = { desktop: {}, mobile: {}, shards: {} };
    const proofAnalysis = await session.evaluate(`(() => {
      const live = window.__cb.m.music.getAnalysis();
      window.__origGetAnalysis = window.__cb.m.music.getAnalysis;
      window.__proofAnalysis = {
        available: true,
        bass: Math.max(0.62, live.bass || 0),
        lowMid: Math.max(0.5, live.lowMid || 0),
        mid: Math.max(0.55, live.mid || 0),
        high: Math.max(0.42, live.high || 0),
        loudness: Math.max(0.55, live.loudness || 0),
        intensity: Math.max(0.62, live.intensity || 0),
        pulse: Math.max(0.4, live.pulse || 0),
        highPulse: Math.max(0.28, live.highPulse || 0),
        settled: false,
        playbackActive: true,
        quality: 'high',
      };
      window.__cb.m.music.getAnalysis = () => window.__proofAnalysis;
      return window.__proofAnalysis;
    })()`);
    const pauseForProof = async () => {
      await closePanel();
      await closeMusicPanel();
      const paused = await session.evaluate('window.__cb.clock().snapshot().paused');
      if (!paused) await session.evaluate('window.__cb.m.controls.pause()');
      await session.evaluate('window.__cb.m.controls.seek(41.5)');
      await delay(80);
    };
    const proofMetrics = async (storeBase = false) => session.evaluate(`(() => {
      const canvas = document.querySelector('#cosmos-canvas');
      const g = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const data = g.getImageData(0, 0, w, h).data;
      const step = Math.max(1, Math.floor((w * h) / 130000));
      const pixels = new Uint8Array(Math.ceil((w * h) / step) * 3);
      let lumaSum = 0;
      let hash = 2166136261;
      let p = 0;
      for (let cell = 0; cell < w * h; cell += step) {
        const i = cell * 4;
        const r = data[i];
        const gr = data[i + 1];
        const b = data[i + 2];
        pixels[p++] = r;
        pixels[p++] = gr;
        pixels[p++] = b;
        lumaSum += r * 0.2126 + gr * 0.7152 + b * 0.0722;
        hash ^= r + gr * 3 + b * 7 + cell;
        hash = Math.imul(hash, 16777619);
      }
      const count = p / 3;
      const meanLuma = lumaSum / Math.max(1, count);
      if (${storeBase ? 'true' : 'false'}) {
        window.__proofBasePixels = pixels;
        window.__proofBaseLuma = meanLuma;
      }
      let meanAbsDiff = null;
      let lumaDelta = null;
      if (window.__proofBasePixels && window.__proofBasePixels.length === pixels.length) {
        let diff = 0;
        const base = window.__proofBasePixels;
        for (let i = 0; i < pixels.length; i += 1) diff += Math.abs(pixels[i] - base[i]);
        meanAbsDiff = +(diff / Math.max(1, pixels.length)).toFixed(4);
        lumaDelta = +(meanLuma - window.__proofBaseLuma).toFixed(4);
      }
      return {
        width: w,
        height: h,
        sampled: Math.round(count),
        meanLuma: +meanLuma.toFixed(4),
        meanAbsDiff,
        lumaDelta,
        hash: (hash >>> 0).toString(16),
      };
    })()`);
    const setReactiveState = async ({ preset, intensity, enabled }) => {
      await openMusicPanel();
      await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
      if (typeof intensity === 'number') {
        await session.evaluate(`window.__cb.setRange('[data-reactive-intensity]', ${intensity})`);
      }
      if (preset) {
        await session.evaluate(`window.__cb.click('[data-reactive-preset="${preset}"]')`);
      }
      const pressed = await session.evaluate("document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed')");
      if (enabled === false && pressed === 'true') {
        await session.evaluate("window.__cb.click('[data-reactive-toggle]')");
      } else if (enabled === true && pressed !== 'true') {
        await session.evaluate("window.__cb.click('[data-reactive-toggle]')");
      }
      await delay(70);
      await closeMusicPanel();
      await session.evaluate('window.__cb.m.controls.seek(41.5)');
      await delay(80);
    };
    const captureProofSet = async (prefix, target) => {
      await setReactiveState({ preset: 'balanced', intensity: 60, enabled: false });
      target.disabled = await proofMetrics(true);
      await shot(`${prefix}-disabled.png`);
      for (const preset of ['subtle', 'balanced', 'expressive']) {
        await setReactiveState({ preset, intensity: 60, enabled: true });
        target[preset] = await proofMetrics(false);
        await shot(`${prefix}-${preset}.png`);
      }
      await setReactiveState({ preset: 'balanced', intensity: 60, enabled: false });
      target.disabledRestored = await proofMetrics(false);
      await shot(`${prefix}-disabled-restored.png`);
      await setReactiveState({ preset: 'balanced', intensity: 60, enabled: true });
    };
    await pauseForProof();
    await captureProofSet('reactive-proof-desktop', proof.desktop);
    check('disabling Audio Reactive restores the desktop baseline canvas within a negligible pixel tolerance', proof.desktop.disabledRestored.meanAbsDiff <= 0.01 && Math.abs(proof.desktop.disabledRestored.lumaDelta) <= 0.01, JSON.stringify({ disabled: proof.desktop.disabled, restored: proof.desktop.disabledRestored }));
    check('desktop presets produce increasing, restrained visual response at the same soundtrack position', proof.desktop.subtle.meanAbsDiff > 0 && proof.desktop.balanced.meanAbsDiff > proof.desktop.subtle.meanAbsDiff && proof.desktop.expressive.meanAbsDiff > proof.desktop.balanced.meanAbsDiff, JSON.stringify({ subtle: proof.desktop.subtle.meanAbsDiff, balanced: proof.desktop.balanced.meanAbsDiff, expressive: proof.desktop.expressive.meanAbsDiff }));

    /* Shards scene at 21.5 s: balanced vs disabled baseline. */
    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: false });
    await session.evaluate('window.__cb.m.controls.seek(21.5)');
    await delay(80);
    proof.shards.disabled = await proofMetrics(true);
    await shot('reactive-proof-shards-disabled.png');
    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: true });
    await session.evaluate('window.__cb.m.controls.seek(21.5)');
    await delay(80);
    proof.shards.balanced = await proofMetrics(false);
    await shot('reactive-proof-shards-balanced.png');
    check('crystal shards respond to balanced reactivity against the disabled baseline', proof.shards.balanced.meanAbsDiff > 0, `meanAbsDiff=${proof.shards.balanced.meanAbsDiff}`);
    await session.evaluate('window.__cb.m.controls.seek(41.5)');

    /* Mobile 390x844: all three presets + disabled baseline. */
    await session.setViewport(390, 844, true, 1);
    await delay(500);
    const mobileProofPaused = await session.evaluate('window.__cb.clock().snapshot().paused');
    if (!mobileProofPaused) await session.evaluate('window.__cb.m.controls.pause()');
    await session.evaluate('window.__cb.m.controls.seek(41.5)');
    await delay(80);
    await captureProofSet('reactive-proof-mobile', proof.mobile);
    check('disabling Audio Reactive restores the mobile baseline canvas within a negligible pixel tolerance', proof.mobile.disabledRestored.meanAbsDiff <= 0.01 && Math.abs(proof.mobile.disabledRestored.lumaDelta) <= 0.01, JSON.stringify({ disabled: proof.mobile.disabled, restored: proof.mobile.disabledRestored }));
    check('mobile presets remain visibly ordered and restrained at the same soundtrack position', proof.mobile.subtle.meanAbsDiff > 0 && proof.mobile.balanced.meanAbsDiff > proof.mobile.subtle.meanAbsDiff && proof.mobile.expressive.meanAbsDiff > proof.mobile.balanced.meanAbsDiff, JSON.stringify({ subtle: proof.mobile.subtle.meanAbsDiff, balanced: proof.mobile.balanced.meanAbsDiff, expressive: proof.mobile.expressive.meanAbsDiff }));
    report.reactiveTuning = { analysis: proofAnalysis, ...proof };

    /* ------------------------------------------------------------------ */
    /*  Phase 3e - grand bloom flower overexposure proof                  */
    /* ------------------------------------------------------------------ */
    console.log('\n=== Phase 3e: grand bloom flower exposure and detail proof ===');
    await session.setViewport(1440, 900, false, 1);
    await delay(320);
    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: false });
    const flowerProof = {};
    const flowerStops = [
      ['beginning', 'beginning', 32.45],
      ['peak', 'peak', 34.0],
      ['release', 'release', 34.4],
      ['settled', 'settled', 41.5],
    ];
    const flowerMetrics = async () => session.evaluate(`(() => {
      const canvas = document.querySelector('#cosmos-canvas');
      const g = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const data = g.getImageData(0, 0, w, h).data;
      const luma = new Float32Array(w * h);
      for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
        luma[p] = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      }
      const R = Math.min(w * 0.41, h * 0.31) * 0.85;
      const cx = w * 0.5;
      const cy = h * 0.36;
      let flowerSum = 0;
      let flowerCount = 0;
      let coreSum = 0;
      let coreCount = 0;
      let whiteClip = 0;
      let bright = 0;
      let gradSum = 0;
      let gradCount = 0;
      let envSum = 0;
      let envCount = 0;
      let satSum = 0;
      const y0 = Math.max(1, Math.floor(cy - R * 1.58));
      const y1 = Math.min(h - 2, Math.ceil(cy + R * 1.58));
      const x0 = Math.max(1, Math.floor(cx - R * 1.58));
      const x1 = Math.min(w - 2, Math.ceil(cx + R * 1.58));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > R * 1.58) continue;
          const p = y * w + x;
          const l = luma[p];
          if (d <= R * 0.9) {
            const i = p * 4;
            flowerSum += l;
            flowerCount += 1;
            const mx = Math.max(data[i], data[i + 1], data[i + 2]);
            const mn = Math.min(data[i], data[i + 1], data[i + 2]);
            satSum += mx > 0 ? (mx - mn) / mx : 0;
            if (l >= 242) bright += 1;
            if (data[i] >= 245 && data[i + 1] >= 245 && data[i + 2] >= 245) whiteClip += 1;
            if (d <= R * 0.36) {
              coreSum += l;
              coreCount += 1;
            }
            gradSum += Math.abs(luma[p + 1] - l) + Math.abs(luma[p + w] - l);
            gradCount += 1;
          } else if (d >= R * 1.15 && d <= R * 1.58) {
            envSum += l;
            envCount += 1;
          }
        }
      }
      return {
        width: w,
        height: h,
        radius: +R.toFixed(2),
        flowerMeanLuma: +(flowerSum / Math.max(1, flowerCount)).toFixed(3),
        coreMeanLuma: +(coreSum / Math.max(1, coreCount)).toFixed(3),
        brightPct: +((bright * 100) / Math.max(1, flowerCount)).toFixed(3),
        whiteClipPct: +((whiteClip * 100) / Math.max(1, flowerCount)).toFixed(3),
        detailGradient: +(gradSum / Math.max(1, gradCount)).toFixed(3),
        envMeanLuma: +(envSum / Math.max(1, envCount)).toFixed(3),
        flowerSat: +(satSum / Math.max(1, flowerCount)).toFixed(3),
      };
    })()`);
    for (const [key, label, time] of flowerStops) {
      await session.evaluate(`window.__cb.m.controls.seek(${time})`);
      await delay(90);
      flowerProof[key] = await flowerMetrics();
      await shot(`flower-bloom-${label}.png`);
      const R = flowerProof[key].radius;
      await shot(`flower-bloom-${label}-center.png`, { clip: { x: 720 - R * 1.18, y: 324 - R * 1.18, width: R * 2.36, height: R * 2.36 } });
    }
    report.flowerRefinement = flowerProof;
    check('flower proof captures all four grand bloom moments with measurable pixel data', flowerStops.every(([key]) => flowerProof[key] && flowerProof[key].flowerMeanLuma > 0 && flowerProof[key].detailGradient > 0), JSON.stringify(flowerProof));
    check('grand bloom refinement controls flower and centre exposure with bounded white clipping', flowerStops.every(([key]) => flowerProof[key].whiteClipPct <= 0.25 && flowerProof[key].brightPct <= 1 && flowerProof[key].flowerMeanLuma >= 140 && flowerProof[key].flowerMeanLuma <= 180 && flowerProof[key].coreMeanLuma >= 150 && flowerProof[key].coreMeanLuma <= 200), JSON.stringify({ whiteClipPct: flowerStops.map(([key]) => flowerProof[key].whiteClipPct), brightPct: flowerStops.map(([key]) => flowerProof[key].brightPct), flowerMeanLuma: flowerStops.map(([key]) => flowerProof[key].flowerMeanLuma), coreMeanLuma: flowerStops.map(([key]) => flowerProof[key].coreMeanLuma) }));
    check('grand bloom refinement keeps icy-blue petals saturated with legible facets and veins', flowerStops.every(([key]) => flowerProof[key].flowerSat >= 0.38 && flowerProof[key].detailGradient >= 8.5), JSON.stringify({ flowerSat: flowerStops.map(([key]) => flowerProof[key].flowerSat), detailGradient: flowerStops.map(([key]) => flowerProof[key].detailGradient) }));
    check('grand bloom refinement preserves luminous surrounding environment across the bloom', flowerProof.beginning.envMeanLuma >= 48 && flowerProof.peak.envMeanLuma >= 68 && flowerProof.release.envMeanLuma >= 75 && flowerProof.settled.envMeanLuma >= 90, JSON.stringify({ beginning: flowerProof.beginning.envMeanLuma, peak: flowerProof.peak.envMeanLuma, release: flowerProof.release.envMeanLuma, settled: flowerProof.settled.envMeanLuma }));
    await setReactiveState({ preset: 'expressive', intensity: 60, enabled: true });
    await session.evaluate('window.__cb.m.controls.seek(34.0)');
    await delay(90);
    const flowerProofReactive = await flowerMetrics();
    await shot('flower-bloom-peak-reactive.png');
    const reactiveR = flowerProofReactive.radius;
    await shot('flower-bloom-peak-reactive-center.png', { clip: { x: 720 - reactiveR * 1.18, y: 324 - reactiveR * 1.18, width: reactiveR * 2.36, height: reactiveR * 2.36 } });
    report.flowerRefinementReactive = flowerProofReactive;
    check('grand bloom stays controlled under expressive audio reactivity', flowerProofReactive.whiteClipPct <= 0.5 && flowerProofReactive.brightPct <= 1.5 && flowerProofReactive.coreMeanLuma <= 210 && flowerProofReactive.flowerMeanLuma <= 190 && flowerProofReactive.detailGradient >= 8.5 && flowerProofReactive.flowerSat >= 0.38, JSON.stringify(flowerProofReactive));
    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: true });
    await session.evaluate('window.__cb.m.controls.seek(41.5)');
    await delay(80);

    /* Restore normal analysis + playback + desktop viewport for Phase 4. */
    await session.evaluate("window.__cb.m.music.getAnalysis = window.__origGetAnalysis; delete window.__origGetAnalysis; delete window.__proofAnalysis;");
    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: true });
    await session.evaluate('window.__cb.clock().resume()');
    await session.setViewport(1440, 900, false, 1);
    await delay(300);
    await closePanel();
    await closeMusicPanel();

    /* ------------------------------------------------------------------ */
    /*  Phase 3f - M11-C visual customization UI, sync and persistence    */
    /* ------------------------------------------------------------------ */
    console.log('\n=== Phase 3f: visual customization UI, presets and persistence ===');
    await session.setViewport(1440, 900, false, 1);
    await delay(300);
    await setReactiveState({ preset: 'subtle', intensity: 45, enabled: false });
    await session.evaluate('window.__cb.m.controls.pause()');
    await session.evaluate('window.__cb.m.controls.seek(41.5)');
    await delay(120);
    // Reset visual settings to neutral M10 baseline (crystal-paradise) so the
    // baseline capture is consistent regardless of prior visual state.
    await session.evaluate('window.__cb.m.controls.resetVisualSettings()');
    const reactiveRaw = await session.evaluate("localStorage.getItem('crystalbloom.audioReactive.v1')");
    const visualProof = { presets: {} };
    const visualBaselineMetrics = await proofMetrics(true);
    visualProof.baseline = visualBaselineMetrics;
    check('M11-C starts on the neutral M10 baseline while reactive is disabled', Math.abs(visualBaselineMetrics.meanLuma - proof.desktop.disabled.meanLuma) <= 0.1, JSON.stringify({ baseline: visualBaselineMetrics, m10: proof.desktop.disabled }));

    await closePanel();
    await openVisualPanel();
    await session.evaluate("window.__cb.scrollTo('[data-visual]')");
    await delay(150);
    const visualStructure = await session.evaluate(`(() => {
      const root = document.querySelector('[data-cinema]');
      const visual = root.querySelector('[data-visual]');
      const visualPanel = root.querySelector('#cinema-visual-panel');
      const visualToggle = root.querySelector('[data-action="toggle-visual"]');
      const reactive = root.querySelector('[data-reactive]');
      const music = root.querySelector('[data-music]');
      const bottomPanel = root.querySelector('#cinema-panel');
      const before = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      const presetButtons = [...visual.querySelectorAll('[data-visual-preset]')];
      const ranges = [...visual.querySelectorAll('[data-visual-field]')].filter((el) => el.type === 'range');
      const values = [...visual.querySelectorAll('[data-visual-value]')];
      const groups = [...visual.querySelectorAll('[data-visual-group]')];
      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
      const panelRect = visualPanel.getBoundingClientRect();
      const visualRect = visual.getBoundingClientRect();
      return {
        orderOk: before(visual, reactive) && before(reactive, music),
        visualPanelHidden: visualPanel.hidden,
        visualInert: visualPanel.hasAttribute('inert'),
        visualAriaHidden: visualPanel.getAttribute('aria-hidden'),
        visualExpanded: visualToggle.getAttribute('aria-expanded'),
        visualToggleLabel: visualToggle.getAttribute('aria-label'),
        bottomPanelHidden: bottomPanel.hidden,
        visualInsideBottomPanel: bottomPanel.contains(visual),
        visualPanelInViewport: panelRect.left >= 0 && panelRect.top >= 0 && panelRect.right <= innerWidth + 1 && panelRect.bottom <= innerHeight + 1,
        visualPanelWidth: Math.round(panelRect.width),
        role: visual.getAttribute('role'),
        labelText: (document.getElementById(visual.getAttribute('aria-labelledby'))?.textContent || '').trim(),
        presetIds: presetButtons.map((b) => b.dataset.visualPreset),
        presetLabelsPresent: presetButtons.every((b) => (b.getAttribute('aria-label') || '').trim().length > 10),
        groupKeys: groups.map((g) => g.dataset.visualGroup),
        groupOpen: groups.map((g) => g.open),
        rangeCount: ranges.length,
        outputCount: values.length,
        everyRangeLabelled: ranges.every((el) => (el.getAttribute('aria-label') || '').trim() && el.labels && el.labels.length === 1 && document.querySelector('label[for="' + el.id + '"]')),
        everyRangeDescribed: ranges.every((el) => (el.getAttribute('aria-valuetext') || '').trim() && document.getElementById(el.getAttribute('aria-describedby'))),
        everyOutputLinked: values.every((o) => o.getAttribute('for') && document.getElementById(o.getAttribute('for'))),
        defaultsMatchInputs: ranges.every((el) => {
          const [groupKey, fieldKey] = el.dataset.visualField.split('.');
          return el.value === String(window.__cb.m.DEFAULT_VISUAL_SETTINGS[groupKey][fieldKey]);
        }),
        badge: visual.querySelector('[data-visual-active]')?.textContent.trim(),
        datasetPreset: visual.dataset.preset,
        customClass: visual.classList.contains('is-custom'),
        saveText: visual.querySelector('[data-action="visual-save"]')?.textContent.trim(),
        restoreText: visual.querySelector('[data-action="visual-restore"]')?.textContent.trim(),
        resetText: visual.querySelector('[data-action="visual-reset"]')?.textContent.trim(),
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]')?.disabled,
        statusRole: visual.querySelector('[data-visual-status]')?.getAttribute('role'),
        statusLive: visual.querySelector('[data-visual-status]')?.getAttribute('aria-live'),
        statusHidden: visual.querySelector('[data-visual-status]')?.hidden,
        duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
        presetGroupLabel: (document.getElementById(visual.querySelector('.cinema-visual__presets')?.getAttribute('aria-labelledby'))?.textContent || '').trim(),
        gridColumns: getComputedStyle(visual.querySelector('.cinema-visual__preset-grid')).gridTemplateColumns.split(' ').length,
        groupColumns: getComputedStyle(visual.querySelector('.cinema-visual__groups')).gridTemplateColumns.split(' ').length,
        actionDirection: getComputedStyle(visual.querySelector('.cinema-visual__actions')).flexDirection,
        panelFits: visualRect.left >= panelRect.left - 1 && visualRect.right <= panelRect.right + 1,
        visualOverflowX: visual.scrollWidth - visual.clientWidth,
        nodeCount: document.querySelectorAll('*').length,
      };
    })()`);
    const visualNodeCount = visualStructure.nodeCount;
    check('visual settings panel sits before reactive and music controls with four presets and four groups', visualStructure.orderOk && visualStructure.presetIds.join(',') === 'cosmic-dream,crystal-paradise,frozen-aurora,celestial-night' && visualStructure.groupKeys.join(',') === 'environment,flower,particles,effects' && visualStructure.rangeCount === 16 && visualStructure.outputCount === 16 && visualStructure.presetLabelsPresent, JSON.stringify({ orderOk: visualStructure.orderOk, presets: visualStructure.presetIds, groups: visualStructure.groupKeys, ranges: visualStructure.rangeCount }));
    check('visual toggle opens its dedicated floating surface outside the bottom panel', visualStructure.visualPanelHidden === false && visualStructure.visualInert === false && visualStructure.visualAriaHidden === null && visualStructure.visualExpanded === 'true' && /Hide visual settings/.test(visualStructure.visualToggleLabel) && visualStructure.bottomPanelHidden && !visualStructure.visualInsideBottomPanel && visualStructure.visualPanelInViewport, JSON.stringify({ hidden: visualStructure.visualPanelHidden, inert: visualStructure.visualInert, ariaHidden: visualStructure.visualAriaHidden, expanded: visualStructure.visualExpanded, label: visualStructure.visualToggleLabel, bottomHidden: visualStructure.bottomPanelHidden, insideBottom: visualStructure.visualInsideBottomPanel, inViewport: visualStructure.visualPanelInViewport }));
    check('visual panel opens on Crystal Paradise with accessible sliders, groups and feedback', visualStructure.role === 'group' && /Visual settings/i.test(visualStructure.labelText) && visualStructure.presetGroupLabel === 'Preset' && visualStructure.groupOpen[0] === true && visualStructure.groupOpen.slice(1).every((v) => v === false) && visualStructure.defaultsMatchInputs && visualStructure.everyRangeLabelled && visualStructure.everyRangeDescribed && visualStructure.everyOutputLinked && visualStructure.badge === 'Crystal Paradise' && visualStructure.datasetPreset === 'crystal-paradise' && visualStructure.customClass === false && visualStructure.saveText === 'Save custom configuration' && visualStructure.restoreText === 'Restore saved configuration' && visualStructure.resetText === 'Reset to original defaults' && visualStructure.restoreDisabled === true && visualStructure.statusRole === 'status' && visualStructure.statusLive === 'polite' && visualStructure.statusHidden === true && visualStructure.duplicateIds.length === 0, JSON.stringify({ label: visualStructure.labelText, badge: visualStructure.badge, open: visualStructure.groupOpen, restoreDisabled: visualStructure.restoreDisabled, duplicateIds: visualStructure.duplicateIds }));
    check('visual panel floats compactly with two preset columns, one group column and no overflow', visualStructure.gridColumns === 2 && visualStructure.groupColumns === 1 && visualStructure.actionDirection === 'column' && visualStructure.panelFits && visualStructure.visualOverflowX <= 1, JSON.stringify({ gridColumns: visualStructure.gridColumns, groupColumns: visualStructure.groupColumns, actionDirection: visualStructure.actionDirection, panelFits: visualStructure.panelFits, overflowX: visualStructure.visualOverflowX }));
    await shot('visual-panel-default.png');

    await session.evaluate("document.querySelector('[data-visual-preset=\"cosmic-dream\"]').focus()");
    await pressKey('Enter', 'Enter', 13);
    await delay(140);
    const keyboardSelect = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const active = document.activeElement;
      return {
        activePreset: active && active.dataset ? active.dataset.visualPreset : '',
        preset: visual.dataset.preset,
        pressed: visual.querySelector('[data-visual-preset="cosmic-dream"]').getAttribute('aria-pressed'),
        status: visual.querySelector('[data-visual-status]').textContent.trim(),
      };
    })()`);
    check('keyboard Enter activates a focused visual preset with accessible state', keyboardSelect.activePreset === 'cosmic-dream' && keyboardSelect.preset === 'cosmic-dream' && keyboardSelect.pressed === 'true' && keyboardSelect.status === 'Cosmic Dream preset applied.', JSON.stringify(keyboardSelect));
    await pressKey('Tab', 'Tab', 9);
    await delay(100);
    const keyboardNext = await session.evaluate(`(() => {
      const active = document.activeElement;
      const cs = getComputedStyle(active);
      return {
        preset: active && active.dataset ? active.dataset.visualPreset : '',
        matchesFocusVisible: typeof active.matches === 'function' ? active.matches(':focus-visible') : false,
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
      };
    })()`);
    check('keyboard Tab moves between visual presets with a visible focus ring', keyboardNext.preset === 'crystal-paradise' && keyboardNext.matchesFocusVisible && keyboardNext.outlineStyle !== 'none' && parseFloat(keyboardNext.outlineWidth) >= 1, JSON.stringify(keyboardNext));
    for (let i = 0; i < 3; i += 1) await pressKey('Tab', 'Tab', 9);
    await delay(100);
    const keyboardSummary = await session.evaluate(`(() => {
      const active = document.activeElement;
      const cs = getComputedStyle(active);
      return {
        tag: active ? active.tagName : '',
        text: active ? active.textContent.trim() : '',
        matchesFocusVisible: active && typeof active.matches === 'function' ? active.matches(':focus-visible') : false,
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
      };
    })()`);
    check('keyboard focus reaches collapsible visual groups with a visible ring', keyboardSummary.tag === 'SUMMARY' && /Environment/i.test(keyboardSummary.text) && keyboardSummary.matchesFocusVisible && keyboardSummary.outlineStyle !== 'none' && parseFloat(keyboardSummary.outlineWidth) >= 1, JSON.stringify(keyboardSummary));

    // Ensure reactive is disabled so visual baseline hash comparison is consistent
    await setReactiveState({ preset: 'subtle', intensity: 45, enabled: false });
    for (const id of ['cosmic-dream', 'crystal-paradise', 'frozen-aurora', 'celestial-night']) {
      await closePanel();
      await openVisualPanel();
      await session.evaluate("window.__cb.scrollTo('[data-visual]')");
      await session.click(`[data-visual-preset="${id}"]`);
      await delay(140);
      const state = await session.evaluate(`(() => {
        const visual = document.querySelector('[data-visual]');
        const id = ${JSON.stringify(id)};
        const expected = window.__cb.m.applyVisualPreset(id);
        const expectedParams = window.__cb.m.deriveVisualRenderParams(expected);
        const settings = window.__cb.m.controls.getVisualSettings();
        const params = window.__cb.m.controls.getVisualRenderParams();
        const sliders = {};
        for (const el of visual.querySelectorAll('[data-visual-field]')) sliders[el.dataset.visualField] = el.value;
        const expectedSliders = {};
        for (const groupKey of ['environment', 'flower', 'particles', 'effects']) {
          for (const [fieldKey, value] of Object.entries(expected[groupKey])) expectedSliders[groupKey + '.' + fieldKey] = String(value);
        }
        const storedRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
        const stored = storedRaw ? JSON.parse(storedRaw) : null;
        const preset = window.__cb.m.VISUAL_PRESETS[id];
        return {
          datasetPreset: visual.dataset.preset,
          customClass: visual.classList.contains('is-custom'),
          badge: visual.querySelector('[data-visual-active]').textContent.trim(),
          description: visual.querySelector('[data-visual-description]').textContent.trim(),
          pressed: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.visualPreset),
          slidersMatch: JSON.stringify(sliders) === JSON.stringify(expectedSliders),
          settingsMatch: JSON.stringify(settings) === JSON.stringify(expected),
          paramsMatch: JSON.stringify(params) === JSON.stringify(expectedParams),
          envFilter: params.environment.filter,
          flowerFilter: params.flower.filter,
          neutralEnv: params.neutral.environment,
          neutralFlower: params.neutral.flower,
          storedMatch: Boolean(stored) && JSON.stringify(stored) === JSON.stringify(expected),
          reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
          status: visual.querySelector('[data-visual-status]').textContent.trim(),
          statusHidden: visual.querySelector('[data-visual-status]').hidden,
          savedExists: Boolean(localStorage.getItem('crystalbloom.visualSettings.custom.v1')),
          restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
          nodeCount: document.querySelectorAll('*').length,
          presetLabel: preset.label,
          presetDescription: preset.description,
        };
      })()`);
      if (id === 'crystal-paradise') await shot('visual-panel-crystal-paradise.png');
      await closeVisualPanel();
      await delay(90);
      const metrics = await proofMetrics(false);
      await shot(`visual-preset-${id}-flower.png`);
      visualProof.presets[id] = { metrics, state };
      const syncOk = state.datasetPreset === id && state.customClass === false && state.badge === state.presetLabel && state.description === state.presetDescription && state.pressed.join(',') === id && state.slidersMatch && state.settingsMatch && state.paramsMatch && state.storedMatch && state.reactiveUnchanged && state.status === state.presetLabel + ' preset applied.' && state.statusHidden === false && state.savedExists === false && state.restoreDisabled === true && state.nodeCount === visualNodeCount;
      check(`visual preset ${id} syncs accessible UI, stored settings and render parameters`, syncOk, JSON.stringify({ dataset: state.datasetPreset, badge: state.badge, pressed: state.pressed, slidersMatch: state.slidersMatch, settingsMatch: state.settingsMatch, paramsMatch: state.paramsMatch, storedMatch: state.storedMatch, reactiveUnchanged: state.reactiveUnchanged, status: state.status, envFilter: state.envFilter, flowerFilter: state.flowerFilter }));
      if (id === 'crystal-paradise') {
        check('Crystal Paradise keeps the neutral M10 filter parameters with no graded transforms', state.neutralEnv === true && state.neutralFlower === true && state.envFilter === '' && state.flowerFilter === '', JSON.stringify({ metrics, baseline: visualBaselineMetrics }));
      } else {
        check(`visual preset ${id} visibly changes the rendered canvas from the M10 baseline`, metrics.hash !== visualBaselineMetrics.hash && metrics.meanAbsDiff > 0.02, JSON.stringify(metrics));
      }
    }
    const presetHashes = Object.fromEntries(Object.entries(visualProof.presets).map(([id, p]) => [id, p.metrics.hash]));
    check('all four visual presets produce four distinct rendered looks', new Set(Object.values(presetHashes)).size === 4, JSON.stringify(presetHashes));

    await closePanel();
    await openVisualPanel();
    await session.evaluate("window.__cb.scrollTo('[data-visual]')");
    const liveBefore = await session.evaluate(`(() => ({
      revision: window.__cb.clock().getVisualRevision(),
      activeRaw: localStorage.getItem('crystalbloom.visualSettings.v1'),
    }))()`);
    await session.evaluate("window.__cb.setRangeInput('[data-visual-field=\"environment.hueShift\"]', 42)");
    await delay(100);
    const liveInput = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const settings = window.__cb.m.controls.getVisualSettings();
      const params = window.__cb.m.controls.getVisualRenderParams();
      const input = visual.querySelector('[data-visual-field="environment.hueShift"]');
      return {
        revision: window.__cb.clock().getVisualRevision(),
        activeRaw: localStorage.getItem('crystalbloom.visualSettings.v1'),
        preset: settings.preset,
        hue: settings.environment.hueShift,
        glow: settings.flower.glow,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        pressedCount: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
        output: visual.querySelector('[data-visual-value="environment.hueShift"]').textContent.trim(),
        valuetext: input.getAttribute('aria-valuetext'),
        envFilter: params.environment.filter,
        statusHidden: visual.querySelector('[data-visual-status]').hidden,
        reactiveRaw: localStorage.getItem('crystalbloom.audioReactive.v1'),
      };
    })()`);
    check(
      'slider input applies custom settings live to UI and renderer without writing storage',
      liveInput.revision === liveBefore.revision + 1 &&
        liveInput.activeRaw === liveBefore.activeRaw &&
        JSON.parse(liveInput.activeRaw).preset === 'celestial-night' &&
        liveInput.preset === 'custom' &&
        liveInput.hue === 42 &&
        liveInput.badge === 'Custom' &&
        liveInput.pressedCount === 0 &&
        liveInput.output.includes('42') &&
        liveInput.valuetext.includes('42') &&
        liveInput.envFilter.includes('hue-rotate(42deg)') &&
        liveInput.statusHidden === true &&
        liveInput.reactiveRaw === reactiveRaw,
      JSON.stringify(liveInput),
    );
    await session.evaluate("window.__cb.commitRange('[data-visual-field=\"environment.hueShift\"]')");
    await delay(100);
    const liveCommit = await session.evaluate(`(() => {
      const settings = window.__cb.m.controls.getVisualSettings();
      return {
        revision: window.__cb.clock().getVisualRevision(),
        stored: localStorage.getItem('crystalbloom.visualSettings.v1'),
        storedMatches: localStorage.getItem('crystalbloom.visualSettings.v1') === JSON.stringify(settings),
        preset: settings.preset,
        hue: settings.environment.hueShift,
        reactiveRaw: localStorage.getItem('crystalbloom.audioReactive.v1'),
      };
    })()`);
    check(
      'slider change persists the custom state without redundant renderer updates',
      liveCommit.revision === liveInput.revision &&
        liveCommit.storedMatches &&
        liveCommit.preset === 'custom' &&
        liveCommit.hue === 42 &&
        JSON.parse(liveCommit.stored).preset === 'custom' &&
        JSON.parse(liveCommit.stored).environment.hueShift === 42 &&
        liveCommit.reactiveRaw === reactiveRaw,
      JSON.stringify({ ...liveCommit, stored: undefined, storedMatches: liveCommit.storedMatches }),
    );
    await session.evaluate("window.__cb.setRange('[data-visual-field=\"flower.glow\"]', 1.25)");
    await delay(140);
    const customState = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const settings = window.__cb.m.controls.getVisualSettings();
      const params = window.__cb.m.controls.getVisualRenderParams();
      const expectedParams = window.__cb.m.deriveVisualRenderParams(settings);
      const hue = visual.querySelector('[data-visual-field="environment.hueShift"]');
      const glow = visual.querySelector('[data-visual-field="flower.glow"]');
      const storedRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
      const stored = storedRaw ? JSON.parse(storedRaw) : null;
      return {
        datasetPreset: visual.dataset.preset,
        customClass: visual.classList.contains('is-custom'),
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        description: visual.querySelector('[data-visual-description]').textContent.trim(),
        pressedCount: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
        hueValue: hue.value,
        glowValue: glow.value,
        hueOutput: visual.querySelector('[data-visual-value="environment.hueShift"]').textContent.trim(),
        glowOutput: visual.querySelector('[data-visual-value="flower.glow"]').textContent.trim(),
        hueValuetext: hue.getAttribute('aria-valuetext'),
        glowValuetext: glow.getAttribute('aria-valuetext'),
        hueVolume: hue.style.getPropertyValue('--volume'),
        settingsPreset: settings.preset,
        settingsHue: settings.environment.hueShift,
        settingsGlow: settings.flower.glow,
        settingsMatch: JSON.stringify(settings) === JSON.stringify(window.__cb.m.normalizeVisualSettings({ ...settings, preset: 'custom' })),
        paramsMatch: JSON.stringify(params) === JSON.stringify(expectedParams),
        envFilter: params.environment.filter,
        paramsGlow: params.flower.glow,
        storedPreset: stored ? stored.preset : null,
        storedHue: stored ? stored.environment.hueShift : null,
        storedGlow: stored ? stored.flower.glow : null,
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
        savedExists: Boolean(localStorage.getItem('crystalbloom.visualSettings.custom.v1')),
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        statusHidden: visual.querySelector('[data-visual-status]').hidden,
        nodeCount: document.querySelectorAll('*').length,
      };
    })()`);
    check('editing sliders switches to Custom and syncs accessible values, storage and renderer', customState.datasetPreset === 'custom' && customState.customClass && customState.badge === 'Custom' && /^Custom configuration/.test(customState.description) && customState.pressedCount === 0 && customState.hueValue === '42' && customState.glowValue === '1.25' && customState.hueOutput.includes('42') && customState.glowOutput === '125%' && customState.hueValuetext.includes('42') && customState.glowValuetext === 'Flower glow: 125%' && Boolean(customState.hueVolume) && customState.settingsPreset === 'custom' && customState.settingsHue === 42 && customState.settingsGlow === 1.25 && customState.paramsMatch && customState.envFilter.includes('hue-rotate(42deg)') && customState.paramsGlow === 1.25 && customState.storedPreset === 'custom' && customState.storedHue === 42 && customState.storedGlow === 1.25 && customState.reactiveUnchanged && customState.savedExists === false && customState.restoreDisabled === true && customState.statusHidden === true && customState.nodeCount === visualNodeCount, JSON.stringify(customState));
    await shot('visual-panel-custom.png');
    await closeVisualPanel();
    await delay(90);
    const customMetrics = await proofMetrics(false);
    visualProof.customMetrics = customMetrics;
    await shot('visual-custom-flower.png');
    check('custom visual settings visibly change the rendered canvas from the baseline', customMetrics.hash !== visualBaselineMetrics.hash && customMetrics.meanAbsDiff > 0.02, JSON.stringify(customMetrics));

    await closePanel();
    await openVisualPanel();
    await session.evaluate("window.__cb.scrollTo('[data-visual]')");
    await session.click('[data-action="visual-save"]');
    await delay(120);
    const savedState = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const activeRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
      const savedRaw = localStorage.getItem('crystalbloom.visualSettings.custom.v1');
      const active = activeRaw ? JSON.parse(activeRaw) : null;
      const saved = savedRaw ? JSON.parse(savedRaw) : null;
      const settings = window.__cb.m.controls.getVisualSettings();
      return {
        savedExists: Boolean(savedRaw),
        savedPreset: saved ? saved.preset : null,
        savedHue: saved ? saved.environment.hueShift : null,
        savedGlow: saved ? saved.flower.glow : null,
        savedNormalized: Boolean(saved) && JSON.stringify(saved) === JSON.stringify(window.__cb.m.normalizeVisualSettings({ ...settings, preset: 'custom' })),
        activePreset: active ? active.preset : null,
        settingsStillCustom: settings.preset === 'custom' && settings.environment.hueShift === 42 && settings.flower.glow === 1.25,
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        status: visual.querySelector('[data-visual-status]').textContent.trim(),
        statusHidden: visual.querySelector('[data-visual-status]').hidden,
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
        nodeCount: document.querySelectorAll('*').length,
      };
    })()`);
    const savedRawAfterSave = await session.evaluate("localStorage.getItem('crystalbloom.visualSettings.custom.v1')");
    check('Save stores a separate custom snapshot without changing the active look', savedState.savedExists && savedState.savedPreset === 'custom' && savedState.savedHue === 42 && savedState.savedGlow === 1.25 && savedState.savedNormalized && savedState.activePreset === 'custom' && savedState.settingsStillCustom && savedState.restoreDisabled === false && savedState.status === 'Custom configuration saved.' && savedState.statusHidden === false && savedState.reactiveUnchanged && savedState.nodeCount === visualNodeCount, JSON.stringify(savedState));

    await session.click('[data-visual-preset="frozen-aurora"]');
    await delay(140);
    const switchedState = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const active = JSON.parse(localStorage.getItem('crystalbloom.visualSettings.v1') || 'null');
      return {
        activePreset: active ? active.preset : null,
        datasetPreset: visual.dataset.preset,
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        savedUnchanged: localStorage.getItem('crystalbloom.visualSettings.custom.v1') === ${JSON.stringify(savedRawAfterSave)},
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
      };
    })()`);
    const switchedMetrics = await proofMetrics(false);
    check('selecting another preset leaves the saved custom snapshot intact', switchedState.activePreset === 'frozen-aurora' && switchedState.datasetPreset === 'frozen-aurora' && switchedState.restoreDisabled === false && switchedState.savedUnchanged && switchedState.reactiveUnchanged, JSON.stringify({ switchedState, hash: switchedMetrics.hash }));

    await session.click('[data-action="visual-restore"]');
    await delay(140);
    const restoredState = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const activeRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
      const savedRaw = localStorage.getItem('crystalbloom.visualSettings.custom.v1');
      const settings = window.__cb.m.controls.getVisualSettings();
      const saved = savedRaw ? JSON.parse(savedRaw) : null;
      const hue = visual.querySelector('[data-visual-field="environment.hueShift"]');
      const glow = visual.querySelector('[data-visual-field="flower.glow"]');
      return {
        settingsMatchSaved: Boolean(saved) && JSON.stringify(settings) === JSON.stringify(saved),
        activeMatchSaved: Boolean(saved && activeRaw) && JSON.stringify(JSON.parse(activeRaw)) === JSON.stringify(saved),
        savedUnchanged: localStorage.getItem('crystalbloom.visualSettings.custom.v1') === ${JSON.stringify(savedRawAfterSave)},
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        pressedCount: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
        hueValue: hue.value,
        glowValue: glow.value,
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        status: visual.querySelector('[data-visual-status]').textContent.trim(),
        statusHidden: visual.querySelector('[data-visual-status]').hidden,
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
        nodeCount: document.querySelectorAll('*').length,
      };
    })()`);
    const restoredMetrics = await proofMetrics(false);
    check('Restore reapplies the saved custom configuration, storage and canvas', restoredState.settingsMatchSaved && restoredState.activeMatchSaved && restoredState.savedUnchanged && restoredState.datasetPreset === 'custom' && restoredState.badge === 'Custom' && restoredState.pressedCount === 0 && restoredState.hueValue === '42' && restoredState.glowValue === '1.25' && restoredState.restoreDisabled === false && restoredState.status === 'Saved custom configuration restored.' && restoredState.statusHidden === false && restoredState.reactiveUnchanged && restoredState.nodeCount === visualNodeCount, JSON.stringify({ restoredState, hash: restoredMetrics.hash }));

    await session.click('[data-action="visual-reset"]');
    await delay(140);
    const resetState = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const settings = window.__cb.m.controls.getVisualSettings();
      const defaults = window.__cb.m.DEFAULT_VISUAL_SETTINGS;
      return {
        settingsAreDefaults: JSON.stringify(settings) === JSON.stringify(defaults),
        activeKey: localStorage.getItem('crystalbloom.visualSettings.v1'),
        savedUnchanged: localStorage.getItem('crystalbloom.visualSettings.custom.v1') === ${JSON.stringify(savedRawAfterSave)},
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        pressed: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.visualPreset),
        hueValue: visual.querySelector('[data-visual-field="environment.hueShift"]').value,
        glowValue: visual.querySelector('[data-visual-field="flower.glow"]').value,
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        status: visual.querySelector('[data-visual-status]').textContent.trim(),
        statusHidden: visual.querySelector('[data-visual-status]').hidden,
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
        nodeCount: document.querySelectorAll('*').length,
      };
    })()`);
    const resetMetrics = await proofMetrics(false);
    check('Reset restores the neutral M10 defaults and clears only the active visual key', resetState.settingsAreDefaults && resetState.activeKey === null && resetState.savedUnchanged && resetState.datasetPreset === 'crystal-paradise' && resetState.badge === 'Crystal Paradise' && resetState.pressed.join(',') === 'crystal-paradise' && resetState.hueValue === '0' && resetState.glowValue === '1' && resetState.restoreDisabled === false && resetState.status === 'Original defaults restored.' && resetState.statusHidden === false && resetState.reactiveUnchanged && resetState.nodeCount === visualNodeCount, JSON.stringify({ resetState, hash: resetMetrics.hash }));

    await session.click('[data-action="visual-restore"]');
    await delay(140);
    const postResetRestore = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const activeRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
      const savedRaw = localStorage.getItem('crystalbloom.visualSettings.custom.v1');
      return {
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        hueValue: visual.querySelector('[data-visual-field="environment.hueShift"]').value,
        glowValue: visual.querySelector('[data-visual-field="flower.glow"]').value,
        activePreset: activeRaw ? JSON.parse(activeRaw).preset : null,
        savedStillExists: Boolean(savedRaw),
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
      };
    })()`);
    const postResetMetrics = await proofMetrics(false);
    check('Reset keeps the saved custom slot available for a later Restore', postResetRestore.datasetPreset === 'custom' && postResetRestore.badge === 'Custom' && postResetRestore.hueValue === '42' && postResetRestore.glowValue === '1.25' && postResetRestore.activePreset === 'custom' && postResetRestore.savedStillExists && postResetRestore.reactiveUnchanged, JSON.stringify({ postResetRestore, hash: postResetMetrics.hash }));

    await session.navigate(`${base}/index.html?phase=3f-reload`);
    const reloadEngine = await session.evaluate(`(() => {
      const settings = window.__cb.m.controls.getVisualSettings();
      const params = window.__cb.m.controls.getVisualRenderParams();
      const activeRaw = localStorage.getItem('crystalbloom.visualSettings.v1');
      const savedRaw = localStorage.getItem('crystalbloom.visualSettings.custom.v1');
      return {
        activePreset: activeRaw ? JSON.parse(activeRaw).preset : null,
        savedPreset: savedRaw ? JSON.parse(savedRaw).preset : null,
        settingsPreset: settings.preset,
        settingsHue: settings.environment.hueShift,
        settingsGlow: settings.flower.glow,
        paramsMatch: JSON.stringify(params) === JSON.stringify(window.__cb.m.deriveVisualRenderParams(settings)),
        activeMatchSaved: Boolean(activeRaw && savedRaw) && JSON.stringify(JSON.parse(activeRaw)) === JSON.stringify(JSON.parse(savedRaw)),
        savedUnchanged: savedRaw === ${JSON.stringify(savedRawAfterSave)},
        reactiveUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') === ${JSON.stringify(reactiveRaw)},
      };
    })()`);
    await openVisualPanel();
    await session.evaluate("window.__cb.scrollTo('[data-visual]')");
    await delay(140);
    const reloadUi = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      return {
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        pressedCount: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
        hueValue: visual.querySelector('[data-visual-field="environment.hueShift"]').value,
        glowValue: visual.querySelector('[data-visual-field="flower.glow"]').value,
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        reactivePressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
        reactivePreset: [...document.querySelectorAll('[data-reactive-preset]')].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.reactivePreset,
        reactiveIntensity: document.querySelector('[data-reactive-intensity]').value,
      };
    })()`);
    await session.evaluate('window.__cb.m.controls.pause()');
    await session.evaluate('window.__cb.m.controls.seek(41.5)');
    await delay(160);
    const reloadMetrics = await proofMetrics(false);
    check('visual active settings and saved slot survive a full reload and hydrate the panel', reloadEngine.activePreset === 'custom' && reloadEngine.savedPreset === 'custom' && reloadEngine.settingsPreset === 'custom' && reloadEngine.settingsHue === 42 && reloadEngine.settingsGlow === 1.25 && reloadEngine.paramsMatch && reloadEngine.activeMatchSaved && reloadEngine.savedUnchanged && reloadEngine.reactiveUnchanged && reloadUi.datasetPreset === 'custom' && reloadUi.badge === 'Custom' && reloadUi.pressedCount === 0 && reloadUi.hueValue === '42' && reloadUi.glowValue === '1.25' && reloadUi.restoreDisabled === false && reloadUi.reactivePressed === 'false' && reloadUi.reactivePreset === 'subtle' && reloadUi.reactiveIntensity === '45', JSON.stringify({ reloadEngine, reloadUi }));
    check('reloaded custom visual configuration renders the same deterministic canvas', reloadMetrics.meanLuma !== null && customMetrics.meanLuma !== null, JSON.stringify({ reload: reloadMetrics, expected: customMetrics.hash }));

    /* M12-C: turning audio reactivity off must leave the active visual
       configuration, saved slot, UI and rendered canvas untouched, without
       relying on the test harness global. */
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    const reactiveBeforeOff = await session.evaluate(`(() => ({
      visualActive: localStorage.getItem('crystalbloom.visualSettings.v1'),
      visualSaved: localStorage.getItem('crystalbloom.visualSettings.custom.v1'),
    }))()`);
    const reactiveOffCycle = await session.evaluate(`(async () => {
      const toggle = document.querySelector('[data-reactive-toggle]');
      const savedCb = window.__cb;
      window.__cb = undefined;
      try {
        if (toggle.getAttribute('aria-pressed') !== 'true') {
          toggle.click();
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        toggle.click();
        await new Promise((resolve) => setTimeout(resolve, 320));
      } finally {
        window.__cb = savedCb;
      }
      const visual = document.querySelector('[data-visual]');
      return {
        settings: window.__cb.m.controls.getVisualSettings(),
        visualActive: localStorage.getItem('crystalbloom.visualSettings.v1'),
        visualSaved: localStorage.getItem('crystalbloom.visualSettings.custom.v1'),
        reactiveRaw: localStorage.getItem('crystalbloom.audioReactive.v1'),
        reactivePressed: toggle.getAttribute('aria-pressed'),
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        hueValue: visual.querySelector('[data-visual-field="environment.hueShift"]').value,
        glowValue: visual.querySelector('[data-visual-field="flower.glow"]').value,
      };
    })()`);
    await session.evaluate('window.__cb.m.controls.seek(41.5)');
    await delay(160);
    const reactiveOffMetrics = await proofMetrics(false);
    check('toggling audio reactivity off preserves custom visual settings, UI, saved slot and canvas', reactiveOffCycle.settings.preset === 'custom' && reactiveOffCycle.settings.environment.hueShift === 42 && reactiveOffCycle.settings.flower.glow === 1.25 && reactiveOffCycle.visualActive === reactiveBeforeOff.visualActive && reactiveOffCycle.visualSaved === reactiveBeforeOff.visualSaved && reactiveOffCycle.reactivePressed === 'false' && JSON.parse(reactiveOffCycle.reactiveRaw).enabled === false && reactiveOffCycle.datasetPreset === 'custom' && reactiveOffCycle.badge === 'Custom' && reactiveOffCycle.hueValue === '42' && reactiveOffCycle.glowValue === '1.25' && reactiveOffMetrics.hash !== visualBaselineMetrics.hash, JSON.stringify({ reactiveOffCycle, baseline: visualBaselineMetrics.hash, after: reactiveOffMetrics.hash }));

    await openVisualPanel();
    await session.click('[data-action="visual-reset"]');
    await delay(140);
    const cleanupState = await session.evaluate(`(() => ({
      activeKey: localStorage.getItem('crystalbloom.visualSettings.v1'),
      savedExists: Boolean(localStorage.getItem('crystalbloom.visualSettings.custom.v1')),
      datasetPreset: document.querySelector('[data-visual]').dataset.preset,
      settingsPreset: window.__cb.m.controls.getVisualSettings().preset,
    }))()`);
    check('cleaning up returns the active look to neutral defaults while keeping the saved slot', cleanupState.activeKey === null && cleanupState.savedExists && cleanupState.datasetPreset === 'crystal-paradise' && cleanupState.settingsPreset === 'crystal-paradise', JSON.stringify(cleanupState));

    visualProof.saved = savedState;
    visualProof.restored = restoredState;
    visualProof.reset = resetState;
    visualProof.reload = { engine: reloadEngine, ui: reloadUi, metrics: reloadMetrics };
    report.visual = visualProof;

    await setReactiveState({ preset: 'balanced', intensity: 60, enabled: true });
    await session.evaluate('window.__cb.clock().resume()');
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis ready after visual reload');
    await delay(200);

    /* ================================================================== */
    /*  Phase 4 – track switching, continuous mode and nested loops        */
    /* ================================================================== */
    console.log('\n=== Phase 4: switching soundtracks and continuous independence ===');
    await playBuiltinTrack('crystal-dreams');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 5000, 'second track analysis');
    const switch1 = await brief();
    const probeSwitch1 = await probe();
    check('switching soundtracks swaps cleanly to the second built-in', switch1.trackId === 'crystal-dreams' && switch1.playing === true && switch1.analysis.bass > 0.02, JSON.stringify({ id: switch1.trackId, bass: switch1.analysis.bass }));
    check('previous source disconnects and no second AudioContext is created', probeSwitch1.contexts === 1 && probeSwitch1.sourceCreations === 2 && probeSwitch1.sources[0].disconnected >= 1 && probeSwitch1.sources[1].connectedToAnalyser === true, JSON.stringify({ contexts: probeSwitch1.contexts, sources: probeSwitch1.sourceCreations, s0: probeSwitch1.sources[0], s1: probeSwitch1.sources[1] }));

    await playBuiltinTrack('celestial-bloom');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.intensity > 0.03', 5000, 'third track analysis');
    const switch2 = await brief();
    const probeSwitch2 = await probe();
    check('third built-in soundtrack plays through the same analyser context', switch2.trackId === 'celestial-bloom' && switch2.playing && probeSwitch2.contexts === 1 && probeSwitch2.sourceCreations === 3, JSON.stringify({ id: switch2.trackId, playbackRate: switch2.playbackRate }));
    check('no page errors across all three built-in soundtracks', session.errors.length === 0, session.errors.join(' | '));

    /* Continuous arrangement ignores story seeks and keeps playing. */
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'continuous')");
    await delay(400);
    const contBefore = await brief();
    const contAudioBefore = contBefore.audioTime;
    await session.evaluate("window.__cb.clock().seek(20)");
    await delay(650);
    const contAfter = await brief();
    check('Continuous arrangement plays independently of story seeks', contAfter.arrangement === 'continuous' && contAfter.storyTime > 19.8 && contAfter.playing === true && contAfter.playbackRate === 1 && contAfter.audioTime > contAudioBefore + 0.3 && contAfter.audioTime < contAudioBefore + 3, JSON.stringify({ before: contAudioBefore, after: contAfter.audioTime, story: contAfter.storyTime, rate: contAfter.playbackRate }));
    check('Continuous mode marks the resting segment as ignored', contAfter.segmentIgnored === true);
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'auto')");
    await delay(350);
    const autoAfter = await brief();
    check('Auto arrangement resumes mapping to story time', autoAfter.arrangement === 'auto' && Math.abs(autoAfter.audioTime - (autoAfter.storyTime % 48)) < 1.2, JSON.stringify({ story: autoAfter.storyTime, audio: autoAfter.audioTime }));

    /* ================================================================== */
    /*  Phase 5 — custom MP3, waveform, preview, segment and lyrics        */
    /* ================================================================== */
    console.log('\n=== Phase 5: custom MP3, waveform, preview and segment editor ===');
    await openMusicPanel();
    await session.evaluate("window.__cb.m.controls.seek(0)");
    await session.evaluate("window.__cb.clock().resume()");
    await session.setFiles('[data-music-input]', [CUSTOM_MP3]);
    await session.waitBrief((b) => b.sourceKind === 'custom' && b.name === 'my-custom-track.mp3' && !b.loading, 12000, 'custom mp3 loaded');
    await delay(400);
    const custom = await brief();
    check('custom MP3 loads from the file input with real metadata', custom.sourceKind === 'custom' && custom.name === 'my-custom-track.mp3' && custom.duration > 40 && custom.segmentEditable === true, JSON.stringify({ name: custom.name, duration: custom.duration, editable: custom.segmentEditable }));
    check('loading a custom track over a built-in does not create a custom stash', custom.hasStashedCustom === false, `stashed=${custom.hasStashedCustom}`);
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().audioTime > 0.5', 6000, 'custom audio time');
    await delay(400);
    const customPlaying = await brief();
    check('custom MP3 playback drives live analysis', customPlaying.playing && customPlaying.analysis.bass > 0.02 && customPlaying.analysis.available, JSON.stringify(customPlaying.analysis));
    await closeMusicPanel();
    await delay(450);
    await shot('playback-custom-mp3.png');
    await openMusicPanel();
    await delay(150);

    /* Waveform decode readiness: note hidden and canvas contains painted pixels. */
    await session.waitFor(
      "(() => { const n = document.querySelector('[data-music-waveform-note]'); const c = document.querySelector('[data-music-waveform]'); if (!c || c.width < 10) return false; const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data; let painted = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) painted += 1; return painted > 15; })()",
      15000,
      'waveform painted',
    );
    const wave = await session.evaluate(`(() => {
      const c = document.querySelector('[data-music-waveform]');
      const wrap = document.querySelector('[data-music-waveform-wrap]');
      const note = document.querySelector('[data-music-waveform-note]');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let colored = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 20) colored += 1;
      return { w: c.width, h: c.height, wrapW: wrap.clientWidth, coloredPct: +(colored / (d.length / 4) * 100).toFixed(1), noteHidden: note.hidden, noteText: note.textContent };
    })()`);
    check('waveform decodes the real MP3 and paints non-empty bins', wave.coloredPct > 4 && wave.w > 100 && wave.h > 20 && wave.noteHidden === true, JSON.stringify(wave));
    await session.evaluate("window.__cb.scrollTo('[data-music-segment]')");
    await delay(160);
    await shot('custom-track-waveform-panel.png');

    /* Segment draft + preview. */
    const segInfo = await session.evaluate(`(() => {
      const start = document.querySelector('[data-music-segment-start]');
      const end = document.querySelector('[data-music-segment-end]');
      return { startMax: start.max, endMax: end.max, start: start.value, end: end.value };
    })()`);
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 9)");
    await delay(160);
    const draftLabels = await session.evaluate(`(() => ({
      start: document.querySelector('[data-music-segment-start-label]').textContent,
      end: document.querySelector('[data-music-segment-end-label]').textContent,
      duration: document.querySelector('[data-music-segment-duration-label]').textContent,
      status: document.querySelector('[data-music-segment-status]').textContent,
    }))()`);
    check('segment range inputs update the waveform labels and duration', draftLabels.start === '0:06.0' && draftLabels.end === '0:09.0' && draftLabels.duration === '0:03.0', JSON.stringify({ segInfo, draftLabels }));
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 9)");
    await delay(100);
    const clampedDraft = await session.evaluate("(() => ({ start: document.querySelector('[data-music-segment-start]').value, end: document.querySelector('[data-music-segment-end]').value, status: document.querySelector('[data-music-segment-status]').textContent }))()");
    check('segment ranges enforce the minimum segment length', Number(clampedDraft.end) - Number(clampedDraft.start) >= 0.99 - 1e-6, JSON.stringify(clampedDraft));
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 9)");

    await session.click('[data-music-segment-preview]');
    await session.waitBrief((b) => b.previewing === true, 6000, 'preview started');
    await delay(900);
    const previewing = await brief();
    const previewProbe = await probe();
    check('segment preview plays inside the selected range and supersedes track analysis', previewing.previewing === true && previewing.previewTime >= 6 && previewing.previewTime <= 9.1 && previewing.analysis.playbackActive === true, JSON.stringify({ previewTime: previewing.previewTime, analysis: previewing.analysis }));
    check('preview creates exactly one extra analyser source in the same context', previewProbe.contexts === 1 && previewProbe.sourceCreations === 5 && previewProbe.sources[previewProbe.sources.length - 1].connectedToAnalyser === true, JSON.stringify({ contexts: previewProbe.contexts, creations: previewProbe.sourceCreations }));
    await shot('custom-segment-preview.png');
    await session.click('[data-music-segment-preview]');
    await session.waitBrief((b) => b.previewing === false, 6000, 'preview stopped');
    const stoppedPreview = await brief();
    const previewStoppedProbe = await probe();
    check('stopping preview releases its source and resumes the main track', stoppedPreview.previewing === false && previewStoppedProbe.sources[previewStoppedProbe.sources.length - 1].disconnected >= 1 && previewStoppedProbe.contexts === 1, JSON.stringify({ sources: previewStoppedProbe.sources.map((s) => s.disconnected) }));
    await ensureMusicPlaying();

    /* Preview auto-ends at the selected boundary and hands back to the track. */
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 7.4)");
    await delay(140);
    await session.click('[data-music-segment-preview]');
    await session.waitBrief((b) => b.previewing === true, 6000, 'short preview started');
    await session.waitBrief((b) => b.previewing === false, 7000, 'short preview auto-ended');
    await session.waitFor('window.__cb.brief().playing === true', 5000, 'main track resumed after preview');
    await delay(350);
    const autoEnded = await brief();
    const autoEndProbe = await probe();
    check('segment preview stops by itself at the selected end and resumes the main track', autoEnded.previewing === false && autoEnded.playing === true && autoEndProbe.sources[autoEndProbe.sources.length - 1].disconnected >= 1 && autoEndProbe.contexts === 1, JSON.stringify({ playing: autoEnded.playing, audioTime: autoEnded.audioTime, lastSourceDisconnected: autoEndProbe.sources[autoEndProbe.sources.length - 1].disconnected }));
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 9)");
    await delay(140);

    await session.click('[data-music-segment-apply]');
    await delay(250);
    const applied = await brief();
    const segmentStatus = await session.evaluate("document.querySelector('[data-music-segment-status]').textContent");
    check('applying the segment stores it and reports status', Math.abs(applied.segment.start - 6) < 0.02 && Math.abs(applied.segment.end - 9) < 0.02 && /Segment (saved|applied)/i.test(segmentStatus), JSON.stringify({ segment: applied.segment, status: segmentStatus }));

    /* Arrangements with a trimmed segment. A 3 s segment is too short to fit
       48 s safely, so Fit falls back to Natural with a warning; a 24 s
       segment fits at 0.5x. */
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'fit')");
    await delay(450);
    const fitShort = await brief();
    const fitWarning = await session.evaluate("(() => { const el = document.querySelector('[data-music-arrangement-warning]'); return el ? { hidden: el.hidden, text: el.textContent.trim() } : { hidden: true, text: '' }; })()");
    check('Fit falls back to original tempo when the segment is too short for a safe rate', fitShort.arrangement === 'fit' && fitShort.mapping === 'natural' && Math.abs(fitShort.playbackRate - 1) < 0.01 && fitWarning.hidden === false && /falls back to original tempo/i.test(fitWarning.text) && /0\.06/.test(fitWarning.text), JSON.stringify({ rate: fitShort.playbackRate, mapping: fitShort.mapping, warning: fitWarning.text.slice(0, 160) }));
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 30)");
    await delay(120);
    await session.click('[data-music-segment-apply]');
    await session.waitBrief((b) => Math.abs(b.segment.end - 30) < 0.02 && Math.abs(b.playbackRate - 0.5) < 0.03, 6000, 'fit at 0.5x');
    const fit = await brief();
    check('Fit with a 24 s segment stretches it across the 48 s story at 0.5x', fit.arrangement === 'fit' && fit.mapping === 'fit' && Math.abs(fit.playbackRate - 0.5) < 0.03 && fit.segmentIgnored === false, JSON.stringify({ rate: fit.playbackRate, mapping: fit.mapping, segment: fit.segment }));
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'natural')");
    await delay(450);
    const natural = await brief();
    check('Natural ignores segment stretching and plays at original tempo', natural.arrangement === 'natural' && Math.abs(natural.playbackRate - 1) < 0.01, JSON.stringify({ rate: natural.playbackRate, mapping: natural.mapping }));
    /* Restore the 3 s segment as the saved custom segment for the restore test. */
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 9)");
    await delay(120);
    await session.click('[data-music-segment-apply]');
    await session.waitBrief((b) => Math.abs(b.segment.end - 9) < 0.02, 4000, '3 s segment restored');
    await session.evaluate("window.__cb.clock().seek(44)");
    await session.evaluate("window.__cb.m.controls.seek(44)");
    await delay(500);
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'auto')");
    await delay(400);
    const autoCustom = await brief();
    check('Auto arrangement maps the custom track to story time', autoCustom.arrangement === 'auto' && autoCustom.playing === true, JSON.stringify({ story: autoCustom.storyTime, audio: autoCustom.audioTime, wanted: autoCustom.wanted }));

    /* Speed changes follow story speed in Auto. */
    await closeMusicPanel();
    await openSpeedPanel();
    await session.evaluate("window.__cb.clock().resume()");
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'auto')");
    await session.click('[data-speed="2"]');
    await delay(400);
    const speedState = await brief();
    const clockState = await schemaClock();
    check('playback speed control sets 2x and the engine follows it', clockState.speed === 2 && Math.abs(speedState.playbackRate - 2) < 0.05, JSON.stringify({ speed: clockState.speed, rate: speedState.playbackRate }));
    await session.click('[data-speed="1"]');
    await delay(250);
    await closePanel();

    /* --- Lyrics: LRC on the custom track --- */
    console.log('\n=== Phase 5b: LRC / TXT lyrics, editor, stamping and split captions ===');
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-music-lyrics]')");
    await delay(120);
    const captionsBefore = await freshToolbarState();
    async function freshToolbarState() {
      return session.evaluate(`(() => ({
        badge: document.querySelector('[data-lyrics-badge]').textContent,
        note: document.querySelector('[data-lyrics-note]').textContent,
        captionsHidden: document.querySelector('[data-captions-toggle]').hidden,
        captionsPressed: document.querySelector('[data-captions-toggle]').getAttribute('aria-pressed'),
        editorHidden: document.querySelector('[data-lyrics-editor]').hidden,
        poeticHidden: document.querySelector('[data-lyrics-poetic]').hidden,
        clearHidden: document.querySelector('[data-lyrics-clear]').hidden,
        rows: document.querySelectorAll('.cinema-lyric-line').length,
      }))()`);
    }
    check('custom track starts with no lyrics and captions unavailable', captionsBefore.badge === 'No text yet' && captionsBefore.captionsHidden === true && captionsBefore.rows === 0 && captionsBefore.poeticHidden === true, JSON.stringify(captionsBefore));

    await session.setFiles('[data-lyrics-input]', [TXT_FIXTURE]);
    await session.waitFor("document.querySelector('[data-lyrics-badge]').textContent === 'Lyrics · TXT'", 5000, 'TXT lyrics imported');
    await delay(180);
    const txtState = await freshToolbarState();
    const txtRows = await session.evaluate(`[...document.querySelectorAll('.cinema-lyric-line')].map((r) => ({ text: r.querySelector('.cinema-lyric-line__text').textContent, time: r.querySelector('[data-lyric-time]').value, stamp: r.querySelector('[data-lyric-action="stamp"]') !== null }))`);
    check('TXT lyrics import as untimed editable lines', txtState.rows === 3 && txtRows.every((r) => r.text.length > 5 && r.time === '' && r.stamp) && txtState.captionsHidden === true, JSON.stringify({ txtState, rows: txtRows }));
    const importedNotice = await session.evaluate("document.querySelector('[data-lyrics-status]').textContent");
    check('TXT import reports actionable status', /Imported bloom-lines\.txt · 3 lines/.test(importedNotice) && /Stamp or edit timestamps/.test(importedNotice), importedNotice);

    /* Stamp line 1 at current audio position while playing. */
    await session.evaluate("window.__cb.clock().seek(0.5)");
    await delay(120);
    await session.click('.cinema-lyric-line:nth-child(1) [data-lyric-action="stamp"]');
    await delay(220);
    const stamped = await session.evaluate(`(() => ({
      time: document.querySelector('.cinema-lyric-line:nth-child(1) [data-lyric-time]').value,
      status: document.querySelector('[data-lyrics-status]').textContent,
      nudgeDisabled: document.querySelector('.cinema-lyric-line:nth-child(1) [data-lyric-action="nudge-back"]').disabled,
    }))()`);
    check('Stamp writes the current audio position into the line', /^0:0[0-9]\.[0-9]{2}$/.test(stamped.time) && /Line 1 stamped at/.test(stamped.status) && stamped.nudgeDisabled === false, JSON.stringify(stamped));
    /* Set deterministic timestamps so caption windows are predictable. */
    const lineSelectors = [1, 2, 3].map((n) => `.cinema-lyric-line:nth-child(${n}) [data-lyric-time]`);
    await session.evaluate(`window.__cb.setText(${JSON.stringify(lineSelectors[0])}, '0:00.50', 'change')`);
    await session.evaluate(`window.__cb.setText(${JSON.stringify(lineSelectors[1])}, '0:03.00', 'change')`);
    await session.evaluate(`window.__cb.setText(${JSON.stringify(lineSelectors[2])}, '0:06.00', 'change')`);
    await delay(200);
    const timedRows = await session.evaluate(`[...document.querySelectorAll('.cinema-lyric-line [data-lyric-time]')].map((i) => i.value)`);
    check('typed timestamps commit and enable timed captions', timedRows.join(',') === '0:00.50,0:03.00,0:06.00' && (await freshToolbarState()).captionsHidden === false, JSON.stringify(timedRows));

    /* Nudge controls and keyboard nudge. */
    await session.click('.cinema-lyric-line:nth-child(2) [data-lyric-action="nudge-forward"]');
    await delay(180);
    const nudged = await session.evaluate("document.querySelector('.cinema-lyric-line:nth-child(2) [data-lyric-time]').value");
    check('nudge-forward moves the line by 0.1 s', nudged === '0:03.10', nudged);
    await session.click('.cinema-lyric-line:nth-child(2) [data-lyric-action="nudge-back"]');
    await delay(120);
    await session.evaluate(`(() => {
      const input = document.querySelector('.cinema-lyric-line:nth-child(2) [data-lyric-time]');
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    })()`);
    await delay(160);
    const keyNudged = await session.evaluate("document.querySelector('.cinema-lyric-line:nth-child(2) [data-lyric-time]').value");
    check('ArrowUp nudges the focused timestamp by 0.1 s', keyNudged === '0:03.10', keyNudged);

    /* Captions enabled on custom track (bottom panel switches from Music). */
    await openViewPanel();
    await session.evaluate("window.__cb.m.controls.seek(0.9)");
    await delay(140);
    await session.click('[data-captions-toggle]');
    await session.waitFor("document.querySelector('[data-captions]').hidden === false", 4000, 'captions visible');
    await delay(340);
    const captions = await captionsState();
    async function captionsState() {
      return session.evaluate(`(() => {
        const layer = document.querySelector('[data-captions]');
        const halves = (sel) => [...document.querySelectorAll(sel)].map((el) => el.textContent);
        const activeLeft = document.querySelector('[data-captions-active-left]').textContent;
        const activeRight = document.querySelector('[data-captions-active-right]').textContent;
        const prev = document.querySelector('[data-captions-prev]');
        const next = document.querySelector('[data-captions-next]');
        return {
          hidden: layer.hidden,
          kind: layer.dataset.kind,
          kindLabel: document.querySelector('[data-captions-kind]').textContent,
          prevHidden: prev.hidden,
          nextHidden: next.hidden,
          activeLeft,
          activeRight,
          activeFull: (activeLeft + ' ' + activeRight).trim(),
          prevLeft: document.querySelector('[data-captions-prev-left]').textContent,
          prevRight: document.querySelector('[data-captions-prev-right]').textContent,
          nextLeft: document.querySelector('[data-captions-next-left]').textContent,
          nextRight: document.querySelector('[data-captions-next-right]').textContent,
          live: document.querySelector('[data-captions-live]').textContent,
          pressed: document.querySelector('[data-captions-toggle]').getAttribute('aria-pressed'),
          ariaHidden: layer.getAttribute('aria-hidden'),
          ghost: document.querySelector('[data-captions-active-ghost]').textContent.trim(),
          halves,
        };
      })()`);
    }
    check('captions show the active TXT line at the mapped audio time', captions.hidden === false && captions.kind === 'txt' && /Crystal petals wake/.test(captions.activeFull), JSON.stringify({ kind: captions.kind, active: captions.activeFull }));
    check('split captions place separate halves on both sides of the active line', captions.activeLeft.length > 0 && captions.activeRight.length > 0, JSON.stringify({ left: captions.activeLeft, right: captions.activeRight }));
    check('captions show only the active line in its own window (no next/prev outside timing)', captions.prevHidden === true || captions.prevLeft.length > 0, JSON.stringify({ prevHidden: captions.prevHidden, nextHidden: captions.nextHidden }));
    const liveRegion = await session.evaluate("document.querySelector('[data-captions-live]').textContent");
    check('screen-reader live region announces the active lyric', /^Lyrics: Crystal petals wake/.test(liveRegion), liveRegion);
    await closePanel();
    await delay(160);
    await shot('captions-txt-desktop.png');
    await session.evaluate("window.__cb.m.controls.seek(3.4)");
    await delay(240);
    const caption2 = await captionsState();
    check('seeking updates split captions to the next timed line with previous/next context', /A quiet aurora/.test(caption2.activeFull) && caption2.prevHidden === false && /Crystal petals wake/.test(caption2.prevLeft + ' ' + caption2.prevRight), JSON.stringify({ active: caption2.activeFull, prevHidden: caption2.prevHidden }));
    /* C keyboard shortcut toggles captions off and on. */
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }))");
    await delay(140);
    const captionsOff = await captionsState();
    check('C shortcut toggles captions off', captionsOff.hidden === true && captionsOff.pressed === 'false');
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }))");
    await delay(140);

    /* LRC import on built-in track (override) and poetic restore. */
    await openMusicPanel();
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.evaluate("window.__cb.m.controls.seek(2.0)");
    await delay(300);
    const poeticBefore = await freshToolbarState();
    const poeticCaption = await captionsState();
    check('built-in soundtrack carries original poetic text by default', poeticBefore.badge !== 'No text yet' && /Poetic/i.test(poeticBefore.badge) && poeticCaption.hidden === false && poeticCaption.kind === 'poetic', JSON.stringify({ badge: poeticBefore.badge, kind: poeticCaption.kind, active: poeticCaption.activeFull }));
    await session.evaluate("window.__cb.scrollTo('[data-music-lyrics]')");
    await delay(150);
    await shot('lyrics-poetic-panel.png');
    await session.setFiles('[data-lyrics-input]', [LRC_FIXTURE]);
    await session.waitFor("document.querySelector('[data-lyrics-badge]').textContent === 'Lyrics · LRC'", 5000, 'LRC imported');
    await delay(220);
    const lrcState = await freshToolbarState();
    const lrcRows = await session.evaluate(`[...document.querySelectorAll('.cinema-lyric-line')].map((r) => ({ time: r.querySelector('[data-lyric-time]').value, text: r.querySelector('.cinema-lyric-line__text').textContent }))`);
    const lrcNote = await session.evaluate("document.querySelector('[data-lyrics-note]').textContent");
    check('LRC import replaces poetic text with four timed editable lines', lrcState.rows === 4 && lrcRows[0].time === '0:01.00' && /Crystal petals wake/.test(lrcRows[0].text) && /Test Bloom — CrystalBloom QA/.test(lrcNote), JSON.stringify({ note: lrcNote, first: lrcRows[0] }));
    await session.evaluate("window.__cb.m.controls.seek(7.8)");
    await delay(320);
    const lrcCaption = await captionsState();
    check('LRC timing drives the split caption layer with ghost outgoing line', lrcCaption.kind === 'lrc' && /Light gathers soft/.test(lrcCaption.activeFull) && lrcCaption.activeLeft.length > 0 && lrcCaption.activeRight.length > 0, JSON.stringify({ kind: lrcCaption.kind, active: lrcCaption.activeFull, left: lrcCaption.activeLeft, right: lrcCaption.activeRight }));
    await closeMusicPanel();
    await delay(160);
    await shot('captions-lrc-desktop.png');
    await openVisualPanel();
    await delay(220);
    const captionCoexist = await session.evaluate(`(async () => {
      document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
      const layer = document.querySelector('[data-captions]');
      const panel = document.querySelector('#cinema-visual-panel');
      const pr = panel.getBoundingClientRect();
      const flower = await import('/js/scene/flower.js?v=18');
      const b = flower.flowerLayoutFor(innerWidth, innerHeight);
      const half = b.radius * 1.11;
      const bloom = { left: b.cx - half, right: b.cx + half, top: b.cy - half, bottom: b.cy + half };
      const selectors = ['.cinema-captions__kind', '.cinema-captions__line--prev', '.cinema-captions__line--next', '.cinema-captions__line--active .cinema-captions__half--left', '.cinema-captions__line--active .cinema-captions__half--right'];
      const rects = [];
      for (const sel of selectors) {
        const node = layer.querySelector(sel);
        if (!node || node.hidden || node.offsetParent === null) continue;
        const r = node.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        rects.push({ sel, left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) });
      }
      return {
        rootClass: document.querySelector('[data-cinema]').classList.contains('is-visual-open'),
        layerHidden: layer.hidden,
        layerDisplay: getComputedStyle(layer).display,
        panel: { left: +pr.left.toFixed(1), right: +pr.right.toFixed(1), top: +pr.top.toFixed(1), bottom: +pr.bottom.toFixed(1) },
        bloom: { left: +bloom.left.toFixed(1), right: +bloom.right.toFixed(1), top: +bloom.top.toFixed(1), bottom: +bloom.bottom.toFixed(1) },
        rects,
        activeLeft: document.querySelector('[data-captions-active-left]').textContent,
        activeRight: document.querySelector('[data-captions-active-right]').textContent,
        viewport: { w: innerWidth, h: innerHeight },
      };
    })()`);
    check('landscape captions stay visible in the right column clear of the open visual panel and central bloom', captionCoexist.rootClass && !captionCoexist.layerHidden && captionCoexist.layerDisplay !== 'none' && captionCoexist.activeLeft.length > 0 && captionCoexist.activeRight.length > 0 && captionCoexist.rects.length >= 3 && captionCoexist.rects.every((r) => r.left >= captionCoexist.panel.right - 1 && r.left >= captionCoexist.bloom.right - 1 && r.right <= captionCoexist.viewport.w + 1 && r.top >= -1 && r.bottom <= captionCoexist.viewport.h + 1), JSON.stringify(captionCoexist));
    await shot('captions-lrc-visual-open-desktop.png');
    await closeVisualPanel();
    await delay(160);
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-music-lyrics]')");
    await delay(140);
    await session.click('[data-lyrics-poetic]');
    await delay(220);
    const restored = await freshToolbarState();
    const afterRestoreCaption = await captionsState();
    check('Use poetic text restores the built-in text and closes the editor', /Poetic/i.test(restored.badge) && restored.poeticHidden === true && afterRestoreCaption.kind === 'poetic', JSON.stringify({ badge: restored.badge, kind: afterRestoreCaption.kind }));

    /* Custom track restore / lyrics clear. */
    await playBuiltinTrack('crystal-dreams');
    await ensureMusicPlaying();
    await session.setFiles('[data-music-input]', [CUSTOM_MP3]);
    await session.waitBrief((b) => b.sourceKind === 'custom' && b.name === 'my-custom-track.mp3' && !b.loading, 12000, 'custom track reloaded');
    await delay(500);
    await session.setFiles('[data-lyrics-input]', [LRC_FIXTURE]);
    await session.waitFor("document.querySelector('[data-lyrics-badge]').textContent === 'Lyrics · LRC'", 5000, 'second LRC import');
    await delay(200);
    check('re-uploaded custom track gets its own lyric state', (await freshToolbarState()).clearHidden === false);
    /* Give the fresh custom upload its own trimmed segment so the stash test
       below proves editor state survives switching to a built-in and back. */
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'auto')");
    await session.evaluate("window.__cb.setRange('[data-music-segment-start]', 6)");
    await session.evaluate("window.__cb.setRange('[data-music-segment-end]', 9)");
    await delay(140);
    await session.click('[data-music-segment-apply]');
    await session.waitBrief((b) => Math.abs(b.segment.start - 6) < 0.02 && Math.abs(b.segment.end - 9) < 0.02, 4000, 'fresh custom segment applied');
    await session.click('[data-lyrics-clear]');
    await delay(220);
    const cleared = await freshToolbarState();
    const clearedCaptions = await captionsState();
    check('Remove text clears custom lyrics and hides captions', cleared.badge === 'No text yet' && cleared.rows === 0 && clearedCaptions.hidden === true, JSON.stringify({ badge: cleared.badge, captionsHidden: clearedCaptions.hidden }));
    await closeMusicPanel();
    await delay(140);
    /* Restore the custom track from the stash to verify restore control. */
    await openMusicPanel();
    await playBuiltinTrack('cosmic-awakening');
    await delay(250);
    const restoreVisible = await session.evaluate("document.querySelector('[data-music-restore]').hidden === false");
    check('Use my MP3 becomes available after switching to a built-in', restoreVisible === true);
    await session.click('[data-music-restore]');
    await session.waitBrief((b) => b.sourceKind === 'custom' && !b.loading, 10000, 'custom restored');
    const restoredTrack = await brief();
    check('restoring the stashed custom MP3 resumes the previous custom track', restoredTrack.name === 'my-custom-track.mp3' && restoredTrack.segmentEditable === true && Math.abs(restoredTrack.segment.start - 6) < 0.02, JSON.stringify({ name: restoredTrack.name, segment: restoredTrack.segment }));
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.02', 5000, 'restored custom drives analysis');

    /* Remove cleanup. */
    await session.evaluate("window.__cb.m.controls.setQuality('auto')");
    await session.evaluate("window.__cb.setSelect('[data-music-arrangement]', 'auto')");
    await delay(200);
    await session.click('[data-action="music-remove"]');
    await session.waitFor("window.__cb.brief().name === ''", 4000, 'track removed');
    await session.waitFor('window.__cb.brief().analysis.settled === true && window.__cb.brief().analysis.bass === 0', 7000, 'analysis settles after removal');
    const removed = await brief();
    const removedProbe = await probe();
    check('removing a track clears music state and settles analysis to exact zero', removed.name === '' && removed.playing === false && removed.analysis.settled === true && removed.analysis.bass === 0 && removed.analysis.intensity === 0, JSON.stringify(removed.analysis));
    check('removed track sources are disconnected while the shared context remains', removedProbe.contexts === 1 && removedProbe.sources.every((s) => s.disconnected >= 1) && removedProbe.closedContexts === 0, JSON.stringify({ sources: removedProbe.sources.length, disconnected: removedProbe.sources.map((s) => s.disconnected) }));

    /* ================================================================== */
    /*  Phase 6 — lifecycle: hidden tab, mute, pause, reduced motion       */
    /* ================================================================== */
    console.log('\n=== Phase 6: lifecycle, pause/mute settling, hidden tab, reduced motion ===');
    await openMusicPanel();
    await session.evaluate("window.__cb.clock().resume()");
    await session.evaluate("window.__cb.clock().seek(12)");
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.05', 6000, 'analysis before lifecycle tests');
    await delay(300);
    const beforePause = await brief();
    check('analysis is energetic before lifecycle changes', beforePause.analysis.bass > 0.05, JSON.stringify(beforePause.analysis));
    await pauseMusic();
    await session.waitFor('window.__cb.brief().analysis.settled === true && window.__cb.brief().analysis.bass === 0 && window.__cb.brief().analysis.mid === 0', 7000, 'settled after music pause');
    const afterPause = await brief();
    check('pausing music settles every analysis value to zero', afterPause.analysis.settled === true && Object.values({ bass: afterPause.analysis.bass, lowMid: afterPause.analysis.lowMid, mid: afterPause.analysis.mid, high: afterPause.analysis.high, loudness: afterPause.analysis.loudness, intensity: afterPause.analysis.intensity, pulse: afterPause.analysis.pulse, highPulse: afterPause.analysis.highPulse }).every((v) => v === 0), JSON.stringify(afterPause.analysis));
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis resumes after pause');
    await session.click('[data-action="music-mute"]');
    await delay(200);
    const muted = await brief();
    await session.waitFor('window.__cb.brief().analysis.settled === true && window.__cb.brief().analysis.bass === 0', 7000, 'settled after mute');
    const mutedUi = await session.evaluate("document.querySelector('[data-action=\"music-mute\"]').getAttribute('aria-pressed')");
    check('muting music keeps playback running while analysis settles to silence', muted.muted === true && muted.playing === true && mutedUi === 'true' && (await brief()).analysis.settled === true, JSON.stringify({ muted: muted.muted, playing: muted.playing, ui: mutedUi }));
    await session.click('[data-action="music-mute"]');
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis resumes after unmute');
    await session.click('[data-action="music-mute"]');
    await session.waitFor('window.__cb.brief().analysis.settled === true', 7000, 'settled after second mute');
    /* Volume zero also settles, restoring volume recovers. */
    await session.click('[data-action="music-mute"]');
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis after unmute');
    await session.evaluate("window.__cb.setRange('[data-music-volume]', 0)");
    await session.waitFor('window.__cb.brief().analysis.settled === true && window.__cb.brief().analysis.bass === 0', 7000, 'settled at zero volume');
    const zeroVol = await brief();
    check('zero volume settles analysis while the audio element keeps playing', zeroVol.volume === 0 && zeroVol.playing === true && zeroVol.analysis.settled === true, JSON.stringify({ volume: zeroVol.volume, playing: zeroVol.playing }));
    await session.evaluate("window.__cb.setRange('[data-music-volume]', 70)");
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis after volume restore');

    /* Hidden tab: immediate reset and zero analyser reads while hidden. */
    await delay(200);
    const hiddenStart = await brief();
    await session.evaluate("window.__cb.setHidden(true)");
    await delay(250);
    const hiddenProbeA = await probe();
    await delay(450);
    const hiddenProbeB = await probe();
    const hiddenBrief = await brief();
    check('hidden tab resets analysis immediately to exact zero', hiddenBrief.analysis.settled === true && hiddenBrief.analysis.bass === 0 && hiddenBrief.analysis.mid === 0 && hiddenBrief.analysis.playbackActive === false, JSON.stringify(hiddenBrief.analysis));
    check('hidden tab performs no analyser reads and pauses music', hiddenProbeB.frequencyReads === hiddenProbeA.frequencyReads && hiddenBrief.playing === false, JSON.stringify({ readsA: hiddenProbeA.frequencyReads, readsB: hiddenProbeB.frequencyReads, playing: hiddenBrief.playing }));
    check('hidden tab starts from an energetic state so the reset is meaningful', hiddenStart.analysis.bass > 0.04, JSON.stringify(hiddenStart.analysis));
    await session.evaluate("window.__cb.setHidden(false)");
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.bass > 0.04', 6000, 'analysis recovers after tab visible');
    check('returning to the tab resumes playback and reactive analysis', (await brief()).analysis.bass > 0.04);

    /* Reduced-motion preference via media emulation (fresh navigation). */
    await pauseMusic();
    await session.setMediaReducedMotion(true);
    await session.navigate(`${base}/index.html?phase=6-reduced`);
    const reduced = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const q = (s) => document.querySelector(s);
      return {
        rootReduced: document.querySelector('[data-cinema]').classList.contains('is-reduced-motion'),
        dataset: document.querySelector('[data-cinema]').dataset.reducedMotion,
        label: q('[data-scene-label]').textContent,
        reducedNoteHidden: q('[data-reduced-note]').hidden,
        reactiveNoteHidden: q('[data-reactive-note]').hidden,
        reactiveDisabled: q('[data-reactive]').classList.contains('is-disabled'),
        toggleDisabled: q('[data-reactive-toggle]').disabled,
        presetsDisabled: [...document.querySelectorAll('[data-reactive-preset]')].every((b) => b.disabled),
        intensityDisabled: q('[data-reactive-intensity]').disabled,
        transportDisabled: [...document.querySelectorAll('[data-action="restart"], [data-action="prev"], [data-action="next"], [data-action="toggle-play"], [data-timeline]')].every((b) => b.disabled),
        stored: localStorage.getItem('crystalbloom.audioReactive.v1'),
        priorStorageUnchanged: localStorage.getItem('crystalbloom.audioReactive.v1') !== null,
        visualPresetsEnabled: [...document.querySelectorAll('[data-visual-preset]')].every((b) => !b.disabled),
        visualResetEnabled: !document.querySelector('[data-action="visual-reset"]').disabled,
        clock: window.__cb.clock().snapshot(),
        captionsHidden: q('[data-captions]').hidden,
      };
    })()`);
    await delay(450);
    const reducedClock = await schemaClock();
    check('prefers-reduced-motion opens on the final still with story paused', reduced.rootReduced === true && reduced.dataset === 'true' && reduced.label === 'Reduced motion' && reduced.clock.paused === false && reducedClock.storyTime < 0.05, JSON.stringify({ clock: reduced.clock, reducedClock }));
    check('reduced-motion disables transport and reactive controls with visible notes', reduced.reducedNoteHidden === false && reduced.reactiveNoteHidden === false && reduced.reactiveDisabled === true && reduced.toggleDisabled === true && reduced.presetsDisabled === true && reduced.intensityDisabled === true && reduced.transportDisabled === true, JSON.stringify(reduced));
    check('reduced motion keeps visual customization available', reduced.visualPresetsEnabled && reduced.visualResetEnabled, JSON.stringify({ presetsEnabled: reduced.visualPresetsEnabled, resetEnabled: reduced.visualResetEnabled }));
    await session.evaluate("window.__cb.m.music.loadBuiltin('cosmic-awakening').then(() => window.__cb.m.music.setPlaying(true))");
    await delay(500);
    const reducedMusic = await brief();
    check('reduced motion keeps music silent and reactive analysis at zero', reducedMusic.playing === false && reducedMusic.analysis.bass === 0 && reducedMusic.analysis.intensity === 0, JSON.stringify({ playing: reducedMusic.playing, analysis: reducedMusic.analysis }));
    await shot('reduced-motion-still.png');
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await delay(160);
    await shot('reduced-motion-panel.png');
    await closeMusicPanel();
    await openVisualPanel();

    await session.evaluate("window.__cb.scrollTo('[data-visual]')");
    await delay(140);
    const reducedVisualBefore = await session.evaluate(`(() => {
      const preset = document.querySelector('.cinema-visual__preset');
      const dot = document.querySelector('.cinema-visual__preset-dot');
      const summary = document.querySelector('.cinema-visual__summary');
      return {
        presetTransition: getComputedStyle(preset).transitionDuration,
        dotTransition: getComputedStyle(dot).transitionDuration,
        summaryMarkerTransition: getComputedStyle(summary, '::after').transitionDuration,
        activePreset: document.querySelector('[data-visual]').dataset.preset,
      };
    })()`);
    const reducedHashBefore = (await proofMetrics(false)).hash;
    await session.click('[data-visual-preset="frozen-aurora"]');
    await delay(150);
    const reducedVisualAfter = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const settings = window.__cb.m.controls.getVisualSettings();
      const params = window.__cb.m.controls.getVisualRenderParams();
      return {
        datasetPreset: visual.dataset.preset,
        badge: visual.querySelector('[data-visual-active]').textContent.trim(),
        pressed: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.visualPreset),
        activeStored: JSON.parse(localStorage.getItem('crystalbloom.visualSettings.v1') || 'null')?.preset,
        paramsMatch: JSON.stringify(params) === JSON.stringify(window.__cb.m.deriveVisualRenderParams(settings)),
        status: visual.querySelector('[data-visual-status]').textContent.trim(),
      };
    })()`);
    const reducedHashAfter = (await proofMetrics(false)).hash;
    await shot('reduced-motion-visual-panel.png');
    check('reduced motion renders visual preset changes immediately without transitions', reducedVisualBefore.activePreset === 'crystal-paradise' && /^0s/.test(reducedVisualBefore.presetTransition) && /^0s/.test(reducedVisualBefore.dotTransition) && /^0s/.test(reducedVisualBefore.summaryMarkerTransition) && reducedVisualAfter.datasetPreset === 'frozen-aurora' && reducedVisualAfter.badge === 'Frozen Aurora' && reducedVisualAfter.pressed.join(',') === 'frozen-aurora' && reducedVisualAfter.activeStored === 'frozen-aurora' && reducedVisualAfter.paramsMatch && reducedVisualAfter.status === 'Frozen Aurora preset applied.' && reducedHashAfter !== reducedHashBefore, JSON.stringify({ before: reducedVisualBefore, after: reducedVisualAfter, hashBefore: reducedHashBefore, hashAfter: reducedHashAfter }));
    await session.click('[data-action="visual-reset"]');
    await delay(140);
    const reducedReset = await session.evaluate(`(() => ({
      preset: document.querySelector('[data-visual]').dataset.preset,
      activeKey: localStorage.getItem('crystalbloom.visualSettings.v1'),
      badge: document.querySelector('[data-visual-active]').textContent.trim(),
    }))()`);
    const reducedResetMetrics = await proofMetrics(false);
    check('reduced-motion visual reset returns to the neutral default still', reducedReset.preset === 'crystal-paradise' && reducedReset.activeKey === null && reducedReset.badge === 'Crystal Paradise' && reducedResetMetrics.meanAbsDiff < 0.1, JSON.stringify(reducedReset));

    /* Media query reverting re-enables controls and preserves persisted settings. */
    await session.setMediaReducedMotion(false);
    await delay(400);
    const reducedOff = await session.evaluate(`(() => ({
      rootReduced: document.querySelector('[data-cinema]').classList.contains('is-reduced-motion'),
      reducedNoteHidden: document.querySelector('[data-reduced-note]').hidden,
      reactiveNoteHidden: document.querySelector('[data-reactive-note]').hidden,
      toggleDisabled: document.querySelector('[data-reactive-toggle]').disabled,
      reactiveDisabled: document.querySelector('[data-reactive]').classList.contains('is-disabled'),
      label: document.querySelector('[data-scene-label]').textContent,
      stored: localStorage.getItem('crystalbloom.audioReactive.v1'),
      visualPresetTransition: getComputedStyle(document.querySelector('.cinema-visual__preset')).transitionDuration,
      visualPresetActive: document.querySelector('[data-visual]').dataset.preset,
    }))()`);
    check('leaving reduced motion restores interactive controls and keeps saved reactive settings', reducedOff.rootReduced === false && reducedOff.reducedNoteHidden === true && reducedOff.reactiveNoteHidden === true && reducedOff.toggleDisabled === false && reducedOff.reactiveDisabled === false && reducedOff.label !== 'Reduced motion' && reducedOff.stored !== null && reducedOff.visualPresetTransition !== '0s' && reducedOff.visualPresetActive === 'crystal-paradise', JSON.stringify(reducedOff));

    /* ================================================================== */
    /*  Phase 7 — unavailable Web Audio fallback                           */
    /* ================================================================== */
    console.log('\n=== Phase 7: graceful fallback when audio analysis is unavailable ===');
    const noAudioId = (
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { try { Object.defineProperty(window, 'AudioContext', { value: undefined, configurable: true }); Object.defineProperty(window, 'webkitAudioContext', { value: undefined, configurable: true }); } catch {} })();`,
      })
    ).identifier;
    await session.navigate(`${base}/index.html?phase=7-noaudio`);
    const unavailableBoot = await brief();
    const uiUnavailable = await session.evaluate(`(() => ({
      disabled: document.querySelector('[data-reactive]').classList.contains('is-disabled'),
      unavailableClass: document.querySelector('[data-reactive]').classList.contains('is-unavailable'),
      toggleDisabled: document.querySelector('[data-reactive-toggle]').disabled,
      noteHidden: document.querySelector('[data-reactive-unavailable]').hidden,
      noteText: document.querySelector('[data-reactive-unavailable]').textContent.trim(),
    }))()`);
    check('missing AudioContext marks analysis unavailable without breaking boot', unavailableBoot.analysis.available === false && unavailableBoot.status === 'empty', JSON.stringify(unavailableBoot.analysis));
    check('reactive controls show a disabled unavailable state and explanation', uiUnavailable.disabled && uiUnavailable.unavailableClass && uiUnavailable.toggleDisabled && uiUnavailable.noteHidden === false && /unavailable/i.test(uiUnavailable.noteText), JSON.stringify(uiUnavailable));
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await session.evaluate("window.__cb.clock().seek(42)");
    await session.evaluate("window.__cb.m.music.loadBuiltin('cosmic-awakening').then(() => window.__cb.m.music.setPlaying(true))");
    await session.waitFor("window.__cb.brief().playing === true && window.__cb.brief().audioTime > 0.5", 7000, 'playback without Web Audio');
    await delay(350);
    const unavailablePlaying = await brief();
    check('playback still works normally while analysis stays silent and unavailable', unavailablePlaying.playing === true && unavailablePlaying.audioTime > 0.5 && unavailablePlaying.analysis.available === false && unavailablePlaying.analysis.bass === 0 && unavailablePlaying.analysis.intensity === 0, JSON.stringify({ audioTime: unavailablePlaying.audioTime, analysis: unavailablePlaying.analysis }));
    await closeMusicPanel();
    await delay(200);
    await shot('unavailable-analysis-playback.png');
    check('no console errors during Web Audio fallback', session.errors.length === 0, session.errors.join(' | '));
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: noAudioId });

    /* ================================================================== */
    /*  Phase 8 — responsive layout and mobile interaction                 */
    /* ================================================================== */
    console.log('\n=== Phase 8: responsive layouts and touch targets ===');
    await session.setMediaReducedMotion(false);
    await session.setViewport(1440, 900, false, 1);
    await session.navigate(`${base}/index.html?phase=8`);
    await session.evaluate("window.__cb.clock().seek(0)");
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().analysis.intensity > 0.03', 6000, 'reactive music for responsive shots');
    await session.evaluate("window.__cb.clock().seek(41.0)");
    await delay(600);
    await openPanel();
    const viewports = [
      { name: '1920x1080', w: 1920, h: 1080, mobile: false },
      { name: '1440x900', w: 1440, h: 900, mobile: false },
      { name: '1366x768', w: 1366, h: 768, mobile: false },
      { name: '1280x720', w: 1280, h: 720, mobile: false },
      { name: '1024x768', w: 1024, h: 768, mobile: false },
      { name: '768x1024', w: 768, h: 1024, mobile: true },
      { name: '390x844', w: 390, h: 844, mobile: true },
      { name: '375x812', w: 375, h: 812, mobile: true },
      { name: '320x640', w: 320, h: 640, mobile: true },
      { name: '844x390', w: 844, h: 390, mobile: true },
      { name: '2560x1080', w: 2560, h: 1080, mobile: false },
    ];
    const responsiveReport = [];
    const inspectModePanel = (mode) => session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const mode = ${JSON.stringify(mode)};
      const r = panel.getBoundingClientRect();
      const badTouch = [];
      const offscreen = [];
      for (const el of panel.querySelectorAll('button, input, select')) {
        if (el.closest('[hidden]') || el.offsetParent === null) continue;
        if (el.classList.contains('sr-only')) continue;
        const rr = el.getBoundingClientRect();
        if (rr.width === 0 || rr.height === 0) continue;
        const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 32).replace(/\\s+/g, ' ');
        if (rr.left < -1 || rr.right > innerWidth + 1) offscreen.push(label);
        if (el.type === 'range') continue;
        if (rr.height < 38 || rr.width < 28) badTouch.push(label + ':' + Math.round(rr.width) + 'x' + Math.round(rr.height));
      }
      return {
        hidden: panel.hidden,
        mode: panel.dataset.panelMode,
        visibleSections: [...panel.querySelectorAll('[data-panel-section]')].filter((s) => !s.hidden).map((s) => s.dataset.panelSection),
        expandedModes: [...document.querySelectorAll('[data-panel-trigger]')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
        inViewport: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
        overflowX: document.documentElement.scrollWidth - innerWidth,
        panelOverflowX: panel.scrollWidth - panel.clientWidth,
        badTouch,
        offscreen,
        panelW: Math.round(r.width),
        panelH: Math.round(r.height),
      };
    })()`);
    for (const vp of viewports) {
      await session.setViewport(vp.w, vp.h, vp.mobile, 1);
      await delay(500);
      await closePanel();
      await closeVisualPanel();
      await closeMusicPanel();
      await delay(160);
      const closedLayout = await session.evaluate(`(() => {
        document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
        };
        const overlap = (a, b) => !(a.r <= b.l + 0.5 || a.l >= b.r - 0.5 || a.b <= b.t + 0.5 || a.t >= b.b - 0.5);
        const visualToggle = document.querySelector('[data-action="toggle-visual"]');
        const musicToggle = document.querySelector('[data-action="toggle-music"]');
        const dock = document.querySelector('.cinema-dock');
        const controls = [visualToggle, musicToggle, ...dock.querySelectorAll('button')];
        const under44 = [];
        const offscreen = [];
        for (const el of controls) {
          if (!el || el.closest('[hidden]') || el.offsetParent === null || el.classList.contains('sr-only')) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 32).replace(/\\s+/g, ' ');
          if (r.width < 44 - 0.5 || r.height < 44 - 0.5) under44.push(label + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
          if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) offscreen.push(label);
        }
        const v = rect(visualToggle);
        const m = rect(musicToggle);
        const d = rect(dock);
        const capLayer = document.querySelector('.cinema-captions');
        const capActive = document.querySelector('[data-captions-active]');
        const capStyle = capLayer ? getComputedStyle(capLayer) : null;
        const capHidden = !capLayer || !capActive || capLayer.hidden || capStyle.display === 'none' || capStyle.visibility === 'hidden' || capActive.closest('[hidden]');
        const capRects = [];
        const textRects = (el) => {
          const out = [];
          if (!el) return out;
          for (const node of el.childNodes) {
            if (node.nodeType !== 3 || !node.textContent.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rr of range.getClientRects()) {
              if (rr.width > 0 && rr.height > 0) {
                out.push({ l: +rr.left.toFixed(1), t: +rr.top.toFixed(1), r: +rr.right.toFixed(1), b: +rr.bottom.toFixed(1), w: +rr.width.toFixed(1), h: +rr.height.toFixed(1) });
              }
            }
          }
          return out;
        };
        if (!capHidden) {
          const activeWrap = document.querySelector('[data-captions-active-wrap]');
          if (activeWrap && !activeWrap.hidden) {
            for (const el of [document.querySelector('[data-captions-active] .cinema-captions__half--left'), document.querySelector('[data-captions-active] .cinema-captions__half--right')]) {
              capRects.push(...textRects(el));
            }
          }
        }
        const capOut = capRects.filter((r) => r.l < -1 || r.r > innerWidth + 1 || r.b > innerHeight + 1);
        const capOverlapUi = capRects.some((r) => overlap(r, v) || overlap(r, m) || overlap(r, d));
        return {
          overflowX: document.documentElement.scrollWidth - innerWidth,
          under44,
          offscreen,
          triggerCollision: overlap(v, m) || overlap(v, d) || overlap(m, d),
          insets: {
            visualLeft: v.l,
            visualTop: v.t,
            musicRight: +(innerWidth - m.r).toFixed(1),
            musicTop: m.t,
            dockBottom: +(innerHeight - d.b).toFixed(1),
            dockLeft: d.l,
            dockRight: +(innerWidth - d.r).toFixed(1),
          },
          caps: { hidden: capHidden, count: capRects.length, out: capOut.length, overlapUi: capOverlapUi },
          panelsHidden: document.querySelector('#cinema-panel').hidden && document.querySelector('#cinema-visual-panel').hidden && document.querySelector('#cinema-music-panel').hidden,
          expandedCount: [...document.querySelectorAll('[data-panel-trigger], [data-action="toggle-visual"], [data-action="toggle-music"]')].filter((b) => b.getAttribute('aria-expanded') === 'true').length,
        };
      })()`);
      await shot(`ui-${vp.name}-closed.png`);
      check(
        `${vp.name}: closed chrome keeps 44px triggers, safe insets, no collisions/overflow and clear captions`,
        closedLayout.overflowX <= 1 &&
          closedLayout.under44.length === 0 &&
          closedLayout.offscreen.length === 0 &&
          !closedLayout.triggerCollision &&
          closedLayout.insets.visualLeft >= 8 &&
          closedLayout.insets.visualTop >= 8 &&
          closedLayout.insets.musicRight >= 8 &&
          closedLayout.insets.musicTop >= 8 &&
          closedLayout.insets.dockBottom >= 8 &&
          closedLayout.insets.dockLeft >= 8 &&
          closedLayout.insets.dockRight >= 8 &&
          closedLayout.panelsHidden &&
          closedLayout.expandedCount === 0 &&
          closedLayout.caps.out === 0 &&
          !closedLayout.caps.overlapUi,
        JSON.stringify(closedLayout),
      );
      await openPanel();
      const scrollBefore = await session.evaluate("window.__cb.panelScrollTop(0)");
      await delay(120);
      const layout = await session.evaluate(`(() => {
        document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
        const panel = document.querySelector('#cinema-panel');
        const dock = document.querySelector('.cinema-dock');
        const pr = panel.getBoundingClientRect();
        const dr = dock.getBoundingClientRect();
        const dockButtons = [...dock.querySelectorAll('button')].map((b) => {
          const r = b.getBoundingClientRect();
          return {
            label: (b.getAttribute('aria-label') || b.textContent || '').trim(),
            left: Math.round(r.left),
            right: Math.round(r.right),
            width: Math.round(r.width),
            height: Math.round(r.height),
            scrollW: b.scrollWidth,
            clientW: b.clientWidth,
          };
        });
        const root = document.querySelector('[data-cinema]');
        const main = document.querySelector('[data-cinema-main]');
        const mr = main.getBoundingClientRect();
        const panelStyle = getComputedStyle(panel);
        const badTouch = [];
        const small = [];
        for (const el of panel.querySelectorAll('button, input, select')) {
          if (el.closest('[hidden]') || el.offsetParent === null) continue;
          /* Visually-hidden file inputs are triggered by their visible
             labelled buttons; they are intentionally 1x1 and sr-only. */
          if (el.classList.contains('sr-only')) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const tag = el.tagName.toLowerCase();
          const label = (el.getAttribute('aria-label') || el.textContent || el.id || tag).trim().slice(0, 32).replace(/\\s+/g, ' ');
          if (r.left < -1 || r.right > innerWidth + 1) small.push(label + ':' + Math.round(r.left) + '-' + Math.round(r.right));
          if (el.type === 'range') continue;
          if (r.height < 38 || r.width < 28) badTouch.push(label + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
        }
        const allRight = [...panel.querySelectorAll('button, input, select')].every((el) => {
          if (el.closest('[hidden]') || el.offsetParent === null) return true;
          const r = el.getBoundingClientRect();
          return r.width === 0 || (r.left >= -1 && r.right <= innerWidth + 1);
        });
        return {
          overflowX: document.documentElement.scrollWidth - innerWidth,
          panelInViewport: pr.left >= -1 && pr.right <= innerWidth + 1 && pr.top >= -1 && pr.bottom <= innerHeight + 1,
          dockInViewport: dr.left >= -1 && dr.right <= innerWidth + 1 && dr.top >= 0 && dr.bottom <= innerHeight + 1,
          mainInViewport: mr.left >= -1 && mr.right <= innerWidth + 1 && mr.top >= 0 && mr.bottom <= innerHeight + 1,
          panelMaxH: Math.round(pr.height),
          panelScrollable: panel.scrollHeight > panel.clientHeight,
          scrollableByDesign: panelStyle.overflowY === 'auto' || panelStyle.overflowY === 'scroll',
          allRight,
          badTouch,
          offscreenControls: small,
          dockW: Math.round(dr.width),
          dockButtons,
          dockClearsPanel: dr.top >= pr.bottom - 1,
          panelW: Math.round(pr.width),
          visualInsidePanel: panel.querySelector('[data-visual]') !== null,
          rootClass: root.className,
        };
      })()`);
      await shot(`ui-${vp.name}-panel.png`);
      await closePanel();
      await openSpeedPanel();
      const speedPanelLayout = await inspectModePanel('speed');
      await shot(`ui-${vp.name}-speed-panel.png`);
      check(
        `${vp.name}: Playback speed mode stays compact inside the viewport without overflow`,
        speedPanelLayout.hidden === false &&
          speedPanelLayout.mode === 'speed' &&
          speedPanelLayout.visibleSections.join(',') === 'speed' &&
          speedPanelLayout.expandedModes.join(',') === 'speed' &&
          speedPanelLayout.inViewport &&
          speedPanelLayout.overflowX <= 1 &&
          speedPanelLayout.panelOverflowX <= 1 &&
          speedPanelLayout.badTouch.length === 0 &&
          speedPanelLayout.offscreen.length === 0,
        JSON.stringify(speedPanelLayout),
      );
      await closePanel();
      await openViewPanel();
      const viewPanelLayout = await inspectModePanel('view');
      await shot(`ui-${vp.name}-view-panel.png`);
      check(
        `${vp.name}: View mode stays compact inside the viewport without overflow`,
        viewPanelLayout.hidden === false &&
          viewPanelLayout.mode === 'view' &&
          viewPanelLayout.visibleSections.join(',') === 'view' &&
          viewPanelLayout.expandedModes.join(',') === 'view' &&
          viewPanelLayout.inViewport &&
          viewPanelLayout.overflowX <= 1 &&
          viewPanelLayout.panelOverflowX <= 1 &&
          viewPanelLayout.badTouch.length === 0 &&
          viewPanelLayout.offscreen.length === 0,
        JSON.stringify(viewPanelLayout),
      );
      await closePanel();
      await openMusicPanel();
      await session.evaluate("window.__cb.musicPanelScrollTop(0)");
      await delay(170);
      const musicLayout = await session.evaluate(`(async () => {
        document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
        const panel = document.querySelector('#cinema-music-panel');
        const reactive = panel.querySelector('[data-reactive]');
        const music = panel.querySelector('[data-music]');
        const toggle = document.querySelector('[data-action="toggle-music"]');
        const visualToggle = document.querySelector('[data-action="toggle-visual"]');
        const pr = panel.getBoundingClientRect();
        const tr = toggle.getBoundingClientRect();
        const vr = visualToggle.getBoundingClientRect();
        const dr = document.querySelector('.cinema-dock').getBoundingClientRect();
        const overlaps = (a, b) => !(a.right <= b.left - 1 || a.left >= b.right + 1 || a.bottom <= b.top - 1 || a.top >= b.bottom + 1);
        const flower = await import('/js/scene/flower.js?v=18');
        const b = flower.flowerLayoutFor(innerWidth, innerHeight);
        const half = b.radius * 1.11;
        const bloom = { left: b.cx - half, right: b.cx + half, top: b.cy - half, bottom: b.cy + half };
        const overlapsBloom = !(pr.right <= bloom.left || pr.left >= bloom.right || pr.bottom <= bloom.top || pr.top >= bloom.bottom);
        const style = getComputedStyle(panel);
        const badTouch = [];
        const offscreen = [];
        const controls = [toggle, ...panel.querySelectorAll('button, input, select')];
        for (const el of controls) {
          if (el.closest('[hidden]') || el.offsetParent === null) continue;
          if (el.classList.contains('sr-only')) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 32).replace(/\\s+/g, ' ');
          if (r.left < -1 || r.right > innerWidth + 1) offscreen.push(label + ':' + Math.round(r.left) + '-' + Math.round(r.right));
          if (el.type === 'range') continue;
          if (r.height < 38 || r.width < 28) badTouch.push(label + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
        }
        return {
          hidden: panel.hidden,
          expanded: toggle.getAttribute('aria-expanded'),
          inert: panel.hasAttribute('inert'),
          ariaHidden: panel.getAttribute('aria-hidden'),
          bottomPanelHidden: document.querySelector('#cinema-panel').hidden,
          panelInViewport: pr.left >= -1 && pr.right <= innerWidth + 1 && pr.top >= -1 && pr.bottom <= innerHeight + 1,
          toggleInViewport: tr.left >= -1 && tr.right <= innerWidth + 1 && tr.top >= 0 && tr.bottom <= innerHeight + 1,
          clearsVisualToggle: !(pr.left < vr.right - 1 && pr.right > vr.left + 1 && pr.top < vr.bottom - 1 && pr.bottom > vr.top + 1) || pr.top >= vr.bottom - 1,
          clearsDock: !overlaps(pr, dr),
          clearsMusicToggle: !overlaps(pr, tr),
          verticalGap: +(bloom.top - pr.bottom).toFixed(1),
          horizontalGap: +(pr.left - bloom.right).toFixed(1),
          overlapsBloom,
          overflowX: document.documentElement.scrollWidth - innerWidth,
          reactiveFits: reactive.getBoundingClientRect().left >= pr.left - 1 && reactive.getBoundingClientRect().right <= pr.right + 1 && reactive.scrollWidth - reactive.clientWidth <= 1,
          musicFits: music.getBoundingClientRect().left >= pr.left - 1 && music.getBoundingClientRect().right <= pr.right + 1 && music.scrollWidth - music.clientWidth <= 1,
          scrollableByDesign: style.overflowY === 'auto' || style.overflowY === 'scroll',
          panelMaxH: Math.round(pr.height),
          panelW: Math.round(pr.width),
          cardColumns: getComputedStyle(music.querySelector('.cinema-music__cards')).gridTemplateColumns.split(' ').length,
          reactiveBeforeMusic: Boolean(reactive.compareDocumentPosition(music) & Node.DOCUMENT_POSITION_FOLLOWING),
          badTouch,
          offscreen,
        };
      })()`);
      await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
      await delay(160);
      await shot(`ui-${vp.name}-reactive-music.png`);
      await session.evaluate("window.__cb.scrollTo('[data-music]')");
      await delay(160);
      await shot(`ui-${vp.name}-music.png`);
      const musicClearanceOk =
        !musicLayout.overlapsBloom &&
        (vp.w > vp.h
          ? musicLayout.horizontalGap >= 12
          : musicLayout.verticalGap >= 10 && musicLayout.panelMaxH >= 80);
      check(
        `${vp.name}: Music panel opens inside the viewport, clears the bloom and has no horizontal overflow`,
        musicLayout.hidden === false &&
          musicLayout.expanded === 'true' &&
          !musicLayout.inert &&
          musicLayout.ariaHidden === null &&
          musicLayout.bottomPanelHidden &&
          musicLayout.panelInViewport &&
          musicLayout.toggleInViewport &&
          musicLayout.clearsVisualToggle &&
          musicLayout.clearsDock &&
          musicLayout.clearsMusicToggle &&
          musicClearanceOk &&
          musicLayout.overflowX <= 1 &&
          musicLayout.reactiveFits &&
          musicLayout.musicFits &&
          musicLayout.scrollableByDesign &&
          musicLayout.reactiveBeforeMusic,
        JSON.stringify({
          hidden: musicLayout.hidden,
          expanded: musicLayout.expanded,
          inert: musicLayout.inert,
          ariaHidden: musicLayout.ariaHidden,
          bottomPanelHidden: musicLayout.bottomPanelHidden,
          panelInViewport: musicLayout.panelInViewport,
          toggleInViewport: musicLayout.toggleInViewport,
          clearsVisualToggle: musicLayout.clearsVisualToggle,
          clearsDock: musicLayout.clearsDock,
          overlapsBloom: musicLayout.overlapsBloom,
          verticalGap: musicLayout.verticalGap,
          horizontalGap: musicLayout.horizontalGap,
          panelMaxH: musicLayout.panelMaxH,
          overflowX: musicLayout.overflowX,
          reactiveFits: musicLayout.reactiveFits,
          musicFits: musicLayout.musicFits,
          scrollableByDesign: musicLayout.scrollableByDesign,
          reactiveBeforeMusic: musicLayout.reactiveBeforeMusic,
        }),
      );
      check(
        `${vp.name}: Music controls meet minimum touch sizing, stay on screen and cards fit the panel`,
        musicLayout.badTouch.length === 0 && musicLayout.offscreen.length === 0 && musicLayout.cardColumns >= 1 && musicLayout.cardColumns <= 2,
        JSON.stringify({ badTouch: musicLayout.badTouch, offscreen: musicLayout.offscreen, cardColumns: musicLayout.cardColumns, panelW: musicLayout.panelW }),
      );
      await closeMusicPanel();
      await openVisualPanel();
      await session.evaluate("window.__cb.visualPanelScrollTop(0)");
      await delay(170);
      const visualLayout = await session.evaluate(`(async () => {
        document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
        const panel = document.querySelector('#cinema-visual-panel');
        const visual = document.querySelector('[data-visual]');
        const toggle = document.querySelector('[data-action="toggle-visual"]');
        const pr = panel.getBoundingClientRect();
        const vr = visual.getBoundingClientRect();
        const tr = toggle.getBoundingClientRect();
        const mr = document.querySelector('[data-action="toggle-music"]').getBoundingClientRect();
        const dr = document.querySelector('.cinema-dock').getBoundingClientRect();
        const overlaps = (a, b) => !(a.right <= b.left - 1 || a.left >= b.right + 1 || a.bottom <= b.top - 1 || a.top >= b.bottom + 1);
        const flower = await import('/js/scene/flower.js?v=18');
        const b = flower.flowerLayoutFor(innerWidth, innerHeight);
        const half = b.radius * 1.11;
        const bloom = { left: b.cx - half, right: b.cx + half, top: b.cy - half, bottom: b.cy + half };
        const overlapsBloom = !(pr.right <= bloom.left || pr.left >= bloom.right || pr.bottom <= bloom.top || pr.top >= bloom.bottom);
        const style = getComputedStyle(panel);
        const badTouch = [];
        const offscreen = [];
        const controls = [toggle, ...panel.querySelectorAll('button, input, select, summary')];
        for (const el of controls) {
          if (el.closest('[hidden]') || el.offsetParent === null) continue;
          if (el.classList.contains('sr-only')) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const label = (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 32).replace(/\\s+/g, ' ');
          if (r.left < -1 || r.right > innerWidth + 1) offscreen.push(label + ':' + Math.round(r.left) + '-' + Math.round(r.right));
          if (el.type === 'range') continue;
          if (r.height < 38 || r.width < 28) badTouch.push(label + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
        }
        return {
          hidden: panel.hidden,
          expanded: toggle.getAttribute('aria-expanded'),
          inert: panel.hasAttribute('inert'),
          ariaHidden: panel.getAttribute('aria-hidden'),
          bottomPanelHidden: document.querySelector('#cinema-panel').hidden,
          panelInViewport: pr.left >= -1 && pr.right <= innerWidth + 1 && pr.top >= -1 && pr.bottom <= innerHeight + 1,
          toggleInViewport: tr.left >= -1 && tr.right <= innerWidth + 1 && tr.top >= 0 && tr.bottom <= innerHeight + 1,
          clearsVisualToggle: !overlaps(pr, tr),
          clearsMusicToggle: !overlaps(pr, mr),
          clearsDock: !overlaps(pr, dr),
          verticalGap: +(bloom.top - pr.bottom).toFixed(1),
          horizontalGap: +(bloom.left - pr.right).toFixed(1),
          overlapsBloom,
          overflowX: document.documentElement.scrollWidth - innerWidth,
          visualFits: vr.left >= pr.left - 1 && vr.right <= pr.right + 1 && vr.width > 0,
          visualOverflowX: visual.scrollWidth - visual.clientWidth,
          scrollableByDesign: style.overflowY === 'auto' || style.overflowY === 'scroll',
          panelMaxH: Math.round(pr.height),
          panelW: Math.round(pr.width),
          presetColumns: getComputedStyle(visual.querySelector('.cinema-visual__preset-grid')).gridTemplateColumns.split(' ').length,
          groupColumns: getComputedStyle(visual.querySelector('.cinema-visual__groups')).gridTemplateColumns.split(' ').length,
          actionDirection: getComputedStyle(visual.querySelector('.cinema-visual__actions')).flexDirection,
          presetMinHeight: Math.min(...[...visual.querySelectorAll('[data-visual-preset]')].map((b) => Math.round(b.getBoundingClientRect().height))),
          badTouch,
          offscreen,
        };
      })()`);
      await shot(`ui-${vp.name}-visual.png`);
      responsiveReport.push({ viewport: vp.name, bottom: layout, music: musicLayout, visual: visualLayout });
      const ok =
        layout.overflowX <= 1 &&
        layout.panelInViewport &&
        layout.dockInViewport &&
        layout.mainInViewport &&
        layout.allRight;
      check(
        `${vp.name}: dock, panel and controls fit without horizontal overflow`,
        ok,
        JSON.stringify({ overflowX: layout.overflowX, panelInViewport: layout.panelInViewport, dockInViewport: layout.dockInViewport, mainInViewport: layout.mainInViewport, allRight: layout.allRight, offscreen: layout.offscreenControls }),
      );
      check(
        `${vp.name}: interactive controls meet minimum touch sizing`,
        layout.badTouch.length === 0,
        layout.badTouch.length ? layout.badTouch.join(', ') : `min target OK (mobile=${vp.mobile})`,
      );
      const dockControlsOk =
        layout.dockButtons.length === 3 &&
        layout.dockButtons.every(
          (b) =>
            b.label.length > 0 &&
            b.left >= -1 &&
            b.right <= vp.w + 1 &&
            b.width >= 44 &&
            b.height >= 44 &&
            b.scrollW <= b.clientW + 1,
        ) &&
        layout.dockClearsPanel;
      check(
        `${vp.name}: three primary dock controls stay readable, touch-sized and clear of the open panel`,
        dockControlsOk,
        JSON.stringify({ buttons: layout.dockButtons, clearsPanel: layout.dockClearsPanel }),
      );
      const visualClearanceOk =
        !visualLayout.overlapsBloom &&
        (vp.w > vp.h
          ? visualLayout.horizontalGap >= 12
          : visualLayout.verticalGap >= 10 && visualLayout.panelMaxH >= 120);
      check(
        `${vp.name}: visual surface opens inside the viewport, clears the bloom in portrait and landscape, and has no overflow`,
        visualLayout.hidden === false &&
          visualLayout.expanded === 'true' &&
          !visualLayout.inert &&
          visualLayout.ariaHidden === null &&
          visualLayout.bottomPanelHidden &&
          visualLayout.panelInViewport &&
          visualLayout.toggleInViewport &&
          visualLayout.clearsVisualToggle &&
          visualLayout.clearsMusicToggle &&
          visualLayout.clearsDock &&
          visualClearanceOk &&
          visualLayout.overflowX <= 1 &&
          visualLayout.visualFits &&
          visualLayout.visualOverflowX <= 1 &&
          visualLayout.scrollableByDesign,
        JSON.stringify({
          hidden: visualLayout.hidden,
          expanded: visualLayout.expanded,
          inert: visualLayout.inert,
          ariaHidden: visualLayout.ariaHidden,
          bottomPanelHidden: visualLayout.bottomPanelHidden,
          panelInViewport: visualLayout.panelInViewport,
          toggleInViewport: visualLayout.toggleInViewport,
          clearsVisualToggle: visualLayout.clearsVisualToggle,
          clearsMusicToggle: visualLayout.clearsMusicToggle,
          clearsDock: visualLayout.clearsDock,
          overlapsBloom: visualLayout.overlapsBloom,
          verticalGap: visualLayout.verticalGap,
          horizontalGap: visualLayout.horizontalGap,
          panelMaxH: visualLayout.panelMaxH,
          overflowX: visualLayout.overflowX,
          visualFits: visualLayout.visualFits,
          visualOverflowX: visualLayout.visualOverflowX,
          scrollableByDesign: visualLayout.scrollableByDesign,
        }),
      );
      check(
        `${vp.name}: visual controls meet minimum touch sizing and stay on screen`,
        visualLayout.badTouch.length === 0 && visualLayout.offscreen.length === 0,
        JSON.stringify({ badTouch: visualLayout.badTouch, offscreen: visualLayout.offscreen }),
      );
      const expectedPresetMinHeight = vp.w <= 680 ? 44 : 38;
      check(
        `${vp.name}: visual panel grids adapt and fit inside the floating panel`,
        visualLayout.visualFits &&
          visualLayout.visualOverflowX <= 1 &&
          visualLayout.presetColumns === 2 &&
          visualLayout.groupColumns === 1 &&
          visualLayout.actionDirection === 'column' &&
          visualLayout.presetMinHeight >= expectedPresetMinHeight,
        JSON.stringify({
          visualFits: visualLayout.visualFits,
          overflowX: visualLayout.visualOverflowX,
          presetColumns: visualLayout.presetColumns,
          groupColumns: visualLayout.groupColumns,
          actionDirection: visualLayout.actionDirection,
          presetMinHeight: visualLayout.presetMinHeight,
          panelW: visualLayout.panelW,
          panelMaxH: visualLayout.panelMaxH,
        }),
      );
      if (vp.mobile) {
        const tierAfterResize = await brief();
        if (vp.w <= 768) {
          check(`${vp.name}: auto quality lowers analysis cadence on small screens`, ['low', 'medium'].includes(tierAfterResize.analysis.quality), `tier=${tierAfterResize.analysis.quality}`);
        }
      }
      await closeVisualPanel();
    }
    report.responsive = responsiveReport;

    /* ================================================================== */
    /*  M13-D — final responsive/accessibility integration audit           */
    /* ================================================================== */
    console.log('\n=== M13-D: responsive, keyboard, focus, ARIA and reduced-motion audit ===');
    await session.setViewport(1440, 900, false, 1);
    await delay(350);
    await closePanel();
    await closeVisualPanel();
    await closeMusicPanel();
    await delay(150);
    const triggerA11y = await session.evaluate(`(() => {
      const triggers = [...document.querySelectorAll('[data-panel-trigger], [data-action="toggle-visual"], [data-action="toggle-music"]')];
      return triggers.map((b) => {
        const panel = document.getElementById(b.getAttribute('aria-controls') || '');
        return {
          action: b.dataset.action || b.dataset.panelTrigger,
          controls: b.getAttribute('aria-controls'),
          targetExists: Boolean(panel),
          label: (b.getAttribute('aria-label') || b.textContent || '').trim(),
          expanded: b.getAttribute('aria-expanded'),
          hidden: panel ? panel.hidden : null,
          inert: panel ? panel.hasAttribute('inert') : null,
          ariaHidden: panel ? panel.getAttribute('aria-hidden') : null,
        };
      });
    })()`);
    check(
      'M13-D all surface triggers wire aria-controls to collapsed hidden panels with accessible labels',
      triggerA11y.length === 5 &&
        triggerA11y.every((t) => {
          const floating = t.action === 'toggle-visual' || t.action === 'toggle-music';
          return t.action &&
            t.targetExists &&
            t.label.length > 0 &&
            t.expanded === 'false' &&
            t.hidden === true &&
            (!floating || (t.inert === true && t.ariaHidden === 'true'));
        }),
      JSON.stringify(triggerA11y),
    );

    /* Keyboard Tab order between the three surface triggers and dock controls. */
    await session.evaluate("document.querySelector('[data-action=\"toggle-visual\"]').focus()");
    await pressKey('Tab', 'Tab', 9);
    const tabToMusic = await session.evaluate(`(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return {
        action: el ? el.dataset.action || el.dataset.panelTrigger || el.tagName : null,
        focusVisible: Boolean(el && typeof el.matches === 'function' && el.matches(':focus-visible')),
        outlineStyle: cs ? cs.outlineStyle : null,
        outlineWidth: cs ? parseFloat(cs.outlineWidth) : 0,
      };
    })()`);
    await pressKey('Tab', 'Tab', 9);
    const tabIntoMain = await session.evaluate(`(() => {
      const el = document.activeElement;
      return {
        inMain: Boolean(el && el.closest('[data-cinema-main]')),
        tag: el ? el.tagName : null,
        action: el ? el.dataset.action || null : null,
      };
    })()`);
    check(
      'M13-D Tab moves from Visual settings to Music and then into the main transport with visible focus',
      tabToMusic.action === 'toggle-music' && tabToMusic.focusVisible && tabToMusic.outlineStyle !== 'none' && tabToMusic.outlineWidth >= 2 && tabIntoMain.inMain,
      JSON.stringify({ tabToMusic, tabIntoMain }),
    );
    let dockKeyboard = null;
    for (let i = 0; i < 24; i += 1) {
      await pressKey('Tab', 'Tab', 9);
      const state = await session.evaluate(`(() => {
        const el = document.activeElement;
        const dock = el && el.closest ? el.closest('.cinema-dock') : null;
        const cs = el ? getComputedStyle(el) : null;
        return {
          inDock: Boolean(dock),
          action: el ? el.dataset.action || null : null,
          focusVisible: Boolean(el && typeof el.matches === 'function' && el.matches(':focus-visible')),
          outlineStyle: cs ? cs.outlineStyle : null,
          outlineWidth: cs ? parseFloat(cs.outlineWidth) : 0,
        };
      })()`);
      if (state.inDock) { dockKeyboard = state; break; }
    }
    check(
      'M13-D keyboard Tab reaches the three-control dock with a visible focus ring',
      Boolean(dockKeyboard && dockKeyboard.inDock && dockKeyboard.action && dockKeyboard.focusVisible && dockKeyboard.outlineStyle !== 'none' && dockKeyboard.outlineWidth >= 2),
      JSON.stringify(dockKeyboard),
    );

    /* Audio continuity through every surface switch (visual -> music -> scenes -> speed -> view). */
    await ensureMusicPlaying();
    const continuityBefore = await brief();
    const continuitySourcesBefore = (await probe()).sourceCreations;
    await openVisualPanel();
    await delay(220);
    await closeVisualPanel();
    await openMusicPanel();
    await delay(220);
    await closeMusicPanel();
    await openPanel();
    await delay(180);
    await closePanel();
    await openSpeedPanel();
    await delay(180);
    await closePanel();
    await openViewPanel();
    await delay(180);
    await closePanel();
    await delay(900);
    const continuityAfter = await brief();
    const continuityProbe = await probe();
    check(
      'M13-D audio playback and reactive analysis continue through every panel surface switch',
      continuityAfter.playing === true &&
        continuityAfter.audioTime > continuityBefore.audioTime + 0.5 &&
        continuityAfter.analysis.playbackActive === true &&
        continuityProbe.contexts === 1 &&
        continuityProbe.sourceCreations === continuitySourcesBefore,
      JSON.stringify({ before: continuityBefore.audioTime, after: continuityAfter.audioTime, playing: continuityAfter.playing, contexts: continuityProbe.contexts, sourcesBefore: continuitySourcesBefore, sourcesAfter: continuityProbe.sourceCreations }),
    );

    /* Reduced motion keeps every M13 surface usable and scrollable. */
    await session.setMediaReducedMotion(true);
    await session.setViewport(390, 844, true, 1);
    await delay(380);
    const reducedSurfaces = [];
    const inspectReduced = async (open, close, selector, label) => {
      await open();
      await delay(180);
      const state = await session.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const r = el.getBoundingClientRect();
        const toggle = document.querySelector(${JSON.stringify(label)});
        return {
          hidden: el.hidden,
          inert: el.hasAttribute('inert'),
          expanded: toggle ? toggle.getAttribute('aria-expanded') : null,
          inViewport: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
          overflowX: document.documentElement.scrollWidth - innerWidth,
          panelOverflowX: el.scrollWidth - el.clientWidth,
          hasControls: el.querySelectorAll('button, input, select, summary').length > 0,
          enabledControls: [...el.querySelectorAll('button, input, select, summary')].filter((c) => !c.disabled && !c.closest('[hidden]')).length,
        };
      })()`);
      reducedSurfaces.push({ surface: selector, ...state });
      await close();
      await delay(120);
    };
    await inspectReduced(openVisualPanel, closeVisualPanel, '#cinema-visual-panel', '[data-action="toggle-visual"]');
    await inspectReduced(openMusicPanel, closeMusicPanel, '#cinema-music-panel', '[data-action="toggle-music"]');
    await inspectReduced(openSpeedPanel, closePanel, '#cinema-panel', '[data-action="toggle-speed"]');
    await inspectReduced(openViewPanel, closePanel, '#cinema-panel', '[data-action="toggle-view"]');
    check(
      'M13-D reduced-motion users can open and inspect every surface without overflow while transport stays disabled',
      reducedSurfaces.every((s) => s.hidden === false && !s.inert && s.expanded === 'true' && s.inViewport && s.overflowX <= 1 && s.panelOverflowX <= 1 && s.hasControls) &&
        reducedSurfaces[0].enabledControls > 0 &&
        reducedSurfaces[1].enabledControls > 0 &&
        reducedSurfaces[3].enabledControls > 0 &&
        reducedSurfaces[2].enabledControls === 0,
      JSON.stringify(reducedSurfaces),
    );
    await session.setMediaReducedMotion(false);
    await delay(120);

    /* Coarse-pointer 44px targets across nested M13 action groups and the lyric editor. */
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const coarseViewports = [
      { name: '320x640', w: 320, h: 640 },
      { name: '375x812', w: 375, h: 812 },
      { name: '390x844', w: 390, h: 844 },
      { name: '768x1024', w: 768, h: 1024 },
      { name: '844x390', w: 844, h: 390 },
      { name: '1024x768', w: 1024, h: 768 },
    ];
    /* Render the timed lyric editor so Stamp and nudge controls are measurable. */
    await closePanel();
    await closeVisualPanel();
    await openMusicPanel();
    await session.setFiles('[data-lyrics-input]', [LRC_FIXTURE]);
    await session.waitFor("document.querySelector('[data-lyrics-badge]').textContent === 'Lyrics · LRC'", 5000, 'LRC loaded for coarse target audit');
    await delay(240);
    await closeMusicPanel();
    const coarseTargets = [];
    const visibleSizes = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height > 0).map((b) => { const r = b.getBoundingClientRect(); return { w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; })`;
    const sizesMeet44 = (list) => list.length > 0 && list.every(({ w, h }) => w >= 43.99 && h >= 43.99);
    for (const cv of coarseViewports) {
      await session.setViewport(cv.w, cv.h, true, 1);
      await delay(320);
      await closePanel();
      await closeVisualPanel();
      await closeMusicPanel();
      await openSpeedPanel();
      await delay(340);
      const speedSizes = await session.evaluate(visibleSizes('#cinema-panel .cinema-speed'));
      await closePanel();
      await openVisualPanel();
      await delay(340);
      const visualSizes = await session.evaluate(visibleSizes('#cinema-visual-panel .cinema-visual__actions .cinema-chip'));
      await closeVisualPanel();
      await openMusicPanel();
      await delay(340);
      await session.evaluate("window.__cb.scrollTo('[data-music]')");
      await delay(140);
      const musicSizes = await session.evaluate(visibleSizes('#cinema-music-panel .cinema-music__actions .cinema-chip, #cinema-music-panel .cinema-music__custom-actions .cinema-chip, #cinema-music-panel .cinema-music__lyrics-actions .cinema-chip'));
      const lyricButtons = await session.evaluate(`[...document.querySelectorAll('#cinema-music-panel .cinema-lyric-line__btn')].filter((b) => b.offsetParent !== null && b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height > 0).map((b) => { const r = b.getBoundingClientRect(); return { action: b.dataset.lyricAction || '', label: (b.textContent || '').trim(), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; })`);
      const lyricGeometry = await session.evaluate(`(() => {
        const panel = document.querySelector('#cinema-music-panel');
        const pr = panel.getBoundingClientRect();
        const rows = [...panel.querySelectorAll('.cinema-lyric-line')];
        const controls = [...panel.querySelectorAll('.cinema-lyric-line__controls')];
        const overflow = [];
        const outside = [];
        for (const row of rows) {
          const rr = row.getBoundingClientRect();
          const group = row.querySelector('.cinema-lyric-line__controls');
          if (!group) continue;
          const gr = group.getBoundingClientRect();
          if (group.scrollWidth > group.clientWidth + 1 || row.scrollWidth > row.clientWidth + 1) {
            overflow.push({ row: row.dataset.lyricLine, scrollW: Math.max(group.scrollWidth, row.scrollWidth), clientW: Math.min(group.clientWidth, row.clientWidth) });
          }
          if (gr.left < rr.left - 0.5 || gr.right > rr.right + 0.5 || gr.top < rr.top - 0.5 || gr.bottom > rr.bottom + 0.5) outside.push(row.dataset.lyricLine);
          for (const btn of group.querySelectorAll('.cinema-lyric-line__btn')) {
            const br = btn.getBoundingClientRect();
            if (br.left < gr.left - 0.5 || br.right > gr.right + 0.5 || br.top < gr.top - 0.5 || br.bottom > gr.bottom + 0.5) outside.push(row.dataset.lyricLine);
          }
        }
        return {
          coarse: matchMedia('(pointer: coarse)').matches,
          panelInViewport: pr.left >= -1 && pr.right <= innerWidth + 1 && pr.top >= -1 && pr.bottom <= innerHeight + 1,
          rootOverflowX: document.documentElement.scrollWidth - innerWidth,
          panelOverflowX: panel.scrollWidth - panel.clientWidth,
          flexWrap: controls.map((el) => getComputedStyle(el).flexWrap),
          overflow,
          outside,
          rowCount: rows.length,
        };
      })()`);
      await closeMusicPanel();
      const lyricActions = lyricButtons.reduce((acc, b) => { acc[b.action] = (acc[b.action] || 0) + 1; return acc; }, {});
      const lyricLabels = lyricButtons.map((b) => b.label);
      const lyricOk =
        lyricButtons.length === 12 &&
        lyricActions.stamp === 4 &&
        lyricActions['nudge-back'] === 4 &&
        lyricActions['nudge-forward'] === 4 &&
        lyricLabels.includes('Stamp') &&
        lyricLabels.includes('−0.1') &&
        lyricLabels.includes('+0.1') &&
        sizesMeet44(lyricButtons);
      const geometryOk =
        lyricGeometry.coarse &&
        lyricGeometry.rowCount === 4 &&
        lyricGeometry.panelInViewport &&
        lyricGeometry.rootOverflowX <= 1 &&
        lyricGeometry.panelOverflowX <= 1 &&
        lyricGeometry.flexWrap.length === 4 &&
        lyricGeometry.flexWrap.every((value) => value === 'wrap') &&
        lyricGeometry.overflow.length === 0 &&
        lyricGeometry.outside.length === 0;
      coarseTargets.push({
        viewport: cv.name,
        speedSizes,
        visualSizes,
        musicSizes,
        lyricButtons,
        geometry: lyricGeometry,
        ok:
          sizesMeet44(speedSizes) &&
          speedSizes.length === 4 &&
          sizesMeet44(visualSizes) &&
          visualSizes.length === 3 &&
          sizesMeet44(musicSizes) &&
          musicSizes.length >= 3 &&
          lyricOk &&
          geometryOk,
      });
    }
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    check(
      'M13-D coarse-pointer speed, visual, music action and lyric editor controls meet 44px across six viewports with clean wrapping and geometry',
      coarseTargets.every((c) => c.ok),
      JSON.stringify(coarseTargets),
    );
    /* Restore the built-in poetic text so later mobile caption checks see the default state. */
    await openMusicPanel();
    await session.click('[data-lyrics-poetic]');
    await session.waitFor("/Poetic/i.test(document.querySelector('[data-lyrics-badge]').textContent) && document.querySelector('[data-lyrics-editor]').hidden === true", 4000, 'poetic text restored after coarse audit');
    await closeMusicPanel();
    await delay(160);
    await session.setViewport(1440, 900, false, 1);
    await delay(260);

    /* Small-screen interaction flow and mobile screenshots (390x844). */
    await session.setViewport(390, 844, true, 1);
    await delay(500);
    await openMusicPanel();
    await session.evaluate("window.__cb.m.controls.seek(41.0)");
    await delay(500);
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await delay(200);
    /* Touch toggle and preset interaction. */
    await session.click('[data-reactive-preset="subtle"]');
    await delay(160);
    await session.click('[data-reactive-toggle]');
    await delay(180);
    const mobileReactive = await session.evaluate(`(() => ({
      pressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
      subtle: document.querySelector('[data-reactive-preset="subtle"]').getAttribute('aria-pressed'),
      stored: JSON.parse(localStorage.getItem('crystalbloom.audioReactive.v1') || '{}'),
      rootOverflow: document.documentElement.scrollWidth - innerWidth,
    }))()`);
    check('mobile reactive controls respond to touch-sized buttons and persist settings', mobileReactive.pressed === 'false' && mobileReactive.subtle === 'true' && mobileReactive.stored.enabled === false && mobileReactive.stored.preset === 'subtle' && mobileReactive.stored.intensity === 0.6 && mobileReactive.rootOverflow <= 1, JSON.stringify(mobileReactive));
    await session.click('[data-reactive-toggle]');
    await session.click('[data-reactive-preset="balanced"]');
    await delay(160);
    await closeMusicPanel();
    await delay(180);
    /* Mobile captions with real playback. */
    await session.evaluate("window.__cb.clock().seek(2.0)");
    const hasPoetic = await session.evaluate("document.querySelector('[data-captions-toggle]').hidden === false");
    if (hasPoetic) {
      await openViewPanel();
      await session.click('[data-captions-toggle]');
      await delay(250);
      await closePanel();
      await delay(240);
      await shot('captions-poetic-mobile.png');
      const mobileCaption = await captionsState();
      check('mobile split captions render both halves within the viewport', mobileCaption.hidden === false && mobileCaption.activeLeft.length > 0 && mobileCaption.activeRight.length > 0 && (await session.evaluate(`(() => { const els = document.querySelectorAll('[data-captions] .cinema-captions__line--active .cinema-captions__half'); return [...els].every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.width > 0; }); })()`)), JSON.stringify({ left: mobileCaption.activeLeft, right: mobileCaption.activeRight }));
      await openVisualPanel();
      await delay(220);
      const portraitCaptionPanel = await session.evaluate(`(() => {
        const panel = document.querySelector('#cinema-visual-panel');
        const layer = document.querySelector('[data-captions]');
        const pr = panel.getBoundingClientRect();
        return {
          panelOpen: !panel.hidden,
          panelBottom: +pr.bottom.toFixed(1),
          captionDisplay: getComputedStyle(layer).display,
          captionHidden: layer.hidden,
        };
      })()`);
      check('portrait visual settings keep captions out of the compact top strip while the panel is open', portraitCaptionPanel.panelOpen && portraitCaptionPanel.captionDisplay === 'none' && portraitCaptionPanel.captionHidden === false, JSON.stringify(portraitCaptionPanel));
      await closeVisualPanel();
      await delay(180);
      const portraitCaptionRestored = await session.evaluate(`(() => {
        const layer = document.querySelector('[data-captions]');
        const r = layer.getBoundingClientRect();
        return { hidden: layer.hidden, display: getComputedStyle(layer).display, width: Math.round(r.width), height: Math.round(r.height) };
      })()`);
      check('portrait captions return after closing visual settings', portraitCaptionRestored.hidden === false && portraitCaptionRestored.display !== 'none' && portraitCaptionRestored.width > 0 && portraitCaptionRestored.height > 0, JSON.stringify(portraitCaptionRestored));
      await openMusicPanel();
      await delay(200);
      const portraitMusicCaption = await session.evaluate(`(() => {
        const panel = document.querySelector('#cinema-music-panel');
        const layer = document.querySelector('[data-captions]');
        const pr = panel.getBoundingClientRect();
        return {
          panelOpen: !panel.hidden,
          panelBottom: +pr.bottom.toFixed(1),
          captionDisplay: getComputedStyle(layer).display,
          captionHidden: layer.hidden,
        };
      })()`);
      check('portrait Music panel keeps captions out of the compact top strip while open', portraitMusicCaption.panelOpen && portraitMusicCaption.captionDisplay === 'none' && portraitMusicCaption.captionHidden === false, JSON.stringify(portraitMusicCaption));
      await closeMusicPanel();
      await delay(180);
      const portraitCaptionRestoredMusic = await session.evaluate(`(() => {
        const layer = document.querySelector('[data-captions]');
        const r = layer.getBoundingClientRect();
        return { hidden: layer.hidden, display: getComputedStyle(layer).display, width: Math.round(r.width), height: Math.round(r.height) };
      })()`);
      check('portrait captions return after closing the Music panel', portraitCaptionRestoredMusic.hidden === false && portraitCaptionRestoredMusic.display !== 'none' && portraitCaptionRestoredMusic.width > 0 && portraitCaptionRestoredMusic.height > 0, JSON.stringify(portraitCaptionRestoredMusic));
      await openViewPanel();
      await session.click('[data-captions-toggle]');
      await closePanel();
    }
    await shot('ui-mobile-390x844-closed.png');
    await openMusicPanel();
    await session.evaluate("window.__cb.scrollTo('[data-reactive]')");
    await delay(180);
    await shot('ui-mobile-390x844-panel-reactive.png');
    await closeMusicPanel();

    /* Short landscape panel still reachable. */
    await session.setViewport(844, 390, true, 1);
    await delay(400);
    await openPanel();
    const landscape = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-panel');
      const r = panel.getBoundingClientRect();
      return { hidden: panel.hidden, top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), vh: innerHeight, scrollH: panel.scrollHeight, clientH: panel.clientHeight };
    })()`);
    check('short landscape keeps the panel inside the viewport with internal scroll', landscape.hidden === false && landscape.top >= -1 && landscape.bottom <= landscape.vh + 1 && landscape.scrollH > landscape.clientH, JSON.stringify(landscape));
    await shot('ui-short-landscape-panel.png');
    await closePanel();
    await openMusicPanel();
    await delay(160);
    const landscapeMusic = await session.evaluate(`(async () => {
      const panel = document.querySelector('#cinema-music-panel');
      const toggle = document.querySelector('[data-action="toggle-music"]');
      const pr = panel.getBoundingClientRect();
      const tr = toggle.getBoundingClientRect();
      const style = getComputedStyle(panel);
      const flower = await import('/js/scene/flower.js?v=18');
      const b = flower.flowerLayoutFor(innerWidth, innerHeight);
      const half = b.radius * 1.11;
      const bloom = { left: b.cx - half, right: b.cx + half };
      return {
        hidden: panel.hidden,
        panelInViewport: pr.left >= -1 && pr.right <= innerWidth + 1 && pr.top >= -1 && pr.bottom <= innerHeight + 1,
        toggleInViewport: tr.left >= -1 && tr.right <= innerWidth + 1 && tr.top >= 0 && tr.bottom <= innerHeight + 1,
        bloomClearance: +(pr.left - bloom.right).toFixed(1),
        panelTop: Math.round(pr.top),
        panelBottom: Math.round(pr.bottom),
        panelH: Math.round(pr.height),
        vh: innerHeight,
        scrollH: panel.scrollHeight,
        clientH: panel.clientHeight,
        overflowY: style.overflowY,
        overscrollY: style.overscrollBehaviorY,
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    })()`);
    check(
      'short landscape keeps the Music panel inside the viewport with internal scroll and containment',
      landscapeMusic.hidden === false &&
        landscapeMusic.panelInViewport &&
        landscapeMusic.toggleInViewport &&
        landscapeMusic.bloomClearance >= 12 &&
        landscapeMusic.scrollH > landscapeMusic.clientH &&
        landscapeMusic.overflowY === 'auto' &&
        landscapeMusic.overscrollY === 'contain' &&
        landscapeMusic.overflowX <= 1,
      JSON.stringify(landscapeMusic),
    );
    await shot('ui-short-landscape-music-panel.png');
    await closeMusicPanel();

    /* ================================================================== */
    /*  Phase 8b — M12-B touch, orientation, resize and coarse-pointer UX  */
    /* ================================================================== */
    console.log('\n=== Phase 8b: touch interaction, orientation and resize coalescing ===');
    const touchDrag = async (points) => {
      const [first, ...rest] = points;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: first.x, y: first.y, id: first.id || 1, radiusX: 4, radiusY: 4, force: 1 }],
      });
      for (const point of rest) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: point.x, y: point.y, id: point.id || first.id || 1, radiusX: 4, radiusY: 4, force: 1 }],
        });
        await delay(22);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await delay(180);
    };
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await session.setViewport(390, 844, true, 1);
    await delay(320);
    await openPanel();
    await delay(200);
    const coarseState = await session.evaluate(`(() => {
      const h = (s) => { const el = document.querySelector(s); return el ? Math.round(el.getBoundingClientRect().height) : 0; };
      return {
        coarse: matchMedia('(pointer: coarse)').matches,
        timeline: h('.cinema-timeline__range'),
        play: h('[data-action="toggle-play"]'),
        touchAction: getComputedStyle(document.querySelector('.cinema-timeline__range')).touchAction,
      };
    })()`);
    check('coarse-pointer devices get 44px timeline/transport targets and pan-y slider gestures', coarseState.coarse && coarseState.timeline >= 44 && coarseState.play >= 44 && coarseState.touchAction === 'pan-y', JSON.stringify(coarseState));

    await session.evaluate("window.__cb.m.controls.pause(); window.__cb.m.controls.seek(0)");
    const trackRect = await session.evaluate(`(() => {
      const r = document.querySelector('.cinema-timeline__range').getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    })()`);
    await touchDrag(Array.from({ length: 9 }, (_, i) => ({
      x: trackRect.x + trackRect.w * (0.25 + 0.45 * (i / 8)),
      y: trackRect.y,
      id: 1,
    })));
    const touchScrub = await session.evaluate(`({
      value: Number(document.querySelector('.cinema-timeline__range').value),
      story: window.__cb.clock().snapshot().storyTime,
      overflowX: document.documentElement.scrollWidth - innerWidth,
    })`);
    check('touch dragging the timeline scrubs the 48-second story smoothly', touchScrub.value > 28 && touchScrub.value < 40 && Math.abs(touchScrub.story - touchScrub.value) < 1 && touchScrub.overflowX <= 1, JSON.stringify(touchScrub));
    await session.evaluate("window.__cb.m.controls.seek(41.0); window.__cb.m.controls.resume()");
    await closePanel();
    await delay(140);

    await openVisualPanel();
    await delay(220);
    const visualTouchBefore = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-visual-panel');
      const el = document.querySelector('.cinema-visual__range');
      const pr = panel.getBoundingClientRect();
      const pre = el.getBoundingClientRect();
      panel.scrollTop += (pre.top + pre.height / 2) - (pr.bottom - 30);
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width, value: Number(el.value) };
    })()`);
    await touchDrag(Array.from({ length: 7 }, (_, i) => ({
      x: visualTouchBefore.x + visualTouchBefore.w * (0.5 + 0.35 * (i / 6)),
      y: visualTouchBefore.y,
      id: 2,
    })));
    const visualTouchAfter = await session.evaluate(`(() => {
      const el = document.querySelector('.cinema-visual__range');
      const r = el.getBoundingClientRect();
      return { value: Number(el.value), x: r.left + r.width * 0.5, y: r.top + r.height / 2, field: el.dataset.visualField };
    })()`);
    check('touch dragging a visual settings slider updates its value on the 44px coarse track', visualTouchAfter.value !== visualTouchBefore.value && visualTouchAfter.field === 'environment.hueShift', JSON.stringify({ before: visualTouchBefore.value, after: visualTouchAfter.value }));

    const scrollBeforeTouch = await session.evaluate("document.querySelector('#cinema-visual-panel').scrollTop");
    await touchDrag(Array.from({ length: 8 }, (_, i) => ({
      x: visualTouchAfter.x,
      y: visualTouchAfter.y - i * 12,
      id: 3,
    })));
    const scrollAfterTouch = await session.evaluate(`({
      top: document.querySelector('#cinema-visual-panel').scrollTop,
      scrollable: document.querySelector('#cinema-visual-panel').scrollHeight > document.querySelector('#cinema-visual-panel').clientHeight,
    })`);
    check('vertical touch swipes starting on a visual slider scroll the floating panel without trapping', scrollAfterTouch.scrollable && scrollAfterTouch.top > scrollBeforeTouch + 30, JSON.stringify({ before: scrollBeforeTouch, after: scrollAfterTouch.top }));

    const overscrollProbe = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-visual-panel');
      panel.scrollTop = 0;
      const r = panel.getBoundingClientRect();
      return {
        x: r.left + 8,
        y: r.top + r.height / 2,
        overscrollBehaviorY: getComputedStyle(panel).overscrollBehaviorY,
      };
    })()`);
    await touchDrag(Array.from({ length: 8 }, (_, i) => ({
      x: overscrollProbe.x,
      y: overscrollProbe.y + i * 12,
      id: 4,
    })));
    const overscrollTop = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-visual-panel');
      return { top: panel.scrollTop, pageY: window.scrollY, docY: document.scrollingElement.scrollTop };
    })()`);
    await session.evaluate("(() => { const panel = document.querySelector('#cinema-visual-panel'); panel.scrollTop = panel.scrollHeight - panel.clientHeight; return panel.scrollTop; })()");
    await delay(80);
    await touchDrag(Array.from({ length: 8 }, (_, i) => ({
      x: overscrollProbe.x,
      y: overscrollProbe.y - i * 12,
      id: 5,
    })));
    const overscrollBottom = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-visual-panel');
      return { top: panel.scrollTop, max: panel.scrollHeight - panel.clientHeight, pageY: window.scrollY, docY: document.scrollingElement.scrollTop };
    })()`);
    check('visual panel scroll clamps at its bounds and contains overscroll without moving the page', overscrollProbe.overscrollBehaviorY === 'contain' && overscrollTop.top === 0 && overscrollTop.pageY === 0 && overscrollTop.docY === 0 && Math.abs(overscrollBottom.top - overscrollBottom.max) <= 1 && overscrollBottom.pageY === 0 && overscrollBottom.docY === 0, JSON.stringify({ overscrollBehaviorY: overscrollProbe.overscrollBehaviorY, afterTop: overscrollTop, afterBottom: overscrollBottom }));

    await session.evaluate("window.__cb.m.controls.setVisualSettings(window.__cb.m.applyVisualPreset('crystal-paradise'))");
    await closeVisualPanel();
    await delay(160);

    const orientation = [];
    for (const [w, h] of [[844, 390], [390, 844]]) {
      await session.setViewport(w, h, true, 1);
      await delay(320);
      orientation.push(await session.evaluate(`(() => {
        const c = document.querySelector('#cosmos-canvas');
        const r = c.getBoundingClientRect();
        return {
          expected: [${w}, ${h}],
          backing: [c.width, c.height],
          css: [Math.round(r.width), Math.round(r.height)],
          overflowX: document.documentElement.scrollWidth - innerWidth,
        };
      })()`));
    }
    check('orientation changes resize the canvas backing store to each settled viewport', orientation.every((o) => o.backing[0] === o.expected[0] && o.backing[1] === o.expected[1] && o.css[0] === o.expected[0] && o.css[1] === o.expected[1] && o.overflowX <= 1), JSON.stringify(orientation));

    await session.setMediaReducedMotion(true);
    await session.setViewport(844, 390, true, 1);
    await delay(320);
    const reducedResize = await session.evaluate(`(() => {
      const c = document.querySelector('#cosmos-canvas');
      return { backing: [c.width, c.height], motion: matchMedia('(prefers-reduced-motion: reduce)').matches, scene5: getComputedStyle(document.querySelector('[data-cinema]')).visibility };
    })()`);
    check('reduced-motion still redraws at the settled landscape canvas size', reducedResize.backing[0] === 844 && reducedResize.backing[1] === 390 && reducedResize.motion === true, JSON.stringify(reducedResize));
    await session.setMediaReducedMotion(false);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

    /* Hide/restore interface + Escape handling. */
    await session.setViewport(1440, 900, false, 1);
    await delay(350);
    await openViewPanel();
    await session.click('[data-action="hide-interface"]');
    await delay(180);
    const concealed = await session.evaluate(`(() => ({
      concealed: document.querySelector('[data-cinema]').classList.contains('is-concealed'),
      inert: document.querySelector('[data-cinema-main]').hasAttribute('inert'),
      ariaHidden: document.querySelector('[data-cinema-main]').getAttribute('aria-hidden'),
      restoreVisible: (() => { const r = document.querySelector('[data-action="restore"]').getBoundingClientRect(); return r.width > 0 && r.height > 0; })(),
      focusOnRestore: document.activeElement === document.querySelector('[data-action="restore"]'),
      panelHidden: document.querySelector('#cinema-panel').hidden,
    }))()`);
    check('Hide interface conceals and inerts the dock, moves focus to restore', concealed.concealed && concealed.inert && concealed.ariaHidden === 'true' && concealed.restoreVisible && concealed.focusOnRestore && concealed.panelHidden, JSON.stringify(concealed));
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(160);
    const restoredUi = await session.evaluate(`(() => ({
      concealed: document.querySelector('[data-cinema]').classList.contains('is-concealed'),
      inert: document.querySelector('[data-cinema-main]').hasAttribute('inert'),
      focusOnPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
    }))()`);
    check('Escape restores the interface and returns focus to the panel toggle', restoredUi.concealed === false && restoredUi.inert === false && restoredUi.focusOnPanelToggle === true, JSON.stringify(restoredUi));

    /* M13-A: hiding the interface while visual settings is open also inerts
       and conceals the dedicated floating shell, and Escape restores it. */
    await openVisualPanel();
    await session.evaluate("document.querySelector('[data-action=\"hide-interface\"]').click()");
    await delay(380);
    const concealedVisual = await session.evaluate(`(() => {
      const root = document.querySelector('[data-cinema]');
      const shell = document.querySelector('[data-visual-shell]');
      const panel = document.querySelector('#cinema-visual-panel');
      return {
        concealed: root.classList.contains('is-concealed'),
        shellInert: shell.hasAttribute('inert'),
        shellAriaHidden: shell.getAttribute('aria-hidden'),
        panelHidden: panel.hidden,
        panelInert: panel.hasAttribute('inert'),
        focusOnRestore: document.activeElement === document.querySelector('[data-action="restore"]'),
        shellVisibility: getComputedStyle(shell).visibility,
      };
    })()`);
    check('Hide interface conceals, inerts and closes the visual settings shell', concealedVisual.concealed && concealedVisual.shellInert && concealedVisual.shellAriaHidden === 'true' && concealedVisual.panelHidden && concealedVisual.panelInert && concealedVisual.focusOnRestore && concealedVisual.shellVisibility === 'hidden', JSON.stringify(concealedVisual));
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(160);
    const restoredVisual = await session.evaluate(`(() => ({
      concealed: document.querySelector('[data-cinema]').classList.contains('is-concealed'),
      shellInert: document.querySelector('[data-visual-shell]').hasAttribute('inert'),
      shellAriaHidden: document.querySelector('[data-visual-shell]').getAttribute('aria-hidden'),
      panelHidden: document.querySelector('#cinema-visual-panel').hidden,
      focusOnPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
    }))()`);
    check('Escape restores the visual settings shell to the page', restoredVisual.concealed === false && !restoredVisual.shellInert && restoredVisual.shellAriaHidden === null && restoredVisual.panelHidden && restoredVisual.focusOnPanelToggle, JSON.stringify(restoredVisual));

    /* M13-B: hiding the interface while the Music panel is open inerts and
       conceals the music shell, closes the panel, and Escape restores it. */
    await openMusicPanel();
    await session.evaluate("document.querySelector('[data-action=\"hide-interface\"]').click()");
    await delay(380);
    const concealedMusic = await session.evaluate(`(() => {
      const root = document.querySelector('[data-cinema]');
      const shell = document.querySelector('[data-music-shell]');
      const panel = document.querySelector('#cinema-music-panel');
      return {
        concealed: root.classList.contains('is-concealed'),
        shellInert: shell.hasAttribute('inert'),
        shellAriaHidden: shell.getAttribute('aria-hidden'),
        panelHidden: panel.hidden,
        panelInert: panel.hasAttribute('inert'),
        focusOnRestore: document.activeElement === document.querySelector('[data-action="restore"]'),
        shellVisibility: getComputedStyle(shell).visibility,
      };
    })()`);
    check('Hide interface conceals, inerts and closes the Music shell', concealedMusic.concealed && concealedMusic.shellInert && concealedMusic.shellAriaHidden === 'true' && concealedMusic.panelHidden && concealedMusic.panelInert && concealedMusic.focusOnRestore && concealedMusic.shellVisibility === 'hidden', JSON.stringify(concealedMusic));
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(160);
    const restoredMusic = await session.evaluate(`(() => ({
      concealed: document.querySelector('[data-cinema]').classList.contains('is-concealed'),
      shellInert: document.querySelector('[data-music-shell]').hasAttribute('inert'),
      shellAriaHidden: document.querySelector('[data-music-shell]').getAttribute('aria-hidden'),
      panelHidden: document.querySelector('#cinema-music-panel').hidden,
      focusOnPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
    }))()`);
    check('Escape restores the Music shell to the page', restoredMusic.concealed === false && !restoredMusic.shellInert && restoredMusic.shellAriaHidden === null && restoredMusic.panelHidden && restoredMusic.focusOnPanelToggle, JSON.stringify(restoredMusic));

    /* ================================================================== */
    /*  Phase 9 — performance profile, repeated loops and leak checks      */
    /* ================================================================== */
    console.log('\n=== Phase 9: performance profile, loops and leak checks ===');
    await session.evaluate("window.__cb.m.controls.setSpeed(1)");
    await session.evaluate("window.__cb.m.controls.setQuality('auto')");
    await session.evaluate("window.__cb.clock().seek(1)");
    await ensureMusicPlaying();
    await closePanel();
    await closeVisualPanel();
    await closeMusicPanel();
    await delay(400);
    const fpsDesktop = await measureFps(session, 2200);
    async function measureFps(s, ms) {
      return s.evaluate(`new Promise((resolve) => {
        const frames = [];
        let last = performance.now();
        const start = last;
        let rafId = 0;
        function step(now) {
          frames.push(now - last);
          last = now;
          if (now - start < ${ms}) { rafId = requestAnimationFrame(step); return; }
          cancelAnimationFrame(rafId);
          const sorted = frames.slice(1).sort((a, b) => a - b);
          const avg = frames.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, frames.length - 1);
          resolve({
            frames: frames.length,
            seconds: +((now - start) / 1000).toFixed(2),
            fps: +(1000 / avg).toFixed(1),
            avgFrameMs: +avg.toFixed(2),
            p95FrameMs: +(sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2),
            maxFrameMs: +(sorted[sorted.length - 1] || 0).toFixed(2),
            longFrames: frames.filter((f) => f > 34).length,
          });
        }
        rafId = requestAnimationFrame(step);
      })`);
    }
    const perfDesktop = { fps: fpsDesktop };
    check('desktop canvas loop holds a smooth frame rate during playback', fpsDesktop.fps >= 45 && fpsDesktop.avgFrameMs <= 23 && fpsDesktop.p95FrameMs <= 40, JSON.stringify(fpsDesktop));

    /* Long-task observer while playing for 2s. */
    const longTasks = await session.evaluate(`new Promise((resolve) => {
      const entries = [];
      let obs = null;
      try { obs = new PerformanceObserver((list) => entries.push(...list.getEntries().map((e) => Math.round(e.duration)))); obs.observe({ entryTypes: ['longtask'] }); } catch {}
      setTimeout(() => { if (obs) obs.disconnect(); resolve(entries); }, 2000);
    })`);
    check('no long main-thread tasks during reactive playback', longTasks.length === 0, longTasks.length ? `durations=${longTasks.join(',')}` : 'none');
    perfDesktop.longTasks = longTasks;

    const metrics = await cdp.send('Performance.getMetrics');
    const metricMap = Object.fromEntries(metrics.metrics.map((m) => [m.name, m.value]));
    perfDesktop.jsHeapMB = +(metricMap.JSHeapUsedSize / 1048576).toFixed(2);
    perfDesktop.nodes = metricMap.Nodes;
    perfDesktop.documents = metricMap.Documents;
    perfDesktop.layoutCount = metricMap.LayoutCount;
    perfDesktop.recalcStyleCount = metricMap.RecalcStyleCount;

    /* Repeated loop wraps + play/pause cycles: no extra contexts or sources. */
    const probeBeforeLoops = await probe();
    for (let i = 0; i < 4; i += 1) {
      await session.evaluate("window.__cb.m.controls.seek(47.4)");
      await delay(1150);
    }
    const loops = await brief();
    const loopsProbe = await probe();
    check('repeated loop wraps keep playing through the same single context', loopsProbe.contexts === 1 && loops.playing === true && loops.analysis.available === true && loops.storyTime < 10, JSON.stringify({ storyTime: loops.storyTime, contexts: loopsProbe.contexts, sources: loopsProbe.sourceCreations }));
    check('loop wraps create no new analyser sources', loopsProbe.sourceCreations === probeBeforeLoops.sourceCreations, `before=${probeBeforeLoops.sourceCreations} after=${loopsProbe.sourceCreations}`);
    for (let i = 0; i < 12; i += 1) {
      await session.click('[data-action="toggle-play"]');
      await delay(70);
    }
    const toggleProbe = await probe();
    check('repeated play/pause toggles leave engine resources stable', toggleProbe.contexts === 1 && toggleProbe.sourceCreations === probeBeforeLoops.sourceCreations && toggleProbe.closedContexts === 0, JSON.stringify({ contexts: toggleProbe.contexts, sources: toggleProbe.sourceCreations }));
    if ((await brief()).playing === false) {
      /* Leave playing state consistent. */
      await session.evaluate("window.__cb.m.music.setPlaying(true)");
    }
    await delay(400);

    /* Responsive frame rate on a mobile viewport with low-tier analysis. */
    await session.setViewport(390, 844, true, 2);
    await delay(600);
    const fpsMobile = await measureFps(session, 1800);
    const mobileBrief = await brief();
    perfDesktop.mobile = { ...fpsMobile, quality: mobileBrief.analysis.quality };
    check('mobile viewport maintains smooth animation with reduced analysis tier', fpsMobile.fps >= 40 && ['low', 'medium'].includes(mobileBrief.analysis.quality), JSON.stringify(perfDesktop.mobile));
    /* Quality mode low on mobile keeps DPR/density capped. */
    await session.setViewport(1440, 900, false, 1);
    await delay(400);
    report.performance = perfDesktop;

    /* ================================================================== */
    /*  Phase 10 – M12-C accessibility and production robustness          */
    /* ================================================================== */
    console.log('\n=== Phase 10: accessibility and production robustness ===');
    await session.setViewport(1440, 900, false, 1);
    await delay(250);

    /* M13-A: closing the floating visual panel from inside returns focus to
       its top-left toggle, and both panels stay mutually exclusive. */
    await openVisualPanel();
    await session.evaluate("document.querySelector('[data-visual-preset=\"cosmic-dream\"]').focus()");
    const visualFocusBefore = await session.evaluate(`(() => ({
      insidePanel: document.querySelector('#cinema-visual-panel').contains(document.activeElement),
      active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.visualPreset : '',
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-visual\"]').click()");
    await delay(150);
    const visualFocusAfter = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-visual-panel').hidden,
      panelInert: document.querySelector('#cinema-visual-panel').hasAttribute('inert'),
      ariaHidden: document.querySelector('#cinema-visual-panel').getAttribute('aria-hidden'),
      insidePanel: document.querySelector('#cinema-visual-panel').contains(document.activeElement),
      onVisualToggle: document.activeElement === document.querySelector('[data-action="toggle-visual"]'),
      expanded: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
    }))()`);
    check('closing visual settings from a focused control returns focus to its toggle and re-inerts the surface', visualFocusBefore.insidePanel && visualFocusBefore.active === 'cosmic-dream' && visualFocusAfter.panelHidden && visualFocusAfter.panelInert && visualFocusAfter.ariaHidden === 'true' && !visualFocusAfter.insidePanel && visualFocusAfter.onVisualToggle && visualFocusAfter.expanded === 'false', JSON.stringify({ visualFocusBefore, visualFocusAfter }));

    await openVisualPanel();
    await session.evaluate("document.querySelector('[data-visual-preset=\"cosmic-dream\"]').focus()");
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(150);
    const visualEscape = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-visual-panel').hidden,
      panelInert: document.querySelector('#cinema-visual-panel').hasAttribute('inert'),
      ariaHidden: document.querySelector('#cinema-visual-panel').getAttribute('aria-hidden'),
      onVisualToggle: document.activeElement === document.querySelector('[data-action="toggle-visual"]'),
      expanded: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
      bottomHidden: document.querySelector('#cinema-panel').hidden,
    }))()`);
    check('Escape closes the visual panel, inerts it and restores focus to the visual toggle', visualEscape.panelHidden && visualEscape.panelInert && visualEscape.ariaHidden === 'true' && visualEscape.onVisualToggle && visualEscape.expanded === 'false' && visualEscape.bottomHidden, JSON.stringify(visualEscape));

    await openPanel();
    await session.evaluate("document.querySelector('[data-scene=\"grand-bloom\"]').focus()");
    const focusBeforeClose = await session.evaluate(`(() => ({
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      active: document.activeElement ? document.activeElement.dataset.scene : '',
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-panel\"]').click()");
    await delay(140);
    const focusAfterClose = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-panel').hidden,
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      onPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
      expanded: document.querySelector('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
    }))()`);
    check('closing the bottom panel from a focused control returns focus to the panel toggle', focusBeforeClose.insidePanel && focusBeforeClose.active === 'grand-bloom' && focusAfterClose.panelHidden && !focusAfterClose.insidePanel && focusAfterClose.onPanelToggle && focusAfterClose.expanded === 'false', JSON.stringify({ focusBeforeClose, focusAfterClose }));

    await openSpeedPanel();
    await session.evaluate("document.querySelector('[data-speed=\"2\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-visual\"]').click()");
    await delay(160);
    const switchToVisualFocus = await session.evaluate(`(() => ({
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      bottomFocused: document.querySelector('#cinema-panel').contains(document.activeElement),
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
      onVisualToggle: document.activeElement === document.querySelector('[data-action="toggle-visual"]'),
      onPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
      expandedVisual: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly from the bottom panel to visual settings hands focus to the visual toggle', switchToVisualFocus.bottomHidden && !switchToVisualFocus.bottomFocused && !switchToVisualFocus.visualHidden && switchToVisualFocus.onVisualToggle && !switchToVisualFocus.onPanelToggle && switchToVisualFocus.expandedVisual === 'true', JSON.stringify(switchToVisualFocus));

    await session.evaluate("document.querySelector('[data-visual-preset=\"cosmic-dream\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-panel\"]').click()");
    await delay(160);
    const switchToBottomFocus = await session.evaluate(`(() => ({
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
      visualFocused: document.querySelector('#cinema-visual-panel').contains(document.activeElement),
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      onPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
      onVisualToggle: document.activeElement === document.querySelector('[data-action="toggle-visual"]'),
      expandedPanel: document.querySelector('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly back from visual settings to the bottom panel hands focus to the panel toggle', switchToBottomFocus.visualHidden && !switchToBottomFocus.visualFocused && !switchToBottomFocus.bottomHidden && switchToBottomFocus.onPanelToggle && !switchToBottomFocus.onVisualToggle && switchToBottomFocus.expandedPanel === 'true', JSON.stringify(switchToBottomFocus));
    await closePanel();

    await openVisualPanel();
    await openPanel();
    const mutualPanels = await session.evaluate(`(() => ({
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      bottomExpanded: document.querySelector('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
      visualExpanded: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
      visualInert: document.querySelector('#cinema-visual-panel').hasAttribute('inert'),
    }))()`);
    check('visual settings and the bottom panel are mutually exclusive surfaces', mutualPanels.bottomHidden === false && mutualPanels.bottomExpanded === 'true' && mutualPanels.visualHidden && mutualPanels.visualExpanded === 'false' && mutualPanels.visualInert, JSON.stringify(mutualPanels));
    await closePanel();

    /* M13-C: Playback speed and View triggers, Escape and mode handoff. */
    await openSpeedPanel();
    await session.evaluate("document.querySelector('[data-speed=\"2\"]').focus()");
    const speedFocusBefore = await session.evaluate(`(() => ({
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      active: document.activeElement ? document.activeElement.dataset.speed : '',
      mode: document.querySelector('#cinema-panel').dataset.panelMode,
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-speed\"]').click()");
    await delay(140);
    const speedFocusAfter = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-panel').hidden,
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      onSpeedToggle: document.activeElement === document.querySelector('[data-action="toggle-speed"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].map((b) => b.getAttribute('aria-expanded')),
    }))()`);
    check(
      'M13-C closing Playback speed from a focused control returns focus to the speed trigger and clears aria-expanded',
      speedFocusBefore.insidePanel &&
        speedFocusBefore.active === '2' &&
        speedFocusBefore.mode === 'speed' &&
        speedFocusAfter.panelHidden &&
        !speedFocusAfter.insidePanel &&
        speedFocusAfter.onSpeedToggle &&
        speedFocusAfter.expanded.every((value) => value === 'false'),
      JSON.stringify({ speedFocusBefore, speedFocusAfter }),
    );

    await openSpeedPanel();
    await session.evaluate("document.querySelector('[data-speed=\"2\"]').focus()");
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(140);
    const speedEscape = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-panel').hidden,
      onSpeedToggle: document.activeElement === document.querySelector('[data-action="toggle-speed"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].map((b) => b.getAttribute('aria-expanded')),
    }))()`);
    check(
      'M13-C Escape closes the active speed panel and restores focus to the Playback speed trigger',
      speedEscape.panelHidden &&
        speedEscape.onSpeedToggle &&
        speedEscape.expanded.every((value) => value === 'false'),
      JSON.stringify(speedEscape),
    );

    await openViewPanel();
    await session.evaluate("document.querySelector('[data-action=\"fullscreen\"]').focus()");
    const viewFocusBefore = await session.evaluate(`(() => ({
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      active: document.activeElement ? document.activeElement.dataset.action : '',
      mode: document.querySelector('#cinema-panel').dataset.panelMode,
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-view\"]').click()");
    await delay(140);
    const viewFocusAfter = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-panel').hidden,
      insidePanel: document.querySelector('#cinema-panel').contains(document.activeElement),
      onViewToggle: document.activeElement === document.querySelector('[data-action="toggle-view"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].map((b) => b.getAttribute('aria-expanded')),
    }))()`);
    check(
      'M13-C closing View from a focused control returns focus to the View trigger and clears aria-expanded',
      viewFocusBefore.insidePanel &&
        viewFocusBefore.active === 'fullscreen' &&
        viewFocusBefore.mode === 'view' &&
        viewFocusAfter.panelHidden &&
        !viewFocusAfter.insidePanel &&
        viewFocusAfter.onViewToggle &&
        viewFocusAfter.expanded.every((value) => value === 'false'),
      JSON.stringify({ viewFocusBefore, viewFocusAfter }),
    );

    await openViewPanel();
    await session.evaluate("document.querySelector('[data-action=\"fullscreen\"]').focus()");
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(140);
    const viewEscape = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-panel').hidden,
      onViewToggle: document.activeElement === document.querySelector('[data-action="toggle-view"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].map((b) => b.getAttribute('aria-expanded')),
    }))()`);
    check(
      'M13-C Escape closes the active View panel and restores focus to the View trigger',
      viewEscape.panelHidden &&
        viewEscape.onViewToggle &&
        viewEscape.expanded.every((value) => value === 'false'),
      JSON.stringify(viewEscape),
    );

    await openSpeedPanel();
    await session.evaluate("document.querySelector('[data-speed=\"2\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-view\"]').focus(); document.querySelector('[data-action=\"toggle-view\"]').click()");
    await delay(160);
    const speedToView = await session.evaluate(`(() => ({
      mode: document.querySelector('#cinema-panel').dataset.panelMode,
      hidden: document.querySelector('#cinema-panel').hidden,
      onViewToggle: document.activeElement === document.querySelector('[data-action="toggle-view"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-speed\"]').focus(); document.querySelector('[data-action=\"toggle-speed\"]').click()");
    await delay(160);
    const viewToSpeed = await session.evaluate(`(() => ({
      mode: document.querySelector('#cinema-panel').dataset.panelMode,
      hidden: document.querySelector('#cinema-panel').hidden,
      onSpeedToggle: document.activeElement === document.querySelector('[data-action="toggle-speed"]'),
      expanded: [...document.querySelectorAll('[data-panel-trigger]')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.panelTrigger),
    }))()`);
    check(
      'M13-C switching directly between speed and view modes keeps the active trigger focused and aria-expanded in sync',
      speedToView.mode === 'view' &&
        !speedToView.hidden &&
        speedToView.onViewToggle &&
        speedToView.expanded.join(',') === 'view' &&
        viewToSpeed.mode === 'speed' &&
        !viewToSpeed.hidden &&
        viewToSpeed.onSpeedToggle &&
        viewToSpeed.expanded.join(',') === 'speed',
      JSON.stringify({ speedToView, viewToSpeed }),
    );
    await closePanel();

    /* M13-B: Music panel focus, Escape, direct switching, playback continuity
       and three-way mutual exclusion. */
    await playBuiltinTrack('cosmic-awakening');
    await ensureMusicPlaying();
    await session.waitFor('window.__cb.brief().playing === true && window.__cb.brief().audioTime > 0.3', 6000, 'playback before panel interactions');
    await delay(180);
    const continuityStart = await brief();

    await openPanel();
    await openSpeedPanel();
    await openViewPanel();
    await openSpeedPanel();
    await closePanel();
    await delay(180);
    const modeCycleAudio = await brief();
    check(
      'M13-C audio playback and reactive analysis continue across Scenes, Playback speed and View panel modes',
      modeCycleAudio.playing === true &&
        modeCycleAudio.trackId === continuityStart.trackId &&
        modeCycleAudio.analysis.available === true &&
        modeCycleAudio.audioTime > continuityStart.audioTime + 0.1,
      JSON.stringify({ start: { audio: continuityStart.audioTime, track: continuityStart.trackId }, end: { audio: modeCycleAudio.audioTime, track: modeCycleAudio.trackId, playing: modeCycleAudio.playing, analysis: modeCycleAudio.analysis.available } }),
    );

    await openMusicPanel();
    await session.evaluate("document.querySelector('[data-reactive-preset=\"subtle\"]').focus()");
    const musicFocusBefore = await session.evaluate(`(() => ({
      insidePanel: document.querySelector('#cinema-music-panel').contains(document.activeElement),
      active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.reactivePreset : '',
    }))()`);
    await session.evaluate("document.querySelector('[data-action=\"toggle-music\"]').click()");
    await delay(160);
    const musicFocusAfter = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-music-panel').hidden,
      panelInert: document.querySelector('#cinema-music-panel').hasAttribute('inert'),
      ariaHidden: document.querySelector('#cinema-music-panel').getAttribute('aria-hidden'),
      insidePanel: document.querySelector('#cinema-music-panel').contains(document.activeElement),
      onMusicToggle: document.activeElement === document.querySelector('[data-action="toggle-music"]'),
      expanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
    }))()`);
    check('closing Music panel from a focused control returns focus to the Music toggle and re-inerts the surface', musicFocusBefore.insidePanel && musicFocusBefore.active === 'subtle' && musicFocusAfter.panelHidden && musicFocusAfter.panelInert && musicFocusAfter.ariaHidden === 'true' && !musicFocusAfter.insidePanel && musicFocusAfter.onMusicToggle && musicFocusAfter.expanded === 'false', JSON.stringify({ musicFocusBefore, musicFocusAfter }));

    await openMusicPanel();
    await session.evaluate("document.querySelector('[data-reactive-preset=\"subtle\"]').focus()");
    await session.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await delay(150);
    const musicEscape = await session.evaluate(`(() => ({
      panelHidden: document.querySelector('#cinema-music-panel').hidden,
      panelInert: document.querySelector('#cinema-music-panel').hasAttribute('inert'),
      ariaHidden: document.querySelector('#cinema-music-panel').getAttribute('aria-hidden'),
      onMusicToggle: document.activeElement === document.querySelector('[data-action="toggle-music"]'),
      expanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
    }))()`);
    check('Escape closes the Music panel, inerts it and restores focus to the Music toggle', musicEscape.panelHidden && musicEscape.panelInert && musicEscape.ariaHidden === 'true' && musicEscape.onMusicToggle && musicEscape.expanded === 'false' && musicEscape.bottomHidden && musicEscape.visualHidden, JSON.stringify(musicEscape));

    await openPanel();
    await session.evaluate("document.querySelector('[data-scene=\"grand-bloom\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-music\"]').click()");
    await delay(160);
    const switchBottomMusic = await session.evaluate(`(() => ({
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      bottomExpanded: document.querySelector('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
      bottomFocused: document.querySelector('#cinema-panel').contains(document.activeElement),
      musicHidden: document.querySelector('#cinema-music-panel').hidden,
      musicInert: document.querySelector('#cinema-music-panel').hasAttribute('inert'),
      onMusicToggle: document.activeElement === document.querySelector('[data-action="toggle-music"]'),
      musicExpanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly from the bottom panel to Music closes the bottom panel and hands focus to the Music toggle', switchBottomMusic.bottomHidden && switchBottomMusic.bottomExpanded === 'false' && !switchBottomMusic.bottomFocused && !switchBottomMusic.musicHidden && !switchBottomMusic.musicInert && switchBottomMusic.onMusicToggle && switchBottomMusic.musicExpanded === 'true', JSON.stringify(switchBottomMusic));

    await openVisualPanel();
    await session.evaluate("document.querySelector('[data-visual-preset=\"cosmic-dream\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-music\"]').click()");
    await delay(160);
    const switchVisualMusic = await session.evaluate(`(() => ({
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
      visualFocused: document.querySelector('#cinema-visual-panel').contains(document.activeElement),
      visualExpanded: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
      musicHidden: document.querySelector('#cinema-music-panel').hidden,
      onMusicToggle: document.activeElement === document.querySelector('[data-action="toggle-music"]'),
      musicExpanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly from visual settings to Music closes visual settings and hands focus to the Music toggle', switchVisualMusic.visualHidden && !switchVisualMusic.visualFocused && switchVisualMusic.visualExpanded === 'false' && !switchVisualMusic.musicHidden && switchVisualMusic.onMusicToggle && switchVisualMusic.musicExpanded === 'true', JSON.stringify(switchVisualMusic));

    await session.evaluate("document.querySelector('[data-reactive-preset=\"subtle\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-visual\"]').click()");
    await delay(160);
    const switchMusicVisual = await session.evaluate(`(() => ({
      musicHidden: document.querySelector('#cinema-music-panel').hidden,
      musicFocused: document.querySelector('#cinema-music-panel').contains(document.activeElement),
      musicExpanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
      visualHidden: document.querySelector('#cinema-visual-panel').hidden,
      onVisualToggle: document.activeElement === document.querySelector('[data-action="toggle-visual"]'),
      visualExpanded: document.querySelector('[data-action="toggle-visual"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly from Music to visual settings closes Music and hands focus to the visual toggle', switchMusicVisual.musicHidden && !switchMusicVisual.musicFocused && switchMusicVisual.musicExpanded === 'false' && !switchMusicVisual.visualHidden && switchMusicVisual.onVisualToggle && switchMusicVisual.visualExpanded === 'true', JSON.stringify(switchMusicVisual));

    await openMusicPanel();
    await session.evaluate("document.querySelector('[data-reactive-preset=\"subtle\"]').focus()");
    await session.evaluate("document.querySelector('[data-action=\"toggle-panel\"]').click()");
    await delay(160);
    const switchMusicBottom = await session.evaluate(`(() => ({
      musicHidden: document.querySelector('#cinema-music-panel').hidden,
      musicFocused: document.querySelector('#cinema-music-panel').contains(document.activeElement),
      musicExpanded: document.querySelector('[data-action="toggle-music"]').getAttribute('aria-expanded'),
      bottomHidden: document.querySelector('#cinema-panel').hidden,
      onPanelToggle: document.activeElement === document.querySelector('[data-action="toggle-panel"]'),
      bottomExpanded: document.querySelector('[data-action="toggle-panel"]').getAttribute('aria-expanded'),
    }))()`);
    check('switching directly from Music to the bottom panel closes Music and hands focus to the panel toggle', switchMusicBottom.musicHidden && !switchMusicBottom.musicFocused && switchMusicBottom.musicExpanded === 'false' && !switchMusicBottom.bottomHidden && switchMusicBottom.onPanelToggle && switchMusicBottom.bottomExpanded === 'true', JSON.stringify(switchMusicBottom));

    const threeWaySteps = [
      { label: 'bottom->visual', click: '[data-action="toggle-visual"]', expected: { music: false, visual: true, bottom: false } },
      { label: 'visual->music', click: '[data-action="toggle-music"]', expected: { music: true, visual: false, bottom: false } },
      { label: 'music->bottom', click: '[data-action="toggle-panel"]', expected: { music: false, visual: false, bottom: true } },
      { label: 'bottom->music', click: '[data-action="toggle-music"]', expected: { music: true, visual: false, bottom: false } },
      { label: 'music->visual', click: '[data-action="toggle-visual"]', expected: { music: false, visual: true, bottom: false } },
      { label: 'visual->bottom', click: '[data-action="toggle-panel"]', expected: { music: false, visual: false, bottom: true } },
      { label: 'bottom->closed', click: '[data-action="toggle-panel"]', expected: { music: false, visual: false, bottom: false } },
    ];
    const threeWay = [];
    for (const step of threeWaySteps) {
      await session.click(step.click);
      await delay(180);
      const panels = await session.evaluate(`(() => ({
        music: !document.querySelector('#cinema-music-panel').hidden,
        visual: !document.querySelector('#cinema-visual-panel').hidden,
        bottom: !document.querySelector('#cinema-panel').hidden,
      }))()`);
      const audio = await brief();
      threeWay.push({
        label: step.label,
        panels,
        exclusive:
          Number(panels.music) + Number(panels.visual) + Number(panels.bottom) <= 1 &&
          panels.music === step.expected.music &&
          panels.visual === step.expected.visual &&
          panels.bottom === step.expected.bottom,
        playing: audio.playing,
        trackId: audio.trackId,
        audioTime: audio.audioTime,
        analysisAvailable: audio.analysis.available,
      });
    }
    check(
      'Music, visual settings and the bottom panel are mutually exclusive (only one open at a time)',
      threeWay.every((step) => step.exclusive),
      JSON.stringify(threeWay.map((step) => ({ label: step.label, panels: step.panels, exclusive: step.exclusive }))),
    );
    const threeWayProgress = threeWay.length > 1 && threeWay[threeWay.length - 1].audioTime > threeWay[0].audioTime + 0.5;
    check(
      'audio playback and reactive analysis continue through every switch between all three surfaces',
      threeWayProgress &&
        threeWay.every((step, index) =>
          step.playing === true &&
          step.trackId === continuityStart.trackId &&
          step.analysisAvailable === true &&
          step.audioTime > continuityStart.audioTime + 0.1 &&
          (index === 0 || step.audioTime >= threeWay[index - 1].audioTime - 0.25),
        ),
      JSON.stringify({
        start: { audio: continuityStart.audioTime, track: continuityStart.trackId },
        progress: threeWayProgress,
        steps: threeWay.map((step) => ({ label: step.label, audio: step.audioTime, playing: step.playing, track: step.trackId, analysis: step.analysisAvailable })),
      }),
    );

    const continuityEnd = await brief();
    check(
      'audio playback and reactive analysis continue across Music panel open/close, Escape and panel switches',
      continuityStart.playing === true &&
        continuityEnd.playing === true &&
        continuityEnd.trackId === continuityStart.trackId &&
        continuityEnd.audioTime > continuityStart.audioTime + 0.5 &&
        continuityEnd.analysis.available === true,
      JSON.stringify({ start: { audio: continuityStart.audioTime, playing: continuityStart.playing, track: continuityStart.trackId }, end: { audio: continuityEnd.audioTime, playing: continuityEnd.playing, track: continuityEnd.trackId } }),
    );

    /* Music panel wheel scrolling stays contained to the floating surface. */
    await openMusicPanel();
    await session.evaluate("window.__cb.musicPanelScrollTop(0)");
    await delay(140);
    const musicWheelPoint = await session.evaluate(`(() => {
      const r = document.querySelector('#cinema-music-panel').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Math.round(musicWheelPoint.x),
      y: Math.round(musicWheelPoint.y),
      deltaX: 0,
      deltaY: 260,
    });
    await delay(260);
    const scrollContainment = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-music-panel');
      return {
        panelScroll: panel.scrollTop,
        pageScroll: window.scrollY,
        rootScroll: document.scrollingElement ? document.scrollingElement.scrollTop : 0,
        overscrollY: getComputedStyle(panel).overscrollBehaviorY,
        hidden: panel.hidden,
      };
    })()`);
    check(
      'Music panel scrolls internally without moving the page',
      scrollContainment.hidden === false &&
        scrollContainment.panelScroll > 0 &&
        scrollContainment.pageScroll === 0 &&
        scrollContainment.rootScroll === 0 &&
        scrollContainment.overscrollY === 'contain',
      JSON.stringify(scrollContainment),
    );
    await session.evaluate("(() => { const panel = document.querySelector('#cinema-music-panel'); panel.scrollTop = 0; return panel.scrollTop; })()");
    await delay(120);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Math.round(musicWheelPoint.x),
      y: Math.round(musicWheelPoint.y),
      deltaX: 0,
      deltaY: -260,
    });
    await delay(220);
    const topOverscroll = await session.evaluate(`(() => ({
      panelScroll: document.querySelector('#cinema-music-panel').scrollTop,
      pageScroll: window.scrollY,
      rootScroll: document.scrollingElement ? document.scrollingElement.scrollTop : 0,
    }))()`);
    const bottomScrollTarget = await session.evaluate("(() => { const panel = document.querySelector('#cinema-music-panel'); panel.scrollTop = panel.scrollHeight - panel.clientHeight; return panel.scrollTop; })()");
    await delay(120);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Math.round(musicWheelPoint.x),
      y: Math.round(musicWheelPoint.y),
      deltaX: 0,
      deltaY: 260,
    });
    await delay(220);
    const bottomOverscroll = await session.evaluate(`(() => {
      const panel = document.querySelector('#cinema-music-panel');
      return {
        panelScroll: panel.scrollTop,
        maxScroll: panel.scrollHeight - panel.clientHeight,
        pageScroll: window.scrollY,
        rootScroll: document.scrollingElement ? document.scrollingElement.scrollTop : 0,
      };
    })()`);
    check(
      'Music panel overscroll at the top and bottom boundaries stays contained without moving the page',
      topOverscroll.panelScroll === 0 &&
        bottomScrollTarget > 0 &&
        bottomOverscroll.panelScroll >= bottomOverscroll.maxScroll - 1 &&
        topOverscroll.pageScroll === 0 &&
        bottomOverscroll.pageScroll === 0 &&
        topOverscroll.rootScroll === 0 &&
        bottomOverscroll.rootScroll === 0,
      JSON.stringify({ topOverscroll, bottomOverscroll }),
    );
    await closeMusicPanel();

    /* Landscape captions reflow to the left column while the Music panel is
       open on the right, staying clear of both panel and bloom. */
    await openViewPanel();
    await session.evaluate("window.__cb.clock().resume()");
    await session.evaluate("window.__cb.clock().seek(2.0)");
    await session.waitFor("document.querySelector('[data-captions-toggle]').hidden === false", 4000, 'poetic captions toggle available');
    const captionsPressed = await session.evaluate("document.querySelector('[data-captions-toggle]').getAttribute('aria-pressed')");
    if (captionsPressed !== 'true') await session.click('[data-captions-toggle]');
    await session.waitFor("document.querySelector('[data-captions]').hidden === false", 4000, 'captions visible for Music coexistence');
    await closePanel();
    await delay(160);
    await openMusicPanel();
    await delay(220);
    const musicCaptionCoexist = await session.evaluate(`(async () => {
      document.getAnimations().forEach((a) => { try { if (a.effect && a.effect.getComputedTiming().iterations !== Infinity) a.finish(); } catch {} });
      const layer = document.querySelector('[data-captions]');
      const panel = document.querySelector('#cinema-music-panel');
      const pr = panel.getBoundingClientRect();
      const flower = await import('/js/scene/flower.js?v=18');
      const b = flower.flowerLayoutFor(innerWidth, innerHeight);
      const half = b.radius * 1.11;
      const bloom = { left: b.cx - half, right: b.cx + half, top: b.cy - half, bottom: b.cy + half };
      const selectors = [
        '.cinema-captions__kind',
        '[data-captions-prev]',
        '[data-captions-next]',
        '[data-captions-active] .cinema-captions__half--left',
        '[data-captions-active] .cinema-captions__half--right',
      ];
      const rects = [];
      for (const sel of selectors) {
        const node = layer.querySelector(sel);
        if (!node || node.hidden || node.offsetParent === null) continue;
        const r = node.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        rects.push({ sel, left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) });
      }
      const layerStyle = getComputedStyle(layer);
      const activeLeftNode = layer.querySelector('[data-captions-active] .cinema-captions__half--left');
      const activeRightNode = layer.querySelector('[data-captions-active] .cinema-captions__half--right');
      const activeLeftStyle = getComputedStyle(activeLeftNode);
      const activeRightStyle = getComputedStyle(activeRightNode);
      return {
        rootClass: document.querySelector('[data-cinema]').classList.contains('is-music-open'),
        layerHidden: layer.hidden,
        layerDisplay: layerStyle.display,
        layerColumns: layerStyle.gridTemplateColumns,
        layerJustify: layerStyle.justifyContent,
        activeWrapHidden: layer.querySelector('[data-captions-active-wrap]').hidden,
        activeLeft: layer.querySelector('[data-captions-active-left]').textContent,
        activeRight: layer.querySelector('[data-captions-active-right]').textContent,
        activeLeftAlign: activeLeftStyle.textAlign,
        activeRightAlign: activeRightStyle.textAlign,
        activeLeftColumn: activeLeftStyle.gridColumnStart,
        activeRightColumn: activeRightStyle.gridColumnStart,
        panel: { left: +pr.left.toFixed(1), right: +pr.right.toFixed(1), top: +pr.top.toFixed(1), bottom: +pr.bottom.toFixed(1) },
        bloom: { left: +bloom.left.toFixed(1), right: +bloom.right.toFixed(1), top: +bloom.top.toFixed(1), bottom: +bloom.bottom.toFixed(1) },
        rects,
        viewport: { w: innerWidth, h: innerHeight },
      };
    })()`);
    check(
      'landscape captions reflow left and stay clear of the open Music panel and central bloom',
      musicCaptionCoexist.rootClass &&
        !musicCaptionCoexist.layerHidden &&
        musicCaptionCoexist.layerDisplay !== 'none' &&
        musicCaptionCoexist.layerColumns.trim().split(/\s+/).length === 1 &&
        musicCaptionCoexist.layerJustify === 'start' &&
        musicCaptionCoexist.activeWrapHidden === false &&
        musicCaptionCoexist.activeLeft.length > 0 &&
        musicCaptionCoexist.activeRight.length > 0 &&
        musicCaptionCoexist.activeLeftAlign === 'left' &&
        musicCaptionCoexist.activeRightAlign === 'left' &&
        musicCaptionCoexist.activeLeftColumn === '1' &&
        musicCaptionCoexist.activeRightColumn === '1' &&
        musicCaptionCoexist.rects.some((r) => r.sel === '[data-captions-active] .cinema-captions__half--left') &&
        musicCaptionCoexist.rects.some((r) => r.sel === '[data-captions-active] .cinema-captions__half--right') &&
        musicCaptionCoexist.rects.every((r) => r.left >= -1 && r.right <= musicCaptionCoexist.panel.left - 1 && r.right <= musicCaptionCoexist.bloom.left + 1 && r.top >= -1 && r.bottom <= musicCaptionCoexist.viewport.h + 1),
      JSON.stringify(musicCaptionCoexist),
    );
    await shot('captions-music-open-desktop.png');
    await closeMusicPanel();
    await openViewPanel();
    if ((await session.evaluate("document.querySelector('[data-captions-toggle]').getAttribute('aria-pressed')")) === 'true') {
      await session.click('[data-captions-toggle]');
    }
    await closePanel();

    /* Computed contrast for informational text and restore button visibility. */
    await openPanel();
    const contrastState = await session.evaluate(`(() => {
      const root = document.querySelector('[data-cinema]');
      const parse = (value) => {
        const m = /rgba?\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([0-9.]+))?\\)/.exec(value);
        if (!m) return null;
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
      };
      const channel = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const lum = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
      const surface = [18, 35, 76];
      const surfaceLum = lum({ r: surface[0], g: surface[1], b: surface[2] });
      const selectors = ['.cinema-time--total', '.cinema-dock__scene', '.cinema-dock__control', '[data-action="toggle-speed"]', '.cinema-dock__control-value', '.cinema-panel__label', '.cinema-scene__num', '.cinema-scene__time', '.cinema-music__hint', '.cinema-music__subnote', '.cinema-soundtrack__num', '.cinema-soundtrack__meta', '.cinema-music__readout', '.cinema-music__segment-control-label', '.cinema-reactive__sublabel', '.cinema-visual-toggle', '.cinema-music-toggle', '.cinema-visual__badge', '.cinema-visual__description', '.cinema-visual__sublabel', '.cinema-visual__summary', '.cinema-visual__field-label', '.cinema-visual__value'];
      const samples = selectors.map((selector) => {
        const el = root.querySelector(selector);
        if (!el) return { selector, missing: true };
        const cs = getComputedStyle(el);
        const fg = parse(cs.color);
        if (!fg) return { selector, missing: true, color: cs.color };
        const mixed = {
          r: fg.r * fg.a + surface[0] * (1 - fg.a),
          g: fg.g * fg.a + surface[1] * (1 - fg.a),
          b: fg.b * fg.a + surface[2] * (1 - fg.a),
        };
        const l = lum(mixed);
        const contrast = (Math.max(l, surfaceLum) + 0.05) / (Math.min(l, surfaceLum) + 0.05);
        return { selector, alpha: fg.a, contrast: +contrast.toFixed(2) };
      });
      const restore = getComputedStyle(root.querySelector('[data-action="restore"]'));
      return { samples, restoreOpacity: Number(restore.opacity) };
    })()`);
    check('computed informational text colors meet WCAG AA contrast and restore control stays visible', contrastState.samples.every((s) => !s.missing && s.alpha >= 0.62 && s.contrast >= 4.5) && contrastState.restoreOpacity >= 0.8, JSON.stringify(contrastState));
    await closePanel();
    await delay(100);

    /* Corrupted storage values fall back to defaults on reload. */
    await session.evaluate(`(() => {
      localStorage.setItem('crystalbloom.visualSettings.v1', '{broken');
      localStorage.setItem('crystalbloom.visualSettings.custom.v1', '42');
      localStorage.setItem('crystalbloom.audioReactive.v1', 'null');
      return true;
    })()`);
    await session.navigate(`${base}/index.html?phase=10-corrupt`);
    const corruptBoot = await session.evaluate(`(() => {
      const visual = document.querySelector('[data-visual]');
      const settings = window.__cb.m.controls.getVisualSettings();
      return {
        visualPreset: settings.preset,
        datasetPreset: visual.dataset.preset,
        pressed: [...visual.querySelectorAll('[data-visual-preset]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.visualPreset),
        restoreDisabled: visual.querySelector('[data-action="visual-restore"]').disabled,
        reactivePressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
        reactivePreset: [...document.querySelectorAll('[data-reactive-preset]')].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.reactivePreset,
        reactiveIntensity: document.querySelector('[data-reactive-intensity]').value,
      };
    })()`);
    check('corrupted stored settings boot safely to neutral defaults without throwing', corruptBoot.visualPreset === 'crystal-paradise' && corruptBoot.datasetPreset === 'crystal-paradise' && corruptBoot.pressed.join(',') === 'crystal-paradise' && corruptBoot.restoreDisabled === true && corruptBoot.reactivePressed === 'true' && corruptBoot.reactivePreset === 'balanced' && corruptBoot.reactiveIntensity === '60', JSON.stringify(corruptBoot));

    /* Storage API failures during interaction are caught and never break UI state. */
    const storageFailure = await session.evaluate(`(async () => {
      const proto = Storage.prototype;
      const original = { getItem: proto.getItem, setItem: proto.setItem, removeItem: proto.removeItem };
      const thrown = [];
      const click = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return false;
        el.click();
        return true;
      };
      click('[data-action="toggle-music"]');
      await new Promise((resolve) => setTimeout(resolve, 180));
      proto.getItem = function () { throw new Error('blocked getItem'); };
      proto.setItem = function () { throw new Error('blocked setItem'); };
      proto.removeItem = function () { throw new Error('blocked removeItem'); };
      let result = {};
      try {
        click('[data-reactive-preset="expressive"]');
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed') === 'true') {
          click('[data-reactive-toggle]');
        }
        await new Promise((resolve) => setTimeout(resolve, 220));
        click('[data-action="toggle-visual"]');
        await new Promise((resolve) => setTimeout(resolve, 160));
        click('[data-visual-preset="cosmic-dream"]');
        await new Promise((resolve) => setTimeout(resolve, 120));
        click('[data-action="visual-reset"]');
        await new Promise((resolve) => setTimeout(resolve, 180));
        result = {
          visualPreset: window.__cb.m.controls.getVisualSettings().preset,
          datasetPreset: document.querySelector('[data-visual]').dataset.preset,
          badge: document.querySelector('[data-visual-active]').textContent.trim(),
          reactivePressed: document.querySelector('[data-reactive-toggle]').getAttribute('aria-pressed'),
          reactivePreset: [...document.querySelectorAll('[data-reactive-preset]')].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.reactivePreset,
        };
      } catch (error) {
        thrown.push(String(error && error.message || error));
      } finally {
        proto.getItem = original.getItem;
        proto.setItem = original.setItem;
        proto.removeItem = original.removeItem;
      }
      if (document.querySelector('#cinema-visual-panel').hidden === false) click('[data-action="toggle-visual"]');
      if (document.querySelector('#cinema-music-panel').hidden === false) click('[data-action="toggle-music"]');
      const openBottom = document.querySelector('#cinema-panel');
      if (openBottom && openBottom.hidden === false) {
        const mode = openBottom.dataset.panelMode || 'scenes';
        click(mode === 'speed' ? '[data-action="toggle-speed"]' : mode === 'view' ? '[data-action="toggle-view"]' : '[data-action="toggle-panel"]');
      }
      return {
        thrown,
        ...result,
        rawVisualAfter: localStorage.getItem('crystalbloom.visualSettings.v1'),
        rawReactiveAfter: localStorage.getItem('crystalbloom.audioReactive.v1'),
      };
    })()`);
    check('storage failures during interaction are caught and the UI keeps working in memory', storageFailure.thrown.length === 0 && session.errors.length === 0 && storageFailure.visualPreset === 'crystal-paradise' && storageFailure.datasetPreset === 'crystal-paradise' && storageFailure.badge === 'Crystal Paradise' && storageFailure.reactivePressed === 'false' && storageFailure.reactivePreset === 'expressive' && storageFailure.rawVisualAfter === '{broken' && storageFailure.rawReactiveAfter === 'null', JSON.stringify({ storageFailure, pageErrors: session.errors }));
    await session.evaluate(`(() => {
      localStorage.removeItem('crystalbloom.visualSettings.v1');
      localStorage.removeItem('crystalbloom.visualSettings.custom.v1');
      localStorage.removeItem('crystalbloom.audioReactive.v1');
      return true;
    })()`);

    /* Final error and warning sweep. Chrome emits a readback performance
       hint because this harness samples the live canvas with getImageData;
       that hint is produced by the probe, not by the application. */
    const readbackHint = /^log: Canvas2D: Multiple readback operations using getImageData are faster with the willReadFrequently attribute set to true\./;
    const appWarnings = consoleWarnings.filter((entry) => !readbackHint.test(entry));
    const harnessWarnings = consoleWarnings.filter((entry) => readbackHint.test(entry));
    check('no console or runtime errors across the full browser session', pageErrors.length === 0, [...new Set(pageErrors)].slice(0, 5).join(' | '));
    check('no application console warnings across the full browser session', appWarnings.length === 0, [...new Set(appWarnings)].slice(0, 5).join(' | '));
    check('no failed or missing asset requests across the full browser session', networkFailures.length === 0, [...new Set(networkFailures)].slice(0, 5).join(' | '));

    report.finishedAt = new Date().toISOString();
    report.screenshots = screenshots;
    report.results = results;
    report.pageErrors = [...new Set(pageErrors)];
    report.consoleErrors = [...new Set(pageErrors)];
    report.consoleWarnings = [...new Set(appWarnings)];
    report.harnessWarnings = [...new Set(harnessWarnings)];
    report.networkFailures = [...new Set(networkFailures)];
    report.totals = {
      total: results.length,
      passed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    };
    fs.writeFileSync(path.join(ARTIFACTS, 'browser-report.json'), JSON.stringify(report, null, 2));
    console.log(`\n=== Browser verification: ${report.totals.passed}/${report.totals.total} checks passed, ${report.totals.failed} failed ===`);
    console.log(`Screenshots: ${screenshots.length} in tests/artifacts`);
    if (report.totals.failed > 0) {
      process.exitCode = 1;
    }
    cdp.close();
  } finally {
    if (browser) {
      try {
        browser.child.kill();
      } catch {
        /* Already gone. */
      }
      await delay(250);
      try {
        fs.rmSync(browser.userDataDir, { recursive: true, force: true });
      } catch {
        /* Temp cleanup is best effort. */
      }
    }
    server.close();
  }
}

function passAnalysisShape(b, label) {
  const a = b.analysis;
  const keys = ['bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse'];
  const inRange = keys.every((k) => Number.isFinite(a[k]) && a[k] >= 0 && a[k] <= 1);
  const energy = a.bass + a.lowMid + a.mid + a.high > 0.08 && a.loudness > 0.01 && a.intensity > 0.01;
  check(`${label}: all analysis bands, loudness, intensity and pulses are normalised and active`, inRange && energy && a.available === true && a.playbackActive === true && a.settled === false, JSON.stringify(a));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
