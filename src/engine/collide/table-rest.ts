// Fork addition (2026): a seated bot's forearms and hands rest on a table's top (collide/); see MODIFICATIONS.md.
/**
 * `restArm`: a bot's arm turned in the vertical plane by the least angles
 * that take its forearm and hand skin over a slab's area out of the slab,
 * REST_CLEAR off it: first the whole arm about the shoulder, until the skin
 * round the elbow (within ELBOW_NEAR of it) is out, then the forearm about
 * the elbow, until the rest is, then the arm again until all of it is. It goes onto the slab's top when the elbow
 * is over the slab's middle (an arm through a table's top comes up onto it), under its bottom otherwise. Only
 * skin in the slab counts: a hand under a table, or on it, stays where it is. A way given overrides the elbow (see
 * `restWays`). Each turn stops at MAX_TURN, so the arm moves
 * continuously as the slab or the pose moves. The same pose when already
 * clear. The skin is the one the set check samples (`BodyVolumes.armAt`), so
 * the turned arm passes it. A turn is the least that clears: the first clear
 * one in MARCH steps, then halved; with none, the one that leaves the arm least deep. Out of the slab's area its faces
 * close in over BEVEL, so skin coming in from the side is turned out as it comes, not all at once.
 *
 * `restWays`: the way out of the table per stretch of a take, from how the bare arm sits in it at each frame
 * (`slabFrame`): a stretch of frames with the arm in the slab, or reaching (a reach joins the stretches it runs
 * across), goes out the face its ends come in and leave by, and onto the top where it reaches over the table, so
 * the arm meets no switch inside it (a hand at a table's underside, in and out of its bottom face, stays under it).
 * Where the way must change, the arm goes round the table's near edge in between (`roundArm`). A stretch with
 * neither goes by the elbow at its middle.
 *
 * `roundArm`: the arm from one way to the other round the table's near edge, `u` from 0 to 1: rested the way it
 * comes, it draws its hand back behind the near edge (EDGE_BACK), moves it from under the slab to over it there
 * (EDGE_UNDER, EDGE_OVER off it), and brings it in over the top lifted (LIFT) and down onto it (or the same
 * backwards), at one speed eased in and out; the arm never in the slab, and the same pose as `restArm` each way at
 * the ends. With the shoulder over the table there is no edge to go round: it switches at half way.
 *
 * `liftHand`: a hand on a reach over a table (a prop on its top) keeps its
 * palm on the target and turns about it, its fingers up out of the top; the
 * arm reaches the wrist where the turn takes it, the elbow nearest where it was. What the whole turn leaves in the
 * top, up to RAISE (a grip a little too low on its prop), it is raised straight up by, less beyond that, none at
 * twice it. Then the arm swivels about its shoulder–wrist line, the elbow up, until the upper arm and forearm are
 * out of the top, the wrist and hand where they are.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { ActState, V3 } from '../types'
import { localsOf, rechain } from '../mocap/act-pose'
import type { MocapDims, MocapPose } from '../mocap/fk'
import { qmul, qrot, qslerp, qswing, type Quat } from '../mocap/quat'
import { palmOf, reachArm } from '../mocap/reach'
import { BONE_INDEX } from '../mocap/rig'
import type { PoseFrames } from '../skeleton'
import { mocapVolumes } from './body'

/** A table's top as a slab (entity-local: metres, the body's own frame): its top and bottom heights and its area (a convex polygon in x, z). */
export interface RestSlab {
  top: number
  bottom: number
  area: { x: number; z: number }[]
}

