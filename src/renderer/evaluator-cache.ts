// Fork addition (2026): one ShotEvaluator per document state, shared by the viewport and the panels; see MODIFICATIONS.md.
/**
 * An evaluator reads the scene's entities, takes and fights and the shot's
 * length, frame, take and camera. The store keeps the identity of what an edit
 * left alone (engine/share.ts), so an edit to anything else (a name, a note,
 * the light, a sound) gets the same evaluator back with all it has worked out,
 * and so does an undo. Only for documents in the store: those never change.
 */
import { ShotEvaluator } from '@engine/evaluate'
import { mocapClipVersion } from '@engine/mocap/clip'
import { mocapVersion } from '@engine/mocap/registry'
import type { Scene, Shot } from '@engine/types'

const KEEP = 8
const kept: { reads: unknown[]; evaluator: ShotEvaluator }[] = []

export function evaluatorFor(scene: Scene, shot: Shot): ShotEvaluator {
  const reads: unknown[] = [scene.entities, scene.blocking, scene.fights, shot.id, shot.duration, shot.fps, shot.aspect, shot.blockingTakeId, shot.camera, mocapClipVersion(), mocapVersion()]
  const at = kept.findIndex((k) => k.reads.every((v, i) => Object.is(v, reads[i])))
  const found = at >= 0 ? kept.splice(at, 1)[0]! : { reads, evaluator: new ShotEvaluator(scene, shot, { committed: true }) }
  kept.unshift(found)
  if (kept.length > KEEP) kept.pop()
  return found.evaluator
}
