// Fork addition (2026): unit tests for deterministic embedded glTF AnimationClip playback on custom.* entities; see MODIFICATIONS.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createActorMark, createEntity, createProject } from '@engine/schema'
import { ShotEvaluator } from '@engine/evaluate'
import { CustomAnimPlayer, clearCustomAnims, customAnimList, registerCustomAnims } from '@renderer/viewport/custom-anim'

function makeTestRig(): { root: THREE.Group; wing: THREE.Object3D; clips: THREE.AnimationClip[] } {
  const root = new THREE.Group()
  const wing = new THREE.Object3D()
  wing.name = 'Wing'
  wing.position.set(0, 1, 0)
  root.add(wing)

  // Clip 1: moves Wing.position.x from 0 to 2 over 1.0 s
  const flap = new THREE.AnimationClip('Flap', 1.0, [
    new THREE.VectorKeyframeTrack('Wing.position', [0, 1], [0, 1, 0, 2, 1, 0])
  ])
  // Clip 2: moves Wing.position.y from 1 to 3 over 1.0 s (leaves X untouched)
  const bow = new THREE.AnimationClip('Bow', 1.0, [
    new THREE.VectorKeyframeTrack('Wing.position', [0, 1], [0, 1, 0, 0, 3, 0])
  ])
  return { root, wing, clips: [flap, bow] }
}

describe('CustomAnimPlayer deterministic glTF animation playback', () => {
  it('evaluates identical poses regardless of seek order and restores rest pose cleanly', () => {
    const { root, wing, clips } = makeTestRig()
    const player = new CustomAnimPlayer(root, clips)
    const entity = createEntity('custom.hawk', 'Hawk', { x: 0, y: 0, z: 0 })
    entity.params = { anim: 'Flap', animLoop: 0 }

    expect(player.list()).toEqual([
      { name: 'Flap', duration: 1 },
      { name: 'Bow', duration: 1 }
    ])

    player.apply(0.5, entity)
    const midForward = wing.position.clone()
    expect(midForward.x).toBeCloseTo(1.0, 5)
    expect(midForward.y).toBeCloseTo(1.0, 5)

    // Jump to end, then back to 0.5 — must be bit-identical
    player.apply(1.5, entity)
    expect(wing.position.x).toBeCloseTo(2.0, 5)

    player.apply(0.5, entity)
    expect(wing.position.x).toBe(midForward.x)
    expect(wing.position.y).toBe(midForward.y)

    // Switch to Bow: X must not carry stale state from Flap
    entity.params = { anim: 'Bow', animLoop: 0 }
    player.apply(0.5, entity)
    expect(wing.position.x).toBeCloseTo(0, 5)
    expect(wing.position.y).toBeCloseTo(2.0, 5)

    // Clear animation -> restores exact rest pose
    delete entity.params.anim
    player.apply(0.5, entity)
    expect(wing.position.x).toBeCloseTo(0, 5)
    expect(wing.position.y).toBeCloseTo(1.0, 5)

    player.dispose()
  })

  it('supports looping, rate, offset, and ShotEvaluator ClipState runs + crossfades on custom.* entities', () => {
    const { root, wing, clips } = makeTestRig()
    const player = new CustomAnimPlayer(root, clips)

    const doc = createProject('Hawk Anim')
    const sc = doc.scenes[0]!
    const hawk = createEntity('custom.hawk', 'Hawk', { x: 0, y: 0, z: 0 })
    sc.entities.push(hawk)

    const m0 = createActorMark({ x: 0, y: 0, z: 0 }, 0, 'stand')
    m0.clip = { id: 'Flap', at: 0 }
    const m1 = createActorMark({ x: 0, y: 2, z: -2 }, 2, 'stand')
    m1.clip = { id: 'Flap', at: 1 }
    sc.blocking[0]!.tracks.push({ entityId: hawk.id, marks: [m0, m1] })

    const ev = new ShotEvaluator(sc, sc.shots[0]!)
    const st = ev.evaluate(1.0).entities.find((e) => e.entityId === hawk.id)!
    expect(st.clip).toMatchObject({ id: 'Flap', t: 0.5 })
    expect(st.position.y).toBeCloseTo(1.0, 2)

    player.apply(1.0, hawk, st.clip)
    expect(wing.position.x).toBeCloseTo(1.0, 5)

    // Crossfade halfway between Flap (at 1 -> x=2, y=1) and Bow (at 1 -> x=0, y=3)
    player.apply(1.0, hawk, { id: 'Bow', t: 1.0, w: 0.5, from: { id: 'Flap', t: 1.0 } })
    expect(wing.position.x).toBeCloseTo(1.0, 4)
    expect(wing.position.y).toBeCloseTo(2.0, 4)

    // Registry helper smoke
    clearCustomAnims()
    registerCustomAnims(hawk.id, player.list())
    expect(customAnimList(hawk.id).length).toBe(2)
    clearCustomAnims()
    expect(customAnimList(hawk.id).length).toBe(0)

    player.dispose()
  })
})
