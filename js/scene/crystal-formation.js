import { clamp, createRng, lerp } from '../core/random.js?v=9';
import { SHARDS } from './crystal-shards.js?v=14';
import { flowerLayoutFor } from './flower.js?v=18';
import { COLORS, rgba, warmRgb } from './palette.js?v=10';
import { dotSprite, flareSprite, glowSprite, starSprite } from './sprites.js?v=12';
import { getBakeFilters, gradeRgba, isSceneBakeEnabled } from './sprite-bake.js?v=3';

const TAU = Math.PI * 2;
const START = SHARDS.formationStart;

/*
 * Milestone 7 — crystal formation & ground cracking.
 *
 * Begins at the Milestone 6 hand-off (`SHARDS.formationStart`): the two floating
 * crystal clusters draw together, the companion is absorbed, and a controlled
 * luminous pulse releases a radial spray of shards and flakes. From that pulse
 * a web of geometric cracks races outward across a dark, reflective
 * crystalline ground while the approved crystal flower blooms from the merged
 * heart. Once settled the static ground/cracks are cached and only the soft
 * travelling light, motes and the flower itself stay in motion.
 */
export const FORMATION = Object.freeze({
  start: START,
  approachStart: START,
  convergeAt: START + 2.15,
  pulseAt: START + 2.28,
  crackStart: START + 2.3,
  crackEnd: START + 4.65,
  groundStart: START + 2.32,
  groundEnd: START + 3.67,
  bloomStart: START + 2.45,
  bloomEnd: START + 4.7,
  budEnd: START + 4.25,
  settleAt: START + 5.1,
});

/* Fixed animation time used for the reduced-motion finished still. */
const STILL_TIME = FORMATION.settleAt + 1.8;

/* Vertical compression of the reflective ground plane relative to the screen. */
const GROUND_SQUASH = 0.76;
const GROUND_FADE_START = 1.45;

/*
 * The live bright web fades toward the same quiet seam tones as the cached
 * settled web and hands over to it at this blend point, before the ripple and
 * glints take over.
 */
