// Fork addition (2026): a seated bot's forearms rest on a table's top (collide/); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mocapVolumes } from '@engine/collide/body'
import { boxTris, triMesh } from '@engine/collide/mesh'
import type { CollisionSet } from '@engine/collide/set'
import { REST_CLEAR, liftHand, restArm, restWays, roundArm, slabFrame, type RestSlab, type SlabFrame } from '@engine/collide/table-rest'
import { actingAt, sanitizeActing, zeroAct } from '@engine/drama/acting'
import { shotWindow } from '@engine/drama/shot-window'
import { sliceTake, solveDrama } from '@engine/drama/solve'
import { ShotEvaluator } from '@engine/evaluate'
import { actPose } from '@engine/mocap/act-pose'
import { clearMocapClips } from '@engine/mocap/clip'
import { jointLocals, mocapPose, type MocapDims, type MocapPose } from '@engine/mocap/fk'
import { palmOf, reachArmReport } from '@engine/mocap/reach'
import { BONE_INDEX } from '@engine/mocap/rig'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity } from '@engine/schema'
import { personDims } from '@engine/skeleton'
import type { ActingTrack, EntityState, V3 } from '@engine/types'
import { MALE, registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapBodies()
  clearMocapClips()
})

const I = BONE_INDEX
const m = (): MocapDims => personDims(MALE).mocap!
/** The right palm reached forward and down, in front of the body (the body faces −Z). */
const reaching = (): MocapPose => reachArmReport(m(), mocapPose(m(), jointLocals({})), 'R', { x: 0.2, y: 0.9, z: -0.45 }, 1).pose
const arm = (pose: MocapPose, side: 'L' | 'R'): V3[] => mocapVolumes(m()).armAt({} as never, pose).filter((a) => a.side === side).map((a) => a.p)
const handSkin = (pose: MocapPose, side: 'L' | 'R'): V3[] => mocapVolumes(m()).armAt({} as never, pose).filter((a) => a.side === side && a.part === 'hand').map((a) => a.p)
const inside = (area: RestSlab['area'], p: V3): boolean => {
  const xs = area.map((q) => q.x)
  const zs = area.map((q) => q.z)
  return p.x >= Math.min(...xs) && p.x <= Math.max(...xs) && p.z >= Math.min(...zs) && p.z <= Math.max(...zs)
}
const rect = (x0: number, z0: number, x1: number, z1: number): RestSlab['area'] => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }]
const d = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const angle = (a: V3, b: V3): number => {
  const la = Math.hypot(a.x, a.y, a.z)
  const lb = Math.hypot(b.x, b.y, b.z)
  return Math.acos(Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb)))
}
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })

/** A slab whose top is 2.5 cm over the right hand's lowest point, across the space in front of the body. */
function sunk(pose: MocapPose): RestSlab {
  const low = Math.min(...arm(pose, 'R').filter((p) => p.z < -0.2).map((p) => p.y))
  return { top: low + 0.025, bottom: low - 0.03, area: rect(-0.6, -0.9, 0.6, -0.2) }
}

