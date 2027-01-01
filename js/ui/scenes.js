import { LOOP } from '../scene/loop-timeline.js?v=15';
import { SHARDS } from '../scene/crystal-shards.js?v=14';
import { FORMATION } from '../scene/crystal-formation.js?v=15';
import { MAGICAL } from '../scene/magical-lake.js?v=16';

/*
 * M10 scene shortcuts. Every start time is read from the existing milestone
 * timeline exports so the interface can never drift from the animation.
 */
export const SCENES = Object.freeze([
  Object.freeze({ id: 'cosmic-awakening', name: 'Cosmic Awakening', index: 1, start: 0 }),
  Object.freeze({
    id: 'floating-crystal-shards',
    name: 'Floating Crystal Shards',
    index: 2,
    start: SHARDS.start,
  }),
  Object.freeze({
    id: 'crystal-formation',
    name: 'Crystal Formation',
    index: 3,
    start: FORMATION.start,
  }),
  Object.freeze({ id: 'grand-bloom', name: 'Grand Bloom', index: 4, start: MAGICAL.start }),
  Object.freeze({ id: 'magical-lake', name: 'Magical Lake', index: 5, start: MAGICAL.settleAt }),
  Object.freeze({
    id: 'starlight-return',
    name: 'Starlight Return',
    index: 6,
    start: LOOP.returnStart,
  }),
]);

export const TIMELINE_DURATION = LOOP.duration;

/** Returns the scene containing a story time in [0, LOOP.duration]. */
export function sceneIndexAt(time) {
  let active = 0;
  for (let i = 0; i < SCENES.length; i += 1) {
    if (time >= SCENES[i].start) active = i;
  }
  return active;
}
