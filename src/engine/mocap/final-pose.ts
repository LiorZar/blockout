// Fork addition (2026): renderer and motion checks resolve the same clip, gait, crossfade and planted pose.
import { blendPoses, chain, groundPose, mocapClip, mocapClipPose, poseLowY } from './clip'
import { effectorsOf, jointLocals, mocapPose, poseFramesOf, type MocapPose, type MocapDims } from './fk'
import { clipWarp, gaitClipId, gaitPose as gaitClipPose } from './gait-clips'
import { plantCorrection, plantMoves, plantPose, plantSample, type PlantSample } from './plant-lock'
import { swingGaitPose } from './swing-legs'
import { actPose, localsOf, rechain } from './act-pose'
import { swingBotArm } from '../collide/clear-arm'
import { reachLeg } from './footwork'
import { BONE_INDEX } from './rig'
import { dramaStance, movesBody, type AnimInput } from './inputs'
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

/** Retarget a walk-end take to the walk's existing root and foot phase. */
function walkContacts(m: MocapDims, base: MocapPose, pose: MocapPose): MocapPose {
  const I = BONE_INDEX
  const local = localsOf(m, pose)
  // Gaze/head cues keep their base while the recorded chest and arms settle.
  const original = localsOf(m, base)
  local[I.Neck] = original[I.Neck]!
  local[I.Head] = original[I.Head]!
  const aligned = rechain(m, { ...pose, P: [base.P[0]!, ...pose.P.slice(1)], G: [base.G[0]!, ...pose.G.slice(1)] }, local)
  const G = [...aligned.G]
  const legs = [[I.LeftUpLeg, I.LeftLeg, I.LeftFoot, I.LeftToeBase], [I.RightUpLeg, I.RightLeg, I.RightFoot, I.RightToeBase]] as const
  for (const leg of legs)
    reachLeg(G, aligned.P, leg, base.P[leg[2]]!, base.G[leg[2]]!, base.G[leg[3]]!)
  const matched = chain(m, G, base.P[0]!)
  for (const leg of legs) {
    const foot = matched.P[leg[2]]!
    const target = base.P[leg[2]]!
    // The IK keeps a safety bend. An already extended, valid gait stance
    // keeps its original chain instead of dragging the foot inward.
    if (Math.hypot(foot.x - target.x, foot.y - target.y, foot.z - target.z) > 1e-7)
      for (const bone of leg) G[bone] = base.G[bone]!
  }
  return chain(m, G, base.P[0]!, aligned.XG)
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
    const loaded = input.clip && mocapClip(input.clip.id) ? input.clip : undefined
    // The stance grid already plans these feet. Applying the older clip
    // footwork as well can drop the pelvis twice during an idle handoff.
    const c = loaded && input.drama ? { ...loaded, act: undefined, ...(dramaStance(loaded, true) ? { step: undefined } : {}) } : loaded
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
  const withWalk = (base: Posed, input: AnimInput): Posed => {
    const end = input.walkClip
    if (end && end.w > 0 && mocapClip(end.id)) {
      // Choose the take's lead foot against the loop at their shared join,
      // independent of which frame was sought first.
      const join = gaitPose({ ...input, gait: 'walk', speed: 1.3, distance: end.joinLoopDistance ?? input.distance + end.joinDistance })
      const normal = mocapClipPose(m, { id: end.id, t: end.joinT })!
      const mirrored = mocapClipPose(m, { id: end.id, t: end.joinT, mirror: true })!
      const feet = (p: MocapPose) => effectorsOf(m, poseFramesOf(m, p))
      const target = feet(join.pose)
      const error = (p: MocapPose) => {
        const f = feet(p)
        return Math.hypot(f.footL.x - target.footL.x, f.footL.z - target.footL.z) + Math.hypot(f.footR.x - target.footR.x, f.footR.z - target.footR.z)
      }
      const mirror = error(mirrored) < error(normal)
      const w = input.clip ? Math.min(1, Math.max(0, input.clip.w ?? 1)) : 0
      const mixed = mix(base, { pose: mocapClipPose(m, { id: end.id, t: end.t, mirror }, input.overrides)! }, end.w * (1 - w))
      return { pose: walkContacts(m, base.pose, mixed.pose) }
    }
    return base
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
    if (input.drama && !p.clip && input.clip && input.clip.travelBlend !== 'out' && !input.clip.from && input.speed < 0.05) {
      // Let the collecting foot leave its anchor before the held idle takes over.
      const w = input.clip.w ?? 1
      const arriving = dramaStance({ ...input.clip, w: 1 }, true)
      let arrival: PlantSample | undefined
      if (arriving) for (let k = p.k1; k >= p.k0; k--) {
        const c = p.sample(k)?.input.clip
        if (!c || c.id !== input.clip.id || (c.w ?? 1) >= 1 || c.from || c.travelBlend === 'out') break
        arrival = feet.get(k) ?? arrival
      }
      const current = samples.at(-1)!
      for (const side of ['L', 'R'] as const) {
        const foot = shift[side]
        if (arriving) foot.up *= 1 - w
        // Keep an actual collecting step lifted after its correction shrinks;
        // an identical stance never needs a step in the first place.
        const collecting = arrival && Math.hypot(current[side].toe.x - arrival[side].toe.x, current[side].toe.z - arrival[side].toe.z) > 0.01
        if (collecting || Math.hypot(foot.x, foot.z) > 0.01) foot.up += Math.sin(Math.PI * w) * 0.05
        foot.x *= 1 - w
        foot.z *= 1 - w
      }
    }
    return plantMoves(shift) ? { pose: plantPose(m, r.pose, shift, p.at.heading, maxDrop) } : r
  }

  return (input: AnimInput): Posed => {
    const r = withWalk(planted(resolve(input), input), input)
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
    const acting = input.acting ?? (input.drama ? input.clip?.act : undefined)
    if (!acting) return r
    let pose = actPose(m, r.pose, acting)
    // Fork (collide/): the arms the motion check swung out of the body (the take's swings), after the rest of the acting.
    for (const side of ['L', 'R'] as const) if (acting.swing?.[side]) pose = swingBotArm(m, pose, side, acting.swing[side]!)
    return { pose }
  }
}

