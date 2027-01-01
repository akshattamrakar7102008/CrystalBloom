/*
 * CrystalBloom M12-A engine-semantics probe.
 *
 * Compares, inside real Chromium, the M11 per-operation filter path
 * (ctx.filter = F on the blit) against the M12-A pre-baked path (F applied
 * once to the sprite, blitted unfiltered) across composite modes, global
 * alphas and scales. Prints the worst per-pixel delta per combination so the
 * exact engine semantics that must be replicated by baking are measured, not
 * guessed.
 *
 *   node tools/perf-probe.mjs
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = `<!doctype html><title>probe</title><body style="margin:0">
<canvas id="c" width="128" height="128"></canvas>
<script>
window.run = () => {
  const FILTERS = {
    frozenFlower: 'hue-rotate(34deg) contrast(1.3)',
    frozenEnv: 'hue-rotate(28deg) saturate(1.2) brightness(1.08)',
    cosmicFlower: 'hue-rotate(10deg) contrast(0.95)',
  };
  // Smooth radial glow sprite (M12-A probe v1).
  const src = document.createElement('canvas');
  src.width = 64; src.height = 64;
  const sctx = src.getContext('2d');
  const g = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(214,240,255,0.9)');
  g.addColorStop(0.4, 'rgba(120,170,255,0.45)');
  g.addColorStop(1, 'rgba(80,120,236,0)');
  sctx.fillStyle = g;
  sctx.beginPath(); sctx.arc(32, 32, 32, 0, Math.PI * 2); sctx.fill();

  // M12-A probe v2: high-frequency blossom-like sprite (hard petal edges,
  // veins, bright core) and a glow sprite, mimicking the real field artwork.
  const blossom = document.createElement('canvas');
  blossom.width = 128; blossom.height = 128;
  const blctx = blossom.getContext('2d');
  blctx.translate(64, 64);
  for (let i = 0; i < 6; i += 1) {
    blctx.save();
    blctx.rotate((i * Math.PI * 2) / 6);
    blctx.beginPath();
    blctx.moveTo(0, -8);
    blctx.bezierCurveTo(26, -30, 40, -46, 0, -58);
    blctx.bezierCurveTo(-40, -46, -26, -30, 0, -8);
    blctx.closePath();
    blctx.fillStyle = 'rgba(214,240,255,0.88)';
    blctx.fill();
    blctx.strokeStyle = 'rgba(255,255,255,0.95)';
    blctx.lineWidth = 1.4;
    blctx.stroke();
    blctx.beginPath();
    blctx.moveTo(0, -12);
    blctx.lineTo(0, -52);
    blctx.strokeStyle = 'rgba(255,255,255,0.75)';
    blctx.lineWidth = 1;
    blctx.stroke();
    blctx.restore();
  }
  const core = blctx.createRadialGradient(0, 0, 0, 0, 0, 16);
  core.addColorStop(0, 'rgba(255,250,240,1)');
  core.addColorStop(1, 'rgba(255,224,236,0)');
  blctx.fillStyle = core;
  blctx.beginPath(); blctx.arc(0, 0, 16, 0, Math.PI * 2); blctx.fill();

  const glow2 = document.createElement('canvas');
  glow2.width = 96; glow2.height = 96;
  const g2ctx = glow2.getContext('2d');
  const g2 = g2ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  g2.addColorStop(0, 'rgba(150,200,255,0.6)');
  g2.addColorStop(0.5, 'rgba(120,170,255,0.22)');
  g2.addColorStop(1, 'rgba(80,120,236,0)');
  g2ctx.fillStyle = g2;
  g2ctx.beginPath(); g2ctx.arc(48, 48, 48, 0, Math.PI * 2); g2ctx.fill();

  // Complex dst: layered gradients + speckle noise, like a real meadow frame.
  const paintDst = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.clearRect(0, 0, 128, 128);
    const sky = ctx.createLinearGradient(0, 0, 0, 128);
    sky.addColorStop(0, 'rgb(10,16,40)');
    sky.addColorStop(0.6, 'rgb(24,40,80)');
    sky.addColorStop(1, 'rgb(30,60,52)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 128, 128);
    let seed = 12345;
    for (let i = 0; i < 900; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const x = seed % 128;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const y = seed % 128;
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(x, y, 1, 1);
    }
  };

  const c = document.getElementById('c');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const out = [];

  const grab = () => ctx.getImageData(0, 0, 128, 128).data;
  const diff = (a, b) => {
    let max = 0, sum = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2]));
      if (d > max) max = d;
      sum += d; n += 1;
    }
    return { max, mean: +(sum / n).toFixed(3) };
  };

  for (const [fname, F] of Object.entries(FILTERS)) {
    for (const mode of ['source-over', 'lighter', 'screen']) {
      for (const alpha of [1, 0.5, 0.25]) {
        for (const scale of [1, 0.5, 0.25, 3]) {
          for (const rot of [0, 0.7]) {
            // Per-operation reference: draw src with filter under dst.
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.filter = 'none';
            ctx.clearRect(0, 0, 128, 128);
            ctx.fillStyle = 'rgb(20,30,60)';
            ctx.fillRect(0, 0, 128, 128);
            ctx.globalCompositeOperation = mode;
            ctx.globalAlpha = alpha;
            ctx.filter = F;
            ctx.translate(64, 64);
            ctx.rotate(rot);
            ctx.drawImage(src, -32 * scale, -32 * scale, 64 * scale, 64 * scale);
            const ref = grab();

            // Baked path: F applied once to src, blit unfiltered.
            const baked = document.createElement('canvas');
            baked.width = src.width; baked.height = src.height;
            const bctx = baked.getContext('2d');
            bctx.filter = F;
            bctx.drawImage(src, 0, 0);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.filter = 'none';
            ctx.clearRect(0, 0, 128, 128);
            ctx.fillStyle = 'rgb(20,30,60)';
            ctx.fillRect(0, 0, 128, 128);
            ctx.globalCompositeOperation = mode;
            ctx.globalAlpha = alpha;
            ctx.filter = 'none';
            ctx.translate(64, 64);
            ctx.rotate(rot);
            ctx.drawImage(baked, -32 * scale, -32 * scale, 64 * scale, 64 * scale);
            const bakedRes = diff(ref, grab());

            out.push({ filter: fname, mode, alpha, scale, rot, bake: bakedRes });
          }
        }
      }
    }
  }
  const clean = out.filter((r) => r.bake.max <= 3);
  const dirty = out.filter((r) => r.bake.max > 3);

  /* ---- v2: faithful drawBlossom reproduction over complex dst ---- */
  const blossoms = [];
  for (const [fname, F] of Object.entries(FILTERS)) {
    for (const glowScale of [1.2, 2.2]) {
      for (const blosScale of [0.35, 0.7, 1.0]) {
        for (const rot of [0, 0.15, 0.5]) {
          const drawBlossomPass = (glowImage, blosImage, filtered) => {
            paintDst();
            ctx.save();
            ctx.translate(64, 70);
            ctx.rotate(rot);
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.35;
            ctx.filter = filtered ? F : 'none';
            ctx.drawImage(glowImage, -48 * glowScale, -48 * glowScale, 96 * glowScale, 96 * glowScale);
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 0.75;
            ctx.filter = filtered ? F : 'none';
            ctx.drawImage(blosImage, -64 * blosScale, -64 * blosScale, 128 * blosScale, 128 * blosScale);
            ctx.restore();
          };
          drawBlossomPass(glow2, blossom, true);
          const ref = grab();
          // Bake both sprites once, then blit unfiltered (the M12-A path).
          const bakeOf = (image) => {
            const baked = document.createElement('canvas');
            baked.width = image.width; baked.height = image.height;
            const bctx = baked.getContext('2d');
            bctx.filter = F;
            bctx.drawImage(image, 0, 0);
            return baked;
          };
          const glowBaked = bakeOf(glow2);
          const blosBaked = bakeOf(blossom);
          drawBlossomPass(glowBaked, blosBaked, false);
          blossoms.push({ filter: fname, glowScale, blosScale, rot, ...diff(ref, grab()) });
        }
      }
    }
  }
  return { total: out.length, clean, dirty, blossoms };
};
</script></body>`;

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/' || req.url.startsWith('/probe')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE);
        return;
      }
      res.writeHead(404).end();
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
      this.ws.addEventListener('error', (e) => reject(new Error(String(e.message || e))));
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
  close() { try { this.ws.close(); } catch { /* done */ } }
}

async function main() {
  const { server, port } = await startServer();
  let child = null;
  try {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-probe-'));
    const debugPort = await getFreePort();
    child = spawn(findChrome(), [
      '--headless=new', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-background-networking',
      `--remote-debugging-port=${debugPort}`, `--user-data-dir=${userDataDir}`,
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
    const target = await (await fetch(`${endpoint}/json/new?url=${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
    const cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/probe` });
    await delay(400);
    const response = await cdp.send('Runtime.evaluate', {
      expression: 'window.run()',
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'probe failed');
    const result = response.result.value;
    const fmt = (r) => `max=${String(r.max).padStart(3)} mean=${String(r.mean).padStart(7)}`;
    console.log(`v1 single-sprite: ${result.total} combos, ${result.clean.length} clean (max<=3), ${result.dirty.length} dirty`);
    const worst = [...result.dirty].sort((a, b) => b.bake.max - a.bake.max).slice(0, 8);
    for (const row of worst) {
      console.log(
        `  DIRTY ${row.filter.padEnd(13)} ${row.mode.padEnd(12)} a=${String(row.alpha).padEnd(4)} s=${String(row.scale).padEnd(4)} rot=${row.rot}  bake: ${fmt(row.bake)}`,
      );
    }
    console.log('v2 drawBlossom reproduction (glow lighter + blossom source-over, complex dst):');
    const worstB = [...result.blossoms].sort((a, b) => b.max - a.max);
    for (const row of worstB) {
      console.log(
        `  ${row.filter.padEnd(13)} glow=${String(row.glowScale).padEnd(4)} blos=${String(row.blosScale).padEnd(5)} rot=${String(row.rot).padEnd(5)} ${fmt(row)} >3px=${row.pixelsOver3 ?? '-'}`,
      );
    }
    cdp.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* tmp */ }
  } finally {
    if (child) child.kill();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});