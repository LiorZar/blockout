// Fork addition (2026): the set the collision check tests against, from the scene's props; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { insideDepth } from '@engine/collide/mesh'
import { createActorMark, createEntity, createScene } from '@engine/schema'
import { collisionSet } from '@renderer/collision-set'

function room() {
  const scene = createScene(1)
  const chair = createEntity('furniture.chair', 'Chair', { x: 2, y: 0, z: -1 })
  chair.transform.rotationY = 0.6
  const table = createEntity('furniture.diningTable', 'Table', { x: 0, y: 0, z: 0 })
  scene.entities.push(chair, table)
  return { scene, chair, table }
}

describe('the set for the collision check', () => {
  it('bakes catalog furniture into world pieces with a stable key', () => {
    const { scene, chair, table } = room()
    const set = collisionSet(scene, scene.blocking[0])
    expect(set.pieces.map((p) => p.entityId).sort()).toEqual([chair.id, table.id].sort())
    expect(set.pieces.every((p) => !p.moving)).toBe(true)
    const seat = set.pieces.find((p) => p.entityId === chair.id)!
    expect(insideDepth(seat.mesh, { x: 2, y: 0.45, z: -1 })).toBeGreaterThan(0.02)
    expect(insideDepth(seat.mesh, { x: 2, y: 1.3, z: -1 })).toBe(0)
    expect(collisionSet(scene, scene.blocking[0]).key).toBe(set.key)
    chair.transform.position.x = 2.5
    const moved = collisionSet(scene, scene.blocking[0])
    expect(moved.key).not.toBe(set.key)
    expect(insideDepth(moved.pieces.find((p) => p.entityId === chair.id)!.mesh, { x: 2.5, y: 0.45, z: -1 })).toBeGreaterThan(0.02)
  })

  it('keeps a chair with marks in the take as a moving piece in its own space', () => {
    const { scene, chair } = room()
    scene.blocking[0]!.tracks.push({ entityId: chair.id, marks: [createActorMark({ x: 2, y: 0, z: -1 }, 0, 'stand')] })
    const piece = collisionSet(scene, scene.blocking[0]).pieces.find((p) => p.entityId === chair.id)!
    expect(piece.moving).toBe(true)
    expect(insideDepth(piece.mesh, { x: 0, y: 0.45, z: 0 })).toBeGreaterThan(0.02)
  })

  it('keeps its static pieces when only the take changes', () => {
    const { scene, chair, table } = room()
    const a = scene.blocking[0]!
    const b = { ...a, id: 'take-b', tracks: [{ entityId: chair.id, marks: [createActorMark({ x: 2, y: 0, z: -1 }, 0, 'stand')] }] }
    const first = collisionSet(scene, a)
    const second = collisionSet(scene, b)
    expect(second.key).not.toBe(first.key)
    expect(second.pieces.find((p) => p.entityId === table.id)!.mesh).toBe(first.pieces.find((p) => p.entityId === table.id)!.mesh)
    expect(collisionSet(scene, a)).toBe(first)
  })

  it('leaves out people, animals, weapons and what is not exported', () => {
    const { scene, table } = room()
    table.excludeFromExport = true
    scene.entities.push(createEntity('person.mannequinMale', 'Man', { x: 4, y: 0, z: 0 }), createEntity('animal.dog', 'Dog', { x: 5, y: 0, z: 0 }), createEntity('prop.katana', 'Katana', { x: 6, y: 0, z: 0 }))
    expect(collisionSet(scene, scene.blocking[0]).pieces.map((p) => p.entityId)).toEqual([scene.entities[0]!.id])
  })
})
