/*
 * CrystalBloom M12-A preset performance benchmark.
 *
 * Measures sustained frame cadence for every visual preset (plus two isolation
 * configs that attribute cost to canvas colour filters vs particle/atmosphere
 * density) under identical viewport, story-time and conditions. Dependency-free:
 * Node 24 + installed Chrome/Edge over the DevTools Protocol, same pattern as
 * browser-verify.mjs.
 *
 *   node tools/perf-benchmark.mjs baseline
 *   node tools/perf-benchmark.mjs after
 *
 * Writes reports/perf-<label>.json and prints a comparison table.
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORTS = path.join(ROOT, 'reports');
const LABEL = process.argv[2] || 'run';
const MAIN_MODULE = '/js/main.js?v=32';
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* Configurations: four presets + two isolation probes. */
const CONFIGS = [
  { id: 'crystal-paradise', label: 'crystal-paradise (baseline)', kind: 'preset', preset: 'crystal-paradise' },
  { id: 'cosmic-dream', label: 'cosmic-dream', kind: 'preset', preset: 'cosmic-dream' },
  { id: 'frozen-aurora', label: 'frozen-aurora', kind: 'preset', preset: 'frozen-aurora' },
  { id: 'celestial-night', label: 'celestial-night', kind: 'preset', preset: 'celestial-night' },
  /* envFilter only ('hue-rotate(-18deg)'), no density/effect changes. */
  { id: 'filter-only', label: 'isolation: filter only', kind: 'custom', settings: { preset: 'custom', environment: { hueShift: -18 } } },
  /* 1.25x particles + 1.3x atmosphere, no filters. */
  { id: 'density-only', label: 'isolation: density only', kind: 'custom', settings: { preset: 'custom', particles: { density: 1.25 }, environment: { atmosphereDensity: 1.3 } } },
  /* cosmic-dream's full 3-function env chain, no flower filter, no density. */
  { id: 'env-chain', label: 'isolation: env chain', kind: 'custom', settings: { preset: 'custom', environment: { hueShift: -18, saturation: 1.15, brightness: 0.95 } } },
  /* cosmic-dream's 2-function flower chain only, no env filter, no density. */
  { id: 'flower-chain', label: 'isolation: flower chain', kind: 'custom', settings: { preset: 'custom', flower: { hueShift: 10, crystalClarity: 0.95 } } },
];

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const filePath = path.resolve(ROOT, `.${rel}`);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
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

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium browser found');
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(new Error(`WS: ${e.message || 'unknown'}`)));
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result);
      }
    });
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
    try { this.ws.close(); } catch { /* done */ }
  }
}

async function launchChrome(port) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-perf-'));
  const debugPort = await getFreePort();
  const child = spawn(findChrome(), [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--metrics-recording-only', '--mute-audio',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${userDataDir}`,
    '--window-size=1440,900', '--autoplay-policy=no-user-gesture-required',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  const endpoint = `http://127.0.0.1:${debugPort}`;
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`${endpoint}/json/version`);
      if (response.ok) break;
    } catch { /* starting */ }
    await delay(150);
  }
  const targetResponse = await fetch(`${endpoint}/json/new?url=${encodeURIComponent('about:blank')}`, { method: 'PUT' });
  const target = await targetResponse.json();
  return { child, target, userDataDir };
}

const MEASURE_FPS = `(ms) => new Promise((resolve) => {
  const frames = [];
  let last = performance.now();
  const start = last;
  let rafId = 0;
  function step(now) {
    frames.push(now - last);
    last = now;
    if (now - start < ms) { rafId = requestAnimationFrame(step); return; }
    cancelAnimationFrame(rafId);
    const deltas = frames.slice(1);
    const sorted = [...deltas].sort((a, b) => a - b);
    const avg = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
    resolve({
      frames: frames.length,
      seconds: +((now - start) / 1000).toFixed(2),
      fps: +(1000 / avg).toFixed(1),
      avgFrameMs: +avg.toFixed(2),
      p95FrameMs: +(sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2),
      maxFrameMs: +(sorted[sorted.length - 1] || 0).toFixed(2),
      longFrames: deltas.filter((f) => f > 34).length,
    });
  }
  rafId = requestAnimationFrame(step);
})`;

