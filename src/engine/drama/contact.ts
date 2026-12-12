// Fork addition (2026): independent contact observations, including off-grid handovers.
import type { ShotEvaluator } from '../evaluate'
import type { FinalPose } from '../mocap/final-pose'
import type { BlockingTake, EntityState, V3 } from '../types'
import { personDims } from '../skeleton'
import { GRIP_UP, gripOf, reachPoint } from './holds'

export interface Contacts {
  switches: number
  samples: number
  missing: number
  jump: number
  miss: number
  where?: { entityId: string; t: number }
}

const gap = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

export function contactCheck(ev: ShotEvaluator, take: BlockingTake | undefined) {
  const result: Contacts = { switches: 0, samples: 0, missing: 0, jump: 0, miss: 0 }
  const score = (entityId: string, t: number, palm?: V3, target?: V3) => {
    if (!palm || !target) {
      result.missing++
      result.where ??= { entityId, t }
      return
    }
    result.samples++
    const miss = gap(palm, target)
    if (miss > result.miss) {
      result.where = { entityId, t }
      result.miss = miss
    }
  }
  const transfers = (take?.tracks ?? []).flatMap((track) => (track.holds ?? []).map((h) => ({ ...h, id: track.entityId })))
  for (const h of transfers) {
    const scale = ev.scene.entities.find((e) => e.id === h.id)?.transform.scale ?? 1
    for (const t of [h.from, h.to]) {
      if (t < 0 || t >= ev.shot.duration) continue
      result.switches++
      const states = ev.evaluateEntities(t)
      const palm = ev.finalPoseAt(h.by, t, states)?.points[h.hand === 'L' ? 'handL' : 'handR']
      const side = t === h.from ? -1 : 1
      const outside = ev.evaluateEntities(t + side * 1e-6).find((s) => s.entityId === h.id)
      const inside = ev.evaluateEntities(t - side * 1e-6).find((s) => s.entityId === h.id)
      const rest = t === h.from ? h.source : h.destination
      const target = rest ? { ...rest, y: rest.y + GRIP_UP * scale } : outside && gripOf(outside, scale)
      score(h.by, t, palm, target)
      if (!inside || !outside) result.missing++
      else result.jump = Math.max(result.jump, gap(inside.position, outside.position))
      if (h.source && !take?.tracks.find((tr) => tr.entityId === h.by)?.acting?.reaches?.some((r) =>
        r.target.entityId === h.id && r.hand === h.hand && r.from <= t && t <= r.to)) result.missing++
    }
  }
  const observe = (t: number, states: EntityState[], poses: Map<string, FinalPose>) => {
    for (const h of transfers) {
      if (t < h.from || t >= h.to) continue
      const prop = states.find((s) => s.entityId === h.id)
      score(h.by, t, poses.get(h.by)?.points[h.hand === 'L' ? 'handL' : 'handR'], prop && gripOf(prop, ev.scene.entities.find((e) => e.id === h.id)?.transform.scale))
    }
    for (const track of take?.tracks ?? []) for (const r of track.acting?.reaches ?? []) {
      if (t < r.from + r.in || t > r.to - r.out) continue
      if (r.target.point === 'grip') {
        const prop = states.find((s) => s.entityId === r.target.entityId)
        const scale = ev.scene.entities.find((e) => e.id === r.target.entityId)?.transform.scale ?? 1
        score(track.entityId, t, poses.get(track.entityId)?.points[r.hand === 'L' ? 'handL' : 'handR'], prop && (r.grip ?? gripOf(prop, scale)))
        continue
      }
      const recipient = poses.get(r.target.entityId)
      const target = states.find((s) => s.entityId === r.target.entityId)
      const e = ev.scene.entities.find((x) => x.id === r.target.entityId)
      const point = recipient && target && e ? reachPoint(target, personDims(e.assetId, e.params), r.target.point, e.transform.scale, recipient) : undefined
      score(track.entityId, t, poses.get(track.entityId)?.points[r.hand === 'L' ? 'handL' : 'handR'], point)
    }
  }
  return { result, observe }
}
