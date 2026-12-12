// Fork addition (2026): living holds (MarkClip.live) and the idle desync (livePhase); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { livePhase } from '@engine/drama/blocking'
import { clearMocapClips, clipRoot, clipScale, mocapClip, mocapClipPose } from '@engine/mocap/clip'
import { BONE_INDEX } from '@engine/mocap/rig'
import { clearMocapBodies } from '@engine/mocap/registry'
import { parseProject, serializeProject } from '@engine/schema'
import { MALE, legacyScene, mark, registerFixtureBots, stage, stateDigest, swayClip } from './drama-fixture'
import { personDims, poseEffectors, toWorld } from '@engine/skeleton'
import type { V3 } from '@engine/types'

beforeAll(() => registerFixtureBots())
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const O = { x: 0, y: 0, z: 0 }
const posed = { posedMove: true, arriveHeading: 0 }

describe('living holds', () => {
  it('living hold runs the clip clock', () => {
    const { ev } = stage([{ assetId: MALE, marks: [mark(0, O, { ...posed, hold: 5, clip: { id: 'breathe', at: 0.3, live: true } }), mark(6, O, { ...posed, clip: { id: 'breathe', at: 6.3, live: true } })] }])
    const e = ev()
    expect(e.evaluate(2.4).entities[0]!.clip!.t).toBeCloseTo(2.7, 9)
    // Through the leg and after the last mark the clock keeps running, with no jump.
    let prev = e.evaluate(0).entities[0]!.clip!.t
    for (let f = 1; f <= 24 * 6; f++) {
      const t = e.evaluate(f / 24).entities[0]!.clip!.t
      expect(t - prev, `frame ${f}`).toBeCloseTo(1 / 24, 6)
      prev = t
    }
  })

  it('runs before the first mark and after the last', () => {
    // Before the first mark (the evaluator clamps t to the shot, so the first mark is at 1 s).
    const { ev } = stage([{ assetId: MALE, marks: [mark(1, O, { ...posed, clip: { id: 'breathe', at: 0.3, live: true } }), mark(3, O, { ...posed, clip: { id: 'breathe', at: 2.3, live: true } })] }], 6)
    const e = ev()
    expect(e.evaluate(0).entities[0]!.clip!.t).toBeCloseTo(-0.7, 9)
    expect(e.evaluate(5).entities[0]!.clip!.t).toBeCloseTo(4.3, 9)
  })

  it('a plain held clip mark still freezes', () => {
    const { ev } = stage([{ assetId: MALE, marks: [mark(0, O, { ...posed, hold: 5, clip: { id: 'breathe', at: 0.3 } }), mark(6, O, { ...posed, clip: { id: 'breathe', at: 6.3 } })] }])
    expect(ev().evaluate(2.4).entities[0]!.clip!.t).toBe(0.3)
  })

  it('a live mark crossfading to another clip keeps both clocks running', () => {
    const { ev } = stage([{ assetId: MALE, marks: [mark(0, O, { ...posed, hold: 1, clip: { id: 'breathe', at: 0.5, live: true } }), mark(2, O, { ...posed, clip: { id: 'raise', at: 0.2, live: true } })] }])
    const st = ev().evaluate(1.5).entities[0]!.clip!
    expect(st.id).toBe('raise')
    expect(st.t).toBeCloseTo(-0.3, 9)
    expect(st.from!.t).toBeCloseTo(2, 9)
  })

  it('desync', () => {
    const a = livePhase(7, 'char-a', 2)
    const b = livePhase(7, 'char-b', 2)
    expect(a).not.toBe(b)
    for (const v of [a, b]) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(2)
    }
    expect(livePhase(7, 'char-a', 2)).toBe(a)
    expect(livePhase(8, 'char-a', 2)).not.toBe(a)
  })

  it('old documents are untouched', () => {
    // Digest of the legacy scene's states at 50 times, taken on the tree before living holds (HEAD c2925c8).
    expect(stateDigest(legacyScene().ev())).toBe('2a03005cdf171b8e151fa43b7e355a8ee67634c7ba14e0d02498b75c43df6e0f')
  })

  it('round-trips live through the schema, and drops a malformed one', () => {
    const { doc } = stage([{ assetId: MALE, marks: [mark(0, O, { ...posed, clip: { id: 'breathe', at: 0.3, live: true } }), mark(1, O, { ...posed, clip: { id: 'breathe', at: 1.3, live: 'yes' as unknown as boolean } })] }])
    const back = parseProject(serializeProject(doc)).doc!
    const marks = back.scenes[0]!.blocking[0]!.tracks[0]!.marks
    expect(marks[0]!.clip!.live).toBe(true)
    expect(marks[1]!.clip).toEqual({ id: 'breathe', at: 1.3 })
  })
})

describe('living holds on a root-motion idle keep the feet planted', () => {
  it('through a run, at a mark, and across marks', () => {
    swayClip()
    const at = { x: 1, y: 0, z: -2 }
    const h = 0.7
    const { ev } = stage([{ assetId: MALE, marks: [mark(0.5, at, { posedMove: true, arriveHeading: h, clip: { id: 'swayIdle', at: 0.9, live: true } }), mark(2.1, at, { posedMove: true, arriveHeading: h, clip: { id: 'swayIdle', at: 2.5, live: true } }), mark(4.4, at, { posedMove: true, arriveHeading: h, clip: { id: 'swayIdle', at: 4.8, live: true } })] }], 6)
    const e = ev()
    const dims = personDims(MALE)
    const feet = (t: number): V3[] => {
      const st = e.evaluate(t).entities[0]!
      const f = poseEffectors(dims, st.joints, st.clip)
      return [toWorld(f.footL, st.position, st.heading, 1), toWorld(f.footR, st.position, st.heading, 1)]
    }
    const ref = feet(0)
    let worst = 0
    for (let k = 1; k <= 6 * 24; k++) {
      const f = feet(k / 24)
      worst = Math.max(worst, ...f.map((p, i) => Math.hypot(p.x - ref[i]!.x, p.z - ref[i]!.z)))
    }
    // As planted as the made-up take itself keeps them (its leaning legs hold the feet to a few millimetres).
    const m = dims.mocap!
    const c = mocapClip('swayIdle')!
    const k = clipScale(m, c.hipH)
    const own = (t: number): V3[] => {
      const p = mocapClipPose(m, { id: 'swayIdle', t })!
      const r = clipRoot(c, t)
      const r0 = clipRoot(c, 0)
      return [BONE_INDEX.LeftToeBase, BONE_INDEX.RightToeBase].map((b) => ({ x: p.P[b]!.x + (r.x - r0.x) * k, y: 0, z: p.P[b]!.z + (r.z - r0.z) * k }))
    }
    const o0 = own(0)
    let clipOwn = 0
    for (let q = 1; q <= 75; q++) clipOwn = Math.max(clipOwn, ...own(q / 30).map((p, i) => Math.hypot(p.x - o0[i]!.x, p.z - o0[i]!.z)))
    expect(worst).toBeLessThan(clipOwn + 0.004)
    expect(worst).toBeLessThan(0.01)
    // The hips do sway.
    const hips = (t: number): number => e.evaluate(t).entities[0]!.position.x
    expect(Math.abs(hips(1.3) - hips(2.3))).toBeGreaterThan(0.01)
  })
})
