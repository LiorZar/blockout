// Fork addition (2026): glide warnings, a bot's root travelling under a clip that doesn't step; see MODIFICATIONS.md.
/**
 * A glide is a run of frames where a mocap bot's body travels more than
 * MIN_GLIDE in all while the pose comes from a clip that isn't a locomotion
 * loop (an idle on a walk mark), at weight ≥ 0.5, with no footwork window
 * stepping it. A travel leg's short blend into or out of its walk (the walk
 * gait plays under it) steps, so it isn't one. The travel counted is the
 * planted foot's (each frame, the foot that moved least): a clip moving its
 * own root (a swaying idle, a rise stepping forward) keeps a foot down and
 * doesn't glide; a body slid along the floor drags both.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { ShotEvaluator } from '../evaluate'
import { exportFrameCount } from '../export-frames'
import { GAITS } from '../gaits'
import { personDims } from '../skeleton'
import { dramaStance } from '../mocap/inputs'
import type { EntityState, Scene, V3 } from '../types'

export interface GlideWarning {
  entityId: string
  entityName: string
  from: number
  to: number
  metres: number
  message: string
}

/** The library's locomotion loops: a root travelling under one of these steps. */
export const LOCOMOTION: ReadonlySet<string> = new Set(['walk', 'walkFemale', 'jog', 'run', 'sprint', 'crouchWalk', 'crawl', 'sneak', 'drunkWalk', 'walkStart', 'walkStop', 'turnLeft', 'turnRight', 'turn90L', 'turn90R', 'turn180'])

/** Root travel over a run of gliding frames that warns (m). */
export const MIN_GLIDE = 0.05
/** A planted foot moving slower than this (m/s) is a take's own jitter, not a slide. */
const JITTER = 1e-5

/** Whether a bot's state at a frame shows a clip that doesn't step its root. */
export function glidingState(st: EntityState): boolean {
  const c = st.clip
  if (dramaStance(c, st.dramaMotion)) return false
  if (!c || (c.seat !== undefined && (st.speed < 0.05 || c.id === 'standToSit' || c.id === 'sitToStand' || c.from?.id === 'sitToStand' || c.from?.id === 'standToSit')) || LOCOMOTION.has(c.id) || c.step) return false
  const w = c.w ?? 1
  if (w < 0.5) return false
  // A travel leg blending its clip in or out: the travelling gait's loop plays under it.
  return !(w < 1 && GAITS[st.gait].travels)
}

/** The glides in a shot, sampled every `step` seconds (`sample`: the entity states at a time; the evaluator's by default). */
export function glideWarnings(ev: ShotEvaluator, scene: Scene, step = 1 / ev.shot.fps, sample: (t: number) => EntityState[] = (t) => ev.evaluateEntities(t)): GlideWarning[] {
  const bots = scene.entities.filter((e) => !e.excludeFromExport && e.assetId.startsWith('person.') && personDims(e.assetId, e.params).mocap)
  if (bots.length === 0) return []
  const out: GlideWarning[] = []
  const duration = ev.shot.duration
  const frames = exportFrameCount({ duration, fps: 1 / step })
  type Run = { from: number; to: number; metres: number; origin: V3[] }
  const runs = new Map<string, Run | null>(bots.map((e) => [e.id, null]))
  const prev = new Map<string, EntityState>()
  const feetOf = (e: (typeof bots)[number], st: EntityState, time: number): V3[] => {
    const points = ev.finalPoseAt(e.id, time, [st])!.points
    return [points.footL, points.footR]
  }
  const prevFeet = new Map<string, V3[]>()
  const close = (id: string): void => {
    const r = runs.get(id)
    runs.set(id, null)
    if (!r || r.metres <= MIN_GLIDE) return
    const e = bots.find((b) => b.id === id)!
    const name = e.label?.text || e.name
    out.push({ entityId: id, entityName: name, from: r.from, to: r.to, metres: r.metres, message: `${name} glides ${r.metres.toFixed(1)} m at ${r.from.toFixed(1)}–${r.to.toFixed(1)} s: give the walk a walk gait, not a clip` })
  }
  for (let f = 0; f < frames; f++) {
    const t = Math.min(duration, f * step)
    const states = sample(t)
    for (const e of bots) {
      const st = states.find((s) => s.entityId === e.id)
      if (!st) continue
      const p = prev.get(e.id)
      const gliding = glidingState(st)
      // A root that hasn't moved past the jitter can't have slid: its feet aren't posed (the costly part).
      const moved = !!p && Math.hypot(st.position.x - p.position.x, st.position.z - p.position.z) > JITTER * step
      const feet = gliding && moved ? feetOf(e, st, t) : undefined
      if (gliding && !moved && p && glidingState(p)) {
        prev.set(e.id, st)
        prevFeet.delete(e.id)
        continue
      }
      const pf = prevFeet.get(e.id) ?? (feet && p && glidingState(p) ? feetOf(e, p, t - step) : undefined)
      if (p && pf && feet && glidingState(p)) {
        // The planted foot's travel: the foot that moved least this frame.
        const moved = Math.min(Math.hypot(feet[0]!.x - pf[0]!.x, feet[0]!.z - pf[0]!.z), Math.hypot(feet[1]!.x - pf[1]!.x, feet[1]!.z - pf[1]!.z))
        const d = moved > JITTER * step ? moved : 0
        const r = runs.get(e.id)
        if (d === 0) close(e.id)
        else if (r) {
          r.to = t
          const shift = (i: number) => Math.hypot(feet[i]!.x - r.origin[i]!.x, feet[i]!.z - r.origin[i]!.z)
          r.metres = Math.max(r.metres, Math.min(shift(0), shift(1)))
        } else runs.set(e.id, { from: Math.max(0, t - step), to: t, metres: d, origin: pf })
      } else close(e.id)
      prev.set(e.id, st)
      if (feet) prevFeet.set(e.id, feet)
      else prevFeet.delete(e.id)
    }
  }
  for (const e of bots) close(e.id)
  return out.sort((a, b) => a.from - b.from)
}
