// Fork addition (2026): remembered drama solves, keyed by everything a solve reads (natural-motion); see MODIFICATIONS.md.
/**
 * As the fight solves (`fight/solve-memo.ts`): the last 16 solutions, by
 * the drama, the scene's entities a solve reads (the cast's bodies, the
 * seats and props by label), the fps, the options, and the loaded bots and
 * clips. A read returns a copy.
 *
 * PURE and deterministic. Not on the `state(t)` path.
 */

import { mocapClipVersion } from '../mocap/clip'
import { mocapVersion } from '../mocap/registry'
import type { DramaDoc, Scene } from '../types'
import { solveDrama, type DramaSolution, type DramaSolveOpts } from './solve'

const SOLVES = new Map<string, DramaSolution>()
const KEPT = 16

/** Everything a drama solve reads, as one string. */
export function dramaSolveKey(doc: DramaDoc, scene: Scene, fps: number, opts: DramaSolveOpts = {}): string {
  const solved: Partial<DramaDoc> = { ...doc }
  delete solved.shotIds
  const set = scene.entities.map((e) => [e.id, e.assetId, e.label?.text ?? e.name, e.params ?? null, e.transform, e.excludeFromExport, e.heldBy])
  return JSON.stringify([solved, set, fps, { supports: opts.supports, solids: opts.solids, acting: opts.acting ?? true, living: opts.living ?? true, collision: opts.collision?.key ?? null }, mocapVersion(), mocapClipVersion()])
}

/** A copy of the solution remembered under `key`, if there is one. */
export function knownDramaSolve(key: string): DramaSolution | undefined {
  const known = SOLVES.get(key)
  if (!known) return undefined
  SOLVES.delete(key)
  SOLVES.set(key, known)
  return structuredClone(known)
}

/** Remember a solution under `key` (a copy). */
export function rememberDramaSolve(key: string, sol: DramaSolution): void {
  SOLVES.delete(key)
  if (SOLVES.size >= KEPT) SOLVES.delete(SOLVES.keys().next().value!)
  SOLVES.set(key, structuredClone(sol))
}

/** A drama's solution: remembered, or solved and remembered. */
export function solveDramaMemo(doc: DramaDoc, scene: Scene, fps: number, opts: DramaSolveOpts = {}): DramaSolution {
  const key = dramaSolveKey(doc, scene, fps, opts)
  const known = knownDramaSolve(key)
  if (known) return known
  const sol = solveDrama(doc, scene, fps, opts)
  rememberDramaSolve(key, sol)
  return sol
}
