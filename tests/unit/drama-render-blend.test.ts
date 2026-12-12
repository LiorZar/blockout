// Fork addition (2026): the rendered bot keeps its acting continuous through a walk's blends out of and into a living clip (natural-motion final review); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildAsset, type AnimInput } from '@renderer/viewport/builders'
import { registerMocapTemplate } from '@renderer/mocap/library'
import { holdLive, numberMarks, walkTo } from '@engine/drama/blocking'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import type { ActingTrack, EntityState } from '@engine/types'
import { fixtureCharacter } from './mocap-three-fixture'
import { MALE, loopClip, stage } from './drama-fixture'
import { performanceOf } from './drama-performance'
import { registerDramaClips, kitchen } from './drama-kitchen'
import { gripOf } from '@engine/drama/holds'
import { personDims } from '@engine/skeleton'
import { botInput } from '@renderer/mocap/scene'
import { GAITS } from '@engine/gaits'

beforeAll(() => {
  registerMocapTemplate(MALE, fixtureCharacter())
  loopClip('breathe', 60, { torsoX: 0.03, headX: 0.02 })
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

describe('acting through a walk blend, as rendered', () => {
  it('a sad walker leaving and reaching a living hold has no head pop', () => {
    const O = { x: 0, y: 0, z: 0 }
    const to = { x: 0, y: 0, z: -3 }
    const hold = holdLive({ pos: O, heading: 0 }, 0, 1, 'breathe', 0.2)
    const walk = walkTo(O, to, 1, { tempo: 1 })
    const after = holdLive({ pos: to, heading: 0 }, walk.end + 0.35, walk.end + 2, 'breathe', 0.2)
    const s = stage([{ assetId: MALE, marks: numberMarks([...hold.marks, ...walk.marks, ...after.marks], 'w') }], walk.end + 2)
    const acting: ActingTrack = { seed: 1, posture: [{ from: -1, to: 20, emotion: 'sad', weight: 1 }] }
    s.scene.blocking[0]!.tracks[0]!.acting = acting
    const ev = s.ev()
    const visual = buildAsset(MALE)
    const head = (): THREE.Vector3 => {
      visual.group.updateMatrixWorld(true)
      const m = visual.group.getObjectByName('head')!
      return new THREE.Vector3().setFromMatrixPosition(m.matrixWorld)
    }
    const at = (t: number): { st: EntityState; h: THREE.Vector3 } => {
      const st = ev.evaluate(t).entities[0]!
      const input: AnimInput = { gait: st.gait, phase: 0, speed: st.speed, distance: st.distanceTravelled, time: t, scale: 1, ...(st.joints ? { overrides: st.joints } : {}), ...(st.clip ? { clip: st.clip } : {}) }
      visual.animate!(input)
      return { st, h: head() }
    }
    // The head in the body's own frame, frame by frame across both blends.
    let prev: THREE.Vector3 | null = null
    let worst = 0
    for (const [a, b] of [[0.8, 1.6], [walk.end - 0.6, walk.end + 0.8]] as const) {
      prev = null
      for (let f = Math.round(a * 24); f <= Math.round(b * 24); f++) {
        const { st, h } = at(f / 24)
        void st
        // The visual sits at the body's root (SceneManager moves its group): the head is already in the body's frame.
        const local = h
        if (prev) worst = Math.max(worst, local.distanceTo(prev))
        prev = local
      }
    }
    expect(worst).toBeLessThan(0.02)
  })
})

it('#05 walking with bread keeps it on the rendered palm', () => {
  registerDramaClips()
  loopClip('walk', 31, { shoulderLX: 0.6, shoulderRX: -0.6, hipLX: 0.4, hipRX: -0.4 })
  const { ev, scene, holds, entities } = performanceOf('Father take bread at 0.1\nFather rise at 1.4\nFather walk to 0, 3 at 5')
  const bread = entities.bread!.id
  const { by, hand } = holds.get(bread)![0]!
  const e = scene.entities.find((x) => x.id === by)!
  const visual = buildAsset(MALE, e.params)
  const stateAt = (t: number) => ev.evaluateEntities(t).find((x) => x.entityId === by)!
  const inputAt = (time: number): AnimInput => {
    const st = stateAt(time)
    const stride = GAITS[st.gait].strideLength
    return { time, gait: st.gait, speed: st.speed, phase: stride ? (st.distanceTravelled / stride) % 1 : 0, distance: st.distanceTravelled, overrides: st.joints }
  }
  for (const t of [160 / 24, 5.15, 7, 8.9, 6, 9.2]) {
    const st = stateAt(t)
    const input = inputAt(t)
    botInput(e, st, input, { inputAt, stateAt, memo: ev, held: new Set() })
    visual.animate!(input)
    visual.group.position.copy(st.position)
    visual.group.rotation.y = st.heading
    const p = visual.group.getObjectByName('grip' + hand)!.localToWorld(new THREE.Vector3(0, -personDims(MALE, e.params).lowerArmLen, 0))
    const grip = gripOf(ev.evaluateEntities(t).find((x) => x.entityId === bread)!)
    expect(p.distanceTo(new THREE.Vector3().copy(grip)), String(t)).toBeLessThan(0.01)
    expect(p.distanceTo(new THREE.Vector3().copy(ev.finalPoseAt(by, t)!.points[hand === 'L' ? 'handL' : 'handR']))).toBeLessThan(1e-6)
  }
})

it('#06 matches uninterrupted joints through cut, braking and plant history', () => {
  registerDramaClips()
  loopClip('walk', 31, { hipLX: 0.35, hipRX: -0.35, shoulderRX: 0.5 })
  const starts = [0, 0.437, 2.95, 3.79]
  const empty = kitchen()
  empty.scene.entities = empty.scene.entities.filter((e) => e.assetId === 'furniture.chair')
  for (const chair of empty.scene.entities) chair.transform.position.x = 6
  const s = performanceOf('Son walk to 0, 0 at 0', { shots: starts.map((start, i) => ({ id: 's' + i, start, duration: 5 })) }, empty)
  const id = s.entityIds.Son!
  for (const [i, start] of starts.entries()) {
    const ev = s.shotAt(i)
    for (const t of [0, 0.1, 1 / 24, 0.26, 0.67, 0]) {
      const a = s.ev.finalPoseAt(id, start + t)!.points
      const b = ev.finalPoseAt(id, t)!.points
      for (const joint of ['head', 'pelvis', 'handL', 'handR', 'footL', 'footR'] as const)
        expect(new THREE.Vector3().copy(a[joint]).distanceTo(new THREE.Vector3().copy(b[joint])), [start, t, joint].join(' ')).toBeLessThan(1e-5)
    }
  }
})

it('#06 an explicit living departure does not double-fade through a second idle', () => {
  const s = stage([{ assetId: MALE, marks: [
    { ...holdLive({ pos: { x: 0, y: 0, z: 0 }, heading: 0 }, 0, 1, 'breathe', 0).marks[0]!, hold: 1 },
    { ...walkTo({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -3 }, 1, { tempo: 1 }).marks[1]! }
  ] }])
  loopClip('idle', 60, { headX: 0.25 })
  loopClip('walk', 31, { hipLX: 0.4, hipRX: -0.4 })
  s.scene.blocking[0]!.performanceStart = 0
  s.scene.blocking[0]!.tracks[0]!.acting = { seed: 12 }
  const ev = s.ev()
  const at = (t: number): AnimInput => {
    const st = ev.evaluateEntities(t)[0]!
    return { time: t, gait: st.gait, phase: 0, speed: st.speed, distance: st.distanceTravelled }
  }
  const input = at(1.15)
  botInput(s.entities[0]!, ev.evaluateEntities(1.15)[0]!, input, { inputAt: at, held: new Set() })
  expect(input.clip?.id).toBe('breathe')
  expect(input.clip?.w).toBeGreaterThan(0)
  expect(input.from).toBeUndefined()
})
