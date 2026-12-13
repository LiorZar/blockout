// Fork addition (2026): walk-end takes read on path distance, under the shared plant grid; see MODIFICATIONS.md.
import { easedProgress, smoothstep } from '../easing'
import { clipRoot, clipScale, mocapClip, type MocapClip } from '../mocap/clip'
import { personDims } from '../skeleton'
import type { ActorMark, Entity, WalkClip } from '../types'

const DISTANCES = new WeakMap<MocapClip, number[]>()

/** Forward progress along this take's travel, monotone through stance sway. */
function distances(clip: MocapClip): number[] {
  let result = DISTANCES.get(clip)
  if (result) return result
  const first = clipRoot(clip, 0)
  const last = clipRoot(clip, clip.duration)
  const dx = last.x - first.x
  const dz = last.z - first.z
  const length = Math.hypot(dx, dz)
  result = [0]
  for (let f = 1; f < clip.frames; f++) {
    const r = clipRoot(clip, f / clip.fps)
    result.push(Math.max(result[f - 1]!, length > 1e-6 ? ((r.x - first.x) * dx + (r.z - first.z) * dz) / length : 0))
  }
  DISTANCES.set(clip, result)
  return result
}

export function walkClipAt(clips: NonNullable<ActorMark['walkClips']>, entity: Entity, length: number, distance: number, timing?: { elapsed: number; duration: number; leave: number; arrive: number }): WalkClip | undefined {
  const m = personDims(entity.assetId, entity.params).mocap
  if (!m || !(length > 0)) return undefined
  for (const end of ['start', 'stop'] as const) {
    const id = clips[end]
    const c = id && mocapClip(id)
    if (!c) continue
    const d = distances(c)
    const total = d.at(-1)!
    if (total < 0.02) continue
    const scale = clipScale(m, c.hipH) * entity.transform.scale
    const extent = Math.min(length * 0.45, total * scale)
    const raw = end === 'start' ? distance : distance - (length - extent)
    if (raw < -1e-9 || raw > extent + 1e-9) continue
    const at = Math.min(extent, Math.max(0, raw))
    const timeAt = (target: number): number => {
      let f = 1
      while (f < d.length - 1 && d[f]! < target) f++
      const fraction = (target - d[f - 1]!) / Math.max(1e-9, d[f]! - d[f - 1]!)
      return (f - 1 + fraction) / c.fps
    }
    // Short walks use a prefix/suffix at the take's own stride, not the
    // entire stride squeezed into less ground.
    const joinT = timeAt(end === 'start' ? extent / scale : total - extent / scale)
    let t = timeAt((end === 'start' ? 0 : total - extent / scale) + at / scale)
    if (timing) {
      const target = end === 'start' ? extent / length : 1 - extent / length
      let lo = 0
      let hi = 1
      for (let i = 0; i < 32; i++) {
        const mid = (lo + hi) / 2
        if (easedProgress(mid, timing.leave, timing.arrive) < target) lo = mid
        else hi = mid
      }
      const join = (lo + hi) / 2 * timing.duration
      // A root pause still contains an anticipation or settling pose. Keep
      // the clock continuous through it; the existing plant grid owns feet.
      const progress = end === 'start' ? timing.elapsed / join : (timing.elapsed - join) / (timing.duration - join)
      const u = Math.min(1, Math.max(0, progress))
      t = end === 'start' ? joinT * u : joinT + (c.duration - joinT) * u
    }
    else if (end === 'stop' && distance >= length - 1e-9) t = c.duration
    const u = at / extent
    const w = end === 'start' ? smoothstep((timing?.elapsed ?? Infinity) / 0.35) * (1 - smoothstep(u)) : smoothstep(u)
    return { id: c.id, t, w, joinT, joinDistance: end === 'start' ? extent - distance : length - extent - distance }
  }
  return undefined
}
