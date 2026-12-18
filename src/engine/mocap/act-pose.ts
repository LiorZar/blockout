// Fork addition (2026): an acting state applied to a bot's pose (natural-motion); see MODIFICATIONS.md.
/**
 * `actPose` layers an `ActState` on a posed bot: the spine's offset split
 * half and half over Spine1 and Spine2, the neck's and the head's on their
 * bones, the shoulders' on the clavicles, each as a rotation in the bone's
 * own frame after its pose's; then the chain is put back together from the
 * hips. The hips and legs are untouched, so the feet stay where they were.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { ActMask, ActState, V3 } from '../types'
import { clipPose, clipSample, mocapClip, poseLocals, sampleLocals, withExtras } from './clip'
import { poseFramesOf, type MocapDims, type MocapPose } from './fk'
import { reachArm } from './reach'
import { liftHand, restSide } from '../collide/table-rest'
import { qconj, qeuler, qmul, qrot, qslerp, qswing, vadd, vscale, type Quat } from './quat'
import { BONE_INDEX, MOCAP_BONES, type MocapBone, type MocapRig } from './rig'

const I = BONE_INDEX
const N = MOCAP_BONES.length

const ARMS: MocapBone[] = ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand']

/** The core bones each gesture mask plays on. */
export const MASK_BONES: Readonly<Record<ActMask, readonly number[]>> = {
  upper: (['Spine1', 'Spine2', 'Neck', 'Head', ...ARMS] as MocapBone[]).map((b) => I[b]),
  arms: ARMS.map((b) => I[b]),
  head: [I.Neck, I.Head]
}

const ARM_SET = new Set(ARMS.map((b) => I[b]))
const MASK_EXTRAS = new WeakMap<MocapRig, number[]>()

/** The bones beyond the core on the arms (the fingers): an arm mask plays them too. */
function armExtras(rig: MocapRig): number[] {
  let out = MASK_EXTRAS.get(rig)
  if (!out) {
    const core = (e: number): number => {
      let p = rig.extra[e]!.parent
      while (p >= N) p = rig.extra[p - N]!.parent
      return p
    }
    out = rig.extra.map((_, e) => e).filter((e) => ARM_SET.has(core(e)))
    MASK_EXTRAS.set(rig, out)
  }
  return out
}

/**
 * A gesture clip on part of the body (`mask`): each masked bone's rotation
 * under its parent turned from the base pose's toward the clip's by w (the
 * fingers too on an arm mask, when the pose has them).
 */
function gestureLocals(m: MocapDims, pose: MocapPose, local: Quat[], g: NonNullable<ActState['gesture']>): Map<number, Quat> | undefined {
  const clip = mocapClip(g.id)
  if (!clip || !(g.w > 0)) return undefined
  const s = clipSample(clip, g.t, g.mirror)
  const gl = localsOf(m, clipPose(m, s))
  const start = g.relative ? localsOf(m, clipPose(m, clipSample(clip, 0, g.mirror))) : undefined
  const w = Math.min(1, g.w)
  const skip = (name: string) => g.keepHead && (name === 'Neck' || name === 'Head') || g.hand && name.startsWith(g.hand === 'L' ? 'Right' : 'Left')
  for (const b of MASK_BONES[g.mask]) if (!skip(MOCAP_BONES[b]!)) {
    const target = start ? qmul(local[b]!, qmul(qconj(start[b]!), gl[b]!)) : gl[b]!
    local[b] = qslerp(local[b]!, target, w)
  }
  if (g.mask === 'head' || !pose.XG || s.X.size === 0) return undefined
  const fingers = sampleLocals(m, s)
  const out = new Map<number, Quat>()
  for (const e of armExtras(m.rig)) {
    const x = m.rig.extra[e]!
    if (skip(x.name)) continue
    const p = x.parent
    const base = qmul(qconj(p < N ? pose.G[p]! : pose.XG[p - N]!), pose.XG[e]!)
    const to = fingers.get(x.name)
    out.set(e, to ? qslerp(base, to, w) : base)
  }
  return out
}

/** An offset in the joint channels' signs as a rotation in a bone's rig frame (as `jointLocals` turns torsoX / headY / headZ). */
export const actRot = (v: V3, share = 1): Quat => qeuler(-v.x * share, v.y * share, -v.z * share)

/** A pose's rotations put back together down the hierarchy from new locals (the bones beyond the core keep theirs, or take `xlocal`'s). */
export function rechain(m: MocapDims, pose: MocapPose, local: Quat[], xlocal?: Map<number, Quat>): MocapPose {
  const G: Quat[] = new Array(N)
  G[0] = pose.G[0]!
  for (let i = 1; i < N; i++) G[i] = qmul(G[m.rig.parent[i]!]!, local[i]!)
  const P: V3[] = new Array(N)
  P[0] = pose.P[0]!
  for (let i = 1; i < N; i++) {
    const par = m.rig.parent[i]!
    P[i] = vadd(P[par]!, qrot(G[par]!, vscale(m.rig.offset[i]!, m.k)))
  }
  if (!pose.XG) return { P, G }
  const XG: Quat[] = new Array(m.rig.extra.length)
  const XP: V3[] = new Array(m.rig.extra.length)
  m.rig.extra.forEach((x, e) => {
    const p = x.parent
    const oldParent = p < N ? pose.G[p]! : pose.XG![p - N]!
    const newParent = p < N ? G[p]! : XG[p - N]!
    XG[e] = qmul(newParent, xlocal?.get(e) ?? qmul(qconj(oldParent), pose.XG![e]!))
    XP[e] = vadd(p < N ? P[p]! : XP[p - N]!, qrot(newParent, vscale(x.offset, m.k)))
  })
  return { P, G, XP, XG }
}

