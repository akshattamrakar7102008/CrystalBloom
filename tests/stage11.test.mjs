import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  DEFAULT_VISUAL_SETTINGS,
  VISUAL_STORAGE_KEY,
  applyVisualPreset,
  loadVisualSettings,
  resetVisualSettings,
  saveVisualSettings,
} from '../js/scene/visual-settings.js';
import {
  REACTIVE_STORAGE_KEY,
  loadReactiveSettings,
  saveReactiveSettings,
} from '../js/audio/reactive-settings.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

function walk(dir, predicate, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const JS_FILES = walk(path.join(ROOT, 'js'), (file) => file.endsWith('.js'));
const rel = (file) => path.relative(ROOT, file).replace(/\\/g, '/');

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

function relativeLuminance([r, g, b]) {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* -------------------------------------------------------------------------- */
/*  M12-C production hygiene and storage independence                         */
/* -------------------------------------------------------------------------- */

test('production modules contain no browser-test harness hooks or debug output', () => {
  assert.ok(JS_FILES.length >= 20, 'expected the full production module graph');
  for (const file of JS_FILES) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/\bwindow\.__cb\b|\b__audioProbe\b|\b__proof[A-Z]/.test(source), false, `${rel(file)} must not depend on harness globals`);
    assert.equal(/\bconsole\.(?:log|debug|info|warn|error|trace|assert)\s*\(/.test(source), false, `${rel(file)} must not write debug console output`);
    assert.equal(/\bdebugger\b/.test(source), false, `${rel(file)} must not contain debugger statements`);
  }
});

test('toggling audio reactivity off never resets or persists visual settings', () => {
  const controls = read('js/ui/controls.js');
  assert.doesNotMatch(controls, /window\.__cb/);
  const setterStart = controls.indexOf('function setReactiveSettings(');
  const setterEnd = controls.indexOf('function syncSavedVisualState(', setterStart);
  assert.ok(setterStart > 0 && setterEnd > setterStart, 'setReactiveSettings function should be present');
  const setter = controls.slice(setterStart, setterEnd);
  assert.doesNotMatch(setter, /resetVisualSettings|setVisualSettings|previewVisualSettings|saveVisualSettings|localStorage/);

  const toggleStart = controls.indexOf('if (els.reactiveToggle) {');
  const toggleEnd = controls.indexOf('for (const button of els.reactivePresets)', toggleStart);
  assert.ok(toggleStart > 0 && toggleEnd > toggleStart, 'reactive toggle listener should be present');
  const toggle = controls.slice(toggleStart, toggleEnd);
  assert.doesNotMatch(toggle, /resetVisualSettings|setVisualSettings|previewVisualSettings|localStorage|__cb/);

  const resetStart = controls.indexOf('function handleVisualReset() {');
  const resetEnd = controls.indexOf('function updateMusic(', resetStart);
  assert.ok(resetStart > 0 && resetEnd > resetStart, 'handleVisualReset should be present');
  const resetHandler = controls.slice(resetStart, resetEnd);
  assert.match(resetHandler, /clock\.resetVisualSettings\(\)/);
  assert.doesNotMatch(controls.replace(resetHandler, ''), /resetVisualSettings/, 'only the explicit visual Reset action may reset visual settings');
});

test('visual and audio-reactive storage keys remain independent through saves and reset', () => {
  const storage = memoryStorage();
  const visual = applyVisualPreset('celestial-night');
  const reactive = { enabled: false, preset: 'subtle', intensity: 0.42 };
  assert.equal(saveVisualSettings(storage, visual), true);
  assert.equal(saveReactiveSettings(storage, reactive), true);
  assert.deepEqual(loadVisualSettings(storage), visual);
  assert.deepEqual(loadReactiveSettings(storage), reactive);

  resetVisualSettings(storage);
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null);
  assert.deepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(loadReactiveSettings(storage), reactive, 'visual reset must not touch audio reactivity');
  assert.ok(storage.getItem(REACTIVE_STORAGE_KEY) !== null);

  saveReactiveSettings(storage, { ...reactive, enabled: true });
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null, 'reactive save must not write visual settings');
});

