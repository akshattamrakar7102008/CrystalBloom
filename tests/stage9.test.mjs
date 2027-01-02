import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  DEFAULT_VISUAL_RENDER_PARAMS,
  DEFAULT_VISUAL_SETTINGS,
  VISUAL_CUSTOM_PRESET,
  VISUAL_DEFAULT_PRESET,
  VISUAL_PRESET_IDS,
  VISUAL_PRESETS,
  VISUAL_SAVED_STORAGE_KEY,
  VISUAL_SETTINGS_SCHEMA,
  VISUAL_SETTING_GROUPS,
  VISUAL_STORAGE_KEY,
  applyVisualPreset,
  createDefaultVisualSettings,
  createVisualSettings,
  deriveVisualRenderParams,
  loadSavedVisualSettings,
  loadVisualSettings,
  normalizeVisualPreset,
  normalizeVisualSettings,
  resetVisualSettings,
  saveCustomVisualSettings,
  saveVisualSettings,
  visualPresetFor,
} from '../js/scene/visual-settings.js';
import { COLORS, warmRgb } from '../js/scene/palette.js';
import {
  REACTIVE_STORAGE_KEY,
  createReactiveSettings,
  loadReactiveSettings,
  saveReactiveSettings,
} from '../js/audio/reactive-settings.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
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

const clone = (value) => JSON.parse(JSON.stringify(value));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

/* -------------------------------------------------------------------------- */
/*  Defaults and schema                                                       */
/* -------------------------------------------------------------------------- */

