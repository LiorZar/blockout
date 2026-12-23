// Fork addition (2026): a body placed into the set is reported, never moved (floor plans, MCP moves); see MODIFICATIONS.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { boxTris, triMesh } from '@engine/collide/mesh'
import { bodyInSet } from '@engine/collide/placement'
import type { CollisionSet } from '@engine/collide/set'
import { createEntity, createProject } from '@engine/schema'
import type { ProjectDoc } from '@engine/types'
import { A } from './floor-plan-fixture'

const { useStore } = await import('@renderer/store')

/** A wall box from x0 to x0 + 0.3, 2.5 m high, 3 m long. */
const wall = (x0: number): CollisionSet => ({ key: `wall-${x0}`, pieces: [{ entityId: 'wall', name: 'Wall', mesh: triMesh(boxTris({ x: x0, y: 0, z: -1.5 }, { x: x0 + 0.3, y: 2.5, z: 1.5 })) }] })

describe('bodyInSet', () => {
  const man = createEntity('person.mannequinMale', 'Man', { x: 0, y: 0, z: 0 })

  it('finds a body standing in a wall', () => {
    const rows = bodyInSet(wall(0.05), man, { position: { x: 0, y: 0, z: 0 }, heading: 0, gait: 'stand' })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.b).toBe('wall')
    expect(rows[0]!.overlapCm).toBeGreaterThan(1)
  })

  it('finds nothing at a clear spot, nor for a walk mark that clears it at rest', () => {
    expect(bodyInSet(wall(1), man, { position: { x: 0, y: 0, z: 0 }, heading: 0, gait: 'stand' })).toEqual([])
    expect(bodyInSet(wall(1), man, { position: { x: 0, y: 0, z: 0 }, heading: 0, gait: 'walk' })).toEqual([])
  })
})

type Answer = { ok: boolean; data?: unknown; error?: string }

describe('placement warnings', () => {
  let rpc: (action: string, params: Record<string, unknown>) => Promise<Answer>
  let off: () => void

  beforeEach(async () => {
    const doc: ProjectDoc = createProject('Plan')
    const sc = doc.scenes[0]!
    useStore.setState({ doc, sceneId: sc.id, shotId: sc.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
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

  it('a floor plan whose cast starts in a wall says so and moves nothing', async () => {
    const plan = structuredClone(A)
    const mara = plan.items.find((it) => it.label === 'Mara')!
    mara.z = -2.95
    const r = await rpc('apply_floor_plan', { plan: JSON.stringify(plan) })
    expect(r.ok, r.error).toBe(true)
    const warnings = (r.data as { warnings: string[] }).warnings
    expect(warnings.filter((w) => /^Mara stands \d+(\.\d)? cm into Wall 1$/.test(w)), JSON.stringify(warnings)).toHaveLength(1)
    const e = useStore.getState().scene()!.entities.find((x) => x.label?.text === 'Mara')!
    expect(e.transform.position.z).toBe(-2.95)
    const clean = await rpc('apply_floor_plan', { plan: JSON.stringify(A) })
    expect((clean.data as { warnings: string[] }).warnings).toEqual([])
  })

  it('MCP moves and marks of a person into a wall carry the warning', async () => {
    await rpc('apply_floor_plan', { plan: JSON.stringify(A) })
    const mara = useStore.getState().scene()!.entities.find((x) => x.label?.text === 'Mara')!
    const moved = await rpc('move_entity', { entityId: mara.id, x: -1, z: -2.95 })
    expect(moved.ok, moved.error).toBe(true)
    expect((moved.data as { warning?: string }).warning).toMatch(/^Mara stands \d+(\.\d)? cm into Wall 1$/)
    expect(useStore.getState().scene()!.entities.find((x) => x.id === mara.id)!.transform.position.z).toBe(-2.95)
    const mark = await rpc('add_actor_mark', { entityId: mara.id, time: 5, x: 3.95, z: 0, gait: 'walk' })
    expect((mark.data as { warning?: string }).warning).toMatch(/^Mara stands \d+(\.\d)? cm into Wall 2$/)
    const added = await rpc('add_entity', { assetId: 'person.mannequinFemale', x: 0, z: 0, label: 'Ana' })
    expect((added.data as { warning?: string }).warning).toBeUndefined()
    const clear = await rpc('move_entity', { entityId: mara.id, x: -1, z: 0 })
    expect((clear.data as { warning?: string }).warning).toBeUndefined()
  })
})
