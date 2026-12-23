// Fork addition (2026): the 180° check, on the people a cut is about; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { ShotEvaluator } from '@engine/evaluate'
import { prominence, sideOf } from '@engine/line-crossing'
import { headingOf } from '@engine/path'
import { createCameraMark, createEntity, createProject } from '@engine/schema'
import type { V3 } from '@engine/types'

/** A camera mark at `from` aimed at `at` (eye height). */
const aimed = (t: number, from: V3, at: V3, lens = 35) => createCameraMark(from, t, headingOf({ x: at.x - from.x, y: 0, z: at.z - from.z }), 0, lens)
const crossings = (people: [string, number, number][], marks: ReturnType<typeof aimed>[]) => {
  const doc = createProject('line')
  const scene = doc.scenes[0]!
  scene.entities.push(...people.map(([name, x, z]) => createEntity('person.man', name, { x, y: 0, z })))
  scene.shots[0]!.camera.marks = marks
  return new ShotEvaluator(scene, scene.shots[0]!).lineCrossings()
}
const eye = (x: number, z: number): V3 => ({ x, y: 1.6, z })

describe('line crossings', () => {
  it('flags a jump over the line between the two people both set-ups show', () => {
    expect(crossings([['A', -1, 0], ['B', 1, 0]], [aimed(0, eye(0, 4), eye(0, 0)), aimed(2, eye(0, -4), eye(0, 0))])).toEqual([{ fromMark: 1, toMark: 2 }])
  })

  it('extras listed before the leads draw no line', () => {
    // The extras stand 20 m off; the camera keeps to one side of the leads while passing from one side of the extras to the other.
    const cast: [string, number, number][] = [['Extra 1', 30, 0], ['Extra 2', 31, 0.5], ['Hero', 0, -1], ['Villain', 0, 1]]
    expect(crossings(cast, [aimed(0, eye(4, -2), eye(0, 0)), aimed(2, eye(4, 2), eye(0, 0))])).toEqual([])
    expect(crossings(cast, [aimed(0, eye(4, 1), eye(0, 0)), aimed(2, eye(-4, 1), eye(0, 0))])).toEqual([{ fromMark: 1, toMark: 2 }])
  })

  it('a single is judged against the partner it was cut from; a cut to another pair shares no line', () => {
    const cast: [string, number, number][] = [['A', -1, 0], ['B', 1, 0], ['C', 20, 0], ['D', 22, 0]]
    const master = aimed(0, eye(0, 4), eye(0, 0))
    const single = (z: number) => aimed(2, eye(-0.6, z), eye(1, 0), 85)
    expect(crossings(cast, [master, single(1.5)])).toEqual([])
    expect(crossings(cast, [master, single(-1.5)])).toEqual([{ fromMark: 1, toMark: 2 }])
    // Shot, reverse shot: two singles, each of the other person.
    const reverse = (z: number) => aimed(4, eye(0.6, z), eye(-1, 0), 85)
    expect(crossings(cast, [single(1.5), reverse(1.5)])).toEqual([])
    expect(crossings(cast, [single(1.5), reverse(-1.5)])).toEqual([{ fromMark: 1, toMark: 2 }])
    expect(crossings(cast, [master, aimed(2, eye(21, -4), eye(21, 0))])).toEqual([])
  })

  it('a set-up on the line itself is neutral', () => {
    expect(sideOf(eye(6, 0), { x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(0)
    expect(sideOf(eye(0, 3), { x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(-sideOf(eye(0, -3), { x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }))
  })

  it('someone behind the camera or out of the frame has no prominence; nearer and more central has more', () => {
    const view = { position: eye(0, 5), pan: 0, tilt: 0, hfov: 0.9, vfov: 0.55 }
    const who = (x: number, z: number) => prominence(view, { id: 'p', position: { x, y: 0, z }, height: 1.8 })
    expect(who(0, 8)).toBe(0)
    expect(who(6, 0)).toBe(0)
    expect(who(0, 0)).toBeGreaterThan(who(1.5, 0))
    expect(who(0, 1)).toBeGreaterThan(who(0, -5))
  })
})