/** How far a resting arm stays off the slab (m). */
export const REST_CLEAR = 0.002
/** The skin this near the elbow is the elbow's (m): the forearm's turn can't move it, the arm's does. */
const ELBOW_NEAR = 0.07
/** The most either turn goes (rad). */
const MAX_TURN = 1
/** Steps a turn is first tried in, up to MAX_TURN. */
const MARCH = 16
/** Halvings of a step. */
const STEPS = 12
/** The most a held hand is raised off its target to clear a table's top (m): under the check's palm-to-prop limit. */
const RAISE = 0.015
/** How far behind a table's near edge the hand goes round it (m): the first of these that keeps the hand out of the slab. */
const EDGE_BACK = [0.12, 0.18, 0.24]
/** How far under the bottom and over the top of the slab the palm goes round it (m): a hand hangs from its palm. */
const EDGE_UNDER = 0.06
const EDGE_OVER = 0.15
/** How far over the top the arm is lifted before it comes in onto it, or goes off it (m). */
const LIFT = 0.12
/** How far out of its area the slab's faces close in (m): a skin point coming in from the side meets a slope, not a wall. */
const BEVEL = 0.06
/** The blends between the edge poses checked out of the slab. */
const EDGE_CHECK = [0.25, 0.5, 0.75]

const SIDES = {
  L: { arm: BONE_INDEX.LeftArm, fore: BONE_INDEX.LeftForeArm, hand: BONE_INDEX.LeftHand },
  R: { arm: BONE_INDEX.RightArm, fore: BONE_INDEX.RightForeArm, hand: BONE_INDEX.RightHand }
} as const
/** Bots measure from their pose; the procedural frames are not read. */
const NO_FRAMES = {} as PoseFrames

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const scale = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k })
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z)


/** Whether (x, z) is in a convex polygon (either winding; its edges count). */
function inArea(area: RestSlab['area'], p: V3): boolean {
  let sign = 0
  for (let i = 0; i < area.length; i++) {
    const a = area[i]!
    const b = area[(i + 1) % area.length]!
    const c = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)
    if (Math.abs(c) < 1e-12) continue
    if (sign === 0) sign = Math.sign(c)
    else if (Math.sign(c) !== sign) return false
  }
  return true
}

/** A turn of `a` about the horizontal axis across `dir` (positive takes `dir` toward up); null when `dir` is too near vertical. */
function across(dir: V3): ((a: number) => Quat) | null {
  const ax = { x: -dir.z, z: dir.x }
  const len = Math.hypot(ax.x, ax.z)
  if (len < 0.05 * Math.hypot(dir.x, dir.y, dir.z)) return null
  return (a) => {
    const sn = Math.sin(a / 2) / len
    return [ax.x * sn, 0, ax.z * sn, Math.cos(a / 2)]
  }
}

/**
 * How far the slab's faces have closed in over p, as a share of its height: 0 over its area, up to 1 at BEVEL out
 * of it; undefined beyond (the top comes down to the bottom over it when going over, the bottom up to the top under it).
 */
function closedAt(slab: RestSlab, p: V3, bevel = true): number | undefined {
  if (inArea(slab.area, p)) return 0
  if (!bevel) return undefined
  const q = nearEdge(slab.area, p)
  const d = Math.hypot(p.x - q.x, p.z - q.z)
  return d < BEVEL ? d / BEVEL : undefined
}

/**
 * How far a point is in the slab, from its top when `over` (under its bottom otherwise); ≤ 0, or undefined, when
 * out. Only a point in the slab counts: a hand under a table's top, or on it, is not in it. Without `bevel`, only its area.
 */
function depthOf(slab: RestSlab, over: boolean, p: V3, bevel = true): number | undefined {
  if (over ? p.y <= slab.bottom || p.y >= slab.top + REST_CLEAR : p.y >= slab.top || p.y <= slab.bottom - REST_CLEAR) return undefined
  const c = closedAt(slab, p, bevel)
  if (c === undefined) return undefined
  const h = (slab.top - slab.bottom) * c
  return over ? slab.top - h + REST_CLEAR - p.y : p.y - (slab.bottom + h - REST_CLEAR)
}

/** How far points are in the slab (see `depthOf`): the deepest; −Infinity for none in it. */
function depthIn(slab: RestSlab, over: boolean, pts: V3[], bevel = true): number {
  let worst = -Infinity
  for (const p of pts) {
    const d = depthOf(slab, over, p, bevel)
    if (d !== undefined) worst = Math.max(worst, d)
  }
  return worst
}

