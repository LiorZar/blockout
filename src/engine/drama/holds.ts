// Fork addition (2026): touch targets on a body, and props riding a hand over hold spans (natural-motion); see MODIFICATIONS.md.
/**
 * Where a reaching hand lands on another performer or a prop
 * (`reachPoint`), read off its base pose, and the hold spans that put a prop
 * in a hand: inside a span (`Entity.holds`, or a take's `EntityTrack.holds`,
 * take seconds) the prop's grip rides the holder's palm, its facing the
 * holder's; outside, the prop is where its own marks put it.
 *
 * PURE: no DOM / three.js / Electron.
 */

import { reachWeight } from './acting'
import type { FinalPose } from '../mocap/final-pose'
import { effectorsOf, jointLocals, mocapPose, poseFramesOf, type MocapDims } from '../mocap/fk'
import { BONE_INDEX, type MocapRig } from '../mocap/rig'
import { boneSkin, supportPoints } from '../mocap/surface'
import { personDims, poseEffectors, poseFrames, toWorld, type PersonDims } from '../skeleton'
import type { BlockingTake, Entity, EntityState, HoldSpan, ReachPoint, V3 } from '../types'

/** A prop's grip over its origin (m, at scale 1). */
export const GRIP_UP = 0.03

/** How far above the shoulder joint its top surface sits (m). */
const SHOULDER_TOP = 0.04
/** The upper back's point behind the chest (m). */
const BACK = 0.12
/** The mouth's point under the head's centre and in front of it (m). */
const MOUTH_DOWN = 0.12
const MOUTH_FWD = 0.12
/** Fork (collide/): how far a bot's palm stays in front of its face at the mouth (m, at k = 1): a closed hand's depth, so the hand stops at the face. */
export const MOUTH_GAP = 0.045
/** The face a hand at the mouth spans: from 2 cm under the mouth to 8 cm over it, 2.5 cm either side of the middle (m). */
const FACE_UNDER = 0.02
const FACE_OVER = 0.08
const FACE_SIDE = 0.025
const FACES = new WeakMap<MocapRig, Map<string, number>>()

/**
 * Fork (collide/): how far a bot's face reaches in front of its head's
 * centre over the mouth, in its rest pose (its head skin, or the head's
 * support points without one); cached per rig, height and build.
 */
function faceForward(m: MocapDims): number {
  let byRig = FACES.get(m.rig)
  if (!byRig) FACES.set(m.rig, (byRig = new Map()))
  const key = `${m.k}|${m.w ?? 1}`
  let f = byRig.get(key)
  if (f === undefined) {
    const pose = mocapPose(m, jointLocals({}))
    const frames = poseFramesOf(m, pose)
    const r = frames.head.r
    const o = effectorsOf(m, frames).head
    const points = boneSkin(m, pose, new Set([BONE_INDEX.Head]))?.p ?? supportPoints(m, pose).filter((q) => q.bone === BONE_INDEX.Head).map((q) => q.p)
    f = -Infinity
    for (const p of points) {
      const dx = p.x - o.x
      const dy = p.y - o.y
      const dz = p.z - o.z
      const down = -(dx * r[1]! + dy * r[4]! + dz * r[7]!)
      if (down < MOUTH_DOWN - FACE_OVER || down > MOUTH_DOWN + FACE_UNDER || Math.abs(dx * r[0]! + dy * r[3]! + dz * r[6]!) > FACE_SIDE) continue
      f = Math.max(f, -(dx * r[2]! + dy * r[5]! + dz * r[8]!))
    }
    if (!Number.isFinite(f)) f = MOUTH_FWD - MOUTH_GAP * m.k
    byRig.set(key, f)
  }
  return f
}

