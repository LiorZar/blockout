// Fork addition (2026): the elbow swing that keeps a reaching arm out of its own body (collide/); see MODIFICATIONS.md.
// The procedural arm has no turn about the upper arm, so a near target folds
// the elbow into the chest. The swing turns the whole arm about its
// shoulder→hand line (the hand stays put, the elbow bend too) just far enough
// to clear the chest, waist and head, and writes the new upper arm back as
// the shoulder's X, Y and Z channels.

import { framePoint, poseFrames, restTurn, type M3, type PersonDims, type PoseFrames } from '../skeleton'
import type { V3 } from '../types'
import { localsOf, rechain } from '../mocap/act-pose'
import type { MocapDims, MocapPose } from '../mocap/fk'
import { qmul, type Quat } from '../mocap/quat'
import { palmOf } from '../mocap/reach'
import { BONE_INDEX } from '../mocap/rig'
import { mocapVolumes, volumesOf, type ArmPart, type BodyVolumes, type TorsoPart } from './body'
import { SELF_LIMITS } from './self'

/** How far (m) a swung arm keeps off the chest, waist and head. */
export const ARM_MARGIN = 0.005
/** How far (m) off the torso a target inside the body is moved. */
const TARGET_OFF = 0.02
const STEP = (5 * Math.PI) / 180
const STEPS = 30
const HALVINGS = 12
const BODY: TorsoPart[] = ['chest', 'waist', 'head']
const TORSO: TorsoPart[] = ['chest', 'waist']

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const scale = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k })
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const unit = (a: V3): V3 => scale(a, 1 / Math.hypot(a.x, a.y, a.z))
const apply = (m: M3, v: V3): V3 => ({ x: m[0] * v.x + m[1] * v.y + m[2] * v.z, y: m[3] * v.x + m[4] * v.y + m[5] * v.z, z: m[6] * v.x + m[7] * v.y + m[8] * v.z })

function mul(a: M3, b: M3): M3 {
  const o = new Array(9).fill(0) as M3
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!
  return o
}

const transpose = (m: M3): M3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]

/** Rotation by `a` rad about the unit axis `u` (Rodrigues). */
function axisAngle(u: V3, a: number): M3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const t = 1 - c
  return [
    t * u.x * u.x + c, t * u.x * u.y - s * u.z, t * u.x * u.z + s * u.y,
    t * u.x * u.y + s * u.z, t * u.y * u.y + c, t * u.y * u.z - s * u.x,
    t * u.x * u.z - s * u.y, t * u.y * u.z + s * u.x, t * u.z * u.z + c
  ]
}

/** The torso's centre line, pelvis to chest (entity-local). */
function centreLine(dims: PersonDims, f: PoseFrames): { p: V3; u: V3 } {
  const chest = framePoint(f.torso, { x: 0, y: 0.55 * dims.torsoLen, z: 0 })
  return { p: f.pelvis.p, u: unit(sub(chest, f.pelvis.p)) }
}

function fromLine(line: { p: V3; u: V3 }, q: V3): V3 {
  const d = sub(q, line.p)
  return sub(d, scale(line.u, dot(d, line.u)))
}

const HAND_PARTS: ArmPart[] = ['wrist', 'hand', 'fingers', 'thumb']
/** The torso parts an arm part must clear: a hand may touch the face (a sip, a hand to the mouth), so the head is the forearm's and elbow's only. */
const partsFor = (part: ArmPart): TorsoPart[] => (HAND_PARTS.includes(part) ? TORSO : BODY)

/** Deeper than the self check lets a hand into the head (m): a hand pushed into the head, left for the check. */
const handInHead = (depths: number[]): boolean => depths.some((d) => d > SELF_LIMITS.depth)

/** An arm's points (entity-local) and the torso parts each must clear. */
interface ArmPts {
  p: V3[]
  parts: TorsoPart[][]
}

/** The arm's points turned by `R` about S (the whole arm swings rigidly; the torso stays). */
const turned = (pts: ArmPts, S: V3, R: M3): V3[] => pts.p.map((q) => add(S, apply(R, sub(q, S))))

