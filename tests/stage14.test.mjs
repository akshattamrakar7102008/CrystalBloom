import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { flowerLayoutFor } from '../js/scene/flower.js';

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

function visualTokens(source) {
  const marker = source.indexOf('/* M13-A: shared visual-surface geometry tokens');
  assert.ok(marker >= 0, 'M13-A geometry token block should exist');
  const start = source.indexOf('.cinema {', marker);
  const end = source.indexOf('\n}', start);
  const block = source.slice(start + '.cinema {'.length, end);
  const tokens = {};
  for (const match of block.matchAll(/--(visual-[a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].replace(/\s+/g, ' ').trim();
  }
  return tokens;
}

function musicTokens(source) {
  const marker = source.indexOf('/* ---- M13-B: dedicated top-right Music & Audio Reactive surface');
  assert.ok(marker >= 0, 'M13-B token block should exist');
  const start = source.indexOf('.cinema {', marker);
  assert.ok(start >= 0, 'M13-B token block should target .cinema');
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, 'M13-B token block should close');
  const block = source.slice(start + '.cinema {'.length, end);
  const tokens = {};
  for (const match of block.matchAll(/--(music-[a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].replace(/\s+/g, ' ').trim();
  }
  return tokens;
}

function tokenPx(tokens, name) {
  assert.match(tokens[name] ?? '', /^\d+(?:\.\d+)?px$/, `${name} should be a px token`);
  return Number.parseFloat(tokens[name]);
}

function tokenViewport(tokens, name) {
  const match = /^(\d+(?:\.\d+)?)(vw|vh|dvh)$/.exec(tokens[name] ?? '');
  assert.ok(match, `${name} should be a viewport-unit token`);
  return { amount: Number.parseFloat(match[1]), axis: match[2] === 'vw' ? 'w' : 'h' };
}

/* Mirror the M13-B CSS music-surface geometry from the shared tokens. */
function musicGeometryFor(width, height, tokens) {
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
  const bloomLeft = width / 2 - half;
  const bloomRight = width / 2 + half;

  const portrait = height >= width;
  const compactEdges = portrait || width <= 680;
  const edgeLeft = compactEdges ? edgeCompact : edgeDefault;
  const edgeRight = compactEdges ? edgeCompact : edgeDefault;
  let edgeTop = compactEdges ? edgeCompact : edgeDefault;
  if (!portrait && height <= 560) edgeTop = edgeCompact;

  if (portrait) {
    const available = width - edgeLeft - edgeRight - 2 * (toggle + shellGap);
    const panelWidth = Math.min(maxWidth, available);
    const panelRight = width - edgeRight - toggle - shellGap;
    const left = panelRight - panelWidth;
    const top = edgeTop;
    const maxHeightValue = Math.max(minHeight, bloomTop - edgeTop - bloomGap);
    return {
      orientation: 'portrait',
      left,
      top,
      right: panelRight,
      bottom: top + maxHeightValue,
      width: panelWidth,
      maxHeight: maxHeightValue,
      bloomTop,
      half,
      panelGap,
      bloomGap,
      edgeLeft,
      edgeRight,
      edgeTop,
    };
  }

  const short = height <= 560;
  const panelWidth = Math.min(maxWidth, width / 2 - half - edgeRight - panelGap);
  const right = width - edgeRight;
  const left = right - panelWidth;
  const top = edgeTop + toggle + shellGap;
  const visualMaxHeight = short
    ? height - shortReserve
    : Math.min(maxHeight, height - landscapeReserve);
  const maxHeightValue = visualMaxHeight - toggle - shellGap;
  return {
    orientation: 'landscape',
    short,
    left,
    top,
    right,
    bottom: top + maxHeightValue,
    width: panelWidth,
    maxHeight: maxHeightValue,
    bloomTop,
    bloomLeft,
    bloomRight,
    half,
    panelGap,
    bloomGap,
    edgeLeft,
    edgeRight,
    edgeTop,
  };
}

/* -------------------------------------------------------------------------- */
/*  M13-B — dedicated top-right Music & Audio Reactive surface                */
/* -------------------------------------------------------------------------- */

test('M13-B template offers a top-right Music toggle and floating panel outside the bottom panel', () => {
  assert.match(controls, /class="cinema-music-shell" data-music-shell/);
  assert.match(controls, /class="cinema-music-toggle"/);
  assert.match(controls, /data-action="toggle-music"/);
  assert.match(controls, /aria-expanded="false"[\s\S]{0,120}aria-controls="cinema-music-panel"/);
  assert.match(controls, /aria-label="Show music and audio reactive settings"[\s\S]{0,80}title="Show music and audio reactive settings"/);
  assert.match(controls, /class="cinema-music-toggle__label">Music<\/span>/);
  assert.match(controls, /aria-label="Music and audio reactive settings"/);

  assert.match(controls, /<section\s+class="cinema-music-panel"\s+id="cinema-music-panel"\s+data-music-panel\s+aria-label="Music and audio reactive settings"\s+hidden\s+inert/);

  const visualShellStart = controls.indexOf('class="cinema-visual-shell"');
  const visualPanelStart = controls.indexOf('class="cinema-visual-panel"');
  const musicShellStart = controls.indexOf('class="cinema-music-shell"');
  const musicPanelStart = controls.indexOf('class="cinema-music-panel"');
  const mainStart = controls.indexOf('data-cinema-main');
  const bottomPanelStart = controls.indexOf('class="cinema-panel"');
  const reactiveStart = controls.indexOf('class="cinema-reactive"');
  const musicStart = controls.indexOf('class="cinema-music"');
  assert.ok(visualShellStart > 0 && visualShellStart < visualPanelStart);
  assert.ok(visualPanelStart < musicShellStart && musicShellStart < musicPanelStart);
  assert.ok(musicPanelStart < mainStart, 'music surface is mounted before the bottom dock wrapper');
  assert.ok(mainStart < bottomPanelStart && bottomPanelStart < controls.indexOf('class="cinema-captions"'), 'bottom dock remains after the main canvas wrapper');
  const musicBlock = controls.slice(musicPanelStart, mainStart);
  assert.match(musicBlock, /data-reactive/);
  assert.match(musicBlock, /data-music\n/);
  assert.ok(reactiveStart < musicStart && musicStart < mainStart, 'audio reactive sits above Music inside the Music surface');
  assert.ok(controls.indexOf('class="cinema-captions"') > bottomPanelStart);

  const bottomBlock = controls.slice(bottomPanelStart, controls.indexOf('class="cinema-captions"'));
  assert.equal(bottomBlock.includes('data-visual'), false, 'bottom panel keeps no visual settings section');
  assert.equal(bottomBlock.includes('data-reactive'), false, 'bottom panel keeps no reactive section');
  assert.equal(bottomBlock.includes('data-music'), false, 'bottom panel keeps no music section');
  assert.match(bottomBlock, /sceneButtons\(\)|cinema-scenes/);
  assert.match(bottomBlock, /speedButtons\(\)|cinema-segmented/);
  assert.match(bottomBlock, /data-fullscreen-label/);
  assert.match(bottomBlock, /data-action="hide-interface"/);

  const wholeMusicBlock = controls.slice(musicPanelStart, controls.indexOf('    </div>\n\n    <div class="cinema__main"'));
  assert.match(wholeMusicBlock, /\$\{reactivePresetButtons\(\)\}/);
  assert.match(wholeMusicBlock, /\$\{soundtrackCards\(\)\}/);
  for (const hook of [
    'data-reactive-toggle',
    'data-reactive-intensity',
    'data-music-input',
    'data-music-arrangement',
    'data-music-waveform',
    'data-music-segment-start',
    'data-music-segment-end',
    'data-music-segment-preview',
    'data-music-segment-apply',
    'data-music-lyrics',
    'data-lyrics-input',
    'data-lyrics-editor',
    'data-lyrics-poetic',
    'data-music-volume',
    'data-music-restore',
    'data-action="music-remove"',
    'data-music-track',
  ]) {
    assert.ok(wholeMusicBlock.includes(hook), `Music surface preserves ${hook}`);
  }
});

test('M13-B Music panel open/close wiring handles ARIA, inert, focus, Escape and mutual exclusion', () => {
  assert.match(
    controls,
    /let panelOpen = false;\s*\n\s*let visualPanelOpen = false;\s*\n\s*let concealed = false;\s*\n\s*let musicPanelOpen = false;/,
  );
  assert.match(controls, /musicShell: root\.querySelector\('\[data-music-shell\]'\)/);
  assert.match(controls, /musicPanelToggle: root\.querySelector\('\[data-action="toggle-music"\]'\)/);
  assert.match(controls, /musicPanel: root\.querySelector\('\[data-music-panel\]'\)/);

  const setMusic = functionBody(controls, 'function setMusicPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setMusic, /const nextOpen = Boolean\(open\);/);
  assert.match(setMusic, /if \(nextOpen && panelOpen\) \{/);
  assert.match(setMusic, /els\.panel\.contains\(document\.activeElement\)/);
  assert.match(setMusic, /setPanelOpen\(false, \{ restoreFocus: false \}\)/);
  assert.match(setMusic, /if \(nextOpen && visualPanelOpen\) \{/);
  assert.match(setMusic, /els\.visualPanel\.contains\(document\.activeElement\)/);
  assert.match(setMusic, /setVisualPanelOpen\(false, \{ restoreFocus: false \}\)/);
  const bottomSwitchFocus = setMusic.indexOf('els.musicPanelToggle.focus({ preventScroll: true })');
  const bottomClose = setMusic.indexOf('setPanelOpen(false, { restoreFocus: false })');
  assert.ok(bottomSwitchFocus > 0 && bottomClose > bottomSwitchFocus, 'focus moves to the Music toggle before the bottom panel hides');
  const visualClose = setMusic.indexOf('setVisualPanelOpen(false, { restoreFocus: false })');
  assert.ok(visualClose > bottomClose, 'Music also closes the visual panel');
  const visualSwitchFocus = setMusic.indexOf('els.musicPanelToggle.focus({ preventScroll: true })', bottomSwitchFocus + 1);
  assert.ok(visualSwitchFocus > visualClose - 180 && visualSwitchFocus < visualClose, 'focus moves before closing the visual panel');
  assert.match(setMusic, /nextOpen === false &&\s*restoreFocus/);
  const restoreFocusIndex = setMusic.lastIndexOf('els.musicPanelToggle.focus({ preventScroll: true })');
  const hideIndex = setMusic.indexOf('els.musicPanel.hidden = !musicPanelOpen');
  assert.ok(restoreFocusIndex > visualSwitchFocus && hideIndex > restoreFocusIndex, 'focus returns to the Music toggle before the surface hides');
  assert.match(setMusic, /els\.musicPanel\.hidden = !musicPanelOpen/);
  assert.match(setMusic, /els\.musicPanel\.removeAttribute\('inert'\)/);
  assert.match(setMusic, /els\.musicPanel\.setAttribute\('inert', ''\)/);
  assert.match(setMusic, /els\.musicPanel\.removeAttribute\('aria-hidden'\)/);
  assert.match(setMusic, /els\.musicPanel\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(setMusic, /els\.musicShell\.classList\.toggle\('is-open', musicPanelOpen\)/);
  assert.match(setMusic, /root\.classList\.toggle\('is-music-open', musicPanelOpen\)/);
  assert.match(setMusic, /els\.musicPanelToggle\.setAttribute\('aria-expanded', String\(musicPanelOpen\)\)/);
  assert.match(setMusic, /'Show music and audio reactive settings'/);
  assert.match(setMusic, /'Hide music and audio reactive settings'/);
  assert.match(setMusic, /lastMusicSnapshot\.segmentEditable/);
  assert.match(setMusic, /drawWaveform\(lastMusicSnapshot\)/);

  const setPanel = functionBody(controls, 'function setPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setPanel, /if \(nextOpen && musicPanelOpen\) \{/);
  assert.match(setPanel, /els\.musicPanel\.contains\(document\.activeElement\)/);
  assert.match(setPanel, /els\.panelToggle\.focus\(\{ preventScroll: true \}\)/);
  assert.match(setPanel, /setMusicPanelOpen\(false, \{ restoreFocus: false \}\)/);
  const panelMusicFocus = setPanel.indexOf('els.panelToggle.focus({ preventScroll: true })');
  const panelMusicClose = setPanel.indexOf('setMusicPanelOpen(false, { restoreFocus: false })');
  assert.ok(panelMusicFocus > 0 && panelMusicClose > panelMusicFocus, 'bottom panel hands focus to its toggle before closing Music');
  assert.equal(setPanel.includes('lastMusicSnapshot.segmentEditable'), false, 'waveform redraw moved to the Music panel');

  const setVisual = functionBody(controls, 'function setVisualPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setVisual, /if \(nextOpen && musicPanelOpen\) \{/);
  assert.match(setVisual, /els\.musicPanel\.contains\(document\.activeElement\)/);
  assert.match(setVisual, /setMusicPanelOpen\(false, \{ restoreFocus: false \}\)/);
  const visualFocus = setVisual.indexOf('els.visualToggle.focus({ preventScroll: true })');
  const visualMusicClose = setVisual.indexOf('setMusicPanelOpen(false, { restoreFocus: false })');
  assert.ok(visualFocus > 0 && visualMusicClose > visualFocus, 'visual settings hands focus to its toggle before closing Music');
  assert.ok(setVisual.lastIndexOf('els.visualToggle.focus({ preventScroll: true })') > visualMusicClose);
  assert.ok(setVisual.indexOf('els.visualPanel.hidden = !visualPanelOpen') > setVisual.lastIndexOf('els.visualToggle.focus({ preventScroll: true })'));

  assert.match(controls, /els\.musicPanelToggle\.addEventListener\('click', \(\) => \{\s*\n\s*setMusicPanelOpen\(!musicPanelOpen\);/);

  const keydownHandler = functionBody(controls, 'function handleKeydown(event) {');
  const visualEsc = keydownHandler.indexOf('else if (visualPanelOpen)');
  const musicEsc = keydownHandler.indexOf('else if (musicPanelOpen)');
  const panelEsc = keydownHandler.indexOf('else if (panelOpen)');
  assert.ok(visualEsc > 0 && musicEsc > visualEsc && panelEsc > musicEsc, 'Escape closes visual, then Music, then the bottom panel');
  const musicBranch = keydownHandler.slice(musicEsc, panelEsc);
  assert.match(musicBranch, /setMusicPanelOpen\(false\)/);
  assert.match(musicBranch, /els\.musicPanelToggle\.focus\(\{ preventScroll: true \}\)/);

  const setConcealed = functionBody(controls, 'function setConcealed(next) {');
  assert.match(setConcealed, /setPanelOpen\(false\);\s*\n\s*setVisualPanelOpen\(false\);\s*\n\s*setMusicPanelOpen\(false\);/);
  assert.match(setConcealed, /els\.musicShell\.setAttribute\('inert', ''\)/);
  assert.match(setConcealed, /els\.musicShell\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(setConcealed, /els\.musicShell\.removeAttribute\('inert'\)/);
  assert.match(setConcealed, /els\.musicShell\.removeAttribute\('aria-hidden'\)/);
  assert.match(setConcealed, /els\.visualShell\.setAttribute\('inert', ''\)/);

  const init = controls.slice(controls.indexOf('updateFullscreenButton();'));
  assert.match(init, /setPanelOpen\(false\);\s*\n\s*setVisualPanelOpen\(false\);\s*\n\s*setMusicPanelOpen\(false\);/);
  assert.match(controls, /closeMusicPanel: \(\) => setMusicPanelOpen\(false\)/);
  assert.match(controls, /closeVisualPanel: \(\) => setVisualPanelOpen\(false\)/);
  assert.equal(/crystalbloom\.audioReactive/.test(controls), false, 'controls never touches the audio-reactive storage key');
});

test('M13-B Music surface styles cover glass, safe geometry, captions, touch and reduced motion', () => {
  const visual = visualTokens(css);
  const music = musicTokens(css);
  assert.equal(compact(music['music-panel-max-width']), compact('var(--visual-panel-max-width)'));
  assert.equal(compact(music['music-panel-gap']), compact('var(--visual-panel-gap)'));
  assert.equal(
    compact(music['music-panel-landscape-width']),
    compact('min(var(--music-panel-max-width),calc(50vw - var(--visual-bloom-half) - var(--visual-edge-right) - var(--music-panel-gap)))'),
  );
  assert.equal(
    compact(music['music-panel-landscape-max-height']),
    compact('calc(var(--visual-panel-landscape-max-height) - var(--visual-toggle-size) - var(--visual-shell-gap))'),
  );
  assert.equal(
    compact(music['music-panel-short-max-height']),
    compact('calc(var(--visual-panel-short-max-height) - var(--visual-toggle-size) - var(--visual-shell-gap))'),
  );
  assert.equal(compact(music['music-panel-portrait-max-height']), compact('var(--visual-panel-portrait-max-height)'));

  assert.match(css, /\.cinema-music-shell\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?top:\s*var\(--visual-edge-top\);[\s\S]*?right:\s*var\(--visual-edge-right\);[\s\S]*?pointer-events:\s*none;/);
  assert.match(css, /\.cinema\.is-concealed \.cinema-music-shell\s*\{[\s\S]*?visibility:\s*hidden;[\s\S]*?opacity:\s*0;/);
  assert.match(css, /\.cinema-music-toggle\s*\{[\s\S]*?min-width:\s*var\(--visual-toggle-size\);[\s\S]*?min-height:\s*var\(--visual-toggle-size\);[\s\S]*?pointer-events:\s*auto;[\s\S]*?touch-action:\s*manipulation;/);
  assert.match(css, /\.cinema-music-toggle\[aria-expanded="true"\]/);

  assert.match(css, /\.cinema-music-panel\s*\{[\s\S]*?container-type:\s*inline-size;[\s\S]*?container-name:\s*music-panel;[\s\S]*?width:\s*var\(--music-panel-landscape-width\);[\s\S]*?max-height:\s*var\(--music-panel-landscape-max-height\);[\s\S]*?overflow-y:\s*auto;[\s\S]*?overscroll-behavior:\s*contain;[\s\S]*?pointer-events:\s*auto;/);
  assert.match(css, /\.cinema-music-panel\s*\{[\s\S]*?-webkit-backdrop-filter:\s*blur\([\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.cinema-music-panel\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(css, /\.cinema-music-panel > \.cinema-reactive\s*\{[\s\S]*?padding-top:\s*0;[\s\S]*?border-top:\s*0;/);
  assert.match(css, /@container music-panel \(max-width: 359px\)\s*\{[\s\S]*?\.cinema-music__cards\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?\.cinema-music__actions,[\s\S]*?\.cinema-music__custom-actions\s*\{[\s\S]*?width:\s*100%;/);
  assert.match(css, /@container music-panel \(min-width: 360px\)\s*\{[\s\S]*?\.cinema-music__cards\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.cinema-reactive__body\s*\{\s*flex-direction:\s*column;\s*flex-wrap:\s*nowrap;/);

  assert.match(css, /@media \(orientation: landscape\)\s*\{[\s\S]*?\.cinema\.is-music-open \.cinema-captions\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, var\(--caption-col\)\);[\s\S]*?justify-content:\s*start;[\s\S]*?\.cinema\.is-music-open \.cinema-captions__stage,\s*\n\s*\.cinema\.is-music-open \.cinema-captions__line\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?\.cinema\.is-music-open \.cinema-captions__half,\s*\n\s*\.cinema\.is-music-open \.cinema-captions__half--left,\s*\n\s*\.cinema\.is-music-open \.cinema-captions__half--right\s*\{[\s\S]*?grid-column:\s*1;[\s\S]*?text-align:\s*left;/);
  assert.match(css, /@media \(orientation: landscape\)\s*\{[\s\S]*?\.cinema\.is-music-open \.cinema-captions__kind\s*\{[\s\S]*?justify-self:\s*start;/);
  assert.match(css, /@media \(orientation: landscape\)\s*\{[\s\S]*?\.cinema\.is-music-open \.cinema-captions__stage::before\s*\{[\s\S]*?at 6% 50%/);

  assert.match(css, /@media \(orientation: portrait\)\s*\{[\s\S]*?\.cinema-visual-shell\s*\{[\s\S]*?padding-right:\s*calc\(var\(--visual-toggle-size\) \+ var\(--visual-shell-gap\)\);[\s\S]*?\.cinema-music-shell\s*\{[\s\S]*?left:\s*var\(--visual-edge-left\);[\s\S]*?right:\s*var\(--visual-edge-right\);[\s\S]*?flex-direction:\s*row-reverse;[\s\S]*?padding-left:\s*calc\(var\(--visual-toggle-size\) \+ var\(--visual-shell-gap\)\);[\s\S]*?\.cinema-music-panel\s*\{[\s\S]*?flex:\s*1 1 var\(--music-panel-max-width\);[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*var\(--music-panel-max-width\);[\s\S]*?max-height:\s*var\(--music-panel-portrait-max-height\);[\s\S]*?\.cinema\.is-music-open \.cinema-captions\s*\{[\s\S]*?display:\s*none;/);
  assert.match(css, /@media \(orientation: landscape\) and \(max-height: 560px\)\s*\{[\s\S]*?\.cinema-music-panel\s*\{[\s\S]*?max-height:\s*var\(--music-panel-short-max-height\);/);
  assert.match(css, /@media \(max-width: 680px\)\s*\{[\s\S]*?\.cinema-music-toggle\s*\{[\s\S]*?width:\s*var\(--visual-toggle-size\);[\s\S]*?padding:\s*0;[\s\S]*?\.cinema-music-toggle__label\s*\{[\s\S]*?display:\s*none;/);

  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-music-shell,\s*\n\s*\.cinema\.is-reduced-motion \.cinema-music-toggle,\s*\n\s*\.cinema\.is-reduced-motion \.cinema-music-panel,/);
  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-music-panel \*/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{[\s\S]*?\.cinema-reactive__toggle,\s*\n\s*\.cinema-music__select,[\s\S]*?min-height:\s*44px;[\s\S]*?\.cinema-music__range\s*\{\s*height:\s*44px;/);
  assert.match(css, /\.cinema-music__range\s*\{[\s\S]*?touch-action:\s*pan-y;/);
  assert.ok(visual['visual-panel-max-width'], 'visual token block remains intact for shared geometry');
});

test('M13-B responsive geometry keeps the Music panel usable and clear of the bloom and visual toggle', () => {
  const tokens = visualTokens(css);
  const music = musicTokens(css);
  assert.equal(compact(music['music-panel-max-width']), compact('var(--visual-panel-max-width)'));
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
    const panel = musicGeometryFor(width, height, tokens);
    const bloom = {
      left: layout.cx - layout.halfExtent,
      right: layout.cx + layout.halfExtent,
      top: layout.cy - layout.halfExtent,
      bottom: layout.cy + layout.halfExtent,
    };
    assert.ok(Math.abs(panel.half - layout.halfExtent) < 0.01, `${label} tokens match flowerLayoutFor`);
    assert.ok(panel.width >= 180, `${label} Music panel keeps a usable minimum width (${panel.width.toFixed(1)}px)`);
    assert.ok(panel.maxHeight >= 80, `${label} Music panel keeps a usable minimum height (${panel.maxHeight.toFixed(1)}px)`);
    assert.ok(panel.left >= panel.edgeLeft - 0.01 && panel.right <= width - panel.edgeRight + 0.01, `${label} Music panel respects horizontal safe edges`);
    assert.ok(panel.top >= panel.edgeTop - 0.01 && panel.bottom <= height + 0.01, `${label} Music panel stays inside vertical bounds`);
    assert.ok(!(panel.left < bloom.right && panel.right > bloom.left && panel.top < bloom.bottom && panel.bottom > bloom.top), `${label} Music panel does not overlap the bloom`);
    if (panel.orientation === 'portrait') {
      assert.ok(panel.left >= panel.edgeLeft + 44 + 8 - 0.01, `${label} portrait Music panel clears the visual toggle on the left`);
      assert.ok(panel.right <= width - panel.edgeRight - 44 - 8 + 0.01, `${label} portrait Music panel leaves room for its right toggle`);
      assert.ok(panel.bottom <= Math.max(panel.edgeTop + 96, bloom.top - panel.bloomGap) + 0.01, `${label} portrait Music panel keeps the bloom gap`);
      assert.ok(panel.bottom <= bloom.top - panel.bloomGap + 0.01 || panel.maxHeight === 96, `${label} portrait Music panel clears the bloom vertically`);
    } else {
      assert.ok(panel.left >= bloom.right + panel.panelGap - 0.01, `${label} landscape Music panel clears the bloom column (gap=${(panel.left - bloom.right).toFixed(1)}px)`);
      assert.ok(panel.bottom <= height - 100, `${label} landscape Music panel leaves the bottom dock clear (bottom=${panel.bottom.toFixed(1)}px)`);
    }
  }
});

test('M13-B browser verification covers Music panel structure, interaction, captions and responsive clearance', () => {
  for (const needle of [
    'openMusicPanel',
    'closeMusicPanel',
    'data-action="toggle-music"',
    '#cinema-music-panel',
    'data-music-panel',
    'musicPanelScrollTop',
    'data-music-shell',
    'cinema-music-toggle',
    'is-music-open',
    'captions-music-open-desktop.png',
    'audio playback and reactive analysis continue across Music panel open/close',
    'audio playback and reactive analysis continue through every switch between all three surfaces',
    'landscape captions reflow left and stay clear of the open Music panel',
    '[data-captions-active] .cinema-captions__half--left',
    'portrait Music panel keeps captions out of the compact top strip',
    'Music panel scrolls internally without moving the page',
    'Music panel overscroll at the top and bottom boundaries stays contained without moving the page',
    'short landscape keeps the Music panel inside the viewport',
    'ui-short-landscape-music-panel.png',
    'Music panel opens inside the viewport, clears the bloom',
    'closing Music panel from a focused control returns focus to the Music toggle',
    'switching directly from visual settings to Music closes visual settings',
    'Music, visual settings and the bottom panel are mutually exclusive',
  ]) {
    assert.ok(harness.includes(needle), `browser verification covers ${needle}`);
  }
  for (const preserved of [
    'openVisualPanel',
    'closeVisualPanel',
    'visualPanelScrollTop',
    'data-action="toggle-visual"',
    '#cinema-visual-panel',
    'overlapsBloom',
  ]) {
    assert.ok(harness.includes(preserved), `M13-A browser coverage preserved: ${preserved}`);
  }
  assert.match(read('js/main.js'), /from '\.\/ui\/controls\.js\?v=31'/);
  assert.match(read('index.html'), /css\/controls\.css\?v=27/);
  assert.match(read('index.html'), /js\/main\.js\?v=36/);
  assert.ok(harness.includes("const MAIN_MODULE = '/js/main.js?v=36';"));
});
