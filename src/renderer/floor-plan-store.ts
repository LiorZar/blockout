// Fork addition (2026): the floor-plan converter's store actions (apply_floor_plan / get_floor_plan); see MODIFICATIONS.md.
/**
 * `applyFloorPlanIn` builds a floor plan into the active scene in one undo
 * step (engine/floor-plan.ts does the work on a copy); a plan that doesn't
 * parse throws before anything changes. `getFloorPlanIn` reads the scene back
 * as a plan.
 */

import { applyFloorPlan, getFloorPlan, type ApplyResult, type PlanV2 } from '@engine/floor-plan'
import type { DramaStoreApi } from './drama-store'
import { arrivalHeading, placementWarning } from './collision-set'

function activeScene(api: DramaStoreApi) {
  const scene = api.scene()
  if (!scene) throw new Error('No active scene.')
  return scene
}

export function applyFloorPlanIn(api: DramaStoreApi, input: unknown): ApplyResult {
  const { scene, result } = applyFloorPlan(activeScene(api), input)
  // A cast member whose start or end is in the set is reported (collide/placement.ts); nothing moves.
  for (const id of new Set(Object.values(scene.floorPlan?.ids ?? {}))) {
    const e = scene.entities.find((x) => x.id === id)
    if (!e?.assetId.startsWith('person.')) continue
    const marks = [...(scene.blocking[0]?.tracks.find((t) => t.entityId === id)?.marks ?? [])].sort((a, b) => a.time - b.time)
    const spots = marks.length ? [...new Set([0, marks.length - 1])].map((i) => ({ position: marks[i]!.position, heading: arrivalHeading(marks, i, e.transform.rotationY), gait: marks[i]!.gait })) : [{ position: e.transform.position, heading: e.transform.rotationY, gait: 'stand' as const }]
    for (const at of spots) {
      const warning = placementWarning(scene, e, at)
      if (warning && !result.warnings.includes(warning)) result.warnings.push(warning)
    }
  }
  api.mutate('agent: apply floor plan', (doc) => {
    const i = doc.scenes.findIndex((s) => s.id === scene.id)
    if (i >= 0) doc.scenes[i] = scene
  })
  return result
}

export function getFloorPlanIn(api: DramaStoreApi): PlanV2 {
  return getFloorPlan(activeScene(api))
}