/**
 * The points and parts a swing about `axis` through S can bring together: a
 * point stays on a circle about the axis, inside the ball round its foot, so a
 * part whose box (`box`) that ball misses never holds it. No box: kept.
 */
function reachable(pts: ArmPts, S: V3, axis: V3, box: (part: TorsoPart) => number[] | undefined): ArmPts {
  const out: ArmPts = { p: [], parts: [] }
  pts.p.forEach((q, i) => {
    const o = add(S, scale(axis, dot(sub(q, S), axis)))
    const r = Math.hypot(q.x - o.x, q.y - o.y, q.z - o.z) + 1e-9
    const parts = pts.parts[i]!.filter((t) => {
      const b = box(t)
      if (!b) return true
      const dx = Math.max(b[0]! - o.x, 0, o.x - b[3]!)
      const dy = Math.max(b[1]! - o.y, 0, o.y - b[4]!)
      const dz = Math.max(b[2]! - o.z, 0, o.z - b[5]!)
      return dx * dx + dy * dy + dz * dz <= r * r
    })
    if (parts.length) {
      out.p.push(q)
      out.parts.push(parts)
    }
  })
  return out
}

/**
 * The swing angle for an arm (sense `sign`, about `axis` through S) whose
 * points `pts` are tested by `hit` (inside a part grown by ARM_MARGIN): the
 * first clear angle in 5° steps to 150°, then 12 halvings to the clear edge (to 0.001°).
 * None clear: the 15° step with the fewest points still inside.
 */
function swingAngle(pts: ArmPts, S: V3, axis: V3, sign: number, hit: (part: TorsoPart, q: V3) => boolean): number {
  const inside = (a: number): boolean => {
    const R = axisAngle(axis, a)
    return pts.p.some((q, i) => {
      const at = add(S, apply(R, sub(q, S)))
      return pts.parts[i]!.some((t) => hit(t, at))
    })
  }
  for (let k = 1; k <= STEPS; k++) {
    if (inside(sign * k * STEP)) continue
    let lo = (k - 1) * STEP
    let hi = k * STEP
    for (let i = 0; i < HALVINGS; i++) {
      const mid = (lo + hi) / 2
      if (inside(sign * mid)) lo = mid
      else hi = mid
    }
    return sign * hi
  }
  let fewest = Infinity
  let angle = 0
  for (let k = 3; k <= STEPS; k += 3) {
    const n = turned(pts, S, axisAngle(axis, sign * k * STEP)).filter((q, i) => pts.parts[i]!.some((t) => hit(t, q))).length
    if (n < fewest) {
      fewest = n
      angle = sign * k * STEP
    }
  }
  return angle
}

/**
 * The arm's joints with the elbow swung about the shoulder→hand line until
 * the arm clears the chest, waist and head by ARM_MARGIN; unchanged (same
 * object) when already clear. The swing always starts down and out (the way
 * whose first motion takes the elbow down and to the arm's own side, in the
 * torso's frame; a tie: off the torso's centre line, then the own side), in
 * 5° steps to 150°, then halvings to the clear edge; no clear angle keeps
 * the clearest. A fixed sense keeps a reach drifting into the body bending out
 * of it smoothly. The hand need not clear the head (a hand may touch the
 * face); a hand inside the body is left as it is. Procedural bodies
 * (a bot's swing is mocap/reach-arm).
 */
export function clearArm(dims: PersonDims, joints: Record<string, number>, side: 'L' | 'R'): Record<string, number> {
  if (dims.mocap) return joints
  const vol = volumesOf(dims)
  if (!vol.arm.length) return joints
  // A solver poses the same frame many times: the swing is pure, so its last answers are kept per body.
  let memo = MEMO.get(vol)
  if (!memo) MEMO.set(vol, (memo = new Map()))
  const key = `${side}|${dims.armRest ?? 0}|${JSON.stringify(joints)}`
  const known = memo.get(key)
  if (known !== undefined) return known ? { ...known } : joints
  const out = swingArm(dims, vol, joints, side)
  if (memo.size >= MEMO_SIZE) memo.clear()
  memo.set(key, out === joints ? null : { ...out })
  return out
}

