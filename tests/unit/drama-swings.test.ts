// Fork addition (2026): the arm swings the motion check settles and the take stores (collide/); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { actingAt, sanitizeActing } from '@engine/drama/acting'
import { storeSwings, takeKey, type MotionReport } from '@engine/drama/check'
import { createProject } from '@engine/schema'
import type { ActingTrack, BlockingTake, Scene } from '@engine/types'

const run = (hand: 'L' | 'R', from: number, angles: number[]) => ({ hand, from, step: 0.5, angles })

describe('a stored swing', () => {
  it('is linear between its frames and off outside its run', () => {
    const track: ActingTrack = { seed: 1, swings: [run('L', 1, [0, 0.2, 0.4, 0]), run('R', 2, [0, -0.3, 0])] }
    expect(actingAt(track, 0.9, undefined)).toBeUndefined()
    expect(actingAt(track, 1.75, undefined)?.swing).toEqual({ L: expect.closeTo(0.3, 9) })
    expect(actingAt(track, 2.25, undefined)?.swing).toEqual({ L: expect.closeTo(0.2, 9), R: expect.closeTo(-0.15, 9) })
    expect(actingAt(track, 2.5, undefined)?.swing).toEqual({ R: expect.closeTo(-0.3, 9) })
    expect(actingAt(track, 3.1, undefined)).toBeUndefined()
  })

  it("drops a loaded document's malformed swings", () => {
    const acting = { seed: 1, swings: [run('L', 1, [0, 0.2, 0]), { hand: 'X', from: 0, step: 0.5, angles: [0] }, { hand: 'R', from: 0, step: 0, angles: [0] }, { hand: 'R', from: 0, step: 0.5, angles: ['a'] }] }
    const scene = { blocking: [{ tracks: [{ acting }] }] }
    sanitizeActing(scene)
    expect(acting.swings).toEqual([run('L', 1, [0, 0.2, 0])])
  })
})

describe('the swings a check writes into the takes', () => {
  const sceneWith = (performanceStart: number | undefined, acting: ActingTrack | undefined): Scene => {
    const scene = createProject('Swings').scenes[0]!
    const take: BlockingTake = { id: 'take1', name: 'T', ...(performanceStart !== undefined ? { performanceStart } : {}), tracks: [{ entityId: 'a', marks: [], ...(acting ? { acting } : {}) }] }
    scene.blocking.push(take)
    scene.shots[0]!.blockingTakeId = take.id
    return scene
  }
  const report = (scene: Scene, swings?: MotionReport['swings'], restWays?: MotionReport['restWays']): MotionReport => ({ shotId: scene.shots[0]!.id, frames: 10, metrics: [], pass: true, ...(swings ? { swings } : {}), ...(restWays ? { restWays } : {}) })
  const trackOf = (scene: Scene) => scene.blocking.find((b) => b.id === 'take1')!.tracks[0]!

  it("go into a staged bot's acting track, and a re-check that finds none takes them out", () => {
    const scene = sceneWith(0, { seed: 1 })
    const swings = [{ entityId: 'a', ...run('L', 1, [0, 0.2, 0]) }, { entityId: 'b', ...run('R', 1, [0, 0.1, 0]) }]
    expect(storeSwings(scene, [report(scene, swings)], false)).toBe(true)
    expect(trackOf(scene).acting!.swings).toBeUndefined()
    expect(storeSwings(scene, [report(scene, swings)])).toBe(true)
    expect(trackOf(scene).acting!.swings).toEqual([run('L', 1, [0, 0.2, 0])])
    expect(storeSwings(scene, [report(scene, swings)])).toBe(false)
    expect(storeSwings(scene, [report(scene)])).toBe(true)
    expect(trackOf(scene).acting!.swings).toBeUndefined()
  })

  it("carry the ways out of the table the check planned, and a take they alone changed is the take it read", () => {
    const scene = sceneWith(0, { seed: 1 })
    const key = takeKey(scene, scene.shots[0]!.id)
    const ways = [{ entityId: 'a', hand: 'R' as const, from: 0.5, to: 1.25, over: false }, { entityId: 'b', hand: 'L' as const, from: 0, to: 1, over: true }]
    expect(storeSwings(scene, [report(scene, undefined, ways)])).toBe(true)
    expect(trackOf(scene).acting!.restWays).toEqual([{ hand: 'R', from: 0.5, to: 1.25, over: false }])
    expect(takeKey(scene, scene.shots[0]!.id)).toBe(key)
    expect(storeSwings(scene, [report(scene, undefined, ways)])).toBe(false)
    expect(storeSwings(scene, [report(scene)])).toBe(true)
    expect(trackOf(scene).acting!.restWays).toBeUndefined()
  })

  it('leave a take without a performance, or a track without acting, as it is', () => {
    const swings = [{ entityId: 'a', ...run('L', 1, [0, 0.2, 0]) }]
    const plain = sceneWith(undefined, { seed: 1 })
    expect(storeSwings(plain, [report(plain, swings)])).toBe(false)
    const bare = sceneWith(0, undefined)
    expect(storeSwings(bare, [report(bare, swings)])).toBe(false)
    expect(trackOf(bare).acting).toBeUndefined()
  })

  it('count a take that only its swings changed as the take the check read', () => {
    const scene = sceneWith(0, { seed: 1 })
    const key = takeKey(scene, scene.shots[0]!.id)
    storeSwings(scene, [report(scene, [{ entityId: 'a', ...run('L', 1, [0, 0.2, 0]) }])])
    expect(takeKey(scene, scene.shots[0]!.id)).toBe(key)
    trackOf(scene).marks.push({ id: 'm', position: { x: 1, y: 0, z: 0 }, time: 0, hold: 0, gait: 'stand' } as never)
    expect(takeKey(scene, scene.shots[0]!.id)).not.toBe(key)
    expect(takeKey(scene, 'nope')).toBeUndefined()
  })
})
