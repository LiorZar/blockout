// Fork addition (2026): RPC handler unit tests for hybrid mark parity, list_mocap_clips, get_motion_sketch and apply_motion_sketch; see MODIFICATIONS.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntity, createProject } from '@engine/schema'
import type { ProjectDoc } from '@engine/types'

const { useStore } = await import('@renderer/store')

type Answer = { ok: boolean; data?: unknown; error?: string }

describe('hybrid motion & Motion Sketch MCP commands', () => {
  let rpc: (action: string, params: Record<string, unknown>) => Promise<Answer>
  let off: () => void
  let actorId: string
  let before: ProjectDoc

  beforeEach(async () => {
    const doc = createProject('Motion Sketch RPC')
    const sc = doc.scenes[0]!
    sc.shots[0]!.duration = 6
    const actor = createEntity('person.mannequinFemale', 'Agatha', { x: 0, y: 0, z: 0 })
    sc.entities.push(actor)
    actorId = actor.id
    useStore.setState({ doc, sceneId: sc.id, shotId: sc.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
    before = structuredClone(doc)
    let invoke: ((id: string, action: string, params: unknown) => void) | null = null
    const answers = new Map<string, (r: Answer) => void>()
    vi.stubGlobal('window', {
      blockout: {
        onControlCancel: () => () => undefined,
        onControlInvoke: (cb: typeof invoke) => ((invoke = cb), () => undefined),
        controlResult: (id: string, r: Answer) => answers.get(id)?.(r)
      }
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

  it('add_actor_mark, update_mark, and list_marks expose full hybrid fields and reject actor fields on camera', async () => {
    const add = await rpc('add_actor_mark', {
      entityId: actorId,
      x: 0,
      y: 1.6,
      z: -1,
      time: 1.0,
      gait: 'stand',
      hold: 0.2,
      easeIn: 0.1,
      easeOut: 0.3,
      arriveHeadingDeg: 90,
      lockFacing: true,
      posedMove: false,
      jointsDeg: { rootX: 120, shoulderLY: -30, handR: 0.75 }
    })
    expect(add.ok, add.error).toBe(true)
    const markId = (add.data as { markId: string }).markId
    expect(typeof markId).toBe('string')

    const listed = (await rpc('list_marks', { lane: actorId })).data as Record<string, unknown>[]
    expect(listed.length).toBe(1)
    expect(listed[0]).toMatchObject({
      id: markId,
      time: 1,
      y: 1.6,
      hold: 0.2,
      arriveHeadingDeg: 90,
      lockFacing: true,
      jointsDeg: { rootX: 120, shoulderLY: -30, handR: 0.75 }
    })

    // update_mark edits and clears fields cleanly
    const upd = await rpc('update_mark', {
      lane: actorId,
      markId,
      arriveHeadingDeg: null,
      posedMove: true,
      jointsDeg: { rootX: 180, elbowL: 45 }
    })
    expect(upd.ok, upd.error).toBe(true)
    expect(upd.data).toMatchObject({
      posedMove: true,
      jointsDeg: { rootX: 180, elbowL: 45 }
    })
    expect((upd.data as Record<string, unknown>).arriveHeadingDeg).toBeUndefined()

    // Clear joints with null
    const cleared = await rpc('update_mark', { lane: actorId, markId, jointsDeg: null })
    expect(cleared.ok, cleared.error).toBe(true)
    expect((cleared.data as Record<string, unknown>).jointsDeg).toBeUndefined()

    // Reject actor-only fields on camera lane
    expect((await rpc('add_camera_mark', { x: 0, y: 1.6, z: 5, time: 0 })).ok).toBe(true)
    const camMarks = (await rpc('list_marks', { lane: 'camera' })).data as { id: string }[]
    const camId = camMarks[0]!.id
    for (const field of ['jointsDeg', 'lockFacing', 'posedMove', 'arriveHeadingDeg', 'clip']) {
      const bad = await rpc('update_mark', { lane: 'camera', markId: camId, [field]: field === 'lockFacing' || field === 'posedMove' ? true : field === 'arriveHeadingDeg' ? 45 : field === 'clip' ? { id: 'idle', at: 0 } : { elbowL: 20 } })
      expect(bad.ok, field).toBe(false)
      expect(bad.error).toContain('only applies to actor lanes')
    }
  })

  it('list_mocap_clips returns ready status and clips array', async () => {
    const res = await rpc('list_mocap_clips', {})
    expect(res.ok, res.error).toBe(true)
    expect(Array.isArray((res.data as { clips: unknown[] }).clips)).toBe(true)
  })

  it('get_motion_sketch and apply_motion_sketch round-trip in one undo step', async () => {
    const got0 = await rpc('get_motion_sketch', {})
    expect(got0.ok, got0.error).toBe(true)
    const sketch = got0.data as { version: number; tracks: { entityId: string; marks: unknown[] }[] }
    expect(sketch.version).toBe(1)
    expect(sketch.tracks.length).toBe(1)

    sketch.tracks[0]!.marks = [
      { time: 0, x: 0, y: 0, z: 0, gait: 'stand', arriveHeadingDeg: 0, lockFacing: true },
      {
        time: 1.5,
        x: 0,
        y: 2.0,
        z: -1.2,
        gait: 'stand',
        arriveHeadingDeg: 0,
        lockFacing: true,
        jointsDeg: { rootX: 120, kneeL: 80, kneeR: 80 }
      },
      { time: 3.0, x: 0, y: 0, z: -2.4, gait: 'stand', arriveHeadingDeg: 0, lockFacing: true, posedMove: true }
    ]

    const applied = await rpc('apply_motion_sketch', { sketch })
    expect(applied.ok, applied.error).toBe(true)
    expect(applied.data).toMatchObject({ tracksUpdated: 1, marksWritten: 3, cameraUpdated: false })
    expect(useStore.getState().undoStack.length).toBe(1)

    const got1 = await rpc('get_motion_sketch', { from: 0, to: 3 })
    expect(got1.ok, got1.error).toBe(true)
    const marks = (got1.data as { tracks: { marks: { y: number; jointsDeg?: Record<string, number> }[] }[] }).tracks[0]!.marks
    expect(marks.length).toBe(3)
    expect(marks[1]!.y).toBe(2)
    expect(marks[1]!.jointsDeg).toEqual({ rootX: 120, kneeL: 80, kneeR: 80 })

    // Single undo restores the exact pre-apply document
    useStore.getState().undo()
    expect(useStore.getState().doc).toEqual(before)
  })
})
