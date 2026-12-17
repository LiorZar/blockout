// Fork addition (2026): an imported room's floor cells as the Drama Director's boxes (collide/occupancy.ts); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { boxTris, triMesh } from '@engine/collide/mesh'
import { occupancyBoxes } from '@engine/collide/occupancy'
import type { CollisionSet } from '@engine/collide/set'
import type { SetBox } from '@engine/camera-clear'
import type { V3 } from '@engine/types'

const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const W = 3
const D = 2
const T = 0.1
const H = 2.5
/** The walls' footprints [x0, z0, x1, z1]. */
const WALLS = [
  [-W, -D, W, -D + T],
  [-W, D - T, W, D],
  [-W, -D + T, -W + T, D - T],
  [W - T, -D + T, W, D - T]
]

/** A 6×4 m room built as ONE mesh, as the set builder writes it: a floor slab and four 0.1 m walls 2.5 m high. */
function room(): CollisionSet {
  const tris = join(boxTris({ x: -W, y: -0.1, z: -D }, { x: W, y: 0, z: D }), ...WALLS.map(([x0, z0, x1, z1]) => boxTris({ x: x0!, y: 0, z: z0! }, { x: x1!, y: H, z: z1! })))
  return { key: 'room', pieces: [{ entityId: 'room', name: 'room', mesh: triMesh(tris) }] }
}

const quad = (a: V3, b: V3, c: V3, d: V3): Float32Array => new Float32Array([a, b, c, a, c, d].flatMap((p) => [p.x, p.y, p.z]))

/** The same room as single planes with no thickness (a floor and four walls), as cheap GLB rooms are built. */
function planeRoom(): CollisionSet {
  const tris = join(
    quad({ x: -W, y: 0, z: -D }, { x: W, y: 0, z: -D }, { x: W, y: 0, z: D }, { x: -W, y: 0, z: D }),
    quad({ x: -W, y: 0, z: -D }, { x: W, y: 0, z: -D }, { x: W, y: H, z: -D }, { x: -W, y: H, z: -D }),
    quad({ x: -W, y: 0, z: D }, { x: W, y: 0, z: D }, { x: W, y: H, z: D }, { x: -W, y: H, z: D }),
    quad({ x: -W, y: 0, z: -D }, { x: -W, y: 0, z: D }, { x: -W, y: H, z: D }, { x: -W, y: H, z: -D }),
    quad({ x: W, y: 0, z: -D }, { x: W, y: 0, z: D }, { x: W, y: H, z: D }, { x: W, y: H, z: -D })
  )
  return { key: 'planes', pieces: [{ entityId: 'room', name: 'room', mesh: triMesh(tris) }] }
}

const covers = (b: SetBox, x: number, z: number): boolean => Math.abs(x - b.x) <= b.hx && Math.abs(z - b.z) <= b.hz

describe('occupancyBoxes', () => {
  it('boxes the walls of a one-mesh room and leaves its floor free', () => {
    const boxes = occupancyBoxes(room())
    expect(boxes.length).toBeGreaterThan(0)
    expect(boxes.length).toBeLessThanOrEqual(8)
    for (const b of boxes) {
      expect(b.entityId).toBe('room')
      expect(b.name).toBe('room')
      expect(b.heading).toBe(0)
      expect(b.y1).toBeGreaterThanOrEqual(1.8)
      expect(b.y0).toBeLessThanOrEqual(0.35)
      // Every box lies in a wall (to the cell).
      const inWall = WALLS.some(([x0, z0, x1, z1]) => b.x - b.hx >= x0! - 0.051 && b.x + b.hx <= x1! + 0.051 && b.z - b.hz >= z0! - 0.051 && b.z + b.hz <= z1! + 0.051)
      expect(inWall, JSON.stringify(b)).toBe(true)
    }
    for (const [x, z] of [[0, 0], [1.5, 1], [-2.5, -1.5], [2.5, 1.5]]) expect(boxes.some((b) => covers(b, x!, z!)), `${x}, ${z}`).toBe(false)
    for (let x = -2.9; x <= 2.9; x += 0.2) {
      expect(boxes.some((b) => covers(b, x, -D + T / 2)), `north ${x}`).toBe(true)
      expect(boxes.some((b) => covers(b, x, D - T / 2)), `south ${x}`).toBe(true)
    }
    for (let z = -1.8; z <= 1.8; z += 0.2) {
      expect(boxes.some((b) => covers(b, -W + T / 2, z)), `west ${z}`).toBe(true)
      expect(boxes.some((b) => covers(b, W - T / 2, z)), `east ${z}`).toBe(true)
    }
  })

  it('boxes the walls of a room built of single planes and leaves its floor free', () => {
    const boxes = occupancyBoxes(planeRoom())
    expect(boxes.length).toBeGreaterThan(0)
    expect(boxes.length).toBeLessThanOrEqual(8)
    for (const b of boxes) {
      expect(b.y0, JSON.stringify(b)).toBeLessThanOrEqual(0.35)
      expect(b.y1, JSON.stringify(b)).toBeGreaterThanOrEqual(1.8)
      expect(Math.min(b.hx, b.hz), JSON.stringify(b)).toBeLessThanOrEqual(0.051)
    }
    for (const [x, z] of [[0, 0], [1.5, 1], [-2.5, -1.5], [2.5, 1.5]]) expect(boxes.some((b) => covers(b, x!, z!)), `${x}, ${z}`).toBe(false)
    for (let x = -2.9; x <= 2.9; x += 0.2) {
      expect(boxes.some((b) => covers(b, x, -D + 0.01)), `north ${x}`).toBe(true)
      expect(boxes.some((b) => covers(b, x, D - 0.01)), `south ${x}`).toBe(true)
    }
    for (let z = -1.8; z <= 1.8; z += 0.2) {
      expect(boxes.some((b) => covers(b, -W + 0.01, z)), `west ${z}`).toBe(true)
      expect(boxes.some((b) => covers(b, W - 0.01, z)), `east ${z}`).toBe(true)
    }
  })

  it('skips moving pieces and is the same for the same set', () => {
    const set = room()
    expect(occupancyBoxes({ key: 'moving', pieces: set.pieces.map((p) => ({ ...p, moving: true as const })) })).toEqual([])
    expect(occupancyBoxes(set)).toEqual(occupancyBoxes(room()))
  })
})