test('default visual settings match the centralized schema and neutral M10 baseline', () => {
  assert.equal(VISUAL_STORAGE_KEY, 'crystalbloom.visualSettings.v1');
  assert.equal(VISUAL_DEFAULT_PRESET, 'crystal-paradise');
  assert.deepEqual(VISUAL_PRESET_IDS, [
    'cosmic-dream',
    'crystal-paradise',
    'frozen-aurora',
    'celestial-night',
  ]);
  assert.deepEqual(VISUAL_SETTING_GROUPS, ['environment', 'flower', 'particles', 'effects']);

  const defaults = createDefaultVisualSettings();
  assert.deepEqual(defaults, DEFAULT_VISUAL_SETTINGS);
  assert.equal(defaults.preset, VISUAL_DEFAULT_PRESET);
  assert.deepEqual(Object.keys(defaults), ['preset', ...VISUAL_SETTING_GROUPS]);

  for (const [groupKey, group] of Object.entries(VISUAL_SETTINGS_SCHEMA)) {
    assert.equal(typeof group.label, 'string');
    assert.ok(group.label.length > 0);
    assert.deepEqual(Object.keys(defaults[groupKey]), Object.keys(group.fields));
    for (const [fieldKey, field] of Object.entries(group.fields)) {
      assert.equal(defaults[groupKey][fieldKey], field.default, `${groupKey}.${fieldKey} default`);
      assert.ok(field.min < field.max);
      assert.ok(field.step > 0);
      assert.ok(field.default >= field.min && field.default <= field.max);
      assert.equal(typeof field.label, 'string');
    }
  }

  assert.equal(defaults.environment.hueShift, 0);
  assert.equal(defaults.flower.hueShift, 0);
  for (const groupKey of ['environment', 'flower', 'particles', 'effects']) {
    for (const fieldKey of Object.keys(VISUAL_SETTINGS_SCHEMA[groupKey].fields)) {
      if (fieldKey === 'hueShift') continue;
      assert.equal(defaults[groupKey][fieldKey], 1, `${groupKey}.${fieldKey} is a unit multiplier`);
    }
  }

  assert.ok(Object.isFrozen(DEFAULT_VISUAL_SETTINGS));
  assert.ok(Object.isFrozen(DEFAULT_VISUAL_SETTINGS.environment));
  assert.ok(Object.isFrozen(VISUAL_SETTINGS_SCHEMA.environment.fields.hueShift));
  assert.ok(Object.isFrozen(VISUAL_PRESETS));

  const fresh = createDefaultVisualSettings();
  fresh.environment.brightness = 0.7;
  fresh.preset = 'cosmic-dream';
  assert.deepEqual(createDefaultVisualSettings(), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(createVisualSettings(), DEFAULT_VISUAL_SETTINGS);
});

test('createVisualSettings merges partial overrides over defaults and drops unknown keys', () => {
  const settings = createVisualSettings({
    preset: 'custom',
    environment: { brightness: 1.2, unknown: 7 },
    particles: { density: 1.4 },
    extraGroup: { anything: true },
  });
  assert.equal(settings.preset, VISUAL_CUSTOM_PRESET);
  assert.equal(settings.environment.brightness, 1.2);
  assert.equal(settings.environment.saturation, 1);
  assert.equal(settings.particles.density, 1.4);
  assert.equal(settings.particles.sparkle, 1);
  assert.equal(settings.flower.glow, 1);
  assert.equal('unknown' in settings.environment, false);
  assert.equal('extraGroup' in settings, false);
});

/* -------------------------------------------------------------------------- */
/*  Four presets                                                              */
/* -------------------------------------------------------------------------- */

test('all four presets are complete, bounded, distinct and frozen', () => {
  assert.deepEqual(Object.keys(VISUAL_PRESETS), VISUAL_PRESET_IDS);
  assert.deepEqual(
    VISUAL_PRESET_IDS.map((id) => VISUAL_PRESETS[id].label),
    ['Cosmic Dream', 'Crystal Paradise', 'Frozen Aurora', 'Celestial Night'],
  );

  const baseline = createDefaultVisualSettings();
  for (const id of VISUAL_PRESET_IDS) {
    const preset = VISUAL_PRESETS[id];
    assert.equal(preset.id, id);
    assert.equal(typeof preset.description, 'string');
    assert.ok(preset.description.length > 0);
    assert.ok(Object.isFrozen(preset));
    assert.ok(Object.isFrozen(preset.values));
    assert.ok(Object.isFrozen(preset.values.environment));

    const applied = applyVisualPreset(id);
    assert.deepEqual(applied, { preset: id, ...clone(preset.values) });
    assert.deepEqual(normalizeVisualSettings(applied), applied, `${id} values survive normalization unchanged`);
    assert.notEqual(applied, applyVisualPreset(id));
    assert.equal(visualPresetFor(applied), preset);
    assert.equal(visualPresetFor(id), preset);
  }

  const paradise = applyVisualPreset('crystal-paradise');
  assert.deepEqual(paradise, baseline, 'Crystal Paradise is the exact neutral M10 baseline');

  for (const id of ['cosmic-dream', 'frozen-aurora', 'celestial-night']) {
    assert.notDeepEqual(applyVisualPreset(id), baseline, `${id} differs from the M10 baseline`);
  }
  assert.notDeepEqual(applyVisualPreset('cosmic-dream'), applyVisualPreset('frozen-aurora'));
  assert.notDeepEqual(applyVisualPreset('frozen-aurora'), applyVisualPreset('celestial-night'));
  assert.notDeepEqual(applyVisualPreset('cosmic-dream'), applyVisualPreset('celestial-night'));

  assert.equal(applyVisualPreset('unknown-preset').preset, VISUAL_DEFAULT_PRESET);
  assert.deepEqual(applyVisualPreset('unknown-preset'), baseline);
  assert.equal(applyVisualPreset(VISUAL_CUSTOM_PRESET).preset, VISUAL_DEFAULT_PRESET);
  assert.equal(visualPresetFor('unknown-preset'), VISUAL_PRESETS[VISUAL_DEFAULT_PRESET]);
  assert.equal(visualPresetFor({ preset: 'custom' }), VISUAL_PRESETS[VISUAL_DEFAULT_PRESET]);
  assert.equal(visualPresetFor(null), VISUAL_PRESETS[VISUAL_DEFAULT_PRESET]);
});

/* -------------------------------------------------------------------------- */
/*  Validation and normalization                                              */
/* -------------------------------------------------------------------------- */

test('invalid inputs, types and values fall back to defaults or clamp and snap', () => {
  for (const invalid of [undefined, null, [], 'settings', 42, true, () => {}]) {
    assert.deepEqual(normalizeVisualSettings(invalid), DEFAULT_VISUAL_SETTINGS);
  }

  const defaults = createDefaultVisualSettings();
  const wrongTypes = normalizeVisualSettings({
    preset: 99,
    environment: 'bright',
    flower: ['glow'],
    particles: null,
    effects: { bloom: '1.2', shimmer: null, vignette: true, grain: {} },
  });
  assert.deepEqual(wrongTypes, defaults);
  assert.deepEqual(
    normalizeVisualSettings({
      environment: {
        hueShift: NaN,
        saturation: Infinity,
        brightness: -Infinity,
        atmosphereDensity: [2],
      },
    }),
    defaults,
  );

  const clamped = normalizeVisualSettings({
    environment: { hueShift: 999, saturation: 0, brightness: 9, atmosphereDensity: -4 },
    flower: { hueShift: -999, crystalClarity: 12, glow: 0, coreWarmth: 10 },
    particles: { density: -1, size: 99, speed: 0, sparkle: 5 },
    effects: { bloom: -2, shimmer: 7, vignette: 0, grain: 8 },
  });
  assert.deepEqual(clamped.environment, {
    hueShift: 180,
    saturation: 0.5,
    brightness: 1.4,
    atmosphereDensity: 0.25,
  });
  assert.deepEqual(clamped.flower, {
    hueShift: -90,
    crystalClarity: 1.5,
    glow: 0.5,
    coreWarmth: 1.5,
  });
  assert.deepEqual(clamped.particles, { density: 0.25, size: 1.5, speed: 0.5, sparkle: 1.5 });
  assert.deepEqual(clamped.effects, { bloom: 0, shimmer: 1.5, vignette: 0, grain: 1.5 });

  const snapped = normalizeVisualSettings({
    environment: { hueShift: 12.6, brightness: 1.237 },
    flower: { hueShift: -17.4, crystalClarity: 1.234 },
    particles: { density: 0.876 },
    effects: { bloom: 1.005 },
  });
  assert.equal(snapped.environment.hueShift, 13);
  assert.equal(snapped.environment.brightness, 1.24);
  assert.equal(snapped.flower.hueShift, -17);
  assert.equal(snapped.flower.crystalClarity, 1.23);
  assert.equal(snapped.particles.density, 0.88);
  assert.equal(snapped.effects.bloom, 1);
});

test('normalizeVisualPreset accepts presets and custom state, otherwise defaults', () => {
  for (const id of VISUAL_PRESET_IDS) assert.equal(normalizeVisualPreset(id), id);
  assert.equal(normalizeVisualPreset(VISUAL_CUSTOM_PRESET), VISUAL_CUSTOM_PRESET);
  for (const invalid of ['neon', '', null, undefined, 4, {}, []]) {
    assert.equal(normalizeVisualPreset(invalid), VISUAL_DEFAULT_PRESET);
  }
  const custom = normalizeVisualSettings({
    preset: 'custom',
    environment: { hueShift: 45 },
  });
  assert.equal(custom.preset, 'custom');
  assert.equal(custom.environment.hueShift, 45);
});

/* -------------------------------------------------------------------------- */
/*  Persistence: missing and corrupted storage                                */
/* -------------------------------------------------------------------------- */

test('missing storage and unavailable storage APIs return defaults safely', () => {
  assert.deepEqual(loadVisualSettings(), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(loadVisualSettings(null), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(loadVisualSettings({}), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(loadVisualSettings(memoryStorage()), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(
    loadVisualSettings({
      getItem() {
        return null;
      },
    }),
    DEFAULT_VISUAL_SETTINGS,
  );
  assert.deepEqual(
    loadVisualSettings({
      getItem() {
        throw new Error('blocked');
      },
    }),
    DEFAULT_VISUAL_SETTINGS,
  );

  assert.equal(saveVisualSettings(null, DEFAULT_VISUAL_SETTINGS), false);
  assert.equal(saveVisualSettings({}, DEFAULT_VISUAL_SETTINGS), false);
  assert.equal(
    saveVisualSettings(
      {
        setItem() {
          throw new Error('quota');
        },
      },
      DEFAULT_VISUAL_SETTINGS,
    ),
    false,
  );
  assert.deepEqual(resetVisualSettings(), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(resetVisualSettings(null), DEFAULT_VISUAL_SETTINGS);
});

test('corrupted stored data is ignored or normalized without throwing', () => {
  for (const raw of ['{broken json', '', 'null', '[]', '"text"', '42', 'true']) {
    const storage = memoryStorage({ [VISUAL_STORAGE_KEY]: raw });
    assert.deepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS, `raw: ${raw}`);
  }

  const corruptedShape = memoryStorage({
    [VISUAL_STORAGE_KEY]: JSON.stringify({
      preset: 'not-a-preset',
      environment: { hueShift: 'hot', brightness: 99, saturation: 0 },
      flower: 'broken',
      particles: { density: null, speed: -10 },
      effects: ['bloom'],
      injected: { admin: true },
    }),
  });
  const loaded = loadVisualSettings(corruptedShape);
  assert.deepEqual(loaded, {
    preset: VISUAL_DEFAULT_PRESET,
    environment: { hueShift: 0, saturation: 0.5, brightness: 1.4, atmosphereDensity: 1 },
    flower: { hueShift: 0, crystalClarity: 1, glow: 1, coreWarmth: 1 },
    particles: { density: 1, size: 1, speed: 0.5, sparkle: 1 },
    effects: { bloom: 1, shimmer: 1, vignette: 1, grain: 1 },
  });
  assert.equal('injected' in loaded, false);

  const corruptedRaw = '{still broken';
  const storage = memoryStorage({ [VISUAL_STORAGE_KEY]: corruptedRaw });
  const fresh = resetVisualSettings(storage);
  assert.deepEqual(fresh, DEFAULT_VISUAL_SETTINGS);
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null);
});

/* -------------------------------------------------------------------------- */
/*  Save, restore and reset                                                   */
/* -------------------------------------------------------------------------- */

test('settings save and restore through the namespaced key with normalization', () => {
  const storage = memoryStorage();
  const preset = applyVisualPreset('frozen-aurora');
  assert.equal(saveVisualSettings(storage, preset), true);
  assert.deepEqual([...storage.data.keys()], [VISUAL_STORAGE_KEY]);
  assert.deepEqual(JSON.parse(storage.getItem(VISUAL_STORAGE_KEY)), preset);
  assert.deepEqual(loadVisualSettings(storage), preset);

  const restored = loadVisualSettings(storage);
  restored.environment.brightness = 0.6;
  assert.deepEqual(loadVisualSettings(storage), preset, 'loaded settings are a fresh copy');

  const dirty = {
    preset: 'custom',
    environment: { brightness: 99, saturation: 'bad' },
    particles: { density: 1.111 },
    ignoredKey: true,
  };
  assert.equal(saveVisualSettings(storage, dirty), true);
  const stored = JSON.parse(storage.getItem(VISUAL_STORAGE_KEY));
  assert.deepEqual(stored, normalizeVisualSettings(dirty));
  assert.equal(stored.environment.brightness, 1.4);
  assert.equal(stored.environment.saturation, 1);
  assert.equal(stored.particles.density, 1.11);
  assert.equal('ignoredKey' in stored, false);
  assert.deepEqual(loadVisualSettings(storage), stored);
});

test('reset removes the saved visual settings and restores defaults', () => {
  const storage = memoryStorage({ unrelated: 'keep me' });
  saveVisualSettings(storage, applyVisualPreset('celestial-night'));
  assert.notDeepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);

  const reset = resetVisualSettings(storage);
  assert.deepEqual(reset, DEFAULT_VISUAL_SETTINGS);
  assert.notEqual(reset, DEFAULT_VISUAL_SETTINGS);
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null);
  assert.equal(storage.getItem('unrelated'), 'keep me');
  assert.deepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(resetVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);

  reset.environment.brightness = 0.7;
  assert.deepEqual(createDefaultVisualSettings(), DEFAULT_VISUAL_SETTINGS);
});

test('reset overwrites defaults when removeItem is unavailable or throws', () => {
  const writes = new Map();
  const withoutRemove = {
    getItem: (key) => (writes.has(key) ? writes.get(key) : null),
    setItem: (key, value) => writes.set(key, value),
  };
  saveVisualSettings(withoutRemove, applyVisualPreset('cosmic-dream'));
  const first = resetVisualSettings(withoutRemove);
  assert.deepEqual(first, DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(JSON.parse(writes.get(VISUAL_STORAGE_KEY)), DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(loadVisualSettings(withoutRemove), DEFAULT_VISUAL_SETTINGS);

  let stored = JSON.stringify(applyVisualPreset('cosmic-dream'));
  const throwingRemove = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
    removeItem: () => {
      throw new Error('remove denied');
    },
  };
  const second = resetVisualSettings(throwingRemove);
  assert.deepEqual(second, DEFAULT_VISUAL_SETTINGS);
  assert.equal(stored, JSON.stringify(DEFAULT_VISUAL_SETTINGS));

  const broken = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('remove denied');
    },
  };
  assert.deepEqual(resetVisualSettings(broken), DEFAULT_VISUAL_SETTINGS);
});

/* -------------------------------------------------------------------------- */
/*  Independence from audio-reactive settings                                 */
/* -------------------------------------------------------------------------- */

test('visual settings never interfere with audio-reactive settings', () => {
  assert.notEqual(VISUAL_STORAGE_KEY, REACTIVE_STORAGE_KEY);
  assert.ok(VISUAL_STORAGE_KEY.startsWith('crystalbloom.visualSettings.'));
  assert.ok(REACTIVE_STORAGE_KEY.startsWith('crystalbloom.audioReactive.'));

  const storage = memoryStorage();
  const reactiveInput = { enabled: true, preset: 'expressive', intensity: 0.85 };
  assert.equal(saveReactiveSettings(storage, reactiveInput), true);
  const reactiveRaw = storage.getItem(REACTIVE_STORAGE_KEY);
  const reactiveExpected = createReactiveSettings(reactiveInput);

  saveVisualSettings(storage, applyVisualPreset('frozen-aurora'));
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);
  loadVisualSettings(storage);
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);

  resetVisualSettings(storage);
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);
  assert.deepEqual(loadReactiveSettings(storage), reactiveExpected);

  storage.setItem(VISUAL_STORAGE_KEY, '{corrupted visual');
  assert.deepEqual(loadReactiveSettings(storage), reactiveExpected);
  assert.deepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);

  storage.setItem(REACTIVE_STORAGE_KEY, '{corrupted reactive');
  assert.deepEqual(loadVisualSettings(storage), DEFAULT_VISUAL_SETTINGS);
  saveVisualSettings(storage, applyVisualPreset('cosmic-dream'));
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), '{corrupted reactive');
});

