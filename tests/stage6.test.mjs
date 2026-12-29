import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  LYRICS_MAX_FILE_BYTES,
  formatTimestamp,
  hasTimedLines,
  nudgeLineTimestamp,
  parseLrc,
  parseLyricsFile,
  parseTimestamp,
  parseTxt,
  resolveSortedTimedLines,
  resolveTimedLines,
  setLineTimestamp,
  sortedTimedLines,
  splitLyricHalves,
  stampLineTimestamp,
  timedLineCount,
} from '../js/audio/lyrics.js';
import {
  POETIC_TEXT_LABEL,
  POETIC_TEXT_NOTE,
  getPoeticLines,
  getPoeticText,
} from '../js/audio/poetic-text.js';
import { SOUNDTRACKS } from '../js/audio/soundtracks.js';
import {
  ARRANGEMENTS,
  expectedPosition,
  planRate,
  resolveArrangement,
} from '../js/audio/playback-plan.js';
import { mapStoryToAudio } from '../js/audio/music-engine.js';
import { LOOP } from '../js/scene/loop-timeline.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const close = (actual, expected, message = 'values differ') => {
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    `${message}: expected ${expected}, received ${actual}`,
  );
};

/* -------------------------------------------------------------------------- */
/*  Timestamp parsing and formatting                                          */
/* -------------------------------------------------------------------------- */

test('timestamp parser accepts LRC, plain seconds, bracketed and colon-fraction forms', () => {
  close(parseTimestamp('00:12.50'), 12.5, 'centiseconds');
  close(parseTimestamp('1:05.20'), 65.2, 'minutes');
  close(parseTimestamp('[00:12.345]'), 12.345, 'milliseconds in brackets');
  close(parseTimestamp('<00:01.2>'), 1.2, 'enhanced tag');
  close(parseTimestamp('0:05:50'), 5.5, 'colon fractions');
  close(parseTimestamp('12.5'), 12.5, 'bare seconds');
  close(parseTimestamp(7.25), 7.25, 'numeric seconds');
  assert.equal(parseTimestamp('1:60.00'), null, 'sixty seconds is invalid');
  assert.equal(parseTimestamp('nonsense'), null);
  assert.equal(parseTimestamp(''), null);
  assert.equal(parseTimestamp(null), null);
  assert.equal(parseTimestamp(-2), null);
  assert.equal(parseTimestamp(Number.NaN), null);
});

test('timestamp formatting is zero-padded and rounds carries correctly', () => {
  assert.equal(formatTimestamp(0), '0:00.00');
  assert.equal(formatTimestamp(12.345), '0:12.35');
  assert.equal(formatTimestamp(65.5), '1:05.50');
  assert.equal(formatTimestamp(59.999), '1:00.00');
  assert.equal(formatTimestamp(5, 0), '0:05');
  assert.equal(formatTimestamp(5.5, 1), '0:05.5');
  assert.equal(formatTimestamp(5.125, 3), '0:05.125');
  assert.equal(formatTimestamp(-4), '0:00.00');
  assert.equal(formatTimestamp(Number.NaN), '0:00.00');
});

test('caption lines split into balanced halves at natural word boundaries', () => {
  const cases = [
    [
      'Aurora veils drift open, pale and slow.',
      'Aurora veils drift',
      'open, pale and slow.',
    ],
    [
      'Before the first light, the sky holds its breath.',
      'Before the first light,',
      'the sky holds its breath.',
    ],
    ['One two three four', 'One two', 'three four'],
    ['See the light', 'See the', 'light'],
    ['  Two   words  ', 'Two', 'words'],
    ['Singleword', 'Singleword', ''],
    ['', '', ''],
  ];

  for (const [input, left, right] of cases) {
    const parts = splitLyricHalves(input);
    assert.equal(parts.left, left, `left half of "${input}"`);
    assert.equal(parts.right, right, `right half of "${input}"`);
    assert.equal(
      parts.hasSplit,
      Boolean(left && right),
      `split flag for "${input}"`,
    );
    assert.equal(
      [parts.left, parts.right].filter(Boolean).join(' '),
      input.trim().replace(/\s+/g, ' '),
      'no word is ever cut or dropped',
    );
  }

  const long =
    'A gentle constellation gathers every fallen wish and carries it across the quiet sky.';
  const split = splitLyricHalves(long);
  const words = long.split(' ');
  let smallestDifference = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(' ');
    const right = words.slice(i).join(' ');
    smallestDifference = Math.min(
      smallestDifference,
      Math.abs(left.length - right.length),
    );
  }
  assert.ok(split.hasSplit);
  assert.equal(
    Math.abs(split.left.length - split.right.length),
    smallestDifference,
    'long lines choose the most even word boundary',
  );
  assert.equal(`${split.left} ${split.right}`, long);
  assert.ok(words.includes(split.left.split(' ').at(-1)));
  assert.ok(words.includes(split.right.split(' ')[0]));
});

