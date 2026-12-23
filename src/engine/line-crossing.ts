// Fork addition (2026): the 180° check, on the people a cut is about; see MODIFICATIONS.md.
/**
 * Upstream's check drew the line between the first two people of the scene,
 * whoever a shot was about, so in a full cast nearly every cut "crossed" it.
 * Two consecutive camera marks are judged here on the two people they are
 * about: those both of them frame first, then the most prominent in either
 * (a single of one, a single of the other), standing near enough to be in one
 * scene together. Each set-up must show at least one of the two; with no such
 * pair there is no line to cross. In a scene of two people the line is always
 * theirs. PURE.
 */
import type { V3 } from './types'

export interface LineView {
  position: V3
  pan: number
  tilt: number
  /** Full angles (radians). */
  hfov: number
  vfov: number
}

export interface LinePerson {
  id: string
  position: V3
  height: number
}

/** A head this far past the edge of the frame (share of the half frame) still counts as in it. */
const EDGE = 1.1
/** Nearer the line than this (sine of the angle at the pair's middle) the camera is on it: neutral. */
const ON_THE_LINE = 0.09

/** How much of a frame's attention a person has: its share of the frame's height, less toward the edges; 0 outside it. */
export function prominence(view: LineView, who: LinePerson): number {
  const dx = who.position.x - view.position.x
  const dy = who.position.y + who.height * 0.9 - view.position.y
  const dz = who.position.z - view.position.z
  // Camera axes: heading 0 faces −Z, turning toward −X; tilt up is positive.
  const flat = -Math.sin(view.pan) * dx - Math.cos(view.pan) * dz
  const right = Math.cos(view.pan) * dx - Math.sin(view.pan) * dz
  const ahead = flat * Math.cos(view.tilt) + dy * Math.sin(view.tilt)
  const up = -flat * Math.sin(view.tilt) + dy * Math.cos(view.tilt)
  if (ahead < 0.2) return 0
  const x = right / ahead / Math.tan(view.hfov / 2)
  const y = up / ahead / Math.tan(view.vfov / 2)
  if (Math.abs(x) > EDGE || Math.abs(y) > EDGE) return 0
  const size = who.height / ahead / (2 * Math.tan(view.vfov / 2))
  return Math.min(1, size) * (1 - 0.5 * Math.min(1, Math.abs(x)))
}

/** Which side of the line a → b a camera stands on: 1, −1, or 0 on the line (or with the two in one spot). */
export function sideOf(camera: V3, a: V3, b: V3): number {
  const ax = b.x - a.x
  const az = b.z - a.z
  const cx = camera.x - (a.x + b.x) / 2
  const cz = camera.z - (a.z + b.z) / 2
  const span = Math.hypot(ax, az)
  const away = Math.hypot(cx, cz)
  if (span < 0.1 || away < 0.1) return 0
  const sine = (ax * cz - az * cx) / (span * away)
  return Math.abs(sine) < ON_THE_LINE ? 0 : Math.sign(sine)
}

/** Two people further apart than this (m) aren't playing to each other. */
const APART = 8

type Setup = { view: LineView; people: LinePerson[] }

/** Whether going from one set-up to the next jumps the line between the two people they are about. */
export function crossesLine(from: Setup, to: Setup): boolean {
  const next = new Map(to.people.map((p) => [p.id, p]))
  const only = from.people.length === 2
  const ranked = from.people
    .flatMap((p) => {
      const q = next.get(p.id)
      if (!q) return []
      const before = prominence(from.view, p)
      const after = prominence(to.view, q)
      // Someone in both set-ups outranks anyone in one.
      return [{ p, q, before, after, rank: before > 0 && after > 0 ? 1 + Math.min(before, after) : Math.max(before, after) }]
    })
    .filter((s) => s.rank > 0 || only)
    .sort((s, t) => t.rank - s.rank || (s.p.id < t.p.id ? -1 : 1))
  const a = ranked[0]
  const b = ranked.find((s) => s !== a && Math.hypot(s.p.position.x - a!.p.position.x, s.p.position.z - a!.p.position.z) <= APART)
  if (!a || !b) return false
  if (!only && ((a.before === 0 && b.before === 0) || (a.after === 0 && b.after === 0))) return false
  const before = sideOf(from.view.position, a.p.position, b.p.position)
  const after = sideOf(to.view.position, a.q.position, b.q.position)
  return before !== 0 && after !== 0 && before !== after
}
