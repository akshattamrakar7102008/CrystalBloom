import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { flowerLayoutFor } from '../js/scene/flower.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

/* -------------------------------------------------------------------------- */
/*  M12-B responsive scene composition                                        */
/* -------------------------------------------------------------------------- */

test('flower composition stays visible and inside the frame across target viewports', () => {
  const viewports = [
    [1920, 1080],
    [1366, 768],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [375, 812],
    [844, 390],
    [320, 640],
    [2560, 1080],
  ];
  for (const [width, height] of viewports) {
    const layout = flowerLayoutFor(width, height);
    const label = `${width}x${height}`;
    assert.equal(layout.cx, width * 0.5, `${label} centers the bloom horizontally`);
    assert.ok(layout.radius > 0, `${label} has a positive bloom radius`);
    assert.ok(layout.cy - layout.radius * 1.1 >= -1, `${label} bloom top stays inside the viewport`);
    assert.ok(layout.horizon > layout.cy, `${label} horizon sits under the bloom center`);
    assert.ok(layout.reflectionEnd <= height + 1, `${label} reflection ends inside the viewport`);
    assert.ok(layout.radius <= Math.min(width, height) * 0.42, `${label} preserves the bloom proportion`);
    assert.ok(layout.cy >= height * 0.3, `${label} keeps the bloom out of the top caption band`);
  }
});

test('responsive layout keeps the bloom clear of the bottom dock on portrait phones', () => {
  for (const [width, height] of [[390, 844], [375, 812], [320, 640]]) {
    const layout = flowerLayoutFor(width, height);
    /* Mobile dock occupies roughly the bottom 13% of the viewport. */
    const dockTop = height - Math.max(96, height * 0.12);
    assert.ok(layout.cy + layout.radius <= dockTop, `${width}x${height} bloom clears the dock`);
    assert.ok(layout.reflectionEnd < dockTop, `${width}x${height} reflection clears the dock`);
  }
});

/* -------------------------------------------------------------------------- */
/*  M12-B CSS contracts: safe areas, coarse pointers and scrollable sliders  */
/* -------------------------------------------------------------------------- */

test('cinematic chrome respects horizontal safe areas on notched displays', () => {
  const css = read('css/controls.css');
  assert.match(css, /env\(safe-area-inset-left,\s*0px\)/);
  assert.match(css, /env\(safe-area-inset-right,\s*0px\)/);
  assert.match(css, /env\(safe-area-inset-bottom,\s*0px\)/);
  assert.match(css, /env\(safe-area-inset-top,\s*0px\)/);
  assert.match(css, /max\(20px,\s*env\(safe-area-inset-right/);
  assert.match(css, /max\(10px,\s*env\(safe-area-inset-left/);
  assert.match(css, /max\(var\(--caption-edge\),\s*env\(safe-area-inset-left/);
});

test('coarse pointers receive 44px controls and sliders without shrinking desktop chrome', () => {
  const css = read('css/controls.css');
  const coarseStart = css.indexOf('@media (pointer: coarse)');
  assert.ok(coarseStart > 0, 'coarse-pointer media query exists');
  const coarseBlock = css.slice(coarseStart, css.indexOf('@media (max-width: 680px) and (pointer: coarse)'));
  assert.match(coarseBlock, /min-height:\s*44px/);
  assert.match(coarseBlock, /\.cinema-speed\s*\{[^}]*min-width:\s*44px/s);
  assert.match(coarseBlock, /\.cinema-lyric-line__btn\s*\{[^}]*min-width:\s*44px/s);
  assert.match(coarseBlock, /\.cinema-music__range\s*\{[^}]*height:\s*44px/s);
  assert.match(coarseBlock, /\.cinema-timeline__range\s*\{[^}]*height:\s*44px/s);
  assert.match(coarseBlock, /font-size:\s*16px/);
  /* Desktop defaults remain compact. */
  assert.match(css, /\.cinema-timeline__range\s*\{[^}]*height:\s*28px/s);
  assert.match(css, /\.cinema-music__range\s*\{[^}]*height:\s*32px/s);
});

test('ranges allow vertical panel scrolling while keeping horizontal slider drags', () => {
  const css = read('css/controls.css');
  const touchRule = /\.cinema-timeline__range,\s*\.cinema-music__range\s*\{[^}]*touch-action:\s*pan-y/s;
  assert.match(css, touchRule);
  assert.match(css, /overscroll-behavior:\s*contain/);
  assert.match(css, /overflow-y:\s*auto/);
});

test('short landscape keeps a compact dock and a scrollable detail panel', () => {
  const css = read('css/controls.css');
  const shortStart = css.lastIndexOf('@media (max-height: 560px)');
  const shortBlock = css.slice(shortStart, shortStart + 700);
  assert.match(shortBlock, /\.cinema\s*\{[^}]*padding-bottom:\s*calc\(10px/s);
  assert.match(shortBlock, /\.cinema-panel\s*\{[^}]*max-height:\s*54dvh/s);
  assert.match(shortBlock, /\.cinema__main\s*\{[^}]*gap:\s*6px/s);
});

/* -------------------------------------------------------------------------- */
/*  M12-B resize/pointer wiring                                               */
/* -------------------------------------------------------------------------- */

test('main coalesces continuous resize bursts and avoids duplicate still renders', () => {
  const main = read('js/main.js');
  assert.match(main, /const RESIZE_SETTLE_MS\s*=\s*\d+/);
  assert.match(main, /clearTimeout\(resizeTimer\)/);
  assert.match(main, /cancelAnimationFrame\(resizeFrame\)/);
  assert.match(main, /requestAnimationFrame\(applyResize\)/);
  assert.match(main, /if \(scene\.resize\(\)\)\s*\{[\s\S]{0,220}if \(!loop\.isRunning\(\)\) drawStill\(\);/);
  assert.match(main, /addEventListener\('orientationchange', handleResize/);
  assert.match(main, /if \(scene\.resize\(\)\) syncAudioAnalysisQuality\(\);\s*\n\s*if \(reduceMotion \|\| timeline\.snapshot\(\)\.paused\)/);
});

test('pointer mapping uses the canvas rect and ignores secondary touch pointers', () => {
  const main = read('js/main.js');
  assert.match(main, /canvas\.getBoundingClientRect\(\)/);
  assert.match(main, /clientPointToScene/);
  assert.match(main, /if \(event\.isPrimary === false\) return;/);
  assert.match(main, /event\.pointerType === 'touch' && event\.isPrimary === false/);
  assert.doesNotMatch(main, /window\.innerWidth\) \* 2 - 1/);
});
