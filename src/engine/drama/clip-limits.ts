// Fork addition (2026): runtime angular budgets for captured drama takes; see MODIFICATIONS.md.
import { clipSample, mocapClip, type MocapClip } from '../mocap/clip'
import { qconj, qmul, qslerp, type Quat } from '../mocap/quat'
import { BONE_INDEX } from '../mocap/rig'
import { smoothstep } from '../easing'

const HEAD_BOUNDS = new WeakMap<MocapClip, { speed: number; angle: number }>()
const angle = (a: Quat, b: Quat): number => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((v, x, i) => v + x * b[i]!, 0))))

export function idleBlendSeconds(from: string, to: string, time: number): number {
  const a = mocapClip(from)
  const b = mocapClip(to)
  if (!a || !b) return 0.5
  const turn = angle(clipSample(a, time).G[BONE_INDEX.Head]!, clipSample(b, time).G[BONE_INDEX.Head]!)
  return Math.max(0.5, turn / (32 * Math.PI / 180))
}

/** Leave the look's 160-degree/s onset its budget under the 192-degree/s gate. */
export function headTakeWeight(id: string, span: number, wanted: number): number {
  const c = mocapClip(id)
  if (!c || !(span > 0)) return 0
  let bound = HEAD_BOUNDS.get(c)
  if (!bound) {
    bound = { speed: 0, angle: 0 }
    const locals = (t: number): Quat[] => {
      const { G } = clipSample(c, t)
      return [[BONE_INDEX.Spine2, BONE_INDEX.Neck], [BONE_INDEX.Neck, BONE_INDEX.Head]].map(([parent, bone]) => qmul(qconj(G[parent!]!), G[bone!]!))
    }
    const first = locals(0)
    let previous = first
    for (let f = 1; f < c.frames; f++) {
      const current = locals(f / c.fps)
      bound.speed = Math.max(bound.speed, current.reduce((v, q, i) => v + angle(previous[i]!, q), 0) * c.fps)
      bound.angle = Math.max(bound.angle, current.reduce((v, q, i) => v + angle(first[i]!, q), 0))
      previous = current
    }
    HEAD_BOUNDS.set(c, bound)
  }
  const peak = bound.speed * c.duration / span + 3 * bound.angle / span
  return Math.min(wanted, (32 * Math.PI / 180) / Math.max(1e-9, peak))
}

const CUE_SPEEDS = new WeakMap<MocapClip, Map<string, number>>()

/** Measure the retimed take and its actual fade together, not unrelated peaks. */
export function headCueWeight(id: string, span: number, wanted: number, pace: number, fade: number): number {
  const c = mocapClip(id)
  if (!c || !(span > 0)) return 0
  span = Math.round(span * 1e6) / 1e6
  fade = Math.min(fade, span / 2)
  let speeds = CUE_SPEEDS.get(c)
  if (!speeds) CUE_SPEEDS.set(c, (speeds = new Map()))
  const key = `${span}:${fade}`
  let peak = speeds.get(key)
  if (peak === undefined) {
    const local = (t: number): Quat[] => {
      const { G } = clipSample(c, t)
      return [[BONE_INDEX.Spine2, BONE_INDEX.Neck], [BONE_INDEX.Neck, BONE_INDEX.Head]].map(([parent, bone]) => qmul(qconj(G[parent!]!), G[bone!]!))
    }
    const first = local(0)
    let previous: Quat[] = [[0, 0, 0, 1], [0, 0, 0, 1]]
    const n = Math.ceil(Math.max(span * 96, c.frames * 2))
    peak = 0
    for (let i = 1; i <= n; i++) {
      const elapsed = i * span / n
      const weight = smoothstep(elapsed / fade) * smoothstep((span - elapsed) / fade)
      const current = local(i * c.duration / n).map((q, j) => qslerp([0, 0, 0, 1], qmul(qconj(first[j]!), q), weight))
      peak = Math.max(peak, current.reduce((v, q, j) => v + angle(previous[j]!, q), 0) * n / span)
      previous = current
    }
    speeds.set(key, peak)
  }
  return Math.min(wanted, (pace * Math.PI / 180) / Math.max(1e-9, peak))
}
