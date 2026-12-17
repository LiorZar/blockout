// Fork addition (2026): the studio mannequins' section tables, shared by the mesh and the collision check; see MODIFICATIONS.md.
/**
 * The sculpt of the male and female studio mannequins: lofted superellipse
 * sections per body part (renderer `mannequin-mesh.ts` builds the meshes from
 * them; `collide/body.ts` tests points against them). Moved here unchanged
 * from mannequin-mesh.ts so both read one copy.
 *
 * PURE: no DOM / three.js / Electron.
 */

/**
 * A cross-section: centre (cx, y, cz), half-extents a along x and b along z,
 * `bump`: how far two rounded bulges either side of the front midline (bust,
 * pecs) push forward (−z), and `back`: how far two bulges either side of the
 * spine (shoulder blades, lats, glutes) push backward (+z).
 */
export type Section = [y: number, a: number, b: number, cz?: number, cx?: number, bump?: number, back?: number]

/** Ring angles of the two front bulges (front is −z, i.e. 270°) and the two back ones. */
export const BUMP_AT = [(246 * Math.PI) / 180, (294 * Math.PI) / 180]
export const BACK_AT = [(55 * Math.PI) / 180, (125 * Math.PI) / 180]
export const GLUTES_AT = [(70 * Math.PI) / 180, (110 * Math.PI) / 180]

/** A point on a section's ring at angle t (superellipse exponent e = 2 / n). */
export function ringPoint(sec: Section, t: number, e: number, bumpSharpness: number, backAt = BACK_AT): [number, number, number] {
  const [y, a, b, cz = 0, cx = 0, bump = 0, back = 0] = sec
  const c = Math.cos(t)
  const sn = Math.sin(t)
  const lobe = (at: number[], k: number): number => at.reduce((acc, p) => acc + Math.max(0, Math.cos(t - p)) ** k, 0)
  const front = bump ? bump * lobe(BUMP_AT, bumpSharpness) : 0
  const rear = back ? back * lobe(backAt, 4) : 0
  return [cx + a * Math.sign(c) * Math.abs(c) ** e, y, cz + b * Math.sign(sn) * Math.abs(sn) ** e - front + rear]
}

/** The section a lofted table passes through at height y (linear, as the mesh is). */
export function sectionAt(table: Section[], y: number): Section {
  const t = table[0]![0] <= table[table.length - 1]![0] ? table : [...table].reverse()
  let i = 0
  while (i < t.length - 2 && t[i + 1]![0] < y) i++
  const p = t[i]!
  const q = t[i + 1]!
  const u = Math.min(1, Math.max(0, (y - p[0]) / (q[0] - p[0])))
  const f = (k: number): number => (p[k] ?? 0) + ((q[k] ?? 0) - (p[k] ?? 0)) * u
  return [y, f(1), f(2), f(3), f(4), f(5), f(6)]
}

/** Scale a section table: y by `ly`, widths by `lw`, depths and offsets by `ld`. */
export function sized(table: Section[], ly: (y: number) => number, lw: number, ld = lw): Section[] {
  return table.map(([y, a, b, cz = 0, cx = 0, bump = 0, back = 0]) => [ly(y), a * lw, b * ld, cz * ld, cx * lw, bump * ld, back * ld])
}

/* Section tables: y in the unit named per table, widths at s = 1, build 1. */

