/*
 * M10 Stage 6 — pure timed-text parsing, editing and lookup helpers.
 *
 * No DOM, media or network APIs are touched here. LRC import supports metadata
 * tags, multiple timestamps per line, enhanced word tags, centisecond and
 * millisecond precision, colon fractions and the standard `[offset:]` tag
 * (positive values make lyrics appear sooner, per the LRC specification).
 * TXT import keeps plain lines untimed so the interface can stamp or nudge
 * them against the live audio position.
 */

export const LYRICS_MAX_FILE_BYTES = 512 * 1024;

const LRC_TIMESTAMP_TAG = /^\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?$/;
const LRC_METADATA_TAG = /^\[([a-zA-Z#][a-zA-Z0-9_#-]*):([^\]]*)\]$/;
const ENHANCED_WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

function stripBom(text) {
  return String(text == null ? '' : text).replace(/^\uFEFF/, '');
}

/** Parses a fractional second string (`.5`, `.50`, `.500`) to seconds. */
function parseFraction(fraction) {
  if (fraction === undefined || fraction === null || fraction === '') return 0;
  const digits = String(fraction).replace(/[^\d]/g, '');
  if (!digits) return 0;
  return Number(`0.${digits}`) || 0;
}

/**
 * Parses a timestamp string to seconds, or returns null when invalid.
 * Accepts `m:ss`, `m:ss.xx`, `m:ss.xxx`, `m:ss:xx`, bracketed LRC tags and
 * plain seconds (`12.5`).
 */
export function parseTimestamp(input) {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? input : null;
  }
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (!text) return null;
  if (
    (text.startsWith('[') && text.endsWith(']')) ||
    (text.startsWith('<') && text.endsWith('>'))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (!text) return null;

  const colonMatch = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/.exec(text);
  if (colonMatch) {
    const minutes = Number(colonMatch[1]);
    const seconds = Number(colonMatch[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
      return null;
    }
    return minutes * 60 + seconds + parseFraction(colonMatch[3]);
  }

  const bareMatch = /^(\d+(?:[.,]\d+)?)$/.exec(text);
  if (bareMatch) {
    const value = Number(bareMatch[1].replace(',', '.'));
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  return null;
}

/** Formats seconds as `m:ss.xx` (or the requested 0-3 decimal precision). */
export function formatTimestamp(seconds, precision = 2) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const p = Math.max(0, Math.min(3, Math.floor(Number(precision) || 0)));
  const scale = 10 ** p;
  let total = Math.round(safe * scale);
  const minutes = Math.floor(total / (60 * scale));
  total -= minutes * 60 * scale;
  const secs = Math.floor(total / scale);
  const frac = total - secs * scale;
  const base = `${minutes}:${String(secs).padStart(2, '0')}`;
  if (p === 0) return base;
  return `${base}.${String(frac).padStart(p, '0')}`;
}

function parseOffsetMilliseconds(raw) {
  if (typeof raw !== 'string') return 0;
  const text = raw.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return 0;
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Parses an LRC document into metadata, offset and sorted timed lines.
 * Multiple timestamps on one line expand into separate entries; blank lines
 * and comments are skipped; enhanced `<mm:ss.xx>` word tags are stripped.
 */
export function parseLrc(input) {
  const metadata = {};
  let offsetMs = 0;
  const entries = [];
  const rawLines = stripBom(input).split(/\r?\n/);

  for (let row = 0; row < rawLines.length; row += 1) {
    const original = rawLines[row].trim();
    if (!original || original.startsWith('#')) continue;

    let rest = original;
    const timestamps = [];
    while (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      if (close === -1) break;
      const tag = rest.slice(1, close).trim();
      if (!LRC_TIMESTAMP_TAG.test(tag)) break;
      const parsed = parseTimestamp(tag);
      if (parsed === null) break;
      timestamps.push(parsed);
      rest = rest.slice(close + 1).trimStart();
    }

    if (timestamps.length > 0) {
      const text = rest
        .replace(ENHANCED_WORD_TAG, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;
      for (let i = 0; i < timestamps.length; i += 1) {
        entries.push({
          rawTime: timestamps[i],
          order: entries.length,
          text,
        });
      }
      continue;
    }

    const meta = LRC_METADATA_TAG.exec(original);
    if (meta) {
      const key = meta[1].toLowerCase();
      const value = meta[2].trim();
      if (key === 'offset') {
        metadata.offset = value;
        offsetMs = parseOffsetMilliseconds(value);
      } else {
        metadata[key] = value;
      }
    }
  }

  const shift = offsetMs / 1000;
  const lines = entries
    .map((entry) => ({
      time: Math.max(0, entry.rawTime - shift),
      order: entry.order,
      text: entry.text,
    }))
    .sort((a, b) => a.time - b.time || a.order - b.order)
    .map((entry, index) => ({
      id: `lrc-${index + 1}`,
      time: entry.time,
      text: entry.text,
    }));

  return { metadata, offsetMs, lines };
}

/** Splits a plain-text lyrics file into untimed lines, preserving order. */
export function parseTxt(input) {
  const lines = [];
  const rawLines = stripBom(input).split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const text = rawLines[i].replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push({
      id: `txt-${lines.length + 1}`,
      time: null,
      text,
    });
  }
  return lines;
}

/**
 * Dispatches an uploaded lyrics file by extension and returns a clean result
 * object with a user-facing error message on failure.
 */
export function parseLyricsFile(fileName, text) {
  const name = typeof fileName === 'string' ? fileName : '';
  const lower = name.toLowerCase();
  const content = typeof text === 'string' ? text : '';
  if (!/\.(lrc|txt)$/.test(lower)) {
    return {
      ok: false,
      kind: '',
      fileName: name,
      message: 'Choose an .lrc timed-lyrics file or a .txt lyrics file.',
    };
  }
  if (!content.trim()) {
    return {
      ok: false,
      kind: '',
      fileName: name,
      message: 'That lyrics file is empty.',
    };
  }
  if (lower.endsWith('.lrc')) {
    const parsed = parseLrc(content);
    if (!parsed.lines.length) {
      return {
        ok: false,
        kind: 'lrc',
        fileName: name,
        message: 'No timed lyric lines were found in this LRC file.',
      };
    }
    return {
      ok: true,
      kind: 'lrc',
      fileName: name,
      lines: parsed.lines,
      metadata: parsed.metadata,
      offsetMs: parsed.offsetMs,
      message: '',
    };
  }
  const lines = parseTxt(content);
  if (!lines.length) {
    return {
      ok: false,
      kind: 'txt',
      fileName: name,
      message: 'That lyrics file is empty.',
    };
  }
  return {
    ok: true,
    kind: 'txt',
    fileName: name,
    lines,
    metadata: {},
    offsetMs: 0,
    message: '',
  };
}

/** Number of lines with a valid timestamp. */
export function timedLineCount(lines) {
  if (!Array.isArray(lines)) return 0;
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line && Number.isFinite(line.time) && line.time >= 0) count += 1;
  }
  return count;
}

/** True when at least one line can be synchronized to audio. */
export function hasTimedLines(lines) {
  return timedLineCount(lines) > 0;
}

/**
 * Splits a display line into two balanced parts at a natural word boundary.
 * The first half is intended for the left side of the frame and the second
 * for the right; words are never broken. A single word is returned whole in
 * the left half. Whitespace is normalised to single spaces.
 */
export function splitLyricHalves(text) {
  const words = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { left: '', right: '', hasSplit: false };
  if (words.length === 1) return { left: words[0], right: '', hasSplit: false };

  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(' ');
    const right = words.slice(i).join(' ');
    const difference = Math.abs(left.length - right.length);
    const longest = Math.max(left.length, right.length);
    if (
      !best ||
      difference < best.difference ||
      (difference === best.difference && longest < best.longest)
    ) {
      best = { left, right, difference, longest };
    }
  }
  return { left: best.left, right: best.right, hasSplit: true };
}

/** Returns a stable, time-sorted copy of the timed lines. */
export function sortedTimedLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .map((line, index) => ({ line, index }))
    .filter(
      ({ line }) =>
        line &&
        Number.isFinite(line.time) &&
        line.time >= 0 &&
        typeof line.text === 'string' &&
        line.text.length > 0,
    )
    .sort((a, b) => a.line.time - b.line.time || a.index - b.index)
    .map(({ line }) => line);
}

/**
 * Resolves the previous, active and upcoming lines at a given absolute audio
 * time. A line stays active until the next line begins (or indefinitely after
 * the last line), so a line whose start lies before a selected loop segment
 * remains visible across the segment start, and a line crossing the segment
 * end stays visible until the audio wraps or seeks.
 */
export function resolveTimedLines(lines, time) {
  return resolveSortedTimedLines(sortedTimedLines(lines), time);
}

/**
 * Resolves previous, active and upcoming lines against an already sorted
 * timed-line array (the result of `sortedTimedLines` or parsed LRC output).
 * Lets animation loops cache the sorted array and only binary-search per frame.
 */
export function resolveSortedTimedLines(sorted, time) {
  const list = Array.isArray(sorted) ? sorted : [];
  const t = Number.isFinite(time) ? Math.max(0, time) : 0;
  if (!list.length) {
    return {
      activeIndex: -1,
      previous: null,
      active: null,
      upcoming: null,
      time: t,
      sorted: list,
    };
  }

  let low = 0;
  let high = list.length - 1;
  let activeIndex = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (list[mid].time <= t + 1e-9) {
      activeIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (activeIndex < 0) {
    return {
      activeIndex: -1,
      previous: null,
      active: null,
      upcoming: list[0],
      time: t,
      sorted: list,
    };
  }

  return {
    activeIndex,
    previous: activeIndex > 0 ? list[activeIndex - 1] : null,
    active: list[activeIndex],
    upcoming: activeIndex + 1 < list.length ? list[activeIndex + 1] : null,
    time: t,
    sorted: list,
  };
}

function clampEditedTime(time, duration) {
  const upper =
    Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const clamped = Math.min(upper, Math.max(0, time));
  return Math.round(clamped * 100) / 100;
}

/**
 * Returns a new lines array with one timestamp changed. Pass `null` to clear a
 * timestamp. Invalid indices or values leave the original array untouched.
 */
export function setLineTimestamp(lines, index, time, duration) {
  if (!Array.isArray(lines) || !Number.isInteger(index)) return lines;
  if (index < 0 || index >= lines.length) return lines;
  const line = lines[index];
  if (!line) return lines;

  let nextTime = null;
  if (time !== null && time !== undefined && time !== '') {
    const parsed = typeof time === 'number' ? time : parseTimestamp(time);
    if (parsed === null || !Number.isFinite(parsed)) return lines;
    nextTime = clampEditedTime(parsed, duration);
  }
  if (nextTime === line.time) return lines;
  const copy = lines.slice();
  copy[index] = { ...line, time: nextTime };
  return copy;
}

/** Stamps a line at an audio position, clamped to the track duration. */
export function stampLineTimestamp(lines, index, audioTime, duration) {
  if (!Number.isFinite(audioTime)) return lines;
  return setLineTimestamp(lines, index, Math.max(0, audioTime), duration);
}

/**
 * Returns a new lines array with one timestamp nudged by `delta` seconds.
 * Untimed lines are left untouched.
 */
export function nudgeLineTimestamp(lines, index, delta, duration) {
  if (!Array.isArray(lines) || !Number.isInteger(index)) return lines;
  if (!Number.isFinite(delta)) return lines;
  if (index < 0 || index >= lines.length) return lines;
  const line = lines[index];
  if (!line || !Number.isFinite(line.time)) return lines;
  return setLineTimestamp(lines, index, line.time + delta, duration);
}