describe('table rest', () => {
  it('turns a forearm sunk 2.5 cm into a table up onto its top, about the elbow', () => {
    const pose = reaching()
    const slab = sunk(pose)
    expect(pose.P[I.RightForeArm]!.y).toBeGreaterThan(slab.top + 0.05)
    const out = restArm(m(), pose, 'R', slab)
    const over = arm(out, 'R').filter((p) => inside(slab.area, p))
    expect(over.length).toBeGreaterThan(0)
    // On the top: nothing in it, and the lowest point just over it (the least turn).
    expect(Math.min(...over.map((p) => p.y))).toBeGreaterThanOrEqual(slab.top + REST_CLEAR - 1e-4)
    expect(Math.min(...over.map((p) => p.y))).toBeLessThan(slab.top + REST_CLEAR + 0.003)
    // The elbow, the upper arm and the other arm stay.
    expect(d(out.P[I.RightForeArm]!, pose.P[I.RightForeArm]!)).toBeLessThan(1e-9)
    expect(d(out.P[I.LeftHand]!, pose.P[I.LeftHand]!)).toBeLessThan(1e-9)
    expect(out.P[I.RightHand]!.y).toBeGreaterThan(pose.P[I.RightHand]!.y + 0.01)
  })

  it('leaves a hand under the table, its elbow over it, where it is', () => {
    // A hand in the lap 1 cm under the table's top (its elbow higher than the top's middle): nothing is in the top.
    const pose = reaching()
    const hand = arm(pose, 'R').filter((p) => p.z < -0.2)
    const low = Math.min(...hand.map((p) => p.y))
    const high = Math.max(...hand.map((p) => p.y))
    const slab: RestSlab = { top: pose.P[I.RightForeArm]!.y - 0.05, bottom: high + 0.01, area: rect(-0.6, -0.9, 0.6, -0.2) }
    expect(pose.P[I.RightForeArm]!.y).toBeGreaterThan((slab.top + slab.bottom) / 2)
    expect(arm(pose, 'R').filter((p) => inside(slab.area, p) && p.y > slab.bottom && p.y < slab.top)).toHaveLength(0)
    expect(low).toBeLessThan(slab.bottom)
    expect(restArm(m(), pose, 'R', slab)).toBe(pose)
  })

  it('leaves an arm the table is not under as it is', () => {
    const pose = reaching()
    const slab = { ...sunk(pose), area: rect(-0.6, 0.2, 0.6, 0.9) }
    expect(restArm(m(), pose, 'R', slab)).toBe(pose)
    expect(restArm(m(), pose, 'L', sunk(pose))).toBe(pose)
  })

  it('lifts a forearm through the top, its hand under the table, onto it', () => {
    // The seated idle's arm: the elbow over the table, the hand under it, the forearm through its top.
    const pose = reaching()
    const E = pose.P[I.RightForeArm]!
    const low = Math.min(...arm(pose, 'R').filter((p) => p.z < -0.2).map((p) => p.y))
    const slab: RestSlab = { top: E.y - 0.06, bottom: low + 0.05, area: rect(-0.6, -0.9, 0.6, -0.2) }
    expect(pose.P[I.RightHand]!.y).toBeLessThan((slab.top + slab.bottom) / 2)
    const out = restArm(m(), pose, 'R', slab)
    for (const p of arm(out, 'R').filter((q) => inside(slab.area, q))) expect(p.y).toBeGreaterThanOrEqual(slab.top + REST_CLEAR - 1e-4)
    expect(out.P[I.RightHand]!.y).toBeGreaterThan(slab.top)
  })

  it('rests continuously as the table rises up the hand, until its palm is through it', () => {
    const pose = reaching()
    const low = Math.min(...arm(pose, 'R').filter((p) => p.z < -0.2).map((p) => p.y))
    const palm = palmOf(m(), pose, 'R')
    // The table's near edge just behind the wrist (the forearm's elbow end off the table).
    const area = rect(-0.6, -0.9, 0.6, pose.P[I.RightHand]!.z + 0.04)
    let prev: V3 | undefined
    let k = 0
    for (; low - 0.02 + k * 0.004 - 0.055 <= palm.y; k++) {
      const top = low - 0.02 + k * 0.004
      const hand = restArm(m(), pose, 'R', { top, bottom: top - 0.055, area }).P[I.RightHand]!
      if (prev) expect(d(hand, prev), `top ${top.toFixed(3)}`).toBeLessThan(0.012)
      prev = hand
    }
    expect(k).toBeGreaterThan(30)
  })

  it('lifts the upper arm when the elbow itself is in the table', () => {
    const pose = reaching()
    const E = pose.P[I.RightForeArm]!
    const slab: RestSlab = { top: E.y + 0.01, bottom: E.y - 0.3, area: rect(-0.6, -0.9, 0.6, 0.2) }
    const out = restArm(m(), pose, 'R', slab)
    for (const p of arm(out, 'R').filter((q) => inside(slab.area, q) && q.y > slab.bottom)) expect(p.y).toBeGreaterThanOrEqual(slab.top + REST_CLEAR - 1e-4)
    expect(out.P[I.RightForeArm]!.y).toBeGreaterThan(E.y + 0.02)
    expect(d(out.P[I.RightArm]!, pose.P[I.RightArm]!)).toBeLessThan(1e-9)
  })

  it('turns a hand under a table down when the elbow is under it too', () => {
    const pose = reaching()
    const E = pose.P[I.RightForeArm]!
    const hand = arm(pose, 'R').filter((p) => p.z < -0.2)
    const high = Math.max(...hand.map((p) => p.y))
    const xs = hand.map((p) => p.x)
    const zs = hand.map((p) => p.z)
    // A deep slab whose middle is over the elbow, its underside 1.5 cm under the hand's top, over the hand only.
    const slab: RestSlab = { top: E.y + 0.3, bottom: high - 0.015, area: rect(Math.min(...xs) - 0.03, Math.min(...zs) - 0.03, Math.max(...xs) + 0.03, Math.max(...zs) + 0.03) }
    const out = restArm(m(), pose, 'R', slab)
    expect(out).not.toBe(pose)
    for (const p of arm(out, 'R').filter((q) => inside(slab.area, q) && q.y < slab.top)) expect(p.y).toBeLessThanOrEqual(slab.bottom - REST_CLEAR + 1e-4)
    expect(out.P[I.RightHand]!.y).toBeLessThan(pose.P[I.RightHand]!.y)
  })

  it('turns by the weight', () => {
    const pose = reaching()
    const slab = sunk(pose)
    const E = pose.P[I.RightForeArm]!
    const full = angle(sub(pose.P[I.RightHand]!, E), sub(restArm(m(), pose, 'R', slab).P[I.RightHand]!, E))
    const half = angle(sub(pose.P[I.RightHand]!, E), sub(restArm(m(), pose, 'R', slab, 0.5).P[I.RightHand]!, E))
    expect(full).toBeGreaterThan(0.02)
    expect(half).toBeCloseTo(full / 2, 6)
    expect(restArm(m(), pose, 'R', slab, 0)).toBe(pose)
  })

  it('is deterministic', () => {
    const slab = sunk(reaching())
    expect(restArm(m(), reaching(), 'R', slab)).toEqual(restArm(m(), reaching(), 'R', slab))
  })

  it('rests both arms in the acted pose, after the reach', () => {
    const pose = reaching()
    const slab = sunk(pose)
    const acted = actPose(m(), pose, { ...zeroAct(), rest: slab })
    const want = restArm(m(), restArm(m(), pose, 'L', slab), 'R', slab)
    expect(d(acted.P[I.RightHand]!, want.P[I.RightHand]!)).toBeLessThan(1e-9)
    // A hand at full weight on a reach keeps its target.
    const reached = actPose(m(), mocapPose(m(), jointLocals({})), { ...zeroAct(), rest: slab, reach: { R: { target: { x: 0.2, y: 0.9, z: -0.45 }, w: 1 } } })
    // (Or a little over it, straight up, where the turn leaves a grip a little too low in the top.)
    const up = sub(palmOf(m(), reached, 'R'), palmOf(m(), pose, 'R'))
    expect(Math.hypot(up.x, up.z)).toBeLessThan(1e-4)
    expect(up.y).toBeGreaterThan(-1e-4)
    expect(up.y).toBeLessThan(0.015 + 1e-4)
  })

  it('goes the way it is told, whatever the elbow', () => {
    const pose = reaching()
    const slab = sunk(pose)
    expect(pose.P[I.RightForeArm]!.y).toBeGreaterThan((slab.top + slab.bottom) / 2)
    expect(restArm(m(), pose, 'R', slab, 1, true)).toEqual(restArm(m(), pose, 'R', slab))
    const down = restArm(m(), pose, 'R', slab, 1, false)
    expect(palmOf(m(), down, 'R').y).toBeLessThan(palmOf(m(), pose, 'R').y)
    expect(palmOf(m(), restArm(m(), pose, 'R', slab), 'R').y).toBeGreaterThan(palmOf(m(), pose, 'R').y)
  })

  it('reads how an arm sits in the table: in it, how far under the top and over the bottom, and the elbow rule', () => {
    const pose = reaching()
    const slab = sunk(pose)
    const f = slabFrame(m(), pose, 'R', slab)
    expect(f.in).toBe(true)
    expect(f.over).toBe(true)
    // The hand's lowest skin 2.5 cm into a 5.5 cm top, from above (and the rest's clearance): nearer the top than the bottom.
    expect(f.up).toBeCloseTo(0.025 + REST_CLEAR, 6)
    expect(f.down).toBeGreaterThan(f.up)
    expect(f.down).toBeLessThan(0.055 + REST_CLEAR)
    expect(slabFrame(m(), pose, 'R', { ...slab, area: rect(-0.6, 0.2, 0.6, 0.9) })).toEqual({ in: false, up: 0, down: 0, over: true })
  })

  it('reads an arm in the slab wherever the rest would turn it, either way', () => {
    const pose = reaching()
    const low = Math.min(...arm(pose, 'R').filter((p) => p.z < -0.2).map((p) => p.y))
    let seen = 0
    for (let y = low - 0.2; y <= low + 0.4; y += 0.01)
      for (const z of [-0.1, -0.2, -0.3, -0.4, -0.5]) {
        const slab = { top: y + 0.06, bottom: y, area: rect(-0.6, -0.9, 0.6, z) }
        const turned = restArm(m(), pose, 'R', slab, 1, true) !== pose || restArm(m(), pose, 'R', slab, 1, false) !== pose
        expect(slabFrame(m(), pose, 'R', slab).in, `y ${y.toFixed(2)} z ${z}`).toBe(turned)
        if (turned) seen++
      }
    expect(seen).toBeGreaterThan(10)
  })

  it("rests continuously as the table's far edge passes under the hand", () => {
    const pose = reaching()
    const low = Math.min(...arm(pose, 'R').filter((p) => p.z < -0.2).map((p) => p.y))
    const zs = arm(pose, 'R').map((p) => p.z)
    let prev: V3 | undefined
    for (let z = Math.max(...zs); z >= Math.min(...zs) - 0.05; z -= 0.004) {
      const hand = restArm(m(), pose, 'R', { top: low + 0.03, bottom: low - 0.025, area: rect(-0.6, z, 0.6, 0.2) }).P[I.RightHand]!
      if (prev) expect(d(hand, prev), `far edge ${z.toFixed(3)}`).toBeLessThan(0.012)
      prev = hand
    }
  })
})

