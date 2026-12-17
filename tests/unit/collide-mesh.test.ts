// Fork addition (2026): triangle meshes and the inside test of the collision check; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { boxTris, insideDepth, surfaceAbove, surfaceBelow, triMesh } from '@engine/collide/mesh'
import type { V3 } from '@engine/types'

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** The auditor's measure, by brute force over every triangle. */
function bruteDepth(tris: Float32Array, p: V3): number {
  const first = (d: V3): { t: number; ny: number } | null => {
    let best: { t: number; ny: number } | null = null
    for (let i = 0; i < tris.length; i += 9) {
      const ax = tris[i]!, ay = tris[i + 1]!, az = tris[i + 2]!
      const e1x = tris[i + 3]! - ax, e1y = tris[i + 4]! - ay, e1z = tris[i + 5]! - az
      const e2x = tris[i + 6]! - ax, e2y = tris[i + 7]! - ay, e2z = tris[i + 8]! - az
      const px = d.y * e2z - d.z * e2y, py = d.z * e2x - d.x * e2z, pz = d.x * e2y - d.y * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-12) continue
      const inv = 1 / det
      const tx = p.x - ax, ty = p.y - ay, tz = p.z - az
      const u = (tx * px + ty * py + tz * pz) * inv
      if (u < 0 || u > 1) continue
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
      const v = (d.x * qx + d.y * qy + d.z * qz) * inv
      if (v < 0 || u + v > 1) continue
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv
      if (t <= 1e-9 || (best && t >= best.t)) continue
      best = { t, ny: e1z * e2x - e1x * e2z }
    }
    return best
  }
  const up = first({ x: 0, y: 1, z: 0 })
  if (!up || up.ny <= 0) return 0
  let d = up.t
  for (const dir of [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }]) {
    const h = first(dir)
    if (h) d = Math.min(d, h.t)
  }
  return d
}

describe('triangle mesh inside test', () => {
  it('measures a closed box: half its smallest side at the centre, nothing just outside', () => {
    const m = triMesh(boxTris({ x: 0, y: 0, z: 0 }, { x: 2, y: 1, z: 0.4 }))
    expect(insideDepth(m, { x: 1, y: 0.5, z: 0.2 })).toBeCloseTo(0.2, 6)
    expect(insideDepth(m, { x: 1.9, y: 0.5, z: 0.2 })).toBeCloseTo(0.1, 6)
    expect(insideDepth(m, { x: 2.001, y: 0.5, z: 0.2 })).toBe(0)
    expect(insideDepth(m, { x: 1, y: -0.001, z: 0.2 })).toBe(0)
  })

  it('treats an open box\'s cavity as outside and a closed thin slab as solid', () => {
    const open = triMesh(boxTris({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, 'top'))
    expect(insideDepth(open, { x: 0.5, y: 0.5, z: 0.5 })).toBe(0)
    // Open at the bottom: the top still faces up over the point, so it is inside (the escaping ray down is ignored).
    const lid = triMesh(boxTris({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, 'bottom'))
    expect(insideDepth(lid, { x: 0.5, y: 0.2, z: 0.5 })).toBeCloseTo(0.5, 6)
    const slab = triMesh(boxTris({ x: -2, y: -0.02, z: -2 }, { x: 2, y: 0, z: 2 }))
    expect(insideDepth(slab, { x: 0.3, y: -0.01, z: 0.1 })).toBeCloseTo(0.01, 6)
  })

  it('finds a point in either of two touching boxes of one mesh', () => {
    const m = triMesh(join(boxTris({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }), boxTris({ x: 1, y: 0, z: 0 }, { x: 2, y: 1, z: 1 })))
    expect(insideDepth(m, { x: 0.5, y: 0.5, z: 0.5 })).toBeCloseTo(0.5, 6)
    expect(insideDepth(m, { x: 1.5, y: 0.5, z: 0.5 })).toBeCloseTo(0.5, 6)
    expect(insideDepth(m, { x: 0.95, y: 0.5, z: 0.5 })).toBeCloseTo(0.05, 6)
    expect(insideDepth(m, { x: 2.5, y: 0.5, z: 0.5 })).toBe(0)
  })

  it('agrees with a brute-force scan on 50,000 random triangles', () => {
    const rnd = mulberry32(11)
    const tris = new Float32Array(50_000 * 9)
    for (let i = 0; i < 50_000; i++) {
      const c = { x: rnd() * 10, y: rnd() * 3, z: rnd() * 10 }
      for (let k = 0; k < 3; k++) {
        tris[i * 9 + k * 3] = c.x + (rnd() - 0.5) * 0.6
        tris[i * 9 + k * 3 + 1] = c.y + (rnd() - 0.5) * 0.6
        tris[i * 9 + k * 3 + 2] = c.z + (rnd() - 0.5) * 0.6
      }
    }
    const t0 = performance.now()
    const m = triMesh(tris)
    const points = Array.from({ length: 1000 }, () => ({ x: rnd() * 10, y: rnd() * 3, z: rnd() * 10 }))
    const got = points.map((p) => insideDepth(m, p))
    const elapsed = performance.now() - t0
    let inside = 0
    points.forEach((p, i) => {
      const want = bruteDepth(tris, p)
      if (want > 0) inside++
      expect(got[i]).toBeCloseTo(want, 12)
    })
    expect(inside).toBeGreaterThan(10)
    expect(elapsed).toBeLessThan(2000)
  }, 60_000)

  it('finds the surfaces straight above and below a point', () => {
    // A table top 0.72–0.75 m over the floor slab.
    const m = triMesh(join(boxTris({ x: -0.6, y: 0.72, z: -0.4 }, { x: 0.6, y: 0.75, z: 0.4 }), boxTris({ x: -3, y: -0.1, z: -3 }, { x: 3, y: 0, z: 3 })))
    expect(surfaceAbove(m, { x: 0.1, y: 0.3, z: 0 })).toBeCloseTo(0.72, 6)
    expect(surfaceBelow(m, { x: 0.1, y: 0.3, z: 0 })).toBeCloseTo(0, 6)
    expect(surfaceAbove(m, { x: 2, y: 0.3, z: 0 })).toBeNull()
    expect(surfaceBelow(m, { x: 0.1, y: 1, z: 0 })).toBeCloseTo(0.75, 6)
  })
})