/** A reach target on a person (world), off its base state. */
export function reachPoint(state: EntityState, dims: PersonDims, point: ReachPoint, scale = 1, final?: FinalPose): V3 {
  const e = poseEffectors(dims, state.joints, state.clip)
  const world = (v: V3): V3 => toWorld(v, state.position, state.heading, scale)
  if (point === 'shoulderL' || point === 'shoulderR') {
    const s = final?.points[point] ?? world(e[point])
    return { ...s, y: s.y + SHOULDER_TOP * scale }
  }
  if (point === 'handL' || point === 'handR') return final?.points[point] ?? world(e[point])
  if (point === 'mouth') {
    // In front of the mouth: under the head's centre, a little forward (a cup or a bite comes here).
    // Fork (collide/): a bot's palm stays a closed hand's depth in front of its own face, so the hand stops at the face.
    const r = (final?.frames ?? poseFrames(dims, state.joints, state.clip)).head.r
    const head = final?.points.head ?? world(e.head)
    const fwd = dims.mocap ? Math.max(MOUTH_FWD, faceForward(dims.mocap) + MOUTH_GAP * dims.mocap.k) : MOUTH_FWD
    return toWorld({ x: -r[1]! * MOUTH_DOWN - r[2]! * fwd, y: -r[4]! * MOUTH_DOWN - r[5]! * fwd, z: -r[7]! * MOUTH_DOWN - r[8]! * fwd }, head, state.heading, scale)
  }
  if (point === 'back') {
    const r = poseFrames(dims, state.joints, state.clip).torso.r
    return world({ x: e.chest.x + r[2]! * BACK, y: e.chest.y + r[5]! * BACK, z: e.chest.z + r[8]! * BACK })
  }
  return gripOf(state, scale)
}

/** A prop's grip (world). */
export function gripOf(state: EntityState, scale = 1): V3 {
  const off = gripOffset(state.heading, state.propTilt ?? 0, scale)
  return { x: state.position.x + off.x, y: state.position.y + off.y, z: state.position.z + off.z }
}

function gripOffset(heading: number, tilt: number, scale: number): V3 {
  return toWorld({ x: 0, y: GRIP_UP * Math.cos(tilt), z: GRIP_UP * Math.sin(tilt) }, { x: 0, y: 0, z: 0 }, heading, scale)
}

const HAND = { L: 'handL', R: 'handR' } as const

/** Props held in hands at take time t: each prop inside a hold span rides its holder's palm (in place). */
export function applyDramaHolds(entities: readonly Entity[], states: EntityState[], t: number, take?: BlockingTake, final?: (id: string) => FinalPose | undefined): void {
  const spans = (e: Entity): readonly HoldSpan[] => take?.tracks.find((tr) => tr.entityId === e.id)?.holds ?? e.holds ?? []
  for (const prop of entities) {
    if (prop.heldBy) continue
    const span = spans(prop).find((s) => t >= s.from && t < s.to)
    if (!span) continue
    const st = states.find((s) => s.entityId === prop.id)
    const holder = states.find((s) => s.entityId === span.by)
    const who = entities.find((e) => e.id === span.by)
    if (!st || !holder || !who || !who.assetId.startsWith('person.')) continue
    const palm = final?.(who.id)?.points[HAND[span.hand]] ?? toWorld(poseEffectors(personDims(who.assetId, who.params), holder.joints, holder.clip)[HAND[span.hand]], holder.position, holder.heading, who.transform.scale)
    const sip = take?.tracks.find((tr) => tr.entityId === who.id)?.acting?.reaches?.find((r) => r.sip && r.hand === span.hand && t >= r.from && t <= r.to)
    const tilt = sip ? 0.48 * reachWeight(sip, t) : 0
    if (tilt) st.propTilt = tilt
    const off = gripOffset(holder.heading, tilt, prop.transform.scale)
    st.position = { x: palm.x - off.x, y: palm.y - off.y, z: palm.z - off.z }
    st.heading = holder.heading
    st.speed = 0
  }
}

/** Drop malformed hold spans from a loaded scene (entities' and take tracks'); never throws. */
export function sanitizeDramaHolds(scene: { entities?: unknown; blocking?: unknown }): void {
  const optionalPoint = (p?: V3) => p === undefined || !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
  const ok = (h: unknown): boolean => {
    const s = h as Partial<HoldSpan> | null
    return !!s && typeof s === 'object' && typeof s.by === 'string' && !!s.by && (s.hand === 'L' || s.hand === 'R') && Number.isFinite(s.from) && Number.isFinite(s.to) && optionalPoint(s.source) && optionalPoint(s.destination)
  }
  const fix = (o: { holds?: unknown }): void => {
    if (o.holds === undefined) return
    if (!Array.isArray(o.holds)) delete o.holds
    else o.holds = o.holds.filter(ok)
  }
  for (const e of Array.isArray(scene.entities) ? scene.entities : []) if (e && typeof e === 'object') fix(e as { holds?: unknown })
  for (const take of Array.isArray(scene.blocking) ? scene.blocking : [])
    for (const tr of Array.isArray((take as { tracks?: unknown })?.tracks) ? (take as { tracks: unknown[] }).tracks : []) if (tr && typeof tr === 'object') fix(tr as { holds?: unknown })
}
