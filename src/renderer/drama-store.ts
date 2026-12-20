// Fork addition (2026): the Drama Director's store actions (natural-motion); see MODIFICATIONS.md.
/**
 * `stageDrama` solves a drama script (`engine/drama/solve.ts`, remembered by
 * its inputs) and writes it in one undo step: the cast it lacks spawned as
 * mocap bots, one owned shot per storyboard shot, each on its own
 * take holding that shot's slice of the performance, and the drama kept in
 * `scene.dramas`. `updateDrama` re-solves and rewrites that drama's takes;
 * `deleteDrama` forgets it and leaves the marks. A script's `set` pieces the
 * scene has nothing labelled as are placed in the same step. A script that doesn't
 * validate or whose beats don't parse throws before anything changes.
 */

import { setBoxes } from './camera-view'
import { dramaSolids, dramaSupports, framingIssues } from './drama-geometry'
import { checkMotion, checkMotionSteps, storeSwings, takeKey, type MotionReport } from '@engine/drama/check'
import type { CollisionSet } from '@engine/collide/set'
import { collisionSet } from './collision-set'
import { validateScript } from '@engine/drama/script'
import { dramaEntityId } from '@engine/drama/solve'
import { solveDramaMemo } from '@engine/drama/solve-memo'
import type { DramaReport, DramaSolution, DramaSolveOpts } from '@engine/drama/solve'
import { newId } from '@engine/ids'
import { dramaScene, prepareDrama } from './drama-bindings'
import { audioOnlyChange } from './sound/drama-audio'
import type { DramaDoc, DramaScript, ProjectDoc, Scene, Shot } from '@engine/types'

export interface StageDramaResult {
  dramaId: string
  entityIds: Record<string, string>
  shots: { id: string; dramaShot: string }[]
  report: DramaReport & { metrics: MotionReport[] }
  /** Fork (sound): only the lines' voice files changed: nothing was solved, the takes are as they were. */
  audioOnly?: true
}

/** The store's parts these actions use. */
export interface DramaStoreApi {
  scene(): Scene | null
  sceneId: string | null
  mutate(label: string, fn: (doc: ProjectDoc) => void): void
}

const FPS = 24

function checked(script: DramaScript): DramaScript {
  const { script: ok, errors } = validateScript(script)
  if (!ok) throw new Error(`drama script: ${errors.join('; ')}`)
  return ok
}

function write(sc: Scene, doc: DramaDoc, sol: DramaSolution): void {
  for (const ds of doc.shots) {
    const take = structuredClone(sol.shotTakes.get(ds.id)!)
    take.id = doc.takeIds![ds.id]!
    take.dramaEntities = [...Object.values(doc.bindings!), ...Object.values(doc.setIds!)]
    const at = sc.blocking.findIndex((b) => b.id === take.id)
    if (at >= 0) sc.blocking[at] = take
    else sc.blocking.push(take)
  }
}

export function checksOf(sc: Scene, doc: DramaDoc) {
  const id = (who: string): string => dramaEntityId(doc, who)
  return doc.shots.map((ds) => {
    const shotId = doc.shotIds[ds.id] ?? ds.id
    const shot = sc.shots.find((s) => s.id === shotId)
    const lines = doc.lines.map((l) => ({ ...l, who: id(l.who), to: l.to ? id(l.to) : undefined, start: l.start - ds.start, end: l.end - ds.start }))
    return { shotId, shot, lines }
  })
}

/** Fork (collide/): the set a shot's take is checked against. */
function setOf(sc: Scene, shot: Shot): CollisionSet {
  return collisionSet(sc, sc.blocking.find((b) => b.id === shot.blockingTakeId) ?? sc.blocking[0])
}

function unavailable(shotId: string): MotionReport {
  return { shotId, pass: false, status: 'unavailable', metrics: [], note: 'Missing drama shot ' + shotId }
}

function metricsOf(sc: Scene, doc: DramaDoc): MotionReport[] {
  return checksOf(sc, doc).map((c) => c.shot ? checkMotion(sc, c.shot, c.lines, c.shot.fps, { collision: setOf(sc, c.shot) }) : unavailable(c.shotId))
}

/**
 * The motion check of each of a drama's shots, a few frames at a time with the
 * event loop let run in between (the check evaluates every frame of every
 * shot: seconds on a long scene), for the panel and the MCP tools.
 */