const MEMO = new WeakMap<BodyVolumes, Map<string, Record<string, number> | null>>()
const MEMO_SIZE = 512

function swingArm(dims: PersonDims, vol: BodyVolumes, joints: Record<string, number>, side: 'L' | 'R'): Record<string, number> {
  const own = vol.arm.filter((a) => a.side === side)
  const f = poseFrames(dims, joints)
  // The swing moves only the shoulder and elbow frames: the torso parts are measured in the pose's own frames.
  const hit = (t: TorsoPart, q: V3): boolean => vol.inside(t, q, f, undefined, ARM_MARGIN)
  const pts: ArmPts = { p: own.map((a) => framePoint(f[a.bone]!, a.p)), parts: own.map((a) => partsFor(a.part)) }
  if (!pts.p.some((q, i) => pts.parts[i]!.some((t) => hit(t, q)))) return joints
  const sk = side === 'L' ? 'shoulderL' : 'shoulderR'
  const ek = side === 'L' ? 'elbowL' : 'elbowR'
  const hand = framePoint(f[ek], { x: 0, y: -dims.lowerArmLen, z: 0 })
  // A hand put inside the body (its end point in the torso or head, or pushed into the head past the check's limit)
  // is the target's fault, not the elbow's: left for the check to report. A swing would turn the palm out of it.
  if (BODY.some((t) => vol.inside(t, hand, f))) return joints
  if (handInHead(own.flatMap((a, i) => (HAND_PARTS.includes(a.part) ? [vol.depth('head', pts.p[i]!, f)] : [])))) return joints
  const S = f[sk].p
  const E = f[ek].p
  const axis = unit(sub(hand, S))
  const elbowAt = (a: number): V3 => add(S, apply(axisAngle(axis, a), sub(E, S)))
  const out = side === 'L' ? -1 : 1
  const downOut = dot(cross(axis, sub(E, S)), apply(f.torso.r, { x: out, y: -1, z: 0 }))
  const line = centreLine(dims, f)
  const off = (a: number): number => {
    const q = fromLine(line, elbowAt(a))
    return Math.hypot(q.x, q.y, q.z)
  }
  const gain = off(STEP) - off(-STEP)
  const sign = Math.abs(downOut) > 1e-9 ? Math.sign(downOut) : Math.abs(gain) > 1e-12 ? Math.sign(gain) : out * (elbowAt(STEP).x - elbowAt(-STEP).x) >= 0 ? 1 : -1
  const angle = swingAngle(reachable(pts, S, axis, (t) => vol.bounds?.(t, f, ARM_MARGIN)), S, axis, sign, hit)
  return withShoulder(dims, joints, side, mul(transpose(f.torso.r), mul(axisAngle(axis, angle), f[sk].r)))
}

const BOT_SIDES = {
  L: { arm: BONE_INDEX.LeftArm, fore: BONE_INDEX.LeftForeArm, hand: BONE_INDEX.LeftHand, out: -1 },
  R: { arm: BONE_INDEX.RightArm, fore: BONE_INDEX.RightForeArm, hand: BONE_INDEX.RightHand, out: 1 }
} as const
/** The most forearm and hand skin points the bot swing tests (an even subsample beyond). */
const BOT_POINTS = 400
/** Bots measure from their pose; the procedural frames are not read. */
const NO_FRAMES = {} as PoseFrames

/**
 * `clearArm` on a bot: the upper arm, forearm and hand swung together about
 * the shoulder→palm line (the palm stays put) until the forearm and hand skin
 * clear the chest, waist and head hulls by ARM_MARGIN (the hand need not clear
 * the head); the same pose object when already clear, or when the palm itself
 * is in the body or the hand is pushed into the head. The sense is down and
 * out in the entity's frame (bots stand upright in drama).
 */
