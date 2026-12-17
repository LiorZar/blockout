// Fork addition (2026): the set as triangles for the collision check (src/engine/collide/set.ts); see MODIFICATIONS.md.
// Catalog props are built once per asset and params; imported models give the triangles they were
// loaded with (drama-geometry.ts). People, animals and weapons are not set. A prop with marks in the
// take, a hold, a holder or a parent moves: it stays in its own space and the check poses it.
import * as THREE from 'three'
import { assetSpec } from '@engine/assets'
import { triMesh, type TriMesh } from '@engine/collide/mesh'
import type { CollisionSet, SetPiece } from '@engine/collide/set'
import { bodyInSet, inSetWarning } from '@engine/collide/placement'
import { headingOf } from '@engine/path'
import type { ActorMark, BlockingTake, Entity, GaitId, Scene, V3 } from '@engine/types'
import { customTriangles, trianglesOf } from './drama-geometry'
import { buildAsset } from './viewport/builders'

const NOT_SET = new Set(['people', 'animals', 'weapons'])
const local = new Map<string, Float32Array>()
/** Recent sets by key: a drama's shots, its stage pass and the placement warnings take turns asking. */
const recent = new Map<string, CollisionSet>()
const RECENT = 8
/** Each piece's mesh by what it is and where it stands, so a set for another take keeps its static pieces (and their occupancy). */
const meshes = new Map<string, TriMesh>()
const MESHES = 512

/** A catalog asset's triangles in its own space, without what its own animation moves (the club's light cones). */
function catalogTriangles(e: Entity): Float32Array {
  const key = `${e.assetId}|${JSON.stringify(e.params ?? {})}`
  const hit = local.get(key)
  if (hit) return hit
  const built = buildAsset(e.assetId, e.params)
  const group = built.group
  const moves = new Set<THREE.Object3D>()
  if (built.animate) {
    const pose = (time: number): Map<THREE.Object3D, THREE.Matrix4> => {
      built.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time })
      group.updateMatrixWorld(true)
      const m = new Map<THREE.Object3D, THREE.Matrix4>()
      group.traverse((o) => m.set(o, o.matrixWorld.clone()))
      return m
    }
    const rest = pose(0)
    for (const time of [1.3, 3.7]) for (const [o, m] of pose(time)) if (!m.equals(rest.get(o)!)) moves.add(o)
    pose(0)
  }
  const tris = trianglesOf(group, moves)
  local.set(key, tris)
  return tris
}

function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(36)
}

/** The scene's set for the collision check: static pieces baked to the world, moving ones in their own space. */
export function collisionSet(scene: Scene, take: BlockingTake | undefined): CollisionSet {
  const tracked = new Set((take?.tracks ?? []).filter((t) => t.marks.length > 0 || t.holds?.length).map((t) => t.entityId))
  const parts: { e: Entity; tris: Float32Array; moving: boolean }[] = []
  for (const e of scene.entities) {
    if (NOT_SET.has(assetSpec(e.assetId).category) || e.assetId.startsWith('person.') || e.excludeFromExport) continue
    const tris = e.sourceFile ? customTriangles(e) : catalogTriangles(e)
    if (!tris?.length) continue
    parts.push({ e, tris, moving: tracked.has(e.id) || !!e.holds?.length || !!e.heldBy || !!e.attachedTo })
  }
  const keys = parts.map(({ e, tris, moving }) => {
    const { position: p, rotationY, scale } = e.transform
    return [e.id, e.assetId, JSON.stringify(e.params ?? {}), e.sourceFile ?? '', tris.length, moving ? 'm' : `${p.x},${p.y},${p.z},${rotationY},${scale}`].join('|')
  })
  const key = hash(keys.join('\n'))
  const known = recent.get(key)
  if (known) {
    recent.delete(key)
    recent.set(key, known)
    return known
  }
  const pieces: SetPiece[] = parts.map((part, i) => {
    const { e, moving } = part
    const name = e.label?.text ?? e.name
    let mesh = meshes.get(keys[i]!)
    if (!mesh) {
      if (meshes.size >= MESHES) meshes.clear()
      meshes.set(keys[i]!, (mesh = bake(part)))
    }
    return moving ? { entityId: e.id, name, mesh, moving: true } : { entityId: e.id, name, mesh }
  })
  const set = { key, pieces }
  recent.set(key, set)
  if (recent.size > RECENT) recent.delete(recent.keys().next().value!)
  return set
}

/** A piece's mesh: a moving one in its own space, a static one baked to the world. */
function bake({ e, tris, moving }: { e: Entity; tris: Float32Array; moving: boolean }): TriMesh {
  if (moving) return triMesh(tris)
  const { position: p, rotationY: h, scale: k } = e.transform
  const c = Math.cos(h)
  const s = Math.sin(h)
  const world = new Float32Array(tris.length)
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i]! * k
    const z = tris[i + 2]! * k
    world[i] = p.x + x * c + z * s
    world[i + 1] = p.y + tris[i + 1]! * k
    world[i + 2] = p.z - x * s + z * c
  }
  return triMesh(world)
}

/** Fork (collide/): "<label> stands 2.4 cm into <piece>" when a person at a spot is in the set's static pieces (nothing moves). */
export function placementWarning(scene: Scene, entity: Entity, at: { position: V3; heading: number; gait: GaitId }): string | undefined {
  if (!entity.assetId.startsWith('person.')) return undefined
  const set = collisionSet(scene, undefined)
  return inSetWarning(set, entity.label?.text || entity.name, bodyInSet(set, entity, at))
}

/** Where a mark faces on arrival: its own heading, else along the leg into it, else `fallback`. */
export function arrivalHeading(marks: readonly ActorMark[], i: number, fallback: number): number {
  const m = marks[i]!
  if (m.arriveHeading !== undefined) return m.arriveHeading
  const prev = marks[i - 1]
  if (!prev || Math.hypot(m.position.x - prev.position.x, m.position.z - prev.position.z) < 1e-6) return fallback
  return headingOf({ x: m.position.x - prev.position.x, y: 0, z: m.position.z - prev.position.z })
}
