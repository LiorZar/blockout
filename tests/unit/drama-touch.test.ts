// Fork addition (2026): touch: reaching hands (two-bone IK) and props riding a hand (hold spans); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reachPoint } from '@engine/drama/holds'
import { clearMocapClips, registerMocapClip } from '@engine/mocap/clip'
import { jointLocals, mocapPose } from '@engine/mocap/fk'
import { reachArmReport } from '@engine/mocap/reach'
import { BONE_INDEX } from '@engine/mocap/rig'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity } from '@engine/schema'
import { personDims, poseEffectors, toWorld } from '@engine/skeleton'
import type { ActingTrack, ActorMark, EntityState, V3 } from '@engine/types'
import { syntheticClip } from './mocap-clip-fixture'
import { MALE, mark, registerFixtureBots, stage } from './drama-fixture'
import { performanceOf } from './drama-performance'
import { registerDramaClips, kitchen } from './drama-kitchen'
import { checkMotion } from '@engine/drama/check'
import { solveDrama } from '@engine/drama/solve'

const SEATED = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }

beforeAll(() => {
  registerFixtureBots()
  // A seated loop that sways the chest (a moving shoulder to keep a hand on).
  const sit = Array.from({ length: 60 }, (_, f) => ({ ...SEATED, torsoX: 0.08 * Math.sin((2 * Math.PI * f) / 60), torsoZ: 0.06 * Math.sin((2 * Math.PI * f) / 45) }))
  registerMocapClip('sitChair', syntheticClip(MALE, sit, { loop: true, grounded: true, inPlace: false }))
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const d = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const living = (pos: V3, heading: number, id: string, phase: number, dur = 5): ActorMark[] => [
  mark(0, pos, { posedMove: true, arriveHeading: heading, clip: { id, at: phase, live: true } }),
  mark(dur, pos, { posedMove: true, arriveHeading: heading, clip: { id, at: phase + dur, live: true } })
]

const palm = (st: EntityState, side: 'L' | 'R', scale = 1): V3 => toWorld(poseEffectors(personDims(MALE), st.joints, st.clip)[side === 'L' ? 'handL' : 'handR'], st.position, st.heading, scale)

describe('touch', () => {
  it('hand on a seated shoulder, following it', () => {
    // B sits at the origin facing −Z; A stands 0.35 m behind B, facing the same way.
    const s = stage([{ assetId: MALE, name: 'A', marks: living({ x: 0, y: 0, z: 0.35 }, 0, 'breathe', 0.2) }, { assetId: MALE, name: 'B', marks: living({ x: 0, y: 0, z: 0 }, 0, 'sitChair', 0.7) }], 5)
    const acting: ActingTrack = { seed: 1, reaches: [{ from: 1, to: 4, hand: 'R', target: { entityId: s.entities[1]!.id, point: 'shoulderR' }, in: 0.5, out: 0.5 }] }
    s.scene.blocking[0]!.tracks[0]!.acting = acting
    const ev = s.ev()
    const dimsB = personDims(MALE)
    for (let f = Math.round(1.5 * 24); f <= Math.round(3.5 * 24); f++) {
      const [a, b] = ev.evaluate(f / 24).entities as [EntityState, EntityState]
      // The target off B's base pose (B has no acting).
      const target = reachPoint(b, dimsB, 'shoulderR')
      expect(d(palm(a, 'R'), target), `frame ${f}`).toBeLessThan(0.02)
    }
    // Before and after, the arm hangs as the clip has it.
    expect(ev.evaluate(0.9).entities[0]!.clip!.act).toBeUndefined()
  })

  it('mutual touch has no loop', () => {
    const run = (swap: boolean): number[] => {
      const cast = [
        // Side by side, both facing −Z, each holding a hand out: A's right and B's left take each other.
        { assetId: MALE, name: 'A', marks: living({ x: 0, y: 0, z: 0 }, 0, 'breathe', 0.2).map((mk) => ({ ...mk, joints: { shoulderRX: -0.6, elbowR: 1.0 } })) },
        { assetId: MALE, name: 'B', marks: living({ x: 0.45, y: 0, z: 0 }, 0, 'breathe', 1.3).map((mk) => ({ ...mk, joints: { shoulderLX: -0.6, elbowL: 1.0 } })) }
      ]
      const s = stage(swap ? [cast[1]!, cast[0]!] : cast, 5)
      const A = s.entities.find((e) => e.name === 'A')!
      const B = s.entities.find((e) => e.name === 'B')!
      const ta = s.scene.blocking[0]!.tracks.find((t) => t.entityId === A.id)!
      const tb = s.scene.blocking[0]!.tracks.find((t) => t.entityId === B.id)!
      ta.acting = { seed: 1, reaches: [{ from: 1, to: 4, hand: 'R', target: { entityId: B.id, point: 'handL' }, in: 0.5, out: 0.5 }] }
      tb.acting = { seed: 2, reaches: [{ from: 1, to: 4, hand: 'L', target: { entityId: A.id, point: 'handR' }, in: 0.5, out: 0.5 }] }
      const ev = s.ev()
      const out: number[] = []
      for (const t of [2, 2.5, 3]) {
        const st = ev.evaluate(t).entities
        const a = st.find((e) => e.entityId === A.id)!
        const b = st.find((e) => e.entityId === B.id)!
        const ra = a.clip!.act!.reach!.R!
        const rb = b.clip!.act!.reach!.L!
        const ea = toWorld(ra.target, a.position, a.heading, 1)
        const eb = toWorld(rb.target, b.position, b.heading, 1)
        expect(d(palm(a, 'R'), ea)).toBeLessThan(0.02)
        expect(d(palm(b, 'L'), eb)).toBeLessThan(0.02)
        out.push(...[palm(a, 'R'), palm(b, 'L')].flatMap((p) => [p.x, p.y, p.z]))
      }
      return out
    }
    const a = run(false)
    const b = run(true)
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 12))
  })

  it('cup rides the hand', () => {
    const s = stage([{ assetId: MALE, name: 'A', marks: living({ x: 0, y: 0, z: 0 }, 0, 'breathe', 0.2) }], 5)
    const A = s.entities[0]!
    const cup = { ...createEntity('prop.cup', 'Cup', { x: 0.3, y: 0.75, z: -0.4 }), id: 'cup' }
    cup.holds = [{ by: A.id, hand: 'R', from: 1, to: 3 }]
    s.scene.entities.push(cup)
    const ev = s.ev()
    const at = (t: number): { cup: EntityState; a: EntityState } => {
      const st = ev.evaluate(t).entities
      return { cup: st.find((e) => e.entityId === 'cup')!, a: st.find((e) => e.entityId === A.id)! }
    }
    const mid = at(2)
    const grip = (st: EntityState): V3 => ({ x: st.position.x, y: st.position.y + 0.03, z: st.position.z })
    expect(d(grip(mid.cup), palm(mid.a, 'R'))).toBeLessThan(0.01)
    const late = at(4)
    expect(d(late.cup.position, cup.transform.position)).toBeLessThan(1e-9)
  })

  it('out of reach is reported', () => {
    const m = personDims(MALE).mocap!
    const pose = mocapPose(m, jointLocals({}))
    const far = reachArmReport(m, pose, 'R', { x: 0.4, y: 1.3, z: -1.5 }, 1)
    expect(far.shortfall).toBeGreaterThan(0)
    // The arm straightens toward it, continuously as the weight runs.
    let prev = reachArmReport(m, pose, 'R', { x: 0.4, y: 1.3, z: -1.5 }, 0).pose
    for (let i = 1; i <= 40; i++) {
      const p = reachArmReport(m, pose, 'R', { x: 0.4, y: 1.3, z: -1.5 }, i / 40).pose
      const hand = (q: typeof p): V3 => q.P[BONE_INDEX.RightHand]!
      expect(d(hand(p), hand(prev))).toBeLessThan(0.08)
      prev = p
    }
    const near = reachArmReport(m, pose, 'R', { x: 0.3, y: 1.1, z: -0.3 }, 1)
    expect(near.shortfall).toBe(0)
  })
})