/** Each core bone's rotation under its parent in a pose (the hips' its world rotation). */
export function localsOf(m: MocapDims, pose: MocapPose): Quat[] {
  return pose.G.map((g, i) => (i === 0 ? g : qmul(qconj(pose.G[m.rig.parent[i]!]!), g)))
}

/** A bot's pose with the acting on it: the gesture's masked bones first, then the posture, beats and look. */
export function actPose(m: MocapDims, pose: MocapPose, act: ActState): MocapPose {
  const local = localsOf(m, pose)
  let xlocal: Map<number, Quat> | undefined
  for (const g of act.layers ?? (act.gesture ? [act.gesture] : [])) {
    if (g.mask === 'head' && g.relative) continue
    const fingers = gestureLocals(m, pose, local, g)
    if (fingers) xlocal = new Map([...(xlocal ?? []), ...fingers])
  }
  if (act.lean) local[I.Spine] = qmul(local[I.Spine]!, qeuler(-act.lean, 0, 0))
  const spine = actRot(act.spine, 0.5)
  local[I.Spine1] = qmul(local[I.Spine1]!, spine)
  local[I.Spine2] = qmul(local[I.Spine2]!, spine)
  local[I.Neck] = qmul(local[I.Neck]!, actRot(act.neck))
  local[I.Head] = qmul(local[I.Head]!, actRot(act.head))
  // A raised shoulder turns its clavicle up: outward is −x on the left, +x on the right.
  local[I.LeftShoulder] = qmul(local[I.LeftShoulder]!, qeuler(0, 0, -act.shoulders.L))
  local[I.RightShoulder] = qmul(local[I.RightShoulder]!, qeuler(0, 0, act.shoulders.R))
  let out = rechain(m, pose, local, xlocal)
  // The tilted local axes of a turned neck can turn elevation into roll.
  // Align the head's forward vector in body space after the distributed turn.
  if (act.gaze) {
    const { yaw, pitch, weight } = act.gaze
    const r = poseFramesOf(m, out).head.r
    const dir = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) }
    const delta = qswing({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, dir)
    const parent = out.G[I.Neck]!
    const turn = qslerp([0, 0, 0, 1], delta, weight * 0.9)
    local[I.Head] = qmul(qconj(parent), qmul(turn, out.G[I.Head]!))
    out = rechain(m, pose, local, xlocal)
  }
  // A directed nod/shake is relative to the settled gaze, so looking at a
  // speaker does not cancel the head performance.
  const heads = (act.layers ?? (act.gesture ? [act.gesture] : [])).filter((g) => g.mask === 'head' && g.relative)
  for (const g of heads) gestureLocals(m, out, local, g)
  if (heads.length) out = rechain(m, pose, local, xlocal)
  // A reaching hand last: on the acted body.
  // Fork (collide/): from the arm rested on a table's top, so the reach blends from where the arm lies.
  for (const side of ['L', 'R'] as const) {
    const r = act.reach?.[side]
    if (!r || !(r.w > 0 || (r.we ?? 0) > 0)) continue
    if (act.rest) out = restSide(m, out, side, act.rest)
    out = reachArm(m, out, side, r.target, r.w, r.we ?? r.w)
  }
  // Ownership closes the fingers after masked takes; it never moves the
  // wrist or the palm on which the exact prop contact depends.
  const fist = act.grip && mocapClip('boxIdle')
  if (fist) {
    const fingers = poseLocals(m, out)
    for (const [name, q] of sampleLocals(m, clipSample(fist, 0))) {
      const w = name.startsWith('LeftHand') ? act.grip!.L : name.startsWith('RightHand') ? act.grip!.R : 0
      if (w) fingers.set(name, qslerp(fingers.get(name) ?? [0, 0, 0, 1], q, w))
    }
    out = withExtras(m, out, fingers)
  }
  // Fork (collide/): a forearm over a table rests on its top; a hand on a reach keeps its palm on the target and
  // turns its fingers up out of the top, and its arm rests until the palm is nearly there (the arm's blend, its elbow
  // ahead, would dip it in); round the table's edge where its way out changes.
  if (act.rest)
    for (const side of ['L', 'R'] as const) {
      const r = act.reach?.[side]
      if (r && r.w > 0) out = liftHand(m, out, side, act.rest, r.w)
      out = restSide(m, out, side, act.rest, 1 - (r?.w ?? 0) ** 8)
    }
  return out
}
