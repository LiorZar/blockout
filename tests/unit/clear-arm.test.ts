// Fork addition (2026): the elbow swing that keeps a reaching arm out of its own body (collide/); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mocapVolumes, volumesOf } from '@engine/collide/body'
import { ARM_MARGIN, clearArm, clearBotArm, settleBotArm, swingBotArm, targetOutOfBody } from '@engine/collide/clear-arm'
import { jointLocals, mocapPose, type MocapPose } from '@engine/mocap/fk'
import { palmOf, reachArmReport } from '@engine/mocap/reach'
import { BONE_INDEX } from '@engine/mocap/rig'
import { clearMocapBodies, registerMocapBody } from '@engine/mocap/registry'
import { fixtureSource } from './mocap-fixture'
import { armIntrusion, selfCollisions } from '@engine/collide/self'
import { mirrorJoints } from '@engine/choreography'
import { finalSampler } from '@engine/mocap/final-pose'
import { zeroAct } from '@engine/drama/acting'
import { personDims, poseEffectors, poseFrames } from '@engine/skeleton'
import { solveArmIK } from '@engine/weapons'
import type { PoseFrames } from '@engine/skeleton'
import type { Entity, EntityState, V3 } from '@engine/types'

const MALE = 'person.mannequinMale'
const d = personDims(MALE)
const vol = volumesOf(d)
const sh = poseFrames(d, {}).shoulderR.p

const dist = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const ik = (side: 'L' | 'R', target: V3): Record<string, number> => ({ ...solveArmIK(d, {}, side, target) })
/** Clear of the chest, waist and head by ARM_MARGIN (to bisection precision). */
const clear = (joints: Record<string, number>, side: 'L' | 'R'): boolean => armIntrusion(vol, poseFrames(d, joints), side, undefined, ARM_MARGIN - 1e-4) === 0

describe('clearArm', () => {
  it('returns a clear pose as it is', () => {
    const joints = {}
    expect(clearArm(d, joints, 'R')).toBe(joints)
    const reach = ik('R', { x: sh.x + 0.05, y: sh.y - 0.1, z: sh.z - 0.55 })
    expect(clearArm(d, reach, 'R')).toBe(reach)
  })

  it('swings a folded reach out of the chest, the hand where it was', () => {
    const joints = ik('R', { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - 0.3 })
    expect(clear(joints, 'R')).toBe(false)
    const out = clearArm(d, joints, 'R')
    expect(clear(out, 'R')).toBe(true)
    expect(out.elbowR).toBe(joints.elbowR)
    expect(dist(poseEffectors(d, out).handR, poseEffectors(d, joints).handR)).toBeLessThan(0.001)
  })

  // A fight swings hundreds of frames: the search skips the arm points whose swing circle never meets a part's box
  // (this reach: about 12 000 tests over every point, 4 400 over the ones that can reach).
  it('tests only the arm points whose swing can reach the body', () => {
    const body = personDims(MALE, { height: 0.97 })
    const v = volumesOf(body)
    const s = poseFrames(body, {}).shoulderR.p
    const joints = { ...solveArmIK(body, {}, 'R', { x: s.x - 0.15, y: s.y - 0.1, z: s.z - 0.3 }) }
    const spy = vi.spyOn(v, 'inside')
    try {
      const out = clearArm(body, joints, 'R')
      expect(out).not.toBe(joints)
      expect(spy.mock.calls.length).toBeLessThan(6000)
    } finally {
      spy.mockRestore()
    }
  })

  it('bends smoothly out of the body as a reach drifts in', () => {
    let prev: V3 | undefined
    for (let mm = 450; mm >= 200; mm--) {
      const out = clearArm(d, ik('R', { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - mm / 1000 }), 'R')
      expect(clear(out, 'R'), `${mm} mm`).toBe(true)
      const elbow = poseEffectors(d, out).elbowR
      if (prev) expect(dist(elbow, prev), `${mm} mm`).toBeLessThan(0.01)
      prev = elbow
    }
  }, 60_000)

  // The hand 2 cm off the chest's midline leaves no angle fully clear: the swing takes the arm from 12 cm in to under the check's 1.5 cm.
  it('moves a target inside the chest out first, then swings the arm out of it', () => {
    const frames = poseFrames(d, {})
    const c = poseEffectors(d, {}).chest
    let z = c.z
    while (vol.depth('chest', { x: c.x, y: c.y, z }, frames) > 0) z -= 0.001
    const target = { x: c.x, y: c.y, z: z + 0.03 }
    const r = targetOutOfBody(d, {}, target)
    expect(r.shift).toBeGreaterThan(0.045)
    expect(r.shift).toBeLessThan(0.055)
    const folded = ik('R', r.target)
    const out = clearArm(d, folded, 'R')
    expect(armIntrusion(vol, poseFrames(d, folded), 'R')).toBeGreaterThan(0.1)
    expect(armIntrusion(vol, poseFrames(d, out), 'R')).toBeLessThan(0.015)
    expect(selfCollisions(vol, { frames: poseFrames(d, out), local: poseEffectors(d, out) }).fails).toEqual([])
    const free = { x: sh.x, y: sh.y - 0.2, z: sh.z - 0.4 }
    expect(targetOutOfBody(d, {}, free)).toEqual({ target: free, shift: 0 })
  })

  it('is mirror symmetric', () => {
    const tR = { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - 0.3 }
    const tL = { ...tR, x: -tR.x }
    const r = mirrorJoints(clearArm(d, ik('R', tR), 'R'))
    const l = clearArm(d, ik('L', tL), 'L')
    for (const k of ['shoulderLX', 'shoulderLY', 'shoulderLZ', 'elbowL']) expect(Math.abs((l[k] ?? 0) - (r[k] ?? 0)), k).toBeLessThan(1e-9)
  })

  it('is deterministic', () => {
    const joints = ik('R', { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - 0.3 })
    expect(clearArm(d, joints, 'R')).toEqual(clearArm(d, joints, 'R'))
  })
})

