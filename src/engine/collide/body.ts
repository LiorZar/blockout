// Fork addition (2026): body volumes for the collision check; see MODIFICATIONS.md.
/**
 * The volumes a posed person is tested with: how deep a point sits inside its
 * chest, waist, pelvis or head, and sample points on the surface of each
 * arm's elbow, forearm, wrist, hand, fingers and thumb.
 *
 * A studio mannequin's volumes are its sculpt (`sculpt.ts`) at the mesh's own
 * tessellation, so the check agrees with the rendered body
 * (`tests/unit/collide-body.test.ts` compares them). Depth is the Scene 4
 * auditor's measure: the nearest surface along ±x, ±y, ±z of the part.
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import {
  BACK_AT,
  DELTOID,
  FINGERS_1,
  FINGERS_2,
  FOOT,
  FOREARM,
  GLUTES_AT,
  HEAD_F,
  HEAD_M,
  PALM,
  PELVIS_F,
  PELVIS_M,
  SHIN,
  THIGH_F,
  THIGH_M,
  THUMB_1,
  THUMB_2,
  TORSO_F,
  TORSO_M,
  UPPER_ARM,
  WRIST,
  ringPoint,
  sized,
  type Section
} from './sculpt'
import { euler, framePoint, personDims, type Bone, type Frame, type PersonDims, type PoseFrames, type ProxyBone } from '../skeleton'
import type { MocapDims, MocapPose } from '../mocap/fk'
import { BONE_INDEX, MOCAP_BONES, type MocapBone } from '../mocap/rig'
import { cachedSkin, meshDepth, skinCache, skinDepth, skinMesh, supportPoints, type SkinMesh } from '../mocap/surface'
import type { V3 } from '../types'

export type TorsoPart = 'chest' | 'waist' | 'pelvis' | 'head'
export type ArmPart = 'elbowJoint' | 'forearm' | 'wrist' | 'hand' | 'fingers' | 'thumb'

/** A point on an arm's surface, in its bone's frame. */
export interface ArmSample {
  side: 'L' | 'R'
  part: ArmPart
  bone: ProxyBone
  p: V3
}

/** A point on an arm's surface, entity-local. */
export interface ArmPoint {
  side: 'L' | 'R'
  part: ArmPart
  p: V3
}

export interface BodyVolumes {
  kind: 'mannequin' | 'classic' | 'bot'
  /** Bone-local arm samples (mannequins; empty for the others). */
  arm: ArmSample[]
  /** The arms' surface points of a posed body, entity-local (a bot needs its pose). */
  armAt(frames: PoseFrames, pose?: MocapPose): ArmPoint[]
  /** The whole body's surface points of a posed body, entity-local, ≤ 3 cm apart (a bot needs its pose). */
  surface(frames: PoseFrames, pose?: MocapPose): V3[]
  /** Depth (m) of an entity-local point inside a torso part of the posed body, grown by `margin`; 0 when outside. */
  depth(part: TorsoPart, p: V3, frames: PoseFrames, pose?: MocapPose, margin?: number): number
  /** Whether an entity-local point is inside a torso part grown by `margin` (depth > 0, without measuring how deep). */
  inside(part: TorsoPart, p: V3, frames: PoseFrames, pose?: MocapPose, margin?: number): boolean
  /** An entity-local box [min x, y, z, max x, y, z] holding a torso part grown by `margin`: no point outside it is `inside` (mannequins). */
  bounds?(part: TorsoPart, frames: PoseFrames, margin?: number): number[]
}

export const TORSO_PARTS: TorsoPart[] = ['chest', 'waist', 'pelvis', 'head']