/** Whether any point is in the slab (`depthOf` > 0), stopping at the first. */
function anyIn(slab: RestSlab, over: boolean, pts: V3[], bevel = true): boolean {
  for (const p of pts) if ((depthOf(slab, over, p, bevel) ?? 0) > 0) return true
  return false
}

/**
 * The least turn (0 to MAX_TURN) of points about a pivot that takes them out of the slab: the first clear one of
 * MARCH steps, halved down to the edge (a wider turn can swing other skin in, so the widest is not tried first).
 * With no clear turn, the step that leaves them least deep (0 when none is less deep than no turn).
 */
function leastTurn(slab: RestSlab, over: boolean, pts: V3[], pivot: V3, turn: ((a: number) => Quat) | null, bevel = true): number {
  if (!turn || !anyIn(slab, over, pts, bevel)) return 0
  const sense = over ? 1 : -1
  const moved = (a: number): V3[] => {
    const q = turn(sense * a)
    return pts.map((p) => add(pivot, qrot(q, sub(p, pivot))))
  }
  for (let k = 1; k <= MARCH; k++) {
    const a = (k * MAX_TURN) / MARCH
    if (anyIn(slab, over, moved(a), bevel)) continue
    let lo = ((k - 1) * MAX_TURN) / MARCH
    let hi = a
    for (let i = 0; i < STEPS; i++) {
      const mid = (lo + hi) / 2
      if (anyIn(slab, over, moved(mid), bevel)) lo = mid
      else hi = mid
    }
    return hi
  }
  let best = 0
  let least = depthIn(slab, over, pts, bevel)
  for (let k = 1; k <= MARCH; k++) {
    const a = (k * MAX_TURN) / MARCH
    const d = depthIn(slab, over, moved(a), bevel)
    if (d < least) {
      least = d
      best = a
    }
  }
  return best
}

/** An arm's skin, as the set check samples it. */
function armSkin(m: MocapDims, pose: MocapPose, side: 'L' | 'R'): V3[] {
  return mocapVolumes(m)
    .armAt(NO_FRAMES, pose)
    .filter((a) => a.side === side)
    .map((a) => a.p)
}

/** The arm turned out of the slab (see the file header); `w` scales both turns; `way` (onto the top) overrides the elbow. */
export function restArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, w = 1, way?: boolean): MocapPose {
  if (w <= 0 || slab.area.length < 3) return pose
  const s = SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const W = pose.P[s.hand]!
  const skin = armSkin(m, pose, side)
  const over = way ?? E.y >= (slab.top + slab.bottom) / 2
  const sense = over ? 1 : -1
  if (!anyIn(slab, over, skin)) return pose
  const elbow = skin.filter((p) => Math.hypot(p.x - E.x, p.y - E.y, p.z - E.z) < ELBOW_NEAR)
  const rest = skin.filter((p) => Math.hypot(p.x - E.x, p.y - E.y, p.z - E.z) >= ELBOW_NEAR)
  const least = (pts: V3[], pivot: V3, turn: ((a: number) => Quat) | null): number => leastTurn(slab, over, pts, pivot, turn)
  // The arm about the shoulder, until the elbow's skin is out; the forearm about the (moved) elbow, until the
  // rest is; the arm again, until all of it is (the forearm's turn takes the skin behind the elbow down).
  const armTurn = across(sub(E, S))
  const a1 = least(elbow, S, armTurn)
  const QA1: Quat = a1 > 0 ? armTurn!(sense * a1) : [0, 0, 0, 1]
  const turned = (q: Quat, pivot: V3) => (p: V3): V3 => add(pivot, qrot(q, sub(p, pivot)))
  const A1 = turned(QA1, S)
  const E1 = A1(E)
  const foreTurn = across(sub(A1(W), E1))
  const b = least(rest.map(A1), E1, foreTurn)
  const QB: Quat = b > 0 ? foreTurn!(sense * b) : [0, 0, 0, 1]
  const B = turned(QB, E1)
  const a2 = least(skin.map((p) => B(A1(p))), S, armTurn)
  if (a1 === 0 && b === 0 && a2 === 0) return pose
  const k = Math.min(1, w)
  const QA = (a: number): Quat => (a > 0 ? armTurn!(sense * a * k) : [0, 0, 0, 1])
  const QBk: Quat = b > 0 ? foreTurn!(sense * b * k) : [0, 0, 0, 1]
  const G = [...pose.G]
  G[s.arm] = qmul(QA(a1 + a2), pose.G[s.arm]!)
  G[s.fore] = qmul(QA(a2), qmul(QBk, qmul(QA(a1), pose.G[s.fore]!)))
  G[s.hand] = qmul(QA(a2), qmul(QBk, qmul(QA(a1), pose.G[s.hand]!)))
  return rechain(m, pose, localsOf(m, { P: pose.P, G }))
}

