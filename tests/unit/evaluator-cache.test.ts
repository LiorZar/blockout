// Fork addition (2026): one evaluator per document state, and what it keeps across an edit; see MODIFICATIONS.md.
import { beforeEach, describe, expect, it } from 'vitest'
import { ShotEvaluator } from '@engine/evaluate'
import { createActorMark, createEntity, createProject } from '@engine/schema'
import type { ProjectDoc } from '@engine/types'
import { evaluatorFor } from '@renderer/evaluator-cache'
import { useStore } from '@renderer/store'

const st = (): ReturnType<typeof useStore.getState> => useStore.getState()
const current = (): ShotEvaluator => evaluatorFor(st().scene()!, st().shot()!)

function load(): { walker: string; other: string } {
  const doc: ProjectDoc = createProject('cache')
  const scene = doc.scenes[0]!
  const walker = createEntity('person.man', 'Walker', { x: 0, y: 0, z: 0 })
  const other = createEntity('person.woman', 'Other', { x: 3, y: 0, z: 0 })
  scene.entities.push(walker, other)
  scene.blocking[0]!.tracks = [walker, other].map((e) => ({
    entityId: e.id,
    marks: [0, 2, 4].map((t) => createActorMark({ x: e.transform.position.x, y: 0, z: t }, t, 'walk'))
  }))
  useStore.setState({ doc, sceneId: scene.id, shotId: scene.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
  return { walker: walker.id, other: other.id }
}

describe('evaluatorFor', () => {
  let ids: ReturnType<typeof load>
  beforeEach(() => {
    ids = load()
  })

  it('stays through an edit it does not read, changes with one it does, and comes back on undo', () => {
    const before = current()
    st().mutate('rename', (doc) => void (doc.scenes[0]!.name = 'Renamed'))
    st().mutate('notes', (doc) => void (doc.scenes[0]!.shots[0]!.notes = 'x'))
    expect(current()).toBe(before)
    st().mutate('move mark', (doc) => void (doc.scenes[0]!.blocking[0]!.tracks[0]!.marks[1]!.position.x = 1))
    const after = current()
    expect(after).not.toBe(before)
    st().undo()
    expect(current()).toBe(before)
    st().redo()
    expect(current()).toBe(after)
  })

  it('states are those of a fresh evaluator after a run of edits', () => {
    for (let i = 0; i < 5; i++) {
      st().mutate(`edit ${i}`, (doc) => {
        const m = doc.scenes[0]!.blocking[0]!.tracks[i % 2]!.marks[1]!
        m.position.x += 0.3
        if (i === 3) m.via = [{ x: 2, y: 0, z: 1 }]
      })
      const fresh = new ShotEvaluator(structuredClone(st().scene()!), structuredClone(st().shot()!))
      for (const t of [0, 0.7, 2, 3.1, 5]) expect(current().evaluate(t)).toEqual(fresh.evaluate(t))
    }
  })

  it("a bot's samples outlive an edit elsewhere, not one of its own track, body or the shot's length", () => {
    const memo = (id: string): object => current().plantMemo(id, 'view')
    const walker = memo(ids.walker)
    const other = memo(ids.other)
    st().mutate('move other', (doc) => void (doc.scenes[0]!.blocking[0]!.tracks[1]!.marks[1]!.position.x += 1))
    expect(memo(ids.walker)).toBe(walker)
    expect(memo(ids.other)).not.toBe(other)
    st().mutate('height', (doc) => void (doc.scenes[0]!.entities[0]!.params = { height: 1.1 }))
    const taller = memo(ids.walker)
    expect(taller).not.toBe(walker)
    st().mutate('duration', (doc) => void (doc.scenes[0]!.shots[0]!.duration += 1))
    expect(memo(ids.walker)).not.toBe(taller)
  })

  it('a bot that sits, rides or holds something starts over with every evaluator, and so does one on a working copy', () => {
    const memo = (): object => current().plantMemo(ids.walker, 'view')
    const edit = (label: string): void => st().mutate(label, (doc) => void (doc.scenes[0]!.blocking[0]!.tracks[1]!.marks[1]!.position.x += 1))
    st().mutate('sit', (doc) => void (doc.scenes[0]!.blocking[0]!.tracks[0]!.marks[2]!.gait = 'sit'))
    let was = memo()
    edit('a')
    expect(memo()).not.toBe(was)
    st().mutate('ride', (doc) => {
      const [walker, other] = doc.scenes[0]!.entities
      doc.scenes[0]!.blocking[0]!.tracks[0]!.marks[2]!.gait = 'walk'
      walker!.attachedTo = other!.id
      walker!.attachedLocal = { x: 1, y: 0, z: 0, rotY: 0 }
    })
    was = memo()
    edit('b')
    expect(memo()).not.toBe(was)
    const scene = st().scene()!
    const copy = (): object => new ShotEvaluator(scene, st().shot()!).plantMemo(ids.other, 'view')
    expect(copy()).not.toBe(copy())
  })
})

describe('store.mutate', () => {
  it('an edit that changes nothing is no undo step and leaves the project clean', () => {
    load()
    useStore.setState({ dirty: false })
    const { doc } = st()
    st().mutate('nothing', (d) => void (d.scenes[0]!.name = `${d.scenes[0]!.name}`))
    expect(st().doc).toBe(doc)
    expect(st().dirty).toBe(false)
    expect(st().undoStack).toHaveLength(0)
  })

  it('undo and redo give the very documents back', () => {
    load()
    const first = st().doc
    st().mutate('a', (d) => void (d.scenes[0]!.name = 'A'))
    const second = st().doc
    st().mutate('b', (d) => void (d.scenes[0]!.name = 'B'))
    st().undo()
    expect(st().doc).toBe(second)
    st().undo()
    expect(st().doc).toBe(first)
    st().redo()
    expect(st().doc).toBe(second)
  })
})

describe('vehicle warnings', () => {
  it('blame the leg that jumps, not the slow one beside it', () => {
    const doc = createProject('car')
    const scene = doc.scenes[0]!
    const car = createEntity('vehicle.sedan', 'Car', { x: 0, y: 0, z: 0 })
    scene.entities.push(car)
    scene.shots[0]!.duration = 4
    scene.blocking[0]!.tracks = [{ entityId: car.id, marks: [[0, 0], [2, 2], [2.2, 52], [4, 54]].map(([t, z]) => ({ ...createActorMark({ x: 0, y: 0, z: z! }, t!, 'walk'), id: `m${t}` })) }]
    const warned = new ShotEvaluator(scene, scene.shots[0]!).warnings()
    expect(warned.length).toBeGreaterThanOrEqual(2)
    expect(new Set(warned.map((w) => w.toMarkId))).toEqual(new Set(['m2.2']))
  })
})
