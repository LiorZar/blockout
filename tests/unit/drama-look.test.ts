// Fork addition (2026): the look layer (head, neck and chest turn toward a target, clamped, blended, with glance-aways); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { personDims, poseEffectors, poseFrames, toWorld } from '@engine/skeleton'
import { headingOf } from '@engine/path'
import type { ActingTrack, ActorMark, EntityState, V3 } from '@engine/types'
import { MALE, mark, registerFixtureBots, stage } from './drama-fixture'
import { actingAt } from '@engine/drama/acting'

beforeAll(() => registerFixtureBots())
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const DEG = Math.PI / 180
const living = (pos: V3, heading: number, phase: number): ActorMark[] => [
  mark(0, pos, { posedMove: true, arriveHeading: heading, clip: { id: 'breathe', at: phase, live: true } }),
  mark(4, pos, { posedMove: true, arriveHeading: heading, clip: { id: 'breathe', at: phase + 4, live: true } })
]

/** A and B 1.5 m apart, B turned partly toward A, B with a look track. */
function pair(look: NonNullable<ActingTrack['looks']>[number]['target'] | 'A', from = 0, to = 4, bHeading = 0.6, a: V3 = { x: 0, y: 0, z: 0 }): ReturnType<typeof stage> {
  const b: V3 = { x: 1.5, y: 0, z: 0 }
  const s = stage([{ assetId: MALE, name: 'A', marks: living(a, 0, 0.3) }, { assetId: MALE, name: 'B', marks: living(b, bHeading, 1.1) }], 4)
  const target = look === 'A' ? { entityId: s.entities[0]!.id } : look
  s.scene.blocking[0]!.tracks[1]!.acting = { seed: 5, looks: [{ from, to, target, lag: 0.4 }] }
  return s
}

const dims = (): ReturnType<typeof personDims> => personDims(MALE)
const headWorld = (st: EntityState): V3 => toWorld(poseEffectors(dims(), st.joints, st.clip).head, st.position, st.heading, 1)

/** The head's forward heading in the world (the head frame's −z, turned by the body's heading). */
function headHeading(st: EntityState): number {
  const r = poseFrames(dims(), st.joints, st.clip).head.r
  const f = { x: -r[2]!, y: -r[5]!, z: -r[8]! }
  const w = toWorld(f, { x: 0, y: 0, z: 0 }, st.heading, 1)
  return headingOf({ x: w.x, y: 0, z: w.z })
}

const angDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

describe('look layer', () => {
  it('listener finds the speaker', () => {
    const ev = pair('A').ev()
    let on = 0
    let n = 0
    for (let f = Math.round(0.8 * 24); f <= 4 * 24; f++) {
      const [a, b] = ev.evaluate(f / 24).entities as [EntityState, EntityState]
      const want = headingOf({ x: headWorld(a).x - headWorld(b).x, y: 0, z: headWorld(a).z - headWorld(b).z })
      if (angDiff(headHeading(b), want) < 20 * DEG) on++
      n++
    }
    expect(on / n).toBeGreaterThanOrEqual(0.7)
    // Before the lag nothing turns.
    const b0 = ev.evaluate(0.2).entities[1]!
    expect(b0.clip!.act).toBeUndefined()
  })

  it('clamp', () => {
    // A target straight behind B.
    const ev = pair({ point: { x: 1.5 - 3 * Math.sin(0.6), y: 1.6, z: 3 * Math.cos(0.6) } }).ev()
    let prev: number | null = null
    for (let f = 0; f <= 4 * 24; f++) {
      const act = ev.evaluate(f / 24).entities[1]!.clip!.act
      const yaw = act ? act.spine.y + act.neck.y + act.head.y : 0
      if (f / 24 > 0.8) expect(act).toBeDefined()
      if (act) expect(Math.abs(act.head.y)).toBeLessThanOrEqual(70 * DEG + 1e-9)
      expect(Math.abs(yaw)).toBeLessThanOrEqual(70 * DEG + 1e-9)
      if (prev !== null) expect(Math.abs(yaw - prev), `frame ${f}`).toBeLessThanOrEqual(8 * DEG)
      prev = yaw
    }
    // A target passing round behind (it walks from B's left to its right behind it): the yaw never steps more than 8° a frame.
    const s = stage([{ assetId: MALE, name: 'A', marks: [mark(0, { x: -1.5, y: 0, z: 1 }, { gait: 'walk' }), mark(4, { x: 4.5, y: 0, z: 1 }, { gait: 'walk' })] }, { assetId: MALE, name: 'B', marks: living({ x: 1.5, y: 0, z: 0 }, 0, 1.1) }], 4)
    s.scene.blocking[0]!.tracks[1]!.acting = { seed: 5, looks: [{ from: 0, to: 4, target: { entityId: s.entities[0]!.id }, lag: 0.3 }] }
    const ev2 = s.ev()
    let turned = 0
    prev = null
    for (let f = 0; f <= 4 * 24; f++) {
      const act = ev2.evaluate(f / 24).entities[1]!.clip!.act
      const yaw = act ? act.spine.y + act.neck.y + act.head.y : 0
      if (Math.abs(yaw) > 30 * DEG) turned++
      expect(Math.abs(yaw)).toBeLessThanOrEqual(70 * DEG + 1e-9)
      if (prev !== null) expect(Math.abs(yaw - prev), `frame ${f}`).toBeLessThanOrEqual(8 * DEG)
      prev = yaw
    }
    expect(turned).toBeGreaterThan(10)
  })

  it('glances away in a long look, and comes back', () => {
    const ev = pair('A', 0, 12).ev()
    const s = pair('A', 0, 12)
    s.shot.duration = 12
    const e = s.ev()
    let away = 0
    for (let f = 24; f <= 12 * 24; f++) {
      const [a, b] = e.evaluate(f / 24).entities as [EntityState, EntityState]
      const want = headingOf({ x: headWorld(a).x - headWorld(b).x, y: 0, z: headWorld(a).z - headWorld(b).z })
      if (angDiff(headHeading(b), want) > 20 * DEG) away++
    }
    expect(away).toBeGreaterThan(0)
    expect(away / (11 * 24)).toBeLessThan(0.4)
    void ev
  })

  it('deterministic', () => {
    const a = pair('A').ev()
    const b = pair('A').ev()
    let seed = 9
    for (let i = 0; i < 200; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648
      const t = (seed / 2147483648) * 4
      const sa = a.evaluate(t).entities.map(({ entityId, ...r }) => (void entityId, r))
      const sb = b.evaluate(t).entities.map(({ entityId, ...r }) => (void entityId, r))
      expect(JSON.stringify(sb)).toBe(JSON.stringify(sa))
    }
  })
})

