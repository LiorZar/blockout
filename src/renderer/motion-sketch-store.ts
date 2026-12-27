// Fork addition (2026): store wrapper for get_motion_sketch / apply_motion_sketch (single undo step); see MODIFICATIONS.md.
/**
 * `applyMotionSketchIn` validates and merges a MotionSketchV1 payload into the
 * active scene/shot in one undo step, appending placement warnings for modified
 * person track endpoints without moving anything. `getMotionSketchIn` exports
 * the shot's tracks as MotionSketchV1 JSON.
 */

import {
  applyMotionSketch,
  getMotionSketch,
  type ApplyMotionSketchOptions,
  type ApplyMotionSketchResult,
  type GetMotionSketchOptions,
  type MotionSketchV1
} from '@engine/motion-sketch'
import { shotIn } from '@engine/shots'
import type { Scene, Shot } from '@engine/types'
import type { DramaStoreApi } from './drama-store'
import { arrivalHeading, placementWarning } from './collision-set'
import { customAnimList } from './viewport/custom-anim'

function activeSceneAndShot(api: DramaStoreApi, shotId: string | null | undefined): { scene: Scene; shot: Shot } {
  const scene = api.scene()
  if (!scene) throw new Error('No active scene.')
  const shot = shotId ? shotIn(scene, shotId) : scene.shots[0]
  if (!shot) throw new Error(shotId ? `No shot "${shotId}" in the current scene.` : 'No active shot.')
  return { scene, shot }
}

export function getMotionSketchIn(
  api: DramaStoreApi,
  shotId: string | null | undefined,
  opts?: GetMotionSketchOptions
): MotionSketchV1 {
  const { scene, shot } = activeSceneAndShot(api, shotId)
  return getMotionSketch(scene, shot, opts)
}

export function applyMotionSketchIn(
  api: DramaStoreApi,
  shotId: string | null | undefined,
  input: unknown,
  opts?: ApplyMotionSketchOptions
): ApplyMotionSketchResult {
  const { scene, shot } = activeSceneAndShot(api, shotId)
  let entityClips = opts?.entityClips
  if (!entityClips) {
    const map = new Map<string, ReadonlySet<string>>()
    for (const e of scene.entities) {
      if (!e.assetId.startsWith('custom.')) continue
      const names = customAnimList(e.id).map((c) => c.name)
      if (names.length > 0) map.set(e.id, new Set(names))
    }
    if (map.size > 0) entityClips = map
  }
  const { scene: next, result } = applyMotionSketch(scene, shot.id, input, {
    ...opts,
    ...(entityClips ? { entityClips } : {})
  })

  // Report set-collision placement warnings for modified actor track endpoints; nothing moves.
  const parsed = typeof input === 'string' ? JSON.parse(input) : input
  const touchedIds = new Set<string>(
    Array.isArray(parsed?.tracks)
      ? parsed.tracks.map((t: { entityId?: unknown }) => (typeof t?.entityId === 'string' ? t.entityId : '')).filter(Boolean)
      : []
  )
  const take = next.blocking.find((b) => b.id === shot.blockingTakeId) ?? next.blocking[0]
  for (const id of touchedIds) {
    const e = next.entities.find((x) => x.id === id)
    if (!e?.assetId.startsWith('person.')) continue
    const marks = [...(take?.tracks.find((t) => t.entityId === id)?.marks ?? [])].sort((a, b) => a.time - b.time)
    if (marks.length === 0) continue
    const endpoints = [...new Set([0, marks.length - 1])]
    for (const i of endpoints) {
      const m = marks[i]!
      const warning = placementWarning(next, e, {
        position: m.position,
        heading: arrivalHeading(marks, i, e.transform.rotationY),
        gait: m.gait
      })
      if (warning && !result.warnings.includes(warning)) result.warnings.push(warning)
    }
  }

  api.mutate('agent: apply motion sketch', (doc) => {
    const i = doc.scenes.findIndex((s) => s.id === next.id)
    if (i >= 0) doc.scenes[i] = next
  })
  return result
}
