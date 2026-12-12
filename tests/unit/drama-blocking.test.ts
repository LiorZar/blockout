// Fork addition (2026): the Drama Director's blocking primitives (walk, turn, sit, rise, living hold); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { holdLive, numberMarks, riseFrom, sitOn, turnTo, walkTo } from '@engine/drama/blocking'
import { registerMocapClip, clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { personDims, poseFrames } from '@engine/skeleton'
import { jointLocals, mocapPose } from '@engine/mocap/fk'
import { seatContactY, seatLift } from '@engine/mocap/seat'
import type { ActorMark, V3 } from '@engine/types'
import { sweep, syntheticClip } from './mocap-clip-fixture'
import { MALE, loopClip, registerFixtureBots, stage } from './drama-fixture'

const SEATED = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }

beforeAll(() => {
  registerFixtureBots()
  // As the library's: the idles, the sits and the turns are root-motion takes (not in place).
  loopClip('idle', 90, { torsoX: 0.03, shoulderLZ: 0.04, shoulderRZ: -0.04 }, { inPlace: false })
  // A seated loop: the thighs level, the chest breathing.
  const sit = Array.from({ length: 60 }, (_, f) => ({ ...SEATED, torsoX: 0.03 * Math.sin((2 * Math.PI * f) / 60) }))
  registerMocapClip('sitChair', syntheticClip(MALE, sit, { loop: true, grounded: true, inPlace: false }))
  registerMocapClip('standToSit', syntheticClip(MALE, sweep({}, SEATED, 45), { grounded: true, inPlace: false }))
  registerMocapClip('sitToStand', syntheticClip(MALE, sweep(SEATED, {}, 45), { grounded: true, inPlace: false }))
  registerMocapClip('turnLeft', syntheticClip(MALE, sweep({}, { rootY: Math.PI / 2 }, 36), { grounded: true, inPlace: false }))
  registerMocapClip('turnRight', syntheticClip(MALE, sweep({}, { rootY: -Math.PI / 2 }, 36), { grounded: true, inPlace: false }))
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const O: V3 = { x: 0, y: 0, z: 0 }
const FPS = 24

function run(marks: ActorMark[], duration: number): ReturnType<typeof stage> {
  return stage([{ assetId: MALE, marks: numberMarks(marks, 'b') }], duration)
}

describe('drama blocking', () => {
  it('walk paces drama', () => {
    const hold = holdLive({ pos: O, heading: 0 }, 0, 1, 'idle', 0.4)
    const walk = walkTo(O, { x: 0, y: 0, z: -3 }, 1, { tempo: 1 })
    const s = run([...hold.marks, ...walk.marks], walk.end + 1)
    const ev = s.ev()
    const v: number[] = []
    for (let f = 0; f <= Math.round((walk.end + 1) * FPS); f++) v.push(ev.evaluate(f / FPS).entities[0]!.speed)
    const peak = Math.max(...v)
    expect(peak).toBeGreaterThanOrEqual(1.1)
    expect(peak).toBeLessThanOrEqual(1.5)
    const first = v.findIndex((x) => x > 0.01)
    const at90 = v.findIndex((x) => x >= 0.9 * peak)
    expect((at90 - first) / FPS).toBeGreaterThanOrEqual(0.5)
    const last = v.length - 1 - [...v].reverse().findIndex((x) => x > 0.01)
    const from90 = v.length - 1 - [...v].reverse().findIndex((x) => x >= 0.9 * peak)
    expect((last - from90) / FPS).toBeGreaterThanOrEqual(0.5)
    expect(ev.glides()).toEqual([])
  })

  it('small turn steps', () => {
    const a = Math.PI / 4
    const turn = turnTo(O, 0, a, 0.5, { tempo: 1, idle: 'idle', phase: 0.2 })
    const s = run([...holdLive({ pos: O, heading: 0 }, 0, 0.5, 'idle', 0.2).marks, ...turn.marks], turn.end + 0.5)
    const ev = s.ev()
    let prev = ev.evaluate(0).entities[0]!.heading
    let stepped = false
    for (let f = 1; f <= Math.round((turn.end + 0.5) * FPS); f++) {
      const t = f / FPS
      const st = ev.evaluate(t).entities[0]!
      expect(Math.abs(st.heading - prev), `frame ${f}`).toBeLessThan((6 * Math.PI) / 180)
      prev = st.heading
      if (t > 0.55 && t < turn.end - 0.05 && st.clip?.step) stepped = true
    }
    expect(stepped).toBe(true)
    expect(ev.evaluate(turn.end + 0.4).entities[0]!.heading).toBeCloseTo(a, 6)
  })

  it('large turn plays a turn clip', () => {
    const a = (150 * Math.PI) / 180
    const turn = turnTo(O, 0, a, 0.5, { tempo: 1, idle: 'idle', phase: 0.2 })
    const s = run([...holdLive({ pos: O, heading: 0 }, 0, 0.5, 'idle', 0.2).marks, ...turn.marks], turn.end + 0.5)
    const ev = s.ev()
    const mid = ev.evaluate(0.5 + 0.6).entities[0]!
    expect(['turn180', 'turnLeft', 'turnRight']).toContain(mid.clip!.id)
    // It ends facing the new heading, standing on its idle.
    const end = ev.evaluate(turn.end + 0.4).entities[0]!
    expect(end.heading).toBeCloseTo(a, 6)
    expect(end.clip!.id).toBe('idle')
  })

  it('rise has no hips pop', () => {
    const seat = { assetId: 'furniture.chair', position: { x: 0, y: 0, z: 0 }, scale: 1 }
    const body = { assetId: MALE }
    const sit = sitOn(seat, 0.2, body, { heading: 0, phase: 0.3 })
    const rise = riseFrom(seat, sit.end + 1.5, body, { heading: 0, phase: 0.1, idle: 'idle' })
    const s = run([...sit.marks, ...rise.marks], rise.end + 0.5)
    const ev = s.ev()
    const dims = personDims(MALE)
    const pelvis = (t: number): number => {
      const st = ev.evaluate(t).entities[0]!
      return st.position.y + poseFrames(dims, st.joints, st.clip).pelvis.p.y
    }
    let prev = pelvis(sit.end + 1.5)
    for (let f = Math.round((sit.end + 1.5) * FPS) + 1; f <= Math.round((rise.end + 0.5) * FPS); f++) {
      const y = pelvis(f / FPS)
      expect(Math.abs(y - prev), `frame ${f}`).toBeLessThanOrEqual(0.03)
      prev = y
    }
    // Ends standing: the pelvis at its standing height.
    expect(prev).toBeGreaterThan(poseFrames(dims, {}).pelvis.p.y - 0.03)
    // Sitting, the hips rest on the chair's top.
    expect(pelvis(sit.end + 0.5)).toBeLessThan(prev - 0.3)
  })

  it('holds breathe', () => {
    const s = run(holdLive({ pos: O, heading: 0 }, 0, 4, 'idle', 0.7).marks, 4)
    const ev = s.ev()
    let prev = ev.evaluate(0).entities[0]!.clip!.t
    for (let f = 1; f <= 4 * FPS; f++) {
      const t = ev.evaluate(f / FPS).entities[0]!.clip!.t
      expect(t).not.toBe(prev)
      prev = t
    }
  })
})

describe('drama blocking: rising off a high seat', () => {
  it('the hips leave the seat without a kink', () => {
    const seat = { assetId: 'furniture.stool', position: { x: 0, y: 0, z: 0 }, scale: 1 }
    const body = { assetId: MALE }
    const sit = sitOn(seat, 0.2, body, { heading: 0, phase: 0.3 })
    const rise = riseFrom(seat, sit.end + 1.5, body, { heading: 0, phase: 0.1, idle: 'idle' })
    const s = run([...sit.marks, ...rise.marks], rise.end + 0.5)
    const ev = s.ev()
    const dims = personDims(MALE)
    const pelvis = (t: number): number => {
      const st = ev.evaluate(t).entities[0]!
      return st.position.y + poseFrames(dims, st.joints, st.clip).pelvis.p.y
    }
    const ys: number[] = []
    for (let f = Math.round((sit.end + 1.5) * FPS); f <= Math.round((rise.end + 0.5) * FPS); f++) ys.push(pelvis(f / FPS))
    let worst = 0
    for (let i = 2; i < ys.length; i++) worst = Math.max(worst, Math.abs(ys[i]! - 2 * ys[i - 1]! + ys[i - 2]!))
    expect(worst).toBeLessThan(0.015)
  })
})

describe('drama blocking: the seat lets the hips go smoothly', () => {
  it('a rising body leaves the seat top without a kink', () => {
    const m = personDims(MALE).mocap!
    const seated = mocapPose(m, jointLocals({ hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }))
    const seat = seatContactY(m, seated) + 0.08
    // The hips rise at 3.3 cm a frame from 10 cm under the seat top to 10 cm over it (a real sit-to-stand's pace).
    const ys: number[] = []
    for (let f = 0; f <= 12; f++) {
      const dy = -0.1 + f * 0.033 - (seat - seatContactY(m, seated))
      const pose = { P: seated.P.map((p) => ({ ...p, y: p.y + dy })), G: seated.G }
      const lift = seatLift(m, pose, seat)
      ys.push(lift ? lift.hips.y : pose.P[0]!.y)
    }
    let worst = 0
    for (let i = 2; i < ys.length; i++) worst = Math.max(worst, Math.abs(ys[i]! - 2 * ys[i - 1]! + ys[i - 2]!))
    expect(worst).toBeLessThan(0.02)
    // Well under the seat (over the soft band), the hips still rest on it exactly.
    const deep = { P: seated.P.map((p) => ({ ...p, y: p.y - 0.15 })), G: seated.G }
    const lifted = seatLift(m, deep, seat)!
    expect(seatContactY(m, { P: deep.P.map((p) => ({ ...p, y: p.y + (lifted.hips.y - deep.P[0]!.y) })), G: lifted.G })).toBeCloseTo(seat, 3)
  })
})