describe('a hand on a table', () => {
  /** The right palm on a prop 3 cm over a table's top (a grip), the hand's lowest skin under the top. */
  function onTable(): { pose: MocapPose; target: V3; slab: RestSlab } {
    const base = mocapPose(m(), jointLocals({}))
    const S = base.P[I.RightArm]!
    const target = { x: S.x + 0.05, y: S.y - 0.35, z: S.z - 0.28 }
    const pose = reachArmReport(m(), base, 'R', target, 1).pose
    const top = target.y - 0.03
    return { pose, target, slab: { top, bottom: top - 0.05, area: rect(-0.6, -0.9, 0.6, -0.2) } }
  }

  it('keeps the palm on its target and turns the fingers up out of the top', () => {
    const { pose, target, slab } = onTable()
    expect(d(palmOf(m(), pose, 'R'), target)).toBeLessThan(1e-6)
    expect(Math.min(...handSkin(pose, 'R').filter((p) => inside(slab.area, p)).map((p) => p.y))).toBeLessThan(slab.top - 0.01)
    const out = liftHand(m(), pose, 'R', slab)
    expect(d(palmOf(m(), out, 'R'), target)).toBeLessThan(1e-4)
    for (const p of handSkin(out, 'R').filter((q) => inside(slab.area, q))) expect(p.y).toBeGreaterThanOrEqual(slab.top + REST_CLEAR - 1e-4)
    // The arm keeps its bones and its shoulder; the other arm stays.
    for (const [a, b] of [[I.RightArm, I.RightForeArm], [I.RightForeArm, I.RightHand]] as const) expect(d(out.P[a]!, out.P[b]!)).toBeCloseTo(d(pose.P[a]!, pose.P[b]!), 6)
    expect(d(out.P[I.RightArm]!, pose.P[I.RightArm]!)).toBeLessThan(1e-9)
    expect(d(out.P[I.LeftHand]!, pose.P[I.LeftHand]!)).toBeLessThan(1e-9)
  })

  it('swivels a held arm about its shoulder and wrist, its elbow up, until it is off the top', () => {
    // The palm on a prop on a high table, far out: the forearm comes up to it from under the top.
    const base = mocapPose(m(), jointLocals({}))
    const S = base.P[I.RightArm]!
    const target = { x: S.x + 0.05, y: S.y + 0.1, z: S.z - 0.45 }
    const pose = reachArmReport(m(), base, 'R', target, 1).pose
    const fore = mocapVolumes(m()).armAt({} as never, pose).filter((a) => a.side === 'R' && a.part === 'forearm' && a.p.z < S.z - 0.15)
    const top = Math.min(...fore.map((a) => a.p.y)) + 0.03
    const slab: RestSlab = { top, bottom: top - 0.05, area: rect(-0.6, -0.9, 0.6, S.z - 0.15) }
    expect(palmOf(m(), pose, 'R').y).toBeGreaterThan(top)
    const stuck = (p: MocapPose): V3[] => arm(p, 'R').filter((q) => inside(slab.area, q) && q.y > slab.bottom && q.y < slab.top)
    expect(stuck(pose).length).toBeGreaterThan(0)
    const out = liftHand(m(), pose, 'R', slab)
    expect(stuck(out)).toEqual([])
    expect(d(palmOf(m(), out, 'R'), target)).toBeLessThan(1e-4)
    expect(out.P[I.RightForeArm]!.y).toBeGreaterThan(pose.P[I.RightForeArm]!.y)
    expect(d(out.P[I.RightArm]!, pose.P[I.RightArm]!)).toBeLessThan(1e-9)
  })

  it('raises a grip a little too low on its prop out of the top, and leaves a hand well into it as the turn does', () => {
    // The palm on a target over tops from 6 cm under it to half a centimetre under it.
    const { pose, target } = onTable()
    let cleared = 0
    let left = 0
    for (let off = 0.06; off >= 0.005; off -= 0.001) {
      const top = target.y - off
      const slab: RestSlab = { top, bottom: top - 0.05, area: rect(-0.6, -0.9, 0.6, 0.3) }
      const out = liftHand(m(), pose, 'R', slab)
      const palm = palmOf(m(), out, 'R')
      expect(palm.y - target.y).toBeGreaterThan(-1e-4)
      expect(d(palm, target)).toBeLessThan(0.015 + 1e-4)
      const deep = Math.max(0, ...handSkin(out, 'R').map((p) => top + REST_CLEAR - p.y))
      if (palm.y - target.y > 1e-3 && deep < 1e-3) cleared++
      if (d(palm, target) < 1e-4 && deep > 0.02) left++
      // Straight up.
      expect(Math.hypot(palm.x - target.x, palm.z - target.z)).toBeLessThan(1e-4)
    }
    expect(cleared).toBeGreaterThan(0)
    expect(left).toBeGreaterThan(0)
  })

  it('turns by the weight, and leaves a hand off the table as it is', () => {
    const { pose, target, slab } = onTable()
    const half = liftHand(m(), pose, 'R', slab, 0.5)
    expect(d(palmOf(m(), half, 'R'), target)).toBeLessThan(1e-4)
    const wrist = (p: MocapPose): number => angle(sub(p.P[I.RightHand]!, target), sub(pose.P[I.RightHand]!, target))
    expect(wrist(half)).toBeCloseTo(wrist(liftHand(m(), pose, 'R', slab)) / 2, 3)
    expect(liftHand(m(), pose, 'R', slab, 0)).toBe(pose)
    expect(liftHand(m(), pose, 'R', { ...slab, area: rect(-0.6, 0.2, 0.6, 0.9) })).toBe(pose)
  })

  it('in the acted pose: the reach lands on its target with the fingers on the top, and blends there smoothly', () => {
    const { target, slab } = onTable()
    // The hand on the table 12 cm to the side, reaching across the top to the target.
    const base = reachArmReport(m(), mocapPose(m(), jointLocals({})), 'R', { x: target.x + 0.12, y: target.y, z: target.z + 0.04 }, 1).pose
    const at = (w: number): MocapPose => actPose(m(), base, { ...zeroAct(), rest: slab, reach: { R: { target, w } } })
    const full = at(1)
    expect(d(palmOf(m(), full, 'R'), target)).toBeLessThan(1e-4)
    for (const p of handSkin(full, 'R').filter((q) => inside(slab.area, q))) expect(p.y).toBeGreaterThanOrEqual(slab.top + REST_CLEAR - 1e-4)
    let prev: V3 | undefined
    for (let k = 0; k <= 20; k++) {
      const palm = palmOf(m(), at(k / 20), 'R')
      if (prev) expect(d(palm, prev), `w ${k / 20}`).toBeLessThan(0.02)
      prev = palm
    }
  })

  it('keeps the arm out of the top while the reach blends, its elbow ahead', () => {
    const { target, slab } = onTable()
    // The hand through the top, its elbow low: the arm rests on the top, then reaches.
    const base = reachArmReport(m(), mocapPose(m(), jointLocals({})), 'R', { x: target.x + 0.12, y: (slab.top + slab.bottom) / 2, z: target.z + 0.1 }, 1).pose
    expect(slabFrame(m(), base, 'R', slab).in).toBe(true)
    let prev: V3 | undefined
    for (let k = 0; k <= 20; k++) {
      const w = k / 20
      const out = actPose(m(), base, { ...zeroAct(), rest: { ...slab, over: { R: true } }, reach: { R: { target, w, we: Math.min(1, w * 2.3) } } })
      const deep = Math.max(0, ...arm(out, 'R').filter((p) => inside(slab.area, p) && p.y < slab.top && p.y > slab.bottom).map((p) => slab.top - p.y))
      expect(deep, `w ${w}`).toBeLessThan(0.01)
      const palm = palmOf(m(), out, 'R')
      if (prev) expect(d(palm, prev), `w ${w}`).toBeLessThan(0.04)
      prev = palm
    }
  })
})

