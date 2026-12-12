// Fork addition (2026): choose one intention at a time, before applying head-turn easing.
import type { ActingTrack, DramaCast } from '../types'

export type Focus = NonNullable<ActingTrack['looks']>[number]
export const present = (c: DramaCast, t: number) => !c.presence || c.presence.some((p) => p.from <= t && t < p.to)

export function resolveFocus(looks: Focus[], cast: DramaCast): Focus[] {
  const candidates = looks.flatMap((l) => (cast.presence ?? [l]).map((p) => ({
    ...l, from: Math.max(p.from, l.from), to: Math.min(p.to, l.to)
  }))).filter((l) => l.from < l.to)
  const cuts = [...new Set(candidates.flatMap((l) => [l.from, l.to]))].sort((a, b) => a - b)
  const spans: Focus[] = []
  candidates.sort((a, b) => (b.priority ?? 4) - (a.priority ?? 4) || b.from - a.from || (a.line ?? '').localeCompare(b.line ?? ''))
  for (let i = 1; i < cuts.length; i++) {
    const from = cuts[i - 1]!
    const to = cuts[i]!
    const focus = candidates.find((l) => l.from <= from && l.to >= to)
    if (!focus) continue
    const last = spans.at(-1)
    if (last && last.to === from && last.priority === focus.priority && JSON.stringify(last.target) === JSON.stringify(focus.target)) last.to = to
    else spans.push({ ...focus, from, to })
  }
  return spans
}
