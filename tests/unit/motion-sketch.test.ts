// Fork addition (2026): unit tests for MotionSketchV1 round-trip, windowed merge, validation & evaluation; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { createActorMark, createCameraMark, createEntity, createProject } from '@engine/schema'
import { ShotEvaluator } from '@engine/evaluate'
import { applyMotionSketch, getMotionSketch, type MotionSketchV1 } from '@engine/motion-sketch'
import type { Scene } from '@engine/types'

function makeScene(): Scene {
  const doc = createProject('Hybrid Test')
  const sc = doc.scenes[0]!
  sc.shots[0]!.duration = 8
  const agatha = createEntity('person.mannequinFemale', 'Agatha', { x: 0, y: 0, z: 0 })
  const rock = createEntity('person.mannequinMale', 'Rock', { x: 3, y: 0, z: 0 })
  const wall = createEntity('set.wall', 'Wall', { x: 0, y: 0, z: -5 })
  sc.entities.push(agatha, rock, wall)

  const take = sc.blocking[0]!
  const m0 = createActorMark({ x: 0, y: 0, z: 0 }, 0, 'stand')
  m0.arriveHeading = 0
  m0.lockFacing = true
  m0.clip = { id: 'idle', at: 0, live: true }

  const m1 = createActorMark({ x: 0, y: 1.8, z: -1 }, 1.2, 'stand')
  m1.arriveHeading = Math.PI / 2
  m1.lockFacing = true
  m1.posedMove = false
  m1.joints = { rootX: (120 * Math.PI) / 180, kneeL: (70 * Math.PI) / 180, handR: 0.8 }
  m1.via = [{ x: 0, y: 2.3, z: -0.5 }]
  m1.handle = { x: 0.4, y: 0.2, z: -0.4 }

  const m2 = createActorMark({ x: 0, y: 0, z: -2 }, 5.0, 'stand')
  m2.posedMove = true
  m2.clip = { id: 'land', at: 0.1, mirror: true }

  take.tracks.push({
    entityId: agatha.id,
    marks: [m0, m1, m2],
    acting: {
      seed: 1,
      looks: [{ from: 0, to: 2, target: { entityId: rock.id }, lag: 0.2 }]
    }
  })
  take.tracks.push({
    entityId: rock.id,
    marks: [createActorMark({ x: 3, y: 0, z: 0 }, 0, 'stand'), createActorMark({ x: 3, y: 0, z: -2 }, 4, 'walk')]
  })

  sc.shots[0]!.camera.marks.push(
    createCameraMark({ x: 0, y: 1.6, z: 5 }, 0, 0, -0.05, 35),
    createCameraMark({ x: 2, y: 1.8, z: 4 }, 4, 0.3, -0.1, 50)
  )
  return sc
}