/** A lofted solid at the mesh's tessellation: rings of (x, z) per section height, capped flat. */
interface Loft {
  bone: Bone
  ys: number[]
  xs: Float64Array[]
  zs: Float64Array[]
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

function loftOf(bone: Bone, table: Section[], radial: number, n = 2, sharp = 12, backAt = BACK_AT): Loft {
  const t = table[0]![0] <= table[table.length - 1]![0] ? table : [...table].reverse()
  const e = 2 / n
  const out: Loft = { bone, ys: [], xs: [], zs: [], minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (const sec of t) {
    const xs = new Float64Array(radial)
    const zs = new Float64Array(radial)
    for (let k = 0; k < radial; k++) {
      const [x, , z] = ringPoint(sec, (k / radial) * Math.PI * 2, e, sharp, backAt)
      xs[k] = x
      zs[k] = z
      out.minX = Math.min(out.minX, x)
      out.maxX = Math.max(out.maxX, x)
      out.minZ = Math.min(out.minZ, z)
      out.maxZ = Math.max(out.maxZ, z)
    }
    out.ys.push(sec[0])
    out.xs.push(xs)
    out.zs.push(zs)
  }
  return out
}

let ringX = new Float64Array(64)
let ringZ = new Float64Array(64)

/** The loft's ring at height y (linear between sections, as the mesh is), grown by `margin`, into the shared ringX / ringZ: its length, or -1 outside its caps. */
function ringInto(l: Loft, y: number, margin = 0): number {
  const n = l.ys.length
  if (y < l.ys[0]! - margin || y > l.ys[n - 1]! + margin) return -1
  y = Math.min(l.ys[n - 1]!, Math.max(l.ys[0]!, y))
  let i = 0
  while (i < n - 2 && l.ys[i + 1]! < y) i++
  const span = l.ys[i + 1]! - l.ys[i]!
  const u = span > 0 ? (y - l.ys[i]!) / span : 0
  const a = l.xs[i]!
  const b = l.xs[i + 1]!
  const c = l.zs[i]!
  const d = l.zs[i + 1]!
  const len = a.length
  if (ringX.length < len) {
    ringX = new Float64Array(len)
    ringZ = new Float64Array(len)
  }
  const xs = ringX
  const zs = ringZ
  for (let k = 0; k < len; k++) {
    xs[k] = a[k]! + (b[k]! - a[k]!) * u
    zs[k] = c[k]! + (d[k]! - c[k]!) * u
  }
  if (margin > 0) {
    // Grown radially from the ring's centre.
    let cx = 0
    let cz = 0
    for (let k = 0; k < len; k++) {
      cx += xs[k]!
      cz += zs[k]!
    }
    cx /= len
    cz /= len
    for (let k = 0; k < len; k++) {
      const r = Math.hypot(xs[k]! - cx, zs[k]! - cz) || 1
      xs[k] = xs[k]! + ((xs[k]! - cx) / r) * margin
      zs[k] = zs[k]! + ((zs[k]! - cz) / r) * margin
    }
  }
  return len
}

/** The last ringInto's ring (views on the shared buffers, valid until the next ringInto). */
const ring = (n: number): { xs: Float64Array; zs: Float64Array } => ({ xs: ringX.subarray(0, n), zs: ringZ.subarray(0, n) })

function insideRing(r: { xs: Float64Array; zs: Float64Array }, x: number, z: number): boolean {
  let inside = false
  const n = r.xs.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r.xs[i]!
    const zi = r.zs[i]!
    const xj = r.xs[j]!
    const zj = r.zs[j]!
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** Nearest edge crossing from (x, z) along ±x and ±z. */
function ringReach(r: { xs: Float64Array; zs: Float64Array }, x: number, z: number): number {
  let best = Infinity
  const n = r.xs.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r.xs[i]!
    const zi = r.zs[i]!
    const xj = r.xs[j]!
    const zj = r.zs[j]!
    if (zi > z !== zj > z) best = Math.min(best, Math.abs(xi + ((xj - xi) * (z - zi)) / (zj - zi) - x))
    if (xi > x !== xj > x) best = Math.min(best, Math.abs(zi + ((zj - zi) * (x - xi)) / (xj - xi) - z))
  }
  return best
}

const MARCH = 0.002

const BOXES = new WeakMap<Frame, Map<string, number[]>>()

/** A loft's bone-local bounds grown by `margin`, as an entity-local box [min x, y, z, max x, y, z] holding them (cached per frame). */
function entityBox(l: Loft, f: Frame, margin: number): number[] {
  let byLoft = BOXES.get(f)
  if (!byLoft) BOXES.set(f, (byLoft = new Map()))
  const key = `${l.minX}|${l.ys[0]}|${margin}`
  let box = byLoft.get(key)
  if (!box) {
    box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (const x of [l.minX - margin, l.maxX + margin])
      for (const y of [l.ys[0]! - margin, l.ys[l.ys.length - 1]! + margin])
        for (const z of [l.minZ - margin, l.maxZ + margin]) {
          const q = framePoint(f, { x, y, z })
          box[0] = Math.min(box[0]!, q.x)
          box[1] = Math.min(box[1]!, q.y)
          box[2] = Math.min(box[2]!, q.z)
          box[3] = Math.max(box[3]!, q.x)
          box[4] = Math.max(box[4]!, q.y)
          box[5] = Math.max(box[5]!, q.z)
        }
    byLoft.set(key, box)
  }
  return box
}

/** Whether a bone-local point is inside a loft grown by `margin` (loftDepth > 0, unmeasured). */
function loftInside(l: Loft, q: V3, margin = 0): boolean {
  if (q.x < l.minX - margin || q.x > l.maxX + margin || q.z < l.minZ - margin || q.z > l.maxZ + margin) return false
  const n = ringInto(l, q.y, margin)
  return n >= 0 && insideRing(ring(n), q.x, q.z)
}

/** Depth of a bone-local point inside a loft grown by `margin`: the nearest surface along ±x, ±z, then ±y (marched). */
function loftDepth(l: Loft, q: V3, margin = 0): number {
  if (q.x < l.minX - margin || q.x > l.maxX + margin || q.z < l.minZ - margin || q.z > l.maxZ + margin) return 0
  const n = ringInto(l, q.y, margin)
  if (n < 0 || !insideRing(ring(n), q.x, q.z)) return 0
  let d = ringReach(ring(n), q.x, q.z)
  for (const dir of [1, -1]) {
    for (let h = MARCH; h < d; h += MARCH) {
      const m = ringInto(l, q.y + dir * h, margin)
      if (m < 0 || !insideRing(ring(m), q.x, q.z)) {
        const cap = dir > 0 ? l.ys[l.ys.length - 1]! + margin - q.y : q.y - l.ys[0]! + margin
        d = Math.min(d, m >= 0 ? h : Math.min(h, cap))
        break
      }
    }
  }
  return d
}

/** A bone-local point of an entity-local one. */
function toBone(f: Frame, p: V3): V3 {
  const dx = p.x - f.p.x
  const dy = p.y - f.p.y
  const dz = p.z - f.p.z
  const r = f.r
  return { x: r[0] * dx + r[3] * dy + r[6] * dz, y: r[1] * dx + r[4] * dy + r[7] * dz, z: r[2] * dx + r[5] * dy + r[8] * dz }
}

/** Points on a lofted surface: rings `step` apart, `around` points each. */
function loftSamples(table: Section[], n: number, around: number, sharp = 12, backAt = BACK_AT, step = 0.015): V3[] {
  const e = 2 / n
  const out: V3[] = []
  for (let i = 0; i < table.length - 1; i++) {
    const p = table[i]!
    const q = table[i + 1]!
    const steps = Math.max(1, Math.ceil(Math.abs(q[0] - p[0]) / step))
    for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
      const u = j / steps
      const f = (k: number): number => (p[k] ?? 0) + ((q[k] ?? 0) - (p[k] ?? 0)) * u
      const sec: Section = [f(0), f(1), f(2), f(3), f(4), f(5), f(6)]
      for (let k = 0; k < around; k++) {
        const [x, y, z] = ringPoint(sec, (k / around) * Math.PI * 2, e, sharp, backAt)
        out.push({ x, y, z })
      }
    }
  }
  return out
}

/** Points on an ellipsoid (a Fibonacci sphere, scaled). */
function ellipsoidSamples(rx: number, ry: number, rz: number, count: number, c: V3 = { x: 0, y: 0, z: 0 }): V3[] {
  const out: V3[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count
    const r = Math.sqrt(1 - y * y)
    const t = golden * i
    out.push({ x: c.x + Math.cos(t) * r * rx, y: c.y + y * ry, z: c.z + Math.sin(t) * r * rz })
  }
  return out
}

/** A group's transform (three.js: position, then Euler XYZ), applied to points. */
function placed(points: V3[], position: V3, rx: number, ry: number, rz: number): V3[] {
  const f: Frame = { p: position, r: euler(rx, ry, rz) }
  return points.map((q) => framePoint(f, q))
}

/** The mannequin's arm parts on the elbow frame, as `dressMannequin` places their meshes. */
function mannequinArm(d: PersonDims, female: boolean, build: number): ArmSample[] {
  const { s, lowerArmLen } = d
  const W = s * build
  const lw = W * (female ? 0.86 : 1)
  const hw = W * (female ? 0.9 : 1)
  const hl = s * (female ? 0.93 : 1)
  const yw = -WRIST * lowerArmLen
  const out: ArmSample[] = []
  for (const side of [-1, 1] as const) {
    const L = side < 0 ? 'L' : 'R'
    const bone: Bone = side < 0 ? 'elbowL' : 'elbowR'
    const medial = -side
    const add = (part: ArmPart, points: V3[]): void => {
      for (const p of points) out.push({ side: L, part, bone, p })
    }
    add('elbowJoint', ellipsoidSamples(0.034 * lw, 0.034 * lw, 0.034 * lw, 40))
    add('forearm', loftSamples(sized(FOREARM, (y) => y * lowerArmLen, lw), 2, 16))
    add('wrist', ellipsoidSamples(0.019 * lw, 0.016 * s, 0.024 * lw, 24, { x: 0, y: yw - 0.004 * s, z: 0 }))
    add('hand', loftSamples(sized(PALM, (y) => yw + y * hl, hw), 2.6, 14))
    const f1 = (q: V3[]): V3[] => placed(q, { x: 0, y: yw - 0.092 * hl, z: 0 }, 0, 0, medial * 0.75)
    const f2 = (q: V3[]): V3[] => f1(placed(q, { x: 0, y: -0.046 * hl, z: 0 }, 0, 0, medial * 0.9))
    add('fingers', [...f1(loftSamples(sized(FINGERS_1, (y) => y * hl, hw), 2.4, 14)), ...f2(loftSamples(sized(FINGERS_2, (y) => y * hl, hw), 2.4, 14))])
    const t1 = (q: V3[]): V3[] => placed(q, { x: medial * 0.006 * hw, y: yw - 0.022 * hl, z: -0.03 * hw }, 0.55, 0, medial * 0.35)
    const t2 = (q: V3[]): V3[] => t1(placed(q, { x: 0, y: -0.04 * hl, z: 0 }, 0, 0, medial * 0.4))
    add('thumb', [...t1(loftSamples(sized(THUMB_1, (y) => y * hl, hw), 2, 10)), ...t2(loftSamples(sized(THUMB_2, (y) => y * hl, hw), 2, 10))])
  }
  return out
}

const SPACING = 0.03

/** A loft's surface at ≤ SPACING (its largest ring sets how many points go round). */
function shell(table: Section[], n: number, sharp = 12, backAt = BACK_AT): V3[] {
  const reach = Math.max(...table.map(([, a, b]) => Math.max(a, b)))
  return loftSamples(table, n, Math.max(8, Math.ceil((2 * Math.PI * reach) / SPACING)), sharp, backAt, SPACING)
}

/** The mannequin's whole surface, bone-local, as `dressMannequin` lofts it (joints left out: they sit inside). */
function mannequinSurface(d: PersonDims, female: boolean, build: number, arm: ArmSample[]): { bone: Bone; p: V3 }[] {
  const { s, torsoLen, headR, upperArmLen, upperLegLen, lowerLegLen } = d
  const W = s * build
  const waist = (female ? 0.112 : 0.13) * 0.97
  const hc = headR + 0.06 * s
  const lw = W * (female ? 0.86 : 1)
  const kw = W * (female ? 0.9 : 1)
  const out: { bone: Bone; p: V3 }[] = []
  const add = (bone: Bone, points: V3[]): void => {
    for (const p of points) out.push({ bone, p })
  }
  add('pelvis', shell(sized(female ? PELVIS_F : PELVIS_M, (y) => y * s, W), 2.4, 12, GLUTES_AT))
  add('torso', shell(sized([[-0.03, waist, waist * 0.66], [0.04, waist * 0.97, waist * 0.66], [0.1, waist, waist * 0.68]], (y) => y * s, W), 2.4))
  add('torso', shell(sized(female ? TORSO_F : TORSO_M, (y) => y * torsoLen, W), 2.3, female ? 14 : 8))
  add('head', shell(sized([[-0.04, 0.074, 0.066, 0.01], [0.01, 0.068, 0.062, 0.008], [0.06, 0.063, 0.058, 0.006], [0.11, 0.056, 0.052, 0.004]], (y) => y * s, W * (female ? 0.8 : 1)), 2))
  add('head', shell(sized(female ? HEAD_F : HEAD_M, (y) => hc + y * headR, headR), 2.15))
  for (const side of [-1, 1] as const) {
    const shoulder: Bone = side < 0 ? 'shoulderL' : 'shoulderR'
    const hip: Bone = side < 0 ? 'hipL' : 'hipR'
    const knee: Bone = side < 0 ? 'kneeL' : 'kneeR'
    const delt = sized(DELTOID, (y) => y * s, lw * (female ? 0.94 : 1)).map(([y, a, b, cz, cx]): Section => [y, a, b, cz, (cx ?? 0) * side])
    add(shoulder, shell(delt, 2))
    add(shoulder, shell(sized(UPPER_ARM, (y) => y * upperArmLen, lw), 2))
    const top: Section[] = [
      [0.06 * s, (female ? 0.06 : 0.056) * W, (female ? 0.06 : 0.056) * W],
      [0.02 * s, (female ? 0.096 : 0.094) * W, (female ? 0.096 : 0.098) * W]
    ]
    const thigh = sized(female ? THIGH_F : THIGH_M, (y) => y * upperLegLen, W).map(([y, a, b, cz, cx]): Section => [y, a, b, cz, (cx ?? 0) * side])
    add(hip, shell([...top, ...thigh], 2))
    const shin: Section[] = [
      [-0.008 * s, 0.05 * kw, 0.05 * kw],
      ...sized(SHIN, (y) => y * lowerLegLen, kw),
      [-lowerLegLen + 0.085 * s, 0.03 * kw, 0.032 * kw],
      [-lowerLegLen + 0.07 * s, 0.028 * kw, 0.03 * kw]
    ]
    add(knee, shell(shin, 2))
    // The foot is lofted heel → toe, then laid along −Z under the ankle.
    const foot = shell(FOOT.map(([y, a, b, cz = 0]): Section => [y * s, a * kw, b * s, cz * s]), 2.6)
    add(knee, foot.map((q) => ({ x: q.x, y: q.z - lowerLegLen, z: -q.y })))
  }
  for (const a of arm) out.push({ bone: a.bone as Bone, p: a.p })
  return out
}

function mannequinVolumes(d: PersonDims, female: boolean, build: number): BodyVolumes {
  const { s, torsoLen, headR } = d
  const W = s * build
  const waist = (female ? 0.112 : 0.13) * 0.97
  const hc = headR + 0.06 * s
  const lofts: Record<TorsoPart, Loft> = {
    pelvis: loftOf('pelvis', sized(female ? PELVIS_F : PELVIS_M, (y) => y * s, W), 24, 2.4, 12, GLUTES_AT),
    waist: loftOf('torso', sized([[-0.03, waist, waist * 0.66], [0.04, waist * 0.97, waist * 0.66], [0.1, waist, waist * 0.68]], (y) => y * s, W), 16, 2.4),
    chest: loftOf('torso', sized(female ? TORSO_F : TORSO_M, (y) => y * torsoLen, W), 32, 2.3, female ? 14 : 8),
    head: loftOf('head', sized(female ? HEAD_F : HEAD_M, (y) => hc + y * headR, headR), 22, 2.15)
  }
  const arm = mannequinArm(d, female, build)
  const skin = mannequinSurface(d, female, build, arm)
  return {
    kind: 'mannequin',
    arm,
    armAt: (frames) => arm.map((a) => ({ side: a.side, part: a.part, p: framePoint(frames[a.bone]!, a.p) })),
    surface: (frames) => skin.map((q) => framePoint(frames[q.bone], q.p)),
    depth: (part, p, frames, _pose, margin = 0) => {
      const l = lofts[part]
      return loftDepth(l, toBone(frames[l.bone], p), margin)
    },
    inside: (part, p, frames, _pose, margin = 0) => {
      const l = lofts[part]
      const f = frames[l.bone]
      const box = entityBox(l, f, margin)
      if (p.x < box[0]! || p.x > box[3]! || p.y < box[1]! || p.y > box[4]! || p.z < box[2]! || p.z > box[5]!) return false
      return loftInside(l, toBone(f, p), margin)
    },
    bounds: (part, frames, margin = 0) => entityBox(lofts[part], frames[lofts[part].bone], margin)
  }
}

/** Points on a capsule along a bone's y axis (y0 → y1, radius r), ≤ SPACING apart. */
function capsuleSamples(y0: number, y1: number, r: number): V3[] {
  const out: V3[] = []
  const around = Math.max(8, Math.ceil((2 * Math.PI * r) / SPACING))
  const lo = Math.min(y0, y1)
  const hi = Math.max(y0, y1)
  const rows = Math.max(1, Math.ceil((hi - lo) / SPACING))
  for (let i = 0; i <= rows; i++)
    for (let k = 0; k < around; k++) {
      const t = (k / around) * Math.PI * 2
      out.push({ x: Math.cos(t) * r, y: lo + ((hi - lo) * i) / rows, z: Math.sin(t) * r })
    }
  for (const [y, dir] of [[hi, 1], [lo, -1]] as const)
    for (const q of ellipsoidSamples(r, r, r, Math.max(8, Math.ceil((4 * Math.PI * r * r) / (SPACING * SPACING)))))
      if (q.y * dir > 0) out.push({ x: q.x, y: y + q.y, z: q.z })
  return out
}

/** Points on a box's faces (centre c, half-extents h), ≤ SPACING apart. */
function boxSamples(c: V3, h: V3): V3[] {
  const out: V3[] = []
  const n = (e: number): number => Math.max(1, Math.ceil((2 * e) / SPACING))
  const nx = n(h.x)
  const ny = n(h.y)
  const nz = n(h.z)
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++)
      for (let k = 0; k <= nz; k++) {
        if (i > 0 && i < nx && j > 0 && j < ny && k > 0 && k < nz) continue
        out.push({ x: c.x - h.x + (2 * h.x * i) / nx, y: c.y - h.y + (2 * h.y * j) / ny, z: c.z - h.z + (2 * h.z * k) / nz })
      }
  return out
}

