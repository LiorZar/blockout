// Fork addition (2026): the Drama Director's solve: continuity at cuts, the line-while-walking rule, touches, gaps, looks, memo and speed; see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { solveDrama, type DramaSolution } from '@engine/drama/solve'
import { dramaSolveKey, knownDramaSolve, rememberDramaSolve, solveDramaMemo } from '@engine/drama/solve-memo'
import { ShotEvaluator } from '@engine/evaluate'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity } from '@engine/schema'
import { personDims } from '@engine/skeleton'
import type { DramaDoc, EntityState, Scene } from '@engine/types'
import { registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

/** The scene with a solution's cast spawned and a shot's take in place. */
function staged(sol: DramaSolution, scene: Scene, shotId: string, duration: number): ShotEvaluator {
  const s: Scene = structuredClone(scene)
  for (const c of sol.spawn) {
    const e = { ...createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z }), id: sol.entityIds[c.who]! }
    if (c.build !== undefined) e.params = { build: c.build }
    s.entities.push(e)
  }
  const take = sol.shotTakes.get(shotId)!
  s.blocking.push(take)
  return new ShotEvaluator(s, { ...s.shots[0]!, id: `shot-${shotId}`, duration, blockingTakeId: take.id })
}

describe('drama solve', () => {
  it('continuity at cuts', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24)
    const ids = Object.values(sol.entityIds)
    for (let k = 0; k + 1 < DOC.shots.length; k++) {
      const a = DOC.shots[k]!
      const b = DOC.shots[k + 1]!
      const end = staged(sol, scene, a.id, a.duration).evaluate(a.duration).entities
      const next = staged(sol, scene, b.id, b.duration).evaluate(0).entities
      for (const id of ids) {
        const x = end.find((e) => e.entityId === id)!
        const y = next.find((e) => e.entityId === id)!
        expect(Math.hypot(x.position.x - y.position.x, x.position.y - y.position.y, x.position.z - y.position.z), `${id} @ cut ${k}`).toBeLessThan(1e-6)
        expect(Math.abs(x.heading - y.heading)).toBeLessThan(1e-6)
        expect(x.clip?.id).toBe(y.clip?.id)
        if (x.clip) expect(Math.abs(x.clip.t - y.clip!.t)).toBeLessThan(1e-6)
        expect(x.loopPhase ?? 0).toBeCloseTo(y.loopPhase ?? 0, 6)
        // The acting agrees to rounding (each take's times are shifted).
        const flat = (o: unknown): number[] => (typeof o === 'number' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(flat) : [])
        const fa = flat(x.clip?.act ?? {})
        const fb = flat(y.clip?.act ?? {})
        expect(fa.length).toBe(fb.length)
        fa.forEach((v, i) => expect(Math.abs(v - fb[i]!)).toBeLessThan(1e-9))
      }
    }
  })

  it('a cut mid-walk keeps the walk', () => {
    const { scene } = kitchen()
    const doc: DramaDoc = { ...DOC, shots: [{ id: 'A', start: 0, duration: 1.5 }, { id: 'B', start: 1.5, duration: 4 }] }
    const sol = solveDrama(doc, scene, 24)
    const son = sol.entityIds.Son!
    const a = staged(sol, scene, 'A', 1.5).evaluate(1.5).entities.find((e) => e.entityId === son)!
    const b = staged(sol, scene, 'B', 4).evaluate(0).entities.find((e) => e.entityId === son)!
    expect(a.speed).toBeGreaterThan(0.5)
    expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)).toBeLessThan(1e-6)
    expect(a.distanceTravelled).toBeCloseTo(b.distanceTravelled, 6)
  })

  it('line while walking is fixed or warned', () => {
    const { scene } = kitchen()
    const doc: DramaDoc = { ...DOC, beats: 'Son walk to table at 0\nSon say L1', lines: [{ ...DOC.lines[0]!, start: 2.0, end: 3.0 }] }
    const sol = solveDrama(doc, scene, 24)
    const ev = staged(sol, scene, 'S1', 5.5)
    const son = sol.entityIds.Son!
    const moving = ev.evaluate(1.75).entities.find((e) => e.entityId === son)!.speed > 0.05
    const warned = sol.report.warnings.some((w) => /L1/.test(w.message))
    expect(!moving || warned).toBe(true)
    expect(warned).toBe(true)
    // With room before it, the walk moves earlier instead.
    const doc2: DramaDoc = { ...DOC, beats: 'Son walk to table at 3', lines: [{ ...DOC.lines[0]!, start: 6.0, end: 7.0 }] }
    const sol2 = solveDrama(doc2, scene, 24)
    expect(sol2.report.warnings.filter((w) => /L1/.test(w.message))).toEqual([])
    const ev2 = staged(sol2, scene, 'S1', 7)
    const son2 = sol2.entityIds.Son!
    // It arrives 0.3 s before the line.
    for (let t = 5.72; t <= 6.0; t += 0.04) expect(ev2.evaluate(t).entities.find((e) => e.entityId === son2)!.speed, `t ${t}`).toBeLessThan(0.05)
  })

  it('touch after the line', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24)
    const son = sol.tracks.get(sol.entityIds.Son!)!
    const touch = son.acting!.reaches!.find((r) => r.target.entityId === sol.entityIds.Mother && /shoulder/.test(r.target.point))!
    expect(touch.from).toBeGreaterThanOrEqual(18.2 + 0.3 - 1e-9)
  })

  it('not touching keeps a gap', () => {
    const { scene } = kitchen()
    const sol = solveDrama({ ...DOC, beats: 'Son stand beside Mother left not touching at 1' }, scene, 24)
    const ev = staged(sol, scene, 'S3', 11.25)
    const st = ev.evaluate(3).entities
    const son = st.find((e) => e.entityId === sol.entityIds.Son)!
    const mother = st.find((e) => e.entityId === sol.entityIds.Mother)!
    // Each body's capsule is half its width across.
    const half = (who: string): number => personDims(DOC.cast.find((c) => c.who === who)!.assetId).bodyW / 2
    const gap = Math.hypot(son.position.x - mother.position.x, son.position.z - mother.position.z) - half('Son') - half('Mother')
    expect(gap).toBeGreaterThanOrEqual(0.1)
  })

  it('listeners look', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24)
    for (const l of DOC.lines) {
      const speaker = sol.entityIds[l.who]!
      for (const [who, id] of Object.entries(sol.entityIds)) {
        if (who === l.who) continue
        const looks = sol.tracks.get(id)!.acting!.looks!
        expect(looks.some((k) => 'entityId' in k.target && k.target.entityId === speaker && k.from <= l.start + 1e-9 && k.to >= l.end - 1e-9), `${who} on ${l.id}`).toBe(true)
      }
    }
  })

  it('deterministic and memoized', () => {
    const { scene } = kitchen()
    const a = solveDrama(DOC, scene, 24)
    const b = solveDrama(DOC, scene, 24)
    expect(JSON.stringify([...b.shotTakes])).toBe(JSON.stringify([...a.shotTakes]))
    const key = dramaSolveKey(DOC, scene, 24)
    expect(knownDramaSolve(key)).toBeUndefined()
    rememberDramaSolve(key, a)
    expect(knownDramaSolve(key)).toBeDefined()
    const m = solveDramaMemo(DOC, scene, 24)
    expect(JSON.stringify([...m.shotTakes])).toBe(JSON.stringify([...a.shotTakes]))
    expect(dramaSolveKey({ ...DOC, seed: 12 }, scene, 24)).not.toBe(key)
  })

  it('fast', () => {
    const { scene } = kitchen()
    solveDrama(DOC, scene, 24)
    const t0 = performance.now()
    solveDrama({ ...DOC, seed: 99 }, scene, 24)
    expect(performance.now() - t0).toBeLessThan(300)
  })

  it('every hold breathes and nothing glides', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24)
    for (const shot of DOC.shots) {
      const ev = staged(sol, scene, shot.id, shot.duration)
      expect(ev.glides(), shot.id).toEqual([])
      for (const id of Object.values(sol.entityIds)) {
        const st = (t: number): EntityState => ev.evaluate(t).entities.find((e) => e.entityId === id)!
        const a = st(shot.duration / 3)
        const b = st(shot.duration / 3 + 0.5)
        const still = a.clip && b.clip && a.clip.t === b.clip.t && a.position.x === b.position.x && a.position.z === b.position.z
        expect(still, `${id} in ${shot.id}`).toBeFalsy()
      }
    }
  })

  it('a bad script throws and names the problem', () => {
    const { scene } = kitchen()
    expect(() => solveDrama({ ...DOC, beats: 'Sun nod' }, scene, 24)).toThrow(/unknown person "Sun"/)
  })
})

