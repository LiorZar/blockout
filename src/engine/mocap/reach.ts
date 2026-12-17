// Fork addition (2026): a bot's arm reaching a point, two-bone IK on its pose (natural-motion touch); see MODIFICATIONS.md.
/**
 * `reachArm` puts a bot's palm (the effector `effectorsOf` gives) on a
 * target, entity-local, by turning the upper arm and the forearm in closed
 * form: the elbow sits on the circle the two bone lengths allow, on the side
 * of a pole down, out and a little back; the hand keeps its rotation under
 * the forearm. Each arm bone turns from its own rotation toward the full
 * reach's by its weight (the upper arm by the elbow's), so the reach starts
 * and ends smoothly and lands exactly at full weight. A target out of reach straightens the arm toward it and the
 * report says by how much it falls short. The weight `w` moves the palm's
 * target from where it was toward the point; `we` (ahead of w as a reach
 * comes in) does the same for the elbow, so the elbow leads.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { V3 } from '../types'
import { localsOf, rechain } from './act-pose'
import type { MocapDims, MocapPose } from './fk'
import { qmul, qrot, qslerp, qswing, vadd, vdot, vlen, vscale, vsub, type Quat } from './quat'
import { BONE_INDEX } from './rig'
import { clearBotArm } from '../collide/clear-arm'

const I = BONE_INDEX
const SIDES = {
  L: { arm: I.LeftArm, fore: I.LeftForeArm, hand: I.LeftHand, wrist: 'wristL', out: -1 },
  R: { arm: I.RightArm, fore: I.RightForeArm, hand: I.RightHand, wrist: 'wristR', out: 1 }
} as const

/** A posed bot's palm (entity-local): the wrist frame's palm point, as `effectorsOf` has it. */
export function palmOf(m: MocapDims, pose: MocapPose, side: 'L' | 'R'): V3 {
  const s = SIDES[side]
  const off = vscale(vadd(vsub(m.rig.origin[s.wrist], m.rig.rest[s.hand]!), m.rig.palm[side]), m.k)
  return vadd(pose.P[s.hand]!, qrot(pose.G[s.hand]!, off))
}

const unit = (v: V3): V3 => vscale(v, 1 / (vlen(v) || 1))

/** Where the elbow goes for the palm at T: on the bones' circle, toward the pole. */
function elbowFor(S: V3, T: V3, L1: number, L2: number, out: number): { E: V3; short: number } {
  const D = vsub(T, S)
  const d = vlen(D)
  const max = (L1 + L2) * 0.999
  const min = Math.abs(L1 - L2) + 1e-4
  const dc = Math.min(max, Math.max(min, d))
  const u = d > 1e-9 ? vscale(D, 1 / d) : { x: 0, y: -1, z: 0 }
  const pole = unit({ x: 0.6 * out, y: -1, z: 0.25 })
  let v = vsub(pole, vscale(u, vdot(pole, u)))
  if (vlen(v) < 1e-6) v = unit(vsub({ x: 0, y: 0, z: 1 }, vscale(u, u.z)))
  v = unit(v)
  const cosA = Math.min(1, Math.max(-1, (L1 * L1 + dc * dc - L2 * L2) / (2 * L1 * dc)))
  const a = Math.acos(cosA)
  return { E: vadd(S, vadd(vscale(u, L1 * Math.cos(a)), vscale(v, L1 * Math.sin(a)))), short: Math.max(0, d - (L1 + L2)) }
}

/**
 * The arm reaching `target` at weight w (elbow weight `we`, default w), and how far the full target is out of reach (m).
 * `clear` (collide/): the arm then swings out of the chest, waist and head (`clearBotArm`); false gives the plain IK.
 */
export function reachArmReport(m: MocapDims, pose: MocapPose, side: 'L' | 'R', target: V3, w: number, we = w, clear = true): { pose: MocapPose; shortfall: number } {
  const s = SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const H = palmOf(m, pose, side)
  const L1 = vlen(vsub(E, S))
  const L2 = vlen(vsub(H, E))
  const shortfall = elbowFor(S, target, L1, L2, s.out).short
  if (!(w > 0) && !(we > 0)) return { pose, shortfall }
  // The full reach: the elbow on the bones' circle toward the pole, the forearm aiming the palm at the target.
  const Ef = elbowFor(S, target, L1, L2, s.out).E
  const q1 = qswing(vsub(E, S), vsub(Ef, S))
  const palm1 = vadd(S, qrot(q1, vsub(H, S)))
  const q2 = qswing(vsub(palm1, Ef), vsub(target, Ef))
  const G: Quat[] = [...pose.G]
  G[s.arm] = qmul(q1, pose.G[s.arm]!)
  G[s.fore] = qmul(q2, qmul(q1, pose.G[s.fore]!))
  G[s.hand] = qmul(q2, qmul(q1, pose.G[s.hand]!))
  // Each bone turns from its own rotation toward the full reach's by its weight (the upper arm by the elbow's, ahead):
  // none at 0, the whole reach at 1, so a reach starts and ends without a snap.
  const from = localsOf(m, pose)
  const to = localsOf(m, { P: pose.P, G })
  const local = [...from]
  local[s.arm] = qslerp(from[s.arm]!, to[s.arm]!, Math.min(1, Math.max(0, we)))
  local[s.fore] = qslerp(from[s.fore]!, to[s.fore]!, Math.min(1, Math.max(0, w)))
  const reached = rechain(m, pose, local)
  return { pose: clear ? clearBotArm(m, reached, side) : reached, shortfall }
}

/** The arm reaching `target` (entity-local) at weight w; see `reachArmReport`. */
export function reachArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R', target: V3, w: number, we = w): MocapPose {
  return reachArmReport(m, pose, side, target, w, we).pose
}