/** A classic person's surface, bone-local: the capsules, ball and boxes of `buildPerson`. */
function classicSurface(d: PersonDims): { bone: Bone; p: V3 }[] {
  const { s } = d
  const w = d.bodyW / (0.34 * s)
  const armR = 0.055 * s * w
  const legR = 0.075 * s * w
  const out: { bone: Bone; p: V3 }[] = []
  const add = (bone: Bone, points: V3[]): void => {
    for (const p of points) out.push({ bone, p })
  }
  add('pelvis', boxSamples({ x: 0, y: 0.02 * s, z: 0 }, { x: d.bodyW / 2, y: 0.09 * s, z: 0.1 * s }))
  add('torso', capsuleSamples(0.15 * d.torsoLen, 0.85 * d.torsoLen, d.bodyW * 0.5))
  add('head', ellipsoidSamples(d.headR, d.headR, d.headR, 60, { x: 0, y: d.headR + 0.06 * s, z: 0 }))
  for (const side of ['L', 'R'] as const) {
    add(`shoulder${side}`, capsuleSamples(-0.15 * d.upperArmLen, -0.85 * d.upperArmLen, armR))
    add(`elbow${side}`, capsuleSamples(-0.15 * d.lowerArmLen, -0.85 * d.lowerArmLen, armR * 0.9))
    add(`hip${side}`, capsuleSamples(-0.15 * d.upperLegLen, -0.85 * d.upperLegLen, legR))
    add(`knee${side}`, capsuleSamples(-0.15 * d.lowerLegLen, -0.75 * d.lowerLegLen, legR * 0.85))
    add(`knee${side}`, boxSamples({ x: 0, y: -d.lowerLegLen + 0.03 * s, z: -0.05 * s }, { x: legR, y: 0.03 * s, z: 0.11 * s }))
  }
  return out
}