/* -------------------------------------------------------------------------- */
/*  M11-B rendering integration                                               */
/* -------------------------------------------------------------------------- */

test('deriveVisualRenderParams centralizes normalized settings with neutral defaults', () => {
  const params = deriveVisualRenderParams(DEFAULT_VISUAL_SETTINGS);
  assert.deepEqual(params, DEFAULT_VISUAL_RENDER_PARAMS);
  assert.equal(params.preset, VISUAL_DEFAULT_PRESET);
  assert.equal(params.environment.filter, '');
  assert.equal(params.flower.filter, '');
  assert.equal(params.environment.colorNeutral, true);
  assert.equal(params.flower.colorNeutral, true);
  for (const flag of Object.keys(params.neutral)) {
    assert.equal(params.neutral[flag], true, `default neutral.${flag}`);
  }
  assert.ok(Object.isFrozen(params));
  assert.ok(Object.isFrozen(params.environment));
  assert.ok(Object.isFrozen(params.flower));
  assert.ok(Object.isFrozen(params.particles));
  assert.ok(Object.isFrozen(params.effects));
  assert.ok(Object.isFrozen(params.neutral));
  assert.deepEqual(deriveVisualRenderParams(applyVisualPreset('crystal-paradise')), params);

  const frozen = deriveVisualRenderParams(applyVisualPreset('frozen-aurora'));
  assert.equal(
    frozen.environment.filter,
    'hue-rotate(28deg) saturate(1.2) brightness(1.08)',
  );
  assert.equal(frozen.flower.filter, 'hue-rotate(34deg) contrast(1.3)');
  assert.equal(frozen.environment.colorNeutral, false);
  assert.equal(frozen.flower.colorNeutral, false);
  assert.equal(frozen.neutral.environment, false);
  assert.equal(frozen.neutral.environmentColor, false);
  assert.equal(frozen.neutral.atmosphere, false);
  assert.equal(frozen.neutral.flower, false);
  assert.equal(frozen.neutral.flowerColor, false);
  assert.equal(frozen.neutral.particles, false);
  assert.equal(frozen.neutral.effects, false);

  const bright = deriveVisualRenderParams({
    preset: 'custom',
    environment: { brightness: 1.2 },
  });
  assert.equal(bright.environment.filter, 'brightness(1.2)');
  assert.equal(bright.environment.colorNeutral, false);
  assert.equal(bright.neutral.environmentColor, false);
  assert.equal(bright.neutral.atmosphere, true);

  const partial = deriveVisualRenderParams({
    preset: 'custom',
    environment: { saturation: 0.8 },
    flower: { hueShift: -12 },
  });
  assert.equal(partial.environment.filter, 'saturate(0.8)');
  assert.equal(partial.flower.filter, 'hue-rotate(-12deg)');

  const flowerClarity = deriveVisualRenderParams({
    preset: 'custom',
    flower: { crystalClarity: 0.9, glow: 1.2, coreWarmth: 0.8 },
  });
  assert.equal(flowerClarity.flower.filter, 'contrast(0.9)');
  assert.equal(flowerClarity.neutral.flower, false);
  assert.equal(flowerClarity.neutral.flowerColor, false);

  const normalized = deriveVisualRenderParams({
    environment: { hueShift: 500, brightness: 99 },
    flower: { crystalClarity: 0 },
  });
  assert.equal(normalized.environment.hueShift, 180);
  assert.equal(normalized.environment.brightness, 1.4);
  assert.equal(normalized.flower.crystalClarity, 0.5);
  assert.match(normalized.environment.filter, /hue-rotate\(180deg\)/);
  assert.match(normalized.flower.filter, /contrast\(0\.5\)/);

  const signatures = VISUAL_PRESET_IDS.map((id) =>
    JSON.stringify(deriveVisualRenderParams(applyVisualPreset(id))),
  );
  assert.equal(new Set(signatures).size, VISUAL_PRESET_IDS.length);
});

