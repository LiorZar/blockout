// Fork addition (2026): marks edited as a group, and the timeline's ruler; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { clampShift, copyMarks, markLanes, onFrame, pasteMarks, shiftMarks, snapTime } from '@engine/marks'
import { createActorMark, createCameraMark, createEntity, createProject } from '@engine/schema'
import type { Scene } from '@engine/types'
import { maxZoom, rulerTicks } from '@renderer/panels/timeline-view'

function stage(): { scene: Scene; shotId: string; a: string; b: string } {
  const scene = createProject('marks').scenes[0]!
  const [a, b] = [createEntity('person.man', 'A', { x: 0, y: 0, z: 0 }), createEntity('person.woman', 'B', { x: 5, y: 0, z: 5 })]
  scene.entities.push(a, b)
  scene.shots[0]!.duration = 10
  scene.shots[0]!.camera.marks = [createCameraMark({ x: 0, y: 1.6, z: 5 }, 1, 0, 0, 35)]
  scene.shots[0]!.camera.move = 'dolly-in' as never
  scene.blocking[0]!.tracks = [{ entityId: a.id, marks: [createActorMark({ x: 0, y: 0, z: 0 }, 1, 'walk'), createActorMark({ x: 0, y: 0, z: 2 }, 3, 'walk')] }]
  return { scene, shotId: scene.shots[0]!.id, a: a.id, b: b.id }
}
const idsOf = (lanes: ReturnType<typeof markLanes>): string[] => lanes.flatMap((l) => l.marks.map((m) => m.id))

describe('marks as a group', () => {
  it('move together, held inside the shot', () => {
    const { scene, shotId } = stage()
    const lanes = markLanes(scene, shotId)
    const all = lanes.flatMap((l) => l.marks)
    expect(clampShift(all, -5, 10)).toBe(-1)
    expect(clampShift(all, 50, 10)).toBe(7)
    expect(clampShift(all, 2, 10)).toBe(2)
    all[2]!.time = 14 // past the end already: it may only come back
    expect(clampShift(all, 2, 10)).toBe(0)
    expect(clampShift(all, -1, 10)).toBe(-1)
    all[2]!.time = 3
    shiftMarks(lanes, new Set(idsOf(lanes).slice(0, 2)), 0.5)
    expect(all.map((m) => m.time)).toEqual([1.5, 1.5, 3])
  })

  it('snap to a mark, the playhead or an end in reach, else to the frame', () => {
    expect(snapTime(2.02, [2, 5], 0.05, 24)).toBe(2)
    expect(snapTime(2.03, [2, 2.04], 0.05, 24)).toBe(2.04)
    expect(snapTime(2.2, [2, 5], 0.05, 24)).toBe(onFrame(2.2, 24))
    expect(onFrame(2.2, 24)).toBeCloseTo(53 / 24, 6)
  })

  it('paste at the playhead into their own lanes, with new ids, and count what does not fit', () => {
    const { scene, shotId, a } = stage()
    const lanes = markLanes(scene, shotId)
    const clip = copyMarks(lanes, new Set(idsOf(lanes)))!
    const before = idsOf(lanes)
    const { ids, left } = pasteMarks(scene, shotId, clip, 8.5)
    expect(left).toBe(1)
    expect(ids).toHaveLength(2)
    expect(ids.some((id) => before.includes(id))).toBe(false)
    expect(scene.shots[0]!.camera.marks.map((m) => m.time)).toEqual([1, 8.5])
    expect(scene.shots[0]!.camera.move).toBeUndefined()
    expect(scene.blocking[0]!.tracks.find((t) => t.entityId === a)!.marks.map((m) => m.time)).toEqual([1, 3, 8.5])
  })

  it("paste one performer's marks into another's lane, starting where that one stands", () => {
    const { scene, shotId, a, b } = stage()
    const lanes = markLanes(scene, shotId)
    const clip = copyMarks(lanes, new Set(lanes[1]!.marks.map((m) => m.id)))!
    expect(pasteMarks(scene, shotId, clip, 2, { entityId: b, position: { x: 5, y: 0, z: 5 } }).ids).toHaveLength(2)
    expect(scene.blocking[0]!.tracks.find((t) => t.entityId === b)!.marks.map((m) => [m.time, m.position.x, m.position.z])).toEqual([[2, 5, 5], [4, 5, 7]])
    expect(scene.blocking[0]!.tracks.find((t) => t.entityId === a)!.marks).toHaveLength(2)
    expect(copyMarks(lanes, new Set(['nobody']))).toBeNull()
  })
})

describe('the ruler', () => {
  it('labels seconds, fewer when they crowd, and frames once zoomed in', () => {
    const labels = (duration: number, fps: number, width: number): string[] => rulerTicks(duration, fps, width).map((k) => k.label)
    expect(labels(5, 24, 500)).toEqual(['0s', '1s', '2s', '3s', '4s', '5s'])
    expect(labels(60, 24, 900).slice(0, 3)).toEqual(['0s', '2s', '4s'])
    expect(labels(1, 24, 120)).toEqual(['0s', '1s'])
    expect(labels(1, 24, 240)).toEqual(['0s', '+6f', '+12f', '+18f', '1s'])
    expect(labels(1, 25, 900).slice(0, 3)).toEqual(['0s', '+1f', '+2f'])
    expect(labels(2.5, 24, 1000).at(-1)).toBe('+12f')
  })

  it('zooms in until a frame is wide enough to hit, and never out past the whole shot', () => {
    expect(maxZoom(34, 24, 1164)).toBeCloseTo((34 * 24 * 14) / 1000, 6)
    expect(maxZoom(0.5, 24, 1164)).toBe(1)
  })
})