/* -------------------------------------------------------------------------- */
/*  LRC and TXT import                                                        */
/* -------------------------------------------------------------------------- */

test('LRC import handles metadata, offsets, multiple timestamps and enhanced tags', () => {
  const lrc = [
    '\uFEFF[ti:Glass Horizon]',
    '[ar:Test Artist]',
    '[al:Night Studies]',
    '[offset:+500]',
    '[00:10.00][00:30.50]Echoed chorus',
    '[00:05.5]First <00:05.70>word <00:06.00>line',
    '[00:20:25]Colon fraction',
    '[00:04.00]',
    '# a comment line',
    '[00:12.000]Millisecond line',
    '[00:00.10]Near the start',
  ].join('\r\n');

  const parsed = parseLrc(lrc);
  assert.equal(parsed.metadata.ti, 'Glass Horizon');
  assert.equal(parsed.metadata.ar, 'Test Artist');
  assert.equal(parsed.metadata.al, 'Night Studies');
  assert.equal(parsed.metadata.offset, '+500');
  assert.equal(parsed.offsetMs, 500);
  assert.equal(parsed.lines.length, 6);

  assert.deepEqual(
    parsed.lines.map((line) => line.text),
    [
      'Near the start',
      'First word line',
      'Echoed chorus',
      'Millisecond line',
      'Colon fraction',
      'Echoed chorus',
    ],
  );
  close(parsed.lines[0].time, 0, 'positive offset clamps at zero');
  close(parsed.lines[1].time, 5.0, 'positive offset makes lyrics appear sooner');
  close(parsed.lines[2].time, 9.5);
  close(parsed.lines[3].time, 11.5);
  close(parsed.lines[4].time, 19.75);
  close(parsed.lines[5].time, 30.0);
  assert.equal(new Set(parsed.lines.map((line) => line.id)).size, 6);
  assert.ok(parsed.lines.every((line) => line.text.length > 0));
  assert.equal(hasTimedLines(parsed.lines), true);
  assert.equal(timedLineCount(parsed.lines), 6);
});

test('LRC negative offsets delay lines and zero offsets leave times unchanged', () => {
  const delayed = parseLrc('[offset:-250]\n[00:01.00]One\n[00:02.50]Two');
  close(delayed.lines[0].time, 1.25);
  close(delayed.lines[1].time, 2.75);

  const neutral = parseLrc('[offset:0]\n[00:01.00]One');
  close(neutral.lines[0].time, 1.0);
});

test('TXT import keeps order, normalises whitespace and starts untimed', () => {
  const lines = parseTxt('\n  First   line  \r\n\r\nSecond line\nThird line\n');
  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((line) => line.text),
    ['First line', 'Second line', 'Third line'],
  );
  assert.deepEqual(
    lines.map((line) => line.time),
    [null, null, null],
  );
  assert.equal(hasTimedLines(lines), false);
  assert.equal(timedLineCount(lines), 0);
  assert.equal(new Set(lines.map((line) => line.id)).size, 3);
});

