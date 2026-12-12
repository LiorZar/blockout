// Fork addition (2026): the Drama Director's store actions (natural-motion); see MODIFICATIONS.md.
/**
 * `stageDrama` solves a drama script (`engine/drama/solve.ts`, remembered by
 * its inputs) and writes it in one undo step: the cast it lacks spawned as
 * mocap bots, one shot per storyboard shot (reused by name), each on its own
 * take holding that shot's slice of the performance, and the drama kept in
 * `scene.dramas`. `updateDrama` re-solves and rewrites that drama's takes;
 * `deleteDrama` forgets it and leaves the marks. A script's `set` pieces the
 * scene has nothing labelled as are placed in the same step. A script that doesn't
 * validate or whose beats don't parse throws before anything changes.
 */

import { checkMotion, checkMotionSteps, type MotionReport } from '@engine/drama/check'
import { validateScript } from '@engine/drama/script'
import { dramaEntityId } from '@engine/drama/solve'
import { solveDramaMemo } from '@engine/drama/solve-memo'
import type { DramaReport, DramaSolution, DramaSolveOpts } from '@engine/drama/solve'
import { newId } from '@engine/ids'
import { nextLabelColor } from '@engine/palette'
import { createEntity, createShot } from '@engine/schema'
import type { DramaDoc, DramaScript, Entity, ProjectDoc, Scene } from '@engine/types'

export interface StageDramaResult {
  dramaId: string
  shots: { id: string; dramaShot: string }[]
  report: DramaReport & { metrics: MotionReport[] }
}

/** The store's parts these actions use. */
export interface DramaStoreApi {
  scene(): Scene | null
  sceneId: string | null
  mutate(label: string, fn: (doc: ProjectDoc) => void): void
}

const FPS = 24

/** The set pieces a script brings that the scene has nothing labelled as (new entities, fixed ids so a re-solve sees the same set). */
function missingSet(scene: Scene, script: DramaScript, dramaId: string): Entity[] {
  const has = (label: string): boolean => scene.entities.some((e) => (e.label?.text || e.name).toLowerCase() === label.toLowerCase())
  const used = scene.entities.map((e) => e.label?.color).filter((c): c is string => !!c)
  return (script.set ?? [])
    .filter((p) => !has(p.label))
    .map((p, i) => {
      const e = createEntity(p.assetId, p.label, { x: p.x, y: p.y ?? 0, z: p.z })
      e.id = `${dramaId}-set${i}`
      e.transform.rotationY = ((p.rotationDeg ?? 0) * Math.PI) / 180
      if (p.scale !== undefined) e.transform.scale = p.scale
      const color = nextLabelColor(used)
      used.push(color)
      e.label = { text: p.label, color }
      return e
    })
}

function checked(script: DramaScript): DramaScript {
  const { script: ok, errors } = validateScript(script)
  if (!ok) throw new Error(`drama script: ${errors.join('; ')}`)
  return ok
}

/** Write a solution into a scene (inside a mutate): spawn the cast it lacks, make or reuse the shots, put each shot's take. */
function write(sc: Scene, doc: DramaDoc, sol: DramaSolution): void {
  const used = sc.entities.map((e) => e.label?.color).filter((c): c is string => !!c)
  for (const c of sol.spawn) {
    if (sc.entities.some((e) => e.id === sol.entityIds[c.who])) continue
    const e = createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z })
    e.id = sol.entityIds[c.who]!
    e.transform.rotationY = c.start.heading
    const params: Record<string, number | string> = {}
    if (c.build !== undefined) params.build = c.build
    if (c.height !== undefined) params.height = c.height
    if (Object.keys(params).length) e.params = params
    const color = nextLabelColor(used)
    used.push(color)
    e.label = { text: c.who, color }
    sc.entities.push(e)
  }
  for (const ds of doc.shots) {
    const take = structuredClone(sol.shotTakes.get(ds.id)!)
    let shot = sc.shots.find((s) => s.id === doc.shotIds[ds.id]) ?? sc.shots.find((s) => s.name === ds.id)
    if (!shot) {
      shot = createShot(sc, ds.id)
      sc.shots.push(shot)
    }
    shot.duration = ds.duration
    shot.fps = FPS
    const at = sc.blocking.findIndex((b) => b.id === take.id)
    if (at >= 0) sc.blocking[at] = take
    else sc.blocking.push(take)
    shot.blockingTakeId = take.id
    doc.shotIds[ds.id] = shot.id
  }
}

