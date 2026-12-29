import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  LOOP,
  PLAYBACK_SPEEDS,
  createLoopTimeline,
  resolveReturn,
} from '../js/scene/loop-timeline.js';
import {
  SCENES,
  TIMELINE_DURATION,
  sceneIndexAt,
} from '../js/ui/scenes.js';
import {
  ARRANGEMENTS,
  MIN_SEGMENT_LENGTH,
  SAFE_RATE_RANGE,
  autoArrangement,
  expectedPosition,
  fitRate,
  planRate,
  resolveArrangement,
  validateSegment,
} from '../js/audio/playback-plan.js';
import {
  REACTIVE_DEFAULT_INTENSITY,
  REACTIVE_DEFAULT_PRESET,
  REACTIVE_PRESETS,
  REACTIVE_STORAGE_KEY,
  applyReactiveProfile,
  createReactiveProfile,
  createReactiveSettings,
  reactiveQualityTier,
} from '../js/audio/reactive-settings.js';
import {
  ANALYSIS_QUALITY_TIERS,
  analysisQualityConfig,
  normalizeAnalysisQuality,
} from '../js/audio/audio-analysis.js';
import { SOUNDTRACKS } from '../js/audio/soundtracks.js';
import { parseLrc, parseTxt, resolveSortedTimedLines, splitLyricHalves, sortedTimedLines } from '../js/audio/lyrics.js';
import { getPoeticText } from '../js/audio/poetic-text.js';
import { QUALITY_MODES, qualityFor, resolveQualityDpr } from '../js/scene/field.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

function walkFiles(dir, predicate) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate));
    else if (predicate(full)) out.push(full);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Module graph, versioning and static delivery integrity                    */
/* -------------------------------------------------------------------------- */

test('every versioned ES module resolves, has one canonical version and is reachable from main', () => {
  const jsRoot = path.join(ROOT, 'js');
  const allFiles = walkFiles(jsRoot, (file) => file.endsWith('.js'));
  const entry = path.join(jsRoot, 'main.js');
  const graph = new Map();
  const versions = new Map();
  const importPattern = /(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g;

  for (const file of allFiles) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/https?:\/\//.test(source), false, `${path.relative(ROOT, file)} must not contain network URLs`);
    const deps = [];
    let match;
    while ((match = importPattern.exec(source))) {
      const specifier = match[1];
      if (!specifier.startsWith('.')) {
        assert.fail(`${path.relative(ROOT, file)} imports a bare module: ${specifier}`);
      }
      const versioned = /\.js\?v=(\d+)$/.exec(specifier);
      assert.ok(versioned, `${path.relative(ROOT, file)} must cache-bust ${specifier}`);
      const [filePart] = specifier.split('?');
      const resolved = path.resolve(path.dirname(file), filePart);
      assert.ok(existsSync(resolved), `${path.relative(ROOT, file)} imports missing ${specifier}`);
      const rel = path.relative(ROOT, resolved).replace(/\\/g, '/');
      const version = Number(versioned[1]);
      if (!versions.has(rel)) versions.set(rel, new Set());
      versions.get(rel).add(version);
      deps.push(resolved);
    }
    graph.set(file, deps);
  }

  for (const [rel, set] of versions) {
    assert.equal(set.size, 1, `${rel} is imported with conflicting versions: ${[...set].join(', ')}`);
  }

  const visited = new Set();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    for (const dep of graph.get(file) || []) queue.push(dep);
  }
  assert.equal(visited.size, allFiles.length, 'every JS module must be reachable from js/main.js');

  const html = read('index.html');
  const mainScript = /<script\s+type="module"\s+src="js\/main\.js\?v=(\d+)"/.exec(html);
  assert.ok(mainScript, 'index.html loads the versioned main module');
  assert.ok(Number(mainScript[1]) >= 1);
  const harness = read('tools/browser-verify.mjs');
  assert.ok(
    harness.includes(`const MAIN_MODULE = '/js/main.js?v=${mainScript[1]}';`),
    'browser verification imports the exact main module URL the page loads',
  );
});