/**
 * A classic grey-box person: the torso capsule (chest its upper half, waist
 * its lower), the head ball and the pelvis box of `buildPerson`. Their arm
 * capsules sit inside the torso capsule at rest, so they carry no arm samples.
 */
function classicVolumes(d: PersonDims): BodyVolumes {
  const r = d.bodyW * 0.5
  const y0 = 0.15 * d.torsoLen
  const y1 = 0.85 * d.torsoLen
  const mid = 0.5 * d.torsoLen
  const hc = d.headR + 0.06 * d.s
  const skin = classicSurface(d)
  const depth: BodyVolumes['depth'] = (part, p, frames, _pose, margin = 0) => {
    if (part === 'head') {
      const q = toBone(frames.head, p)
      return Math.max(0, d.headR + margin - Math.hypot(q.x, q.y - hc, q.z))
    }
    if (part === 'pelvis') {
      const q = toBone(frames.pelvis, p)
      return Math.max(0, margin + Math.min(r - Math.abs(q.x), 0.09 * d.s - Math.abs(q.y - 0.02 * d.s), 0.1 * d.s - Math.abs(q.z)))
    }
    const q = toBone(frames.torso, p)
    if (part === 'chest' ? q.y < mid : q.y >= mid) return 0
    const y = Math.min(y1, Math.max(y0, q.y))
    return Math.max(0, r + margin - Math.hypot(q.x, q.y - y, q.z))
  }
  return {
    kind: 'classic',
    arm: [],
    armAt: () => [],
    surface: (frames) => skin.map((q) => framePoint(frames[q.bone], q.p)),
    depth,
    inside: (part, p, frames, pose, margin) => depth(part, p, frames, pose, margin) > 0
  }
}