// Pelvis group (hip-joint height); y in s. Briefs-shaped, glutes behind.
export const PELVIS_M: Section[] = [
  [-0.086, 0.03, 0.03, 0.006],
  [-0.08, 0.075, 0.062, 0.006],
  [-0.068, 0.118, 0.084, 0.006],
  [-0.05, 0.14, 0.094, 0.008, 0, 0, 0.01],
  [-0.03, 0.152, 0.1, 0.01, 0, 0, 0.016],
  [0.02, 0.16, 0.104, 0.008, 0, 0, 0.012],
  [0.07, 0.148, 0.098, 0.004],
  [0.116, 0.134, 0.09, 0.003]
]
export const PELVIS_F: Section[] = [
  [-0.086, 0.03, 0.03, 0.012],
  [-0.08, 0.085, 0.066, 0.014],
  [-0.068, 0.135, 0.09, 0.016],
  [-0.05, 0.163, 0.102, 0.018, 0, 0, 0.016],
  [-0.03, 0.18, 0.11, 0.018, 0, 0, 0.024],
  [0.02, 0.182, 0.106, 0.012, 0, 0, 0.016],
  [0.07, 0.152, 0.094, 0.006],
  [0.116, 0.123, 0.084, 0.004]
]
// Torso group; y as a fraction of torsoLen. Male: V-taper, pecs, lats,
// traps sloping into a thick neck base.
export const TORSO_M: Section[] = [
  [0.06, 0.134, 0.09, 0.004],
  [0.12, 0.13, 0.092, 0.002],
  [0.22, 0.128, 0.094, -0.002],
  [0.34, 0.136, 0.098, -0.006],
  [0.46, 0.152, 0.104, -0.01, 0, 0, 0.008],
  [0.56, 0.166, 0.11, -0.012, 0, 0.004, 0.014],
  [0.63, 0.173, 0.112, -0.012, 0, 0.016, 0.018],
  [0.71, 0.178, 0.112, -0.01, 0, 0.021, 0.018],
  [0.79, 0.18, 0.108, -0.006, 0, 0.016, 0.016],
  [0.86, 0.178, 0.1, -0.002, 0, 0.006, 0.012],
  [0.92, 0.175, 0.092, 0.003, 0, 0, 0.008],
  [0.95, 0.168, 0.087, 0.006],
  [0.98, 0.15, 0.081, 0.008],
  [1.02, 0.124, 0.074, 0.011],
  [1.06, 0.098, 0.066, 0.014],
  [1.1, 0.074, 0.058, 0.016]
]
// Female: narrow waist, bust, slimmer shoulders and neck.
export const TORSO_F: Section[] = [
  [0.06, 0.12, 0.081, 0.004],
  [0.12, 0.114, 0.08, 0.002],
  [0.24, 0.106, 0.078],
  [0.36, 0.113, 0.082, -0.002],
  [0.45, 0.125, 0.087, -0.004, 0, 0.004],
  [0.5, 0.131, 0.089, -0.005, 0, 0.022],
  [0.56, 0.136, 0.091, -0.006, 0, 0.05],
  [0.62, 0.141, 0.092, -0.006, 0, 0.056],
  [0.68, 0.145, 0.091, -0.005, 0, 0.038],
  [0.74, 0.149, 0.089, -0.004, 0, 0.012, 0.004],
  [0.8, 0.152, 0.086, -0.002, 0, 0.003, 0.006],
  [0.87, 0.151, 0.082, 0, 0, 0, 0.006],
  [0.93, 0.146, 0.076, 0.004],
  [0.96, 0.136, 0.072, 0.006],
  [0.99, 0.12, 0.067, 0.008],
  [1.03, 0.098, 0.06, 0.01],
  [1.07, 0.074, 0.052, 0.012],
  [1.1, 0.058, 0.047, 0.012]
]
// Head group; y relative to the head centre, everything in head radii.
export const HEAD_M: Section[] = [
  [-0.99, 0.16, 0.12, -0.5],
  [-0.92, 0.34, 0.3, -0.4],
  [-0.75, 0.5, 0.55, -0.2],
  [-0.52, 0.6, 0.72, -0.07],
  [-0.22, 0.65, 0.81],
  [0.12, 0.68, 0.85, 0.02],
  [0.44, 0.65, 0.83, 0.04],
  [0.72, 0.52, 0.67, 0.05],
  [0.91, 0.31, 0.41, 0.05],
  [1, 0.08, 0.1, 0.05]
]
export const HEAD_F: Section[] = [
  [-0.99, 0.13, 0.11, -0.48],
  [-0.92, 0.28, 0.27, -0.38],
  [-0.75, 0.44, 0.52, -0.19],
  [-0.52, 0.56, 0.7, -0.06],
  ...HEAD_M.slice(4)
]
export const NOSE: Section[] = [
  [-0.4, 0.05, 0.04, -0.82],
  [-0.34, 0.085, 0.09, -0.86],
  [-0.15, 0.065, 0.09, -0.86],
  [0.08, 0.04, 0.04, -0.8]
]
// Upper arm (shoulder group), under the deltoid; y in upperArmLen. The
// biceps push the centre forward.
export const UPPER_ARM: Section[] = [
  [0.0, 0.056, 0.058],
  [-0.18, 0.06, 0.064, -0.004],
  [-0.42, 0.058, 0.066, -0.01],
  [-0.68, 0.05, 0.054, -0.006],
  [-0.88, 0.042, 0.045],
  [-0.985, 0.037, 0.039]
]
// Deltoid cap (shoulder group), y in s, cx outward: broad at the top, blending
// down into the upper arm.
export const DELTOID: Section[] = [
  [0.04, 0.016, 0.018],
  [0.036, 0.04, 0.044, 0, 0.004],
  [0.024, 0.06, 0.064, 0, 0.008],
  [0.004, 0.074, 0.078, 0, 0.012],
  [-0.03, 0.076, 0.08, -0.002, 0.014],
  [-0.07, 0.068, 0.072, -0.003, 0.01],
  [-0.11, 0.054, 0.06, -0.004, 0.004],
  [-0.14, 0.042, 0.048, -0.004]
]
// Forearm (elbow group); y in lowerArmLen. Flares below the elbow.
export const FOREARM: Section[] = [
  [-0.005, 0.038, 0.04],
  [-0.08, 0.048, 0.05],
  [-0.22, 0.05, 0.047],
  [-0.45, 0.039, 0.036],
  [-0.66, 0.028, 0.031],
  [-0.745, 0.024, 0.029]
]
export const WRIST = 0.75 // wrist as a fraction of lowerArmLen
// Hand (elbow group), below the wrist; y in s. a = thickness, b = breadth.
export const PALM: Section[] = [
  [-0.005, 0.016, 0.022],
  [-0.02, 0.02, 0.036],
  [-0.055, 0.021, 0.043, -0.002],
  [-0.088, 0.019, 0.043],
  [-0.1, 0.014, 0.036]
]
export const FINGERS_1: Section[] = [
  [0.008, 0.012, 0.034],
  [0, 0.0145, 0.039],
  [-0.046, 0.013, 0.037]
]
export const FINGERS_2: Section[] = [
  [0.004, 0.012, 0.035],
  [-0.03, 0.011, 0.033],
  [-0.042, 0.008, 0.026],
  [-0.048, 0.004, 0.015]
]
export const THUMB_1: Section[] = [
  [0.006, 0.011, 0.012],
  [0, 0.0125, 0.0135],
  [-0.04, 0.011, 0.012]
]
export const THUMB_2: Section[] = [
  [0.004, 0.0105, 0.0115],
  [-0.028, 0.009, 0.01],
  [-0.034, 0.005, 0.006]
]
// Thigh (hip group); y in upperLegLen. cx is outward; the quads push forward.
export const THIGH_M: Section[] = [
  [-0.1, 0.098, 0.104, -0.01, 0.006],
  [-0.35, 0.09, 0.096, -0.014],
  [-0.62, 0.074, 0.078, -0.008],
  [-0.85, 0.06, 0.062],
  [-0.99, 0.052, 0.054]
]
export const THIGH_F: Section[] = [
  [-0.1, 0.1, 0.1, -0.006, 0.01],
  [-0.35, 0.086, 0.09, -0.008],
  [-0.62, 0.068, 0.072, -0.005],
  [-0.85, 0.054, 0.056],
  [-0.99, 0.048, 0.05]
]
// Shin (knee group); y in lowerLegLen. cz is backward (the calf).
export const SHIN: Section[] = [
  [-0.1, 0.051, 0.058, 0.01],
  [-0.25, 0.058, 0.072, 0.024],
  [-0.45, 0.048, 0.058, 0.016],
  [-0.68, 0.036, 0.04, 0.006],
  [-0.8, 0.031, 0.034, 0.003]
]
// Foot, lofted heel → toe then laid along −Z: y = distance forward of the
// ankle axis (s), a = half-width, b = half-height (s), cz = centre height (s).
export const FOOT: Section[] = [
  [-0.07, 0.02, 0.022, 0.032],
  [-0.058, 0.032, 0.036, 0.038],
  [-0.025, 0.036, 0.05, 0.05],
  [0.03, 0.041, 0.042, 0.042],
  [0.085, 0.047, 0.028, 0.028],
  [0.125, 0.046, 0.02, 0.02],
  [0.16, 0.038, 0.016, 0.016],
  [0.178, 0.02, 0.009, 0.01]
]