describe('drama solve: the kitchen stages clean', () => {
  beforeAll(() => {
    registerFixtureBots()
    registerDramaClips()
  })
  it('has no warnings', () => {
    expect(solveDrama(DOC, kitchen().scene, 24).report.warnings).toEqual([])
  })
})

describe('drama solve: the frozen "before" staging', () => {
  beforeAll(() => {
    registerFixtureBots()
    registerDramaClips()
  })
  it('living: false holds each pose still, as a hold without a living clock does', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24, { acting: false, living: false })
    const ev = staged(sol, scene, 'S2', 4.6)
    const father = sol.entityIds.Father!
    const t = (s: number): number => ev.evaluate(s).entities.find((e) => e.entityId === father)!.clip!.t
    expect(t(1)).toBe(t(3))
    expect(sol.tracks.get(father)!.acting).toBeUndefined()
  })
})

describe('drama solve: unanchored beats follow the beat before', () => {
  beforeAll(() => {
    registerFixtureBots()
    registerDramaClips()
  })
  it('a nod after a walk nods once the walk has ended; an unanchored react keeps the emotions', () => {
    const { scene } = kitchen()
    const sol = solveDrama({ ...DOC, beats: 'Son walk to table at 0.3\nSon nod x2 quick\nFather react angry' }, scene, 24)
    const son = sol.tracks.get(sol.entityIds.Son!)!
    const arrive = son.marks.find((m) => m.gait === 'walk')!.time
    const nod = son.acting!.beats!.find((b) => b.kind === 'nod' && b.count === 2)!
    expect(nod.t).toBeGreaterThanOrEqual(arrive - 1e-9)
    const posture = sol.tracks.get(sol.entityIds.Father!)!.acting!.posture ?? []
    expect(posture.length).toBeGreaterThan(0)
    for (const p of posture) {
      expect(Number.isFinite(p.from)).toBe(true)
      expect(Number.isFinite(p.to)).toBe(true)
    }
    expect(posture.some((p) => p.emotion === 'angry')).toBe(true)
  })
})
