// Fork addition (2026): the motion check: the natural-motion goal metrics on a shot (natural-motion); see MODIFICATIONS.md.
/**
 * `checkMotion` evaluates a shot frame by frame and measures the goals of
 * natural motion off the engine's FK (`poseEffectors`, the clip poses):
 * - stillness: nobody still for more than 0.5 s (head, chest and hands all
 *   under 3 mm/s);
 * - look: after 0.4 s, each listener's head on the speaker's within 20° for
 *   at least 70 % of each line;
 * - jumps: no one-frame pop (a change of a frame's step) over 3 cm at the
 *   pelvis or 8 cm at a hand, outside gestures fast by design (1.5 m/s);
 * - footSlide: a planted toe (within 3 cm of the floor) slides at most 3 cm
 *   over its contact, where a clip poses the feet (a walk's gait loop steps
 *   them in the renderer);
 * - reach: a hand at full reach within 2 cm of its target;
 * - walk: a walk of 1 m or more peaks at 1.1–1.5 m/s and takes 0.5 s or more
 *   to reach 90 % of it and to stop from it;
 * - glide: no root travelling over 5 cm under a clip that doesn't step it.
 *
 * PURE. Not on the `state(t)` path.
 */

import { ShotEvaluator } from '../evaluate'
import { headingOf } from '../path'
import { personDims, poseEffectors, poseFrames, toWorld, type PersonDims } from '../skeleton'
import type { Entity, EntityState, Scene, Shot, V3 } from '../types'

export interface MotionMetric {
  id: 'stillness' | 'look' | 'jumps' | 'footSlide' | 'reach' | 'walk' | 'glide'
  pass: boolean
  worst: number
  limit: number
  where?: { entityId: string; t: number }
  note: string
}

export interface MotionReport {
  shotId: string
  metrics: MotionMetric[]
  pass: boolean
}

/** The goal limits (spec, Goals). */
export const MOTION_LIMITS = { still: 0.5, stillSpeed: 0.003, lookLag: 0.4, lookDeg: 20, lookShare: 0.7, pelvisJump: 0.03, handJump: 0.08, fastGesture: 1.5, slide: 0.03, contact: 0.03, reach: 0.02, walkMin: 1.1, walkMax: 1.5, ramp: 0.5, walkDist: 1, glide: 0.05 }

const L = MOTION_LIMITS
const d3 = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const dxz = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.z - b.z)
const angDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

interface Sample {
  st: EntityState
  head: V3
  chest: V3
  pelvis: V3
  handL: V3
  handR: V3
  footL: V3
  footR: V3
  /** The head's forward heading in the world. */
  look: number
}

