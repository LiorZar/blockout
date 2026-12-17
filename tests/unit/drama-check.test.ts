// Fork addition (2026): the motion check (the natural-motion goal metrics on a shot); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkMotion } from '@engine/drama/check'
import { solveDrama } from '@engine/drama/solve'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity } from '@engine/schema'
import type { Scene, Shot } from '@engine/types'
import { FEMALE, MALE, mark, registerFixtureBots, stage } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'
import { performanceOf } from './drama-performance'

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

// The check runs the self and collision checks on every frame (collide/): ~4 s alone, past 5 s under a full suite.
describe('motion check', { timeout: 20_000 }, () => {
  it("catches H22's faults", () => {
    // S04b: A holds on a frozen idle, then glides 1.7 m on the idle clip; B never looks at her while she speaks.
    const s = stage(
      [
        { assetId: FEMALE, name: 'Agatha', marks: [mark(0, { x: 0, y: 0, z: 0 }, { hold: 2, clip: { id: 'idle', at: 0.4 } }), mark(4.1, { x: 0, y: 0, z: -1.7 }, { gait: 'walk', clip: { id: 'idle', at: 0.4 + 2.1 * 0.25 } })] },
        { assetId: MALE, name: 'Roland', marks: [mark(0, { x: 2, y: 0, z: -1 }, { posedMove: true, arriveHeading: 0, clip: { id: 'sitChair', at: 0.3 } }), mark(5, { x: 2, y: 0, z: -1 }, { posedMove: true, arriveHeading: 0, clip: { id: 'sitChair', at: 0.3 } })] }
      ],
      5
    )
    const [a, r] = s.entities
    const report = checkMotion(s.scene, s.shot, [{ who: a!.id, to: r!.id, start: 0.5, end: 4.5 }])
    const byId = Object.fromEntries(report.metrics.map((m) => [m.id, m]))
    expect(byId.glide!.pass).toBe(false)
    expect(byId.stillness!.pass).toBe(false)
    expect(byId.look!.pass).toBe(false)
    expect(report.pass).toBe(false)
    expect(byId.glide!.where?.entityId).toBe(a!.id)
  })

  it('passes the director', () => {
    const { scene } = kitchen()
    const sol = solveDrama(DOC, scene, 24)
    for (const ds of DOC.shots) {
      const s: Scene = structuredClone(scene)
      for (const c of sol.spawn) {
        const e = { ...createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z }), id: sol.entityIds[c.who]! }
        if (c.build !== undefined) e.params = { build: c.build }
        s.entities.push(e)
      }
      const take = sol.shotTakes.get(ds.id)!
      s.blocking.push(take)
      const shot: Shot = { ...s.shots[0]!, id: `shot-${ds.id}`, duration: ds.duration, blockingTakeId: take.id }
      const lines = DOC.lines.map((l) => ({ who: sol.entityIds[l.who]!, ...(l.to ? { to: sol.entityIds[l.to]! } : {}), start: l.start - ds.start, end: l.end - ds.start }))
      const report = checkMotion(s, shot, lines)
      // The fixture bots have no skin triangles, so their torso is the support points' hull, 2–3 cm fatter at the
      // waist than a real bot: their hanging forearms graze it. Folds into the chest or head (the reach swing's
      // job, collide/clear-arm.ts) are still held to none.
      for (const m of report.metrics) if (m.id !== 'self') expect(m.pass, `${ds.id} ${m.id}: worst ${m.worst.toFixed(3)} (limit ${m.limit}) ${m.where?.entityId}@${m.where?.t} ${m.note}`).toBe(true)
      expect(report.selfCollisions!.filter((r) => r.into !== 'waist' && r.into !== 'pelvis').map((r) => `${r.entityId}@${r.t} ${r.arm} ${r.part} into ${r.into} ${r.depthCm} cm`), ds.id).toEqual([])
      expect(report.shotId).toBe(shot.id)
    }
  })
})

it('#04 counts vertical error against explicit focus and #03 detects head reversals', () => {
  const s = stage([{ assetId: MALE, marks: [
    mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 }, joints: { headY: -0.65 } }),
    mark(1 / 24, { x: 0, y: 0, z: 0 }, { clip: { id: 'idle', at: 0 }, joints: { headY: 0.65 } })
  ] }], 2)
  const tr = s.scene.blocking[0]!.tracks[0]!
  tr.acting = { seed: 1, looks: [{ from: 0, to: 2, target: { point: { x: 0, y: 8, z: -0.1 } }, lag: 0 }] }
  const report = checkMotion(s.scene, s.shot, [{ who: 'voice', start: 0, end: 2 }])
  expect(report.metrics.find((m) => m.id === 'look')!.pass).toBe(false)
  expect(report.headStepDeg).toBeGreaterThan(30)
})

it('#23 measures a single entrance across two incomplete shot windows', () => {
  const empty = kitchen()
  empty.scene.entities = empty.scene.entities.filter((e) => e.assetId === 'furniture.chair')
  for (const chair of empty.scene.entities) chair.transform.position.x = 6
  const s = performanceOf('Son walk to 0, -4.65 at 0', { shots: [{ id: 'a', start: 0, duration: 2.5 }, { id: 'b', start: 2.5, duration: 6 }] }, empty)
  const runs = [0, 1].map((i) => checkMotion(s.scene, s.shotAt(i).shot, []).metrics.find((m) => m.id === 'walk')!)
  expect(runs.every((r) => r.pass)).toBe(true)
  expect(runs[0]!.note).toContain('1.30 m/s')
  expect(runs[0]!.note).toBe(runs[1]!.note)
})

it('#27 scores the thirty exported frames and never the endpoint', () => {
  const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 })] }], 1)
  s.shot.fps = 30
  expect(checkMotion(s.scene, s.shot, []).frames).toBe(30)
  s.shot.duration = 0.035
  expect(checkMotion(s.scene, s.shot, []).frames).toBe(1)
})

it('#25 a breathing actor can still lack a readable speech cue', () => {
  const s = stage([{ assetId: MALE, marks: [mark(0, { x: 0, y: 0, z: 0 }, { clip: { id: 'breathe', at: 0, live: true } })] }], 2)
  const l = { who: s.entities[0]!.id, start: 0, end: 2, text: 'NO.' }
  expect(checkMotion(s.scene, s.shot, [l]).speech?.[0]?.status).toBe('quiet')
  expect(checkMotion(s.scene, s.shot, [{ ...l, still: true }]).speech?.[0]?.status).toBe('directed')
})