describe('MotionSketchV1 round-trip and windowed merge', () => {
  it('round-trips hybrid Mixamo + custom airborne marks identically', () => {
    const sc = makeScene()
    const shot = sc.shots[0]!
    const sketch1 = getMotionSketch(sc, shot, { includeCamera: true })
    expect(sketch1.version).toBe(1)
    expect(sketch1.tracks.map((t) => t.name)).toEqual(['Agatha', 'Rock'])
    expect(sketch1.tracks[0]!.marks.length).toBe(3)
    expect(sketch1.tracks[0]!.marks[1]).toMatchObject({
      time: 1.2,
      x: 0,
      y: 1.8,
      z: -1,
      arriveHeadingDeg: 90,
      lockFacing: true,
      posedMove: false,
      jointsDeg: { rootX: 120, kneeL: 70, handR: 0.8 },
      via: [{ x: 0, y: 2.3, z: -0.5 }],
      handle: { x: 0.4, y: 0.2, z: -0.4 }
    })

    const knownClips = new Set(['idle', 'land'])
    const { scene: next, result } = applyMotionSketch(sc, shot.id, JSON.stringify(sketch1), { knownClips })
    expect(result).toEqual({ tracksUpdated: 2, marksWritten: 5, cameraUpdated: true, warnings: [] })

    const sketch2 = getMotionSketch(next, next.shots[0]!, { includeCamera: true })
    expect(sketch2).toEqual(sketch1)
  })

  it('windowed partial apply preserves marks outside [from, to], acting, unlisted tracks, and camera', () => {
    const sc = makeScene()
    const shot = sc.shots[0]!
    const agatha = sc.entities.find((e) => e.name === 'Agatha')!
    const rock = sc.entities.find((e) => e.name === 'Rock')!
    const rockMarksBefore = structuredClone(sc.blocking[0]!.tracks.find((t) => t.entityId === rock.id)!.marks)
    const actingBefore = structuredClone(sc.blocking[0]!.tracks.find((t) => t.entityId === agatha.id)!.acting)
    const camBefore = structuredClone(shot.camera.marks)

    const partial: MotionSketchV1 = {
      version: 1,
      shotId: shot.id,
      takeId: sc.blocking[0]!.id,
      fps: 24,
      duration: 8,
      window: { from: 0.5, to: 3.0 },
      tracks: [
        {
          entityId: agatha.id,
          marks: [
            {
              time: 1.0,
              x: 0,
              y: 1.5,
              z: -0.7,
              gait: 'stand',
              arriveHeadingDeg: 0,
              lockFacing: true,
              jointsDeg: { rootX: 120, kneeL: 65, kneeR: 65 }
            },
            {
              time: 2.0,
              x: 0,
              y: 2.0,
              z: -1.3,
              gait: 'stand',
              arriveHeadingDeg: 0,
              lockFacing: true,
              jointsDeg: { rootX: 240, kneeL: 70, kneeR: 70 }
            }
          ]
        }
      ]
    }

    const { scene: next, result } = applyMotionSketch(sc, shot.id, partial)
    expect(result).toEqual({ tracksUpdated: 1, marksWritten: 2, cameraUpdated: false, warnings: [] })

    const agTrack = next.blocking[0]!.tracks.find((t) => t.entityId === agatha.id)!
    // Original t=0 and t=5 marks outside [0.5, 3.0] survive; t=1.2 was replaced by t=1.0 and t=2.0.
    expect(agTrack.marks.map((m) => m.time)).toEqual([0, 1.0, 2.0, 5.0])
    expect(agTrack.acting).toEqual(actingBefore)
    expect(next.blocking[0]!.tracks.find((t) => t.entityId === rock.id)!.marks).toEqual(rockMarksBefore)
    expect(next.shots[0]!.camera.marks).toEqual(camBefore)

    // Evaluate airborne flip through ShotEvaluator to confirm deterministic interpolation.
    const ev = new ShotEvaluator(next, next.shots[0]!)
    const mid = ev.evaluate(1.5).entities.find((e) => e.entityId === agatha.id)!
    expect(mid.position.y).toBeGreaterThan(1.4)
    expect(mid.joints?.rootX).toBeCloseTo(Math.PI, 2)
  })

  it('rejects bad joint channels, bad clip ids, non-finite numbers, and out-of-window times before mutating', () => {
    const sc = makeScene()
    const shot = sc.shots[0]!
    const agatha = sc.entities.find((e) => e.name === 'Agatha')!
    const snapshot = structuredClone(sc)

    const base: MotionSketchV1 = {
      version: 1,
      shotId: shot.id,
      takeId: sc.blocking[0]!.id,
      fps: 24,
      duration: 8,
      window: { from: 0, to: 4 },
      tracks: [{ entityId: agatha.id, marks: [{ time: 1, x: 0, y: 0, z: 0, gait: 'stand' }] }]
    }

    // Bad joint channel
    const badJoint = structuredClone(base)
    badJoint.tracks[0]!.marks[0]!.jointsDeg = { bogusJoint: 30 }
    expect(() => applyMotionSketch(sc, shot.id, badJoint)).toThrow(/unknown joint channel "bogusJoint"/)

    // Bad clip id
    const badClip = structuredClone(base)
    badClip.tracks[0]!.marks[0]!.clip = { id: 'nonexistentClip', at: 0 }
    expect(() => applyMotionSketch(sc, shot.id, badClip, { knownClips: new Set(['idle']) })).toThrow(/unknown mocap clip "nonexistentClip"/)

    // Out of window
    const outOfWin = structuredClone(base)
    outOfWin.tracks[0]!.marks[0]!.time = 4.5
    expect(() => applyMotionSketch(sc, shot.id, outOfWin)).toThrow(/falls outside window/)

    // Non-finite number
    const badNum = structuredClone(base)
    badNum.tracks[0]!.marks[0]!.y = Number.NaN
    expect(() => applyMotionSketch(sc, shot.id, badNum)).toThrow(/finite number/)

    // Original scene completely untouched
    expect(sc).toEqual(snapshot)
  })
})
