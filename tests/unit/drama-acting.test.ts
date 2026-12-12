// Fork addition (2026): the acting track (posture, head beats) and its evaluator hook; see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { actingAt } from '@engine/drama/acting'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { parseProject, serializeProject } from '@engine/schema'
import { personDims, poseEffectors } from '@engine/skeleton'
import type { ActingTrack, V3 } from '@engine/types'
import { MALE, legacyScene, mark, registerFixtureBots, stage, stateDigest } from './drama-fixture'

beforeAll(() => registerFixtureBots())
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const O: V3 = { x: 0, y: 0, z: 0 }
const posed = { posedMove: true, arriveHeading: 0 }
const breathing = [mark(0, O, { ...posed, clip: { id: 'breathe', at: 0.3, live: true } }), mark(4, O, { ...posed, clip: { id: 'breathe', at: 4.3, live: true } })]

function withActing(assetId: string, acting: ActingTrack | undefined, marks = breathing): ReturnType<typeof stage> {
  const s = stage([{ assetId, marks: marks.map((m) => ({ ...m })) }], 4)
  if (acting) s.scene.blocking[0]!.tracks[0]!.acting = acting
  return s
}

describe('acting: posture and head beats', () => {
  it('no acting, no change', () => {
    expect(stateDigest(legacyScene().ev())).toBe('2a03005cdf171b8e151fa43b7e355a8ee67634c7ba14e0d02498b75c43df6e0f')
    const a = withActing(MALE, undefined).ev()
    const b = withActing(MALE, { seed: 1 }).ev()
    const plain = (ev: typeof a, t: number): string => JSON.stringify(ev.evaluate(t).entities.map(({ entityId, ...rest }) => (void entityId, rest)))
    for (let i = 0; i <= 40; i++) expect(plain(b, i / 10)).toBe(plain(a, i / 10))
  })

  it('two quick nods', () => {
    const track: ActingTrack = { seed: 1, beats: [{ t: 1, kind: 'nod', count: 2, speed: 'quick', size: 1 }] }
    const pitch: number[] = []
    for (let f = 0; f <= 60; f++) {
      const a = actingAt(track, f / 30, undefined)
      pitch.push(a ? a.head.x + a.neck.x : 0)
    }
    let maxima = 0
    for (let f = 1; f < 60; f++) if (pitch[f]! > 0.1 && pitch[f]! >= pitch[f - 1]! && pitch[f]! > pitch[f + 1]!) {
      maxima++
      expect(f / 30).toBeGreaterThanOrEqual(1)
      expect(f / 30).toBeLessThanOrEqual(1.7)
    }
    expect(maxima).toBe(2)
    expect(Math.abs(pitch[60]!)).toBeLessThan(0.01)
    // Through the evaluator, on a bot's clip.
    const s = withActing(MALE, track)
    const st = s.ev().evaluate(1.07).entities[0]!
    expect(st.clip!.act!.head.x).toBeGreaterThan(0.05)
  })

  it('posture changes, feet stay', () => {
    const dims = personDims(MALE)
    const at = (posture: ActingTrack['posture']): ReturnType<typeof poseEffectors> => {
      const st = withActing(MALE, { seed: 1, posture }).ev().evaluate(2).entities[0]!
      return poseEffectors(dims, st.joints, st.clip)
    }
    const neutral = at([{ from: 0, to: 4, emotion: 'neutral', weight: 1 }])
    const sad = at([{ from: 0, to: 4, emotion: 'sad', weight: 1 }])
    expect(neutral.head.y - sad.head.y).toBeGreaterThanOrEqual(0.03)
    const d = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    expect(d(sad.footL, neutral.footL)).toBeLessThanOrEqual(0.001)
    expect(d(sad.footR, neutral.footR)).toBeLessThanOrEqual(0.001)
  })

  it('posture blends in over 0.5 s at a span edge', () => {
    const track: ActingTrack = { seed: 1, posture: [{ from: 1, to: 3, emotion: 'sad', weight: 1 }] }
    const x = (t: number): number => actingAt(track, t, undefined)?.head.x ?? 0
    expect(x(0.9)).toBe(0)
    expect(x(1.25)).toBeGreaterThan(0)
    expect(x(1.25)).toBeLessThan(x(2))
    expect(x(3.6)).toBe(0)
  })

  it('procedural body gets joints', () => {
    const track: ActingTrack = { seed: 1, beats: [{ t: 1, kind: 'nod', count: 1, speed: 'normal', size: 1 }] }
    const marks = [mark(0, O, { joints: { elbowL: 0.2 } }), mark(4, O)]
    const s = withActing('person.mannequinMale', track, marks)
    const st = s.ev().evaluate(1.2).entities[0]!
    expect(st.joints!.headX).toBeGreaterThan(0.05)
    expect(st.joints!.elbowL).toBeCloseTo(0.2 * (1 - 1.2 / 4), 9)
  })

  it('round-trips through the schema and drops malformed entries', () => {
    const s = withActing(MALE, { seed: 3, beats: [{ t: 1, kind: 'nod', count: 2, speed: 'quick', size: 1 }, { t: 'x', kind: 'nod' } as never], posture: [{ from: 0, to: 1, emotion: 'sad', weight: 1 }, { from: 0, to: 1, emotion: 'grumpy', weight: 1 } as never] })
    const back = parseProject(serializeProject(s.doc)).doc!
    const acting = back.scenes[0]!.blocking[0]!.tracks[0]!.acting!
    expect(acting.beats).toEqual([{ t: 1, kind: 'nod', count: 2, speed: 'quick', size: 1 }])
    expect(acting.posture).toEqual([{ from: 0, to: 1, emotion: 'sad', weight: 1 }])
    expect(acting.seed).toBe(3)
  })
})

it('#18 strips ambiguous look targets during migration', () => {
  const s = stage([{ assetId: MALE, marks: breathing }])
  const target = { entityId: 'p', point: 'junk' } as unknown as { point: V3 }
  s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, looks: [{ from: 0, to: 2, lag: 0, target }] }
  const a = parseProject(serializeProject(s.doc)).doc!.scenes[0]!.blocking[0]!.tracks[0]!.acting!
  expect(a.looks).toEqual([])
  expect(actingAt(a, 1, undefined)).toBeUndefined()
})
