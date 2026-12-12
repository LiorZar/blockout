// Fork addition (2026): renderer and motion checks resolve the same clip, gait, crossfade and planted pose.
import { blendPoses, groundPose, mocapClip, mocapClipPose, poseLowY } from './clip'
import { effectorsOf, jointLocals, mocapPose, poseFramesOf, type MocapPose, type MocapDims } from './fk'
import { clipWarp, gaitClipId, gaitPose as gaitClipPose } from './gait-clips'
import { plantCorrection, plantMoves, plantPose, plantSample, type PlantSample } from './plant-lock'
import { swingGaitPose } from './swing-legs'
import { actPose } from './act-pose'
import { movesBody, type AnimInput } from './inputs'
import { qeuler, qrot, qmul, vadd } from './quat'
import { proceduralPose } from '../person-gait'
import { bodyShape } from '../floor'
import { personDims, poseFrames, poseEffectors, toWorld, type PoseFrames, type Effector } from '../skeleton'
import type { ClipState, GaitId, Entity, EntityState, V3 } from '../types'

const STILL_GAITS = new Set<GaitId>(['stand', 'gesture'])
const TRAVEL_GAITS = new Set<GaitId>(['walk', 'jog', 'run'])

/** A pose, and whether it came off the hidden rig (the phase-1 path, the root's transform kept). */
interface Posed {
  pose: MocapPose
  rig?: boolean
  /** held-weapons: the loop clip and time of a still or crouched gait (BotHold.loop). */
  loop?: ClipState
}

export function poseResolver(assetId: string, m: MocapDims, fallback: (input: AnimInput) => MocapPose) {
  const mix = (a: Posed, b: Posed, w: number): Posed => {
    const target = poseLowY(m, a.pose) + (poseLowY(m, b.pose) - poseLowY(m, a.pose)) * w
    return { pose: groundPose(m, blendPoses(m, a.pose, b.pose, w), target) }
  }
  /** A gait's pose: its clip loop, or the hidden rig (a stand under joint offsets, or no clip in the library). */
  const gaitPose = (input: AnimInput): Posed => {
    const ov = input.overrides
    const id = movesBody(ov) && STILL_GAITS.has(input.gait) ? undefined : gaitClipId(assetId, input.gait, input.speed, input.seated)
    const clip = id ? mocapClip(id) : undefined
    if (id && clip) {
      // Fork (chase-feet): a travelling loop's planted feet stay put under a beat's leg channels.
      if (TRAVEL_GAITS.has(input.gait)) return { pose: swingGaitPose(m, clip, clipWarp(m, clip, assetId), input.distance / ((input.scale ?? 1) * m.k), input.time, ov, (input.lift ?? 0) / (input.scale ?? 1)).pose }
      // Fork (shot-clear): a sit over a seat prop rests on its top.
      const g = gaitClipPose(m, clip, clipWarp(m, clip, assetId), input.distance / ((input.scale ?? 1) * m.k), input.time, ov, input.seated ? input.seat : undefined)
      return { pose: g.pose, ...(TRAVEL_GAITS.has(input.gait) ? {} : { loop: { id, t: g.t } }) }
    }
    return { pose: fallback(input), rig: true }
  }
  /** What the bot shows for an input (see the module header). */
  const resolve = (input: AnimInput): Posed => {
    const c = input.clip && mocapClip(input.clip.id) ? input.clip : undefined
    const w = c ? Math.min(1, Math.max(0, c.w ?? 1)) : 0
    if (c && (w >= 1 || c.from)) return { pose: mocapClipPose(m, c, input.overrides)! }
    let g = gaitPose(input)
    if (input.from && input.from.w < 1) {
      const a = gaitPose(input.from.input)
      g = mix(a, g, Math.max(0, input.from.w))
    }
    if (c) g = mix(g, { pose: mocapClipPose(m, { ...c, w: 1 }, input.overrides)! }, w)
    return g
  }
  // Fork (chase-feet): each plant-lock sample's feet, per document (`AnimInput.plant.memo`).
  const plantFeet = new WeakMap<object, Map<number, PlantSample | null>>()
  /** Fork (chase-feet): the pose with its planted feet held through a crossfade (`mocap/plant-lock.ts`, `scene.ts`). */
  const planted = (r: Posed, input: AnimInput): Posed => {
    const p = input.plant
    if (!p) return r
    let feet = plantFeet.get(p.memo)
    if (!feet) plantFeet.set(p.memo, (feet = new Map()))
    const samples: PlantSample[] = []
    for (let k = p.k0; k <= p.k1; k++) {
      let s = feet.get(k)
      if (s === undefined) {
        const g = p.sample(k)
        s = g ? { ...plantSample(m, resolve(g.input).pose, g.at, k / p.rate), mixed: g.mixed, still: g.still } : null
        feet.set(k, s)
      }
      if (s) samples.push(s)
    }
    samples.push({ ...plantSample(m, r.pose, p.at, input.time), mixed: p.mixed, still: p.still })
    const maxDrop = input.drama ? 0.005 : undefined
    const shift = plantCorrection(samples, m.k, maxDrop)
    if (input.drama && input.clip && !input.clip.from && input.speed < 0.05) {
      // Let the collecting foot leave its anchor before the held idle takes over.
      const w = input.clip.w ?? 1
      for (const foot of [shift.L, shift.R]) {
        if (Math.hypot(foot.x, foot.z) > 0.01) foot.up += Math.sin(Math.PI * w) * 0.05
        foot.x *= 1 - w
        foot.z *= 1 - w
      }
    }
    return plantMoves(shift) ? { pose: plantPose(m, r.pose, shift, p.at.heading, maxDrop) } : r
  }

  return (input: AnimInput): Posed => {
    const r = planted(resolve(input), input)
    const c = input.clip
    if (input.drama && c && (c.id === 'sitToStand' || c.from?.id === 'sitToStand')) {
      // The feet collect in sequence as the stand settles into the idle.
      const lift = (v: number) => ({ x: 0, z: 0, up: Math.sin(Math.PI * Math.min(1, Math.max(0, v))) * 0.055 })
      const progress = c.t / (mocapClip(c.id)?.duration || 1)
      const w = c.w ?? 1
      const shift = c.id === 'sitToStand'
        ? { L: lift((progress - 0.72) * 5), R: lift(0) }
        : { L: lift((w - 0.42) * 1.72), R: lift(w * 1.72) }
      r.pose = plantPose(m, r.pose, shift, 0, 0.004)
    }
    return input.acting ? { pose: actPose(m, r.pose, input.acting) } : r
  }
}