/** The motion check of a shot. `lines` are in shot seconds, `who` / `to` entity ids; without lines the look is not measured. */
export function checkMotion(scene: Scene, shot: Shot, lines: { who: string; to?: string; start: number; end: number }[], fps = 24): MotionReport {
  const steps = checkMotionSteps(scene, shot, lines, fps)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** `checkMotion` a frame at a time: it yields after each frame it samples, so a caller can slice the work. */
export function* checkMotionSteps(scene: Scene, shot: Shot, lines: { who: string; to?: string; start: number; end: number }[], fps = 24): Generator<void, MotionReport> {
  const ev = new ShotEvaluator(scene, shot)
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
  const people = scene.entities.filter((e) => e.assetId.startsWith('person.') && take?.tracks.some((t) => t.entityId === e.id && t.marks.length > 0))
  const dims = new Map<string, PersonDims>(people.map((e) => [e.id, personDims(e.assetId, e.params)]))
  const n = Math.max(1, Math.round(shot.duration * fps))
  const frames: Map<string, Sample>[] = []
  for (let f = 0; f <= n; f++) {
    const t = Math.min(shot.duration, f / fps)
    const states = ev.evaluate(t).entities
    const row = new Map<string, Sample>()
    for (const e of people) {
      const st = states.find((s) => s.entityId === e.id)
      if (st) row.set(e.id, sample(e, st, dims.get(e.id)!))
    }
    frames.push(row)
    yield
  }
  const at = (f: number): number => Math.min(shot.duration, f / fps)
  const metrics: MotionMetric[] = []

  // Stillness: the longest run of frames with every tracked point under the speed.
  {
    let worst = 0
    let where: MotionMetric['where']
    for (const e of people) {
      let run = 0
      for (let f = 1; f <= n; f++) {
        const a = frames[f - 1]!.get(e.id)
        const b = frames[f]!.get(e.id)
        if (!a || !b) continue
        const v = Math.max(d3(a.head, b.head), d3(a.chest, b.chest), d3(a.handL, b.handL), d3(a.handR, b.handR)) * fps
        run = v < L.stillSpeed ? run + 1 : 0
        if (run / fps > worst) {
          worst = run / fps
          where = { entityId: e.id, t: at(f) }
        }
      }
    }
    metrics.push({ id: 'stillness', pass: worst <= L.still, worst, limit: L.still, ...(where ? { where } : {}), note: 'longest time a body holds still (s)' })
  }

  // Look: the share of each line (after the lag) each listener's head is on the speaker's.
  {
    let worst = 1
    let where: MotionMetric['where']
    let measured = false
    for (const l of lines) {
      for (const e of people) {
        if (e.id === l.who) continue
        let on = 0
        let all = 0
        for (let f = 0; f <= n; f++) {
          const t = at(f)
          if (t < l.start + L.lookLag || t > l.end) continue
          const me = frames[f]!.get(e.id)
          const sp = frames[f]!.get(l.who)
          if (!me || !sp) continue
          all++
          if (angDiff(me.look, headingOf({ x: sp.head.x - me.head.x, y: 0, z: sp.head.z - me.head.z })) < (L.lookDeg * Math.PI) / 180) on++
        }
        if (all < 3) continue
        measured = true
        if (on / all < worst) {
          worst = on / all
          where = { entityId: e.id, t: l.start }
        }
      }
    }
    metrics.push({ id: 'look', pass: !measured || worst >= L.lookShare, worst: measured ? worst : 1, limit: L.lookShare, ...(where ? { where } : {}), note: measured ? 'lowest share of a line a listener looks at the speaker' : 'no lines to measure' })
  }

  // Jumps: the change of a frame's step, at the pelvis and the hands (hands skipped where a gesture is fast by design).
  {
    let worstPelvis = 0
    let worstHand = 0
    let where: MotionMetric['where']
    for (const e of people) {
      for (let f = 2; f <= n; f++) {
        const [a, b, c] = [frames[f - 2]!.get(e.id), frames[f - 1]!.get(e.id), frames[f]!.get(e.id)]
        if (!a || !b || !c) continue
        const pop = (k: 'pelvis' | 'handL' | 'handR'): number => Math.hypot(c[k].x - 2 * b[k].x + a[k].x, c[k].y - 2 * b[k].y + a[k].y, c[k].z - 2 * b[k].z + a[k].z)
        const p = pop('pelvis')
        if (p / L.pelvisJump > Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)) where = { entityId: e.id, t: at(f) }
        worstPelvis = Math.max(worstPelvis, p)
        const g = c.st.clip?.act?.gesture
        if (g && fastGesture(dims.get(e.id)!, g.id, g.t, g.mirror, fps)) continue
        const h = Math.max(pop('handL'), pop('handR'))
        if (h / L.handJump > Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)) where = { entityId: e.id, t: at(f) }
        worstHand = Math.max(worstHand, h)
      }
    }
    const worst = Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)
    metrics.push({ id: 'jumps', pass: worst <= 1, worst, limit: 1, ...(where ? { where } : {}), note: `worst pop over its limit (pelvis ${(worstPelvis * 100).toFixed(1)} cm / 3, hands ${(worstHand * 100).toFixed(1)} cm / 8)` })
  }

  // Foot slide: a toe on the floor stays put over its contact, where a clip poses the feet.
  {
    let worst = 0
    let where: MotionMetric['where']
    for (const e of people) {
      if (!dims.get(e.id)!.mocap) continue
      for (const k of ['footL', 'footR'] as const) {
        let start: V3 | null = null
        for (let f = 0; f <= n; f++) {
          const s = frames[f]!.get(e.id)
          const clipFeet = !!s && !!s.st.clip && (s.st.clip.w ?? 1) >= 0.5
          const down = !!s && clipFeet && s[k].y - s.st.position.y < L.contact
          if (!down) {
            start = null
            continue
          }
          if (!start) start = s![k]
          const slide = dxz(start, s![k])
          if (slide > worst) {
            worst = slide
            where = { entityId: e.id, t: at(f) }
          }
        }
      }
    }
    metrics.push({ id: 'footSlide', pass: worst <= L.slide, worst, limit: L.slide, ...(where ? { where } : {}), note: 'most a planted toe slides over its contact (m)' })
  }

  // Reach: a hand at full reach on its target.
  {
    let worst = 0
    let where: MotionMetric['where']
    for (const e of people) {
      for (let f = 0; f <= n; f++) {
        const s = frames[f]!.get(e.id)
        const reach = s?.st.clip?.act?.reach
        if (!s || !reach) continue
        for (const side of ['L', 'R'] as const) {
          const r = reach[side]
          if (!r || r.w < 0.999) continue
          const target = toWorld(r.target, s.st.position, s.st.heading, e.transform.scale)
          const miss = d3(side === 'L' ? s.handL : s.handR, target)
          if (miss > worst) {
            worst = miss
            where = { entityId: e.id, t: at(f) }
          }
        }
      }
    }
    metrics.push({ id: 'reach', pass: worst <= L.reach, worst, limit: L.reach, ...(where ? { where } : {}), note: 'farthest a reaching hand is from its target (m)' })
  }

  // Walks: each run of travel of 1 m or more: its peak speed, and its ramps up and down.
  {
    let worst = 0
    let where: MotionMetric['where']
    let note = 'no walks'
    for (const e of people) {
      let run: { f0: number; speeds: number[]; d: number } | null = null
      const close = (f: number): void => {
        if (!run) return
        const r = run
        run = null
        if (r.d < L.walkDist) return
        const peak = Math.max(...r.speeds)
        const up = r.speeds.findIndex((v) => v >= 0.9 * peak) / fps
        const down = (r.speeds.length - 1 - (r.speeds.length - 1 - [...r.speeds].reverse().findIndex((v) => v >= 0.9 * peak))) / fps
        // How far out of range, as a share of its limit (0 in range).
        const bad = Math.max(L.walkMin - peak, peak - L.walkMax, 0) / L.walkMin + Math.max(L.ramp - up, L.ramp - down, 0) / L.ramp
        note = `peak ${peak.toFixed(2)} m/s, ramps ${up.toFixed(2)} / ${down.toFixed(2)} s`
        if (bad > worst) {
          worst = bad
          where = { entityId: e.id, t: at(f) }
        }
      }
      for (let f = 0; f <= n; f++) {
        const s = frames[f]!.get(e.id)
        if (!s || s.st.speed <= 0.05) {
          close(f)
          continue
        }
        if (!run) run = { f0: f, speeds: [], d: 0 }
        if (f > 0 && frames[f - 1]!.get(e.id)) run.d += dxz(frames[f - 1]!.get(e.id)!.st.position, s.st.position)
        run.speeds.push(s.st.speed)
      }
      close(n)
    }
    metrics.push({ id: 'walk', pass: worst === 0, worst, limit: 0, ...(where ? { where } : {}), note })
  }

  // Glides.
  {
    const g = ev.glides()
    const top = [...g].sort((a, b) => b.metres - a.metres)[0]
    metrics.push({ id: 'glide', pass: !top, worst: top?.metres ?? 0, limit: L.glide, ...(top ? { where: { entityId: top.entityId, t: top.from } } : {}), note: top ? top.message : 'no glides' })
  }

  return { shotId: shot.id, metrics, pass: metrics.every((m) => m.pass) }
}

