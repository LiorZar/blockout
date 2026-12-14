// Fork addition (2026): tests for the floor-plan converter (apply_floor_plan / get_floor_plan); see MODIFICATIONS.md.
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { applyFloorPlan, getFloorPlan, normalizePlan, PLAN_ID } from '@engine/floor-plan'
import { createActorMark, createCameraMark, createEntity, createProject } from '@engine/schema'
import type { Scene } from '@engine/types'
import { A } from './floor-plan-fixture'

const r3 = (v: number): number => Math.round(v * 1000) / 1000

const fresh = (): Scene => createProject('T').scenes[0]!
const variant = (edit: (p: typeof A) => void): typeof A => {
  const p = structuredClone(A)
  edit(p)
  return p
}
const itemOf = (p: typeof A, label: string): Record<string, unknown> => p.items.find((i) => i.label === label)! as Record<string, unknown>

function view(scene: Scene) {
  const byKey = (key: string) => scene.entities.find((e) => e.id === PLAN_ID(scene.id, key))!
  const byLabel = (text: string) => scene.entities.find((e) => e.label?.text === text)!
  const track = (text: string) => scene.blocking[0]!.tracks.find((t) => t.entityId === byLabel(text).id)!
  const owned = new Set(Object.values(scene.floorPlan?.shotIds ?? {}))
  const shots = () => scene.shots.filter((s) => owned.has(s.id))
  return { byKey, byLabel, track, shots }
}