export interface FinalPose {
  points: Record<Effector, V3>
  frames: PoseFrames
  pose?: MocapPose
  /** Fork (collide/): the effectors in the frames' space (entity-local; a procedural body's root not applied). */
  local: Record<Effector, V3>
  /** Fork (collide/): a point of the frames' space in the world, and back. */
  world: (local: V3) => V3
  toLocal: (world: V3) => V3
  /** Fork (collide/): the entity's scale. */
  scale: number
}

/** Fork (collide/): a bot's final pose with another pose (the motion check's settled arms): its frames, effectors and points rebuilt. */
export function reposed(m: MocapDims, f: FinalPose, pose: MocapPose): FinalPose {
  const frames = poseFramesOf(m, pose)
  const local = effectorsOf(m, frames)
  const points = { ...local }
  for (const k of Object.keys(points) as Effector[]) points[k] = f.world(local[k])
  return { ...f, pose, frames, local, points }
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
    const local = pose && m ? effectorsOf(m, frames) : poseEffectors(dims, fallback?.joints)
    const scale = entity.transform.scale
    const tilt = fallback ? qeuler(fallback.root.rotation.x, 0, 0) : undefined
    const untilt = fallback ? qeuler(-fallback.root.rotation.x, 0, 0) : undefined
    const world = (q: V3): V3 => toWorld(fallback ? vadd(qrot(tilt!, q), fallback.root.position) : q, st.position, st.heading, scale)
    const toLocal = (w: V3): V3 => {
      const c = Math.cos(st.heading)
      const sn = Math.sin(st.heading)
      const dx = w.x - st.position.x
      const dz = w.z - st.position.z
      const q = { x: (dx * c - dz * sn) / scale, y: (w.y - st.position.y) / scale, z: (dx * sn + dz * c) / scale }
      if (!fallback) return q
      const r = fallback.root.position
      return qrot(untilt!, { x: q.x - r.x, y: q.y - r.y, z: q.z - r.z })
    }
    const points = { ...local }
    for (const k of Object.keys(points) as Effector[]) points[k] = world(local[k])
    return { pose, frames, points, local, world, toLocal, scale }
  }
}
