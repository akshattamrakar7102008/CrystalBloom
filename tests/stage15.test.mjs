import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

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

/* -------------------------------------------------------------------------- */
/*  M13-C ? minimal floating three-control dock                               */
/* -------------------------------------------------------------------------- */

test('M13-C dock template exposes exactly three primary controls and keeps secondary controls in the existing panel', () => {
  const mainStart = controls.indexOf('data-cinema-main');
  const dockStart = controls.indexOf('class="cinema-dock"', mainStart);
  const panelStart = controls.indexOf('class="cinema-panel"', dockStart);
  const captionsStart = controls.indexOf('class="cinema-captions"', panelStart);
  assert.ok(mainStart > 0 && dockStart > mainStart && panelStart > dockStart && captionsStart > panelStart);

  const dock = controls.slice(dockStart, panelStart);
  const panel = controls.slice(panelStart, captionsStart);

  assert.match(dock, /class="cinema-dock" role="group"/);
  assert.match(dock, /class="cinema-dock__controls"/);
  const dockButtons = [...dock.matchAll(/<button\b/g)];
  assert.equal(dockButtons.length, 3, 'the dock owns exactly three primary buttons');
  assert.match(dock, /data-action="toggle-panel"[\s\S]{0,160}data-panel-trigger="scenes"[\s\S]{0,160}aria-expanded="false"[\s\S]{0,160}aria-controls="cinema-panel"/);
  assert.match(dock, /data-action="toggle-speed"[\s\S]{0,160}data-panel-trigger="speed"[\s\S]{0,160}aria-expanded="false"[\s\S]{0,160}aria-controls="cinema-panel"/);
  assert.match(dock, /data-action="toggle-view"[\s\S]{0,160}data-panel-trigger="view"[\s\S]{0,160}aria-expanded="false"[\s\S]{0,160}aria-controls="cinema-panel"/);
  assert.match(dock, /class="cinema-dock__control-label">Scenes<\/span>/);
  assert.match(dock, /class="cinema-dock__control-label">Playback speed<\/span>/);
  assert.match(dock, /class="cinema-dock__control-label">View<\/span>/);
  assert.match(dock, /data-speed-label>1×<\/span>/);
  for (const nested of ['data-timeline', 'data-scene=', 'data-speed=', 'data-action="toggle-play"', 'data-action="restart"', 'data-action="prev"', 'data-action="next"', 'data-captions-toggle', 'data-action="fullscreen"', 'data-action="hide-interface"']) {
    assert.equal(dock.includes(nested), false, `secondary control ${nested} stays out of the primary dock`);
  }

  assert.match(panel, /id="cinema-panel"[\s\S]{0,120}data-panel[\s\S]{0,120}data-panel-mode="scenes"/);
  assert.match(panel, /data-panel-section="scenes"/);
  assert.match(panel, /data-panel-section="speed" hidden/);
  assert.match(panel, /data-panel-section="view" hidden/);
  assert.ok(panel.indexOf('data-panel-section="scenes"') < panel.indexOf('data-panel-section="speed"'));
  assert.ok(panel.indexOf('data-panel-section="speed"') < panel.indexOf('data-panel-section="view"'));

  const scenesSection = panel.slice(panel.indexOf('data-panel-section="scenes"'), panel.indexOf('data-panel-section="speed"'));
  assert.match(scenesSection, /data-scene-label/);
  for (const transport of ['data-action="restart"', 'data-action="prev"', 'data-action="toggle-play"', 'data-action="next"', 'data-timeline', 'sceneButtons()|cinema-scenes']) {
    assert.match(scenesSection, new RegExp(transport));
  }
  const speedSection = panel.slice(panel.indexOf('data-panel-section="speed"'), panel.indexOf('data-panel-section="view"'));
  assert.match(speedSection, /\$\{speeds\}|cinema-segmented/);
  const viewSection = panel.slice(panel.indexOf('data-panel-section="view"'));
  for (const hook of ['data-captions-toggle', 'data-action="fullscreen"', 'data-fullscreen-label', 'data-action="hide-interface"']) {
    assert.ok(viewSection.includes(hook), `View section preserves ${hook}`);
  }

  assert.equal(panel.includes('data-visual'), false);
  assert.equal(panel.includes('data-reactive'), false);
  assert.equal(panel.includes('data-music'), false);
});

