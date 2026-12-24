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
  amber: [255, 190, 128],
  warm: [255, 224, 190],
});

export function rgba(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}