const BOT_TORSO: Record<TorsoPart, MocapBone[]> = { chest: ['Spine1', 'Spine2'], waist: ['Spine'], pelvis: ['Hips'], head: ['Head'] }
const BOT_ARM: { side: 'L' | 'R'; part: ArmPart; bone: MocapBone }[] = [
  { side: 'L', part: 'forearm', bone: 'LeftForeArm' },
  { side: 'L', part: 'hand', bone: 'LeftHand' },
  { side: 'R', part: 'forearm', bone: 'RightForeArm' },
  { side: 'R', part: 'hand', bone: 'RightHand' }
]

/**
 * A posed bot's skin on some bones (entity-local): its vertices and triangles, or its support points when the rig has
 * no triangles; at most `most` points (every n-th, no triangles then). `cache` holds the pose's skinned vertices.
 */
function botSkin(m: MocapDims, pose: MocapPose, bones: MocapBone[], cache: Float64Array | null, most = Infinity): { p: V3[]; tri: number[] | null } {
  const set = new Set(bones.map((b) => BONE_INDEX[b]))
  const skin = cache && cachedSkin(m, pose, set, cache, most)
  if (skin) return most === Infinity ? skin : { p: skin.p, tri: null }
  const p = supportPoints(m, pose).filter((q) => set.has(q.bone)).map((q) => q.p)
  const every = Math.max(1, Math.ceil(p.length / most))
  return { p: every === 1 ? p : p.filter((_, i) => i % every === 0), tri: null }
}

