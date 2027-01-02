/*
 * CrystalBloom M12-A hardware recovery — live visual-settings benchmark.
 *
 * Measures the interactive settings paths on the real GPU browser:
 *   - per-preset switch cost (sync apply + frame gaps + long tasks)
 *   - slow slider sweep on environment.hueShift (changes env filter each tick)
 *   - slow slider sweep on flower.coreWarmth (neutral filter, rebuilds core)
 *   - rapid slider movement (many input events in quick succession)
 *   - multiple setting changes (mixed groups)
 *   - save / restore / reset
 *
 * Dependency-free: Node 24 + installed Edge over CDP, same harness pattern as
 * perf-benchmark.mjs. Writes reports/perf-settings-<label>.json.
 *
 *   node tools/perf-settings.mjs baseline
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
const MAIN_MODULE = '/js/main.js?v=36';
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

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-perf-settings-'));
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
    try { const response = await fetch(`${endpoint}/json/version`); if (response.ok) break; } catch { /* starting */ }
    await delay(150);
  }
  const targetResponse = await fetch(`${endpoint}/json/new?url=${encodeURIComponent('about:blank')}`, { method: 'PUT' });
  const target = await targetResponse.json();
  return { child, target, userDataDir };
}

/*
 * Page-side frame logger. Call beginLog(), perform action, endLog().
 * Records rAF frame deltas and longtask entries; returns summary stats.
 */
const INSTRUMENT = `(() => {
  const state = { frames: [], longTasks: [], last: 0, rafId: 0, active: false, observer: null };
  window.__perf = {
    begin() {
      state.frames = [];
      state.longTasks = [];
      state.active = true;
      state.last = performance.now();
      try {
        state.observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) state.longTasks.push(+entry.duration.toFixed(1));
        });
        state.observer.observe({ type: 'longtask', buffered: false });
      } catch {}
      const tick = (now) => {
        if (!state.active) return;
        state.frames.push(now - state.last);
        state.last = now;
        state.rafId = requestAnimationFrame(tick);
      };
      state.rafId = requestAnimationFrame(tick);
    },
    end() {
      state.active = false;
      cancelAnimationFrame(state.rafId);
      if (state.observer) { state.observer.disconnect(); state.observer = null; }
      const deltas = state.frames.slice(1);
      const sorted = [...deltas].sort((a, b) => a - b);
      const avg = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
      return {
        frames: deltas.length,
        fps: deltas.length ? +(1000 / avg).toFixed(1) : 0,
        avgFrameMs: +avg.toFixed(2),
        p95FrameMs: +(sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2),
        maxFrameMs: +(sorted[sorted.length - 1] || 0).toFixed(2),
        longFrames: deltas.filter((d) => d > 34).length,
        longTaskCount: state.longTasks.length,
        longTaskTotalMs: +state.longTasks.reduce((a, b) => a + b, 0).toFixed(1),
        longTaskMaxMs: state.longTasks.length ? Math.max(...state.longTasks) : 0,
      };
    },
    /* Dispatch a real DOM input event through the UI path and time it. */
    inputField(path, value) {
      const input = document.querySelector('[data-visual-field="' + path + '"]');
      if (!input) return { ok: false };
      input.value = String(value);
      const t0 = performance.now();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const dt = performance.now() - t0;
      return { ok: true, dispatchMs: +dt.toFixed(2) };
    },
    async sweep(path, values, intervalMs) {
      const input = document.querySelector('[data-visual-field="' + path + '"]');
      if (!input) return { ok: false, times: [] };
      const times = [];
      for (const v of values) {
        input.value = String(v);
        const t0 = performance.now();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        times.push(+(performance.now() - t0).toFixed(2));
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      const t0 = performance.now();
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const changeMs = +(performance.now() - t0).toFixed(2);
      return { ok: true, times, changeMs };
    },
    removeField() {
      /* Live input events without persisting: no-op unless marked. */
    },
    async timings() {
      const m = window.__m;
      const out = {};
      let t0 = performance.now();
      const saved = m.controls.saveCustomVisualSettings();
      out.saveMs = +(performance.now() - t0).toFixed(2);
      out.saved = Boolean(saved);
      t0 = performance.now();
      const restored = m.controls.restoreSavedVisualSettings();
      out.restoreMs = +(performance.now() - t0).toFixed(1);
      out.restored = Boolean(restored);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      t0 = performance.now();
      const reset = m.controls.resetVisualSettings();
      out.resetMs = +(performance.now() - t0).toFixed(1);
      out.reset = Boolean(reset);
      return out;
    },
  };
  return true;
})()`;