test('M13-C preserves the existing interactive selectors and feature hooks', () => {
  for (const hook of [
    'id="cinema-panel"',
    'data-panel',
    'data-action="toggle-panel"',
    'data-scene=',
    'data-speed=',
    'data-action="toggle-play"',
    'data-timeline',
    'data-scene-label',
    'data-action="restart"',
    'data-action="prev"',
    'data-action="next"',
    'data-captions-toggle',
    'data-action="fullscreen"',
    'data-fullscreen-label',
    'data-action="hide-interface"',
    '.cinema-dock',
    '.cinema-panel',
  ]) {
    const needle = hook.startsWith('.') ? hook.slice(1) : hook;
    assert.ok(controls.includes(needle) || css.includes(needle), `preserved selector or hook ${hook}`);
  }
  assert.match(controls, /data-action="restore"/);
  assert.match(controls, /data-action="toggle-visual"/);
  assert.match(controls, /data-action="toggle-music"/);
});

test('M13-C panel manager opens the active mode, restores focus to its trigger and keeps three surfaces exclusive', () => {
  assert.match(controls, /let panelOpen = false;\s*\n\s*let visualPanelOpen = false;\s*\n\s*let concealed = false;\s*\n\s*let musicPanelOpen = false;\s*\n\s*let panelMode = 'scenes';/);

  const triggerForMode = functionBody(controls, 'function panelTriggerForMode(mode) {');
  assert.match(triggerForMode, /mode === 'speed'/);
  assert.match(triggerForMode, /els\.speedToggle/);
  assert.match(triggerForMode, /mode === 'view'/);
  assert.match(triggerForMode, /els\.viewToggle/);
  assert.match(triggerForMode, /els\.panelToggle/);

  const setMode = functionBody(controls, 'function setPanelMode(mode) {');
  assert.match(setMode, /panelMode = mode === 'speed' \|\| mode === 'view' \? mode : 'scenes'/);
  assert.match(setMode, /els\.panel\.dataset\.panelMode = panelMode/);
  assert.match(setMode, /'Playback speed'/);
  assert.match(setMode, /'View options'/);
  assert.match(setMode, /'Scenes and transport'/);
  assert.match(setMode, /root\.dataset\.panelMode = panelMode/);
  assert.match(setMode, /section\.hidden = section\.dataset\.panelSection !== panelMode/);
  assert.match(setMode, /trigger\.setAttribute\(\s*'aria-expanded'/);
  assert.match(setMode, /panelOpen && trigger\.dataset\.panelTrigger === panelMode/);

  const setPanel = functionBody(controls, 'function setPanelOpen(open, { restoreFocus = true } = {}) {');
  assert.match(setPanel, /const trigger = panelTriggerForMode\(panelMode\)/);
  assert.match(setPanel, /els\.panel\.contains\(document\.activeElement\)/);
  assert.match(setPanel, /els\.panelToggle\.focus\(\{ preventScroll: true \}\)/);
  assert.match(setPanel, /trigger\.focus\(\{ preventScroll: true \}\)/);
  assert.match(setPanel, /els\.panel\.hidden = !panelOpen/);
  assert.match(setPanel, /root\.classList\.toggle\('is-panel-open', panelOpen\)/);
  assert.match(setPanel, /item\.dataset\.panelTrigger === panelMode/);
  assert.match(setPanel, /setVisualPanelOpen\(false, \{ restoreFocus: false \}\)/);
  assert.match(setPanel, /setMusicPanelOpen\(false, \{ restoreFocus: false \}\)/);

  const toggleMode = functionBody(controls, 'function togglePanelMode(mode) {');
  assert.match(toggleMode, /if \(panelOpen && panelMode === nextMode\) \{\s*\n\s*setPanelOpen\(false\);/);
  assert.match(toggleMode, /els\.panel\.contains\(document\.activeElement\)/);
  assert.match(toggleMode, /trigger\.focus\(\{ preventScroll: true \}\)/);
  assert.match(toggleMode, /setPanelMode\(nextMode\)/);
  assert.match(toggleMode, /setPanelOpen\(true\)/);

  assert.match(controls, /els\.panelToggle\.addEventListener\('click', \(\) => \{\s*\n\s*togglePanelMode\('scenes'\);/);
  assert.match(controls, /els\.speedToggle\.addEventListener\('click', \(\) => \{\s*\n\s*togglePanelMode\('speed'\);/);
  assert.match(controls, /els\.viewToggle\.addEventListener\('click', \(\) => \{\s*\n\s*togglePanelMode\('view'\);/);

  const keydown = functionBody(controls, 'function handleKeydown(event) {');
  const panelEsc = keydown.indexOf('else if (panelOpen)');
  assert.ok(panelEsc > 0);
  const panelBranch = keydown.slice(panelEsc);
  assert.match(panelBranch, /const trigger = panelTriggerForMode\(panelMode\)/);
  assert.match(panelBranch, /setPanelOpen\(false\)/);
  assert.match(panelBranch, /if \(trigger\) trigger\.focus\(\{ preventScroll: true \}\)/);

  const concealed = functionBody(controls, 'function setConcealed(next) {');
  assert.match(concealed, /setPanelOpen\(false\);\s*\n\s*setVisualPanelOpen\(false\);\s*\n\s*setMusicPanelOpen\(false\);/);

  const init = controls.slice(controls.indexOf('updateFullscreenButton();'));
  assert.match(init, /setPanelMode\(panelMode\);\s*\n\s*setPanelOpen\(false\);/);
});

test('M13-C primary trigger reflects active speed and reduced-motion state', () => {
  const sync = functionBody(controls, 'function sync(force = false) {');
  assert.match(sync, /els\.speedLabel\.textContent = `\$\{state\.speed\}×`/);
  assert.match(sync, /`Playback speed, \$\{state\.speed\}×`/);
  assert.match(sync, /els\.speedToggle\.setAttribute\('aria-label', speedLabel\)/);
  assert.match(sync, /els\.speedToggle\.title = speedLabel/);
  assert.match(controls, /\.\.\.els\.speeds,/);
  assert.match(controls, /for \(const control of transportControls\) control\.disabled = reduceMotion/);
});

test('M13-C dock and compact panel styles preserve the M13 glass language, touch sizing, responsiveness and reduced motion', () => {
  assert.match(css, /\/\* ---- M13-C: minimal floating three-control dock/);
  assert.match(css, /\.cinema-dock\s*\{[\s\S]*?align-self:\s*center;[\s\S]*?width:\s*fit-content;[\s\S]*?max-width:\s*100%;[\s\S]*?border-radius:\s*999px;[\s\S]*?-webkit-backdrop-filter:\s*blur\([\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(css, /\.cinema-dock__controls\s*\{[\s\S]*?display:\s*flex;[\s\S]*?justify-content:\s*center;/);
  assert.match(css, /\.cinema-dock__control\s*\{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;[\s\S]*?touch-action:\s*manipulation;/);
  assert.match(css, /\.cinema-dock__control\[aria-expanded="true"\]/);
  assert.match(css, /\.cinema-dock__control:hover:not\(:disabled\)/);
  assert.match(css, /\.cinema-dock__control-value\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums;/);
  assert.match(css, /\.cinema button:focus-visible\s*\{[\s\S]*?outline:\s*2px solid/);

  assert.match(css, /\.cinema-panel__section\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;/);
  assert.match(css, /\.cinema-panel__section\[hidden\]\s*\{\s*display:\s*none !important;/);
  assert.match(css, /\.cinema-panel\[data-panel-mode="speed"\],\s*\n\s*\.cinema-panel\[data-panel-mode="view"\]\s*\{[\s\S]*?align-self:\s*center;[\s\S]*?width:\s*fit-content;[\s\S]*?max-width:\s*100%;/);
  assert.match(css, /@media \(max-width: 680px\)\s*\{[\s\S]*?\.cinema-dock\s*\{[\s\S]*?padding:\s*4px;[\s\S]*?\.cinema-dock__control\s*\{[\s\S]*?font-size:\s*0\.68rem;/);
  assert.match(css, /@media \(max-width: 360px\)\s*\{[\s\S]*?\.cinema-dock__control\s*\{[\s\S]*?padding:\s*0 8px;[\s\S]*?font-size:\s*0\.63rem;/);
  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-dock__control,\s*\n\s*\.cinema\.is-reduced-motion \.cinema-dock__control-value,/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.cinema\s*\{[\s\S]*?env\(safe-area-inset-right,\s*0px\)[\s\S]*?env\(safe-area-inset-bottom,\s*0px\)[\s\S]*?env\(safe-area-inset-left,\s*0px\)/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{[\s\S]*?\.cinema-speed,\s*\n\s*\.cinema-chip,\s*\n\s*\.cinema-scene,[\s\S]*?min-height:\s*44px;/);
});

test('M13-C responsive panel contracts keep both compact modes usable', () => {
  assert.match(css, /\.cinema-panel\s*\{[\s\S]*?max-height:\s*min\(62dvh, 520px\);[\s\S]*?overflow-y:\s*auto;[\s\S]*?overscroll-behavior:\s*contain;/);
  assert.match(css, /@media \(max-height: 560px\)\s*\{[\s\S]*?\.cinema-panel\s*\{[\s\S]*?max-height:\s*54dvh;/);
  assert.match(css, /\.cinema-panel__section--scenes \.cinema-dock__row\s*\{\s*margin-top:\s*0;/);
  assert.match(css, /\.cinema-panel\[data-panel-mode="speed"\] \.cinema-panel__label,\s*\n\s*\.cinema-panel\[data-panel-mode="view"\] \.cinema-panel__label\s*\{[\s\S]*?text-align:\s*center;/);
});

test('M13-C browser verification covers structure, mode interaction, focus, responsive layout, contrast and audio continuity', () => {
  for (const needle of [
    'openSpeedPanel',
    'openViewPanel',
    'openPanelMode',
    'M13-C dock exposes exactly three primary controls and the bottom panel starts in Scenes mode',
    'M13-C Playback speed control opens the panel in compact speed mode',
    'M13-C Playback speed trigger mirrors the active speed in its value and accessible name',
    'M13-C View control switches the open panel to compact View mode',
    'M13-C Scenes control switches directly back to the Scenes panel',
    'M13-C closing the active panel clears aria-expanded on all three triggers',
    'M13-C closing Playback speed from a focused control returns focus to the speed trigger and clears aria-expanded',
    'M13-C Escape closes the active speed panel and restores focus to the Playback speed trigger',
    'M13-C closing View from a focused control returns focus to the View trigger and clears aria-expanded',
    'M13-C Escape closes the active View panel and restores focus to the View trigger',
    'M13-C switching directly between speed and view modes keeps the active trigger focused and aria-expanded in sync',
    'M13-C audio playback and reactive analysis continue across Scenes, Playback speed and View panel modes',
    'three primary dock controls stay readable, touch-sized and clear of the open panel',
    'Playback speed mode stays compact inside the viewport without overflow',
    'View mode stays compact inside the viewport without overflow',
    '.cinema-dock__control',
  ]) {
    assert.ok(harness.includes(needle), `browser verification covers ${needle}`);
  }
  for (const preserved of [
    'openVisualPanel',
    'openMusicPanel',
    'M13-B music surface starts collapsed, inert and holds the full reactive + music sections outside the bottom panel',
    'switching directly from the bottom panel to visual settings hands focus to the visual toggle',
    'switching directly from the bottom panel to Music closes the bottom panel and hands focus to the Music toggle',
  ]) {
    assert.ok(harness.includes(preserved), `M13-A/B coverage preserved: ${preserved}`);
  }
  assert.match(read('js/main.js'), /from '\.\/ui\/controls\.js\?v=31'/);
  assert.match(read('index.html'), /css\/controls\.css\?v=27/);
  assert.match(read('index.html'), /js\/main\.js\?v=36/);
  assert.ok(harness.includes("const MAIN_MODULE = '/js/main.js?v=36';"));
});