/**
 * A mocap bot: its torso parts are its posed skin (Hips; Spine; Spine1 and
 * Spine2; Head), measured as the nearest surface (the hull of its support
 * points on a rig without triangles); its arms, the forearm and hand skin.
 */
function botVolumes(m: MocapDims): BodyVolumes {
  const parts = new WeakMap<MocapPose, Map<TorsoPart, (q: V3, margin: number) => number>>()
  const arms = new WeakMap<MocapPose, ArmPoint[]>()
  const posed = new WeakMap<MocapPose, Float64Array | null>()
  /** The pose's skinned vertices, shared by its surface, arms and torso parts. */
  const cacheOf = (pose: MocapPose): Float64Array | null => {
    let c = posed.get(pose)
    if (c === undefined) posed.set(pose, (c = skinCache(m)))
    return c
  }
  const measure = (pose: MocapPose, part: TorsoPart): ((q: V3, margin: number) => number) => {
    let byPart = parts.get(pose)
    if (!byPart) parts.set(pose, (byPart = new Map()))
    let f = byPart.get(part)
    if (!f) {
      const skin = botSkin(m, pose, BOT_TORSO[part], cacheOf(pose))
      const lo = { x: Infinity, y: Infinity, z: Infinity }
      const hi = { x: -Infinity, y: -Infinity, z: -Infinity }
      for (const q of skin.p) {
        lo.x = Math.min(lo.x, q.x)
        lo.y = Math.min(lo.y, q.y)
        lo.z = Math.min(lo.z, q.z)
        hi.x = Math.max(hi.x, q.x)
        hi.y = Math.max(hi.y, q.y)
        hi.z = Math.max(hi.z, q.z)
      }
      // Built when a point first lands inside the bounds.
      let mesh: SkinMesh | null | undefined
      f = (q, margin) => {
        if (skin.p.length < 4 || q.x < lo.x - margin || q.y < lo.y - margin || q.z < lo.z - margin || q.x > hi.x + margin || q.y > hi.y + margin || q.z > hi.z + margin) return 0
        if (mesh === undefined) mesh = skin.tri && skin.tri.length > 0 ? skinMesh(skin.p, skin.tri) : null
        return Math.max(0, margin + (mesh ? meshDepth([q], mesh) : skinDepth([q], skin.p)))
      }
      byPart.set(part, f)
    }
    return f
  }
  const ALL = [...MOCAP_BONES]
  const skins = new WeakMap<MocapPose, V3[]>()
  return {
    kind: 'bot',
    arm: [],
    surface: (_frames, pose) => {
      if (!pose) return []
      let out = skins.get(pose)
      if (!out) {
        out = botSkin(m, pose, ALL, cacheOf(pose), 2500).p
        skins.set(pose, out)
      }
      return out
    },
    armAt: (_frames, pose) => {
      if (!pose) return []
      let out = arms.get(pose)
      if (!out) {
        out = []
        for (const a of BOT_ARM) for (const p of botSkin(m, pose, [a.bone], cacheOf(pose)).p) out.push({ side: a.side, part: a.part, p })
        arms.set(pose, out)
      }
      return out
    },
    depth: (part, p, _frames, pose, margin = 0) => (pose ? measure(pose, part)(p, margin) : 0),
    inside: (part, p, _frames, pose, margin = 0) => (pose ? measure(pose, part)(p, margin) > 0 : false)
  }
}

