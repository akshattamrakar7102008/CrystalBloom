/**
 * Small deterministic random helpers shared by all procedural layers.
 */
export function createRng(seed) {
  let state = seed >>> 0;

  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const spareGaussian = new WeakMap();

/** Standard normal sample (Box–Muller) with one cached spare value per RNG. */
export function gaussian(rng) {
  const cached = spareGaussian.get(rng);
  if (cached !== undefined) {
    spareGaussian.delete(rng);
    return cached;
  }

  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();

  const radius = Math.sqrt(-2 * Math.log(u));
  const angle = 2 * Math.PI * v;
  spareGaussian.set(rng, radius * Math.sin(angle));
  return radius * Math.cos(angle);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(start, end, amount) {
  return start + (end - start) * amount;
}

export function wrap01(value) {
  return ((value % 1) + 1) % 1;
}

/** Smooth, seeded 1D value noise in [-1, 1], used for organic terrain profiles. */
export function createNoise1D(seed) {
  const rng = createRng(seed);
  const size = 512;
  const table = new Float32Array(size);
  for (let i = 0; i < size; i += 1) table[i] = rng() * 2 - 1;

  return function noise(x) {
    const xi = Math.floor(x);
    const t = x - xi;
    const u = t * t * (3 - 2 * t);
    const a = table[((xi % size) + size) % size];
    const b = table[(((xi + 1) % size) + size) % size];
    return a + (b - a) * u;
  };
}

/** Fractal sum of a 1D noise function, returning values roughly in [-1, 1]. */
export function fbm1D(noise, x, octaves) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o += 1) {
    sum += noise(x * freq + o * 19.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}
