// Fork addition (2026): triangle meshes and the inside test of the collision check; see MODIFICATIONS.md.
/**
 * A set piece as triangles (9 floats each), with a bounding-volume tree, and
 * the Scene 4 auditor's inside test: a point is inside when the first
 * surface straight up faces up (the triangle's winding gives its outside),
 * and its depth is the nearest surface along ±x, ±y, ±z (a ray that escapes
 * an open mesh is ignored, as section 4 of the auditor ignores it).
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import type { V3 } from '../types'

export interface TriMesh {
  tris: Float32Array
  min: V3
  max: V3
  /** Per node: min x, y, z, max x, y, z. */
  bounds: Float64Array
  /** Per node: left child, right child (−1 on a leaf), first index into `order`, count (0 on an inner node). */
  nodes: Int32Array
  order: Int32Array
}

const LEAF = 8
const EPS = 1e-9

/** A mesh of triangles (9 floats each: three corners), its tree built once. */
export function triMesh(tris: Float32Array): TriMesh {
  const n = Math.floor(tris.length / 9)
  const order = new Int32Array(n)
  const cx = new Float64Array(n)
  const cy = new Float64Array(n)
  const cz = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    order[i] = i
    const b = i * 9
    cx[i] = (tris[b]! + tris[b + 3]! + tris[b + 6]!) / 3
    cy[i] = (tris[b + 1]! + tris[b + 4]! + tris[b + 7]!) / 3
    cz[i] = (tris[b + 2]! + tris[b + 5]! + tris[b + 8]!) / 3
  }
  const bounds: number[] = []
  const nodes: number[] = []
  const build = (start: number, count: number): number => {
    const id = nodes.length / 4
    nodes.push(-1, -1, start, count)
    let x0 = Infinity
    let y0 = Infinity
    let z0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    let z1 = -Infinity
    for (let k = start; k < start + count; k++) {
      const b = order[k]! * 9
      for (let c = 0; c < 9; c += 3) {
        x0 = Math.min(x0, tris[b + c]!)
        y0 = Math.min(y0, tris[b + c + 1]!)
        z0 = Math.min(z0, tris[b + c + 2]!)
        x1 = Math.max(x1, tris[b + c]!)
        y1 = Math.max(y1, tris[b + c + 1]!)
        z1 = Math.max(z1, tris[b + c + 2]!)
      }
    }
    bounds.push(x0, y0, z0, x1, y1, z1)
    if (count <= LEAF) return id
    const ex = x1 - x0
    const ey = y1 - y0
    const ez = z1 - z0
    const key = ex >= ey && ex >= ez ? cx : ey >= ez ? cy : cz
    const part = Array.from(order.subarray(start, start + count)).sort((a, b) => key[a]! - key[b]! || a - b)
    order.set(part, start)
    const half = count >> 1
    nodes[id * 4 + 3] = 0
    const left = build(start, half)
    const right = build(start + half, count - half)
    nodes[id * 4] = left
    nodes[id * 4 + 1] = right
    return id
  }
  if (n > 0) build(0, n)
  const B = new Float64Array(bounds)
  return {
    tris,
    min: n ? { x: B[0]!, y: B[1]!, z: B[2]! } : { x: 0, y: 0, z: 0 },
    max: n ? { x: B[3]!, y: B[4]!, z: B[5]! } : { x: 0, y: 0, z: 0 },
    bounds: B,
    nodes: new Int32Array(nodes),
    order
  }
}

/** The ray from p along an axis enters this box (slab test; axis 0/1/2, sign ±1) before `far`. */
function hitsBox(m: TriMesh, node: number, px: number, py: number, pz: number, axis: number, sign: number, far: number): boolean {
  const b = node * 6
  const B = m.bounds
  if (axis !== 0 && (px < B[b]! || px > B[b + 3]!)) return false
  if (axis !== 1 && (py < B[b + 1]! || py > B[b + 4]!)) return false
  if (axis !== 2 && (pz < B[b + 2]! || pz > B[b + 5]!)) return false
  const lo = B[b + axis]!
  const hi = B[b + 3 + axis]!
  const o = axis === 0 ? px : axis === 1 ? py : pz
  return sign > 0 ? hi >= o && lo - o < far : lo <= o && o - hi < far
}

/** Scratch node stack for `firstHit` (grown as needed). */
let nodeStack = new Int32Array(64)

