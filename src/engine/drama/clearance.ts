// Fork addition (2026): deterministic stage-space routes around oriented set solids.
import type { SetBox } from '../camera-clear'
import { Path } from '../path'
import { toWorld } from '../skeleton'
import type { Scene, V3 } from '../types'

export function solidsFor(scene: Scene, supplied: SetBox[] = []): SetBox[] {
  const boxes = supplied.map((b) => ({ ...b }))
  for (const e of scene.entities) {
    if (boxes.some((b) => b.entityId === e.id) || e.excludeFromExport) continue
    const { position: p, rotationY: heading, scale: k } = e.transform
    const dining = e.assetId === 'furniture.diningTable'
    const table = dining || e.assetId === 'furniture.kitchenTable'
    if (!table && !e.assetId.startsWith('furniture.')) continue
    if (/door|rug|light/i.test(e.assetId)) continue
    const name = e.label?.text ?? e.name
    const h = dining ? 0.76 : 0.9
    const hx = dining ? 0.9 : table ? 0.6 : 0.24
    const hz = dining ? 0.45 : table ? 0.4 : 0.24
    boxes.push({ entityId: e.id, name, x: p.x, z: p.z, hx: hx * k, hz: hz * k, heading, y0: p.y + (table ? h - 0.05 : 0) * k, y1: p.y + h * k })
  }
  return boxes.filter((b) => b.y1 > 0.18 && b.y0 < 1.9)
}

export function segmentHits(b: SetBox, a: V3, end: V3, pad: number, volume = false): boolean {
  let enter = 0
  let leave = 1
  const c = Math.cos(b.heading)
  const s = Math.sin(b.heading)
  const axis = (v: number, w: number, half: number) => {
    if (Math.abs(w - v) < 1e-9) return Math.abs(v) <= half
    const t0 = (-half - v) / (w - v)
    const t1 = (half - v) / (w - v)
    enter = Math.max(enter, Math.min(t0, t1))
    leave = Math.min(leave, Math.max(t0, t1))
    return enter <= leave
  }
  const x = (p: V3) => (p.x - b.x) * c - (p.z - b.z) * s
  const z = (p: V3) => (p.z - b.z) * c + (p.x - b.x) * s
  const mid = (b.y0 + b.y1) / 2
  return axis(x(a), x(end), b.hx + pad) && axis(z(a), z(end), b.hz + pad)
    && (!volume || axis(a.y - mid, end.y - mid, (b.y1 - b.y0) / 2 + pad))
}

export function route(boxes: SetBox[], a: V3, b: V3, pad: number): { via: V3[]; obstacle?: never } | { obstacle: SetBox } {
  const obstacle = boxes.find((box) => segmentHits(box, a, b, pad))
  if (!obstacle) return { via: [] as V3[] }
  if (boxes.some((box) => segmentHits(box, b, b, pad))) return { obstacle }
  // Expand the first blocked leg at its corners. Check the spline, including
  // each span between samples, since a tight curve can clip a table edge.
  let best: { via: V3[]; length: number } | undefined
  let budget = 160
  function search(points: V3[], depth: number) {
    if (--budget < 0 || depth > 5) return
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1]!
      const to = points[i]!
      const hit = boxes.find((box) => segmentHits(box, from, to, pad))
      if (!hit) continue
      const corners: V3[] = []
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        const p = toWorld({ x: x * (hit.hx + pad + 0.16), y: 0, z: z * (hit.hz + pad + 0.16) }, { x: hit.x, y: 0, z: hit.z }, hit.heading, 1)
        if (points.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.01) || segmentHits(hit, from, p, pad)) continue
        corners.push(p)
      }
      for (const p of corners) search([...points.slice(0, i), p, ...points.slice(i)], depth + 1)
      return
    }
    const path = new Path(points)
    if (best && path.length >= best.length) return
    const samples = path.polyline()
    if (samples.some((p, i) => i && boxes.some((box) => segmentHits(box, samples[i - 1]!, p, pad - 0.03)))) return
    best = { via: points.slice(1, -1), length: path.length }
  }
  search([a, b], 0)
  return best ?? { obstacle }
}