describe('round the near edge', () => {
  /** The right hand through a table's top in front of the body, the table's near edge 30 cm out. */
  function through(): { pose: MocapPose; slab: RestSlab } {
    const pose = reaching()
    const palm = palmOf(m(), pose, 'R')
    return { pose, slab: { top: palm.y + 0.03, bottom: palm.y - 0.03, area: rect(-0.6, -0.9, 0.6, -0.3) } }
  }

  it('takes the arm from under the table to its top round the near edge, never in it, without a jump', () => {
    const { pose, slab } = through()
    expect(slabFrame(m(), pose, 'R', slab).in).toBe(true)
    expect(d(palmOf(m(), roundArm(m(), pose, 'R', slab, false, 0), 'R'), palmOf(m(), restArm(m(), pose, 'R', slab, 1, false), 'R'))).toBeLessThan(1e-9)
    expect(d(palmOf(m(), roundArm(m(), pose, 'R', slab, false, 1), 'R'), palmOf(m(), restArm(m(), pose, 'R', slab, 1, true), 'R'))).toBeLessThan(1e-9)
    let prev: V3 | undefined
    let out = false
    for (let k = 0; k <= 100; k++) {
      const p = roundArm(m(), pose, 'R', slab, false, k / 100)
      expect(arm(p, 'R').filter((q) => inside(slab.area, q) && q.y > slab.bottom && q.y < slab.top), `u ${k / 100}`).toEqual([])
      const palm = palmOf(m(), p, 'R')
      if (prev) expect(d(palm, prev), `u ${k / 100}`).toBeLessThan(0.02)
      prev = palm
      // Half way, the whole arm is off the table's area.
      if (k === 50) out = arm(p, 'R').every((q) => !inside(slab.area, q))
      // The other arm stays.
      expect(d(p.P[I.LeftHand]!, pose.P[I.LeftHand]!)).toBeLessThan(1e-9)
    }
    expect(out).toBe(true)
    // The other way back, and by a weight.
    expect(d(palmOf(m(), roundArm(m(), pose, 'R', slab, true, 0.2), 'R'), palmOf(m(), roundArm(m(), pose, 'R', slab, false, 0.8), 'R'))).toBeLessThan(1e-9)
    expect(roundArm(m(), pose, 'R', slab, false, 0.4, 0)).toBe(pose)
  })

  it('switches the way at half way when the shoulder is over the table', () => {
    const { pose, slab } = through()
    const over = { ...slab, area: rect(-0.6, -0.9, 0.6, 0.3) }
    expect(roundArm(m(), pose, 'R', over, false, 0.4)).toEqual(restArm(m(), pose, 'R', over, 1, false))
    expect(roundArm(m(), pose, 'R', over, false, 0.6)).toEqual(restArm(m(), pose, 'R', over, 1, true))
  })
})

