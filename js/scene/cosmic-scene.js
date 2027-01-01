import { clamp, lerp } from '../core/random.js?v=9';
import { createAtmosphere } from './atmosphere.js?v=12';
import { createAurora } from './aurora.js?v=13';
import { AWAKENING, createAwakening } from './awakening.js?v=12';
import { createBackdrop } from './backdrop.js?v=12';
import { createCrystalFormation } from './crystal-formation.js?v=15';
import { SHARDS, createCrystalShards } from './crystal-shards.js?v=14';
import { createFlowerField } from './flower-field.js?v=15';
import { createFlower, flowerLayoutFor } from './flower.js?v=18';
import {
  normalizeQualityMode,
  qualityFor,
  resolveQualityDpr,
} from './field.js?v=10';
import { createMagicalLake } from './magical-lake.js?v=16';
import { resolveReturn } from './loop-timeline.js?v=15';
import { createMeteorLayer } from './meteors.js?v=11';
import { createMountains } from './mountains.js?v=14';
import { createNebula } from './nebula.js?v=11';
import { createNetworkLayer } from './network.js?v=14';
import { createParticleLayer } from './particles.js?v=14';
import { setBakeFilters } from './sprite-bake.js?v=3';
import {
  DEFAULT_VISUAL_RENDER_PARAMS,
  deriveVisualRenderParams,
} from './visual-settings.js?v=4';
import {
  applyReactiveProfile,
  createReactiveProfile,
  reactiveQualityTier,
} from '../audio/reactive-settings.js?v=3';

/*
 * Milestone 5: the particle flower awakens first, then the cosmic scene
 * dissolves into the aurora landscape (Milestone 4) from the awakening's
 * exported hand-off time.
 *
 * Milestone 6: once that 11-second landscape completes (SHARDS.start), the
 * meadow dissolves back into deep space and two floating crystal forms emerge.
 * Milestone 7: at SHARDS.formationStart those clusters converge into the
 * crystal flower while a glowing cracked, reflective ground spreads beneath.
 * Milestone 8: once settled, a grand bloom releases luminous energy and turns
 * the cracked ground into a magical reflective lake framed by aurora, mountain
 * ranges, mist, glowing shore blossoms and drifting fireflies.
 * Reduced motion settles straight on the finished crystal-flower lake scene.
 */
const TRANSITION_DELAY = AWAKENING.landscapeStart;
const TRANSITION_DURATION = 11;