async function main() {
  fs.mkdirSync(REPORTS, { recursive: true });
  const { server, port } = await startServer();
  let browser = null;
  const report = { label: LABEL, startedAt: new Date().toISOString(), scenarios: {} };
  try {
    browser = await launchChrome();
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

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await evaluate(`(async () => {
      while (!(document.documentElement.classList.contains('is-ready') &&
        document.querySelector('[data-cinema][data-ready="true"]'))) {
        await new Promise((r) => setTimeout(r, 50));
      }
      window.__m = await import('${MAIN_MODULE}');
      return true;
    })()`);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900,
    });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await evaluate(`(${INSTRUMENT}); window.__m.controls.resume(); true`);
    await delay(600);

    report.gpu = await evaluate(`(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        ua: navigator.userAgent,
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
      };
    })()`);

    const setPreset = (id) => evaluate(`window.__m.controls.setVisualSettings(window.__m.applyVisualPreset(${JSON.stringify(id)})); true`);
    const settle = (ms = 800) => delay(ms);
    const runScenario = async (name, pageAction, { resetTo = null, settleMs = 800, afterMs = 900 } = {}) => {
      if (resetTo) {
        await setPreset(resetTo);
        await settle(650);
      }
      await evaluate(`window.__perf.begin(); true`);
      const actionResult = await pageAction();
      await delay(afterMs);
      const stats = await evaluate(`window.__perf.end()`);
      const heap = await heapMB();
      report.scenarios[name] = { ...stats, heapMB: heap, action: actionResult };
      console.log(
        `\n[${name}] frames=${stats.frames} fps=${stats.fps} avg=${stats.avgFrameMs}ms p95=${stats.p95FrameMs}ms ` +
        `max=${stats.maxFrameMs}ms longFrames=${stats.longFrames} longTasks=${stats.longTaskCount}` +
        `${stats.longTaskCount ? ` (max ${stats.longTaskMaxMs}ms, total ${stats.longTaskTotalMs}ms)` : ''} heap=${heap}MB`,
      );
      if (actionResult && actionResult.times) {
        const t = actionResult.times;
        const sum = t.reduce((a, b) => a + b, 0);
        console.log(`  dispatch: max=${Math.max(...t)}ms avg=${(sum / Math.max(1, t.length)).toFixed(1)}ms total=${sum.toFixed(0)}ms ticks=${t.length} change=${actionResult.changeMs}ms`);
      } else if (actionResult !== undefined) {
        console.log(`  action=${JSON.stringify(actionResult)}`);
      }
    };

    /* 1. Preset switches from crystal-paradise, one at a time. */
    for (const id of ['cosmic-dream', 'frozen-aurora', 'celestial-night', 'crystal-paradise']) {
      await setPreset('crystal-paradise');
      await settle(700);
      await evaluate(`window.__perf.begin(); true`);
      const sync = await evaluate(`(() => {
        const t0 = performance.now();
        window.__m.controls.setVisualSettings(window.__m.applyVisualPreset(${JSON.stringify(id)}));
        return +(performance.now() - t0).toFixed(1);
      })()`);
      await delay(1400);
      const stats = await evaluate(`window.__perf.end()`);
      report.scenarios[`switch:${id}`] = { ...stats, syncMs: sync, heapMB: await heapMB() };
      console.log(
        `\n[switch:${id}] sync=${sync}ms frames=${stats.frames} fps=${stats.fps} avg=${stats.avgFrameMs}ms ` +
        `p95=${stats.p95FrameMs}ms max=${stats.maxFrameMs}ms longFrames=${stats.longFrames} ` +
        `longTasks=${stats.longTaskCount}${stats.longTaskCount ? ` (max ${stats.longTaskMaxMs}ms, total ${stats.longTaskTotalMs}ms)` : ''}`,
      );
    }

    /* 2. Slow hue slider sweep from Crystal Paradise (changes env filter every tick). */
    const hueValues = Array.from({ length: 36 }, (_, i) => i * 5);
    await runScenario(
      'slider-sweep-env-hue-from-crystal-paradise',
      () => evaluate(`window.__perf.sweep('environment.hueShift', ${JSON.stringify(hueValues)}, 33)`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 700 },
    );

    /* 3. Slow sweep on coreWarmth (no colour filter; rebuilds bloom core sprites). */
    const warmValues = Array.from({ length: 30 }, (_, i) => +(0.7 + i * 0.02).toFixed(2));
    await runScenario(
      'slider-sweep-flower-coreWarmth-from-crystal-paradise',
      () => evaluate(`window.__perf.sweep('flower.coreWarmth', ${JSON.stringify(warmValues)}, 33)`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 700 },
    );

    /* 4. Slow sweep on bloom (no colour filter; multiplier only). */
    const bloomValues = Array.from({ length: 30 }, (_, i) => +(0.7 + i * 0.02).toFixed(2));
    await runScenario(
      'slider-sweep-effects-bloom-from-crystal-paradise',
      () => evaluate(`window.__perf.sweep('effects.bloom', ${JSON.stringify(bloomValues)}, 33)`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 700 },
    );

    /* 5. Rapid slider movement: 80 input events in one task. */
    await runScenario(
      'rapid-slider-hue-from-crystal-paradise',
      () => evaluate(`(() => {
        const values = Array.from({ length: 80 }, (_, i) => ((i * 7) % 181) - 90);
        const input = document.querySelector('[data-visual-field="environment.saturation"]');
        const t0 = performance.now();
        const times = [];
        for (const v of values) {
          input.value = String(1 + (Math.abs(v) / 90) * 0.5);
          const s = performance.now();
          input.dispatchEvent(new Event('input', { bubbles: true }));
          times.push(+(performance.now() - s).toFixed(2));
        }
        const totalMs = +(performance.now() - t0).toFixed(1);
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return { totalMs, max: Math.max(...times) };
      })()`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 900 },
    );

    /* 6. Multiple mixed setting changes spaced 120ms. */
    await runScenario(
      'multiple-mixed-changes-from-crystal-paradise',
      () => evaluate(`(async () => {
        const steps = [
          ['environment.hueShift', 24], ['environment.saturation', 1.2], ['environment.brightness', 1.08],
          ['flower.hueShift', 18], ['flower.glow', 1.15], ['flower.coreWarmth', 1.1],
          ['particles.density', 1.2], ['effects.bloom', 1.1], ['effects.shimmer', 1.2],
          ['effects.vignette', 1.1], ['effects.grain', 0.85],
        ];
        const times = [];
        for (const [path, value] of steps) {
          times.push(window.__perf.inputField(path, value).dispatchMs);
          await new Promise((r) => setTimeout(r, 120));
        }
        return { dispatchTimes: times, max: Math.max(...times), total: +times.reduce((a, b) => a + b, 0).toFixed(1) };
      })()`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 900 },
    );

    /* 7. Save / restore / reset. */
    await setPreset('crystal-paradise');
    await settle(650);
    await evaluate(`window.__perf.begin(); true`);
    const timings = await evaluate(`window.__perf.timings()`);
    await delay(700);
    const stats = await evaluate(`window.__perf.end()`);
    report.scenarios['save-restore-reset'] = { ...stats, timings, heapMB: await heapMB() };
    console.log(`\n[save-restore-reset] ${JSON.stringify(timings)} longTasks=${stats.longTaskCount} maxTask=${stats.longTaskMaxMs}ms maxFrame=${stats.maxFrameMs}ms`);

    /* 8. Mobile rapid hue sweep (touch-like). */
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844,
    });
    await delay(600);
    await runScenario(
      'slider-sweep-env-hue-from-crystal-paradise-mobile',
      () => evaluate(`window.__perf.sweep('environment.hueShift', ${JSON.stringify(hueValues)}, 33)`),
      { resetTo: 'crystal-paradise', settleMs: 800, afterMs: 700 },
    );

    report.finishedAt = new Date().toISOString();
    const outFile = path.join(REPORTS, `perf-settings-${LABEL}.json`);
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