describe('the way out of the table, per stretch', () => {
  const out: SlabFrame = { in: false, up: 0, down: 0, over: true }
  const at = (up: number, down: number, over = true): SlabFrame => ({ in: true, up, down, over })

  it('takes a stretch out the face it came in and left by', () => {
    // A hand at the table's underside: in and out through the bottom face.
    const under = [out, at(0.05, 0.004), at(0.03, 0.03), at(0.052, 0.006), out]
    expect(restWays(under, 10)).toEqual([{ from: 0.05, to: 0.35, over: false }])
    // A forearm come down onto the top and lifted off it again.
    const onTop = [out, out, at(0.004, 0.05), at(0.02, 0.04), at(0.006, 0.052), out]
    expect(restWays(onTop, 10)).toEqual([{ from: 0.15, to: 0.45, over: true }])
  })

  it('counts only the ends inside the shot, and goes by the elbow for a stretch that fills it', () => {
    // From the shot's start: only where it leaves counts (the bottom).
    expect(restWays([at(0.002, 0.05), at(0.04, 0.02), at(0.05, 0.003), out], 10)).toEqual([{ from: 0, to: 0.25, over: false }])
    // The whole shot: the elbow rule at its middle frame.
    expect(restWays([at(0.002, 0.05), at(0.05, 0.003, false), at(0.05, 0.003)], 10)).toEqual([{ from: 0, to: 0.2, over: false }])
    expect(restWays([out, out], 10)).toEqual([])
  })

  it("keeps a stretch's last frame in it", () => {
    const ways = restWays(Array.from({ length: 60 }, () => at(0.05, 0.004)), 24)
    expect(ways).toHaveLength(1)
    expect(ways[0]!.from).toBe(0)
    expect(ways[0]!.to).toBeGreaterThanOrEqual(59 / 24)
    const mid = restWays([out, ...Array.from({ length: 6 }, () => at(0.05, 0.004)), out], 24)[0]!
    expect(mid.from).toBeLessThanOrEqual(1 / 24)
    expect(mid.to).toBeGreaterThanOrEqual(6 / 24)
  })

  it('takes each stretch on its own', () => {
    const ways = restWays([at(0.05, 0.004), out, out, at(0.004, 0.05), out, at(0.05, 0.004), at(0.05, 0.004)], 10)
    expect(ways).toEqual([{ from: 0, to: 0.05, over: false }, { from: 0.25, to: 0.35, over: true }, { from: 0.45, to: 0.6, over: false }])
  })

  it('goes round the edge from the face a stretch came in by to the one it leaves by', () => {
    // A hand come up from under the table through its top.
    const ways = restWays([out, at(0.05, 0.004), at(0.03, 0.03), at(0.03, 0.03), at(0.004, 0.05), out], 10)
    expect(ways).toEqual([{ from: 0.05, to: 0.15, over: false }, { from: 0.15, to: 0.35, over: false, flip: true }, { from: 0.35, to: 0.45, over: true }])
  })

  it('keeps an arm reaching over the table on its top, the stretch joined across the reach', () => {
    const reach = (onTop: boolean, f: SlabFrame = out): SlabFrame => ({ ...f, reach: true, onTop })
    // From under the table, up to a cup on its top (the arm out of it while it holds), back down into it.
    const cup = restWays([out, at(0.05, 0.004), at(0.03, 0.03), reach(true), reach(true), reach(true, at(0.004, 0.05)), out], 10)
    expect(cup).toEqual([{ from: 0.05, to: 0.15, over: false }, { from: 0.15, to: 0.25, over: false, flip: true }, { from: 0.25, to: 0.55, over: true }])
    // A reach elsewhere only joins the stretch.
    expect(restWays([out, at(0.05, 0.004), reach(false), at(0.05, 0.004), out], 10)).toEqual([{ from: 0.05, to: 0.35, over: false }])
  })
})

