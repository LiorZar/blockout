// Fork addition (2026): glide warnings (a bot's root travelling under a non-locomotion clip); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { glideWarnings } from '@engine/drama/glide'
import { ShotEvaluator } from '@engine/evaluate'
import { clearMocapClips, registerMocapClip } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { MALE, loopClip, mark, registerFixtureBots, stage } from './drama-fixture'
import { syntheticClip } from './mocap-clip-fixture'

beforeAll(() => {
  registerFixtureBots()
  loopClip('idle', 90, { torsoX: 0.03, shoulderLZ: 0.04, shoulderRZ: -0.04 })
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

describe('glide warnings', () => {
  it('flags the S04b pattern', () => {
    const s = stage([{ assetId: MALE, name: 'Agatha', marks: [mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 } }), mark(2.1, { x: 0, y: 0, z: -1.7 }, { gait: 'walk', clip: { id: 'idle', at: 2.1 } })] }], 4)
    s.entities[0]!.label = { text: 'Agatha', color: '#e5484d' }
    const w = glideWarnings(s.ev(), s.scene)
    expect(w).toHaveLength(1)
    expect(w[0]!.metres).toBeGreaterThan(1.6)
    expect(w[0]!.metres).toBeLessThan(1.8)
    expect(w[0]!.from).toBeLessThan(0.5)
    expect(w[0]!.entityName).toBe('Agatha')
    expect(w[0]!.message).toMatch(/^Agatha glides 1\.\d m at \d\.\d–\d\.\d s: give the walk a walk gait, not a clip$/)
    // The evaluator remembers them.
    const ev = s.ev()
    expect(ev.glides()).toEqual(w)
    expect(ev.glides()).toBe(ev.glides())
  })

  it('a real walk is not a glide', () => {
    const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 } }), mark(2.1, { x: 0, y: 0, z: -1.7 }, { gait: 'walk' })] }], 4)
    expect(glideWarnings(s.ev(), s.scene)).toEqual([])
  })

  it('footwork steps are not a glide', () => {
    const posed = { posedMove: true }
    const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { ...posed, arriveHeading: 0, clip: { id: 'idle', at: 0 } }), mark(1, { x: 0.15, y: 0, z: -0.15 }, { ...posed, arriveHeading: (40 * Math.PI) / 180, clip: { id: 'idle', at: 1 } })] }], 2)
    const ev = s.ev()
    expect(ev.evaluate(0.5).entities[0]!.clip!.step).toBeDefined()
    expect(glideWarnings(ev, s.scene)).toEqual([])
  })

  it('a posed slide under a clip, with no step, is a glide', () => {
    // Footwork off: the same marks slide the clip across the floor.
    const posed = { posedMove: true }
    const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { ...posed, arriveHeading: 0, clip: { id: 'idle', at: 0 } }), mark(1, { x: 0, y: 0, z: -0.4 }, { ...posed, arriveHeading: 0, clip: { id: 'raise', at: 0.5 } })] }], 2)
    expect(glideWarnings(new ShotEvaluator(s.scene, s.shot, { footwork: false }), s.scene).length).toBe(1)
    expect(glideWarnings(s.ev(), s.scene)).toEqual([])
  })
})

describe('glide warnings: a clip moving its own root is no glide', () => {
  beforeAll(() => {
    registerFixtureBots()
    // A root-motion idle whose hips sway 4 cm side to side over planted feet (the legs lean to keep them put, as a real take's do).
    const sway = (f: number): number => 0.04 * Math.sin((2 * Math.PI * f) / 60)
    const lean = (f: number): number => Math.asin(sway(f) / 0.88)
    registerMocapClip('swayIdle', syntheticClip(MALE, Array.from({ length: 60 }, (_, f) => ({ hipLZ: lean(f), hipRZ: -lean(f), torsoZ: -lean(f) })), { loop: true, inPlace: false, hips: (f) => ({ x: sway(f), y: 0, z: 0 }) }))
  })
  it('a long living hold on a swaying root-motion idle', () => {
    const at = { x: 0, y: 0, z: 0 }
    const s = stage([{ assetId: MALE, marks: [mark(0, at, { posedMove: true, arriveHeading: 0, clip: { id: 'swayIdle', at: 0, live: true } }), mark(12, at, { posedMove: true, arriveHeading: 0, clip: { id: 'swayIdle', at: 12, live: true } })] }], 12)
    expect(glideWarnings(s.ev(), s.scene)).toEqual([])
  })
})

describe('glide warnings: cost', () => {
  beforeAll(() => {
    registerFixtureBots()
    loopClip('idle', 90, { torsoX: 0.03 })
  })
  it('a shot whose bots play no clip marks is not sampled at all, and a sampled one evaluates no acting', () => {
    const plain = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }), mark(2, { x: 0, y: 0, z: -2 }, { gait: 'walk' })] }], 3)
    const ev = plain.ev()
    const spy = vi.spyOn(ev, 'evaluateEntities')
    const spyAll = vi.spyOn(ev, 'evaluate')
    expect(ev.glides()).toEqual([])
    expect(spy).not.toHaveBeenCalled()
    expect(spyAll).not.toHaveBeenCalled()
    const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 } }), mark(2.1, { x: 0, y: 0, z: -1.7 }, { gait: 'walk', clip: { id: 'idle', at: 2.1 } })] }], 4)
    s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, posture: [{ from: 0, to: 4, emotion: 'sad', weight: 1 }] }
    const ev2 = s.ev()
    const spy2 = vi.spyOn(ev2, 'evaluateEntities')
    expect(ev2.glides()).toHaveLength(1)
    expect(spy2).not.toHaveBeenCalled()
  })
})

it('#24 reports coherent idle drift below the per-frame jitter speed', () => {
  const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 } }),
    mark(4, { x: 0.24, y: 0, z: 0 }, { clip: { id: 'idle', at: 4 } })] }], 4)
  const warnings = s.ev().glides()
  expect(warnings).toHaveLength(1)
  expect(warnings[0]!.metres).toBeGreaterThan(0.22)
})