/* -------------------------------------------------------------------------- */
/*  M12-C focus management, contrast and asset integrity                     */
/* -------------------------------------------------------------------------- */

test('closing the panel returns focus inside it to the panel toggle before hiding', () => {
  const controls = read('js/ui/controls.js');
  const start = controls.indexOf('function setPanelOpen(open, { restoreFocus = true } = {}) {');
  const end = controls.indexOf('function setConcealed(next)', start);
  assert.ok(start > 0 && end > start, 'setPanelOpen function should be present');
  const body = controls.slice(start, end);
  assert.match(body, /els\.panel\.contains\(document\.activeElement\)/);
  assert.match(body, /els\.panelToggle\.focus\(\{ preventScroll: true \}\)/);
  assert.match(body, /els\.panel\.hidden = !panelOpen/);
  assert.ok(
    body.indexOf('els.panel.contains(document.activeElement)') < body.indexOf('els.panel.hidden = !panelOpen'),
    'focus must move out of the panel before it is hidden',
  );
});

test('informational text colors meet WCAG AA contrast on dark panel and dock surfaces', () => {
  const css = read('css/controls.css');
  const matches = [...css.matchAll(/^\s*color:\s*rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\s*\);/gm)];
  assert.ok(matches.length >= 40, 'expected the CSS text color palette');
  const surfaces = [
    [18, 35, 76],
    [3, 8, 22],
  ];
  for (const match of matches) {
    const alpha = Number(match[4]);
    assert.ok(alpha >= 0.62, `text alpha ${alpha} is below the M12-C floor: ${match[0].trim()}`);
    const color = [Number(match[1]), Number(match[2]), Number(match[3])];
    for (const surface of surfaces) {
      const effective = color.map((c, i) => c * alpha + surface[i] * (1 - alpha));
      const ratio = contrastRatio(effective, surface);
      assert.ok(ratio >= 4.5, `${match[0].trim()} contrast ${ratio.toFixed(2)} on rgb(${surface.join(',')})`);
    }
  }
  const restoreRule = css.match(/\.cinema-restore\s*\{[\s\S]*?\}/);
  assert.ok(restoreRule, 'restore button rule should exist');
  const opacity = Number(restoreRule[0].match(/opacity:\s*([0-9.]+)/)[1]);
  assert.ok(opacity >= 0.8, `restore button opacity ${opacity} is too faint`);
});

test('local document, stylesheet and soundtrack references resolve to bundled files', () => {
  const html = read('index.html');
  const htmlRefs = [...html.matchAll(/(?:href|src)="((?:css|js|assets)\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(htmlRefs.length >= 6);
  for (const ref of htmlRefs) {
    const file = path.join(ROOT, ref.split('?')[0]);
    assert.ok(existsSync(file) && statSync(file).isFile(), `index.html references missing ${ref}`);
  }
  assert.equal(/https?:\/\//.test(html), false, 'no external document requests');

  for (const cssFile of ['css/main.css', 'css/controls.css', 'css/reset.css']) {
    const css = read(cssFile);
    assert.equal(/https?:\/\//.test(css), false, `${cssFile} must not reference external resources`);
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const ref = match[1].trim();
      if (/^(?:data:|#)/.test(ref)) continue;
      const file = path.resolve(ROOT, 'css', ref);
      assert.ok(existsSync(file) && statSync(file).isFile(), `${cssFile} references missing ${ref}`);
    }
  }

  for (const asset of [
    'assets/favicon.svg',
    'assets/grain.svg',
    'assets/music/cosmic-awakening.mp3',
    'assets/music/crystal-dreams.mp3',
    'assets/music/celestial-bloom.mp3',
  ]) {
    assert.ok(existsSync(path.join(ROOT, asset)), `missing bundled asset ${asset}`);
  }
});