/** The elbow for the wrist at W: on the circle the two bones allow, nearest the elbow E it was. */
function elbowNear(S: V3, W: V3, L1: number, L2: number, E: V3): V3 {
  const D = sub(W, S)
  const d = len(D)
  if (d < 1e-9) return E
  const u = scale(D, 1 / d)
  const dc = Math.min((L1 + L2) * 0.999, Math.max(Math.abs(L1 - L2) + 1e-4, d))
  const cos = Math.min(1, Math.max(-1, (L1 * L1 + dc * dc - L2 * L2) / (2 * L1 * dc)))
  const off = sub(E, S)
  let v = sub(off, scale(u, dot(off, u)))
  if (len(v) < 1e-9) v = Math.abs(u.y) < 0.9 ? { x: -u.z, y: 0, z: u.x } : { x: 1, y: 0, z: 0 }
  return add(S, add(scale(u, L1 * cos), scale(v, (L1 * Math.sqrt(1 - cos * cos)) / len(v))))
}

/**
 * A reaching hand's fingers turned up out of the slab about its palm, the hand raised by what is still in it (up to
 * RAISE), and its arm swivelled about its shoulder and wrist, the elbow up, until the arm is out of it (see the file
 * header); `w` scales each.
 */
export function liftHand(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, w = 1): MocapPose {
  if (w <= 0 || slab.area.length < 3) return pose
  const palm = palmOf(m, pose, side)
  if (palm.y < (slab.top + slab.bottom) / 2) return pose
  const turned = turnHand(m, pose, side, slab, palm, w)
  // The raise is what the whole turn leaves in the top, by the weight: a hand the turn clears is never raised.
  const left = raiseBy(m, w >= 1 ? turned : turnHand(m, pose, side, slab, palm, 1), side, slab) * Math.min(1, w)
  return swivelUp(m, left > 0 ? raiseHand(m, turned, side, left) : turned, side, slab, w)
}

/** The arm turned about its shoulder–wrist line by the least angle that takes its upper arm and forearm out of the top, the elbow going up; the wrist and the hand stay. */
function swivelUp(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, w: number): MocapPose {
  const s = SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const W = pose.P[s.hand]!
  const skin = mocapVolumes(m)
    .armAt(NO_FRAMES, pose)
    .filter((a) => a.side === side && a.part !== 'hand')
    .map((a) => a.p)
  if (!anyIn(slab, true, skin)) return pose
  const l = len(sub(W, S))
  if (l < 1e-6) return pose
  const u = scale(sub(W, S), 1 / l)
  const e = sub(E, S)
  // The sense that takes the elbow up: its speed u × (E − S) for a positive turn.
  const sense = u.z * e.x - u.x * e.z >= 0 ? 1 : -1
  const turn = (a: number): Quat => {
    const sn = Math.sin((sense * a) / 2)
    return [u.x * sn, u.y * sn, u.z * sn, Math.cos((sense * a) / 2)]
  }
  const a = leastTurn(slab, true, skin, S, turn) * Math.min(1, w)
  if (a === 0) return pose
  const q = turn(a)
  const G = [...pose.G]
  G[s.arm] = qmul(q, pose.G[s.arm]!)
  G[s.fore] = qmul(q, pose.G[s.fore]!)
  return rechain(m, pose, localsOf(m, { P: pose.P, G }))
}