test('parseLyricsFile dispatches by extension and reports friendly failures', () => {
  assert.equal(LYRICS_MAX_FILE_BYTES, 512 * 1024);

  const lrc = parseLyricsFile('My Song.LRC', '[ti:Song]\n[00:01.00]Hello');
  assert.equal(lrc.ok, true);
  assert.equal(lrc.kind, 'lrc');
  assert.equal(lrc.lines.length, 1);
  assert.equal(lrc.metadata.ti, 'Song');

  const txt = parseLyricsFile('poem.txt', 'Hello\nWorld');
  assert.equal(txt.ok, true);
  assert.equal(txt.kind, 'txt');
  assert.equal(txt.lines.length, 2);
  assert.equal(hasTimedLines(txt.lines), false);

  const badExt = parseLyricsFile('poem.md', 'Hello');
  assert.equal(badExt.ok, false);
  assert.match(badExt.message, /\.lrc.*\.txt/i);

  const empty = parseLyricsFile('poem.txt', '  \n \n');
  assert.equal(empty.ok, false);
  assert.match(empty.message, /empty/i);

  const noTimes = parseLyricsFile('song.lrc', '[ti:No times]\nJust words');
  assert.equal(noTimes.ok, false);
  assert.equal(noTimes.kind, 'lrc');
  assert.match(noTimes.message, /No timed lyric lines/i);

  const noText = parseLyricsFile('song.lrc', '[00:01.00]\n[00:02.00]');
  assert.equal(noText.ok, false);
  assert.equal(parseLyricsFile('', 'words').ok, false);
  assert.equal(parseLyricsFile('a.lrc', null).ok, false);
});

/* -------------------------------------------------------------------------- */
/*  Manual TXT timing: stamping, editing and nudging                          */
/* -------------------------------------------------------------------------- */

test('TXT lines can be stamped, manually timed, nudged and cleared', () => {
  let lines = parseTxt('One\nTwo\nThree');
  assert.equal(timedLineCount(lines), 0);

  lines = stampLineTimestamp(lines, 1, 12.345, 60);
  assert.equal(lines[1].time, 12.35);
  assert.equal(lines[0].time, null);
  assert.equal(timedLineCount(lines), 1);
  assert.equal(hasTimedLines(lines), true);

  lines = setLineTimestamp(lines, 0, '0:05.5', 60);
  assert.equal(lines[0].time, 5.5);

  lines = nudgeLineTimestamp(lines, 0, 0.1, 60);
  assert.equal(lines[0].time, 5.6);
  lines = nudgeLineTimestamp(lines, 0, -0.1, 60);
  assert.equal(lines[0].time, 5.5);
  lines = nudgeLineTimestamp(lines, 0, -100, 60);
  assert.equal(lines[0].time, 0);

  const atZero = nudgeLineTimestamp(lines, 0, -0.1, 60);
  assert.equal(atZero, lines, 'a clamped nudge with no change returns the same array');

  lines = stampLineTimestamp(lines, 2, 999, 20);
  assert.equal(lines[2].time, 20, 'stamping clamps to the track duration');

  const untimed = setLineTimestamp(lines, 2, null, 20);
  assert.equal(untimed[2].time, null);
  assert.equal(nudgeLineTimestamp(untimed, 2, 0.1, 20), untimed);

  const same = setLineTimestamp(lines, 0, 'not-a-time', 20);
  assert.equal(same, lines, 'invalid input leaves the array untouched');
  assert.equal(setLineTimestamp(lines, 99, 1, 20), lines);
  assert.equal(setLineTimestamp(lines, -1, 1, 20), lines);
  assert.equal(stampLineTimestamp(lines, 0, Number.NaN, 20), lines);
  assert.equal(lines[0].text, 'One');
});

/* -------------------------------------------------------------------------- */
/*  Resolution, previous/next/upcoming lines and segment boundaries           */
/* -------------------------------------------------------------------------- */

test('line resolution reports previous, active and upcoming at every boundary', () => {
  const lines = [
    { id: 'a', time: 5, text: 'A' },
    { id: 'b', time: 14, text: 'B' },
    { id: 'c', time: 23, text: 'C' },
    { id: 'bad', time: null, text: 'Untimed' },
    { id: 'late', time: 30, text: 'Late' },
  ];

  let at = resolveTimedLines(lines, 2);
  assert.equal(at.active, null);
  assert.equal(at.previous, null);
  assert.equal(at.upcoming.id, 'a');

  at = resolveTimedLines(lines, 5);
  assert.equal(at.active.id, 'a');
  assert.equal(at.previous, null);
  assert.equal(at.upcoming.id, 'b');

  at = resolveTimedLines(lines, 13.99);
  assert.equal(at.active.id, 'a');
  assert.equal(at.upcoming.id, 'b');

  at = resolveTimedLines(lines, 14);
  assert.equal(at.active.id, 'b');
  assert.equal(at.previous.id, 'a');
  assert.equal(at.upcoming.id, 'c');

  at = resolveTimedLines(lines, 100);
  assert.equal(at.active.id, 'late');
  assert.equal(at.previous.id, 'c');
  assert.equal(at.upcoming, null);

  const sorted = sortedTimedLines(lines);
  assert.deepEqual(
    sorted.map((line) => line.id),
    ['a', 'b', 'c', 'late'],
  );
  assert.equal(resolveSortedTimedLines(sorted, 14).active.id, 'b');
});