export interface FinalPose {
  points: Record<Effector, V3>
  frames: PoseFrames
  pose?: MocapPose
}

export function finalSampler(entity: Entity) {
  const dims = personDims(entity.assetId, entity.params)
  const m = dims.mocap
  const shape = bodyShape(entity.assetId, entity.params)
  const resolve = m && poseResolver(entity.assetId, m, (input) => {
    const { joints, root, shoulderY } = proceduralPose(shape, input)
    const local = jointLocals(joints, dims.baseLean)
    if (shoulderY) local.shoulderR = qeuler(-joints.shoulderRX, shoulderY, joints.shoulderRZ)
    const pose = mocapPose(m, local)
    const q = qeuler(root.rotation.x, 0, 0)
    return { P: pose.P.map((p) => vadd(qrot(q, p), root.position)), G: pose.G.map((g) => qmul(q, g)) }
  })
  return (st: EntityState, input: AnimInput): FinalPose => {
    const pose = resolve?.(input).pose
    const fallback = pose ? undefined : proceduralPose(shape, input)
    const frames = pose && m ? poseFramesOf(m, pose) : poseFrames(dims, fallback?.joints)
    const points = pose && m ? effectorsOf(m, frames) : poseEffectors(dims, fallback?.joints)
    for (const k of Object.keys(points) as Effector[]) {
      const p = fallback ? vadd(qrot(qeuler(fallback.root.rotation.x, 0, 0), points[k]), fallback.root.position) : points[k]
      points[k] = toWorld(p, st.position, st.heading, entity.transform.scale)
    }
    return { pose, frames, points }
  }
}
