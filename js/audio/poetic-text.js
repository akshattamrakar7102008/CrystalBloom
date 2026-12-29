/*
 * M10 Stage 6 — original built-in poetic text.
 *
 * These are original short poems written for CrystalBloom's bundled
 * soundtracks. They are deliberately labelled "Poetic text" in every part of
 * the interface: they are not song lyrics, and no third-party text is used.
 * Timestamps align with each composition's existing 48-second section map.
 */

export const POETIC_TEXT_LABEL = 'Poetic text';
export const POETIC_TEXT_NOTE =
  'Original poetic text written for this soundtrack — not song lyrics.';

const POEMS = Object.freeze({
  'cosmic-awakening': Object.freeze([
    [0.0, 'Before the first light, the sky holds its breath.'],
    [5.0, 'A hush of stardust gathers at the edge of night.'],
    [9.6, 'Aurora veils drift open, pale and slow.'],
    [14.5, 'Somewhere a distant constellation turns to listen.'],
    [20.6, 'Shards of glass remember how to float.'],
    [27.0, 'Light leans closer, thread by silver thread.'],
    [32.45, 'And the horizon blooms without a sound.'],
    [38.8, 'A quiet lake keeps every falling star.'],
    [42.0, 'The night folds softly back into its beginning.'],
    [45.2, 'We carry the glow home.'],
  ]),
  'crystal-dreams': Object.freeze([
    [0.0, 'Soft keys touch the dark like first snow.'],
    [4.5, 'Each note a small lantern, swaying open.'],
    [9.0, 'Chimes arrive on a thread of silver air.'],
    [14.0, 'The room grows wide with quiet shimmer.'],
    [20.6, 'Lift, little light — the glass remembers flight.'],
    [27.0, 'A petal turns; the whole sky leans in.'],
    [33.0, 'Here, at the warm center of the dream, we bloom.'],
    [39.0, 'The glow lets go slowly, like breath on a window.'],
    [42.0, 'Fragments settle into a gentler blue.'],
    [45.5, 'Rest now beneath the dreaming crystal.'],
  ]),
  'celestial-bloom': Object.freeze([
    [0.0, 'Low strings wake the sleeping earth.'],
    [5.0, 'A slow pulse moves beneath the meadow.'],
    [9.6, 'Arpeggios climb like light through water.'],
    [15.0, 'Every step upward opens another window.'],
    [20.6, 'The sky gathers its brightest threads.'],
    [27.0, 'Hold — the whole horizon draws a breath.'],
    [32.45, 'Bloom, radiant heart; the lake turns to crystal.'],
    [38.8, 'Stillness settles over the mirrored shore.'],
    [42.0, 'Strings recede like a tide of stars.'],
    [45.2, 'Dawn waits gently on the other side.'],
  ]),
});

const POETIC_DOCS = new Map();

/**
 * Returns a cached, immutable poetic-text document for a built-in soundtrack
 * id, or null for unknown ids (including custom uploads).
 */
export function getPoeticText(trackId, trackTitle = '') {
  if (typeof trackId !== 'string' || !Object.prototype.hasOwnProperty.call(POEMS, trackId)) {
    return null;
  }
  if (POETIC_DOCS.has(trackId)) return POETIC_DOCS.get(trackId);
  const poem = POEMS[trackId];
  const lines = poem.map(([time, text], index) => ({
    id: `poetic-${trackId}-${index + 1}`,
    time,
    text,
  }));
  const doc = Object.freeze({
    uid: `poetic:${trackId}`,
    kind: 'poetic',
    label: POETIC_TEXT_LABEL,
    note: POETIC_TEXT_NOTE,
    fileName: '',
    metadata: Object.freeze({ title: trackTitle || '' }),
    offsetMs: 0,
    revision: 0,
    lines: Object.freeze(lines),
  });
  POETIC_DOCS.set(trackId, doc);
  return doc;
}

/** Convenience helper returning only the timed poetic lines. */
export function getPoeticLines(trackId, trackTitle = '') {
  const doc = getPoeticText(trackId, trackTitle);
  return doc ? doc.lines : [];
}