/** The hand's fingers turned up out of the slab about its palm (`liftHand`). */
function turnHand(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, palm: V3, w: number): MocapPose {
  const hand = mocapVolumes(m)
    .armAt(NO_FRAMES, pose)
    .filter((a) => a.side === side && a.part === 'hand')
    .map((a) => a.p)
  let deep: V3 | undefined
  for (const p of hand) if (inArea(slab.area, p) && p.y < slab.top + REST_CLEAR && p.y > slab.bottom && (!deep || p.y < deep.y)) deep = p
  if (!deep) return pose
  const turn = across(sub(deep, palm))
  // Its area alone: a palm held on a target can't take the hand down a slope round the edge.
  let a = leastTurn(slab, true, hand, palm, turn, false) * Math.min(1, w)
  if (a === 0) return pose
  const s = SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const W = pose.P[s.hand]!
  const L1 = len(sub(E, S))
  const L2 = len(sub(W, E))
  const wrist = (x: number): V3 => add(palm, qrot(turn!(x), sub(W, palm)))
  // A straight arm can't take its wrist further out: the turn stops where the arm still reaches it, so the palm stays.
  const far = (x: number): boolean => len(sub(wrist(x), S)) > (L1 + L2) * 0.999
  if (far(a)) {
    let lo = 0
    for (let i = 0; i < STEPS; i++) {
      const mid = (lo + a) / 2
      if (far(mid)) a = mid
      else lo = mid
    }
    a = lo
    if (a === 0) return pose
  }
  return wristTo(m, pose, side, wrist(a), turn!(a))
}

/** The arm with its wrist at W2 and its hand turned by q (world), the elbow nearest where it was. */
function wristTo(m: MocapDims, pose: MocapPose, side: 'L' | 'R', W2: V3, q: Quat): MocapPose {
  const s = SIDES[side]
  const S = pose.P[s.arm]!
  const E = pose.P[s.fore]!
  const W = pose.P[s.hand]!
  const E2 = elbowNear(S, W2, len(sub(E, S)), len(sub(W, E)), E)
  const q1 = qswing(sub(E, S), sub(E2, S))
  const q2 = qswing(qrot(q1, sub(W, E)), sub(W2, E2))
  const G = [...pose.G]
  G[s.arm] = qmul(q1, pose.G[s.arm]!)
  G[s.fore] = qmul(q2, qmul(q1, pose.G[s.fore]!))
  G[s.hand] = qmul(q, pose.G[s.hand]!)
  return rechain(m, pose, localsOf(m, { P: pose.P, G }))
}

/**
 * How far to raise a hand to take it out of the top: all of what is in it, up to RAISE (a grip a little too low on its
 * prop), then less, to none at twice that (a hand well into the top is left as the turn leaves it).
 */
function raiseBy(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab): number {
  const hand = mocapVolumes(m)
    .armAt(NO_FRAMES, pose)
    .filter((a) => a.side === side && a.part === 'hand')
    .map((a) => a.p)
  const d = depthIn(slab, true, hand, false)
  return d > 0 ? Math.max(0, Math.min(d, 2 * RAISE - d)) : 0
}

/** The hand raised `dy`, as it is. */
function raiseHand(m: MocapDims, pose: MocapPose, side: 'L' | 'R', dy: number): MocapPose {
  const W = pose.P[SIDES[side].hand]!
  return wristTo(m, pose, side, { x: W.x, y: W.y + dy, z: W.z }, [0, 0, 0, 1])
}

/** The arm a weight `k` of the way from pose `a` to pose `b`, each bone's rotation under its parent turned. */
function blendArm(m: MocapDims, a: MocapPose, b: MocapPose, k: number): MocapPose {
  if (k <= 0) return a
  if (k >= 1) return b
  const la = localsOf(m, a)
  const lb = localsOf(m, b)
  return rechain(m, a, la.map((q, i) => qslerp(q, lb[i]!, k)))
}