describe('look layer: a seated body twists in its chair', () => {
  it('turns its chest past the clamp by its twist, and no further', () => {
    // A target 100° to B's left (B faces −Z at the origin; heading +100°).
    const a = 100 * DEG
    const s = pair({ point: { x: 1.5 - 3 * Math.sin(a), y: 1.6, z: -3 * Math.cos(a) } })
    s.scene.blocking[0]!.tracks[1]!.acting = { seed: 5, looks: [{ from: 0, to: 4, target: { point: { x: 1.5 - 3 * Math.sin(a + 0.6), y: 1.6, z: -3 * Math.cos(a + 0.6) } }, lag: 0, twist: 40 * DEG }] }
    const act = s.ev().evaluate(3).entities[1]!.clip!.act!
    const yaw = act.spine.y + act.neck.y + act.head.y
    expect(yaw).toBeGreaterThan(95 * DEG)
    expect(yaw).toBeLessThanOrEqual(110 * DEG + 1e-9)
    expect(Math.abs(act.neck.y + act.head.y)).toBeLessThanOrEqual(0.8 * 70 * DEG + 1e-9)
    // Without the twist it holds at the clamp.
    s.scene.blocking[0]!.tracks[1]!.acting.looks![0]!.twist = undefined
    const held = s.ev().evaluate(3).entities[1]!.clip!.act!
    expect(held.spine.y + held.neck.y + held.head.y).toBeCloseTo(70 * DEG, 6)
  })
})

describe('look layer: a seated twist turns no faster than a look', () => {
  it('a 105° look with a 40° twist never turns more than 8° a frame', () => {
    const a = 105 * DEG
    const s = pair('A')
    s.scene.blocking[0]!.tracks[1]!.acting = { seed: 5, looks: [{ from: 0.5, to: 4, target: { point: { x: 1.5 - 3 * Math.sin(a + 0.6), y: 1.6, z: -3 * Math.cos(a + 0.6) } }, lag: 0, twist: 40 * DEG }] }
    const ev = s.ev()
    let prev: number | null = null
    let worst = 0
    for (let f = 0; f <= 4 * 24; f++) {
      const act = ev.evaluate(f / 24).entities[1]!.clip!.act
      const yaw = act ? act.spine.y + act.neck.y + act.head.y : 0
      if (prev !== null) worst = Math.max(worst, Math.abs(yaw - prev))
      prev = yaw
    }
    expect(worst).toBeLessThanOrEqual(8 * DEG)
  })
})

it('#03 keeps a glance on one side as the target crosses the centre', () => {
  const self: EntityState = { entityId: 'b', gait: 'stand', distanceTravelled: 0, speed: 0, heading: 0, position: { x: 0, y: 0, z: 0 }, clip: { id: 'breathe', t: 0.4 } }
  const yaw = (f: number) => {
    const target = { point: { x: (f - 112) / 90, y: 1.6, z: -1 } }
    const a = actingAt({ seed: 23, looks: [{ from: 0, to: 12, lag: 0, target }] }, f / 24, { self, dims: dims(), base: new Map() })
    return a ? (a.spine.y + a.neck.y + a.head.y) / DEG : 0
  }
  const all = Array.from({ length: 289 }, (_, f) => yaw(f))
  expect(Math.abs(all[114]! - all[113]!)).toBeLessThanOrEqual(8)
  expect(Math.max(...all.slice(1).map((v, i) => Math.abs(v - all[i]!)))).toBeLessThanOrEqual(8)
  expect(all.map((_, f) => yaw(288 - f))).toEqual(all.reverse())
})
