// Fork addition (2026): an imported set's floor cells as boxes (the Drama Director's solids); see MODIFICATIONS.md.
/**
 * A GLB room is one mesh: its bounding box covers the whole floor, so it
 * cannot stand in for the walls a performer walks around. Here each static
 * piece is cut into floor cells (5 cm); a cell is solid where a solid span of
 * its column (`columnSpans`) reaches into the body band (0.35–1.8 m), and the
 * solid cells merge row by row into rectangles of about one height. A mesh
 * with no closed solid in the band (a room of single planes) gets its walls
 * from its steep triangles instead: each cell one crosses in the band is solid.
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import type { SetBox } from '../camera-clear'
import { columnSpans, type TriMesh } from './mesh'
import type { CollisionSet } from './set'

export interface OccupancyOpts {
  cell?: number
  y0?: number
  y1?: number
}

const CELL = 0.05
const BAND_LO = 0.35
const BAND_HI = 1.8
/** Cells whose tops differ by more than this keep to separate boxes. */
const STEP = 0.1
/** A triangle whose normal's |y| is below this stands steep enough to be a thin wall. */
const STEEP = 0.5

const MEMO = new WeakMap<TriMesh, Map<string, Omit<SetBox, 'entityId' | 'name'>[]>>()

/** The static pieces' solid floor cells, merged into boxes (world space, heading 0). */
export function occupancyBoxes(set: CollisionSet, opts: OccupancyOpts = {}): SetBox[] {
  const out: SetBox[] = []
  for (const piece of set.pieces) {
    if (piece.moving) continue
    for (const b of boxesOf(piece.mesh, opts)) out.push({ ...b, entityId: piece.entityId, name: piece.name })
  }
  return out
}

function boxesOf(m: TriMesh, opts: OccupancyOpts): Omit<SetBox, 'entityId' | 'name'>[] {
  const cell = opts.cell ?? CELL
  const lo = opts.y0 ?? BAND_LO
  const hi = opts.y1 ?? BAND_HI
  const key = `${cell}|${lo}|${hi}`
  let known = MEMO.get(m)
  if (!known) MEMO.set(m, (known = new Map()))
  const hit = known.get(key)
  if (hit) return hit

  const nx = Math.max(1, Math.ceil((m.max.x - m.min.x) / cell - 1e-9))
  const nz = Math.max(1, Math.ceil((m.max.z - m.min.z) / cell - 1e-9))
  // Each cell's solid in the band: its bottom and top, or NaN.
  const bottom = new Float64Array(nx * nz).fill(NaN)
  const top = new Float64Array(nx * nz).fill(NaN)
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      let a = Infinity
      let b = -Infinity
      for (const s of columnSpans(m, m.min.x + (i + 0.5) * cell, m.min.z + (j + 0.5) * cell)) {
        if (s.y1 <= lo || s.y0 >= hi) continue
        a = Math.min(a, s.y0)
        b = Math.max(b, s.y1)
      }
      if (b > a) {
        bottom[j * nx + i] = a
        top[j * nx + i] = b
      }
    }
  if (bottom.every((v) => Number.isNaN(v))) thinWalls(m, cell, lo, hi, nx, bottom, top)

  const level = (k: number): number => Math.round(top[k]! / STEP)
  interface Open {
    i0: number
    i1: number
    j0: number
    level: number
    y0: number
    y1: number
  }
  const boxes: Omit<SetBox, 'entityId' | 'name'>[] = []
  const close = (r: Open, j1: number): void => {
    const x0 = m.min.x + r.i0 * cell
    const x1 = m.min.x + (r.i1 + 1) * cell
    const z0 = m.min.z + r.j0 * cell
    const z1 = m.min.z + j1 * cell
    boxes.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, heading: 0, y0: r.y0, y1: r.y1 })
  }
  let open: Open[] = []
  for (let j = 0; j <= nz; j++) {
    // This row's runs: solid cells side by side at about one height.
    const runs: Open[] = []
    for (let i = 0; j < nz && i < nx; i++) {
      const k = j * nx + i
      if (Number.isNaN(top[k]!)) continue
      const last = runs.at(-1)
      if (last && last.i1 === i - 1 && last.level === level(k)) {
        last.i1 = i
        last.y0 = Math.min(last.y0, bottom[k]!)
        last.y1 = Math.max(last.y1, top[k]!)
      } else runs.push({ i0: i, i1: i, j0: j, level: level(k), y0: bottom[k]!, y1: top[k]! })
    }
    const next: Open[] = []
    for (const r of runs) {
      const same = open.find((o) => o.i0 === r.i0 && o.i1 === r.i1 && o.level === r.level)
      if (same) {
        same.y0 = Math.min(same.y0, r.y0)
        same.y1 = Math.max(same.y1, r.y1)
        next.push(same)
      } else next.push(r)
    }
    for (const o of open) if (!next.includes(o)) close(o, j)
    open = next
  }
  known.set(key, boxes)
  return boxes
}

/** A mesh of single planes: each steep triangle fills the cells it crosses in the band, from its lowest to its highest corner. */
function thinWalls(m: TriMesh, cell: number, lo: number, hi: number, nx: number, bottom: Float64Array, top: Float64Array): void {
  const t = m.tris
  const nz = bottom.length / nx
  for (let k = 0; k < t.length; k += 9) {
    const ax = t[k]!
    const ay = t[k + 1]!
    const az = t[k + 2]!
    const ux = t[k + 3]! - ax
    const uy = t[k + 4]! - ay
    const uz = t[k + 5]! - az
    const vx = t[k + 6]! - ax
    const vy = t[k + 7]! - ay
    const vz = t[k + 8]! - az
    const ny = uz * vx - ux * vz
    const len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx)
    if (len < 1e-12 || Math.abs(ny) / len >= STEEP) continue
    const y0 = Math.min(ay, ay + uy, ay + vy)
    const y1 = Math.max(ay, ay + uy, ay + vy)
    if (y1 <= lo || y0 >= hi) continue
    const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz)) / (cell / 2)))
    for (let i = 0; i <= steps; i++)
      for (let j = 0; i + j <= steps; j++) {
        const y = ay + (uy * i + vy * j) / steps
        if (y <= lo || y >= hi) continue
        const ci = Math.min(nx - 1, Math.max(0, Math.floor((ax + (ux * i + vx * j) / steps - m.min.x) / cell)))
        const cj = Math.min(nz - 1, Math.max(0, Math.floor((az + (uz * i + vz * j) / steps - m.min.z) / cell)))
        const c = cj * nx + ci
        bottom[c] = Number.isNaN(bottom[c]!) ? y0 : Math.min(bottom[c]!, y0)
        top[c] = Number.isNaN(top[c]!) ? y1 : Math.max(top[c]!, y1)
      }
  }
}
