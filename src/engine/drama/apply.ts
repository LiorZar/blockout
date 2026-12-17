// Fork addition (2026): the evaluator's acting hook: acting tracks onto entity states (natural-motion); see MODIFICATIONS.md.
// Freeze posture and gaze before solving reaches. Loaded bots keep acting
// over gait blends, procedural bodies use joint channels and analytic IK.

import { GAITS } from '../gaits'
import { smoothstep } from '../easing'
import { personDims, poseEffectors, toWorld, type PersonDims } from '../skeleton'
import { solveArmIK } from '../weapons'
import { clearArm, targetOutOfBody } from '../collide/clear-arm'
import type { ActState, BlockingTake, EntityState, Scene, V3 } from '../types'
import { actingAt, reachesInto, zeroAct, type LookMemo } from './acting'
import { GRIP_UP } from './holds'

/** An acting state as joint channels (procedural bodies, a bot on a walk). */
export function actJoints(act: ActState): Record<string, number> {
  const out: Record<string, number> = {}
  const put = (k: string, v: number): void => {
    if (v !== 0) out[k] = v
  }
  put('torsoX', act.spine.x + (act.lean ?? 0))
  put('torsoY', act.spine.y)
  put('torsoZ', act.spine.z)
  put('headX', act.neck.x + act.head.x)
  put('headY', act.neck.y + act.head.y)
  put('headZ', act.neck.z + act.head.z)
  put('shoulderLZ', act.shoulders.L)
  put('shoulderRZ', act.shoulders.R)
  return out
}

function addJoints(a: Record<string, number> | undefined, b: Record<string, number>): Record<string, number> {
  const out = { ...(a ?? {}) }
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v
  return out
}

/** A body posed by joint channels reaching: each arm's channels turned toward the arm IK's by the reach's weight. */
function reachJoints(dims: PersonDims, joints: Record<string, number>, act: ActState): Record<string, number> {
  let out = joints
  for (const side of ['L', 'R'] as const) {
    const r = act.reach?.[side]
    if (!r || !(r.w > 0)) continue
    // Fork (collide/): a target inside the body moves out first; the blended arm then swings clear of it.
    const ik = solveArmIK(dims, out, side, targetOutOfBody(dims, out, r.target).target)
    out = { ...out }
    for (const [k, v] of Object.entries(ik)) out[k] = (out[k] ?? 0) + (v - (out[k] ?? 0)) * r.w
    out = clearArm(dims, out, side)
  }
  return out
}

/** Camera-free body and held-prop predictions, also used at a look cue's time. */
export function gazeContext(scene: Scene, take: BlockingTake | undefined, states: EntityState[], t: number) {
  const base = new Map<string, { state: EntityState; dims: PersonDims; scale?: number }>()
  const props = new Map<string, { state: EntityState; scale?: number }>()
  for (const st of states) {
    const e = scene.entities.find((x) => x.id === st.entityId)
    if (!e) continue
    if (!e.assetId.startsWith('person.')) {
      props.set(e.id, { state: { ...st }, scale: e.transform.scale })
      continue
    }
    const dims = personDims(e.assetId, e.params)
    base.set(e.id, { state: { ...st }, dims, scale: e.transform.scale })
  }
  // A look at a held prop uses a preliminary wrist, independent of this frame's look.
  const freeProps = new Map(props)
  for (const tr of take?.tracks ?? []) {
    const h = tr.holds?.find((x) => t >= x.from && t < x.to)
    const prop = props.get(tr.entityId)
    const holder = h && base.get(h.by)
    if (!h || !prop || !holder) continue
    const { state, dims, scale } = holder
    const chest = poseEffectors(dims, state.joints, state.clip).chest
    const rest = { x: (h.hand === 'L' ? -1 : 1) * dims.shoulderX, y: chest.y - 0.13, z: chest.z - 0.33 }
    const prediction = zeroAct()
    const acting = take!.tracks.find(track => track.entityId === h.by)?.acting
    if (acting) reachesInto(acting, t, { self: state, dims, base, scale, props: freeProps }, prediction)
    const reach = prediction.reach?.[h.hand]
    const blend = (k: keyof V3) => rest[k] + ((reach?.target ?? rest)[k] - rest[k]) * (reach?.w ?? 0)
    const palm = toWorld({ x: blend('x'), y: blend('y'), z: blend('z') }, state.position, state.heading, scale ?? 1)
    // At full reach this is the independent source/destination grip, so the
    // gaze target remains continuous when the prop changes owner.
    props.set(tr.entityId, { ...prop, state: { ...prop.state, position: { ...palm, y: palm.y - GRIP_UP * (prop.scale ?? 1) } } })
  }
  return { base, props }
}

