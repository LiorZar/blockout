// Fork addition (2026): the gesture layer (a clip on part of the body, blended per bone over the base pose); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { actPose, localsOf } from '@engine/mocap/act-pose'
import { clearMocapClips, mocapClipPose, registerMocapClip } from '@engine/mocap/clip'
import { BONE_INDEX, MOCAP_BONES } from '@engine/mocap/rig'
import { clearMocapBodies } from '@engine/mocap/registry'
import { personDims, poseEffectors } from '@engine/skeleton'
import type { ActingTrack, ActState, ClipState, V3 } from '@engine/types'
import { sweep, syntheticClip } from './mocap-clip-fixture'
import { MALE, mark, registerFixtureBots, stage } from './drama-fixture'

const SEATED = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }
const UP = { shoulderRX: -0.7, elbowR: 1.0 }

beforeAll(() => {
  registerFixtureBots()
  const sit = Array.from({ length: 60 }, (_, f) => ({ ...SEATED, torsoX: 0.03 * Math.sin((2 * Math.PI * f) / 60) }))
  registerMocapClip('sitChair', syntheticClip(MALE, sit, { loop: true, grounded: true, inPlace: false }))
  // A talking gesture: the right hand comes up in front of the chest over 1.6 s, then the forearm beats.
  const wave = [...sweep({}, UP, 48), ...Array.from({ length: 45 }, (_, f) => ({ ...UP, elbowR: 1.0 + 0.3 * Math.sin((2 * Math.PI * f) / 15) }))]
  registerMocapClip('wave', syntheticClip(MALE, wave, { inPlace: false }))
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const O: V3 = { x: 0, y: 0, z: 0 }
const seated = [mark(0, O, { posedMove: true, arriveHeading: 0, clip: { id: 'sitChair', at: 0.4, live: true } }), mark(4, O, { posedMove: true, arriveHeading: 0, clip: { id: 'sitChair', at: 4.4, live: true } })]
const d = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function waving(weight = 1): ReturnType<typeof stage> {
  const s = stage([{ assetId: MALE, marks: seated.map((m) => ({ ...m })) }], 4)
  const acting: ActingTrack = { seed: 2, gestures: [{ id: 'wave', at: 0, from: 1, to: 3, weight, mask: 'upper' }] }
  s.scene.blocking[0]!.tracks[0]!.acting = acting
  return s
}

describe('gesture layer', () => {
  it('upper mask moves the arm, not the legs', () => {
    const dims = personDims(MALE)
    const st = waving().ev().evaluate(2).entities[0]!
    expect(st.clip!.act!.gesture).toEqual({ id: 'wave', t: 1, w: 1, mask: 'upper' })
    const { act, ...plain } = st.clip! as ClipState
    void act
    const base = poseEffectors(dims, st.joints, plain)
    const acted = poseEffectors(dims, st.joints, st.clip)
    expect(acted.handR.y - base.handR.y).toBeGreaterThanOrEqual(0.2)
    for (const k of ['footL', 'footR', 'pelvis'] as const) expect(d(acted[k], base[k]), k).toBeLessThanOrEqual(0.001)
  })

  it('fades', () => {
    const dims = personDims(MALE)
    const ev = waving().ev()
    let prev: number | null = null
    for (let f = 0; f <= 4 * 24; f++) {
      const st = ev.evaluate(f / 24).entities[0]!
      const y = poseEffectors(dims, st.joints, st.clip).handR.y
      if (prev !== null) expect(Math.abs(y - prev), `frame ${f}`).toBeLessThanOrEqual(0.08)
      prev = y
    }
    // Out of its span (and its fade) no gesture.
    expect(ev.evaluate(0.95).entities[0]!.clip!.act?.gesture).toBeUndefined()
    expect(ev.evaluate(3.05).entities[0]!.clip!.act?.gesture).toBeUndefined()
  })

  it('head mask', () => {
    const m = personDims(MALE).mocap!
    const base = mocapClipPose(m, { id: 'sitChair', t: 1.2 })!
    const act: ActState = { spine: O, neck: O, head: O, shoulders: { L: 0, R: 0 }, gesture: { id: 'wave', t: 0.9, w: 1, mask: 'head' } }
    // A head gesture from a clip that turns the head.
    registerMocapClip('nodClip', syntheticClip(MALE, sweep({ headX: 0 }, { headX: 0.6, headY: 0.3 }, 31), { inPlace: false }))
    const a = localsOf(m, base)
    const b = localsOf(m, actPose(m, base, { ...act, gesture: { id: 'nodClip', t: 0.9, w: 1, mask: 'head' } }))
    const changed = MOCAP_BONES.filter((_, i) => Math.max(...a[i]!.map((v, k) => Math.abs(v - b[i]![k]!))) > 1e-9)
    expect(changed.sort()).toEqual(['Head', 'Neck'])
    expect(BONE_INDEX.Head).toBeGreaterThan(0)
  })
})

it('#10 overlapping point and talk keep the wrist continuous', () => {
  const s = waving()
  s.scene.blocking[0]!.tracks[0]!.acting!.gestures = [
    { id: 'wave', at: 1, from: 0, to: 4, weight: 0.5, mask: 'upper' },
    { id: 'wave', at: 0, from: 1, to: 3, weight: 0.8, mask: 'arms', mirror: true }
  ]
  const ev = s.ev()
  const at = (t: number) => ev.finalPoseAt(s.entities[0]!.id, t)!.points.handR
  for (const t of [1, 3]) expect(d(at(t - 1 / 24), at(t + 1 / 24))).toBeLessThan(0.08)
})