describe('touch: the arm eases in and out of a reach', () => {
  it('the elbow and palm move smoothly at the reach\'s edges (a bent arm)', () => {
    // A talking arm, bent at the elbow, reaching a shoulder beside it.
    registerMocapClip('bentArm', syntheticClip(MALE, Array.from({ length: 60 }, () => ({ shoulderRX: -0.5, elbowR: 1.6, shoulderLX: -0.3, elbowL: 1.2 })), { loop: true, inPlace: false }))
    const s = stage([{ assetId: MALE, name: 'A', marks: living({ x: 0, y: 0, z: 0 }, 0, 'bentArm', 0.2) }, { assetId: MALE, name: 'B', marks: living({ x: 0.55, y: 0, z: -0.1 }, 0, 'breathe', 0.9) }], 5)
    s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, reaches: [{ from: 1, to: 3.5, hand: 'R', target: { entityId: s.entities[1]!.id, point: 'shoulderL' }, in: 0.5, out: 0.5 }] }
    const ev = s.ev()
    const dims = personDims(MALE)
    // A snap is a change of a frame's step (a second difference); a reach's own speed isn't.
    const pts: { e: V3; p: V3 }[] = []
    for (let f = Math.round(0.7 * 24); f <= Math.round(3.8 * 24); f++) {
      const st = ev.evaluate(f / 24).entities[0]!
      const fx = poseEffectors(dims, st.joints, st.clip)
      pts.push({ e: fx.elbowR, p: fx.handR })
    }
    const pop = (k: 'e' | 'p'): number => Math.max(...pts.slice(2).map((c, i) => Math.hypot(c[k].x - 2 * pts[i + 1]![k].x + pts[i]![k].x, c[k].y - 2 * pts[i + 1]![k].y + pts[i]![k].y, c[k].z - 2 * pts[i + 1]![k].z + pts[i]![k].z)))
    expect(pop('e')).toBeLessThan(0.015)
    expect(pop('p')).toBeLessThan(0.025)
  })
})

