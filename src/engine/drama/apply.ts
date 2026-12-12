// Fork addition (2026): the evaluator's acting hook: acting tracks onto entity states (natural-motion); see MODIFICATIONS.md.
/**
 * `applyActing` runs after the evaluator has every entity's base state at t:
 * each performer with an acting track gets its `ActState` (`acting.ts`). A
 * mocap bot playing a clip carries it on the clip (`ClipState.act`, posed by
 * `mocap/act-pose.ts` wherever the clip is posed: FK, floor, renderer); a bot
 * on a travelling gait, or any other person, gets it as joint channels
 * (`actJoints`), as does a bot whose travel leg blends a clip in or out. A
 * bot standing on its gait loop without a clip takes none
 * (its joints would turn it into the keyframe rig).
 *
 * PURE: no DOM / three.js / Electron.
 */

import { GAITS } from '../gaits'
import { personDims, type PersonDims } from '../skeleton'
import { solveArmIK } from '../weapons'
import type { ActState, BlockingTake, EntityState, Scene } from '../types'
import { actingAt } from './acting'

/** An acting state as joint channels (procedural bodies, a bot on a walk). */
export function actJoints(act: ActState): Record<string, number> {
  const out: Record<string, number> = {}
  const put = (k: string, v: number): void => {
    if (v !== 0) out[k] = v
  }
  put('torsoX', act.spine.x)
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
    const ik = solveArmIK(dims, out, side, r.target)
    out = { ...out }
    for (const [k, v] of Object.entries(ik)) out[k] = (out[k] ?? 0) + (v - (out[k] ?? 0)) * r.w
  }
  return out
}

/** Layer every acting track of `take` onto `states` at take time t (in place). */
export function applyActing(scene: Scene, take: BlockingTake | undefined, states: EntityState[], t: number): void {
  const tracks = take?.tracks.filter((tr) => tr.acting) ?? []
  if (tracks.length === 0) return
  const dimsOf = new Map<string, PersonDims>()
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
    dimsOf.set(e.id, dims)
    base.set(e.id, { state: { ...st }, dims, scale: e.transform.scale })
  }
  for (const tr of tracks) {
    const st = states.find((s) => s.entityId === tr.entityId)
    const dims = dimsOf.get(tr.entityId)
    if (!st || !dims) continue
    const self = base.get(tr.entityId)!
    const act = actingAt(tr.acting!, t, { self: self.state, dims, base, scale: self.scale, props })
    if (!act) continue
    // A travel leg blending a clip in or out shows the gait's loop under it: the acting goes in as joints, which both
    // sides of that mix take (the renderer's gait loop and the clip's overlay), so it doesn't pop as the blend ends.
    const blending = !!st.clip && (st.clip.w ?? 1) < 1 && !st.clip.from && GAITS[st.gait].travels
    if (dims.mocap && st.clip && !blending) st.clip = { ...st.clip, act }
    else if (!dims.mocap || GAITS[st.gait].travels) st.joints = reachJoints(dims, addJoints(st.joints, actJoints(act)), act)
  }
}