describe('clearBotArm', () => {
  const BOT = 'person.mocapMale'
  beforeAll(() => registerMocapBody(BOT, fixtureSource()))
  afterAll(() => clearMocapBodies())
  const NO_FRAMES = {} as PoseFrames
  const setup = () => {
    const m = personDims(BOT).mocap!
    const pose = mocapPose(m, jointLocals({}))
    const head = pose.P[BONE_INDEX.Head]!
    /** A palm target in front of the mouth, `k` m forward of the head bone. */
    const mouth = (k: number): V3 => ({ x: head.x, y: head.y - 0.06, z: head.z - k })
    /** The deepest the forearm goes into the chest, waist or head, or the hand into the chest or waist (m): a hand may touch the face. */
    const into = (p: MocapPose): number => {
      const vol = mocapVolumes(m)
      let d = 0
      for (const a of vol.armAt(NO_FRAMES, p)) {
        if (a.side !== 'L') continue
        for (const t of a.part === 'hand' ? (['chest', 'waist'] as const) : (['chest', 'waist', 'head'] as const)) d = Math.max(d, vol.depth(t, a.p, NO_FRAMES, p))
      }
      return d
    }
    /** The plain reach (no swing): the bot IK on its own. */
    const plain = (t: V3): MocapPose => reachArmReport(m, pose, 'L', t, 1, 1, false).pose
    return { m, pose, mouth, into, plain }
  }

  it('swings a sip out of the chest, the palm where it was', () => {
    const { m, mouth, into, plain } = setup()
    const before = plain(mouth(0.12))
    expect(into(before)).toBeGreaterThan(0.01)
    const after = clearBotArm(m, before, 'L')
    expect(into(after)).toBeLessThan(ARM_MARGIN / 2)
    const a = palmOf(m, after, 'L')
    const b = palmOf(m, before, 'L')
    expect(dist(a, b)).toBeLessThan(0.001)
  })

  it('returns a clear reach as it is', () => {
    const { m, pose, plain } = setup()
    const far = plain({ x: 0.4, y: 1.3, z: -1.5 })
    expect(clearBotArm(m, far, 'R')).toBe(far)
    expect(clearBotArm(m, pose, 'L')).toBe(pose)
  })

  it('reachArmReport swings the arm clear', () => {
    const { m, pose, mouth, into } = setup()
    expect(into(reachArmReport(m, pose, 'L', mouth(0.12), 1).pose)).toBeLessThan(ARM_MARGIN / 2)
  })

  it('bends smoothly out of the body as a sip drifts in', () => {
    const { m, mouth, into, plain } = setup()
    let prev: V3 | undefined
    // Down to the hand at the lips; nearer, it goes past the check's limit into the head and is left for the check.
    for (let mm = 400; mm >= 110; mm -= 2) {
      const out = clearBotArm(m, plain(mouth(mm / 1000)), 'L')
      expect(into(out), `${mm} mm`).toBeLessThan(ARM_MARGIN / 2)
      const elbow = out.P[BONE_INDEX.LeftForeArm]!
      if (prev) expect(dist(elbow, prev), `${mm} mm`).toBeLessThan(0.02)
      prev = elbow
    }
  }, 60_000)
})