it('#01 every switch has full weight and is checked against its independent rest grip', { timeout: 20_000 }, () => {
  registerDramaClips()
  const k = kitchen()
  k.entities.cup!.transform.position = { x: 0.2, y: 1.14, z: 3.7 }
  const s = performanceOf('Son take cup at 0.4\nSon sip cup at 2\nSon put down cup at 5', {}, k)
  const hold = s.holds.get(k.entities.cup!.id)![0]!
  for (const t of [hold.from, hold.to]) {
    const st = s.ev.evaluate(t).entities.find((e) => e.entityId === hold.by)!
    expect(st.clip?.act?.reach?.[hold.hand]?.w).toBe(1)
    expect(d(palm(st, hold.hand), { x: 0.2, y: 1.17, z: 3.7 })).toBeLessThanOrEqual(0.02)
  }
  const report = checkMotion(s.scene, s.ev.shot, [])
  expect(report.contacts?.switches).toBe(2)
  expect(report.contacts?.missing).toBe(0)
  expect(report.contacts?.jump).toBeLessThanOrEqual(0.02)
  const tr = s.shotTakes.get('s')!.tracks.find((x) => x.entityId === hold.by)!
  tr.acting!.reaches = []
  expect(checkMotion(s.scene, s.ev.shot, []).metrics.find((m) => m.id === 'reach')!.pass).toBe(false)
})

it('#09 put onto a custom plate keeps the original grip and follows the prop', () => {
  registerDramaClips()
  const k = kitchen()
  const plate = createEntity('custom.plate', 'dish', { x: 0.1, y: 1.1, z: 3.75 })
  plate.transform.scale = 2
  plate.transform.rotationY = Math.PI / 2
  k.scene.entities.push(plate)
  k.entities.bread!.transform.position = { x: 0.2, y: 1.15, z: 3.7 }
  const beats = 'Son take bread at 0.1\nSon look at bread at 1\nSon put down bread on dish at 4'
  const s = performanceOf(beats, {}, k)
  expect(s.report.warnings.some((w) => /dish/.test(w.message))).toBe(true)
  const sol = solveDrama(s.doc, s.scene, 24, { supports: { [plate.id]: { x: 0.1, y: 1.14, z: 3.75 } } })
  const a = sol.tracks.get(sol.entityIds.Son!)!.acting!
  expect(a.looks![0]!.target).toEqual({ entityId: k.entities.bread!.id })
  expect(a.reaches![0]!.grip!.y).toBeCloseTo(1.18)
  expect(sol.tracks.get(k.entities.bread!.id)!.marks.at(-1)!.position.y).toBeCloseTo(1.14)
})