const SETTLE_SWITCH = 0.62;
const SETTLE_BRIGHT_AT_SWITCH = 0.33;

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOutCubic(value) {
  const x = clamp(value, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(value) {
  const x = clamp(value, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function pulseEnvelope(t) {
  const since = t - FORMATION.pulseAt;
  if (since < -0.1 || since > 2.8) return 0;
  const attack = smoothstep(-0.1, 0.02, since);
  const decay = Math.exp(-Math.max(0, since) * 2.4);
  return attack * decay;
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(w));
  canvas.height = Math.max(2, Math.round(h));
  return canvas;
}

export function createCrystalFormation(shards) {
  let width = 0;
  let height = 0;
  let dpr = 1;
  let quality = null;
  let areaFactor = 1;
  /* M11-B: derived visual settings; neutral at glow 1, warmth 1. */
  let visualGlow = 1;
  let visualWarmth = 1;

  function setVisualParams(params) {
    const nextGlow = params.flower.glow;
    const nextWarmth = params.flower.coreWarmth;
    const changed = nextGlow !== visualGlow || nextWarmth !== visualWarmth;
    visualGlow = nextGlow;
    visualWarmth = nextWarmth;
    return changed;
  }

  let cx = 0;
  let cy = 0;
  let radius = 1;
  let horizon = 0;
  let unit = 1;
  let originX = 0;
  let originY = 0;

  /* Cached reflective ground and settled crack layer. */
  let groundCanvas = null;
  let groundCrackedCanvas = null;
  let groundTop = 0;
  let groundScale = 1;

  /* Deterministic crack network. */
  let cracks = [];
  let crackPaths = [];
  let crackAllPath = null;
  let crackTips = [];
  let crackMaxDist = 1;

  /* Effects. */
  let spokes = [];
  let streaks = [];
  let flakes = [];
  let burst = [];
  let ambient = [];
  let sweep = [];

  const bezierScratch = { x: 0, y: 0 };
  const tipScreen = { x: 0, y: 0 };
  const growthGlints = [];
  let bloomVeilGradient = null;
  /* M12-A: active colour filter for the current draw pass (flower grade). */
  let activeBake = '';

  function graded(rgb, alpha) {
    return activeBake ? gradeRgba(activeBake, rgb, alpha) : rgba(rgb, alpha);
  }

  /* ------------------------------------------------------------------ */
  /*  Construction                                                       */
  /* ------------------------------------------------------------------ */

  function resize(nextWidth, nextHeight, nextDpr, nextQuality) {
    width = Math.max(1, Math.round(nextWidth));
    height = Math.max(1, Math.round(nextHeight));
    dpr = Math.max(1, nextDpr || 1);
    quality = nextQuality || null;
    areaFactor = quality?.areaFactor ?? 1;

    const layout = flowerLayoutFor(width, height);
    cx = layout.cx;
    cy = layout.cy;
    radius = Math.max(1, layout.radius);
    horizon = layout.horizon;
    unit = clamp(radius / 237.2, 0.64, 1.32);

    /* Cracks open just below the bloom heart, across the ground plane. */
    originX = cx;
    originY = cy + radius * 0.64;
    bloomVeilGradient = null;

    buildCracks();
    buildGround();
    buildSpokes();
    buildStreaks();
    buildFlakes();
    buildBurst();
    buildAmbient();
    buildSweep();
  }

  /* ------------------------------ Ground ---------------------------- */

  function paintGroundBase(g) {
    const regionH = height - groundTop;
    const base = g.createLinearGradient(0, groundTop, 0, height);
    base.addColorStop(0, 'rgba(4, 9, 24, 0)');
    base.addColorStop(0.12, 'rgba(5, 11, 28, 0.26)');
    base.addColorStop(0.28, 'rgba(5, 12, 32, 0.62)');
    base.addColorStop(0.44, 'rgba(5, 12, 32, 0.88)');
    base.addColorStop(0.8, 'rgba(4, 10, 26, 0.94)');
    base.addColorStop(1, 'rgba(3, 7, 18, 0.97)');
    g.fillStyle = base;
    g.fillRect(0, groundTop, width, regionH);

    /* Cool pool of reflected light beneath the bloom. */
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.translate(cx, cy + radius * 0.62);
    g.scale(1, 0.42);
    const pr = radius * 2.5;
    const pool = g.createRadialGradient(0, 0, 0, 0, 0, pr);
    pool.addColorStop(0, rgba([124, 172, 255], 0.11));
    pool.addColorStop(0.32, rgba([84, 122, 235], 0.058));
    pool.addColorStop(0.68, rgba([64, 86, 204], 0.02));
    pool.addColorStop(1, rgba([50, 70, 180], 0));
    g.fillStyle = pool;
    g.beginPath();
    g.arc(0, 0, pr, 0, TAU);
    g.fill();
    g.restore();
  }

  function paintGroundFacets(g) {
    const rng = createRng(0x7a1c0de);
    const cols = Math.max(10, Math.round(16 * Math.sqrt(areaFactor)));
    const rows = Math.max(7, Math.round(12 * Math.sqrt(areaFactor)));
    const x0 = -48;
    const x1 = width + 48;
    const y0 = groundTop - 12;
    const y1 = height + 36;
    const spanX = x1 - x0;
    const spanY = y1 - y0;
    const cellX = spanX / cols;
    const cellY = spanY / rows;

    const nodes = [];
    for (let r = 0; r <= rows; r += 1) {
      const fy = r / rows;
      const baseY = y0 + spanY * Math.pow(fy, 1.52);
      const row = [];
      for (let c = 0; c <= cols; c += 1) {
        const fx = c / cols;
        const jx =
          c === 0 || c === cols ? 0 : (rng() - 0.5) * 0.56 * cellX;
        const jy =
          r === 0 || r === rows
            ? 0
            : (rng() - 0.5) * 0.34 * cellY * (0.45 + fy);
        row.push({
          x: x0 + spanX * fx + jx,
          y: clamp(baseY + jy, y0, y1),
        });
      }
      nodes.push(row);
    }

    const palette = [
      [10, 22, 58],
      [14, 30, 74],
      [24, 50, 112],
      [68, 118, 214],
      [96, 150, 255],
      [168, 148, 255],
      [48, 86, 170],
    ];
    const weights = [0.24, 0.2, 0.16, 0.12, 0.1, 0.06, 0.12];
    const pickTint = () => {
      let roll = rng();
      for (let i = 0; i < palette.length; i += 1) {
        roll -= weights[i];
        if (roll <= 0) return palette[i];
      }
      return palette[0];
    };

    const paintTriangle = (a, b, c) => {
      const mx = (a.x + b.x + c.x) / 3;
      const my = (a.y + b.y + c.y) / 3;
      const depth = clamp((my - groundTop) / Math.max(1, height - groundTop), 0, 1);
      const tint = pickTint();
      const cool = colorIsBright(tint);
      const alpha = cool
        ? (0.028 + rng() * 0.045) * (0.6 + 0.7 * depth)
        : 0.05 + rng() * 0.1;

      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.lineTo(c.x, c.y);
      g.closePath();
      g.fillStyle = rgba(tint, alpha);
      g.fill();

      const edgeAlpha = cool ? 0.06 + rng() * 0.07 : 0.022 + rng() * 0.04;
      g.strokeStyle = rgba([150, 198, 255], edgeAlpha * (0.55 + 0.65 * depth));
      g.lineWidth = 0.55 + rng() * 0.35;
      g.stroke();

      /* Occasional soft reflection glint on the ice facets. */
      if (rng() < 0.03) {
        const s = (12 + rng() * 20) * unit;
        g.save();
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 0.28 + rng() * 0.22;
        g.drawImage(starSprite(rng() < 0.7 ? 'ice' : 'white'), mx - s / 2, my - s / 2, s, s);
        g.restore();
      }
    };

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const p00 = nodes[r][c];
        const p10 = nodes[r][c + 1];
        const p01 = nodes[r + 1][c];
        const p11 = nodes[r + 1][c + 1];
        if (rng() < 0.5) {
          paintTriangle(p00, p10, p11);
          paintTriangle(p00, p11, p01);
        } else {
          paintTriangle(p00, p10, p01);
          paintTriangle(p10, p11, p01);
        }
      }
    }

    /* A few bright glints caught on facet corners. */
    const glintCount = Math.max(6, Math.round(10 * areaFactor));
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < glintCount; i += 1) {
      const r = 1 + Math.floor(rng() * (rows - 1));
      const c = Math.floor(rng() * (cols + 1));
      const p = nodes[r][c];
      const fy = clamp((p.y - groundTop) / Math.max(1, height - groundTop), 0, 1);
      const s = (10 + rng() * 16) * unit * (0.65 + fy * 0.5);
      g.globalAlpha = (0.18 + rng() * 0.22) * smoothstep(0.18, 0.5, fy);
      g.drawImage(dotSprite(rng() < 0.6 ? 'ice' : 'cyan'), p.x - s / 2, p.y - s / 2, s, s);
    }
    g.restore();
  }

  function colorIsBright(tint) {
    return tint[2] > 120 || tint[1] > 96;
  }

  function maskGroundEdges(g) {
    const regionH = height - groundTop;
    g.globalCompositeOperation = 'destination-in';
    const vm = g.createLinearGradient(0, groundTop, 0, height);
    vm.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vm.addColorStop(0.14, 'rgba(0, 0, 0, 0.45)');
    vm.addColorStop(0.34, 'rgba(0, 0, 0, 0.95)');
    vm.addColorStop(1, 'rgba(0, 0, 0, 1)');
    g.fillStyle = vm;
    g.fillRect(0, groundTop, width, regionH);

    const hm = g.createLinearGradient(0, 0, width, 0);
    hm.addColorStop(0, 'rgba(0, 0, 0, 0.68)');
    hm.addColorStop(0.07, 'rgba(0, 0, 0, 0.96)');
    hm.addColorStop(0.93, 'rgba(0, 0, 0, 0.96)');
    hm.addColorStop(1, 'rgba(0, 0, 0, 0.68)');
    g.fillStyle = hm;
    g.fillRect(0, groundTop, width, regionH);
    g.globalCompositeOperation = 'source-over';
  }

  function buildGround() {
    const top = Math.max(0, Math.floor(cy - radius * GROUND_FADE_START));
    groundTop = Math.min(top, Math.max(0, height - 2));
    const regionH = Math.max(1, height - groundTop);
    groundScale = Math.min(
      dpr,
      1.35,
      Math.sqrt(4_600_000 / Math.max(1, width * regionH)),
    );
    groundCanvas = makeCanvas(width * groundScale, regionH * groundScale);
    const g = groundCanvas.getContext('2d');
    if (!g) {
      groundCanvas = null;
      return;
    }
    g.setTransform(
      groundScale,
      0,
      0,
      groundScale,
      0,
      -groundTop * groundScale,
    );
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.lineJoin = 'round';

    paintGroundBase(g);
    paintGroundFacets(g);
    maskGroundEdges(g);
    buildSettledLayers();
  }

  function paintSettledSeams(g) {
    g.strokeStyle = rgba(COLORS.blue, 0.06);
    g.lineWidth = 3.3 * unit;
    g.stroke(crackAllPath);
    g.strokeStyle = rgba(COLORS.cyan, 0.055);
    g.lineWidth = 1.5 * unit;
    g.stroke(crackAllPath);
    g.strokeStyle = rgba(COLORS.ice, 0.25);
    g.lineWidth = Math.max(0.72, 0.86 * unit);
    g.stroke(crackAllPath);
    g.strokeStyle = rgba(COLORS.white, 0.08);
    g.lineWidth = Math.max(0.45, 0.4 * unit);
    g.stroke(crackPaths[0]);
  }

  /*
   * The settled seams are static, so they are painted once over a copy of the
   * cached ground for the steady settled state, leaving only the travelling
   * ripple and glints to be drawn per frame.
   */
  function buildSettledLayers() {
    groundCrackedCanvas = null;
    if (!groundCanvas || !crackAllPath || !crackPaths.length) return;

    groundCrackedCanvas = makeCanvas(width * groundScale, height * groundScale);
    const cg = groundCrackedCanvas.getContext('2d');
    if (!cg) {
      groundCrackedCanvas = null;
      return;
    }
    cg.setTransform(groundScale, 0, 0, groundScale, 0, 0);
    cg.imageSmoothingEnabled = true;
    cg.imageSmoothingQuality = 'high';
    cg.drawImage(groundCanvas, 0, groundTop, width, height - groundTop);
    cg.lineCap = 'round';
    cg.lineJoin = 'round';
    cg.globalCompositeOperation = 'lighter';
    paintSettledSeams(cg);
    cg.globalCompositeOperation = 'source-over';
  }

  /* ------------------------------ Cracks ---------------------------- */

  /*
   * The cracked ground is a real Voronoi tessellation of jittered sites
   * (denser around the bloom heart, coarser toward the frame edges), clipped
   * to a generous off-screen margin. Each shared cell edge becomes one crack
   * segment revealed by an expanding distance wavefront from the heart.
   */
  function buildCracks() {
    cracks = [];
    crackTips = [];
    const rng = createRng(0x0c7ac45);

    const pad = Math.max(64, radius * 0.5);
    const gx0 = -pad;
    const gy0 = -pad;
    const gx1 = width + pad;
    const gy1 = height + pad;

    /* Jittered grid of sites covering the whole frame plus margin. */
    const sites = [];
    const step = clamp(Math.min(width, height) * 0.145, 44, 126);
    const cols = Math.max(5, Math.ceil((gx1 - gx0) / step));
    const rows = Math.max(5, Math.ceil((gy1 - gy0) / step));
    const cellW = (gx1 - gx0) / cols;
    const cellH = (gy1 - gy0) / rows;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        sites.push({
          x: gx0 + (c + 0.5) * cellW + (rng() - 0.5) * cellW * 0.74,
          y: gy0 + (r + 0.5) * cellH + (rng() - 0.5) * cellH * 0.74,
        });
      }
    }

    /* Extra facets gather around the heart so cells are finer near the bloom. */
    const density = Math.sqrt(areaFactor) * clamp(radius / 237.2, 0.72, 1.25);
    const extra = clamp(Math.round(18 * density), 9, 28);
    for (let i = 0; i < extra; i += 1) {
      const a = rng() * TAU;
      const rr = (0.22 + Math.sqrt(rng()) * 1.05) * radius;
      sites.push({
        x: originX + Math.cos(a) * rr,
        y: originY + Math.sin(a) * rr * GROUND_SQUASH,
      });
    }

    const bx0 = gx0 - pad;
    const by0 = gy0 - pad;
    const bx1 = gx1 + pad;
    const by1 = gy1 + pad;

    const clipCell = (index) => {
      const sx = sites[index].x;
      const sy = sites[index].y;
      let poly = [
        { x: bx0, y: by0 },
        { x: bx1, y: by0 },
        { x: bx1, y: by1 },
        { x: bx0, y: by1 },
      ];
      for (let j = 0; j < sites.length && poly.length >= 3; j += 1) {
        if (j === index) continue;
        const s = sites[j];
        let nx = s.x - sx;
        let ny = s.y - sy;
        const len = Math.hypot(nx, ny);
        if (len < 1e-4) continue;
        nx /= len;
        ny /= len;
        const c = ((s.x + sx) * 0.5) * nx + ((s.y + sy) * 0.5) * ny;
        const out = [];
        for (let k = 0; k < poly.length; k += 1) {
          const a = poly[k];
          const b = poly[(k + 1) % poly.length];
          const da = a.x * nx + a.y * ny - c;
          const db = b.x * nx + b.y * ny - c;
          if (da <= 1e-7) out.push(a);
          if ((da < -1e-7 && db > 1e-7) || (da > 1e-7 && db < -1e-7)) {
            const t = da / (da - db);
            out.push({
              x: a.x + (b.x - a.x) * t,
              y: a.y + (b.y - a.y) * t,
            });
          }
        }
        poly = out;
      }
      return poly;
    };

    const seen = new Set();
    const vertexGlints = new Map();
    const distAt = (x, y) =>
      Math.hypot((x - originX) / radius, (y - originY) / (radius * GROUND_SQUASH));
    const onBoxEdge = (p) =>
      Math.abs(p.x - bx0) < 0.6 ||
      Math.abs(p.x - bx1) < 0.6 ||
      Math.abs(p.y - by0) < 0.6 ||
      Math.abs(p.y - by1) < 0.6;

    for (let i = 0; i < sites.length; i += 1) {
      const poly = clipCell(i);
      if (poly.length < 3) continue;
      for (let k = 0; k < poly.length; k += 1) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 3.5) continue;
        if (onBoxEdge(a) && onBoxEdge(b)) continue;

        /* Deduplicate edges shared by neighbouring cells. */
        const ka = `${Math.round(a.x * 2)},${Math.round(a.y * 2)}`;
        const kb = `${Math.round(b.x * 2)},${Math.round(b.y * 2)}`;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const da = distAt(a.x, a.y);
        const db = distAt(b.x, b.y);
        const nearFirst = da <= db;
        const sx1 = nearFirst ? a.x : b.x;
        const sy1 = nearFirst ? a.y : b.y;
        const sx2 = nearFirst ? b.x : a.x;
        const sy2 = nearFirst ? b.y : a.y;
        const distStart = Math.min(da, db);
        const distEnd = Math.max(da, db);
        const depth = distStart < 0.82 ? 0 : distStart < 1.72 ? 1 : 2;
        cracks.push({
          sx1,
          sy1,
          sx2,
          sy2,
          distStart,
          distEnd,
          depth,
          phase: rng() * TAU,
          speed: 0.72 + rng() * 1.05,
        });

        for (const p of [a, b]) {
          const pk = `${Math.round(p.x / 3)},${Math.round(p.y / 3)}`;
          if (!vertexGlints.has(pk)) {
            const d = distAt(p.x, p.y);
            if (d > 0.55 && d < 3.6) {
              vertexGlints.set(pk, {
                sx: p.x,
                sy: p.y,
                dist: d,
                phase: rng() * TAU,
                rate: 0.85 + rng() * 0.8,
              });
            }
          }
        }
      }
    }

    crackPaths = [new Path2D(), new Path2D(), new Path2D()];
    crackAllPath = new Path2D();
    let maxDist = 0.001;
    for (let i = 0; i < cracks.length; i += 1) {
      const c = cracks[i];
      const path = crackPaths[c.depth];
      path.moveTo(c.sx1, c.sy1);
      path.lineTo(c.sx2, c.sy2);
      crackAllPath.moveTo(c.sx1, c.sy1);
      crackAllPath.lineTo(c.sx2, c.sy2);
      if (c.distEnd > maxDist) maxDist = c.distEnd;
    }
    crackMaxDist = maxDist;
    crackTips = Array.from(vertexGlints.values());
    if (crackTips.length > 56) {
      crackTips.sort((p, q) => p.phase - q.phase);
      crackTips.length = 56;
    }
  }

  /* ------------------------------ Effects --------------------------- */

  function buildSpokes() {
    const rng = createRng(0x5f0ce5);
    const count = clamp(Math.round(19 * Math.sqrt(areaFactor)), 12, 25);
    spokes = [];
    for (let i = 0; i < count; i += 1) {
      const strong = i % 3 === 0;
      spokes.push({
        strong,
        angle: (i / count) * TAU + (rng() - 0.5) * 0.3,
        len: strong ? 0.95 + rng() * 0.36 : 0.45 + rng() * 0.42,
        start: rng() * 0.55,
        width: strong ? 0.85 + rng() * 0.35 : 0.45 + rng() * 0.32,
        delay: rng() * 0.09,
        drift: (rng() - 0.5) * 0.55,
        alpha: strong ? 0.66 : 0.3 + rng() * 0.18,
        tint: rng() < 0.55 ? 'white' : rng() < 0.72 ? 'ice' : 'warm',
      });
    }
  }

  function buildStreaks() {
    const rng = createRng(0x57ea45);
    const count = clamp(Math.round(15 * Math.sqrt(areaFactor)), 9, 19);
    streaks = [];
    for (let i = 0; i < count; i += 1) {
      const roll = rng();
      streaks.push({
        angle: (i / count) * TAU + rng() * 0.5,
        phase: rng(),
        speed: 0.34 + rng() * 0.18,
        start: 1.3 + rng() * 0.95,
        curl: (rng() - 0.5) * 1.3,
        tint: roll < 0.45 ? 'white' : roll < 0.8 ? 'ice' : 'cyan',
      });
    }
  }

  /* Tiny six-armed frost flakes that crown the pulse and melting bloom. */
  function buildFlakes() {
    const rng = createRng(0x5a0f1a4);
    const count = clamp(Math.round(28 * Math.sqrt(areaFactor)), 16, 38);
    flakes = [];
    for (let i = 0; i < count; i += 1) {
      flakes.push({
        angle: rng() * TAU,
        orbit: radius * (0.3 + Math.pow(rng(), 0.72) * 1.0),
        yScale: 0.58 + rng() * 0.46,
        size: (4.4 + rng() * 7.2) * unit,
        delay: rng() * 0.46,
        life: 0.92 + rng() * 0.82,
        drift: (rng() - 0.5) * 0.55,
        spin: (rng() - 0.5) * 1.4,
        phase: rng() * TAU,
        arms: rng() < 0.74 ? 6 : 4,
        tint: rng() < 0.6 ? 'white' : 'ice',
      });
    }
  }

  function buildBurst() {
    const rng = createRng(0xb0057);
    const count = clamp(Math.round(102 * Math.sqrt(areaFactor)), 48, 126);
    burst = [];
    for (let i = 0; i < count; i += 1) {
      const roll = rng();
      const kind =
        roll < 0.42
          ? 'shard'
          : roll < 0.7
            ? 'dot'
            : roll < 0.88
              ? 'star'
              : 'flare';
      const tint =
        kind === 'shard'
          ? rng() < 0.5
            ? 'ice'
            : 'white'
          : ['white', 'ice', 'ice', 'cyan', 'lavender'][Math.floor(rng() * 5)];
      burst.push({
        kind,
        tint,
        angle: (i / count) * TAU + (rng() - 0.5) * 0.55,
        reach: radius * (0.85 + rng() * 2.15),
        delay: rng() * 0.08,
        life: 0.62 + rng() * 1.0,
        size:
          (kind === 'shard'
            ? 7 + rng() * 11
            : kind === 'flare'
              ? 14 + rng() * 18
              : kind === 'star'
                ? 10 + rng() * 13
                : 4.2 + rng() * 5.6) * unit,
        spin: (rng() - 0.5) * 7,
        rot: rng() * TAU,
        aspect: 0.35 + rng() * 0.5,
        gravity: 0.04 + rng() * 0.12,
        phase: rng() * TAU,
      });
    }
  }

  function buildAmbient() {
    const rng = createRng(0xa3b1e47);
    const count = clamp(Math.round(32 * Math.sqrt(areaFactor)), 18, 44);
    ambient = [];
    const tints = ['white', 'ice', 'ice', 'cyan', 'lavender', 'blue'];
    for (let i = 0; i < count; i += 1) {
      const ground = rng() < 0.58;
      ambient.push({
        ground,
        angle: rng() * TAU,
        orbit: ground ? 0.85 + rng() * 2.15 : 1.0 + rng() * 0.72,
        yScale: ground ? 0.2 + rng() * 0.24 : 0.55 + rng() * 0.32,
        speed:
          (0.05 + rng() * 0.1) *
          (rng() < 0.5 ? -1 : 1) *
          (ground ? 0.62 : 1),
        bob: 0.25 + rng() * 0.5,
        bobSpeed: 0.5 + rng() * 0.9,
        phase: rng() * TAU,
        size:
          (ground ? 6 + rng() * 12 : 5 + rng() * 10) * unit,
        kind: rng() < 0.24 ? 'star' : 'dot',
        tint: tints[Math.floor(rng() * tints.length)],
        alpha: ground ? 0.34 + rng() * 0.3 : 0.3 + rng() * 0.32,
      });
    }
  }

  function buildSweep() {
    const rng = createRng(0x5eed11);
    sweep = [];
    for (let i = 0; i < 4; i += 1) {
      sweep.push({
        y: cy + radius * (0.28 + i * 0.34 + rng() * 0.12),
        width: radius * (1.1 + rng() * 1.2),
        speed: 0.24 + rng() * 0.2,
        phase: rng() * TAU,
        alpha: 0.04 + rng() * 0.035,
        tint: rng() < 0.5 ? COLORS.ice : COLORS.blue,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Timeline state                                                     */
  /* ------------------------------------------------------------------ */

  let resolveKeyTime = NaN;
  let resolveKeyReduce = null;
  let resolveState = null;

  function resolve(time, reduceMotion) {
    const raw = Math.max(0, time);
    if (
      resolveState &&
      raw === resolveKeyTime &&
      reduceMotion === resolveKeyReduce
    ) {
      return resolveState;
    }
    const active = reduceMotion ? true : raw >= FORMATION.start;
    const t = reduceMotion ? STILL_TIME : raw;

    const approach = clamp(
      (t - FORMATION.approachStart) /
        (FORMATION.convergeAt - FORMATION.approachStart),
      0,
      1,
    );
    const smallApproach = clamp(approach / 0.88, 0, 1);
    const crackRaw = clamp(
      (t - FORMATION.crackStart) / (FORMATION.crackEnd - FORMATION.crackStart),
      0,
      1,
    );
    const crackProgress = 1 - Math.pow(1 - crackRaw, 2.2);
    const bloomRaw = clamp(
      (t - FORMATION.bloomStart) / (FORMATION.bloomEnd - FORMATION.bloomStart),
      0,
      1,
    );
    const bloomOpacity = reduceMotion
      ? 1
      : smoothstep(FORMATION.bloomStart, FORMATION.bloomStart + 0.5, t);
    const groundAlpha = reduceMotion
      ? 1
      : smoothstep(FORMATION.groundStart, FORMATION.groundEnd, t);
    const charge = smoothstep(
      FORMATION.pulseAt - 0.95,
      FORMATION.pulseAt - 0.02,
      t,
    );
    const pulse = active ? pulseEnvelope(t) : 0;
    const ambientAlpha = reduceMotion
      ? 1
      : smoothstep(FORMATION.bloomStart + 0.9, FORMATION.settleAt, t);
    const settle = reduceMotion
      ? 1
      : smoothstep(FORMATION.settleAt - 0.9, FORMATION.settleAt, t);

    let phase = 'converging';
    if (t >= FORMATION.settleAt) phase = 'settled';
    else if (t >= FORMATION.bloomStart) phase = 'blooming';
    else if (t >= FORMATION.crackStart) phase = 'cracking';
    else if (t >= FORMATION.pulseAt) phase = 'pulse';
    if (reduceMotion) phase = 'still';

    const state = {
      active,
      t,
      raw,
      approach,
      smallApproach,
      charge,
      pulse,
      crackProgress,
      groundAlpha,
      bloomRaw,
      bloomReveal: bloomRaw,
      bloomOpacity,
      ambientAlpha,
      settle,
      phase,
    };
    resolveKeyTime = raw;
    resolveKeyReduce = reduceMotion;
    resolveState = state;
    return state;
  }

  function evaluate(time, reduceMotion = false) {
    const s = resolve(time, reduceMotion);
    return {
      active: s.active,
      phase: s.phase,
      t: s.t,
      approach: s.approach,
      charge: s.charge,
      pulse: s.pulse,
      crackProgress: s.crackProgress,
      groundAlpha: s.groundAlpha,
      bloomReveal: s.bloomReveal,
      bloomOpacity: s.bloomOpacity,
      ambientAlpha: s.ambientAlpha,
      settle: s.settle,
    };
  }

  /* ------------------------------------------------------------------ */
  /*  Ground, cracks and pulse rings                                     */
  /* ------------------------------------------------------------------ */

  function drawGroundSheen(ctx, t, alpha, pulse, settle) {
    if (alpha <= 0.002) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const breath =
      0.9 + 0.1 * Math.sin(t * 0.55) + 0.05 * Math.sin(t * 0.23 + 1.1);
    ctx.translate(cx, cy + radius * 0.52);
    ctx.scale(1, 0.4);
    const pr = radius * 2.35 * (1 + 0.025 * Math.sin(t * 0.4));
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, pr);
    grad.addColorStop(
      0,
      rgba([130, 178, 255], (0.07 + 0.05 * pulse) * alpha * breath * visualGlow),
    );
    grad.addColorStop(
      0.34,
      rgba([84, 126, 240], (0.038 + 0.03 * pulse) * alpha * breath * visualGlow),
    );
    grad.addColorStop(0.7, rgba([60, 86, 200], 0.015 * alpha * breath));
    grad.addColorStop(1, rgba([50, 70, 180], 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, TAU);
    if (activeBake) ctx.filter = activeBake;
    ctx.fill();
    if (activeBake) ctx.filter = 'none';
    ctx.restore();

    /* Slow soft bands of sheen drifting across the reflective floor. */
    if (settle > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < sweep.length; i += 1) {
        const sw = sweep[i];
        const pos = Math.sin(t * sw.speed + sw.phase);
        const hw = sw.width * 0.5;
        const x = cx + pos * Math.max(0, width * 0.34 - hw * 0.35);
        const a = sw.alpha * alpha * settle * (0.45 + 0.55 * Math.abs(pos));
        ctx.save();
        ctx.translate(x, sw.y);
        ctx.scale(1, 0.16);
        if (!sw.gradient) {
          const grad2 = ctx.createRadialGradient(0, 0, 0, 0, 0, hw);
          grad2.addColorStop(0, rgba(sw.tint, 1));
          grad2.addColorStop(0.55, rgba(sw.tint, 0.4));
          grad2.addColorStop(1, rgba(sw.tint, 0));
          sw.gradient = grad2;
        }
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.fillStyle = sw.gradient;
        ctx.beginPath();
        ctx.arc(0, 0, hw, 0, TAU);
        if (activeBake) ctx.filter = activeBake;
        ctx.fill();
        if (activeBake) ctx.filter = 'none';
        ctx.restore();
      }
      ctx.restore();
    }
  }

  /* Darkens the bloom's backing so cracks behind it do not show through petals. */
  function drawBloomVeil(ctx, t) {
    const vAlpha =
      smoothstep(FORMATION.crackStart - 0.02, FORMATION.crackStart + 0.85, t) *
      0.74;
    if (vAlpha <= 0.004) return;
    ctx.save();
    ctx.translate(cx, cy + radius * 0.06);
    ctx.scale(1, 0.94);
    const vr = radius * 1.5;
    if (!bloomVeilGradient) {
      const grad = ctx.createRadialGradient(
        0,
        0,
        radius * 0.1,
        0,
        0,
        vr,
      );
      grad.addColorStop(0, rgba([3, 6, 18], 1));
      grad.addColorStop(0.5, rgba([3, 6, 18], 0.92));
      grad.addColorStop(0.78, rgba([3, 6, 18], 0.52));
      grad.addColorStop(0.9, rgba([3, 6, 18], 0.16));
      grad.addColorStop(1, rgba([3, 6, 18], 0));
      bloomVeilGradient = grad;
    }
    ctx.globalAlpha = vAlpha;
    ctx.fillStyle = bloomVeilGradient;
    ctx.beginPath();
    ctx.arc(0, 0, vr, 0, TAU);
    if (activeBake) ctx.filter = activeBake;
    ctx.fill();
    if (activeBake) ctx.filter = 'none';
    ctx.restore();
  }

  /* Live cracking pass: bright icy web with batched Y-forked growth fronts. */
  function drawGrowthCracks(ctx, t, front, bright) {
    const u = unit;
    const allPath = new Path2D();
    const innerPath = new Path2D();
    const forkPath = new Path2D();
    const glints = growthGlints;
    glints.length = 0;
    let any = false;
    let forkCount = 0;

    for (let i = 0; i < cracks.length; i += 1) {
      const c = cracks[i];
      if (c.distStart >= front) continue;
      const span = Math.max(1e-4, c.distEnd - c.distStart);
      const local = clamp((front - c.distStart) / span, 0, 1);
      const ex = lerp(c.sx1, c.sx2, local);
      const ey = lerp(c.sy1, c.sy2, local);
      allPath.moveTo(c.sx1, c.sy1);
      allPath.lineTo(ex, ey);
      if (c.depth === 0) {
        innerPath.moveTo(c.sx1, c.sy1);
        innerPath.lineTo(ex, ey);
      }
      any = true;

      if (local < 1 && local > 0.02) {
        const dx0 = c.sx2 - c.sx1;
        const dy0 = c.sy2 - c.sy1;
        const len = Math.hypot(dx0, dy0) || 1;
        const ux = dx0 / len;
        const uy = dy0 / len;
        const ang = Math.atan2(uy, ux);
        const range = (c.depth === 0 ? 13 : 10) * u;
        const sx = ex + ux * range;
        const sy = ey + uy * range;
        const spread = 0.6 + (forkCount % 4) * 0.04;
        forkPath.moveTo(ex, ey);
        forkPath.lineTo(sx, sy);
        forkPath.moveTo(sx, sy);
        forkPath.lineTo(
          sx + Math.cos(ang + spread) * range * 0.9,
          sy + Math.sin(ang + spread) * range * 0.9,
        );
        forkPath.moveTo(sx, sy);
        forkPath.lineTo(
          sx + Math.cos(ang - spread) * range * 0.9,
          sy + Math.sin(ang - spread) * range * 0.9,
        );
        if (forkCount % 2 === 0 && glints.length < 22) {
          glints.push(sx, sy);
        }
        forkCount += 1;
      }
    }
    if (!any) return;

    ctx.strokeStyle = graded(COLORS.blue, 0.16 * bright);
    ctx.lineWidth = 4.4 * u;
    ctx.stroke(allPath);
    ctx.strokeStyle = graded(COLORS.cyan, 0.19 * bright);
    ctx.lineWidth = 1.9 * u;
    ctx.stroke(allPath);
    ctx.strokeStyle = graded(COLORS.ice, 0.7 * bright);
    ctx.lineWidth = Math.max(0.8, 1.02 * u);
    ctx.stroke(allPath);
    ctx.strokeStyle = graded(COLORS.white, 0.28 * bright);
    ctx.lineWidth = Math.max(0.5, 0.44 * u);
    ctx.stroke(innerPath);

    if (forkCount > 0) {
      ctx.strokeStyle = graded(COLORS.cyan, 0.22 * bright);
      ctx.lineWidth = 4.2 * u;
      ctx.stroke(forkPath);
      ctx.strokeStyle = graded(COLORS.white, 0.78 * bright);
      ctx.lineWidth = Math.max(0.8, 1.0 * u);
      ctx.stroke(forkPath);
      const gs = 17 * u;
      ctx.globalAlpha = 0.72 * bright;
      for (let i = 0; i < glints.length; i += 2) {
        ctx.drawImage(
          starSprite('white', activeBake),
          glints[i] - gs / 2,
          glints[i + 1] - gs / 2,
          gs,
          gs,
        );
      }
      ctx.globalAlpha = 1;
    }
  }

  /* Settled web: quiet blue-grey seams with faint travelling light. */
  function drawSettledCracks(ctx, t, mix) {
    const u = unit;

    /* A slow batched ripple of light travels outward along the seams. */
    const ripple =
      0.32 + ((((t * 0.23) % 1) + 1) % 1) * (crackMaxDist + 0.35);
    const band = 0.42;
    const ripplePath = new Path2D();
    let rippleAny = false;
    for (let i = 0; i < cracks.length; i += 1) {
      const c = cracks[i];
      const dm = (c.distStart + c.distEnd) * 0.5;
      if (Math.abs(dm - ripple) >= band) continue;
      ripplePath.moveTo(c.sx1, c.sy1);
      ripplePath.lineTo(c.sx2, c.sy2);
      rippleAny = true;
    }
    if (rippleAny) {
      ctx.strokeStyle = graded(COLORS.cyan, 0.09 * mix);
      ctx.lineWidth = 3.2 * u;
      ctx.stroke(ripplePath);
      ctx.strokeStyle = graded(COLORS.white, 0.22 * mix);
      ctx.lineWidth = Math.max(0.7, 0.9 * u);
      ctx.stroke(ripplePath);
    }

    /* Faint batched glints running through individual segments. */
    const slow = 0.85 + 0.15 * Math.sin(t * 0.7);
    const shimmerPath = new Path2D();
    let shimmerAny = false;
    for (let i = 0; i < cracks.length; i += 1) {
      const c = cracks[i];
      const wave = Math.sin(
        t * (1.1 + c.speed * 1.15) + c.phase + c.distStart * 0.9,
      );
      if (wave <= 0.92) continue;
      shimmerPath.moveTo(c.sx1, c.sy1);
      shimmerPath.lineTo(c.sx2, c.sy2);
      shimmerAny = true;
    }
    if (shimmerAny) {
      ctx.strokeStyle = graded(COLORS.cyan, 0.09 * slow * mix);
      ctx.lineWidth = 3.0 * u;
      ctx.stroke(shimmerPath);
      ctx.strokeStyle = graded(COLORS.white, 0.34 * slow * mix);
      ctx.lineWidth = Math.max(0.7, 0.82 * u);
      ctx.stroke(shimmerPath);
    }
  }

  function drawCrackTips(ctx, t) {
    for (let i = 0; i < crackTips.length; i += 1) {
      const tip = crackTips[i];
      const wave = 0.5 + 0.5 * Math.sin(t * tip.rate + tip.phase);
      const tw = Math.pow(wave, 5);
      if (tw < 0.1) continue;
      const size =
        (9 + (tip.dist < 1.5 ? 7 : 4)) * unit * (0.6 + 0.6 * tw);
      ctx.globalAlpha = tw * (tip.dist < 1.6 ? 0.48 : 0.3);
      ctx.drawImage(
        starSprite('ice', activeBake),
        tip.sx - size / 2,
        tip.sy - size / 2,
        size,
        size,
      );
    }
    ctx.globalAlpha = 1;
  }

  function drawCracks(ctx, t, progress) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const finalMix = smoothstep(0.74, 1, progress);
    if (finalMix < SETTLE_SWITCH) {
      const front =
        progress >= 1 ? crackMaxDist : progress * 1.15 * crackMaxDist;
      const bright = Math.max(
        SETTLE_BRIGHT_AT_SWITCH,
        1 - finalMix * 1.08,
      );
      drawGrowthCracks(ctx, t, front, bright);
    }
    if (finalMix > 0.002) {
      drawSettledCracks(ctx, t, finalMix);
    }
    drawCrackTips(ctx, t);
    ctx.restore();
  }

  function drawShockwaves(ctx, t) {
    const since = t - FORMATION.pulseAt;
    if (since < 0 || since > 1.8) return;
    const rings = [
      { delay: 0.0, dur: 0.9, from: 0.18, to: 2.35, squash: GROUND_SQUASH, alpha: 0.48 },
      { delay: 0.15, dur: 1.15, from: 0.12, to: 2.85, squash: GROUND_SQUASH * 0.88, alpha: 0.3 },
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < rings.length; i += 1) {
      const r = rings[i];
      const u = (since - r.delay) / r.dur;
      if (u <= 0 || u >= 1) continue;
      const e = easeOutCubic(u);
      const rad = radius * lerp(r.from, r.to, e);
      const fade = Math.pow(1 - u, 2) * r.alpha;
      ctx.save();
      ctx.translate(originX, originY);
      ctx.scale(1, r.squash);
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, TAU);
      ctx.strokeStyle = graded(COLORS.cyan, 0.24 * fade);
      ctx.lineWidth = (10 * (1 - u) + 2.5) * unit;
      ctx.stroke();
      ctx.strokeStyle = graded(COLORS.ice, 0.62 * fade);
      ctx.lineWidth = (2.4 * (1 - u) + 0.9) * unit;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawGroundBody(ctx, time, px, py, reduceMotion = false) {
    const s = resolve(time, reduceMotion);
    if (!s.active) return;
    const t = s.t;
    const finalMix =
      s.crackProgress > 0 ? smoothstep(0.74, 1, s.crackProgress) : 0;

    if (s.groundAlpha > 0.002) {
      /* M12-A: the ground sheets blit 1:1 axis-aligned on desktop DPR, the
         regime where baked and per-operation filtering diverge in-engine
         (measured by tools/perf-probe.mjs), so they keep per-operation
         filtering. The procedural sheen/cracks below are unaffected. */
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if (activeBake) ctx.filter = activeBake;
      if (finalMix >= SETTLE_SWITCH && groundCrackedCanvas) {
        ctx.globalAlpha = s.groundAlpha;
        ctx.drawImage(groundCrackedCanvas, 0, 0, width, height);
      } else if (groundCanvas) {
        ctx.globalAlpha = s.groundAlpha;
        ctx.drawImage(
          groundCanvas,
          0,
          groundTop,
          width,
          height - groundTop,
        );
      }
      ctx.restore();
    }
    drawGroundSheen(ctx, t, s.groundAlpha, s.pulse, s.settle);
    if (s.crackProgress > 0.0005) drawCracks(ctx, t, s.crackProgress);
    if (s.pulse > 0.0005) drawShockwaves(ctx, t);
    drawBloomVeil(ctx, t);
  }

  /* ------------------------------------------------------------------ */
  /*  Converging crystals                                                */
  /* ------------------------------------------------------------------ */

  function cursorBoostAt(cursor, x, y, r) {
    if (!cursor || cursor.power <= 0.01) return 0;
    const dx = cursor.x - x;
    const dy = cursor.y - y;
    const reach = r * 2.5 + (cursor.reach || 0);
    const falloff = 1 - Math.min(1, Math.hypot(dx, dy) / reach);
    return falloff * falloff * cursor.power * 0.16;
  }

  function bezierPoint(x0, y0, x2, y2, nx, ny, arc, u) {
    const mx = (x0 + x2) * 0.5 + nx * arc;
    const my = (y0 + y2) * 0.5 + ny * arc;
    const inv = 1 - u;
    bezierScratch.x = inv * inv * x0 + 2 * inv * u * mx + u * u * x2;
    bezierScratch.y = inv * inv * y0 + 2 * inv * u * my + u * u * y2;
    return bezierScratch;
  }

  function crystalPose(t, px, py, cursor, s) {
    if (!shards || typeof shards.getHandoff !== 'function') return null;
    const handoff = shards.getHandoff(t, px, py);
    if (!handoff.ready || !handoff.centers) return null;
    const p0 = handoff.centers.find((c) => c.id === 'primary');
    const c0 = handoff.centers.find((c) => c.id === 'companion');
    if (!p0 || !c0) return null;

    const uRaw = s.approach;
    const uLarge = easeInOutCubic(uRaw);
    const uSmall = easeInOutCubic(s.smallApproach);
    const pRadius = p0.radius ?? shards.getAnchor('primary')?.radius ?? 180;
    const cRadius = c0.radius ?? shards.getAnchor('companion')?.radius ?? 100;

    const dxP = cx - p0.x;
    const dyP = cy - p0.y;
    const lenP = Math.hypot(dxP, dyP) || 1;
    const pPos = bezierPoint(
      p0.x,
      p0.y,
      cx,
      cy,
      -dyP / lenP,
      dxP / lenP,
      radius * 0.26,
      uLarge,
    );
    const pX = pPos.x;
    const pY = pPos.y;

    const dxC = cx - c0.x;
    const dyC = cy - c0.y;
    const lenC = Math.hypot(dxC, dyC) || 1;
    const cPos = bezierPoint(
      c0.x,
      c0.y,
      cx,
      cy,
      -dyC / lenC,
      dxC / lenC,
      -radius * 0.22,
      uSmall,
    );

    const charge = s.charge;
    const pulse = s.pulse;
    const haloBoost = charge * 0.8 + pulse * 1.9;

    /* Primary cluster: drifts in, settles into a bud, then yields to bloom. */
    let pScale = lerp(p0.breath ?? 1, 0.44, uLarge);
    let pRot = (p0.tilt ?? 0) + lerp(0, -0.5, uLarge);
    let pAlpha = 1;
    if (t >= FORMATION.convergeAt) {
      const pre = easeInOutCubic(
        clamp(
          (t - FORMATION.convergeAt) /
            (FORMATION.pulseAt - FORMATION.convergeAt),
          0,
          1,
        ),
      );
      pScale = lerp(0.44, 0.4, pre);
      pRot += lerp(0, -0.18, pre);
      const fadeStart = FORMATION.bloomStart + 0.38;
      const budRaw = clamp(
        (t - fadeStart) / (FORMATION.budEnd - fadeStart),
        0,
        1,
      );
      const budEase = easeOutCubic(budRaw);
      pScale = lerp(0.4, 0.22, budEase);
      pRot += lerp(0, -0.8, budEase);
      pAlpha = 1 - smoothstep(0.08, 1, budRaw);
    }
    const primaryBoost = haloBoost + cursorBoostAt(cursor, pX, pY, pRadius);

    /* Companion: arcs in, spins, shrinks and is absorbed just before the pulse. */
    const cScale = lerp(c0.breath ?? 1, 0.26, uSmall);
    const cRot = (c0.tilt ?? 0) + uSmall * 1.1;
    const cAlpha = 1 - smoothstep(0.68, 1, uSmall);
    const companionBoost = haloBoost + cursorBoostAt(cursor, cPos.x, cPos.y, cRadius);

    return {
      primary: {
        x: pX,
        y: pY,
        scale: pScale,
        rotation: pRot,
        alpha: pAlpha,
        haloBoost,
        boost: primaryBoost,
        radius: pRadius,
      },
      companion: {
        x: cPos.x,
        y: cPos.y,
        scale: cScale,
        rotation: cRot,
        alpha: cAlpha,
        haloBoost,
        boost: companionBoost,
        radius: cRadius,
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /*  Pulse, streaks, burst and ambient                                  */
  /* ------------------------------------------------------------------ */

  function drawStreaks(ctx, t) {
    const since = t - FORMATION.pulseAt;
    if (since < -1.1 || since > 0.08) return;
    ctx.lineCap = 'round';
    const window = clamp(
      (t - (FORMATION.pulseAt - 1.1)) / 1.1,
      0,
      1,
    );
    for (let i = 0; i < streaks.length; i += 1) {
      const st = streaks[i];
      const local =
        (t - (FORMATION.pulseAt - 1.1)) / st.speed + st.phase;
      const u = local - Math.floor(local);
      const fade = Math.sin(Math.PI * u);
      if (fade <= 0.03) continue;
      const a = st.angle + st.curl * (1 - u) * (1 - u) * 0.6;
      const headR =
        radius * (0.08 + (st.start - 0.08) * Math.pow(1 - u, 2.4));
      const tailU = Math.max(0, u - 0.16);
      const tailR =
        radius * (0.08 + (st.start - 0.08) * Math.pow(1 - tailU, 2.4));
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const alpha = fade * (0.28 + 0.62 * window) * 0.62;
      ctx.strokeStyle = graded(COLORS[st.tint], alpha);
      ctx.lineWidth = (1.1 + 1.4 * fade) * unit;
      ctx.beginPath();
      ctx.moveTo(cx + ca * tailR, cy + sa * tailR);
      ctx.lineTo(cx + ca * headR, cy + sa * headR);
      ctx.stroke();

      const hs = (12 + 9 * fade) * unit;
      ctx.globalAlpha = Math.min(1, alpha * 1.6);
      ctx.drawImage(
        dotSprite(st.tint, activeBake),
        cx + ca * headR - hs / 2,
        cy + sa * headR - hs / 2,
        hs,
        hs,
      );
      ctx.globalAlpha = 1;
    }
  }

  function drawSpokes(ctx, since) {
    const fade = Math.pow(1 - clamp(since / 0.82, 0, 1), 2.1);
    if (fade < 0.012) return;
    ctx.lineCap = 'round';
    for (let i = 0; i < spokes.length; i += 1) {
      const sp = spokes[i];
      const local = clamp((since - sp.delay) / 0.56, 0, 1);
      if (local <= 0 || local >= 1) continue;
      const e = easeOutCubic(local);
      const inner = radius * (0.1 + sp.start * 0.25 + 0.35 * e);
      const outer = radius * (0.45 + sp.len * (0.35 + 0.9 * e));
      const a = sp.angle + since * sp.drift;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const localFade = Math.pow(1 - local, 1.6) * sp.alpha;

      ctx.strokeStyle = graded(COLORS.ice, 0.3 * localFade);
      ctx.lineWidth = sp.width * unit * 1.9;
      ctx.beginPath();
      ctx.moveTo(cx + dx * inner, cy + dy * inner);
      ctx.lineTo(cx + dx * outer, cy + dy * outer);
      ctx.stroke();
      ctx.strokeStyle = graded(COLORS.white, 0.74 * localFade);
      ctx.lineWidth = sp.width * unit * 0.72;
      ctx.stroke();

      if (sp.strong) {
        const ts = (8 + 10 * sp.alpha) * unit * (0.5 + e);
        ctx.globalAlpha = 0.38 * localFade;
        ctx.drawImage(
          starSprite(sp.tint, activeBake),
          cx + dx * outer - ts / 2,
          cy + dy * outer - ts / 2,
          ts,
          ts,
        );
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawPulseBehind(ctx, t, s) {
    const since = t - FORMATION.pulseAt;
    if (since < -1.1 || since > 2.85) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;

    if (since <= 0.12) {
      if (s.charge > 0.003) {
        const gr = radius * (0.55 + 0.95 * s.charge);
        const chargeFade = 1 - smoothstep(0, 0.12, since);
        ctx.globalAlpha = clamp(0.34 * s.charge * chargeFade * visualGlow, 0, 1);
        ctx.drawImage(glowSprite('ice', activeBake), cx - gr, cy - gr, gr * 2, gr * 2);
        ctx.globalAlpha = clamp(0.3 * s.charge * chargeFade * visualGlow, 0, 1);
        const wr = gr * 0.62;
        ctx.drawImage(glowSprite('warm', activeBake), cx - wr, cy - wr, wr * 2, wr * 2);
        ctx.globalAlpha = 1;
      }
      drawStreaks(ctx, t);
    }

    if (since >= -0.1) {
      const flash =
        since < 0
          ? smoothstep(-0.1, 0.015, since) * 0.85
          : Math.exp(-since * 6);
      const after = since < 0 ? 0 : Math.exp(-since * 2.1);

      if (flash > 0.004 || after > 0.004) {
        const grow = smoothstep(0, 0.55, Math.max(0, since));
        const R = radius * (0.55 + 1.15 * grow + 0.1 * after);
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
        grad.addColorStop(0, rgba(COLORS.white, clamp(0.5 * flash + 0.1 * after, 0, 0.7)));
        grad.addColorStop(0.18, rgba(warmRgb(COLORS.warm, visualWarmth), clamp(0.34 * flash + 0.1 * after, 0, 0.55)));
        grad.addColorStop(0.45, rgba(COLORS.ice, clamp(0.2 * flash + 0.08 * after, 0, 0.4)));
        grad.addColorStop(0.75, rgba(COLORS.cyan, clamp(0.07 * flash + 0.035 * after, 0, 0.25)));
        grad.addColorStop(1, rgba(COLORS.cyan, 0));
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TAU);
        if (activeBake) ctx.filter = activeBake;
        ctx.fill();
        if (activeBake) ctx.filter = 'none';
      }

      if (flash > 0.01) {
        const flareGrow = easeOutCubic(clamp(since / 0.55, 0, 1));
        const fs = radius * (1.05 + 2.0 * flareGrow);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(0.22 + Math.max(0, since) * 0.3);
        ctx.globalAlpha = clamp(flash * 0.66 * visualGlow, 0, 1);
        ctx.drawImage(flareSprite('warm', activeBake), -fs * 0.6, -fs * 0.6, fs * 1.2, fs * 1.2);
        ctx.drawImage(flareSprite('ice', activeBake), -fs * 0.5, -fs * 0.5, fs, fs);
        ctx.restore();
      }

      if (after > 0.01) {
        const hr = radius * 1.7;
        ctx.globalAlpha = clamp(0.18 * after * visualGlow, 0, 1);
        ctx.drawImage(
          glowSprite('warm', activeBake),
          cx - hr * 0.6,
          cy - hr * 0.6,
          hr * 1.2,
          hr * 1.2,
        );
        ctx.globalAlpha = clamp(0.17 * after * visualGlow, 0, 1);
        ctx.drawImage(glowSprite('ice', activeBake), cx - hr, cy - hr, hr * 2, hr * 2);
        ctx.globalAlpha = 1;
      }

      if (since >= 0 && since < 0.85) drawSpokes(ctx, since);
    }
    ctx.restore();
  }

  /* Frost flakes scatter from the pulse and dissolve while the bloom opens. */
  function drawFlakes(ctx, t) {
    const since = t - FORMATION.pulseAt;
    if (since < 0 || since > 2.5) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < flakes.length; i += 1) {
      const f = flakes[i];
      const local = (since - f.delay) / f.life;
      if (local <= 0 || local >= 1) continue;
      const fade = Math.sin(Math.PI * local);
      const twinkle =
        0.5 + 0.5 * Math.sin(t * 3.1 + f.phase * 1.7);
      const alpha = Math.pow(fade, 0.8) * (0.42 + 0.58 * twinkle);
      if (alpha <= 0.02) continue;

      const orbit = f.orbit * (0.52 + 0.58 * easeOutCubic(local));
      const ang = f.angle + t * f.drift * 0.35;
      const x = cx + Math.cos(ang) * orbit;
      const y =
        cy +
        Math.sin(ang) * orbit * f.yScale +
        Math.sin(t * 1.2 + f.phase) * f.size * 0.4;
      const size = f.size * (0.62 + 0.55 * easeOutCubic(local));

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(f.phase + t * f.spin + local * 0.8);
      for (let pass = 0; pass < 2; pass += 1) {
        ctx.beginPath();
        for (let a = 0; a < f.arms; a += 1) {
          const th = (a / f.arms) * TAU;
          const ca = Math.cos(th);
          const sa = Math.sin(th);
          ctx.moveTo(0, 0);
          ctx.lineTo(ca * size, sa * size);
          const bx = ca * size * 0.58;
          const by = sa * size * 0.58;
          const tw = size * 0.36;
          ctx.moveTo(bx, by);
          ctx.lineTo(
            bx + Math.cos(th + 0.92) * tw,
            by + Math.sin(th + 0.92) * tw,
          );
          ctx.moveTo(bx, by);
          ctx.lineTo(
            bx + Math.cos(th - 0.92) * tw,
            by + Math.sin(th - 0.92) * tw,
          );
        }
        if (pass === 0) {
          ctx.strokeStyle = graded(COLORS.cyan, alpha * 0.16);
          ctx.lineWidth = Math.max(3.2, size * 0.58);
        } else {
          ctx.strokeStyle = graded(COLORS[f.tint], alpha * 0.84);
          ctx.lineWidth = Math.max(0.85, size * 0.17);
        }
        ctx.stroke();
      }
      const ds = size * 0.6;
      ctx.globalAlpha = alpha * 0.8;
      ctx.drawImage(dotSprite(f.tint, activeBake), -ds / 2, -ds / 2, ds, ds);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawBurst(ctx, t) {
    const since = t - FORMATION.pulseAt;
    if (since < -0.02 || since > 1.95) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.lineJoin = 'round';

    for (let i = 0; i < burst.length; i += 1) {
      const p = burst[i];
      const u = (since - p.delay) / p.life;
      if (u <= 0 || u >= 1) continue;
      const e = 1 - Math.pow(1 - u, 2.6);
      const d = p.reach * e;
      const ang = p.angle + Math.sin(u * 3.1 + p.phase) * 0.06;
      const x = cx + Math.cos(ang) * d;
      const y = cy + Math.sin(ang) * d + p.reach * p.gravity * u * u;
      const fade =
        Math.pow(1 - u, 1.35) * smoothstep(0, 0.08, u);
      const twinkle = 0.72 + 0.28 * Math.sin(t * 9 + p.phase);
      const alpha = clamp(fade * twinkle, 0, 1);
      if (alpha <= 0.012) continue;

      if (p.kind === 'shard') {
        const s = p.size * (0.82 + 0.3 * Math.min(1, u * 4));
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot + p.spin * u);
        ctx.scale(p.aspect, 1);
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = graded(COLORS[p.tint], 0.72);
        ctx.strokeStyle = graded(COLORS.white, 0.9);
        ctx.lineWidth = Math.max(0.8, unit * 1.05);
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.58, -s * 0.08);
        ctx.lineTo(0, s * 1.25);
        ctx.lineTo(-s * 0.58, -s * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.82);
        ctx.lineTo(0, s * 1.05);
        ctx.globalAlpha = alpha * 0.5;
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'dot') {
        const s = p.size * (1.3 - 0.35 * u) * 2.2;
        ctx.globalAlpha = alpha * 0.86;
        ctx.drawImage(dotSprite(p.tint, activeBake), x - s / 2, y - s / 2, s, s);
      } else if (p.kind === 'star') {
        const s = p.size * (1.05 - 0.25 * u) * 2;
        ctx.globalAlpha = alpha * 0.86;
        ctx.drawImage(starSprite(p.tint, activeBake), x - s / 2, y - s / 2, s, s);
      } else {
        const s = p.size * (1.1 - 0.2 * u) * 2;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.rot + p.spin * u * 0.5);
        ctx.globalAlpha = alpha * 0.58;
        ctx.drawImage(flareSprite(p.tint, activeBake), -s / 2, -s / 2, s, s);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawAmbient(ctx, t, alpha) {
    if (alpha <= 0.003) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < ambient.length; i += 1) {
      const p = ambient[i];
      const baseY = p.ground ? originY : cy;
      const angle = p.angle + t * p.speed;
      const orbit = p.orbit * radius;
      const x = cx + Math.cos(angle) * orbit;
      const y =
        baseY +
        Math.sin(angle) * orbit * p.yScale +
        Math.sin(t * p.bobSpeed + p.phase) * radius * 0.035;
      const twinkle =
        0.35 +
        0.65 *
          Math.pow(0.5 + 0.5 * Math.sin(t * 1.45 + p.phase * 2.3), 2);
      const a = p.alpha * alpha * twinkle * visualGlow;
      if (a <= 0.008) continue;
      ctx.globalAlpha = Math.min(1, a);
      if (p.kind === 'star') {
        const s = p.size * (1.4 + 0.4 * twinkle);
        ctx.drawImage(starSprite(p.tint, activeBake), x - s / 2, y - s / 2, s, s);
      } else {
        const s = p.size * (1.1 + 0.3 * twinkle);
        ctx.drawImage(dotSprite(p.tint, activeBake), x - s / 2, y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /*  Public layers                                                      */
  /* ------------------------------------------------------------------ */

  function drawBackBody(
    ctx,
    time,
    px = 0,
    py = 0,
    cursor = null,
    reduceMotion = false,
    reactive = null,
  ) {
    const s = resolve(time, reduceMotion);
    if (!s.active || s.t >= FORMATION.budEnd) return;
    const pose = crystalPose(s.t, px, py, cursor, s);
    if (!pose) return;
    const { primary, companion } = pose;

    if (activeBake) ctx.filter = activeBake;
    if (primary.alpha > 0.002) {
      shards.drawFormationBack(ctx, s.t, 'primary', {
        x: primary.x,
        y: primary.y,
        scale: primary.scale,
        alpha: primary.alpha,
        coreBoost: primary.haloBoost,
        reactive,
      });
    }
    if (companion.alpha > 0.002) {
      shards.drawFormationBack(ctx, s.t, 'companion', {
        x: companion.x,
        y: companion.y,
        scale: companion.scale,
        alpha: companion.alpha,
        coreBoost: companion.haloBoost,
        reactive,
      });
    }
    if (activeBake) ctx.filter = 'none';
  }

  function drawFrontBody(
    ctx,
    time,
    px = 0,
    py = 0,
    cursor = null,
    reduceMotion = false,
    presence = 1,
    reactive = null,
  ) {
    const s = resolve(time, reduceMotion);
    if (!s.active) return;
    const t = s.t;

    drawPulseBehind(ctx, t, s);

    /* Both converging crystals have dissolved by the end of the bloom; skip
       handoff lookup and pose maths for the rest of M7/M8/M9. */
    if (t < FORMATION.budEnd) {
      const pose = crystalPose(t, px, py, cursor, s);
      if (pose) {
        const { primary, companion } = pose;
        if (activeBake) ctx.filter = activeBake;
        if (primary.alpha > 0.002) {
          shards.drawFormationFront(ctx, t, 'primary', {
            x: primary.x,
            y: primary.y,
            scale: primary.scale,
            alpha: primary.alpha,
            rotation: primary.rotation,
            coreBoost: primary.boost,
            reactive,
          });
        }
        if (companion.alpha > 0.002) {
          shards.drawFormationFront(ctx, t, 'companion', {
            x: companion.x,
            y: companion.y,
            scale: companion.scale,
            alpha: companion.alpha,
            rotation: companion.rotation,
            coreBoost: companion.boost,
            reactive,
          });
        }
        if (activeBake) ctx.filter = 'none';
      }
    }

    drawFlakes(ctx, t);
    drawBurst(ctx, t);
    drawAmbient(ctx, t, s.ambientAlpha * clamp(presence, 0, 1));
  }

  function runBaked(ctx, fn) {
    activeBake = isSceneBakeEnabled() ? getBakeFilters().flower : '';
    ctx.save();
    if (activeBake) ctx.filter = 'none';
    try {
      fn();
    } finally {
      ctx.restore();
      activeBake = '';
    }
  }

  function drawGround(ctx, time, px, py, reduceMotion = false) {
    runBaked(ctx, () => drawGroundBody(ctx, time, px, py, reduceMotion));
  }

  function drawBack(ctx, time, px = 0, py = 0, cursor = null, reduceMotion = false, reactive = null) {
    runBaked(ctx, () => drawBackBody(ctx, time, px, py, cursor, reduceMotion, reactive));
  }

  function drawFront(ctx, time, px = 0, py = 0, cursor = null, reduceMotion = false, presence = 1, reactive = null) {
    runBaked(ctx, () => drawFrontBody(ctx, time, px, py, cursor, reduceMotion, presence, reactive));
  }

  return {
    resize,
    setVisualParams,
    evaluate,
    drawGround,
    drawBack,
    drawFront,
  };
}
