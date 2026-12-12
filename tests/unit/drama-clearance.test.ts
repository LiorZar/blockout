// Fork addition (2026): walk around the slab, even when both endpoints are clear.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { registerFixtureBots } from './drama-fixture'
import { kitchen, registerDramaClips } from './drama-kitchen'
import { performanceOf } from './drama-performance'

beforeAll(() => { registerFixtureBots(); registerDramaClips() })
afterAll(() => { clearMocapBodies(); clearMocapClips() })

it('#02 the path between clear endpoints cannot pass through the table', () => {
  for (const angle of [0, 0.5]) {
    const k = kitchen()
    const table = k.entities.table!
    table.assetId = 'furniture.diningTable'
    table.transform.rotationY = angle
    const s = performanceOf('Son walk to 0, -2 at 0', {}, k)
    const id = s.entityIds.Son!
    for (let f = 0; f < 12 * 24; f++) {
      const p = s.ev.evaluateEntities(f / 24).find((e) => e.entityId === id)!.position
      const x = p.x * Math.cos(angle) - p.z * Math.sin(angle)
      const z = p.z * Math.cos(angle) + p.x * Math.sin(angle)
      expect(Math.abs(x) > 0.9 || Math.abs(z) > 0.45, 'frame ' + f).toBe(true)
    }
    expect(s.ev.evaluateEntities(11.99).find((e) => e.entityId === id)!.position.z).toBeCloseTo(-2)
  }
  const impossible = performanceOf('Son walk to 0, 0 at 1')
  expect(impossible.report.warnings.some((w) => w.message.includes('table'))).toBe(true)
})
