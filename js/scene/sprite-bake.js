/*
 * M12-A — filter pre-baking for cached scene sprites.
 *
 * Non-default visual presets grade the scene with canvas colour filters
 * (hue-rotate/saturate/brightness/contrast). Applying those filters per draw
 * operation forces Chromium to filter every full-screen blit and sprite
 * individually, which collapses the frame rate on presets like Cosmic Dream,
 * Frozen Aurora and Celestial Night.
 *
 * Colour filters never touch the alpha channel, so filtering a cached sprite
 * once (when the preset changes) and blitting the baked copy every frame is
 * pixel-equivalent to filtering the draw operation, minus the per-operation
 * cost. Layers with fully static caches bake and draw unfiltered; dynamic
 * output (e.g. the aurora ribbon buffer) keeps per-operation filtering.
 *
 * The bake path can be disabled at runtime (`?sceneBake=0` or
 * setSceneBakeEnabled(false)), restoring the M11 per-operation rendering.
 * tools/perf-capture.mjs verifies equivalence by freezing story times,
 * toggling this switch, and comparing canvas pixels: neutral preset max
 * delta <= 2; graded presets max <= 32, mean <= 0.5, pixels > 8 <= 0.3%
 * and > 2 <= 8%. The live browser suite does not compare exact canvas hashes
 * across bake modes because animation phase can differ between captures.
 */

let bakeEnabled = true;
let envFilter = '';
let flowerFilter = '';

try {
  if (
    typeof window !== 'undefined' &&
    window.location &&
    new URLSearchParams(window.location.search).get('sceneBake') === '0'
  ) {
    bakeEnabled = false;
  }
} catch {
  /* Non-browser contexts keep the default. */
}

export function isSceneBakeEnabled() {
  return bakeEnabled;
}

export function setSceneBakeEnabled(next) {
  bakeEnabled = Boolean(next);
  return bakeEnabled;
}

/** Called by the scene whenever the derived render params change. */
export function setBakeFilters(nextEnvFilter, nextFlowerFilter) {
  envFilter = typeof nextEnvFilter === 'string' ? nextEnvFilter : '';
  flowerFilter = typeof nextFlowerFilter === 'string' ? nextFlowerFilter : '';
}

export function getBakeFilters() {
  return { environment: envFilter, flower: flowerFilter };
}

/*
 * M12-A: JS colour-matrix grading for procedural geometry (solid strokes,
 * fills and gradients). Canvas colour filters in Chromium behave like the CSS
 * filter matrices (measured against in-engine output by reports/grade-probe.mjs:
 * solid fills/strokes match within 1-3 levels). Grading the source colour in JS
 * lets layers paint dynamic paths with ctx.filter = 'none', removing the GPU
 * intermediate-surface cost of per-operation filtering while keeping the
 * per-operation look. Gradients are still filtered in-engine where a layer can
 * afford the single operation, because Skia's per-pixel premultiplied filter
 * path differs slightly at low alpha.
 */
export const FILTER_FNS_CACHE_LIMIT = 64;
const filterFnsCache = new Map();

export function getFilterFnsCacheSize() {
  return filterFnsCache.size;
}

export function parseColorFilter(filter) {
  if (!filter) return null;
  let fns = filterFnsCache.get(filter);
  if (fns !== undefined) return fns;
  fns = [];
  const re = /(hue-rotate|saturate|brightness|contrast)\(\s*([-+]?[0-9]*\.?[0-9]+)(deg)?\s*\)/g;
  let match;
  while ((match = re.exec(filter))) {
    fns.push({ name: match[1], value: parseFloat(match[2]) });
  }
  if (filterFnsCache.size >= FILTER_FNS_CACHE_LIMIT) {
    const oldest = filterFnsCache.keys().next().value;
    if (oldest !== undefined) filterFnsCache.delete(oldest);
  }
  filterFnsCache.set(filter, fns);
  return fns;
}

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Applies a Canvas colour-filter string to an [r, g, b] triple (0..255). */
export function gradeRgb(filter, rgb) {
  if (!filter) return [rgb[0], rgb[1], rgb[2]];
  const fns = parseColorFilter(filter);
  if (!fns || !fns.length) return [rgb[0], rgb[1], rgb[2]];
  let r = rgb[0] / 255;
  let g = rgb[1] / 255;
  let b = rgb[2] / 255;
  for (let i = 0; i < fns.length; i += 1) {
    const fn = fns[i];
    let nr = r;
    let ng = g;
    let nb = b;
    if (fn.name === 'hue-rotate') {
      const angle = (fn.value * Math.PI) / 180;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      nr = (0.213 + c * 0.787 - s * 0.213) * r + (0.715 - c * 0.715 - s * 0.715) * g + (0.072 - c * 0.072 + s * 0.928) * b;
      ng = (0.213 - c * 0.213 + s * 0.143) * r + (0.715 + c * 0.285 + s * 0.14) * g + (0.072 - c * 0.072 - s * 0.283) * b;
      nb = (0.213 - c * 0.213 - s * 0.787) * r + (0.715 - c * 0.715 + s * 0.715) * g + (0.072 + c * 0.928 + s * 0.072) * b;
    } else if (fn.name === 'saturate') {
      const s = fn.value;
      nr = (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b;
      ng = (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b;
      nb = (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b;
    } else if (fn.name === 'brightness') {
      nr = r * fn.value;
      ng = g * fn.value;
      nb = b * fn.value;
    } else if (fn.name === 'contrast') {
      nr = (r - 0.5) * fn.value + 0.5;
      ng = (g - 0.5) * fn.value + 0.5;
      nb = (b - 0.5) * fn.value + 0.5;
    }
    r = clamp01(nr);
    g = clamp01(ng);
    b = clamp01(nb);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/** Applies a colour filter to an [r, g, b] triple plus alpha -> rgba() string. */
export function gradeRgba(filter, rgb, alpha) {
  if (!filter) return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  const graded = gradeRgb(filter, rgb);
  return `rgba(${graded[0]}, ${graded[1]}, ${graded[2]}, ${alpha})`;
}

/**
 * Returns a copy of `source` with `filter` applied. With an empty filter the
 * source is returned unchanged (the neutral M10 fast path), so callers never
 * pay for a bake they do not need.
 */
export function bakeCanvasFilter(source, filter) {
  if (!filter || !source || source.width <= 0 || source.height <= 0) return source;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d');
  ctx.filter = filter;
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/**
 * Bakes `source` into a persistent `target` canvas, replacing its contents
 * with a single 'copy' pass. Used by layers whose offscreen composition is
 * rebuilt every frame (the grand bloom); reusing the target keeps the
 * per-frame bake allocation-free.
 */
export function bakeCanvasFilterInto(target, source, filter) {
  if (!source || source.width <= 0 || source.height <= 0) return null;
  if (!target || target.width !== source.width || target.height !== source.height) {
    target = document.createElement('canvas');
    target.width = source.width;
    target.height = source.height;
  }
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'copy';
  ctx.globalAlpha = 1;
  ctx.filter = filter || 'none';
  ctx.drawImage(source, 0, 0);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';
  return target;
}