export function clearBotArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R'): MocapPose {
  const vol = mocapVolumes(m)
  const arm = vol.armAt(NO_FRAMES, pose).filter((a) => a.side === side)
  const stride = Math.max(1, Math.ceil(arm.length / BOT_POINTS))
  const some = arm.filter((_, i) => i % stride === 0)
  const pts: ArmPts = { p: some.map((a) => a.p), parts: some.map((a) => partsFor(a.part)) }
  const hit = (t: TorsoPart, q: V3): boolean => vol.inside(t, q, NO_FRAMES, pose, ARM_MARGIN)
  if (!pts.p.some((q, i) => pts.parts[i]!.some((t) => hit(t, q)))) return pose
  const palm = palmOf(m, pose, side)
  if (BODY.some((t) => vol.inside(t, palm, NO_FRAMES, pose))) return pose
  if (handInHead(arm.filter((a) => a.part === 'hand').map((a) => vol.depth('head', a.p, NO_FRAMES, pose)))) return pose
  const { S, axis, sign } = botSwing(pose, side, palm)
  return swingBotArm(m, pose, side, swingAngle(pts, S, axis, sign, hit))
}

/** A bot arm's shoulder, its shoulder→palm axis and the sense a swing starts in (down and out; a tie: off the torso's centre line, then the own side). */
function botSwing(pose: MocapPose, side: 'L' | 'R', palm: V3): { S: V3; axis: V3; sign: number } {
  const s = BOT_SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const axis = unit(sub(palm, S))
  const elbowAt = (a: number): V3 => add(S, apply(axisAngle(axis, a), sub(E, S)))
  const downOut = dot(cross(axis, sub(E, S)), { x: s.out, y: -1, z: 0 })
  const line = { p: pose.P[BONE_INDEX.Hips]!, u: unit(sub(pose.P[BONE_INDEX.Spine2]!, pose.P[BONE_INDEX.Hips]!)) }
  const off = (a: number): number => {
    const q = fromLine(line, elbowAt(a))
    return Math.hypot(q.x, q.y, q.z)
  }
  const gain = off(STEP) - off(-STEP)
  const sign = Math.abs(downOut) > 1e-9 ? Math.sign(downOut) : Math.abs(gain) > 1e-12 ? Math.sign(gain) : s.out * (elbowAt(STEP).x - elbowAt(-STEP).x) >= 0 ? 1 : -1
  return { S, axis, sign }
}

/** Fork (collide/): a bot's upper arm, forearm and hand turned `angle` (rad) about its shoulder→palm line (the palm stays put); the same pose for 0. */
export function swingBotArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R', angle: number): MocapPose {
  if (angle === 0) return pose
  const s = BOT_SIDES[side]
  const S = pose.P[s.arm]!
  const axis = unit(sub(palmOf(m, pose, side), S))
  const h = angle / 2
  const q: Quat = [axis.x * Math.sin(h), axis.y * Math.sin(h), axis.z * Math.sin(h), Math.cos(h)]
  const G = [...pose.G]
  for (const b of [s.arm, s.fore, s.hand]) G[b] = qmul(q, pose.G[b]!)
  return rechain(m, pose, localsOf(m, { P: pose.P, G }))
}

/** Rounds of `settleBotArm`'s search: each adds the skin points the last angle swung into the body. */
const SETTLE_ROUNDS = 3

/**
 * Fork (collide/): the swing (rad, for `swingBotArm`) that takes a staged
 * bot's forearm and hand out of its chest, waist and head as the motion check
 * finds them, whatever put them there: `clearBotArm`'s swing with every skin
 * point deciding (a forearm grazing the chest with a few points falls between
 * an even subsample's), the points a trial angle swings in added and the
 * search run again. Kept only where it leaves the arm less deep in the body
 * (with no clear angle, the clearest can be deeper elsewhere); 0 when the arm
 * is clear, the palm is in the body or the hand is pushed into the head.
 */
