/**
 * CrystalBloom colour language, sampled from the reference: ink-blue space,
 * icy starlight, soft indigo, and restrained warm embers.
 */
export const COLORS = Object.freeze({
  white: [246, 251, 255],
  ice: [198, 232, 255],
  cyan: [122, 230, 255],
  blue: [120, 168, 255],
  deepBlue: [58, 92, 204],
  lavender: [176, 170, 255],
  violet: [164, 132, 255],
  turquoise: [112, 240, 222],
  rose: [255, 162, 212],
  amber: [255, 190, 128],
  warm: [255, 224, 190],
});

export function rgba(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/** Linear blend between two [r, g, b] triples, returning a new triple. */
export function mixColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/**
 * Temperature grade for flower/crystal cores. A warmth of 1 returns the
 * original triple untouched so the neutral baseline stays byte-identical.
 */
export function warmRgb(rgb, warmth = 1) {
  if (warmth === 1) return rgb;
  const delta = Math.max(-0.5, Math.min(0.5, warmth - 1));
  const target = delta >= 0 ? [255, 170, 88] : [206, 236, 255];
  const t = Math.min(1, Math.abs(delta) * 1.3);
  return mixColor(rgb, target, t);
}