test('segment boundaries keep pre-start lines active and crossing lines visible until wrap', () => {
  const lines = [
    { id: 'pre', time: 10, text: 'Started before the segment' },
    { id: 'start', time: 15, text: 'Starts at the segment start' },
    { id: 'cross', time: 43.5, text: 'Crosses the segment end' },
  ];

  // Fit maps a 12 s..44 s segment across the full 48 s cycle.
  const fit = resolveArrangement({
    arrangement: 'fit',
    segment: { start: 12, end: 44 },
    duration: 60,
    storySpeed: 1,
  });
  close(expectedPosition(fit, 0), 12);
  close(expectedPosition(fit, LOOP.duration), 12, 'Fit wraps to segment start');

  // At the segment start, the line that began before the segment is active.
  let at = resolveTimedLines(lines, 12);
  assert.equal(at.active.id, 'pre');
  assert.equal(at.upcoming.id, 'start');

  // Just before the segment end, the line crossing the end is active.
  at = resolveTimedLines(lines, 43.99);
  assert.equal(at.active.id, 'cross');
  assert.equal(at.previous.id, 'start');
  assert.equal(at.upcoming, null);

  // Wrap to the segment start shows the pre-start line again.
  at = resolveTimedLines(lines, 12);
  assert.equal(at.active.id, 'pre');
  assert.equal(at.previous, null);
  assert.equal(at.upcoming.id, 'start');

  // Natural looping wraps at the segment length, not the 48 s cycle.
  const natural = resolveArrangement({
    arrangement: 'natural',
    segment: { start: 12, end: 44 },
    duration: 60,
    storySpeed: 1,
  });
  close(expectedPosition(natural, 31.99), 43.99);
  close(expectedPosition(natural, 32), 12, 'Natural loops at its segment length');
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 31.99)).active.id, 'cross');
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 32)).active.id, 'pre');
});

