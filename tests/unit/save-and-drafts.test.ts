// Fork addition (2026): saving, drafts edited like shots, and duplicating a selection; see MODIFICATIONS.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shotIn } from '@engine/shots'
import { createCameraMark, createEntity, createProject } from '@engine/schema'
import { saveOpenProject } from '@renderer/save'
import { useStore } from '@renderer/store'

const st = (): ReturnType<typeof useStore.getState> => useStore.getState()
let write: (folder: string, json: string) => Promise<boolean>

beforeEach(() => {
  const doc = createProject('save')
  const scene = doc.scenes[0]!
  scene.shots[0]!.camera.marks = [createCameraMark({ x: 0, y: 1.6, z: 5 }, 0, 0, 0, 35)]
  scene.drafts = [{ ...structuredClone(scene.shots[0]!), id: 'draft-1', name: 'Draft', draftOf: scene.shots[0]!.id }]
  useStore.setState({ doc, projectFolder: 'P', sceneId: scene.id, shotId: scene.shots[0]!.id, time: 0, dirty: true, undoStack: [], redoStack: [], selection: null, toasts: [] })
  write = async () => true
  vi.stubGlobal('window', { blockout: { saveProject: (f: string, j: string) => write(f, j) }, setTimeout: () => 0 })
})
afterEach(() => vi.unstubAllGlobals())

describe('saveOpenProject', () => {
  it('saves and clears the unsaved mark', async () => {
    const seen: string[] = []
    write = async (folder, json) => (seen.push(folder, JSON.parse(json).name), true)
    expect(await saveOpenProject()).toEqual({ ok: true })
    expect(seen).toEqual(['P', 'save'])
    expect(st().dirty).toBe(false)
  })

  it('a failed save says so and stays unsaved', async () => {
    write = async () => {
      throw new Error('disk full')
    }
    const res = await saveOpenProject()
    expect(res).toEqual({ ok: false, error: 'Not saved: disk full' })
    expect(st().dirty).toBe(true)
    expect(st().toasts.map((t) => t.text)).toEqual(['Not saved: disk full'])
  })

  it('an edit made while it is being written stays unsaved', async () => {
    write = async () => {
      st().mutate('late', (d) => void (d.name = 'later'))
      return true
    }
    expect((await saveOpenProject()).ok).toBe(true)
    expect(st().dirty).toBe(true)
    write = async () => true
    await saveOpenProject()
    expect(st().dirty).toBe(false)
  })
})

describe('an open draft', () => {
  it('takes the marks dropped on it, and its shot is left alone', () => {
    useStore.setState({ shotId: 'draft-1' })
    const scene = (): NonNullable<ReturnType<ReturnType<typeof st>['scene']>> => st().scene()!
    const main = scene().shots[0]!
    const man = st().addEntity('person.man', { x: 0, y: 0, z: 0 })
    st().dropCameraMark({ x: 2, y: 1.6, z: 5 }, 0, 0, 50)
    st().dropActorMark(man, { x: 1, y: 0, z: 0 })
    expect(shotIn(scene(), 'draft-1')!.camera.marks.length).toBeGreaterThan(0)
    expect(shotIn(scene(), 'draft-1')!.camera.marks.at(-1)!.focalLength).toBe(50)
    expect(scene().shots[0]).toBe(main)
    const take = scene().blocking.find((b) => b.id === shotIn(scene(), 'draft-1')!.blockingTakeId)!
    expect(take.tracks.find((t) => t.entityId === man)?.marks).toHaveLength(1)
  })
})

describe('duplicateEntities', () => {
  it('copies turn, scale, build and model beside the originals, as one undo step, and selects the copies', () => {
    const [a, b] = [createEntity('person.man', 'Man', { x: 0, y: 0, z: 0 }), createEntity('prim.cube', 'Cube', { x: 3, y: 1, z: 0 })]
    Object.assign(a, { params: { height: 1.1 }, label: { text: 'HERO', color: '#e5484d' }, attachedTo: b.id, attachedLocal: { x: 0, y: 1, z: 0, rotY: 0 } })
    a.transform.rotationY = 1.2
    b.transform.scale = 2.5
    b.sourceFile = 'assets/x.glb'
    st().mutate('cast', (d) => void d.scenes[0]!.entities.push(a, b))
    const steps = st().undoStack.length
    const ids = st().duplicateEntities([a.id, b.id], { x: 0.8, z: 0.8 })
    expect(st().undoStack).toHaveLength(steps + 1)
    expect(st().selection).toEqual({ kind: 'entities', entityIds: ids })
    const [ca, cb] = ids.map((id) => st().scene()!.entities.find((e) => e.id === id)!)
    expect(ca).toMatchObject({ params: { height: 1.1 }, transform: { rotationY: 1.2, position: { x: 0.8, y: 0, z: 0.8 } }, label: { text: 'HERO 2' } })
    expect(ca!.label!.color).not.toBe('#e5484d')
    expect(ca!.attachedTo).toBeUndefined()
    expect(cb).toMatchObject({ sourceFile: 'assets/x.glb', transform: { scale: 2.5, position: { x: 3.8, y: 1, z: 0.8 } } })
    st().undo()
    expect(st().scene()!.entities).toHaveLength(2)
  })
})