test('warmRgb keeps neutral cores byte-identical and grades warmth both ways', () => {
  const base = [255, 224, 190];
  assert.equal(warmRgb(COLORS.warm), COLORS.warm);
  assert.equal(warmRgb(base, 1), base);

  const warm = warmRgb(base, 1.3);
  assert.notEqual(warm, base);
  assert.deepEqual(base, [255, 224, 190], 'input colour is not mutated');
  assert.ok(warm[1] < base[1] && warm[2] < base[2]);

  assert.deepEqual(warmRgb(base, 1.5), warmRgb(base, 9));
  const cool = warmRgb(base, 0.7);
  assert.ok(cool[2] > base[2]);
  assert.deepEqual(warmRgb(base, 0.5), warmRgb(base, -10));
});

test('cosmic scene pushes centralized params to every layer and guards neutral filters', () => {
  const scene = read('js/scene/cosmic-scene.js');
  assert.match(
    scene,
    /import\s*\{[\s\S]*DEFAULT_VISUAL_RENDER_PARAMS,[\s\S]*deriveVisualRenderParams,[\s\S]*\}\s*from '\.\/visual-settings\.js\?v=\d+'/,
  );
  assert.match(scene, /let visualParams = DEFAULT_VISUAL_RENDER_PARAMS;/);
  for (const layer of [
    'atmosphere',
    'aurora',
    'particles',
    'flower',
    'field',
    'shards',
    'formation',
    'lake',
  ]) {
    assert.match(scene, new RegExp(`${layer}\\.setVisualParams\\(visualParams\\)`));
  }
  assert.match(
    scene,
    /function setVisualSettings\(settings\) \{\s*visualParams = deriveVisualRenderParams\(settings\);\s*syncVisualParams\(\);\s*return visualParams;\s*\}/,
  );
  assert.match(scene, /getVisualRenderParams: \(\) => visualParams/);
  assert.match(scene, /const envFilter = visualParams\.environment\.filter;/);
  assert.match(scene, /const flowerFilter = visualParams\.flower\.filter;/);
  assert.match(scene, /if \(envFilter\) ctx\.filter = envFilter;/);
  assert.match(scene, /if \(flowerFilter\) ctx\.filter = flowerFilter;/);
  assert.match(scene, /ctx\.filter = 'none';/);
  assert.equal(/globalAlpha\s*=\s*[^;]*1\.5/.test(scene), false, 'scene never assigns raw multipliers');
});