/** The point of a polygon's edge nearest p (x, z). */
function nearEdge(area: RestSlab['area'], p: V3): { x: number; z: number } {
  let best = area[0]!
  let bd = Infinity
  for (let i = 0; i < area.length; i++) {
    const a = area[i]!
    const b = area[(i + 1) % area.length]!
    const ex = b.x - a.x
    const ez = b.z - a.z
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.z - a.z) * ez) / (ex * ex + ez * ez || 1)))
    const q = { x: a.x + ex * t, z: a.z + ez * t }
    const dd = (p.x - q.x) ** 2 + (p.z - q.z) ** 2
    if (dd < bd) {
      bd = dd
      best = q
    }
  }
  return best
}

/** The arm with its hand behind the slab's near edge, under it and over it; none when the shoulder is over the slab, or with the hand in it on the way. */
function edgePoses(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab): { under: MocapPose; over: MocapPose } | undefined {
  const S = pose.P[SIDES[side].arm]!
  if (inArea(slab.area, S)) return undefined
  const N = nearEdge(slab.area, S)
  const l = Math.hypot(S.x - N.x, S.z - N.z) || 1
  for (const back of EDGE_BACK) {
    const x = N.x + ((S.x - N.x) / l) * back
    const z = N.z + ((S.z - N.z) / l) * back
    const under = reachArm(m, pose, side, { x, y: slab.bottom - EDGE_UNDER, z }, 1)
    const over = reachArm(m, pose, side, { x, y: slab.top + EDGE_OVER, z }, 1)
    // Each clear of the slab the way its rest takes it, and the hand out of the table's area between them.
    const skin = (p: MocapPose): V3[] => armSkin(m, p, side)
    if (anyIn(slab, false, skin(under)) || anyIn(slab, true, skin(over))) continue
    if (EDGE_CHECK.every((k) => !anyIn(slab, true, skin(blendArm(m, under, over, k)), false))) return { under, over }
  }
  return undefined
}

const ease = (x: number): number => x * x * (3 - 2 * x)

/** The arm `u` of the way round the near edge from way `from` to the other (see the file header); `w` scales it. */
export function roundArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, from: boolean, u: number, w = 1): MocapPose {
  if (w <= 0 || slab.area.length < 3) return pose
  // The way back is the way there backwards.
  const x = Math.min(1, Math.max(0, from ? 1 - u : u))
  const edge = edgePoses(m, pose, side, slab)
  if (!edge) return blendArm(m, pose, restArm(m, pose, side, slab, 1, x >= 0.5), w)
  // Up from under the table: rested under it, back behind its edge under it, up there, over the top lifted
  // (so the hand comes onto it from over it), down onto it. Each blend between poses out of the slab; on the
  // table's side of the edge, the arm kept out of it the way it is.
  const legs: [MocapPose, MocapPose, boolean | undefined][] = [
    [restArm(m, pose, side, slab, 1, false), edge.under, false],
    [edge.under, edge.over, undefined],
    [edge.over, restArm(m, pose, side, { ...slab, top: slab.top + LIFT }, 1, true), true],
    [restArm(m, pose, side, { ...slab, top: slab.top + LIFT }, 1, true), restArm(m, pose, side, slab, 1, true), true]
  ]
  // Each leg for as long as its palm goes, the whole eased in and out: the hand at one speed.
  const lens = legs.map(([a, b]) => Math.max(1e-6, len(sub(palmOf(m, b, side), palmOf(m, a, side)))))
  let d = ease(x) * lens.reduce((t, l) => t + l, 0)
  let at = 0
  while (at < legs.length - 1 && d > lens[at]!) d -= lens[at++]!
  const [a, b, way] = legs[at]!
  const k = Math.min(1, d / lens[at]!)
  const full = way === undefined ? blendArm(m, a, b, k) : restArm(m, blendArm(m, a, b, k), side, slab, 1, way)
  return blendArm(m, pose, full, w)
}