export function settleBotArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R'): number {
  const vol = mocapVolumes(m)
  const arm = vol.armAt(NO_FRAMES, pose).filter((a) => a.side === side)
  const parts = arm.map((a) => partsFor(a.part))
  const hit = (t: TorsoPart, q: V3): boolean => vol.inside(t, q, NO_FRAMES, pose, ARM_MARGIN)
  const palm = palmOf(m, pose, side)
  const { S, axis, sign } = botSwing(pose, side, palm)
  const at = (i: number, R?: M3): V3 => (R ? add(S, apply(R, sub(arm[i]!.p, S))) : arm[i]!.p)
  const inBody = (R?: M3): number[] => arm.flatMap((_, i) => (parts[i]!.some((t) => hit(t, at(i, R))) ? [i] : []))
  const deepest = (R?: M3): number => {
    let d = 0
    for (let i = 0; i < arm.length; i++) for (const t of parts[i]!) d = Math.max(d, vol.depth(t, at(i, R), NO_FRAMES, pose, ARM_MARGIN))
    return d
  }
  const first = inBody()
  if (!first.length) return 0
  if (BODY.some((t) => vol.inside(t, palm, NO_FRAMES, pose))) return 0
  if (handInHead(arm.filter((a) => a.part === 'hand').map((a) => vol.depth('head', a.p, NO_FRAMES, pose)))) return 0
  const stride = Math.max(1, Math.ceil(arm.length / BOT_POINTS))
  const chosen = new Set([...arm.keys()].filter((i) => i % stride === 0).concat(first))
  let angle = 0
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    const idx = [...chosen]
    angle = swingAngle({ p: idx.map((i) => arm[i]!.p), parts: idx.map((i) => parts[i]!) }, S, axis, sign, hit)
    const more = inBody(axisAngle(axis, angle)).filter((i) => !chosen.has(i))
    if (!more.length) break
    for (const i of more) chosen.add(i)
  }
  return deepest(axisAngle(axis, angle)) < deepest() ? angle : 0
}

/** The joints with the arm's shoulder set to a torso-local rotation (Euler XYZ, as poseFrames builds it; the rest turn taken back out of Z). */
function withShoulder(dims: PersonDims, joints: Record<string, number>, side: 'L' | 'R', r: M3): Record<string, number> {
  const y = Math.asin(Math.max(-1, Math.min(1, r[2])))
  const gimbal = Math.abs(r[2]) > 0.9999999
  const x = gimbal ? Math.atan2(r[7], r[4]) : Math.atan2(-r[5], r[8])
  const z = gimbal ? 0 : Math.atan2(-r[1], r[0])
  const out = { ...joints }
  out[`shoulder${side}X`] = -x
  out[`shoulder${side}Y`] = side === 'L' ? y : -y
  const zt = side === 'L' ? -z : z
  out[`shoulder${side}Z`] = zt
  for (let i = 0; i < 4; i++) out[`shoulder${side}Z`] = zt - restTurn(dims, out, side)
  return out
}

/**
 * A reach target moved out of the torso to TARGET_OFF off the chest or waist
 * (away from the torso's centre line, forward when on it), or the same
 * target. `shift` is how far it moved (m). A hand put to the head is left
 * where it is: the check reports it.
 */
export function targetOutOfBody(dims: PersonDims, joints: Record<string, number>, target: V3): { target: V3; shift: number } {
  if (dims.mocap) return { target, shift: 0 }
  const vol = volumesOf(dims)
  const f = poseFrames(dims, joints)
  const inside = (q: V3): boolean => TORSO.some((t) => vol.inside(t, q, f, undefined, TARGET_OFF))
  if (!inside(target)) return { target, shift: 0 }
  const n = fromLine(centreLine(dims, f), target)
  const len = Math.hypot(n.x, n.y, n.z)
  const dir = len > 1e-9 ? scale(n, 1 / len) : unit({ x: -f.torso.r[2], y: -f.torso.r[5], z: -f.torso.r[8] })
  let t = 0
  while (t < 1 && inside(add(target, scale(dir, t)))) t += 0.001
  let lo = Math.max(0, t - 0.001)
  let hi = t
  for (let i = 0; i < HALVINGS; i++) {
    const mid = (lo + hi) / 2
    if (inside(add(target, scale(dir, mid)))) lo = mid
    else hi = mid
  }
  return { target: add(target, scale(dir, hi)), shift: hi }
}