async function main() {
  fs.mkdirSync(REPORTS, { recursive: true });
  const { server, port } = await startServer();
  let browser = null;
  const report = { label: LABEL, startedAt: new Date().toISOString(), configs: {}, switching: null };
  try {
    browser = await launchChrome(port);
    const cdp = new CDP(browser.target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Performance.enable');
    const evaluate = async (expression, awaitPromise = true) => {
      const response = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise, returnByValue: true, userGesture: true,
      });
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'eval failed');
      }
      return response.result?.value;
    };
    const heapMB = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
      return +((map.JSHeapUsedSize || 0) / 1048576).toFixed(2);
    };

    /* Boot + first paint timing. */
    const bootStart = Date.now();
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await evaluate(`(async () => {
      const t0 = performance.now();
      while (!(document.documentElement.classList.contains('is-ready') &&
        document.querySelector('[data-cinema][data-ready="true"]'))) {
        await new Promise((r) => setTimeout(r, 50));
      }
      window.__m = await import('${MAIN_MODULE}');
      window.__measureFps = ${MEASURE_FPS};
      return performance.now() - t0;
    })()`);
    await delay(400);
    report.bootMs = Date.now() - bootStart;
    /* Make sure the animation loop runs and reduced motion is off. */
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await evaluate('window.__m.controls.resume(); true');

    const applyConfig = (config) => evaluate(`(() => {
      const m = window.__m;
      const settings = ${config.kind === 'preset'
        ? `m.applyVisualPreset(${JSON.stringify(config.preset)})`
        : `m.createVisualSettings(${JSON.stringify(config.settings)})`};
      m.controls.setVisualSettings(settings);
      m.controls.seek(41.5);
      return m.controls.getVisualSettings().preset;
    })()`);

    const measureSweep = async (viewportName, setup, windowMs) => {
      await setup();
      for (const config of CONFIGS) {
        await applyConfig(config);
        await delay(650); /* settle: sprite rebuilds, first filtered frames */
        const metrics = await evaluate(`window.__measureFps(${windowMs})`);
        report.configs[`${viewportName}:${config.id}`] = { ...metrics, heapMB: await heapMB() };
        console.log(`${viewportName}  ${config.label.padEnd(30)} fps=${String(metrics.fps).padStart(5)}  avg=${String(metrics.avgFrameMs).padStart(6)}ms  p95=${String(metrics.p95FrameMs).padStart(6)}ms  long=${metrics.longFrames}`);
      }
    };

    await measureSweep('desktop', async () => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
      await delay(400);
    }, 3000);

    /* Rapid preset switching stress: 10 switches, then re-measure cosmic-dream. */
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
    const heapBeforeSwitch = await heapMB();
    const ids = ['cosmic-dream', 'crystal-paradise', 'frozen-aurora', 'celestial-night'];
    const switchStart = Date.now();
    for (let i = 0; i < 10; i += 1) {
      await applyConfig({ kind: 'preset', preset: ids[i % ids.length] });
      await delay(150);
    }
    report.switching = { switches: 10, totalMs: Date.now() - switchStart, heapBeforeMB: heapBeforeSwitch };
    await applyConfig({ kind: 'preset', preset: 'cosmic-dream' });
    await delay(650);
    report.switching.afterSwap = await evaluate(`window.__measureFps(2000)`);
    report.switching.heapAfterMB = await heapMB();
    console.log(`switching stress: 10 switches in ${report.switching.totalMs}ms; cosmic-dream after stress fps=${report.switching.afterSwap.fps} (heap ${heapBeforeSwitch}->${report.switching.heapAfterMB}MB)`);

    await measureSweep('mobile', async () => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
      await delay(600);
    }, 2000);

    report.finishedAt = new Date().toISOString();
    const outFile = path.join(REPORTS, `perf-${LABEL}.json`);
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(`\nReport written to ${outFile}`);
  } finally {
    if (browser) {
      browser.child.kill();
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true }); } catch { /* tmp */ }
    }
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});