const CACHE = new Map<string, BodyVolumes>()
const BOTS = new WeakMap<object, Map<string, BodyVolumes>>()

/** The volumes of a body with these dims (cached by its proportions). */
export function volumesOf(dims: PersonDims): BodyVolumes {
  if (dims.mocap) return mocapVolumes(dims.mocap)
  const sc = dims.sculpt
  const key = sc ? `m|${sc.female}|${sc.build}|${dims.H}` : `c|${dims.H}|${dims.bodyW}|${dims.torsoLen}|${dims.headR}`
  let v = CACHE.get(key)
  if (!v) {
    v = sc ? mannequinVolumes(dims, sc.female, sc.build) : classicVolumes(dims)
    CACHE.set(key, v)
  }
  return v
}

/** A bot's volumes (cached by its rig, scale and width). */
export function mocapVolumes(m: MocapDims): BodyVolumes {
  let byRig = BOTS.get(m.rig)
  if (!byRig) BOTS.set(m.rig, (byRig = new Map()))
  const key = `${m.k}|${m.w ?? 1}`
  let v = byRig.get(key)
  if (!v) byRig.set(key, (v = botVolumes(m)))
  return v
}

/** The volumes of a person asset (height / build params as `personDims`). */
export function bodyVolumes(assetId: string, params?: Record<string, number | string>): BodyVolumes {
  return volumesOf(personDims(assetId, params))
}