/* Reduced motion always shows the settled final tableau, never the return. */
const NO_RETURN = Object.freeze({
  returning: false,
  progress: 0,
  cosmicRecovery: 0,
  network: 1,
  formation: 1,
  field: 1,
  atmosphere: 1,
  lake: 1,
  mountains: 1,
  aurora: 1,
  flower: 1,
});

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createCosmicScene(canvas) {
  const stage = canvas.parentElement ?? canvas;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const backdrop = createBackdrop();
  const nebula = createNebula();
  const particles = createParticleLayer();
  const network = createNetworkLayer();
  const meteors = createMeteorLayer();
  const flower = createFlower();
  const awakening = createAwakening();
  const shards = createCrystalShards();
  const formation = createCrystalFormation(shards);
  const lake = createMagicalLake();

  /* Milestone 4 — magical landscape layers. */
  const aurora = createAurora();
  const mountains = createMountains();
  const field = createFlowerField();
  const atmosphere = createAtmosphere();

  /* Foreground pointer (mouse / touch): parallax, flower tilt, local particle response. */
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, active: false, presence: 0 };
  /* Device tilt (mobile): steering for the sky only, when supported and permitted. */
  const tilt = { x: 0, y: 0, targetX: 0, targetY: 0, active: false };
  /* Resolved background steering: user input plus a slow autonomous drift. */
  const drift = { x: 0, y: 0 };
  const cursor = { x: 0, y: 0, power: 0, reach: 0, pull: 0 };

  let width = 0;
  let height = 0;
  let dpr = 0;
  let quality = null;
  let qualityMode = 'auto';
  let appliedQualityMode = 'auto';

  /* Stage 7: audio-reactive profile refreshed in place every frame. It stays
     inactive (all zeros) whenever analysis is unavailable, disabled or
     reduced motion is requested, preserving the approved static look. */
  const reactiveProfile = createReactiveProfile();
  let audioAnalysis = null;
  let audioSettings = null;
  /* M11-B: the single derived visual-settings object consumed by every layer. */
  let visualParams = DEFAULT_VISUAL_RENDER_PARAMS;

  function syncVisualParams() {
    /* M12-A: hand the derived colour filters to the sprite pre-bake module so
       cached layers can bake them once instead of filtering every draw op. */
    setBakeFilters(visualParams.environment.filter, visualParams.flower.filter);
    atmosphere.setVisualParams(visualParams);
    aurora.setVisualParams(visualParams);
    particles.setVisualParams(visualParams);
    flower.setVisualParams(visualParams);
    field.setVisualParams(visualParams);
    shards.setVisualParams(visualParams);
    formation.setVisualParams(visualParams);
    lake.setVisualParams(visualParams);
  }

  /** Applies visual customization settings through the shared derived params. */
  function setVisualSettings(settings) {
    visualParams = deriveVisualRenderParams(settings);
    syncVisualParams();
    return visualParams;
  }

  /* Per-frame colour filters are read from visualParams at draw time. */
  syncVisualParams();

  function measure() {
    const rect = stage.getBoundingClientRect();
    return {
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    };
  }

  /** Re-measures and rebuilds only when viewport, pixel ratio or quality changed. */
  function resize() {
    const size = measure();
    const nextDpr = resolveQualityDpr(
      size.width,
      size.height,
      window.devicePixelRatio || 1,
      qualityMode,
    );

    if (
      size.width === width &&
      size.height === height &&
      Math.abs(nextDpr - dpr) < 0.001 &&
      qualityMode === appliedQualityMode
    ) {
      return false;
    }

    width = size.width;
    height = size.height;
    dpr = nextDpr;

    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    quality = qualityFor(width, height, qualityMode);
    appliedQualityMode = qualityMode;
    const layout = flowerLayoutFor(width, height);
    backdrop.resize(width, height, dpr, quality);
    nebula.resize(width, height);
    particles.resize(width, height, quality);
    meteors.resize(width, height);
    flower.resize(width, height, dpr, quality);
    awakening.resize(width, height, quality, layout);
    shards.resize(width, height, quality);
    formation.resize(width, height, dpr, quality);
    lake.resize(width, height, dpr, quality);
    network.resize(width, height, quality, dpr);

    aurora.resize(width, height);
    mountains.resize(width, height, dpr);
    field.resize(width, height, dpr, quality, layout);
    atmosphere.resize(width, height);

    return true;
  }

  function setPointer(x, y, active = true) {
    pointer.targetX = clamp(x, -1, 1);
    pointer.targetY = clamp(y, -1, 1);
    pointer.active = active !== false;
  }

  function setOrientation(x, y) {
    tilt.targetX = clamp(x, -1, 1);
    tilt.targetY = clamp(y, -1, 1);
    tilt.active = true;
  }

  /** Switches the visual quality preset; `auto` restores the Milestone 9 path. */
  function setQuality(mode) {
    const nextMode = normalizeQualityMode(mode);
    if (nextMode === qualityMode) return false;
    qualityMode = nextMode;
    return resize();
  }

  function getQuality() {
    return qualityMode;
  }

  /* Recovers the preset density (0.5 / 0.75 / 1) from the frozen quality
     budget without altering the approved qualityFor() shape. */
  function qualityDensity() {
    if (!quality) return 1;
    const base = 128 * quality.areaFactor;
    return base > 0 ? clamp(quality.stars / base, 0.25, 1) : 1;
  }

  /** Analysis cadence tier for the music engine: low / medium / high. */
  function getQualityTier() {
    return reactiveQualityTier({
      density: qualityDensity(),
      mode: qualityMode,
      width,
      height,
    });
  }

  function setAudioReactive(analysis, settings) {
    audioAnalysis = analysis || null;
    audioSettings = settings || null;
    return reactiveProfile;
  }

  function render(
    time,
    dt = 0,
    reduceMotion = false,
    ambientTime = time,
    cycleIndex = 0,
  ) {
    if (!quality) return;

    const story = Math.max(0, time);
    const ambient = Math.max(0, ambientTime);

    if (reduceMotion) {
      pointer.x = 0;
      pointer.y = 0;
      pointer.targetX = 0;
      pointer.targetY = 0;
      pointer.active = false;
      pointer.presence = 0;
      tilt.x = 0;
      tilt.y = 0;
      tilt.targetX = 0;
      tilt.targetY = 0;
      tilt.active = false;
      cursor.x = 0;
      cursor.y = 0;
      cursor.power = 0;
      /* `drift` is intentionally preserved: with the ambient clock frozen it
         keeps the reduced-motion sky in the exact phase it had on toggle. */
    } else {
      const step = Math.max(0, dt);
      const ease = 1 - Math.exp(-step * 4.2);
      pointer.x += (pointer.targetX - pointer.x) * ease;
      pointer.y += (pointer.targetY - pointer.y) * ease;
      pointer.presence +=
        ((pointer.active ? 1 : 0) - pointer.presence) * (1 - Math.exp(-step * 5.2));

      const easeTilt = 1 - Math.exp(-step * 2.8);
      tilt.x += (tilt.targetX - tilt.x) * easeTilt;
      tilt.y += (tilt.targetY - tilt.y) * easeTilt;

      /* Slow Lissajous drift keeps the sky breathing when nobody is steering. */
      const autoX =
        Math.sin(ambient * 0.083) * 0.3 + Math.sin(ambient * 0.029 + 1.4) * 0.1;
      const autoY =
        Math.cos(ambient * 0.067 + 0.6) * 0.24 + Math.cos(ambient * 0.023 + 2.1) * 0.08;
      const steerX = pointer.active ? pointer.x : tilt.active ? tilt.x * 0.9 : 0;
      const steerY = pointer.active ? pointer.y : tilt.active ? tilt.y * 0.9 : 0;
      const autoWeight = pointer.active || tilt.active ? 0.7 : 1;
      drift.x = steerX + autoX * autoWeight;
      drift.y = steerY + autoY * autoWeight;

      const sizeScale = quality.scale;
      cursor.x = (pointer.x * 0.5 + 0.5) * width;
      cursor.y = (pointer.y * 0.5 + 0.5) * height;
      cursor.power = pointer.presence;
      cursor.reach = 175 * sizeScale;
      cursor.pull = 22 * sizeScale;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';

    /*
     * Cinematic transformation timeline. Reduced motion jumps straight to the
     * settled floating-crystal still (deep space, network and the two crystals,
     * no moving particles or landscape); otherwise the cosmic stage holds
     * briefly and each layer resolves in a staggered, continuous arc.
     */
    const t = reduceMotion ? 0 : story;
    const baseProgress = reduceMotion
      ? 1
      : clamp((story - TRANSITION_DELAY) / TRANSITION_DURATION, 0, 1);
    const returnState = reduceMotion ? NO_RETURN : resolveReturn(story);
    const cosmicRecovery = returnState.cosmicRecovery;

    /*
     * Milestone 9: independent return presences fade each world layer without
     * rewinding any milestone progress or geometry. They are 1 before the
     * return and reach exact 0 before the seam.
     */
    const pAurora = returnState.aurora;
    const pAtmosphere = returnState.atmosphere;
    const pField = returnState.field;
    const pLake = returnState.lake;
    const pMountains = returnState.mountains;
    const pFormation = returnState.formation;
    const pNetwork = returnState.network;

    /* Milestone 7: crystal formation takes over at the Milestone 6 hand-off. */
    const formationState = formation.evaluate(story, reduceMotion);
    const formationActive = formationState.active;
    /* Milestone 8: the settled crystal formation becomes the magical lake. */
    const lakeState = lake.evaluate(story, reduceMotion, pLake);
    const lakeActive = lakeState.active;
    const shardsState =
      reduceMotion || formationActive ? null : shards.evaluate(story);
    const landscapePresence =
      reduceMotion || formationActive ? 0 : 1 - shardsState.landscapeOut;
    const progress = reduceMotion ? 0 : baseProgress * landscapePresence;

    /* Milestone 5: particle flower -> crystal bloom -> network -> landscape. */
    const awakeningState = reduceMotion ? null : awakening.evaluate(story);
    let flowerReveal = reduceMotion ? 1 : awakeningState.flowerReveal;
    const networkReveal = reduceMotion ? 1 : awakeningState.networkReveal;
    let flowerOpacity = reduceMotion
      ? 0
      : smoothstep(0.05, 0.85, landscapePresence);
    if (formationActive) {
      flowerReveal = formationState.bloomReveal;
      flowerOpacity = formationState.bloomOpacity;
    }
    flowerOpacity *= returnState.flower;
    const flowerTime = reduceMotion ? 0 : story;

    /*
     * Milestone 8 reuses the Milestone 4 landscape layers from the timeline
     * exported by magical-lake.js, while the M4 landscape transition itself
     * keeps its original progress curve.
     */
    const worldMix = lakeState.world;
    const skyIn = Math.max(smoothstep(0.03, 0.5, progress), lakeState.skyIn) * pAurora;
    const auroraIn =
      Math.max(smoothstep(0.08, 0.68, progress), lakeState.auroraIn) * pAurora;
    const ambientIn =
      Math.max(smoothstep(0.2, 0.78, progress), lakeState.ambientIn) * pAtmosphere;
    const meadowIn = Math.max(smoothstep(0.32, 0.82, progress), lakeState.meadowIn);
    const mistIn = Math.max(smoothstep(0.34, 0.88, progress), lakeState.mistIn) * pAtmosphere;
    const fieldBackIn = Math.max(
      smoothstep(0.42, 0.93, progress),
      lakeState.fieldBackIn,
    );
    const fieldFrontIn = Math.max(
      smoothstep(0.5, 0.98, progress),
      lakeState.fieldFrontIn,
    );
    const airIn =
      Math.max(smoothstep(0.34, 0.92, progress), lakeState.airIn) * pAtmosphere;

    /* Milestones 1–3 recede gracefully and recover as the return completes. */
    const finalCosmic = Math.max(smoothstep(0.05, 0.8, progress), worldMix);
    const cosmic = finalCosmic * (1 - cosmicRecovery);
    const backdropAlpha = lerp(1, 0.92, cosmic);
    const nebulaAlpha = lerp(1, 0.36, cosmic);
    const particleAlpha = lerp(1, 0.62, cosmic);
    const networkAlpha =
      (lakeActive
        ? lerp(1, 0.07, worldMix) * (1 - 0.32 * lakeState.bloomGather * (1 - worldMix))
        : lerp(1, 0.14, cosmic)) *
      networkReveal *
      pNetwork;
    const meteorAlpha = lerp(1, 0.45, cosmic);

    const px = reduceMotion ? 0 : pointer.x;
    const py = reduceMotion ? 0 : pointer.y;
    /* Frozen drift under reduced motion keeps the sky phase unchanged. */
    const dx = drift.x;
    const dy = drift.y;

    const reactive = applyReactiveProfile(
      reactiveProfile,
      audioAnalysis,
      audioSettings,
      reduceMotion,
      qualityDensity(),
    );

    /* M11-B: neutral defaults leave these empty so M10 pixels are untouched. */
    const envFilter = visualParams.environment.filter;
    const flowerFilter = visualParams.flower.filter;

    /* ---- Milestones 1–3: night sky, stars, geometry and crystal bloom ---- */
    if (envFilter) ctx.filter = envFilter;
    backdrop.draw(ctx, ambient, dx, dy, backdropAlpha);
    nebula.draw(ctx, ambient, dx, dy, nebulaAlpha);

    /* ---- Milestone 4: aurora sky wash and flowing ribbons ---- */
    aurora.drawSky(ctx, skyIn, reactive);
    aurora.draw(ctx, t, auroraIn, dx, dy, reactive);
    if (envFilter) ctx.filter = 'none';

    particles.draw(ctx, ambient, dx, dy, cursor, particleAlpha, reactive);
    if (flowerFilter) ctx.filter = flowerFilter;
    if (!reduceMotion && story < AWAKENING.landscapeStart) {
      awakening.drawBack(ctx, story, px, py, cursor, false);
    }
    if (!formationActive) {
      shards.drawBack(ctx, story, px, py, cursor, reduceMotion, reactive);
    }
    if (flowerFilter) ctx.filter = 'none';
    network.draw(ctx, ambient, px, py, cursor, reduceMotion, networkAlpha);
    if (!reduceMotion) {
      meteors.draw(ctx, width, height, story, meteorAlpha, cycleIndex);
    }

    /* ---- Distant ranges, ambient light, lake/shore and back blossoms ---- */
    if (envFilter) ctx.filter = envFilter;
    mountains.draw(
      ctx,
      t,
      Math.max(progress, lakeState.mountainsIn),
      px,
      py,
      pMountains,
    );
    atmosphere.drawAmbient(ctx, t, ambientIn);
    if (envFilter) ctx.filter = 'none';

    if (lakeActive) {
      /* Milestone 8: the cracked ground transforms into the reflective lake. */
      if (formationActive && lakeState.lake < 0.999) {
        if (flowerFilter) ctx.filter = flowerFilter;
        formation.drawGround(ctx, story, px, py, reduceMotion);
        if (flowerFilter) ctx.filter = 'none';
      }
      if (pLake > 0.002) {
        if (envFilter) ctx.filter = envFilter;
        lake.drawBack(ctx, story, px, py, cursor, reduceMotion, pLake, reactive);
        if (envFilter) ctx.filter = 'none';
      }
      if (mistIn > 0.002) {
        if (envFilter) ctx.filter = envFilter;
        atmosphere.drawMist(ctx, t, mistIn, dx, dy);
        if (envFilter) ctx.filter = 'none';
      }
      if (pField > 0.002) {
        if (flowerFilter) ctx.filter = flowerFilter;
        field.drawBack(
          ctx,
          story,
          px,
          py,
          cursor,
          fieldBackIn,
          meadowIn,
          reduceMotion,
          true,
          pField,
        );
        if (flowerFilter) ctx.filter = 'none';
      }
    } else {
      if (flowerFilter) ctx.filter = flowerFilter;
      field.drawBack(
        ctx,
        story,
        px,
        py,
        cursor,
        fieldBackIn,
        meadowIn,
        reduceMotion,
        false,
        pField,
      );
      if (flowerFilter) ctx.filter = 'none';
      if (mistIn > 0.002) {
        if (envFilter) ctx.filter = envFilter;
        atmosphere.drawMist(ctx, t, mistIn, dx, dy);
        if (envFilter) ctx.filter = 'none';
      }

      /* ---- Milestone 7: glowing cracked ground beneath the forming bloom ---- */
      if (formationActive) {
        if (flowerFilter) ctx.filter = flowerFilter;
        formation.drawGround(ctx, story, px, py, reduceMotion);
        formation.drawBack(ctx, story, px, py, cursor, reduceMotion, reactive);
        if (flowerFilter) ctx.filter = 'none';
      }
    }

    /* ---- The crystal bloom remains the luminous focal point ---- */
    if (flowerOpacity > 0.002) {
      if (flowerFilter) ctx.filter = flowerFilter;
      flower.draw(ctx, flowerTime, px, py, flowerReveal, flowerOpacity, reactive);
      if (flowerFilter) ctx.filter = 'none';
    }
    if (!reduceMotion && story < AWAKENING.landscapeStart) {
      if (flowerFilter) ctx.filter = flowerFilter;
      awakening.drawFront(ctx, story, px, py, cursor, false);
      if (flowerFilter) ctx.filter = 'none';
    }

    /* ---- Milestone 8: ripples, release sparks and lake fireflies ---- */
    if (lakeActive && pLake > 0.002) {
      if (envFilter) ctx.filter = envFilter;
      lake.drawFront(ctx, story, px, py, cursor, reduceMotion, pLake, reactive);
      if (envFilter) ctx.filter = 'none';
    }

    /* ---- Foreground blossoms, motes, bokeh and low mist ---- */
    if (flowerFilter) ctx.filter = flowerFilter;
    field.drawFront(
      ctx,
      story,
      px,
      py,
      cursor,
      fieldFrontIn,
      reduceMotion,
      pField,
    );
    if (flowerFilter) ctx.filter = 'none';
    if (envFilter) ctx.filter = envFilter;
    atmosphere.drawFront(ctx, t, airIn, cursor, px, py, reduceMotion);
    if (envFilter) ctx.filter = 'none';

    /* ---- Milestones 6–8: crystals, bloom energy and ambient motes ---- */
    if (formationActive) {
      if (pFormation > 0.002) {
        if (flowerFilter) ctx.filter = flowerFilter;
        formation.drawFront(
          ctx,
          story,
          px,
          py,
          cursor,
          reduceMotion,
          pFormation,
          reactive,
        );
        if (flowerFilter) ctx.filter = 'none';
      }
    } else {
      if (flowerFilter) ctx.filter = flowerFilter;
      shards.drawFront(ctx, story, px, py, cursor, reduceMotion, reactive);
      if (flowerFilter) ctx.filter = 'none';
    }
  }

  return {
    resize,
    render,
    setPointer,
    setOrientation,
    setQuality,
    getQuality,
    getQualityTier,
    setAudioReactive,
    setVisualSettings,
    getVisualRenderParams: () => visualParams,
    getReactiveProfile: () => reactiveProfile,
  };
}