describe('floor plan converter', () => {
  it('round trip is exact', () => {
    expect(getFloorPlan(applyFloorPlan(fresh(), A).scene)).toEqual(normalizePlan(A))
  })

  it('armory v1 round trip', () => {
    const v1 = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/floorplan-armory-v1.json'), 'utf8'))
    const { scene, result } = applyFloorPlan(fresh(), v1)
    expect(getFloorPlan(scene)).toEqual(normalizePlan(v1))
    expect(result).toMatchObject({ walls: 5, cast: 0, shots: 4 })
    // The v1 door and windows have no wall index; they still cut the wall they sit in.
    const cuts = scene.entities.filter((e) => e.assetId === 'set.wall').map((e) => String(e.params?.cuts))
    expect(cuts.filter((c) => c !== '').length).toBeGreaterThan(0)
  })

  it('accepts JSON text and rejects anything else', () => {
    expect(normalizePlan(JSON.stringify(A))).toEqual(normalizePlan(A))
    for (const bad of [5, 'not json', null, '[1,2]', { walls: 'x', items: [] }])
      expect(() => normalizePlan(bad)).toThrow('plan must be a floor-plan JSON object or text')
  })

  it('does not mutate its input scene', () => {
    const s = fresh()
    const before = structuredClone(s)
    applyFloorPlan(s, A)
    expect(s).toEqual(before)
  })

  it('walls are set.wall with cuts', () => {
    const { byKey } = view(applyFloorPlan(fresh(), A).scene)
    const w = byKey('wall#2')
    expect(w.assetId).toBe('set.wall')
    expect(w.params).toEqual({ length: 8, thickness: 0.3, height: 3, cuts: '0,1.1,0,2.1' })
    expect(w.transform.position).toEqual({ x: 0, y: 0, z: 3 })
    expect(byKey('wall#0').params?.cuts).toBe('1.5,1.2,0.9,2.1')
    expect(byKey('wall#1').params?.cuts).toBe('')
  })

  it('seats and blocks', () => {
    const { byLabel } = view(applyFloorPlan(fresh(), A).scene)
    expect(byLabel('Chair').assetId).toBe('furniture.chair')
    expect(byLabel('Chair').transform.rotationY).toBeCloseTo((-270 * Math.PI) / 180)
    expect(byLabel('Table').assetId).toBe('set.block')
    expect(byLabel('Table').params).toEqual({ w: 1.2, d: 0.8, h: 0.75, shape: 'box', type: 'table' })
  })

  it('cast path becomes timed marks', () => {
    const { byLabel, track } = view(applyFloorPlan(fresh(), A).scene)
    expect(byLabel('Mara').assetId).toBe('person.man')
    expect(byLabel('Mara').label).toEqual({ text: 'Mara', color: '#e58aa8' })
    const m = track('Mara').marks
    expect(m.map((k) => k.time)).toEqual([0, 2 / 1.4, 2 / 1.4 + 2 / 1.4].map(r3))
    expect(m.map((k) => [k.position.x, k.position.z])).toEqual([[-1, 0], [-1, -2], [1, -2]])
    expect(m.every((k) => k.gait === 'walk')).toBe(true)
    expect(m[1]!.arriveHeading).toBeUndefined()
    expect(m[2]!.arriveHeading).toBeCloseTo(-Math.PI / 2)
  })

  it('one shot per camera', () => {
    const { byLabel, shots } = view(applyFloorPlan(fresh(), A).scene)
    const sh = shots()
    expect(sh.map((x) => x.cameraName)).toEqual(['Cam A', 'Cam B', 'Cam C'])
    const a = sh[0]!.camera.marks
    expect(a.length).toBe(1)
    expect(a[0]!.position).toEqual({ x: 0, y: 1.6, z: 2 })
    expect(a[0]!.focalLength).toBe(50)
    expect(a[0]!.tilt).toBeCloseTo((-5 * Math.PI) / 180)
    expect(sh[0]!.notes).toBe('Cam A words.')
    expect(sh[1]!.camera.marks.map((k) => k.position.z)).toEqual([1 + 1.2, 1])
    expect(sh[1]!.camera.marks.map((k) => k.time)).toEqual([0, sh[1]!.duration])
    expect(sh[1]!.camera.move).toBe('dolly-in')
    const c = sh[2]!.camera.marks
    expect(c.length).toBe(3)
    expect(sh[2]!.camera.trackEntityId).toBe(byLabel('Mara').id)
    // Every arc mark stays on the circle around Mara, 2·√2 m out.
    for (const k of c) expect(Math.hypot(k.position.x + 1, k.position.z)).toBeCloseTo(2 * Math.SQRT2, 3)
    expect(c[2]!.position).toEqual({ x: -3, y: 1.6, z: -2 })
  })

  it('lens clamp keeps the plan value', () => {
    const p = variant((q) => Object.assign(itemOf(q, 'Cam A'), { lens: 1200, tilt: -90 }))
    const { scene, result } = applyFloorPlan(fresh(), p)
    const a = view(scene).shots()[0]!.camera.marks[0]!
    expect(a.focalLength).toBe(400)
    expect(a.tilt).toBeCloseTo((-89.9 * Math.PI) / 180)
    expect(result.warnings).toContain('Cam A: lens 1200 mm clamped to 400 mm.')
    expect(result.warnings).toContain('Cam A: tilt clamped to ±89.9°.')
    const back = getFloorPlan(scene).items.find((i) => i.label === 'Cam A')!
    expect(back.lens).toBe(1200)
    expect(back.tilt).toBe(-90)
    const short = applyFloorPlan(fresh(), variant((q) => Object.assign(itemOf(q, 'Cam A'), { lens: 4 })))
    expect(view(short.scene).shots()[0]!.camera.marks[0]!.focalLength).toBe(8)
    expect(short.result.warnings).toContain('Cam A: lens 4 mm clamped to 8 mm.')
  })

  it('arc without target', () => {
    const p = variant((q) => {
      const c = itemOf(q, 'Cam C')
      delete c.aimAt
      delete c.aimPoint
      Object.assign(itemOf(q, 'Cam B'), { moveDist: 0 })
    })
    const { scene, result } = applyFloorPlan(fresh(), p)
    const sh = view(scene).shots()
    expect(sh[2]!.camera.marks.length).toBe(1)
    expect(sh[2]!.camera.marks[0]!.position).toEqual({ x: -3, y: 1.6, z: -2 })
    expect(sh[1]!.camera.marks.length).toBe(1)
    expect(result.warnings).toEqual(['Cam C: arc-left needs Aim at; built static.'])
  })

  it('bad wall index', () => {
    const p = variant((q) => Object.assign(itemOf(q, 'Door'), { wall: 9 }))
    const { scene, result } = applyFloorPlan(fresh(), p)
    expect(view(scene).byKey('wall#2').params?.cuts).toBe('')
    expect(result.warnings).toEqual(['Door: wall index 9 out of range; no cut.'])
    expect(getFloorPlan(scene).items.find((i) => i.label === 'Door')).toMatchObject({ type: 'door', wall: 9 })
  })

  it('unknown types build as blocks', () => {
    const p = variant((q) => {
      q.items.push({ type: 'gizmo', label: 'Gizmo', x: 2, z: 0, rot: 0 } as never)
      q.items.push({ type: 'statue', label: 'Statue', x: -2, z: 0, w: 0.6, d: 0.6, rot: 0, h: 2, shape: 'round' } as never)
    })
    const { scene, result } = applyFloorPlan(fresh(), p)
    const { byLabel } = view(scene)
    expect(byLabel('Gizmo').params).toEqual({ w: 1, d: 1, h: 0.75, shape: 'box', type: 'gizmo' })
    expect(byLabel('Statue').params).toEqual({ w: 0.6, d: 0.6, h: 2, shape: 'cylinder', type: 'statue' })
    expect(result.warnings).toEqual(['Unknown type "gizmo" built as a block.'])
  })

  it('re-apply reconciles', () => {
    const first = applyFloorPlan(fresh(), A).scene
    const v1 = view(first)
    const crate = createEntity('prop.crate', 'Loose crate', { x: 2, y: 0, z: 2 })
    first.entities.push(crate)
    v1.byLabel('Table').transform.position.x = 2
    const maraId = v1.byLabel('Mara').id
    const camA = v1.shots()[0]!.id
    const tableId = v1.byLabel('Table').id

    // The plan wins over a pose moved in Blockout.
    const again = applyFloorPlan(first, A).scene
    expect(view(again).byLabel('Table').transform.position.x).toBe(0)

    const p = variant((q) => {
      q.items = q.items.filter((i) => i.label !== 'Table')
      q.items.push({ type: 'crate', label: 'Crate', x: -2, z: -2, w: 0.6, d: 0.6, rot: 0, h: 0.5 } as never)
    })
    const next = applyFloorPlan(first, p).scene
    const v2 = view(next)
    expect(next.entities.some((e) => e.id === tableId)).toBe(false)
    expect(v2.byKey('crate:Crate#0').assetId).toBe('set.block')
    expect(v2.byLabel('Mara').id).toBe(maraId)
    expect(v2.shots()[0]!.id).toBe(camA)
    expect(next.entities.find((e) => e.id === crate.id)).toEqual(crate)
    expect(next.shots.length).toBe(first.shots.length)

    // A cast member taken out of the plan takes its track with it.
    const noMara = applyFloorPlan(next, variant((q) => {
      q.items = q.items.filter((i) => i.label !== 'Mara')
    })).scene
    expect(noMara.entities.some((e) => e.id === maraId)).toBe(false)
    expect(noMara.blocking.every((b) => b.tracks.every((t) => t.entityId !== maraId))).toBe(true)
  })

  it('reads a scene with no plan', () => {
    const s = fresh()
    const ana = createEntity('person.man', 'Man', { x: 1, y: 0, z: 2 })
    ana.label = { text: 'Ana', color: '#5cc8d6' }
    s.entities.push(ana)
    s.blocking[0]!.tracks.push({ entityId: ana.id, marks: [createActorMark({ x: 1, y: 0, z: 2 }, 0), createActorMark({ x: 1, y: 0, z: -1 }, 2)] })
    s.entities.push(createEntity('prop.crate', 'Crate', { x: -2, y: 0, z: 0 }))
    s.shots[0]!.camera.marks.push(createCameraMark({ x: 0, y: 1.6, z: 5 }, 0, 0, 0, 35))
    const plan = getFloorPlan(s)
    expect(plan.version).toBe(2)
    expect(plan.walls).toEqual([])
    expect(plan.items).toMatchObject([
      { type: 'person', label: 'Ana', x: 1, z: 2, rot: 0, color: '#5cc8d6', path: [[1, -1]] },
      { type: 'other', label: 'Crate', x: -2, z: 0, rot: 0, asset: 'prop.crate' },
      { type: 'camera', label: '1A', x: 0, z: 5, rot: 0, lens: 35, height: 1.6, tilt: 0, sensor: 'super35', aspect: '16:9', move: 'static' }
    ])
  })

  it('a config cast mark is cast: its path, its colour and the camera aimed at it', () => {
    const p = variant((q) => {
      q.items.push({ type: 'agatha', kind: 'mark', label: 'Agatha', x: 2, z: 0, w: 0.5, d: 0.5, rot: 0, color: '#5b7fa6', path: [[2, 2]] } as (typeof q.items)[number])
      Object.assign(itemOf(q, 'Cam A'), { aimAt: 'Agatha', aimPoint: [2, 0] })
    })
    const { scene, result } = applyFloorPlan(fresh(), p)
    const v = view(scene)
    expect(v.byLabel('Agatha').assetId).toBe('person.man')
    expect(v.byLabel('Agatha').label).toEqual({ text: 'Agatha', color: '#5b7fa6' })
    expect(v.track('Agatha').marks.length).toBe(2)
    expect(result.cast).toBe(2)
    expect(v.shots()[0]!.camera.trackEntityId).toBe(v.byLabel('Agatha').id)
    expect(getFloorPlan(scene)).toEqual(normalizePlan(p))
  })

  it('a move the plan does not draw is built static and says so; the shot names only a move its marks make', () => {
    const p = variant((q) => {
      Object.assign(itemOf(q, 'Cam B'), { move: 'crane-up' })
      Object.assign(itemOf(q, 'Cam A'), { move: 'rack-focus' })
    })
    const { scene, result } = applyFloorPlan(fresh(), p)
    const sh = view(scene).shots()
    expect(sh[1]!.camera.marks.length).toBe(1)
    expect(sh[1]!.camera.move).toBeUndefined()
    expect(sh[0]!.camera.move).toBe('rack-focus')
    expect(sh[2]!.camera.move).toBe('arc-left')
    expect(result.warnings).toEqual(['Cam B: crane-up is not drawn on the plan; built static. Lay it with apply_camera_move.'])
    expect(getFloorPlan(scene)).toEqual(normalizePlan(p))
    const still = applyFloorPlan(fresh(), variant((q) => {
      Object.assign(itemOf(q, 'Cam B'), { moveDist: 0 })
      delete itemOf(q, 'Cam C').aimAt
      delete itemOf(q, 'Cam C').aimPoint
    })).scene
    expect(view(still).shots().map((s) => s.camera.move)).toEqual(['static', undefined, undefined])
    const hand = applyFloorPlan(fresh(), variant((q) => Object.assign(itemOf(q, 'Cam B'), { move: 'handheld' }))).scene
    expect(view(hand).shots()[1]!.camera).toMatchObject({ move: 'handheld', rig: 'handheld', rigIntensity: 0.5 })
  })

  it('aim picks the same-label item nearest the aim point', () => {
    const p = variant((q) => {
      itemOf(q, 'Mara').label = 'Person'
      q.items.push({ type: 'person', label: 'Person', x: 3, z: 0, w: 0.5, d: 0.5, rot: 0, color: '#5cc8d6', path: [[3, 2]] } as (typeof q.items)[number])
      Object.assign(itemOf(q, 'Cam C'), { aimAt: 'Person', aimPoint: [3, 0] })
      Object.assign(itemOf(q, 'Cam A'), { aimAt: 'Person', aimPoint: [3, 0] })
    })
    const { scene } = applyFloorPlan(fresh(), p)
    const second = scene.entities.find((e) => e.label?.text === 'Person' && e.transform.position.x === 3)!
    const sh = view(scene).shots()
    expect(sh[0]!.camera.trackEntityId).toBe(second.id)
    const m = sh[2]!.camera.marks[0]!.position
    expect(Math.hypot(m.x - 3, m.z - 0)).toBeCloseTo(Math.hypot(-3 - 3, -2 - 0), 3)
  })

  it('a re-apply never leaves the scene without a shot', () => {
    const s0 = fresh()
    s0.shots = []
    const first = applyFloorPlan(s0, A).scene
    const { scene } = applyFloorPlan(first, variant((q) => { q.items = q.items.filter((i) => i.type !== 'camera') }))
    expect(scene.shots.length).toBe(1)
  })
})
