// Fork addition (2026): plan a drama walk's turn before evaluating any frames.
import { lerpAngle } from '../easing'
import type { Path } from '../path'

export function planRouteHeading(path: Path, peakSpeed: number): (distance: number) => number {
  const n = Math.max(2, Math.ceil(path.length / 0.02))
  const step = path.length / n
  const desired = Array.from({ length: n + 1 }, (_, i) => path.headingAt(i * step))
  for (let i = 1; i <= n; i++) desired[i] = lerpAngle(desired[i - 1]!, desired[i]!, 1)
  // Backward planning starts the turn before a sharp corner; the forward
  // pass preserves the departure heading. No playback state is involved.
  const limit = Math.max((120 * Math.PI / 180) * step / Math.max(0.01, peakSpeed), Math.abs(desired[n]! - desired[0]!) / n)
  const bounded = [...desired]
  const clamp = (v: number, around: number) => Math.max(around - limit, Math.min(around + limit, v))
  for (let i = n - 1; i >= 0; i--) bounded[i] = clamp(bounded[i]!, bounded[i + 1]!)
  bounded[0] = desired[0]!
  for (let i = 1; i <= n; i++) bounded[i] = clamp(bounded[i]!, bounded[i - 1]!)
  // A symmetric triangular average eases angular velocity. Odd extension
  // at each end preserves the exact arrival and departure headings.
  const radius = Math.min(n, Math.max(1, Math.ceil(0.12 * peakSpeed / Math.max(step, 0.001))))
  const at = (i: number) => i < 0 ? 2 * bounded[0]! - bounded[-i]! : i > n ? 2 * bounded[n]! - bounded[2 * n - i]! : bounded[i]!
  const angles = bounded.map((_, i) => {
    let total = 0
    let weight = 0
    for (let j = -radius; j <= radius; j++) {
      const w = radius + 1 - Math.abs(j)
      total += at(i + j) * w
      weight += w
    }
    return total / weight
  })
  return (distance) => {
    const f = Math.min(n, Math.max(0, distance / Math.max(step, 1e-9)))
    const i = Math.min(n - 1, Math.floor(f))
    return angles[i]! + (angles[i + 1]! - angles[i]!) * (f - i)
  }
}