describe("a staged bot's arm settled out of its body", () => {
  const BOT = 'person.mocapMale'
  beforeAll(() => registerMocapBody(BOT, fixtureSource()))
  afterAll(() => clearMocapBodies())
  const NO_FRAMES = {} as PoseFrames
  const e: Entity = { id: 'A', assetId: BOT, name: 'A', transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 } }
  const st: EntityState = { entityId: 'A', position: { x: 0, y: 0, z: 0 }, heading: 0, gait: 'stand', distanceTravelled: 0, speed: 0 }
  /** The bot standing with these joints (its rig pose), staged by the Drama Director with this acting. */
  const posed = (overrides: Record<string, number>, acting?: ReturnType<typeof zeroAct>): MocapPose =>
    finalSampler(e)(st, { gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0, overrides, drama: true, ...(acting ? { acting } : {}) }).pose!
  /** The deepest the left forearm goes into the chest, waist or head, or the hand into the chest or waist (m). */
  const into = (p: MocapPose): number => {
    const vol = mocapVolumes(personDims(BOT).mocap!)
    let d = 0
    for (const a of vol.armAt(NO_FRAMES, p)) {
      if (a.side !== 'L') continue
      for (const t of a.part === 'hand' ? (['chest', 'waist'] as const) : (['chest', 'waist', 'head'] as const)) d = Math.max(d, vol.depth(t, a.p, NO_FRAMES, p))
    }
    return d
  }
  /** A left forearm folded into the chest (no reach put it there). */
  const folded = (): Record<string, number> => {
    const bd = personDims(BOT)
    const sh = poseFrames(bd, {}).shoulderL.p
    return { ...solveArmIK(bd, {}, 'L', { x: sh.x + 0.15, y: sh.y - 0.1, z: sh.z - 0.3 }) }
  }

  it('swings a folded forearm out, the palm where it was; a clear arm gets no swing', () => {
    const m = personDims(BOT).mocap!
    const before = posed(folded())
    expect(into(before)).toBeGreaterThan(0.01)
    const angle = settleBotArm(m, before, 'L')
    expect(angle).not.toBe(0)
    const after = swingBotArm(m, before, 'L', angle)
    expect(into(after)).toBeLessThan(ARM_MARGIN / 2)
    expect(dist(palmOf(m, after, 'L'), palmOf(m, before, 'L'))).toBeLessThan(0.001)
    const clear = posed({})
    expect(settleBotArm(m, clear, 'L')).toBe(0)
    expect(swingBotArm(m, clear, 'L', 0)).toBe(clear)
  })

  it("the take's stored swing poses the arm as the check settled it, wherever the pose is resolved", () => {
    const m = personDims(BOT).mocap!
    const before = posed(folded(), zeroAct())
    const angle = settleBotArm(m, before, 'L')
    const stored = posed(folded(), { ...zeroAct(), swing: { L: angle } })
    const settled = swingBotArm(m, before, 'L', angle)
    for (let i = 0; i < settled.P.length; i++) expect(dist(stored.P[i]!, settled.P[i]!)).toBeLessThan(1e-9)
    expect(into(stored)).toBeLessThan(ARM_MARGIN / 2)
  })
})