/** The nearest triangle hit along an axis from p, nearer than `far`: its distance and its face normal's y; null when there is none. */
function firstHit(m: TriMesh, p: V3, axis: number, sign: number, far = Infinity): { t: number; ny: number } | null {
  if (m.order.length === 0) return null
  const dx = axis === 0 ? sign : 0
  const dy = axis === 1 ? sign : 0
  const dz = axis === 2 ? sign : 0
  const T = m.tris
  let best = far
  let ny = 0
  let top = 0
  nodeStack[top++] = 0
  while (top > 0) {
    const node = nodeStack[--top]!
    if (!hitsBox(m, node, p.x, p.y, p.z, axis, sign, best)) continue
    const count = m.nodes[node * 4 + 3]!
    if (count === 0) {
      if (top + 2 > nodeStack.length) {
        const grown = new Int32Array(nodeStack.length * 2)
        grown.set(nodeStack)
        nodeStack = grown
      }
      nodeStack[top++] = m.nodes[node * 4]!
      nodeStack[top++] = m.nodes[node * 4 + 1]!
      continue
    }
    const start = m.nodes[node * 4 + 2]!
    for (let k = start; k < start + count; k++) {
      const i = m.order[k]! * 9
      const ax = T[i]!
      const ay = T[i + 1]!
      const az = T[i + 2]!
      const e1x = T[i + 3]! - ax
      const e1y = T[i + 4]! - ay
      const e1z = T[i + 5]! - az
      const e2x = T[i + 6]! - ax
      const e2y = T[i + 7]! - ay
      const e2z = T[i + 8]! - az
      const px = dy * e2z - dz * e2y
      const py = dz * e2x - dx * e2z
      const pz = dx * e2y - dy * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-12) continue
      const inv = 1 / det
      const tx = p.x - ax
      const ty = p.y - ay
      const tz = p.z - az
      const u = (tx * px + ty * py + tz * pz) * inv
      if (u < 0 || u > 1) continue
      const qx = ty * e1z - tz * e1y
      const qy = tz * e1x - tx * e1z
      const qz = tx * e1y - ty * e1x
      const v = (dx * qx + dy * qy + dz * qz) * inv
      if (v < 0 || u + v > 1) continue
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv
      if (t <= EPS || t >= best) continue
      best = t
      ny = e1z * e2x - e1x * e2z
    }
  }
  return best < far ? { t: best, ny } : null
}

/** The rays `insideDepth` tries after +y. */
const RAYS = [[0, 1], [0, -1], [1, -1], [2, 1], [2, -1]] as const

/** How deep p is inside the mesh (m): the nearest surface along ±x, ±y, ±z; 0 outside. */
export function insideDepth(m: TriMesh, p: V3): number {
  if (p.x < m.min.x || p.y < m.min.y || p.z < m.min.z || p.x > m.max.x || p.y > m.max.y || p.z > m.max.z) return 0
  const up = firstHit(m, p, 1, 1)
  if (!up || up.ny <= 0) return 0
  let d = up.t
  for (const [axis, sign] of RAYS) {
    const h = firstHit(m, p, axis, sign, d)
    if (h) d = h.t
  }
  return d
}

/**
 * The solid spans of a vertical column at (x, z), top down: the column cut at every surface it crosses, each
 * piece solid when its middle is inside (the first surface straight up faces up, as `insideDepth` judges it).
 */
export function columnSpans(m: TriMesh, x: number, z: number): { y0: number; y1: number }[] {
  const out: { y0: number; y1: number }[] = []
  if (x < m.min.x || z < m.min.z || x > m.max.x || z > m.max.z) return out
  const cuts: number[] = []
  let y = m.max.y + 1e-3
  for (let guard = 0; guard < 4096; guard++) {
    const h = firstHit(m, { x, y, z }, 1, -1)
    if (!h) break
    y -= h.t
    cuts.push(y)
    y -= 1e-6
  }
  for (let i = 0; i + 1 < cuts.length; i++) {
    const top = cuts[i]!
    const bottom = cuts[i + 1]!
    const up = firstHit(m, { x, y: (top + bottom) / 2, z }, 1, 1)
    if (!up || up.ny <= 0) continue
    const last = out.at(-1)
    if (last && last.y0 === top) last.y0 = bottom
    else out.push({ y0: bottom, y1: top })
  }
  return out
}

/** Height of the first surface straight above p, or null. */
export function surfaceAbove(m: TriMesh, p: V3): number | null {
  const h = firstHit(m, p, 1, 1)
  return h ? p.y + h.t : null
}

/** Height of the first surface straight below p, or null. */
export function surfaceBelow(m: TriMesh, p: V3): number | null {
  const h = firstHit(m, p, 1, -1)
  return h ? p.y - h.t : null
}

/** A box's triangles, wound outward; `open` leaves out its top or bottom face. */
export function boxTris(min: V3, max: V3, open?: 'top' | 'bottom'): Float32Array {
  const c = (i: number): [number, number, number] => [i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z]
  // Each face's corners counter-clockwise seen from outside.
  const faces: [number[], string][] = [
    [[0, 4, 6, 2], '-x'],
    [[1, 3, 7, 5], '+x'],
    [[0, 1, 5, 4], 'bottom'],
    [[2, 6, 7, 3], 'top'],
    [[0, 2, 3, 1], '-z'],
    [[4, 5, 7, 6], '+z']
  ]
  const out: number[] = []
  for (const [q, name] of faces) {
    if (name === open) continue
    for (const k of [q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!]) out.push(...c(k))
  }
  return new Float32Array(out)
}
