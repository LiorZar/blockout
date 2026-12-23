// Fork addition (2026): apply_floor_plan / get_floor_plan over the control handler, one undo step; see MODIFICATIONS.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizePlan } from '@engine/floor-plan'
import { createProject } from '@engine/schema'
import type { ProjectDoc } from '@engine/types'
import { A } from './floor-plan-fixture'

const { useStore } = await import('@renderer/store')

type Answer = { ok: boolean; data?: unknown; error?: string }

describe('floor plan commands', () => {
  let rpc: (action: string, params: Record<string, unknown>) => Promise<Answer>
  let off: () => void
  let before: ProjectDoc

  beforeEach(async () => {
    const doc = createProject('Plan')
    const sc = doc.scenes[0]!
    useStore.setState({ doc, sceneId: sc.id, shotId: sc.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
    before = structuredClone(doc)
    let invoke: ((id: string, action: string, params: unknown) => void) | null = null
    const answers = new Map<string, (r: Answer) => void>()
    vi.stubGlobal('window', {
      blockout: { onControlCancel: () => () => undefined, onControlInvoke: (cb: typeof invoke) => ((invoke = cb), () => undefined), controlResult: (id: string, r: Answer) => answers.get(id)?.(r) }
    })
    const { registerControlHandler } = await import('@renderer/control/handler')
    off = registerControlHandler()
    rpc = (action, params) =>
      new Promise((resolve) => {
        const id = `${action}-${Math.random()}`
        answers.set(id, resolve)
        invoke!(id, action, params)
      })
  })

  afterEach(() => {
    off()
    vi.unstubAllGlobals()
  })

  it('builds the set in one undo step and reads it back', async () => {
    const r = await rpc('apply_floor_plan', { plan: JSON.stringify(A) })
    expect(r.ok, r.error).toBe(true)
    expect(r.data).toMatchObject({ walls: 4, cast: 1, shots: 3, warnings: [] })
    expect(useStore.getState().undoStack.length).toBe(1)
    const got = await rpc('get_floor_plan', {})
    expect(got.ok, got.error).toBe(true)
    expect(got.data).toEqual(normalizePlan(A))
    useStore.getState().undo()
    expect(useStore.getState().doc).toEqual(before)
  })

  it('takes the plan as an object too, and a re-apply is one more undo step', async () => {
    expect((await rpc('apply_floor_plan', { plan: A })).ok).toBe(true)
    expect((await rpc('apply_floor_plan', { plan: A })).ok).toBe(true)
    expect(useStore.getState().undoStack.length).toBe(2)
  })

  it('bad input changes nothing', async () => {
    for (const plan of [5, 'not json', { walls: 'x' }]) {
      const bad = await rpc('apply_floor_plan', { plan })
      expect(bad).toEqual({ ok: false, error: 'plan must be a floor-plan JSON object or text' })
    }
    const missing = await rpc('apply_floor_plan', {})
    expect(missing).toEqual({ ok: false, error: 'plan must be a floor-plan JSON object or text' })
    expect(useStore.getState().doc).toEqual(before)
    expect(useStore.getState().undoStack.length).toBe(0)
  })

  it('a re-apply that removes the active shot selects one that exists, and a gone selection is dropped', async () => {
    expect((await rpc('apply_floor_plan', { plan: A })).ok).toBe(true)
    const sc = useStore.getState().scene()!
    useStore.getState().selectShot(sc.shots.find((s) => s.cameraName === 'Cam B')!.id)
    useStore.setState({ selection: { kind: 'entity', entityId: sc.entities.find((e) => e.label?.text === 'Table')!.id } })
    const p = structuredClone(A)
    p.items = p.items.filter((i) => i.label !== 'Cam B' && i.label !== 'Table')
    expect((await rpc('apply_floor_plan', { plan: p })).ok).toBe(true)
    const st = useStore.getState()
    expect(st.shot()?.cameraName).toBe('Cam A')
    expect(st.selection).toBeNull()
  })

  it('needs an open project', async () => {
    useStore.setState({ doc: null, sceneId: null })
    const r = await rpc('get_floor_plan', {})
    expect(r.ok).toBe(false)
    expect(r.error).toContain('No project open')
  })
})