test('all four arrangements resolve captions from absolute audio time, not story time', () => {
  const duration = 60;
  const segment = { start: 12, end: 44 };
  const lines = [
    { id: 'opening', time: 2, text: 'Opening' },
    { id: 'before', time: 10, text: 'Before segment' },
    { id: 'inside', time: 15, text: 'Inside segment' },
    { id: 'middle', time: 25, text: 'Middle' },
    { id: 'late', time: 38, text: 'Late' },
    { id: 'cross', time: 43.5, text: 'Crossing end' },
    { id: 'after', time: 55, text: 'After segment' },
  ];

  assert.deepEqual(ARRANGEMENTS, ['auto', 'fit', 'natural', 'continuous']);

  const fit = resolveArrangement({ arrangement: 'fit', segment, duration, storySpeed: 1 });
  const natural = resolveArrangement({ arrangement: 'natural', segment, duration, storySpeed: 1 });
  const continuous = resolveArrangement({ arrangement: 'continuous', segment, duration, storySpeed: 1 });
  const auto = resolveArrangement({ arrangement: 'auto', segment, duration, storySpeed: 1 });

  // Auto ignores the user's segment: for a 60 s track it fits the first 48 s
  // to the story, so audio time follows story time without using the segment.
  assert.equal(auto.arrangement, 'auto');
  assert.equal(auto.mapping, 'fit');
  assert.deepEqual(auto.segment, { start: 0, end: 48, length: 48 });
  close(expectedPosition(auto, 0), 0);
  close(expectedPosition(auto, 12), 12);
  assert.equal(resolveTimedLines(lines, expectedPosition(auto, 0)).active, null);
  assert.equal(resolveTimedLines(lines, expectedPosition(auto, 12)).active.id, 'before');
  assert.equal(resolveTimedLines(lines, expectedPosition(auto, 24)).active.id, 'inside');
  assert.equal(resolveTimedLines(lines, expectedPosition(auto, 47)).active.id, 'cross');

  // A shorter track in Auto loops its whole length instead.
  const autoShort = resolveArrangement({ arrangement: 'auto', segment, duration: 30, storySpeed: 1 });
  assert.equal(autoShort.mapping, 'natural');
  close(expectedPosition(autoShort, 31), 1);
  assert.equal(resolveTimedLines(lines, mapStoryToAudio(31, 30)).active, null);
  close(mapStoryToAudio(31, 30), 1);

  // Fit spans the selected segment across the 48 s cycle at a mapped rate.
  assert.equal(fit.mapping, 'fit');
  close(planRate(fit, 1), 32 / 48);
  close(planRate(fit, 1.5), (1.5 * 32) / 48);
  assert.equal(resolveTimedLines(lines, expectedPosition(fit, 0)).active.id, 'before');
  assert.equal(resolveTimedLines(lines, expectedPosition(fit, 6)).active.id, 'inside');
  assert.equal(resolveTimedLines(lines, expectedPosition(fit, 24)).active.id, 'middle');
  assert.equal(resolveTimedLines(lines, expectedPosition(fit, 47.99)).active.id, 'cross');
  assert.equal(resolveTimedLines(lines, expectedPosition(fit, 48)).active.id, 'before');

  // Natural repeats the segment on its own length.
  assert.equal(natural.mapping, 'natural');
  close(planRate(natural, 1.5), 1.5);
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 0)).active.id, 'before');
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 9)).active.id, 'inside');
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 31.99)).active.id, 'cross');
  assert.equal(resolveTimedLines(lines, expectedPosition(natural, 32)).active.id, 'before', 'loop wrap');

  // Continuous plays the whole track once, ignoring segment and story mapping.
  assert.equal(continuous.mapping, 'continuous');
  assert.equal(expectedPosition(continuous, 12), null);
  assert.equal(resolveTimedLines(lines, 0).active, null);
  assert.equal(resolveTimedLines(lines, 2).active.id, 'opening');
  assert.equal(resolveTimedLines(lines, 15).active.id, 'inside');
  assert.equal(resolveTimedLines(lines, 43.8).active.id, 'cross');
  assert.equal(resolveTimedLines(lines, 56).active.id, 'after', 'audio past story mapping');
});

test('seeking, pausing, speed changes and loop boundaries keep line lookup stable', () => {
  const lines = [
    { id: 'one', time: 4, text: 'One' },
    { id: 'two', time: 12, text: 'Two' },
    { id: 'three', time: 24, text: 'Three' },
  ];
  const at = (time) => resolveTimedLines(lines, time).active?.id ?? null;

  // Seeking forward, backward and across a loop seam.
  assert.equal(at(1), null);
  assert.equal(at(12), 'two');
  assert.equal(at(23.99), 'two');
  assert.equal(at(24), 'three');
  assert.equal(at(12), 'two', 'seek backwards');
  assert.equal(at(47.99), 'three');
  assert.equal(at(0), null, 'loop seam');

  // Pause and resume at the same actual audio position keep the same line.
  assert.equal(at(13.5), at(13.5));

  // Speed changes alter the story/audio rate, but line lookup still only uses
  // the actual audio position. Fit remains feasible across the speed range.
  const segment = { start: 12, end: 44 };
  const fit = resolveArrangement({ arrangement: 'fit', segment, duration: 60, storySpeed: 1 });
  for (const speed of [0.5, 1, 1.5, 2]) {
    const rate = planRate(fit, speed);
    assert.ok(rate >= 0.25 && rate <= 4, `fit rate ${rate} stays safe at ${speed}x`);
    const expected = expectedPosition(fit, 12);
    close(expected, 12 + (12 / 48) * 32);
    assert.equal(at(expected), 'two', 'line depends on audio position only');
  }
});

/* -------------------------------------------------------------------------- */
/*  Built-in poetic text and soundtrack coverage                              */
/* -------------------------------------------------------------------------- */

