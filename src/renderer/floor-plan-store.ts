// Fork addition (2026): the floor-plan converter's store actions (apply_floor_plan / get_floor_plan); see MODIFICATIONS.md.
/**
 * `applyFloorPlanIn` builds a floor plan into the active scene in one undo
 * step (engine/floor-plan.ts does the work on a copy); a plan that doesn't
 * parse throws before anything changes. `getFloorPlanIn` reads the scene back
 * as a plan.
 */

import { applyFloorPlan, getFloorPlan, type ApplyResult, type PlanV2 } from '@engine/floor-plan'
import type { DramaStoreApi } from './drama-store'

function activeScene(api: DramaStoreApi) {
  const scene = api.scene()
  if (!scene) throw new Error('No active scene.')
  return scene
}

export function applyFloorPlanIn(api: DramaStoreApi, input: unknown): ApplyResult {
  const { scene, result } = applyFloorPlan(activeScene(api), input)
  api.mutate('agent: apply floor plan', (doc) => {
    const i = doc.scenes.findIndex((s) => s.id === scene.id)
    if (i >= 0) doc.scenes[i] = scene
  })
  return result
}

export function getFloorPlanIn(api: DramaStoreApi): PlanV2 {
  return getFloorPlan(activeScene(api))
}