/** Layer every acting track of `take` onto `states` at take time t (in place). */
export function applyActing(scene: Scene, take: BlockingTake | undefined, states: EntityState[], t: number, stateAt?: (entityId: string, t: number) => EntityState | undefined, lookStarts?: Map<string, LookMemo>): void {
  const tracks = take?.tracks.filter((tr) => tr.acting) ?? []
  if (tracks.length === 0) return
  const { base, props } = gazeContext(scene, take, states, t)
  // First freeze the acted bodies. Neither the pose of a recipient nor the
  // gaze target may depend on which performer's arm happens to solve first.
  const targets = new Map(base)
  const acts = new Map<string, ActState>()
  for (const tr of tracks) {
    const self = base.get(tr.entityId)
    if (!self) continue
    const { state, dims, scale } = self
    let memo = lookStarts?.get(tr.entityId)
    if (lookStarts && !memo) lookStarts.set(tr.entityId, (memo = new WeakMap()))
    const act = actingAt({ ...tr.acting!, reaches: undefined }, t, { self: state, dims, base, scale, props, stateAt, lookStarts: memo })
    if (!act) continue
    acts.set(tr.entityId, act)
    const posed = { ...state }
    apply(posed, dims, { ...act })
    targets.set(tr.entityId, { ...self, state: posed })
  }
  for (const tr of tracks) {
    const st = states.find((s) => s.entityId === tr.entityId)
    const self = base.get(tr.entityId)
    if (!st || !self) continue
    if (take?.performanceStart !== undefined) st.dramaMotion = true
    const { state, dims, scale } = self
    const act = acts.get(tr.entityId) ?? zeroAct()
    const reaches = reachesInto(tr.acting!, t, { self: state, dims, base: targets, scale, props }, act)
    let loaded = false
    for (const prop of take!.tracks) for (const h of prop.holds ?? []) {
      if (h.by === tr.entityId && take?.performanceStart !== undefined) {
        const grip = smoothstep((t - h.from + 0.16) / 0.16) * smoothstep((h.to + 0.16 - t) / 0.16)
        if (grip > 0) (act.grip ??= {})[h.hand] = Math.max(act.grip?.[h.hand] ?? 0, grip * 0.9)
      }
      if (h.by !== tr.entityId || t < h.from || t >= h.to || !h.source) continue
      loaded = true
      const hand = h.hand
      const r = act.reach?.[hand]
      const w = r?.w ?? 0
      const chest = poseEffectors(dims, state.joints, state.clip).chest
      const rest = { x: (hand === 'L' ? -1 : 1) * dims.shoulderX, y: chest.y - 0.13, z: chest.z - 0.33 }
      const target = r?.target ?? rest
      const blend = (k: keyof V3) => rest[k] + (target[k] - rest[k]) * w
      ;(act.reach ??= {})[hand] = { target: { x: blend('x'), y: blend('y'), z: blend('z') }, w: 1, we: 1 }
    }
    if (reaches || loaded || acts.has(tr.entityId) || (dims.mocap && GAITS[st.gait].travels && (!st.clip || (st.clip.w ?? 1) < 1))) apply(st, dims, act)
  }
}

function apply(st: EntityState, dims: PersonDims, act: ActState): void {
  const blending = !!st.clip && (st.clip.w ?? 1) < 1 && !st.clip.from && GAITS[st.gait].travels
  if (dims.mocap && st.clip && !blending) st.clip = { ...st.clip, act }
  else if (dims.mocap) st.acting = act
  else st.joints = reachJoints(dims, addJoints(st.joints, actJoints(act)), act)
}