test('index.html references only existing local assets and contains no inline scripts or handlers', () => {
  const html = read('index.html');
  const refs = [...html.matchAll(/(?:href|src)="((?:css|js|assets)\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 6, 'expected stylesheets, favicon, grain and the main module');
  for (const ref of refs) {
    const file = path.join(ROOT, ref.split('?')[0]);
    assert.ok(existsSync(file) && statSync(file).isFile(), `index.html references missing ${ref}`);
  }
  assert.equal(/https?:\/\//.test(html), false, 'no external requests from the document');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'no inline event handlers');
  assert.equal(/javascript:/i.test(html), false, 'no javascript: URLs');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<meta\s+name="viewport"\s+content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  assert.match(html, /<title>CrystalBloom<\/title>/);
  assert.match(html, /<h1[^>]*>CrystalBloom<\/h1>/);
  assert.match(html, /<canvas[\s\S]*?role="img"[\s\S]*?aria-label="[^"]+"/);
  assert.match(html, /<noscript>/);
  assert.ok(!html.includes('data-music-input') && !html.includes('data-reactive'), 'interface is built by controls.js, not duplicated in static HTML');
});

test('bundled soundtracks are real MP3 files and only the music engine creates audio analysis nodes', () => {
  assert.equal(SOUNDTRACKS.length, 3);
  for (const track of SOUNDTRACKS) {
    const file = path.join(ROOT, track.src.replace(/^\//, ''));
    assert.ok(existsSync(file), `missing soundtrack ${track.src}`);
    const stat = statSync(file);
    assert.ok(stat.size > 500_000, `${track.id} should be a full-length MP3`);
    const bytes = readFileSync(file).subarray(0, 4);
    const header = bytes.toString('hex');
    assert.ok(header === '49443303' || header.startsWith('fffb') || header.startsWith('fff3'), `${track.id} MP3 header ${header}`);
    assert.ok(getPoeticText(track.id), `${track.id} carries built-in poetic text`);
  }

  const modules = walkFiles(path.join(ROOT, 'js'), (file) => file.endsWith('.js'));
  for (const file of modules) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const source = readFileSync(file, 'utf8');
    if (rel === 'js/audio/music-engine.js') continue;
    assert.equal(/new\s+AudioContext\b|createAnalyser\s*\(|createMediaElementSource\s*\(/.test(source), false, `${rel} must not create audio analysis pipelines`);
  }
  const engine = read('js/audio/music-engine.js');
  assert.equal((engine.match(/new AudioContextCtor\(\)/g) || []).length, 1);
  assert.match(engine, /audioContext\.createAnalyser\(\)/);
  assert.match(engine, /context\.createMediaElementSource\(audio\)/);
});

/* -------------------------------------------------------------------------- */
/*  Stage 7 + Stage 8 quality coupling                                        */
/* -------------------------------------------------------------------------- */

test('auto quality maps desktop, tablet and phone viewports to high, medium and low analysis tiers', () => {
  const densityOf = (width, height, mode) => {
    const quality = qualityFor(width, height, mode);
    return quality.stars / (128 * quality.areaFactor);
  };
  const cases = [
    [1440, 900, 'high'],
    [1920, 1080, 'high'],
    [1024, 768, 'medium'],
    [1280, 720, 'medium'],
    [768, 1024, 'medium'],
    [390, 844, 'low'],
    [320, 640, 'low'],
    [844, 390, 'low'],
  ];
  for (const [width, height, expected] of cases) {
    const tier = reactiveQualityTier({
      density: densityOf(width, height, 'auto'),
      mode: 'auto',
      width,
      height,
    });
    assert.equal(tier, expected, `${width}x${height} auto should use ${expected} analysis`);
  }

  /* Explicit modes override the viewport budget. */
  assert.equal(reactiveQualityTier({ density: densityOf(390, 844, 'high'), mode: 'high', width: 390, height: 844 }), 'high');
  assert.equal(reactiveQualityTier({ density: densityOf(1440, 900, 'medium'), mode: 'medium', width: 1440, height: 900 }), 'medium');
  assert.equal(reactiveQualityTier({ density: densityOf(1440, 900, 'low'), mode: 'low', width: 1440, height: 900 }), 'low');

  /* Garbage input falls back safely to a full-cadence high tier. */
  assert.equal(reactiveQualityTier(), 'high');
  assert.equal(reactiveQualityTier({ density: Number.NaN, mode: 'nonsense', width: -1, height: 0 }), 'high');

  for (const tier of ['low', 'medium', 'high']) {
    assert.ok(ANALYSIS_QUALITY_TIERS.includes(tier));
    const config = analysisQualityConfig(tier);
    const hz = 1000 / config.intervalMs;
    assert.ok(hz >= 9.9 && hz <= 20.1, `${tier} cadence ${hz.toFixed(1)} Hz stays in the 10-20 Hz band`);
    assert.equal(normalizeAnalysisQuality(tier), tier);
  }
  assert.deepEqual(QUALITY_MODES, ['auto', 'high', 'medium', 'low']);
  const lowDpr = resolveQualityDpr(1440, 900, 2, 'low');
  const mediumDpr = resolveQualityDpr(1440, 900, 2, 'medium');
  const highDpr = resolveQualityDpr(1440, 900, 2, 'high');
  assert.ok(lowDpr < mediumDpr && mediumDpr <= highDpr, 'quality tiers cap the drawing-buffer DPR');
  assert.ok(lowDpr >= 0.5 && highDpr <= 2);
});

test('reactive defaults, presets, profile gating and quality contract stay coherent', () => {
  const defaults = createReactiveSettings();
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.preset, REACTIVE_DEFAULT_PRESET);
  assert.equal(defaults.intensity, REACTIVE_DEFAULT_INTENSITY);
  assert.equal(defaults.intensity, 0.6, 'restrained default intensity');
  assert.equal(REACTIVE_STORAGE_KEY, 'crystalbloom.audioReactive.v1');
  assert.deepEqual(Object.keys(REACTIVE_PRESETS), ['subtle', 'balanced', 'expressive']);
  assert.ok(REACTIVE_PRESETS.subtle.gain < REACTIVE_PRESETS.balanced.gain);
  assert.ok(REACTIVE_PRESETS.balanced.gain < REACTIVE_PRESETS.expressive.gain);

  const analysis = {
    available: true,
    bass: 0.8,
    lowMid: 0.6,
    mid: 0.5,
    high: 0.4,
    loudness: 0.5,
    intensity: 0.6,
    pulse: 0.3,
    highPulse: 0.2,
  };
  const profile = createReactiveProfile();
  applyReactiveProfile(profile, analysis, defaults, false, 1);
  assert.equal(profile.active, true);
  assert.ok(profile.bass > 0 && profile.mid > 0 && profile.sparkle > 0);
  assert.equal(profile.lowDetail, false);

  for (const [label, settings, reduceMotion, density, extra] of [
    ['disabled', { ...defaults, enabled: false }, false, 1, {}],
    ['reduced motion', defaults, true, 1, {}],
    ['unavailable', defaults, false, 1, { available: false }],
  ]) {
    const zeroed = createReactiveProfile();
    applyReactiveProfile(
      zeroed,
      { ...analysis, ...extra },
      settings,
      reduceMotion,
      density,
    );
    assert.equal(zeroed.active, false, label);
    for (const key of ['amount', 'bass', 'lowMid', 'mid', 'high', 'loudness', 'intensity', 'pulse', 'highPulse', 'sparkle']) {
      assert.equal(zeroed[key], 0, `${label} keeps ${key} at zero`);
    }
  }

  const lowDetail = applyReactiveProfile(
    createReactiveProfile(),
    analysis,
    defaults,
    false,
    0.5,
  );
  assert.equal(lowDetail.lowDetail, true, 'low quality density asks layers for reduced detail');
  const controls = read('js/ui/controls.js');
  assert.match(controls, /Number\(els\.reactiveIntensity\.value\) \/ 100/);
  assert.match(controls, /saveReactiveSettings\(/);
  assert.match(controls, /is-disabled/);
  assert.match(read('js/scene/cosmic-scene.js'), /reactiveQualityTier\(/);
  assert.match(read('js/main.js'), /setAnalysisQuality\(scene\.getQualityTier\(\)\)/);
});

/* -------------------------------------------------------------------------- */
/*  Stage 8 cross-feature integration contracts                               */
/* -------------------------------------------------------------------------- */

test('all four arrangements agree on segment bounds, safe rate windows and independence', () => {
  const duration = 48;
  const longSegment = { start: 6, end: 30, length: 24 };
  const shortSegment = { start: 6, end: 9, length: 3 };
  assert.ok(MIN_SEGMENT_LENGTH >= 1 && SAFE_RATE_RANGE.min === 0.25 && SAFE_RATE_RANGE.max === 4);
  assert.deepEqual(ARRANGEMENTS, ['auto', 'fit', 'natural', 'continuous']);

  const auto = resolveArrangement({ arrangement: 'auto', segment: longSegment, duration, storySpeed: 1 });
  assert.equal(auto.mapping, 'fit');
  assert.equal(auto.rate, 1);

  const fit = resolveArrangement({ arrangement: 'fit', segment: longSegment, duration, storySpeed: 1 });
  assert.equal(fit.mapping, 'fit');
  assert.equal(fit.feasible, true);
  assert.ok(Math.abs(fit.rate - 0.5) < 1e-9);
  assert.equal(fit.warning, '');

  const fitAt2x = resolveArrangement({ arrangement: 'fit', segment: longSegment, duration, storySpeed: 2 });
  assert.ok(Math.abs(fitAt2x.rate - 1) < 1e-9);

  const fallback = resolveArrangement({ arrangement: 'fit', segment: shortSegment, duration, storySpeed: 1 });
  assert.equal(fallback.mapping, 'natural');
  assert.equal(fallback.requestedMapping, 'fit');
  assert.equal(fallback.feasible, false);
  assert.equal(fallback.rate, 1);
  assert.match(fallback.warning, /falls back to original tempo/);

  const natural = resolveArrangement({ arrangement: 'natural', segment: longSegment, duration, storySpeed: 1.5 });
  assert.equal(natural.mapping, 'natural');
  assert.equal(natural.rate, 1.5);

  const continuous = resolveArrangement({ arrangement: 'continuous', segment: longSegment, duration, storySpeed: 2 });
  assert.equal(continuous.mapping, 'continuous');
  assert.equal(continuous.rate, 2);
  assert.equal(expectedPosition(continuous, 10), null);
  assert.equal(planRate(continuous, 2), 2);

  /* Every mapped sample stays inside the chosen segment and the boundary wraps. */
  for (const [plan, start, end] of [[fit, 6, 30], [natural, 6, 30], [auto, 0, 48]]) {
    for (let t = 0; t < LOOP.duration; t += 0.37) {
      const position = expectedPosition(plan, t);
      assert.ok(position >= start - 1e-9 && position <= end + 1e-9, `t=${t.toFixed(2)} -> ${position}`);
    }
    assert.equal(expectedPosition(plan, LOOP.duration), start, 'cycle boundary returns to the segment start');
  }
  assert.ok(Math.abs(fitRate(1, 6, 30) - 0.5) < 1e-9);
  assert.equal(validateSegment(6, 7, duration).ok, false, 'segments shorter than the minimum are rejected');
  assert.equal(autoArrangement(30).mapping, 'natural');
  assert.equal(autoArrangement(60).mapping, 'fit');
});

test('timeline scenes, playback speeds and loop returns form one continuous 48 second journey', () => {
  assert.equal(LOOP.duration, 48);
  assert.equal(TIMELINE_DURATION, 48);
  assert.deepEqual(PLAYBACK_SPEEDS, [0.5, 1, 1.5, 2]);
  assert.equal(SCENES.length, 6);
  assert.deepEqual(SCENES.map((scene) => scene.id), [
    'cosmic-awakening',
    'floating-crystal-shards',
    'crystal-formation',
    'grand-bloom',
    'magical-lake',
    'starlight-return',
  ]);
  assert.equal(SCENES[0].start, 0);
  for (let i = 0; i < SCENES.length; i += 1) {
    const scene = SCENES[i];
    const nextStart = i < SCENES.length - 1 ? SCENES[i + 1].start : LOOP.duration;
    assert.ok(nextStart > scene.start, `${scene.id} starts before the next scene`);
    assert.equal(sceneIndexAt(scene.start), i);
    assert.equal(sceneIndexAt(nextStart - 0.001), i);
  }
  assert.equal(sceneIndexAt(LOOP.duration), 5, 'the seam clamps to the last scene');
  const beforeReturn = resolveReturn(LOOP.returnStart - 0.1);
  const duringReturn = resolveReturn(LOOP.returnStart + LOOP.returnDuration / 2);
  const seam = resolveReturn(LOOP.duration);
  assert.equal(beforeReturn.returning, false);
  assert.equal(duringReturn.returning, true);
  assert.ok(duringReturn.progress > 0.4 && duringReturn.progress < 0.6);
  assert.equal(seam.progress, 1, 'the seam completes the return choreography');
  assert.equal(seam.flower, 0);
  assert.ok(seam.cosmicRecovery > 0.5, 'cosmic sky recovers before the wrap');

  /* The clock API wraps speed-scaled playback cleanly across the seam. */
  const timeline = createLoopTimeline();
  timeline.seek(47.5);
  timeline.setSpeed(2);
  timeline.advance(0.5);
  const wrapped = timeline.snapshot();
  assert.equal(wrapped.cycleIndex, 1);
  assert.ok(wrapped.storyTime < 1.2 && wrapped.storyTime >= 0, `wrapped story time ${wrapped.storyTime}`);
  assert.equal(wrapped.paused, false);
  assert.equal(wrapped.speed, 2);
});

test('lyrics, captions and built-in poetic text integrate with the shared timing model', () => {
  const lrc = parseLrc([
    '[ti:Integration]',
    '[00:01.00]First line of the bloom',
    '[00:04.00]Second line of the bloom',
    '[00:09.50]Third line closes the night',
    '',
  ].join('\n'));
  assert.equal(lrc.lines.length, 3);
  const sorted = sortedTimedLines(lrc.lines);
  const atStart = resolveSortedTimedLines(sorted, 0);
  const atSecond = resolveSortedTimedLines(sorted, 4.1);
  const atEnd = resolveSortedTimedLines(sorted, 47.9);
  assert.equal(atStart.active, null, 'nothing is captioned before the first timestamp');
  assert.equal(atSecond.active.text, 'Second line of the bloom');
  assert.equal(atSecond.previous.text, 'First line of the bloom');
  assert.equal(atSecond.upcoming.text, 'Third line closes the night');
  assert.equal(atEnd.active.text, 'Third line closes the night');
  assert.equal(atEnd.upcoming, null);

  const txt = parseTxt(['Line one of the bloom', 'Line two of the bloom', ''].join('\n'));
  assert.equal(txt.length, 2);
  assert.ok(txt.every((line) => line.time === null), 'TXT lines start untimed');

  for (const track of SOUNDTRACKS) {
    const doc = getPoeticText(track.id);
    assert.ok(doc && doc.kind === 'poetic' && doc.lines.length >= 8, `${track.id} poetic text should cover the 48 s arc`);
    assert.match(doc.note, /not song lyrics/i);
    for (const line of doc.lines) {
      assert.ok(line.time >= 0 && line.time < LOOP.duration);
      const halves = splitLyricHalves(line.text);
      assert.ok(halves.left.length > 0 && halves.right.length > 0, `split halves for "${line.text}"`);
      const words = line.text.trim().split(/\s+/);
      const leftWords = halves.left.trim().split(/\s+/);
      const rightWords = halves.right.trim().split(/\s+/);
      assert.equal(leftWords.length + rightWords.length, words.length, 'no word is split');
      assert.deepEqual([...leftWords, ...rightWords], words);
    }
  }
});

/* -------------------------------------------------------------------------- */
/*  Accessibility, responsive and reduced-motion contracts                    */
/* -------------------------------------------------------------------------- */

test('stylesheet keeps focus-visible, touch targets, responsive breakpoints and reduced motion rules', () => {
  const controls = read('css/controls.css');
  const main = read('css/main.css');
  const reset = read('css/reset.css');
  assert.match(main, /\.sr-only\s*\{/);
  assert.match(main, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(reset, /box-sizing:\s*border-box/);
  assert.match(controls, /:focus-visible/);
  assert.match(controls, /\.cinema button:focus-visible/);
  assert.match(controls, /@media \(max-width: 680px\)/);
  assert.match(controls, /@media \(max-width: 360px\)/);
  assert.match(controls, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(controls, /min-height:\s*44px/);
  assert.match(controls, /touch-action:\s*manipulation/);
  assert.match(controls, /\.cinema-reactive/);
  assert.match(controls, /\.cinema-reactive\.is-disabled/);
  assert.match(controls, /\.cinema-captions/);
  assert.match(controls, /overflow-y:\s*auto/);
});

test('controls template keeps accessible groups, live captions and guarded reduced-motion states', () => {
  const controls = read('js/ui/controls.js');
  const main = read('js/main.js');
  assert.match(controls, /role="status"[\s\S]{0,80}aria-live="polite"[\s\S]{0,80}aria-atomic="true"/);
  assert.match(controls, /data-reactive-toggle[\s\S]{0,400}aria-pressed/);
  assert.match(controls, /aria-valuetext/);
  assert.match(controls, /data-captions[\s\S]{0,120}aria-hidden="true"/);
  assert.match(controls, /aria-keyshortcuts="C"/);
  assert.match(controls, /event\.key === 'Escape'/);
  assert.match(controls, /isTextEntryTarget\(event\.target\)/);
  assert.match(controls, /setAttribute\('inert'/);
  assert.match(controls, /classList\.toggle\('is-reduced-motion'/);
  assert.match(main, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(main, /if \(reduceMotion\)/);
  assert.equal(/\sonclick=|\sonchange=|\soninput=/i.test(controls), false, 'controls bind listeners in JS, not inline attributes');
});

test('browser verification harness exercises every required viewport and scenario family', () => {
  const harness = read('tools/browser-verify.mjs');
  for (const viewport of ['1440x900', '1280x720', '1024x768', '768x1024', '390x844', '320x640', '844x390']) {
    assert.ok(harness.includes(`'${viewport}'`) || harness.includes(`w: ${viewport.split('x')[0]}, h: ${viewport.split('x')[1]}`), `harness covers ${viewport}`);
  }
  for (const scenario of [
    'built-in playback',
    'custom MP3',
    'LRC',
    'split captions',
    'reduced-motion',
    'preview',
    'Continuous arrangement',
    'hidden tab',
    'repeated loop wraps',
    'no console or runtime errors',
  ]) {
    assert.ok(harness.includes(scenario), `harness covers ${scenario}`);
  }
  assert.match(harness, /--autoplay-policy=no-user-gesture-required/);
  assert.match(harness, /--mute-audio/);
  assert.match(harness, /Preferences|--user-data-dir/);
});

test('project documentation covers Stage 7 and Stage 8 workflows', () => {
  const readme = read('README.md');
  assert.match(readme, /Stage 7/);
  assert.match(readme, /Stage 8/);
  assert.ok(readme.includes('tests/stage8.test.mjs'));
  assert.ok(readme.includes('tools/browser-verify.mjs'));
  assert.ok(readme.includes('crystalbloom.audioReactive.v1'));
  assert.ok(readme.includes('node --test tests/*.test.mjs'));
});