export async function dramaMetricsAsync(sc: Scene, doc: DramaDoc, slice = 6): Promise<MotionReport[]> {
  const out: MotionReport[] = []
  for (const c of checksOf(sc, doc)) {
    if (!c.shot) {
      out.push(unavailable(c.shotId))
      continue
    }
    const steps = checkMotionSteps(sc, c.shot, c.lines, c.shot.fps, { collision: setOf(sc, c.shot) })
    for (let n = 1; ; n++) {
      const r = steps.next()
      if (r.done) {
        if (c.shot.camera.marks.length) r.value.framing = framingIssues(sc, c.shot, doc, setBoxes(sc, c.shot))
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
  return stage(api, scene, input.script, input.check ?? true, input.opts)
}

export function updateDramaIn(api: DramaStoreApi, dramaId: string, input: DramaScript, opts?: DramaSolveOpts, check = true): StageDramaResult {
  const scene = api.scene()
  const old = scene?.dramas?.find((x) => x.id === dramaId)
  if (!scene || !old) throw new Error(`update_drama: no drama "${dramaId}" in this scene.`)
  // Fork (sound): adding voices doesn't restage: a re-solve could change motion that was already judged.
  if (audioOnlyChange(old, input)) return writeVoices(api, old, checked(structuredClone(input)))
  return stage(api, scene, input, check, opts, old)
}

/** Fork (sound): the lines' `audio` written into the drama, one undo step, and nothing else. */
function writeVoices(api: DramaStoreApi, old: DramaDoc, input: DramaScript): StageDramaResult {
  let written = false
  api.mutate('drama voices', (d) => {
    const drama = d.scenes.find((s) => s.id === api.sceneId)?.dramas?.find((x) => x.id === old.id)
    if (!drama) return
    for (const line of drama.lines) {
      const audio = input.lines.find((l) => l.id === line.id)?.audio
      if (audio) line.audio = audio
      else delete line.audio
    }
    written = true
  })
  if (!written) throw new Error('Drama voices could not be written while editing is locked.')
  return {
    dramaId: old.id,
    entityIds: Object.fromEntries(old.cast.map((c) => [c.who, dramaEntityId(old, c.who)])),
    shots: old.shots.map((s) => ({ id: old.shotIds[s.id]!, dramaShot: s.id })),
    report: { warnings: [], did: ['voices'], metrics: [] },
    audioOnly: true
  }
}

function stage(api: DramaStoreApi, scene: Scene, input: DramaScript, check: boolean, opts?: DramaSolveOpts, old?: DramaDoc): StageDramaResult {
  const script = checked(structuredClone(input))
  const doc: DramaDoc = { ...script, id: old?.id ?? newId('drama'), shotIds: {}, bindings: undefined, takeIds: undefined, setIds: undefined }
  const sc = prepareDrama(scene, doc, old)
  const proposed = dramaScene(sc, doc)
  const set = collisionSet(proposed, undefined)
  const sol = solveDramaMemo(doc, proposed, FPS, { supports: dramaSupports(proposed), solids: dramaSolids(proposed, set), collision: set, ...opts })
  write(sc, doc, sol)
  sc.dramas = old ? sc.dramas!.map((d) => d.id === old.id ? doc : d) : [...(sc.dramas ?? []), doc]
  // Fork (collide/): the check settles the staged bots' arms out of their bodies and plans their ways out of the table; both go into the takes.
  const metrics = check ? metricsOf(sc, doc) : []
  storeSwings(sc, metrics)
  for (const r of metrics) {
    delete r.swings
    delete r.restWays
  }
  let written = false
  api.mutate(old ? 'update drama' : 'stage drama', (d) => {
    const at = d.scenes.findIndex((s) => s.id === api.sceneId)
    if (at < 0) return
    d.scenes[at] = sc
    written = true
  })
  if (!written) throw new Error('Drama could not be written while editing is locked.')
  return { dramaId: doc.id, entityIds: sol.entityIds, shots: doc.shots.map((s) => ({ id: doc.shotIds[s.id]!, dramaShot: s.id })), report: { ...sol.report, metrics } }
}

/**
 * Fork (collide/): the arm swings (and ways out of the table) a drama's check settled (`dramaMetricsAsync`
 * on `checked`) written into the scene's takes, one undo step, where a take is
 * still the one the check read; the reports lose them either way.
 */
export function settleDramaSwingsIn(api: DramaStoreApi, checked: Scene, reports: MotionReport[]): void {
  const scene = api.scene()
  const fresh = scene ? reports.filter((r) => takeKey(scene, r.shotId) !== undefined && takeKey(scene, r.shotId) === takeKey(checked, r.shotId)) : []
  if (scene && storeSwings(scene, fresh, false))
    api.mutate('settle arms', (d) => {
      const at = d.scenes.find((x) => x.id === api.sceneId)
      if (at) storeSwings(at, fresh)
    })
  for (const r of reports) {
    delete r.swings
    delete r.restWays
  }
}

export function deleteDramaIn(api: DramaStoreApi, dramaId: string): void {
  api.mutate('delete drama', (d) => {
    const sc = d.scenes.find((s) => s.id === api.sceneId)
    if (sc?.dramas) sc.dramas = sc.dramas.filter((x) => x.id !== dramaId)
  })
}

/** A drama's script and its report (solved again from the memo, its checks in slices), without changing anything. */
export async function dramaResult(scene: Scene, dramaId: string): Promise<{ drama: DramaDoc; entityIds: Record<string, string>; report: StageDramaResult['report'] }> {
  const doc = scene.dramas?.find((x) => x.id === dramaId)
  if (!doc) throw new Error(`no drama "${dramaId}" in this scene.`)
  const set = collisionSet(dramaScene(scene, doc), undefined)
  const sol = solveDramaMemo(doc, dramaScene(scene, doc), FPS, { supports: dramaSupports(scene), solids: dramaSolids(scene, set), collision: set })
  return { drama: structuredClone(doc), entityIds: sol.entityIds, report: { ...sol.report, metrics: await dramaMetricsAsync(scene, doc) } }
}
