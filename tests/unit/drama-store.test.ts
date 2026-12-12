// Fork addition (2026): the Drama Director in the store (stageDrama / updateDrama / deleteDrama, one undo step each); see MODIFICATIONS.md.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '@renderer/store'
import { dramaMetricsAsync } from '@renderer/drama-store'
import { checkMotion } from '@engine/drama/check'
import { dramaEntityId } from '@engine/drama/solve'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createProject } from '@engine/schema'
import type { DramaScript, ProjectDoc } from '@engine/types'
import { registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

const SCRIPT: DramaScript = { name: DOC.name, seed: DOC.seed, cast: DOC.cast, lines: DOC.lines, beats: DOC.beats, shots: DOC.shots }

function load(): ProjectDoc {
  const doc = createProject('Drama store')
  const { scene } = kitchen()
  doc.scenes[0] = scene
  useStore.setState({ doc, sceneId: scene.id, shotId: scene.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
  return doc
}

const scene = (): NonNullable<ReturnType<ReturnType<typeof useStore.getState>['scene']>> => useStore.getState().scene()!

describe('drama in the store', () => {
  beforeEach(() => {
    load()
  })

  it('stage then undo', () => {
    const before = structuredClone(useStore.getState().doc)
    const r = useStore.getState().stageDrama({ script: SCRIPT })
    expect(r.shots.map((s) => s.dramaShot)).toEqual(['S1', 'S2', 'S3'])
    const sc = scene()
    expect(sc.dramas).toHaveLength(1)
    expect(sc.dramas![0]!.id).toBe(r.dramaId)
    for (const s of r.shots) {
      const shot = sc.shots.find((x) => x.id === s.id)!
      expect(shot.name).toBe(s.dramaShot)
      const take = sc.blocking.find((b) => b.id === shot.blockingTakeId)!
      expect(take.tracks.some((t) => t.acting)).toBe(true)
    }
    // The cast was spawned as mocap bots, labelled; the father kept bulky.
    for (const who of ['Father', 'Mother', 'Son']) expect(sc.entities.some((e) => e.label?.text === who && e.assetId.startsWith('person.mocap'))).toBe(true)
    expect(sc.entities.find((e) => e.label?.text === 'Father')!.params?.build).toBe(1.2)
    expect(r.report.metrics).toHaveLength(3)
    useStore.getState().undo()
    expect(useStore.getState().doc).toEqual(before)
  })

  it('update rewrites only its shots', () => {
    const other = structuredClone(scene().blocking[0]!)
    const r = useStore.getState().stageDrama({ script: SCRIPT })
    const takeOf = (shotId: string): string => JSON.stringify(scene().blocking.find((b) => b.id === scene().shots.find((s) => s.id === shotId)!.blockingTakeId))
    const s1 = r.shots[0]!.id
    const before = takeOf(s1)
    useStore.getState().updateDrama(r.dramaId, { ...SCRIPT, beats: SCRIPT.beats + '\nFather nod at 2' })
    expect(takeOf(s1)).not.toBe(before)
    // The master take nobody staged is untouched.
    expect(scene().blocking.find((b) => b.id === other.id)).toEqual(other)
    expect(scene().dramas![0]!.beats).toMatch(/Father nod at 2/)
    expect(scene().shots.filter((s) => s.name === 'S1')).toHaveLength(1)
  })

  it('bad script mutates nothing', () => {
    const before = structuredClone(useStore.getState().doc)
    expect(() => useStore.getState().stageDrama({ script: { ...SCRIPT, beats: 'Sun nod' } })).toThrow(/unknown person/)
    expect(() => useStore.getState().stageDrama({ script: { ...SCRIPT, lines: [{ ...SCRIPT.lines[0]!, who: 'Nobody' }] } })).toThrow(/unknown person/)
    expect(useStore.getState().doc).toEqual(before)
    expect(useStore.getState().undoStack).toHaveLength(0)
  })

  it('places the set pieces a script brings and the scene lacks, by label, in the same step', () => {
    const doc = createProject('Empty')
    useStore.setState({ doc, sceneId: doc.scenes[0]!.id, shotId: doc.scenes[0]!.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
    const set = [
      { assetId: 'furniture.diningTable', label: 'table', x: 0, z: 0 },
      { assetId: 'furniture.chair', label: 'father chair', x: 0, z: -1.0, rotationDeg: 180 },
      { assetId: 'furniture.chair', label: 'mother chair', x: 1.0, z: 0, rotationDeg: 90 },
      { assetId: 'prop.cup', label: 'cup', x: 0.7, y: 0.76, z: 0.1 },
      { assetId: 'prop.plate', label: 'bread', x: -0.2, y: 0.76, z: -0.6 }
    ]
    const r = useStore.getState().stageDrama({ script: { ...SCRIPT, set } })
    const sc = scene()
    for (const p of set) expect(sc.entities.filter((e) => e.label?.text === p.label)).toHaveLength(1)
    expect(sc.entities.find((e) => e.label?.text === 'father chair')!.transform.rotationY).toBeCloseTo(Math.PI, 9)
    expect(r.report.warnings).toEqual([])
    useStore.getState().undo()
    expect(scene().entities).toEqual([])
  })

  it('delete forgets the drama, keeps the marks', () => {
    const r = useStore.getState().stageDrama({ script: SCRIPT })
    const takes = JSON.stringify(scene().blocking)
    useStore.getState().deleteDrama(r.dramaId)
    expect(scene().dramas ?? []).toEqual([])
    expect(JSON.stringify(scene().blocking)).toBe(takes)
  })
})

describe('drama in the store: the motion check off the main thread\'s way', () => {
  beforeEach(() => {
    load()
  })
  it('stages without the check when asked, then checks in slices that let timers run', async () => {
    const r = useStore.getState().stageDrama({ script: SCRIPT, check: false })
    expect(r.report.metrics).toEqual([])
    const sc = scene()
    const doc = sc.dramas!.find((d) => d.id === r.dramaId)!
    let ticks = 0
    const timer = setInterval(() => ticks++, 0)
    const metrics = await dramaMetricsAsync(sc, doc)
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(0)
    // The same report as the check run whole on the same drama.
    const whole = doc.shots.map((ds) => {
      const shot = sc.shots.find((x) => x.id === doc.shotIds[ds.id])!
      const id = (who: string): string => dramaEntityId(doc, who)
      return checkMotion(sc, shot, doc.lines.map((l) => ({ who: id(l.who), ...(l.to ? { to: id(l.to) } : {}), start: l.start - ds.start, end: l.end - ds.start })), 24)
    })
    expect(JSON.stringify(metrics)).toBe(JSON.stringify(whole))
  })
})
