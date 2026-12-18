// Fork addition (2026): the drama test scene on the real Y Bot / X Bot and library clips passes every motion goal (skipped without the local library; nothing from it is stored); see MODIFICATIONS.md.
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { registerClipTake, registerMocapTemplate } from '@renderer/mocap/library'
import { checkMotion, storeSwings } from '@engine/drama/check'
import { validateScript } from '@engine/drama/script'
import { solveDrama } from '@engine/drama/solve'
import { segmentHits, solidsFor } from '@engine/drama/clearance'
import { toWorld } from '@engine/skeleton'
import { ShotEvaluator } from '@engine/evaluate'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity, createProject } from '@engine/schema'
import type { DramaDoc, Scene, Shot } from '@engine/types'
import { mocapLibraryDir, parseMocapManifest } from '../../src/shared/mocap-library'

const LIBRARY = mocapLibraryDir()
const HAS_LIBRARY = existsSync(join(LIBRARY, 'manifest.json'))
const BODY = { male: 'person.mocapMale', female: 'person.mocapFemale' } as const
const FIXTURE = resolve(__dirname, '../fixtures/drama/dialogue-test.json')

function parse(file: string): ReturnType<FBXLoader['parse']> {
  const buf = readFileSync(join(LIBRARY, file))
  return new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '')
}

beforeAll(() => {
  if (!HAS_LIBRARY) return
  const manifest = parseMocapManifest(JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')))!
  for (const body of ['male', 'female'] as const) {
    const c = manifest.characters.find((x) => x.body === body)!
    registerMocapTemplate(BODY[body], parse(c.file), c.name)
  }
  for (const c of manifest.clips) registerClipTake(c.key, parse(c.file), BODY.male, { fps: c.fps, loop: c.loop, inPlace: c.inPlace })
}, 600_000)

afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

/** The test scene's set placed in a fresh scene. */
function sceneOf(doc: DramaDoc): Scene {
  const scene = createProject('Drama real').scenes[0]!
  for (const [i, p] of (doc.set ?? []).entries()) {
    const e = { ...createEntity(p.assetId, p.label, { x: p.x, y: p.y ?? 0, z: p.z }), id: `set${i}` }
    e.transform.rotationY = ((p.rotationDeg ?? 0) * Math.PI) / 180
    e.label = { text: p.label, color: '#888888' }
    scene.entities.push(e)
  }
  return scene
}

describe.skipIf(!HAS_LIBRARY)('the drama test scene on the real library', () => {
  it('passes every motion goal on every shot, both bots', () => {
    const { script, errors } = validateScript(JSON.parse(readFileSync(FIXTURE, 'utf-8')))
    expect(errors).toEqual([])
    const doc: DramaDoc = { ...script!, id: 'real', shotIds: {} }
    const scene = sceneOf(doc)
    const t0 = performance.now()
    const sol = solveDrama(doc, scene, 24)
    const solveMs = performance.now() - t0
    console.log(`[drama-real] solve ${solveMs.toFixed(0)} ms; warnings: ${JSON.stringify(sol.report.warnings)}`)
    const s: Scene = structuredClone(scene)
    for (const c of sol.spawn) {
      const e = { ...createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z }), id: sol.entityIds[c.who]! }
      if (c.build !== undefined) e.params = { build: c.build }
      s.entities.push(e)
    }
    const failures: string[] = []
    let glideMs = 0
    for (const ds of doc.shots) {
      const take = sol.shotTakes.get(ds.id)!
      s.blocking.push(take)
      const shot: Shot = { ...s.shots[0]!, id: `shot-${ds.id}`, duration: ds.duration, blockingTakeId: take.id }
      const lines = doc.lines.map((l) => ({ ...l, who: sol.entityIds[l.who]!, ...(l.to ? { to: sol.entityIds[l.to]! } : {}), start: l.start - ds.start, end: l.end - ds.start }))
      // The timeline lists glides on every edit (a fresh evaluator, the clip caches warm): it must stay cheap.
      new ShotEvaluator(s, shot).glides()
      const g0 = performance.now()
      new ShotEvaluator(s, shot).glides()
      glideMs = Math.max(glideMs, performance.now() - g0)
      const report = checkMotion(s, shot, lines)
      // Fork (collide/): the arm swings the check settled, stored in the take, pose the arms as it measured them.
      s.shots.push(shot)
      if (storeSwings(s, [report])) {
        const again = checkMotion(s, shot, lines)
        console.log(`[drama-real] ${ds.id} swings: ${report.swings!.length} runs, ${report.swings!.reduce((n, r) => n + r.angles.length, 0)} frames`)
        if (JSON.stringify(again.swings) !== JSON.stringify(report.swings)) failures.push(`${ds.id} swings change on a re-check`)
        if (!again.metrics.find((m) => m.id === 'self')!.pass) failures.push(`${ds.id} self fails with its swings stored`)
      }
      const ev = new ShotEvaluator(s, shot)
      const table = solidsFor(s).find((b) => b.name === 'table')!
      const clashes = new Map<string, number[]>()
      for (let f = 0; f < Math.round(shot.duration * shot.fps); f++) {
        const t = f / shot.fps
        const states = ev.evaluateEntities(t)
        for (const id of Object.values(sol.entityIds)) {
          const st = states.find((v) => v.entityId === id)!
          const { frames, points } = ev.finalPoseAt(id, t, states)!
          for (const [key, a, b] of [
            ['torso', points.pelvis, points.chest],
            ['left', toWorld(frames.hipL.p, st.position, st.heading, 1), points.kneeL],
            ['right', toWorld(frames.hipR.p, st.position, st.heading, 1), points.kneeR]
          ] as const) if (segmentHits(table, a, b, 0, true)) {
            const label = id + ' ' + key
            const hits = clashes.get(label) ?? []
            hits.push(f)
            clashes.set(label, hits)
          }
        }
      }
      for (const [key, hits] of clashes) {
        failures.push(`${ds.id} ${key} crosses table at frames ${hits[0]}–${hits.at(-1)}`)
      }
      for (const m of report.metrics) {
        console.log(`[drama-real] ${ds.id} ${m.id}: worst ${m.worst.toFixed(3)} / ${m.limit} ${m.pass ? 'pass' : 'FAIL'}${m.where ? ` (${m.where.entityId} @ ${m.where.t.toFixed(2)} s)` : ''} ${m.note}`)
        if (!m.pass) failures.push(`${ds.id} ${m.id} ${m.worst.toFixed(3)}`)
      }
    }
    expect(sol.report.warnings).toEqual([])
    expect(failures).toEqual([])
    expect(solveMs).toBeLessThan(1000)
    console.log(`[drama-real] glides ≤ ${glideMs.toFixed(0)} ms a shot`)
    expect(glideMs).toBeLessThan(150)
  }, 600_000)
})
