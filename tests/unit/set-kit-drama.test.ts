// Fork addition (2026): a drama walk to a floor-plan set piece stops at its edge; see MODIFICATIONS.md.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { registerFixtureBots } from './drama-fixture'
import { kitchen, registerDramaClips } from './drama-kitchen'
import { performanceOf } from './drama-performance'

beforeAll(() => { registerFixtureBots(); registerDramaClips() })
afterAll(() => { clearMocapBodies(); clearMocapClips() })

it('a walk to a long set block stops 0.35 m short of its end, not inside it', () => {
  const k = kitchen()
  const table = k.entities.table!
  table.assetId = 'set.block'
  table.params = { w: 3, d: 0.8, h: 0.75, shape: 'box', type: 'workbench' }
  table.transform.rotationY = Math.PI / 2
  const s = performanceOf('Son walk to table at 0', {}, k)
  const end = s.ev.evaluateEntities(11.99).find((e) => e.entityId === s.entityIds.Son!)!.position
  expect(Math.hypot(end.x, end.z)).toBeCloseTo(1.85, 1)
})
