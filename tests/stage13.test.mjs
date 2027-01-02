import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { flowerLayoutFor } from '../js/scene/flower.js';
import { VISUAL_SAVED_STORAGE_KEY, VISUAL_STORAGE_KEY } from '../js/scene/visual-settings.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

const controls = read('js/ui/controls.js');
const css = read('css/controls.css');
const harness = read('tools/browser-verify.mjs');

function functionBody(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `${signature} should exist`);
  const bodyStart = start + signature.length - 1;
  assert.equal(source[bodyStart], '{', `${signature} should end at the function body brace`);
  let depth = 0;
  let opened = false;
  for (let i = bodyStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      depth += 1;
      opened = true;
    } else if (ch === '}') {
      depth -= 1;
      if (opened && depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Could not find end of ${signature}`);
}

const compact = (value) => value.replace(/\s+/g, '');

/* Pull the M13-A geometry tokens out of controls.css so the unit geometry
   assertions share a single source of truth with the stylesheet. */
function geometryTokens(source) {
  const marker = source.indexOf('/* M13-A: shared visual-surface geometry tokens');
  assert.ok(marker >= 0, 'M13-A geometry token block should exist');
  const start = source.indexOf('.cinema {', marker);
  assert.ok(start >= 0, 'M13-A token block should target .cinema');
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, 'M13-A token block should close');
  const block = source.slice(start + '.cinema {'.length, end);
  const tokens = {};
  for (const match of block.matchAll(/--(visual-[a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].replace(/\s+/g, ' ').trim();
  }
  return tokens;
}

function tokenPx(tokens, name) {
  const value = tokens[name];
  assert.match(value ?? '', /^\d+(?:\.\d+)?px$/, `${name} should be a px token`);
  return Number.parseFloat(value);
}

function tokenViewport(tokens, name) {
  const value = tokens[name];
  const match = /^(\d+(?:\.\d+)?)(vw|vh|dvh)$/.exec(value ?? '');
  assert.ok(match, `${name} should be a viewport-unit token`);
  return { amount: Number.parseFloat(match[1]), axis: match[2] === 'vw' ? 'w' : 'h' };
}

function panelGeometryFor(width, height, tokens) {
  const edgeDefault = tokenPx(tokens, 'visual-edge-default');
  const edgeCompact = tokenPx(tokens, 'visual-edge-compact');
  const toggle = tokenPx(tokens, 'visual-toggle-size');
  const shellGap = tokenPx(tokens, 'visual-shell-gap');
  const panelGap = tokenPx(tokens, 'visual-panel-gap');
  const bloomGap = tokenPx(tokens, 'visual-panel-bloom-gap');
  const maxWidth = tokenPx(tokens, 'visual-panel-max-width');
  const maxHeight = tokenPx(tokens, 'visual-panel-max-height');
  const minHeight = tokenPx(tokens, 'visual-panel-min-height');
  const landscapeReserve = tokenPx(tokens, 'visual-panel-landscape-reserve');
  const shortReserve = tokenPx(tokens, 'visual-panel-short-reserve');
  const halfX = tokenViewport(tokens, 'visual-bloom-half-x');
  const halfY = tokenViewport(tokens, 'visual-bloom-half-y');
  const spaceX = tokenViewport(tokens, 'visual-bloom-space-x');
  const spaceY = tokenViewport(tokens, 'visual-bloom-space-y');
  const floorMin = tokenPx(tokens, 'visual-bloom-floor-min');
  const floorVh = tokenViewport(tokens, 'visual-bloom-floor-vh');
  const cyDefault = tokenViewport(tokens, 'visual-bloom-cy-default');
  const cyTall = tokenViewport(tokens, 'visual-bloom-cy-tall');

  const half = Math.min((width * halfX.amount) / 100, (height * halfY.amount) / 100);
  const spaceBelow = Math.min((width * spaceX.amount) / 100, (height * spaceY.amount) / 100);
  const floor = Math.max(floorMin, (height * floorVh.amount) / 100);
  const tall = height >= width * 1.3;
  const preferredCy = (height * (tall ? cyTall.amount : cyDefault.amount)) / 100;
  const cy = Math.min(preferredCy, height - spaceBelow - floor);
  const bloomTop = cy - half;

  const portrait = height >= width;
  const compactEdges = portrait || width <= 680;
  const edgeLeft = compactEdges ? edgeCompact : edgeDefault;
  const edgeRight = compactEdges ? edgeCompact : edgeDefault;
  let edgeTop = compactEdges ? edgeCompact : edgeDefault;
  if (!portrait && height <= 560) edgeTop = edgeCompact;

  if (portrait) {
    const panelWidth = Math.min(
      maxWidth,
      width - edgeLeft - edgeRight - toggle - shellGap,
    );
    const left = edgeLeft + toggle + shellGap;
    const top = edgeTop;
    const maxHeightValue = Math.max(minHeight, bloomTop - edgeTop - bloomGap);
    return {
      orientation: 'portrait',
      left,
      top,
      right: left + panelWidth,
      bottom: top + maxHeightValue,
      width: panelWidth,
      maxHeight: maxHeightValue,
      bloomTop,
      half,
      panelGap,
      bloomGap,
      minHeight,
      edgeLeft,
      edgeRight,
      edgeTop,
    };
  }

  const short = height <= 560;
  const panelWidth = Math.min(maxWidth, width / 2 - half - edgeLeft - panelGap);
  const left = edgeLeft;
  const top = edgeTop + toggle + shellGap;
  const maxHeightValue = short
    ? height - shortReserve
    : Math.min(maxHeight, height - landscapeReserve);
  return {
    orientation: 'landscape',
    short,
    left,
    top,
    right: left + panelWidth,
    bottom: top + maxHeightValue,
    width: panelWidth,
    maxHeight: maxHeightValue,
    bloomTop,
    half,
    panelGap,
    bloomGap,
    minHeight,
    edgeLeft,
    edgeRight,
    edgeTop,
  };
}

/* -------------------------------------------------------------------------- */
/*  M13-A — dedicated floating visual settings surface                        */
/* -------------------------------------------------------------------------- */

test('M13-A template offers a top-left visual toggle and floating panel outside the bottom panel', () => {
  assert.match(controls, /class="cinema-visual-shell" data-visual-shell/);
  assert.match(controls, /class="cinema-visual-toggle"/);
  assert.match(controls, /data-action="toggle-visual"/);
  assert.match(controls, /aria-expanded="false"[\s\S]{0,120}aria-controls="cinema-visual-panel"/);
  assert.match(controls, /aria-label="Show visual settings"[\s\S]{0,80}title="Show visual settings"/);
  assert.match(controls, /class="cinema-visual-toggle__label">Visual settings<\/span>/);

  assert.match(controls, /<section\s+class="cinema-visual-panel"\s+id="cinema-visual-panel"\s+data-visual-panel\s+aria-label="Visual settings"\s+hidden\s+inert/);
  assert.match(controls, /class="cinema-visual"[\s\S]{0,80}data-visual[\s\S]{0,120}role="group"[\s\S]{0,120}aria-labelledby="cinema-visual-label"/);
  assert.match(controls, /id="cinema-visual-presets-label"/);
  assert.match(controls, /data-visual-active/);
  assert.match(controls, /data-visual-description/);
  assert.match(controls, /data-visual-save|data-action="visual-save"/);
  assert.match(controls, /data-action="visual-restore"/);
  assert.match(controls, /data-action="visual-reset"/);
  assert.match(controls, /data-visual-status[\s\S]{0,120}role="status"[\s\S]{0,120}aria-live="polite"/);

  const visualPanelStart = controls.indexOf('class="cinema-visual-panel"');
  const musicShellStart = controls.indexOf('class="cinema-music-shell"');
  const musicPanelStart = controls.indexOf('class="cinema-music-panel"');
  const mainStart = controls.indexOf('data-cinema-main');
  const bottomPanelStart = controls.indexOf('class="cinema-panel"');
  const reactiveStart = controls.indexOf('class="cinema-reactive"');
  const musicStart = controls.indexOf('class="cinema-music"');
  assert.ok(visualPanelStart > 0 && visualPanelStart < musicShellStart, 'visual surface is mounted before the music surface');
  assert.ok(musicShellStart < musicPanelStart && musicPanelStart < mainStart, 'music surface is mounted before the bottom dock wrapper');
  assert.ok(musicPanelStart < reactiveStart && reactiveStart < musicStart && musicStart < mainStart);
  assert.ok(mainStart < bottomPanelStart);

  const floatingBlock = controls.slice(visualPanelStart, musicShellStart);
  for (const hook of [
    'data-visual\n',
    'data-visual-active',
    'data-visual-description',
    'visualPresetButtons()',
    'visualGroupsTemplate()',
    'data-action="visual-save"',
    'data-action="visual-restore"',
    'data-action="visual-reset"',
    'data-visual-status',
  ]) {
    assert.ok(floatingBlock.includes(hook), `floating panel preserves ${hook}`);
  }
  assert.ok(controls.includes('data-visual-group="${groupKey}"'));
  assert.ok(controls.includes('data-visual-field="${groupKey}.${fieldKey}"'));
  assert.ok(controls.includes('data-visual-value="${groupKey}.${fieldKey}"'));
  assert.ok(controls.includes('data-visual-preset="${id}"'));
  const bottomBlock = controls.slice(bottomPanelStart, controls.indexOf('class="cinema-captions"'));
  assert.equal(bottomBlock.includes('data-visual'), false, 'bottom panel no longer owns the visual section');
  assert.equal(bottomBlock.includes('data-reactive'), false, 'bottom panel no longer owns the reactive section');
  assert.equal(bottomBlock.includes('data-music'), false, 'bottom panel no longer owns the music section');
  const musicBlock = controls.slice(musicPanelStart, mainStart);
  assert.match(musicBlock, /data-reactive/);
  assert.match(musicBlock, /data-music\n/);
  assert.ok(controls.slice(musicStart).startsWith('class="cinema-music"'));
  assert.ok(controls.indexOf('data-music\n') > musicStart, 'music controls remain inside the floating music panel');
  assert.ok(controls.indexOf('data-reactive\n') < controls.indexOf('class="cinema-music"'), 'audio reactive stays inside the Music surface');
});

test('M13-A visual panel open/close wiring handles ARIA, inert, focus and Escape', () => {
  assert.match(controls, /let panelOpen = false;\s*\n\s*let visualPanelOpen = false;\s*\n\s*let concealed = false;/);
  const setPanel = functionBody(controls, 'function setPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setPanel, /if \(nextOpen && visualPanelOpen\) \{/);
  assert.match(setPanel, /els\.visualPanel\.contains\(document\.activeElement\)/);
  assert.match(setPanel, /els\.panelToggle\.focus\(\{ preventScroll: true \}\)/);
  assert.match(setPanel, /setVisualPanelOpen\(false, \{ restoreFocus: false \}\)/);
  const panelSwitchFocus = setPanel.indexOf('els.panelToggle.focus({ preventScroll: true })');
  const panelCloseVisual = setPanel.indexOf('setVisualPanelOpen(false, { restoreFocus: false })');
  assert.ok(panelSwitchFocus > 0 && panelCloseVisual > panelSwitchFocus, 'focus moves to the new toggle before the old visual panel is hidden');
  assert.match(setPanel, /nextOpen === false &&\s*restoreFocus/);

  const setVisual = functionBody(controls, 'function setVisualPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setVisual, /const nextOpen = Boolean\(open\);/);
  assert.match(setVisual, /if \(nextOpen && panelOpen\) \{/);
  assert.match(setVisual, /els\.panel\.contains\(document\.activeElement\)/);
  assert.match(setVisual, /setPanelOpen\(false, \{ restoreFocus: false \}\)/);
  assert.match(setVisual, /nextOpen === false &&\s*restoreFocus/);
  const switchFocusIndex = setVisual.indexOf('els.visualToggle.focus({ preventScroll: true })');
  const switchClosePanelIndex = setVisual.indexOf('setPanelOpen(false, { restoreFocus: false })');
  assert.ok(switchFocusIndex > 0 && switchClosePanelIndex > switchFocusIndex, 'focus moves to the visual toggle before the old bottom panel is hidden');
  const focusIndex = setVisual.lastIndexOf('els.visualToggle.focus({ preventScroll: true })');
  const hideIndex = setVisual.indexOf('els.visualPanel.hidden = !visualPanelOpen');
  assert.ok(focusIndex > switchFocusIndex && hideIndex > focusIndex, 'focus returns to the toggle before the surface is hidden');
  assert.match(setVisual, /els\.visualPanel\.hidden = !visualPanelOpen/);
  assert.match(setVisual, /els\.visualPanel\.removeAttribute\('inert'\)/);
  assert.match(setVisual, /els\.visualPanel\.setAttribute\('inert', ''\)/);
  assert.match(setVisual, /els\.visualPanel\.removeAttribute\('aria-hidden'\)/);
  assert.match(setVisual, /els\.visualPanel\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(setVisual, /els\.visualToggle\.setAttribute\('aria-expanded', String\(visualPanelOpen\)\)/);
  assert.match(setVisual, /'Show visual settings'/);
  assert.match(setVisual, /'Hide visual settings'/);
  assert.match(setVisual, /root\.classList\.toggle\('is-visual-open', visualPanelOpen\)/);

  assert.match(controls, /if \(els\.visualToggle\) \{\s*\n\s*els\.visualToggle\.addEventListener\('click', \(\) => \{\s*\n\s*setVisualPanelOpen\(!visualPanelOpen\);/);
  assert.match(controls, /els\.visualToggle\.addEventListener/);

  const keydownHandler = functionBody(controls, "function handleKeydown(event) {");
  const visualEsc = keydownHandler.indexOf('else if (visualPanelOpen)');
  const panelEsc = keydownHandler.indexOf('else if (panelOpen)');
  assert.ok(visualEsc > 0 && panelEsc > visualEsc, 'Escape closes the visual surface before the bottom panel');
  assert.match(keydownHandler.slice(visualEsc, panelEsc), /setVisualPanelOpen\(false\)/);
  assert.match(keydownHandler.slice(visualEsc, panelEsc), /els\.visualToggle\.focus\(\{ preventScroll: true \}\)/);

  const setConcealed = functionBody(controls, 'function setConcealed(next) {');
  assert.match(setConcealed, /setVisualPanelOpen\(false\)/);
  assert.match(setConcealed, /els\.visualShell\.setAttribute\('inert', ''\)/);
  assert.match(setConcealed, /els\.visualShell\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(setConcealed, /els\.visualShell\.removeAttribute\('inert'\)/);
  assert.match(setConcealed, /els\.visualShell\.removeAttribute\('aria-hidden'\)/);

  const init = controls.slice(controls.indexOf('updateFullscreenButton();'));
  assert.match(init, /setPanelOpen\(false\);\s*\n\s*setVisualPanelOpen\(false\);/);
  assert.match(controls, /closeVisualPanel: \(\) => setVisualPanelOpen\(false\)/);
});

test('M13-A floating surface styles cover glass, safe areas, responsive clearance, touch and reduced motion', () => {
  const tokens = geometryTokens(css);
  assert.ok(tokens['visual-edge-left'] && tokens['visual-edge-right'] && tokens['visual-edge-top']);
  assert.equal(compact(tokens['visual-edge-left']), compact('max(var(--visual-edge-default), env(safe-area-inset-left, 0px))'));
  assert.equal(compact(tokens['visual-edge-right']), compact('max(var(--visual-edge-default), env(safe-area-inset-right, 0px))'));
  assert.equal(compact(tokens['visual-edge-top']), compact('calc(var(--visual-edge-default) + env(safe-area-inset-top, 0px))'));
  assert.equal(compact(tokens['visual-panel-landscape-width']), compact('min(var(--visual-panel-max-width), calc(50vw - var(--visual-bloom-half) - var(--visual-edge-left) - var(--visual-panel-gap)))'));
  assert.equal(compact(tokens['visual-panel-landscape-max-height']), compact('min(var(--visual-panel-max-height), calc(100dvh - var(--visual-panel-landscape-reserve) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))'));
  assert.equal(compact(tokens['visual-panel-short-max-height']), compact('calc(100dvh - var(--visual-panel-short-reserve) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))'));
  assert.equal(compact(tokens['visual-panel-portrait-max-height']), compact('max(var(--visual-panel-min-height), calc(var(--visual-bloom-top) - var(--visual-edge-top) - var(--visual-panel-bloom-gap)))'));
  assert.match(css, /@media \(orientation: portrait\) and \(max-aspect-ratio: 10\/13\)\s*\{[\s\S]*?\.cinema\s*\{[\s\S]*?--visual-bloom-cy:\s*min\([\s\S]*?var\(--visual-bloom-cy-tall\)/);

  assert.match(css, /\.cinema-visual-shell\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?top:\s*var\(--visual-edge-top\);[\s\S]*?left:\s*var\(--visual-edge-left\);[\s\S]*?pointer-events:\s*none;/);
  assert.match(css, /\.cinema\.is-concealed \.cinema-visual-shell\s*\{[\s\S]*?visibility:\s*hidden;[\s\S]*?opacity:\s*0;/);

  assert.match(css, /\.cinema-visual-toggle\s*\{[\s\S]*?min-width:\s*var\(--visual-toggle-size\);[\s\S]*?min-height:\s*var\(--visual-toggle-size\);[\s\S]*?pointer-events:\s*auto;[\s\S]*?touch-action:\s*manipulation;/);
  assert.match(css, /\.cinema-visual-toggle\[aria-expanded="true"\]/);
  assert.match(css, /\.cinema button:focus-visible/);

  assert.match(css, /\.cinema-visual-panel\s*\{[\s\S]*?container-type:\s*inline-size;[\s\S]*?width:\s*var\(--visual-panel-landscape-width\);[\s\S]*?max-height:\s*var\(--visual-panel-landscape-max-height\);[\s\S]*?overflow-y:\s*auto;[\s\S]*?overscroll-behavior:\s*contain;[\s\S]*?pointer-events:\s*auto;/);
  assert.match(css, /\.cinema-visual-panel\s*\{[\s\S]*?-webkit-backdrop-filter:\s*blur\([\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.cinema-visual-panel\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(css, /@container visual-panel \(max-width: 420px\)\s*\{[\s\S]*?\.cinema-visual__preset-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);[\s\S]*?\.cinema-visual__groups\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?\.cinema-visual__actions\s*\{[\s\S]*?flex-direction:\s*column;/);

  assert.match(css, /@media \(orientation: landscape\)\s*\{[\s\S]*?\.cinema\.is-visual-open \.cinema-captions\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, var\(--caption-col\)\);[\s\S]*?justify-content:\s*end;[\s\S]*?\.cinema\.is-visual-open \.cinema-captions__stage,\s*\n\s*\.cinema\.is-visual-open \.cinema-captions__line\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?\.cinema\.is-visual-open \.cinema-captions__half,\s*\n\s*\.cinema\.is-visual-open \.cinema-captions__half--left,\s*\n\s*\.cinema\.is-visual-open \.cinema-captions__half--right\s*\{[\s\S]*?grid-column:\s*1;[\s\S]*?text-align:\s*right;/);

  assert.match(css, /@media \(orientation: portrait\)\s*\{[\s\S]*?\.cinema-visual-shell\s*\{[\s\S]*?top:\s*var\(--visual-edge-top\);[\s\S]*?left:\s*var\(--visual-edge-left\);[\s\S]*?right:\s*var\(--visual-edge-right\);[\s\S]*?max-width:\s*none;[\s\S]*?flex-direction:\s*row;[\s\S]*?align-items:\s*flex-start;[\s\S]*?\.cinema-visual-panel\s*\{[\s\S]*?flex:\s*1 1 var\(--visual-panel-max-width\);[\s\S]*?width:\s*auto;[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*var\(--visual-panel-max-width\);[\s\S]*?max-height:\s*var\(--visual-panel-portrait-max-height\);[\s\S]*?\.cinema\.is-visual-open \.cinema-captions\s*\{[\s\S]*?display:\s*none;/);
  assert.match(css, /@media \(orientation: landscape\) and \(max-height: 560px\)\s*\{[\s\S]*?--visual-edge-top:\s*calc\(var\(--visual-edge-compact\) \+ env\(safe-area-inset-top,\s*0px\)\);[\s\S]*?\.cinema-visual-panel\s*\{[\s\S]*?max-height:\s*var\(--visual-panel-short-max-height\);/);
  assert.match(css, /@media \(max-width: 680px\)\s*\{[\s\S]*?--visual-edge-left:\s*max\(var\(--visual-edge-compact\), env\(safe-area-inset-left,\s*0px\)\);[\s\S]*?\.cinema-visual-toggle\s*\{[\s\S]*?width:\s*var\(--visual-toggle-size\);[\s\S]*?\.cinema-visual-toggle__label\s*\{[\s\S]*?display:\s*none;/);
  assert.match(css, /@media \(max-width: 680px\)\s*\{[\s\S]*?\.cinema-visual__preset\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?\.cinema-visual__groups\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?\.cinema-visual__range\s*\{[\s\S]*?height:\s*44px;[\s\S]*?\.cinema-visual__actions \.cinema-chip\s*\{[\s\S]*?min-height:\s*44px;/);

  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-visual-shell,\s*\n\s*\.cinema\.is-reduced-motion \.cinema-visual-toggle,\s*\n\s*\.cinema\.is-reduced-motion \.cinema-visual-panel,/);
  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-visual-panel \*/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{[\s\S]*?\.cinema-visual__preset,\s*\n\s*\.cinema-visual__summary,[\s\S]*?min-height:\s*44px;/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{[\s\S]*?\.cinema-visual__range\s*\{\s*height:\s*44px;/);
  assert.match(css, /\.cinema-visual__range\s*\{\s*touch-action:\s*pan-y;/);
});

test('M13-A responsive geometry shares CSS tokens and keeps the panel usable and clear of the bloom', () => {
  const tokens = geometryTokens(css);
  const viewports = [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 720],
    [1024, 768],
    [2560, 1080],
    [768, 1024],
    [390, 844],
    [375, 812],
    [320, 640],
    [844, 390],
  ];
  for (const [width, height] of viewports) {
    const label = `${width}x${height}`;
    const layout = flowerLayoutFor(width, height);
    const panel = panelGeometryFor(width, height, tokens);
    assert.ok(Math.abs(panel.half - layout.halfExtent) < 0.01, `${label} CSS bloom half-extent tokens match flowerLayoutFor`);
    assert.ok(Math.abs(panel.bloomTop - (layout.cy - layout.halfExtent)) < 0.01, `${label} CSS bloom position tokens match flowerLayoutFor`);
    assert.ok(panel.width >= 180, `${label} panel keeps a usable minimum width`);
    assert.ok(panel.maxHeight >= 80 && panel.maxHeight >= panel.minHeight - 0.01, `${label} panel keeps a usable minimum height`);
    assert.ok(panel.left >= panel.edgeLeft - 0.01 && panel.right <= width - panel.edgeRight + 0.01, `${label} panel respects horizontal safe edges`);
    assert.ok(panel.top >= panel.edgeTop - 0.01 && panel.bottom <= height + 0.01, `${label} panel stays inside vertical bounds`);
    if (panel.orientation === 'portrait') {
      const bloomTop = layout.cy - layout.halfExtent;
      assert.ok(panel.maxHeight >= 120, `${label} portrait top-strip panel keeps a usable height (${panel.maxHeight.toFixed(1)}px)`);
      assert.ok(panel.bottom <= bloomTop - panel.bloomGap + 0.01, `${label} portrait panel clears the bloom vertically (gap=${(bloomTop - panel.bottom).toFixed(1)}px)`);
    } else {
      const bloomLeft = layout.cx - layout.halfExtent;
      assert.ok(panel.right <= bloomLeft - panel.panelGap + 0.01, `${label} landscape side column clears the bloom (gap=${(bloomLeft - panel.right).toFixed(1)}px)`);
    }
  }
});

test('M13-A preserves visual settings functionality, storage keys and audio-reactive independence', () => {
  assert.equal(VISUAL_STORAGE_KEY, 'crystalbloom.visualSettings.v1');
  assert.equal(VISUAL_SAVED_STORAGE_KEY, 'crystalbloom.visualSettings.custom.v1');
  assert.equal(/crystalbloom\.audioReactive/.test(controls), false, 'controls never touches the audio-reactive storage key');
  assert.match(controls, /function handleVisualPreset\(/);
  assert.match(controls, /function handleVisualSave\(/);
  assert.match(controls, /function handleVisualRestore\(/);
  assert.match(controls, /function handleVisualReset\(/);
  assert.match(controls, /function commitVisualSettings\(next, status = null, persist = true\)/);
  assert.match(controls, /clock\.setVisualSettings\(normalized\)/);
  assert.match(controls, /clock\.previewVisualSettings\(normalized\)/);
  assert.match(controls, /clock\.resetVisualSettings\(\)/);
  assert.match(controls, /clock\.saveCustomVisualSettings\(\)/);
  assert.match(controls, /clock\.restoreSavedVisualSettings\(\)/);
  assert.match(controls, /data-visual-preset="\$\{id\}"/);
  assert.match(controls, /Save custom configuration/);
  assert.match(controls, /Restore saved configuration/);
  assert.match(controls, /Reset to original defaults/);
  assert.match(controls, /Custom configuration saved\./);
  assert.match(controls, /Saved custom configuration restored\./);
  assert.match(controls, /Original defaults restored\./);
  assert.match(controls, /from '\.\.\/scene\/visual-settings\.js\?v=\d+'/);
  assert.match(read('js/main.js'), /from '\.\/ui\/controls\.js\?v=31'/);
  assert.match(read('index.html'), /css\/controls\.css\?v=27/);
  assert.match(read('index.html'), /js\/main\.js\?v=36/);
});

test('M13-A browser verification exercises the dedicated floating surface and bloom clearance', () => {
  for (const needle of [
    'openVisualPanel',
    'closeVisualPanel',
    'data-action="toggle-visual"',
    '#cinema-visual-panel',
    'visualPanelScrollTop',
    'flowerLayoutFor',
    'overlapsBloom',
    'visualInsideBottomPanel',
    'visualExpanded',
    'ui-${vp.name}-visual.png',
    'Hide interface conceals, inerts and closes the visual settings shell',
    'closing visual settings from a focused control returns focus to its toggle',
    'Escape closes the visual panel, inerts it and restores focus to the visual toggle',
    'is-visual-open',
    'landscape captions stay visible in the right column clear of the open visual panel and central bloom',
    'portrait visual settings keep captions out of the compact top strip while the panel is open',
    'portrait captions return after closing visual settings',
    'visual panel scroll clamps at its bounds and contains overscroll without moving the page',
    'switching directly from the bottom panel to visual settings hands focus to the visual toggle',
    'switching directly back from visual settings to the bottom panel hands focus to the panel toggle',
  ]) {
    assert.ok(harness.includes(needle), `browser harness should cover ${needle}`);
  }
});