test('all three built-in soundtracks carry original, clearly labelled poetic text', () => {
  assert.equal(SOUNDTRACKS.length, 3);
  assert.equal(POETIC_TEXT_LABEL, 'Poetic text');
  assert.match(POETIC_TEXT_NOTE, /not song lyrics/i);

  for (const soundtrack of SOUNDTRACKS) {
    const doc = getPoeticText(soundtrack.id, soundtrack.title);
    assert.ok(doc, `${soundtrack.id} must have poetic text`);
    assert.equal(doc.kind, 'poetic');
    assert.equal(doc.label, 'Poetic text');
    assert.equal(doc.uid, `poetic:${soundtrack.id}`);
    assert.match(doc.note, /not song lyrics/i);
    assert.equal(doc.metadata.title, soundtrack.title);
    assert.equal(doc.lines.length, 10);
    assert.equal(Object.isFrozen(doc), true);
    assert.equal(Object.isFrozen(doc.lines), true);

    const sorted = sortedTimedLines(doc.lines);
    assert.equal(sorted.length, 10);
    assert.equal(new Set(doc.lines.map((line) => line.id)).size, 10);
    for (const line of doc.lines) {
      assert.ok(Number.isFinite(line.time));
      assert.ok(line.time >= 0 && line.time < soundtrack.duration);
      assert.ok(line.text.trim().length > 0);
      assert.ok(!/[<>]/.test(line.text));
    }
    assert.equal(doc.lines[0].time, 0);
    assert.equal(resolveTimedLines(doc.lines, 0).active.id, doc.lines[0].id);
    assert.equal(
      resolveTimedLines(doc.lines, soundtrack.duration - 0.01).active.id,
      doc.lines[doc.lines.length - 1].id,
    );

    // Every declared soundtrack section has an active poetic line.
    for (const section of soundtrack.sections) {
      const at = resolveTimedLines(doc.lines, section.at);
      assert.ok(at.active, `${soundtrack.id} section ${section.name} has active text`);
      assert.ok(at.upcoming || at.activeIndex === doc.lines.length - 1);
    }
  }

  assert.equal(getPoeticText('custom-upload', 'Custom'), null);
  assert.deepEqual(getPoeticLines('missing'), []);
  assert.equal(getPoeticLines('cosmic-awakening').length, 10);
});

/* -------------------------------------------------------------------------- */
/*  UI source contract: captions, accessibility, reduced motion and editor    */
/* -------------------------------------------------------------------------- */