describe('table rest in the acting track', () => {
  const area = rect(-0.5, -0.45, 0.5, -0.15)
  const track: ActingTrack = { seed: 1, rests: [{ from: 1, to: 3, top: 0.76, bottom: 0.72, area }] }
  const self: EntityState = { entityId: 'f', position: { x: 0, y: 0.05, z: -1 }, heading: Math.PI, gait: 'stand', distanceTravelled: 0, speed: 0 }
  const ctx = { self, dims: personDims(MALE), base: new Map() }

  it('gives the slab in the body frame while it holds', () => {
    expect(actingAt(track, 0.5, ctx)).toBeUndefined()
    const rest = actingAt(track, 2, ctx)!.rest!
    expect(rest.top).toBeCloseTo(0.71, 9)
    expect(rest.bottom).toBeCloseTo(0.67, 9)
    // Facing +Z: the table's near edge (z −0.45) is 0.55 m in front (−Z local), x mirrored.
    expect(rest.area.map((p) => [p.x, p.z].map((v) => Math.round(v * 1e6) / 1e6))).toEqual([[0.5, -0.55], [-0.5, -0.55], [-0.5, -0.85], [0.5, -0.85]])
    expect(actingAt(track, 2, undefined)).toBeUndefined()
  })

  it('gives the way out a stretch planned for each arm while it holds', () => {
    const planned: ActingTrack = { ...track, restWays: [{ hand: 'R', from: 1.5, to: 2.5, over: false }, { hand: 'L', from: 2, to: 2.2, over: true }] }
    expect(actingAt(planned, 1.2, ctx)!.rest!.over).toBeUndefined()
    expect(actingAt(planned, 1.8, ctx)!.rest!.over).toEqual({ R: false })
    expect(actingAt(planned, 2.1, ctx)!.rest!.over).toEqual({ R: false, L: true })
    // Round the edge: how far along.
    const round: ActingTrack = { ...track, restWays: [{ hand: 'R', from: 1.5, to: 2.5, over: false, flip: true }] }
    expect(actingAt(round, 2, ctx)!.rest!.over).toEqual({ R: false })
    expect(actingAt(round, 2, ctx)!.rest!.round).toEqual({ R: 0.5 })
    expect(actingAt(planned, 2, ctx)!.rest!.round).toBeUndefined()
  })

  it('drops a malformed rest on load and shifts rests into a shot', () => {
    const scene = { blocking: [{ tracks: [{ acting: { seed: 1, rests: [{ from: 0, to: 2, top: 0.76, bottom: 0.72, area }, { from: 0, to: 2, top: 0.76, area }, { from: 0, to: 2, top: 0.76, bottom: 0.72, area: area.slice(0, 2) }] } }] }] }
    sanitizeActing(scene)
    expect(scene.blocking[0]!.tracks[0]!.acting.rests).toHaveLength(1)
    const ways = { blocking: [{ tracks: [{ acting: { seed: 1, restWays: [{ hand: 'R', from: 0, to: 1, over: false }, { hand: 'X', from: 0, to: 1, over: false }, { hand: 'L', from: 0, to: 1 }, { hand: 'L', from: 0, to: 1, over: true, flip: true }, { hand: 'L', from: 0, to: 1, over: true, flip: 1 }] } }] }] }
    sanitizeActing(ways)
    expect(ways.blocking[0]!.tracks[0]!.acting.restWays).toEqual([{ hand: 'R', from: 0, to: 1, over: false }, { hand: 'L', from: 0, to: 1, over: true, flip: true }])
    const take = sliceTake(new Map([['f', { marks: [], acting: { seed: 1, rests: [{ from: 1, to: 9, top: 0.76, bottom: 0.72, area }, { from: 20, to: 30, top: 0.76, bottom: 0.72, area }] } }]]), 4, 3, 's')
    expect(take.tracks[0]!.acting!.rests).toEqual([{ from: -3, to: 5, top: 0.76, bottom: 0.72, area }])
  })
})

