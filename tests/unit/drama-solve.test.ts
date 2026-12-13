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
import { MALE, registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'
import { performanceOf } from './drama-performance'
import { sitOn } from '@engine/drama/blocking'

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

it('#08 reserves both hands and each prop for the actual interval', () => {
  const a = performanceOf('Mother take cup at 0.1\nFather take cup at 0.2')
  expect(a.holds.get(a.entities.cup!.id)).toHaveLength(1)
  expect(a.report.warnings.some((w) => w.beat === 2 && /1/.test(w.message))).toBe(true)
  const b = performanceOf('Son put down bread at 1')
  expect(b.report.warnings[0]?.beat).toBe(1)
  const c = performanceOf('Mother take bread at 0\nMother sip at 3')
  expect(c.holds.has(c.entities.cup!.id)).toBe(true)
  const d = performanceOf('Mother take cup at 0\nMother put down cup at 2\nFather take cup at 5')
  expect(d.holds.get(d.entities.cup!.id)).toHaveLength(2)
})

it('#04 one explicit focus wins across simultaneous lines and entrances', () => {
  const lines = [
    { id: 'a', who: 'Father', to: 'Son', text: 'A', start: 1, end: 3 },
    { id: 'b', who: 'Mother', to: 'Son', text: 'B', start: 1, end: 3 }
  ]
  const s = performanceOf('Son look at 1, 4 at 0.5\nSon look at 1, 4 at 2', { lines })
  const looks = s.tracks.get(s.entityIds.Son!)!.acting!.looks!
  expect(looks.filter((l) => l.from <= 2 && l.to > 2)).toHaveLength(1)
  expect(looks).toHaveLength(1)
  expect(looks[0]!.target).toHaveProperty('point')
  const cast = DOC.cast.map((c) => c.who === 'Son' ? { ...c, presence: [{ from: 1.5, to: 2 }] } : c)
  const late = performanceOf('', { lines, cast })
  const spans = late.tracks.get(late.entityIds.Son!)!.acting!.looks!
  expect(spans).toHaveLength(1)
  expect(spans[0]).toMatchObject({ from: 1.5, to: 2 })
})

it('starts the short-line addressee promptly and staggers other listeners by an export frame', () => {
  const s = performanceOf('', { lines: [{ id: 'short', who: 'Father', to: 'Son', text: 'No.', start: 1, end: 2.2 }] })
  const direct = s.tracks.get(s.entityIds.Son!)!.acting!.looks![0]!
  const other = s.tracks.get(s.entityIds.Mother!)!.acting!.looks![0]!
  expect(direct.from + direct.lag).toBeGreaterThanOrEqual(1)
  expect(direct.from + direct.lag).toBeLessThanOrEqual(1 + 1 / 24)
  expect(other.from + other.lag - direct.from - direct.lag).toBeGreaterThanOrEqual(1 / 24)
  expect(other.from + other.lag).toBeLessThanOrEqual(1 + 2 / 24)
})

it.each([1.2, 3.4])('gives every listener of a %s-second line a distinct role-seeded cue independent of cast order and document ID', (duration) => {
  const cast = [...DOC.cast, { ...DOC.cast[2]!, who: 'Guest', roleId: 'guest', start: { x: -2, z: 3, heading: 0 } }]
  const lines = [{ id: 'short', who: 'Father', to: 'Son', text: 'No.', start: 1, end: 1 + duration }]
  const cues = (id: string, roles = cast) => {
    const s = performanceOf('', { id, cast: roles, lines })
    return Object.fromEntries(['Mother', 'Son', 'Guest'].map((who) => {
      const look = s.tracks.get(s.entityIds[who]!)!.acting!.looks!.find((l) => l.line === 'short')!
      return [who, look.from + look.lag]
    }))
  }
  const first = cues('first')
  expect(cues('another', [...cast].reverse())).toEqual(first)
  const times = Object.values(first).sort((a, b) => a - b)
  for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(1 / 24)
  expect(new Set(times.map((t) => Math.ceil(t * 24))).size).toBe(3)
})

it('#25 gives short phrases an accent and varies breath and repeated nods', () => {
  const lines = ['[inhales] Come BACK.', '[inhales] Yes.'].map((text, i) => ({ text, who: 'Son', id: 'l' + i, start: i * 3, end: i * 3 + (i ? 0.7 : 1.3) }))
  const s = performanceOf('Son nod x2 quick at 5', { lines })
  const tr = s.tracks.get(s.entityIds.Son!)!.acting!
  expect(tr.gestures?.some((g) => g.from < 1.3 && g.to >= 1)).toBe(true)
  expect(new Set(tr.beats!.filter((b) => b.kind === 'breath').map((b) => b.inhale)).size).toBe(2)
  const pitch = (t: number) => s.ev.evaluate(t).entities.find((e) => e.entityId === s.entityIds.Son)!.clip!.act!.head.x
  expect(pitch(5.14)).toBeGreaterThan(pitch(5.42))
})

it('#19 keeps the complete six-nod cycle and settle across cuts', () => {
  const s = performanceOf('Son nod x6 slow at 0', { shots: [{ id: 'full', start: 0, duration: 4 }, { id: 'cut', start: 3.25, duration: 1 }] })
  const pitch = (ev: ShotEvaluator, t: number) => ev.evaluate(t).entities.find((e) => e.entityId === s.entityIds.Son)!.clip?.act?.head.x ?? 0
  const cut = s.shotAt(1)
  expect(pitch(s.ev, 3.3)).toBeGreaterThan(0.01)
  for (let i = 0; i < 17; i++) expect(pitch(cut, i / 24)).toBeCloseTo(pitch(s.ev, 3.25 + i / 24), 6)
})

it('#07 preserves the sit anchor and the first descent clip mark', () => {
  const k = kitchen()
  const chair = k.entities.chairF!
  const { position, scale, rotationY: heading } = chair.transform
  const stand = sitOn({ assetId: chair.assetId, position, scale }, 0, { assetId: MALE, scale }, { heading, phase: 0 }).marks[0]!.position
  const son = { ...DOC.cast[2]!, start: { ...stand, heading } }
  for (const c of [son, DOC.cast[2]!]) {
    const s = performanceOf('Son sit on father chair at 5', { cast: [c], shots: [{ id: 's', start: 0, duration: 25 }] }, kitchen())
    const seated = s.tracks.get(s.entityIds.Son!)!.marks.filter((m) => m.clip?.id === 'standToSit')
    expect(seated[0]!.time).toBeGreaterThanOrEqual(5)
    expect(seated[0]!.clip!.at).toBe(0)
    expect(seated).toHaveLength(2)
    const hip = (t: number) => s.ev.finalPoseAt(s.entityIds.Son!, t)!.points.pelvis.y
    expect(hip(seated[0]!.time)).toBeGreaterThan(hip((seated[0]!.time + seated[1]!.time) / 2))
  }
})

it('#15 faces a person at cue time instead of their eventual destination', () => {
  const k = kitchen()
  k.scene.entities = []
  const father = { ...DOC.cast[0]!, posture: 'stand' as const, seat: undefined }
  const s = performanceOf('Son walk to 0, -6 at 0\nFather face Son at 1', { cast: [father, DOC.cast[2]!] }, k)
  const facing = s.ev.evaluateEntities(3).find((e) => e.entityId === s.entityIds.Father)!.heading
  expect(Math.cos(facing)).toBeLessThan(0)
})

it('#16 serializes unanchored actions after actual speech and checks every conflict', () => {
  const lines = [{ id: 'L1', who: 'Son', start: 5, end: 7, text: 'Yes' }]
  const s = performanceOf('Son say L1\nSon nod\nSon shake head\nSon walk to 0, 9', { lines })
  const a = s.tracks.get(s.entityIds.Son!)!.acting!.beats!
  expect(a.find((b) => b.kind === 'nod')!.t).toBeGreaterThanOrEqual(7)
  expect(a.find((b) => b.kind === 'shake')!.t).toBeGreaterThan(7.4)
  expect(() => performanceOf('Mother say L1', { lines })).toThrow(/L1/)
  const r = performanceOf('Son walk to 0, 14 at 5', { lines: [{ ...lines[0]!, start: 2 }], shots: [{ id: 'a', start: 0, duration: 7 }] })
  expect(r.report.warnings.some((w) => w.line === 'L1')).toBe(true)
  expect(r.report.warnings.some((w) => /outside|past/.test(w.message))).toBe(true)
  expect(performanceOf('Son listen\nSon stop').report.warnings.length).toBeGreaterThanOrEqual(2)
})

it('#17 diagnoses unresolved anchors and missing clips before staging', () => {
  expect(() => performanceOf('', { cast: [{ ...DOC.cast[0]!, seat: 'lost' }] })).toThrow(/cast.*lost/)
  const k = kitchen()
  k.scene.entities = k.scene.entities.filter((e) => e.id !== k.entities.door!.id)
  expect(() => performanceOf('Son walk to door', {}, k)).toThrow(/1.*door/)
  expect(() => performanceOf('Son point at Father')).toThrow(/1.*point/)
  clearMocapClips()
  try {
    expect(() => performanceOf('Son sit on father chair at 5')).toThrow(/sitChair|standToSit/)
  } finally { registerDramaClips() }
})

it('#01 prepares a seated grip near the reach limit before each switch', () => {
  const k = kitchen()
  k.entities.cup!.transform.position = { x: 0.46, y: 0.77, z: 0 }
  const s = performanceOf('Mother sip cup at 0.4', {}, k)
  const tr = s.tracks.get(s.entityIds.Mother!)!
  for (const reach of tr.acting!.reaches!.filter((r) => r.target.point === 'grip')) {
    const press = reach.from + 0.5
    expect(tr.acting!.posture?.some((a) => a.lean && a.lean > 0 && a.lean <= 0.55 && a.from < press && press <= a.to)).toBe(true)
  }
  expect(tr.marks.every((m) => m.gait !== 'walk')).toBe(true)
})