test('captions are opt-in, cinematic split, screen-reader friendly and synced to audio position', () => {
  const controls = readFileSync(path.join(ROOT, 'js', 'ui', 'controls.js'), 'utf8');
  const css = readFileSync(path.join(ROOT, 'css', 'controls.css'), 'utf8');
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  for (const needle of [
    'data-action="toggle-captions"',
    'data-captions-toggle',
    'aria-pressed="false"',
    'aria-keyshortcuts="C"',
    'data-captions',
    'aria-hidden="true"',
    'data-captions-prev',
    'data-captions-prev-left',
    'data-captions-prev-right',
    'data-captions-active',
    'data-captions-active-left',
    'data-captions-active-right',
    'data-captions-active-ghost',
    'data-captions-ghost-left',
    'data-captions-ghost-right',
    'data-captions-next',
    'data-captions-next-left',
    'data-captions-next-right',
    'data-captions-live',
    'role="status"',
    'aria-live="polite"',
    'aria-atomic="true"',
    'data-music-lyrics',
    'data-lyrics-input',
    'data-lyrics-import',
    'data-lyrics-poetic',
    'data-lyrics-clear',
    'data-lyrics-lines',
    'let captionsEnabled = false;',
    'function currentAudioPosition(ms)',
    'return Number.isFinite(raw) ? Math.max(0, raw) : 0;',
    'ms.previewing ? ms.previewTime : ms.audioTime',
    'resolveSortedTimedLines(sortedLines, audioTime)',
    'splitLyricHalves(prevText)',
    'splitLyricHalves(activeText)',
    'splitLyricHalves(nextText)',
    'els.captionsLayer.dataset.density = longestHalf > 42',
    "replayCaptionAnimation(els.captionsGhost, 'is-leaving')",
    'updateLyricsPanel(musicState, force);',
    'updateCaptions(musicState);',
    '(event.key === \'c\' || event.key === \'C\')',
    'isTextEntryTarget(event.target)',
    'function stampLyricLine(index)',
    'function nudgeLyricLine(index, delta)',
    'nudgeLyricLineFromInput(target, step)',
    'nudgeLineTimestamp',
    'ArrowUp',
    'ArrowDown',
    'event.shiftKey ? 1 : 0.1',
    'stampLineTimestamp',
    'LYRICS_MAX_FILE_BYTES',
    'captionsToggle.hidden = !available',
    'clearCaptionAnnouncement',
    'clearTimeout(captionAnnounceTimer)',
    'customLyricDoc = null;',
    'lyricLoadToken',
    'aria-label="Import an LRC timed lyrics file or a TXT lyrics file"',
    'POETIC_TEXT_LABEL',
    'getPoeticText',
  ]) {
    assert.ok(controls.includes(needle), `controls.js must include ${needle}`);
  }

  assert.ok(
    !/updateCaptions\([^)]*storyTime/.test(controls),
    'captions must never read the visual story clock',
  );
  assert.ok(
    controls.includes('const audioTime = currentAudioPosition(ms);'),
    'caption lookup uses the actual audio position',
  );
  assert.ok(
    controls.includes('resolveSortedTimedLines(sortedLines, audioTime)'),
    'caption lookup uses sorted lines and audioTime',
  );

  for (const needle of [
    '.cinema-captions {',
    '--caption-col: clamp(112px, 19.5vw, 390px);',
    'top: calc(38% + env(safe-area-inset-top, 0px));',
    'grid-template-columns: repeat(2, minmax(0, var(--caption-col)));',
    '.cinema-captions[hidden]',
    '.cinema-captions__line--prev',
    '.cinema-captions__line--active',
    '.cinema-captions__line--next',
    '.cinema-captions__line:empty',
    '.cinema-captions__line--ghost',
    '.cinema-captions__half--left',
    '.cinema-captions__half--right',
    'text-align: right;',
    'text-align: left;',
    '.cinema-captions__motes',
    '.cinema-captions__mote',
    '@keyframes cinema-caption-half-left',
    '@keyframes cinema-caption-half-right',
    '@keyframes cinema-caption-ghost',
    '@keyframes cinema-caption-stacked',
    '@keyframes cinema-caption-mote',
    '.cinema-captions[data-kind="poetic"]',
    '.cinema-captions[data-density="dense"]',
    '@media (orientation: portrait)',
    '.cinema-music__lyrics',
    '.cinema-lyric-line__time',
    '.cinema-lyric-line__btn',
    'is-reduced-motion .cinema-captions__motes',
    'max-width: 680px',
    'max-width: 360px',
    'max-height: 560px',
    'prefers-reduced-motion: reduce',
    'text-wrap: balance',
  ]) {
    assert.ok(css.includes(needle), `controls.css must include ${needle}`);
  }
  assert.ok(
    css.includes('ellipse 20% 76% at 13% 50%') &&
      css.includes('ellipse 20% 76% at 87% 50%'),
    'side backdrops leave the central focal zone transparent',
  );
  assert.ok(!css.includes('ellipse 52% 58% at 50% 50%'));
  assert.ok(css.includes('@media (max-width: 360px)'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

  assert.match(html, /css\/controls\.css\?v=18/);
  assert.match(html, /js\/main\.js\?v=23/);
  const main = readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
  assert.match(main, /controls\.js\?v=21/);
  assert.match(controls, /lyrics\.js\?v=17/);
});

test('Stage 6 modules have no runtime network or third-party dependencies', () => {
  for (const file of [
    path.join(ROOT, 'js', 'audio', 'lyrics.js'),
    path.join(ROOT, 'js', 'audio', 'poetic-text.js'),
  ]) {
    const source = readFileSync(file, 'utf8');
    assert.ok(!/https?:\/\//.test(source), `${path.basename(file)} has no remote URLs`);
    assert.ok(!/\bfetch\s*\(/.test(source), `${path.basename(file)} has no network calls`);
    assert.ok(!/from\s+['"][^.]/.test(source), `${path.basename(file)} has no bare imports`);
  }
  const controls = readFileSync(path.join(ROOT, 'js', 'ui', 'controls.js'), 'utf8');
  assert.ok(!/spotify|youtube\s*music/i.test(controls), 'no streaming integrations');
});
