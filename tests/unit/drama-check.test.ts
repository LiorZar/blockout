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

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

describe('motion check', () => {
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
      for (const m of report.metrics) expect(m.pass, `${ds.id} ${m.id}: worst ${m.worst.toFixed(3)} (limit ${m.limit}) ${m.note}`).toBe(true)
      expect(report.shotId).toBe(shot.id)
    }
  })
})