/** The arm rested the way an act's rest plans for it (`restArm`, or `roundArm` while it goes round the edge); `w` scales it. */
export function restSide(m: MocapDims, pose: MocapPose, side: 'L' | 'R', rest: NonNullable<ActState['rest']>, w = 1): MocapPose {
  const u = rest.round?.[side]
  return u === undefined ? restArm(m, pose, side, rest, w, rest.over?.[side]) : roundArm(m, pose, side, rest, rest.over?.[side] ?? true, u, w)
}

/**
 * How a bare arm sits in the slab: in it, its deepest skin under the top (`up`) and over the bottom (`down`), and the
 * elbow rule; on a reach, `reach`, and `onTop` when its target is over the slab.
 */
export interface SlabFrame {
  in: boolean
  up: number
  down: number
  over: boolean
  reach?: boolean
  onTop?: boolean
}

/** The arm's `SlabFrame` in a pose, reaching `target` if given (see `restWays`). */
export function slabFrame(m: MocapDims, pose: MocapPose, side: 'L' | 'R', slab: RestSlab, target?: V3): SlabFrame {
  const reach = target ? { reach: true, onTop: slab.area.length >= 3 && inArea(slab.area, target) && target.y >= (slab.top + slab.bottom) / 2 } : {}
  const over = pose.P[SIDES[side].fore]!.y >= (slab.top + slab.bottom) / 2
  // In it where the rest would turn it either way; how far from the top, and from the bottom, the deepest skin is.
  const skin = slab.area.length >= 3 ? armSkin(m, pose, side) : []
  const up = Math.max(0, depthIn(slab, true, skin))
  const down = Math.max(0, depthIn(slab, false, skin))
  return up > 0 || down > 0 ? { in: true, up, down, over, ...reach } : { in: false, up: 0, down: 0, over, ...reach }
}

/** A time to the µs, out from the frame it bounds (a stretch keeps its first and last frames). */
const early = (t: number): number => Math.floor(t * 1e6 + 1e-6) / 1e6
const late = (t: number): number => Math.ceil(t * 1e6 - 1e-6) / 1e6

/** A planned way out: `over` onto the top; with `flip`, round the near edge from `over` to the other way. */
export interface RestWay {
  from: number
  to: number
  over: boolean
  flip?: true
}

/**
 * The ways out per stretch (see the file header) of frames `fps` apart from the shot's 0: each stretch from half a
 * frame before its first to half a frame after its last, within the shot. Between two frames that must go different
 * ways, the arm goes round the edge over the frames between them.
 */
export function restWays(frames: SlabFrame[], fps: number): RestWay[] {
  const out: RestWay[] = []
  const n = frames.length - 1
  const at = (f: number, end: boolean): number => (end ? late : early)(Math.min(n, Math.max(0, f)) / fps)
  const face = (f: SlabFrame): boolean => (f.up !== f.down ? f.up < f.down : f.over)
  const held = (f: SlabFrame): boolean => f.in || !!f.reach
  for (let a = 0; a <= n; a++) {
    if (!held(frames[a]!)) continue
    let b = a
    while (b < n && held(frames[b + 1]!)) b++
    const must: [number, boolean][] = []
    if (a > 0 && frames[a]!.in) must.push([a, face(frames[a]!)])
    for (let f = a; f <= b; f++) if (frames[f]!.onTop) must.push([f, true])
    if (b < n && frames[b]!.in) must.push([b, face(frames[b]!)])
    if (!must.length) must.push([a, frames[(a + b) >> 1]!.over])
    let from = a - 0.5
    let [last, way] = must[0]!
    for (const [f, w] of must) {
      if (w === way) {
        last = Math.max(last, f)
        continue
      }
      out.push({ from: at(from, false), to: at(last + 0.5, true), over: way })
      if (f - last > 1) out.push({ from: at(last + 0.5, false), to: at(f - 0.5, true), over: way, flip: true })
      from = f - 0.5
      last = f
      way = w
    }
    out.push({ from: at(from, false), to: at(b + 0.5, true), over: way })
    a = b
  }
  return out
}
