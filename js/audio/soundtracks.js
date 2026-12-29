/*
 * M10 Stage 4 — original built-in soundtrack catalogue.
 *
 * All three tracks are original compositions rendered by the development-time
 * pipeline in `tools/render_soundtracks.py` (deterministic NumPy synthesis and
 * LAME encoding). They are bundled locally under `assets/music/` and arranged
 * as seamless 48-second cinematic loops around the existing visual landmarks.
 * No external services or third-party recordings are involved.
 */
export const SOUNDTRACKS = Object.freeze([
  Object.freeze({
    id: 'cosmic-awakening',
    title: 'Cosmic Awakening',
    description: 'Ethereal pads, glassy chimes and a wide drifting glow.',
    mood: 'Atmospheric · Mysterious',
    src: 'assets/music/cosmic-awakening.mp3',
    duration: 48,
    sections: Object.freeze([
      Object.freeze({ at: 0, name: 'Opening sky' }),
      Object.freeze({ at: 9.6, name: 'Aurora veil' }),
      Object.freeze({ at: 20.6, name: 'Floating shards' }),
      Object.freeze({ at: 27.0, name: 'Gathering light' }),
      Object.freeze({ at: 32.45, name: 'Bloom swell' }),
      Object.freeze({ at: 38.8, name: 'Lake glow' }),
      Object.freeze({ at: 42.0, name: 'Return to stars' }),
    ]),
  }),
  Object.freeze({
    id: 'crystal-dreams',
    title: 'Crystal Dreams',
    description: 'Felt piano, delicate chimes and a slow shimmering lift.',
    mood: 'Dreamy · Delicate',
    src: 'assets/music/crystal-dreams.mp3',
    duration: 48,
    sections: Object.freeze([
      Object.freeze({ at: 0, name: 'First notes' }),
      Object.freeze({ at: 9.0, name: 'Chimes enter' }),
      Object.freeze({ at: 20.6, name: 'Lift' }),
      Object.freeze({ at: 27.0, name: 'Blooming phrase' }),
      Object.freeze({ at: 33.0, name: 'Emotional peak' }),
      Object.freeze({ at: 39.0, name: 'Settling glow' }),
      Object.freeze({ at: 42.0, name: 'Descending return' }),
    ]),
  }),
  Object.freeze({
    id: 'celestial-bloom',
    title: 'Celestial Bloom',
    description: 'A patient orchestral-style build into a luminous climax.',
    mood: 'Emotional · Cinematic',
    src: 'assets/music/celestial-bloom.mp3',
    duration: 48,
    sections: Object.freeze([
      Object.freeze({ at: 0, name: 'Low strings' }),
      Object.freeze({ at: 9.6, name: 'Arpeggios rise' }),
      Object.freeze({ at: 20.6, name: 'Arpeggios build' }),
      Object.freeze({ at: 27.0, name: 'Crescendo' }),
      Object.freeze({ at: 32.45, name: 'Grand bloom' }),
      Object.freeze({ at: 38.8, name: 'Lake resolution' }),
      Object.freeze({ at: 42.0, name: 'Withdrawal' }),
    ]),
  }),
]);

export const DEFAULT_SOUNDTRACK_ID = SOUNDTRACKS[0].id;

/** Returns the catalogue entry for an id, or null for unknown ids. */
export function findSoundtrack(id) {
  if (typeof id !== 'string') return null;
  for (let i = 0; i < SOUNDTRACKS.length; i += 1) {
    if (SOUNDTRACKS[i].id === id) return SOUNDTRACKS[i];
  }
  return null;
}