test('visual params integrate with each layer while keeping neutral fast paths', () => {
  const layers = {
    'js/scene/atmosphere.js': [
      /params\.environment\.atmosphereDensity/,
      /buildMotes\(width, height, density\)/,
      /buildOrbs\(width, height, density\)/,
      /1 \+ \(density - 1\) \* 0\.2/,
      /setVisualParams,/,
    ],
    'js/scene/aurora.js': [
      /params\.effects\.shimmer/,
      /params\.effects\.bloom/,
      /params\.environment\.atmosphereDensity/,
      /const glowLift = 1 \+ \(visual\.bloom - 1\) \* 0\.65;/,
      /const shimmer = visual\.shimmer \* \(1 \+ 0\.16 \* rHigh\);/,
      /setVisualParams,/,
    ],
    'js/scene/particles.js': [
      /const densityChanged = next\.density !== visual\.density;/,
      /if \(densityChanged && width > 0\) buildParticles\(\);/,
      /density === 1[\s\S]{0,40}\? quality\.bokeh/,
      /const t = time \* visual\.speed;/,
      /const sizeMul = visual\.size;/,
      /const sparkle = visual\.sparkle \* \(1 \+ 0\.44 \* rHigh \+ 0\.33 \* rSparkle\);/,
      /setVisualParams,/,
    ],
    'js/scene/flower.js': [
      /params\.flower\.glow/,
      /params\.flower\.coreWarmth/,
      /if \(visualWarmth !== builtWarmth\) rebuildCoreSprites\(\);/,
      /paintCoreSprite\(radius \* 1\.22 \* renderDpr, visualWarmth\)/,
      /\(1 \+ 0\.51 \* rHigh \+ 0\.21 \* rIntensity \+ 0\.25 \* rSparkle\) \* visualGlow/,
      /warmRgb\(/,
      /setVisualParams,/,
    ],
    'js/scene/flower-field.js': [
      /params\.flower\.glow/,
      /glowMul = 1/,
      /drawFlower\(ctx, flower, t, rootX, rootY, alpha, px, cur, visualGlow\);/,
      /setVisualParams,/,
    ],
    'js/scene/crystal-shards.js': [
      /params\.flower\.glow/,
      /params\.flower\.coreWarmth/,
      /if \(styleCtx === ctx && styleWarmth === visualWarmth\) return;/,
      /\(1 \+ 0\.36 \* rMid \+ 0\.27 \* rBass \+ 0\.23 \* rIntensity\) \* visualGlow/,
      /haloBase/,
      /warmRgb\(/,
      /setVisualParams,/,
    ],
    'js/scene/crystal-formation.js': [
      /params\.flower\.glow/,
      /params\.flower\.coreWarmth/,
      /warmRgb\(COLORS\.warm, visualWarmth\)/,
      /visualGlow/,
      /setVisualParams,/,
    ],
    'js/scene/magical-lake.js': [
      /params\.effects\.bloom/,
      /params\.effects\.shimmer/,
      /function bloomLift\(\) \{\s*return 1 \+ \(visualBloom - 1\) \* 0\.65;/,
      /function shimmerFlow\(t\)/,
      /\(1 \+ 0\.61 \* rMid \+ 0\.25 \* rIntensity \+ 0\.14 \* rBass\) \* visualShimmer/,
      /shimmerFlow\(t\)/,
      /bloomLift\(\)/,
      /setVisualParams,/,
    ],
  };
  for (const [file, patterns] of Object.entries(layers)) {
    const source = read(file);
    for (const pattern of patterns) {
      assert.match(source, pattern, `${file} should match ${pattern}`);
    }
  }
});

test('main applies persisted settings to scene and CSS overlays without touching audio reactivity', () => {
  const main = read('js/main.js');
  const css = read('css/main.css');
  assert.match(main, /from '\.\/scene\/visual-settings\.js\?v=\d+'/);
  assert.match(main, /loadVisualSettings\(\)/);
  assert.match(main, /normalizeVisualSettings\(/);
  assert.match(main, /saveVisualSettings\(undefined, normalized\)/);
  assert.match(main, /resetVisualSettings as clearStoredVisualSettings/);
  assert.match(main, /scene\.setVisualSettings\(normalized\)/);
  assert.match(main, /setProperty\('--cb-vignette', String\(vignette\)\)/);
  assert.match(main, /setProperty\('--cb-grain', String\(grain\)\)/);
  assert.match(main, /removeProperty\('--cb-vignette'\)/);
  assert.match(main, /removeProperty\('--cb-grain'\)/);
  assert.match(main, /applyVisualSettings\(visualSettings, false\);\s*scene\.resize\(\);/);
  assert.match(main, /previewVisualSettings\(settings\)/);
  assert.match(main, /sameVisualSettings\(visualSettings, normalized\)/);
  assert.match(main, /visualRevision !== before && !loop\.isRunning\(\)/);
  assert.match(main, /if \(persist\) saveVisualSettings\(undefined, normalized\)/);
  assert.match(main, /getVisualSettings\(\)/);
  assert.match(main, /setVisualSettings\(settings\)/);
  assert.match(main, /resetVisualSettings\(\)/);
  assert.match(main, /getVisualRenderParams\(\)/);
  assert.equal(/crystalbloom\.audioReactive/.test(main), false);
  assert.equal(/localStorage\.clear\s*\(/.test(main), false);

  assert.match(
    css,
    /\.cosmos__vignette\s*\{[\s\S]*?opacity:\s*var\(--cb-vignette, 1\);/,
  );
  assert.match(
    css,
    /\.cosmos__grain\s*\{[\s\S]*?opacity:\s*calc\(0\.075 \* var\(--cb-grain, 1\)\);/,
  );
  assert.match(
    css,
    /@media \(max-width: 600px\)\s*\{\s*\.cosmos__grain\s*\{\s*opacity:\s*calc\(0\.06 \* var\(--cb-grain, 1\)\);/,
  );
});

/* -------------------------------------------------------------------------- */
/*  M11-C customization UI, saved custom slot and integration                 */
/* -------------------------------------------------------------------------- */

test('saved custom configuration slot is separate, validated and reset-safe', () => {
  assert.equal(VISUAL_SAVED_STORAGE_KEY, 'crystalbloom.visualSettings.custom.v1');
  assert.notEqual(VISUAL_SAVED_STORAGE_KEY, VISUAL_STORAGE_KEY);
  assert.ok(VISUAL_SAVED_STORAGE_KEY.startsWith('crystalbloom.visualSettings.'));
  assert.equal(VISUAL_SAVED_STORAGE_KEY.startsWith('crystalbloom.audioReactive.'), false);

  const storage = memoryStorage({ unrelated: 'keep me' });
  assert.equal(loadSavedVisualSettings(storage), null);
  assert.equal(loadSavedVisualSettings(null), null);

  const custom = normalizeVisualSettings({
    preset: 'cosmic-dream',
    environment: { hueShift: 42, brightness: 1.23 },
    flower: { glow: 1.31 },
    particles: { density: 1.37 },
    effects: { bloom: 0.72, grain: 0.8 },
  });
  assert.equal(saveCustomVisualSettings(storage, custom), true);
  const saved = loadSavedVisualSettings(storage);
  assert.equal(saved.preset, VISUAL_CUSTOM_PRESET, 'saved snapshot is always a custom configuration');
  assert.equal(saved.environment.hueShift, 42);
  assert.equal(saved.environment.brightness, 1.23);
  assert.equal(saved.flower.glow, 1.31);
  assert.equal(saved.particles.density, 1.37);
  assert.equal(saved.effects.bloom, 0.72);
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null, 'saving custom does not write the active key');
  assert.deepEqual([...storage.data.keys()].sort(), [VISUAL_SAVED_STORAGE_KEY, 'unrelated'].sort());

  saved.environment.hueShift = 0;
  assert.equal(loadSavedVisualSettings(storage).environment.hueShift, 42, 'loaded snapshot is a fresh copy');

  saveVisualSettings(storage, applyVisualPreset('frozen-aurora'));
  assert.equal(loadSavedVisualSettings(storage).environment.hueShift, 42);
  resetVisualSettings(storage);
  assert.equal(storage.getItem(VISUAL_STORAGE_KEY), null);
  assert.equal(loadSavedVisualSettings(storage).environment.hueShift, 42, 'reset keeps the saved custom slot');
  assert.equal(storage.getItem('unrelated'), 'keep me');

  for (const raw of ['{broken', 'null', '[]', '"text"', '42', 'true']) {
    const corrupted = memoryStorage({ [VISUAL_SAVED_STORAGE_KEY]: raw });
    assert.equal(loadSavedVisualSettings(corrupted), null, `raw: ${raw}`);
  }
  const throwingRead = {
    getItem() {
      throw new Error('blocked');
    },
  };
  assert.equal(loadSavedVisualSettings(throwingRead), null);
  assert.equal(saveCustomVisualSettings(null, custom), false);
  assert.equal(saveCustomVisualSettings({}, custom), false);
  assert.equal(
    saveCustomVisualSettings(
      {
        setItem() {
          throw new Error('quota');
        },
      },
      custom,
    ),
    false,
  );
});

test('saved custom slot and visuals stay independent from audio reactive storage', () => {
  const storage = memoryStorage();
  const reactiveInput = { enabled: true, preset: 'expressive', intensity: 0.85 };
  assert.equal(saveReactiveSettings(storage, reactiveInput), true);
  const reactiveRaw = storage.getItem(REACTIVE_STORAGE_KEY);

  const custom = applyVisualPreset('celestial-night');
  saveCustomVisualSettings(storage, custom);
  saveVisualSettings(storage, custom);
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);

  resetVisualSettings(storage);
  assert.equal(storage.getItem(REACTIVE_STORAGE_KEY), reactiveRaw);
  assert.equal(loadSavedVisualSettings(storage).preset, VISUAL_CUSTOM_PRESET);
  assert.equal(loadSavedVisualSettings(storage).environment.hueShift, custom.environment.hueShift);
  assert.equal(storage.getItem(VISUAL_SAVED_STORAGE_KEY).includes('audioReactive'), false);
});

test('visual settings panel template offers presets, schema groups and accessible actions', () => {
  const controls = read('js/ui/controls.js');
  const css = read('css/controls.css');
  const main = read('js/main.js');

  assert.deepEqual(
    VISUAL_SETTING_GROUPS.map((groupKey) => VISUAL_SETTINGS_SCHEMA[groupKey].label),
    ['Environment', 'Flower & crystal', 'Particles', 'Advanced effects'],
  );
  assert.match(controls, /from '\.\.\/scene\/visual-settings\.js\?v=\d+'/);
  assert.match(controls, /VISUAL_PRESET_IDS/);
  assert.match(controls, /VISUAL_PRESETS/);
  assert.match(controls, /VISUAL_SETTINGS_SCHEMA/);
  assert.match(controls, /VISUAL_SETTING_GROUPS/);
  assert.match(controls, /applyVisualPreset\(/);
  assert.match(controls, /normalizeVisualSettings\(/);

  /* All four presets are generated from the shared preset metadata. */
  assert.match(controls, /data-visual-preset="\$\{id\}"/);
  assert.match(controls, /data-visual-preset="\$\{id\}"[\s\S]{0,80}aria-pressed="false"/);
  assert.match(controls, /class="cinema-visual__preset-dot"/);

  /* Schema-driven slider groups with output feedback and ARIA labels. */
  assert.match(controls, /data-visual-group="\$\{groupKey\}"/);
  assert.match(controls, /data-visual-field="\$\{groupKey\}\.\$\{fieldKey\}"/);
  assert.match(controls, /<output[\s\S]{0,200}data-visual-value="\$\{groupKey\}\.\$\{fieldKey\}"/);
  assert.match(controls, /type="range"/);
  assert.match(controls, /aria-label="\$\{field\.label\}"/);
  assert.match(controls, /aria-valuetext=/);
  assert.match(controls, /aria-describedby="\$\{valueId\}"/);
  assert.match(controls, /<label[\s\S]{0,120}for="\$\{id\}"/);

  /* Group semantics and status/live feedback. */
  assert.match(controls, /data-visual[\s\S]{0,180}role="group"[\s\S]{0,160}aria-labelledby="cinema-visual-label"/);
  assert.match(controls, /data-visual-status[\s\S]{0,180}role="status"[\s\S]{0,120}aria-live="polite"/);
  assert.match(controls, /data-visual-active/);
  assert.match(controls, /data-visual-description/);
  assert.match(controls, /Save custom configuration/);
  assert.match(controls, /Restore saved configuration/);
  assert.match(controls, /Reset to original defaults/);
  assert.match(controls, /data-action="visual-save"/);
  assert.match(controls, /data-action="visual-restore"/);
  assert.match(controls, /data-action="visual-reset"/);

  /* M13-A/M13-B: visual settings and the Music surface are mounted as
     dedicated floating surfaces outside the bottom cinema panel. */
  const visualShellIndex = controls.indexOf('class="cinema-visual-shell"');
  const visualIndex = controls.indexOf('data-visual\n');
  const musicShellIndex = controls.indexOf('class="cinema-music-shell"');
  const mainIndex = controls.indexOf('data-cinema-main');
  const bottomPanelIndex = controls.indexOf('class="cinema-panel"');
  const reactiveIndex = controls.indexOf('data-reactive\n');
  const musicIndex = controls.indexOf('class="cinema-music"');
  assert.ok(visualShellIndex > 0 && visualIndex > visualShellIndex && musicShellIndex > visualIndex);
  assert.ok(musicShellIndex < mainIndex && mainIndex < bottomPanelIndex);
  assert.ok(reactiveIndex > musicShellIndex && musicIndex > reactiveIndex && mainIndex > musicIndex);
  assert.ok(controls.indexOf('data-visual-panel') < mainIndex, 'floating visual panel is mounted outside the bottom panel');
  assert.ok(controls.indexOf('data-music-panel') < mainIndex, 'floating music panel is mounted outside the bottom panel');
  const bottomPanelBlock = controls.slice(bottomPanelIndex, controls.indexOf('class="cinema-captions"'));
  assert.equal(bottomPanelBlock.includes('data-visual'), false);
  assert.equal(bottomPanelBlock.includes('data-reactive'), false);
  assert.equal(bottomPanelBlock.includes('data-music'), false);

  /* Actions sync the renderer through the main-owned clock APIs. */
  assert.match(controls, /clock\.setVisualSettings\(normalized\)/);
  assert.match(controls, /clock\.previewVisualSettings\(normalized\)/);
  assert.match(controls, /clock\.resetVisualSettings\(\)/);
  assert.match(controls, /clock\.saveCustomVisualSettings\(\)/);
  assert.match(controls, /clock\.restoreSavedVisualSettings\(\)/);
  assert.match(controls, /clock\.getVisualRevision\(\)/);
  assert.match(controls, /getSavedVisualSettings/);
  assert.match(controls, /preset:\s*VISUAL_CUSTOM_PRESET/);
  assert.match(controls, /function commitVisualSettings\(next, status = null, persist = true\)/);
  assert.match(controls, /els\.visual\.addEventListener\('input'/);
  assert.match(controls, /els\.visual\.addEventListener\('change'/);
  assert.match(controls, /handleVisualFieldInput\(input, false\)/);
  assert.match(controls, /handleVisualFieldInput\(input, true\)/);
  assert.match(controls, /data-visual-field/);
  assert.match(controls, /pollVisualSettings\(\);/);
  assert.equal((controls.match(/addEventListener\('input'/g) || []).length >= 1, true);
  assert.equal((controls.match(/addEventListener\('change'/g) || []).length >= 1, true);
  const updateVisualSource = controls.slice(
    controls.indexOf('function updateVisual'),
    controls.indexOf('function adoptVisualFromClock'),
  );
  assert.ok(updateVisualSource.length > 500);
  assert.equal(/createElement|innerHTML|insertAdjacentHTML/.test(updateVisualSource), false, 'panel DOM is created once from the template');

  /* The visual controller never touches reactive settings. */
  const visualBlock = controls.slice(
    controls.indexOf('M11-C — visual customization controls'),
    controls.indexOf('function updateMusic'),
  );
  assert.ok(visualBlock.length > 500);
  assert.equal(/setReactiveSettings|reactiveSettings|saveReactiveSettings/.test(visualBlock), false);

  /* Main exposes revisioned, persistent custom save/restore APIs. */
  assert.match(main, /loadSavedVisualSettings/);
  assert.match(main, /persistCustomVisualSettings/);
  assert.match(main, /VISUAL_CUSTOM_PRESET/);
  assert.match(main, /visualRevision \+= 1/);
  assert.match(main, /getVisualRevision\(\)/);
  assert.match(main, /getSavedVisualSettings\(\)/);
  assert.match(main, /saveCustomVisualSettings\(\)/);
  assert.match(main, /restoreSavedVisualSettings\(\)/);
  assert.match(main, /return applyVisualSettings\(saved, true\)/);

  /* Glass-like styling, active indication, focus and reduced-motion rules. */
  assert.match(css, /\.cinema-visual\b/);
  assert.match(css, /\.cinema-visual__preset\[aria-pressed="true"\]/);
  assert.match(css, /\.cinema-visual__preset\[aria-pressed="true"\] \.cinema-visual__preset-dot/);
  assert.match(css, /\.cinema-visual__summary:focus-visible/);
  assert.match(css, /\.cinema-visual__status\.is-error/);
  assert.match(css, /\.cinema\.is-reduced-motion \.cinema-visual \*/);
  assert.match(css, /\.cinema-visual__groups\s*\{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.cinema-visual__preset-grid\s*\{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.cinema-visual__actions \.cinema-chip\s*\{[\s\S]*?min-height: 44px/);
  assert.match(css, /@media \(max-width: 680px\)[\s\S]*?\.cinema-visual__range\s*\{[\s\S]*?height: 44px/);
  assert.match(css, /@media \(max-width: 360px\)[\s\S]*?\.cinema-visual__preset/);
});

test('visual customizations and reactive settings remain independent in UI wiring', () => {
  const controls = read('js/ui/controls.js');
  const main = read('js/main.js');
  assert.equal(/crystalbloom\.audioReactive/.test(main), false);
  assert.equal(/localStorage\.clear\s*\(/.test(main), false);
  assert.equal(/setReactiveSettings\(/.test(controls.slice(controls.indexOf('function handleVisualFieldInput'), controls.indexOf('function updateMusic'))), false);
  assert.match(controls, /function handleVisualPreset/);
  assert.match(controls, /function handleVisualSave/);
  assert.match(controls, /function handleVisualRestore/);
  assert.match(controls, /function handleVisualReset/);
  assert.match(controls, /Custom configuration saved\./);
  assert.match(controls, /Saved custom configuration restored\./);
  assert.match(controls, /Original defaults restored\./);
});