describe('table rest in the solve', () => {
  /** The kitchen's table as a 4 cm top on legs, and its chairs. */
  function set(): CollisionSet {
    const { scene } = kitchen()
    const piece = (entityId: string, boxes: [V3, V3][]) => ({ entityId, name: entityId, mesh: triMesh(Float32Array.from(boxes.flatMap(([a, b]) => [...boxTris(a, b)]))) })
    const table = scene.entities.find((e) => e.label?.text === 'table')!.id
    const legs: [V3, V3][] = [-0.45, 0.4].flatMap((x) => [-0.4, 0.35].map((z): [V3, V3] => [{ x, y: 0, z }, { x: x + 0.05, y: 0.72, z: z + 0.05 }]))
    const chairs = scene.entities.filter((e) => e.label?.text?.endsWith('chair')).map((e) => {
      const c = e.transform.position
      return piece(e.id, [[{ x: c.x - 0.22, y: 0, z: c.z - 0.22 }, { x: c.x + 0.22, y: 0.46, z: c.z + 0.22 }]])
    })
    return { key: 'kitchen', pieces: [piece(table, [[{ x: -0.5, y: 0.72, z: -0.45 }, { x: 0.5, y: 0.76, z: 0.45 }], ...legs]), ...chairs] }
  }

  it('records the table top in front of a seated body', () => {
    const sol = solveDrama(DOC, kitchen().scene, 24, { collision: set() })
    const father = sol.tracks.get(sol.entityIds.Father!)!.acting!.rests!
    expect(father).toHaveLength(1)
    expect(father[0]!.from).toBe(0)
    expect(father[0]!.top).toBeCloseTo(0.76, 3)
    expect(father[0]!.bottom).toBeCloseTo(0.72, 3)
    const has = (x: number, z: number): boolean => inside(father[0]!.area, { x, y: 0, z })
    expect(has(0, -0.3)).toBe(true)
    expect(has(0, -0.6)).toBe(false)
    expect(has(0, 0.2)).toBe(false)
    expect(sol.tracks.get(sol.entityIds.Mother!)!.acting!.rests).toHaveLength(1)
    expect(sol.tracks.get(sol.entityIds.Son!)!.acting!.rests).toBeUndefined()
  })

  it('keeps the rests in the shot window', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24, { collision: set() })
    for (const c of sol.spawn) scene.entities.push({ ...createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z }), id: sol.entityIds[c.who]! })
    const take = sol.shotTakes.get('S1')!
    scene.blocking.push(take)
    const win = shotWindow(new ShotEvaluator(scene, { ...scene.shots[0]!, id: 'S1', duration: 2, blockingTakeId: take.id }))!
    expect(win.tracks.find((t) => t.entityId === sol.entityIds.Father)!.acting!.rests).toHaveLength(1)
  })

  it('records none without a collision set', () => {
    const sol = solveDrama(DOC, kitchen().scene, 24)
    expect(sol.tracks.get(sol.entityIds.Father!)!.acting!.rests).toBeUndefined()
  })
})