/** Panel seams on the front of the torso, as (y fraction, angle°) paths; front centre is 270°. */
export const SEAMS_M: [number, number][][] = [
  // Sternum down the centre of the abdomen.
  [[0.88, 270], [0.74, 270], [0.6, 270], [0.42, 270], [0.24, 270], [0.15, 270]],
  // Under the pecs.
  [[0.7, 212], [0.62, 232], [0.585, 252], [0.6, 270], [0.585, 288], [0.62, 308], [0.7, 328]],
  // The two flanks of the abdominal panel.
  [[0.6, 243], [0.44, 245], [0.28, 248], [0.15, 252]],
  [[0.6, 297], [0.44, 295], [0.28, 292], [0.15, 288]],
  // One transverse line across the abs.
  [[0.4, 246], [0.39, 258], [0.385, 270], [0.39, 282], [0.4, 294]],
  // The spine.
  [[1.02, 90], [0.8, 90], [0.55, 90], [0.3, 90], [0.12, 90]]
]
export const SEAMS_F: [number, number][][] = [
  [[0.88, 270], [0.76, 270], [0.66, 270], [0.48, 270], [0.32, 270], [0.16, 270]],
  [[0.47, 246], [0.3, 248], [0.16, 252]],
  [[0.47, 294], [0.3, 292], [0.16, 288]],
  [[1.02, 90], [0.8, 90], [0.55, 90], [0.3, 90], [0.12, 90]]
]