/** A drama's shots in the scene (one deleted since is left out), each with its lines in its own time. */
function checksOf(sc: Scene, doc: DramaDoc): { shot: Scene['shots'][number]; lines: Parameters<typeof checkMotion>[2] }[] {
  const id = (who: string): string => dramaEntityId(doc, who)
  return doc.shots.flatMap((ds) => {
    const shot = sc.shots.find((s) => s.id === doc.shotIds[ds.id])
    if (!shot) return []
    return [{ shot, lines: doc.lines.map((l) => ({ who: id(l.who), ...(l.to ? { to: id(l.to) } : {}), start: l.start - ds.start, end: l.end - ds.start })) }]
  })
}

/** The motion check of each of a drama's shots. */
function metricsOf(sc: Scene, doc: DramaDoc): MotionReport[] {
  return checksOf(sc, doc).map((c) => checkMotion(sc, c.shot, c.lines, FPS))
}

/**
 * The motion check of each of a drama's shots, a few frames at a time with the
 * event loop let run in between (the check evaluates every frame of every
 * shot: seconds on a long scene), for the panel and the MCP tools.
 */
export async function dramaMetricsAsync(sc: Scene, doc: DramaDoc, slice = 6): Promise<MotionReport[]> {
  const out: MotionReport[] = []
  for (const c of checksOf(sc, doc)) {
    const steps = checkMotionSteps(sc, c.shot, c.lines, FPS)
    for (let n = 1; ; n++) {
      const r = steps.next()
      if (r.done) {
        out.push(r.value)
        break
      }
      if (n % slice === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  return out
}

/** `check: false` leaves the report's metrics empty, for `dramaMetricsAsync` to fill without holding the main thread. */
export function stageDramaIn(api: DramaStoreApi, input: { script: DramaScript; opts?: DramaSolveOpts; check?: boolean }): StageDramaResult {
  const scene = api.scene()
  if (!scene) throw new Error('No active scene.')
  const script = checked(structuredClone(input.script))
  const doc: DramaDoc = { ...script, id: newId('drama'), shotIds: {} }
  const set = missingSet(scene, script, doc.id)
  const sol = solveDramaMemo(doc, set.length ? { ...scene, entities: [...scene.entities, ...set] } : scene, FPS, input.opts)
  let written: DramaDoc = doc
  api.mutate('stage drama', (d) => {
    const sc = d.scenes.find((s) => s.id === api.sceneId)
    if (!sc) return
    sc.entities.push(...structuredClone(set))
    write(sc, doc, sol)
    written = structuredClone(doc)
    sc.dramas = [...(sc.dramas ?? []), written]
  })
  const sc = api.scene()!
  return { dramaId: doc.id, shots: written.shots.map((s) => ({ id: written.shotIds[s.id]!, dramaShot: s.id })), report: { ...sol.report, metrics: input.check === false ? [] : metricsOf(sc, written) } }
}

export function updateDramaIn(api: DramaStoreApi, dramaId: string, input: DramaScript, opts?: DramaSolveOpts, check = true): StageDramaResult {
  const scene = api.scene()
  const old = scene?.dramas?.find((x) => x.id === dramaId)
  if (!scene || !old) throw new Error(`update_drama: no drama "${dramaId}" in this scene.`)
  const script = checked(structuredClone(input))
  const doc: DramaDoc = { ...script, id: dramaId, shotIds: { ...old.shotIds } }
  const set = missingSet(scene, script, `${dramaId}-u${scene.entities.length}`)
  const sol = solveDramaMemo(doc, set.length ? { ...scene, entities: [...scene.entities, ...set] } : scene, FPS, opts)
  api.mutate('update drama', (d) => {
    const sc = d.scenes.find((s) => s.id === api.sceneId)
    if (!sc) return
    sc.entities.push(...structuredClone(set))
    write(sc, doc, sol)
    sc.dramas = (sc.dramas ?? []).map((x) => (x.id === dramaId ? structuredClone(doc) : x))
  })
  const sc = api.scene()!
  return { dramaId, shots: doc.shots.map((s) => ({ id: doc.shotIds[s.id]!, dramaShot: s.id })), report: { ...sol.report, metrics: check ? metricsOf(sc, doc) : [] } }
}

export function deleteDramaIn(api: DramaStoreApi, dramaId: string): void {
  api.mutate('delete drama', (d) => {
    const sc = d.scenes.find((s) => s.id === api.sceneId)
    if (sc?.dramas) sc.dramas = sc.dramas.filter((x) => x.id !== dramaId)
  })
}

/** A drama's script and its report (solved again from the memo, its checks in slices), without changing anything. */
export async function dramaResult(scene: Scene, dramaId: string): Promise<{ drama: DramaDoc; report: StageDramaResult['report'] }> {
  const doc = scene.dramas?.find((x) => x.id === dramaId)
  if (!doc) throw new Error(`no drama "${dramaId}" in this scene.`)
  const sol = solveDramaMemo(doc, scene, FPS)
  return { drama: structuredClone(doc), report: { ...sol.report, metrics: await dramaMetricsAsync(scene, doc) } }
}
