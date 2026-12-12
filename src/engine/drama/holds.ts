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

/** A reach target on a person (world), off its base state. */
export function reachPoint(state: EntityState, dims: PersonDims, point: ReachPoint, scale = 1): V3 {
  const e = poseEffectors(dims, state.joints, state.clip)
  const world = (v: V3): V3 => toWorld(v, state.position, state.heading, scale)
  if (point === 'shoulderL' || point === 'shoulderR') {
    const s = world(e[point])
    return { ...s, y: s.y + SHOULDER_TOP * scale }
  }
  if (point === 'handL' || point === 'handR') return world(e[point])
  if (point === 'mouth') {
    // In front of the mouth: under the head's centre, a little forward (a cup or a bite comes here).
    const r = poseFrames(dims, state.joints, state.clip).head.r
    return world({ x: e.head.x - r[1]! * MOUTH_DOWN - r[2]! * MOUTH_FWD, y: e.head.y - r[4]! * MOUTH_DOWN - r[5]! * MOUTH_FWD, z: e.head.z - r[7]! * MOUTH_DOWN - r[8]! * MOUTH_FWD })
  }
  if (point === 'back') {
    const r = poseFrames(dims, state.joints, state.clip).torso.r
    return world({ x: e.chest.x + r[2]! * BACK, y: e.chest.y + r[5]! * BACK, z: e.chest.z + r[8]! * BACK })
  }
  return gripOf(state, scale)
}

/** A prop's grip (world). */
export function gripOf(state: EntityState, scale = 1): V3 {
  return { x: state.position.x, y: state.position.y + GRIP_UP * scale, z: state.position.z }
}

const HAND = { L: 'handL', R: 'handR' } as const

/** Props held in hands at take time t: each prop inside a hold span rides its holder's palm (in place). */
export function applyDramaHolds(entities: readonly Entity[], states: EntityState[], t: number, take?: BlockingTake): void {
  const spans = (e: Entity): readonly HoldSpan[] => take?.tracks.find((tr) => tr.entityId === e.id)?.holds ?? e.holds ?? []
  for (const prop of entities) {
    if (prop.heldBy) continue
    const span = spans(prop).find((s) => t >= s.from && t <= s.to)
    if (!span) continue
    const st = states.find((s) => s.entityId === prop.id)
    const holder = states.find((s) => s.entityId === span.by)
    const who = entities.find((e) => e.id === span.by)
    if (!st || !holder || !who || !who.assetId.startsWith('person.')) continue
    const palm = toWorld(poseEffectors(personDims(who.assetId, who.params), holder.joints, holder.clip)[HAND[span.hand]], holder.position, holder.heading, who.transform.scale)
    st.position = { x: palm.x, y: palm.y - GRIP_UP * prop.transform.scale, z: palm.z }
    st.heading = holder.heading
    st.speed = 0
  }
}

/** Drop malformed hold spans from a loaded scene (entities' and take tracks'); never throws. */
export function sanitizeDramaHolds(scene: { entities?: unknown; blocking?: unknown }): void {
  const ok = (h: unknown): boolean => {
    const s = h as Partial<HoldSpan> | null
    return !!s && typeof s === 'object' && typeof s.by === 'string' && !!s.by && (s.hand === 'L' || s.hand === 'R') && Number.isFinite(s.from) && Number.isFinite(s.to)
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