function sample(e: Entity, st: EntityState, dims: PersonDims): Sample {
  const eff = poseEffectors(dims, st.joints, st.clip)
  const w = (v: V3): V3 => toWorld(v, st.position, st.heading, e.transform.scale)
  const r = poseFrames(dims, st.joints, st.clip).head.r
  const f = toWorld({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, { x: 0, y: 0, z: 0 }, st.heading, 1)
  return { st, head: w(eff.head), chest: w(eff.chest), pelvis: w(eff.pelvis), handL: w(eff.handL), handR: w(eff.handR), footL: w(eff.footL), footR: w(eff.footR), look: headingOf({ x: f.x, y: 0, z: f.z }) }
}

const FAST = new Map<string, boolean>()

/** Whether a gesture clip moves a hand faster than MOTION_LIMITS.fastGesture at clip time t (by design). */
function fastGesture(dims: PersonDims, id: string, t: number, mirror: boolean | undefined, fps: number): boolean {
  const key = `${id}|${Math.round(t * fps)}|${!!mirror}`
  let v = FAST.get(key)
  if (v === undefined) {
    const a = poseEffectors(dims, undefined, { id, t, ...(mirror ? { mirror } : {}) })
    const b = poseEffectors(dims, undefined, { id, t: t + 1 / fps, ...(mirror ? { mirror } : {}) })
    v = Math.max(d3(a.handL, b.handL), d3(a.handR, b.handR)) * fps > L.fastGesture
    if (FAST.size > 4096) FAST.clear()
    FAST.set(key, v)
  }
  return v
}
