// Fork addition (2026): the Drama Director's solve: one continuous performance, a take per storyboard shot (natural-motion); see MODIFICATIONS.md.
/**
 * `solveDrama` stages a drama script as one performance over the scene's
 * time, then writes each storyboard shot's take as that performance shifted
 * to the shot's start, so a cut lands on the same pose in both shots.
 *
 * The solve, in performance seconds:
 * 1. Blocking: each performer's beats in time order as runs of marks from
 *    the primitives (`blocking.ts`): walks, turns, sits and rises; a body
 *    turn wherever a look would pass the clamp for a line; a walk moved so
 *    it ends before its speaker's line, or a warning. Every gap is a living
 *    hold on the performer's idle (its emotion's), changing idle every
 *    6–12 s (seeded).
 * 2. Acting: per performer, posture spans from the emotions, head beats
 *    (nods, stresses, breaths, reactions), looks (listeners on the speaker,
 *    the speaker on whoever it talks to), gestures on long phrases, reaches
 *    (a hand on a shoulder, a cup taken, sipped and put down) and the props'
 *    hold spans.
 * 3. Takes: every mark of the performance, shifted; acting spans near the
 *    shot.
 *
 * PURE and deterministic (seeded by the script's seed). Not on `state(t)`.
 */

import { assetSpec } from '../assets'
import type { Body } from '../floor'
import { mocapClip } from '../mocap/clip'
import { SEAT_ASSETS, type SeatSpot } from '../mocap/library-clips'
import { headingOf } from '../path'
import { personDims, toWorld } from '../skeleton'
import type { ActingTrack, ActorMark, BlockingTake, DramaCast, DramaDoc, EmotionId, Entity, HoldSpan, ReachPoint, Scene, V3 } from '../types'
import { XFADE, hashId, holdLive, livePhase, mulberry32, numberMarks, riseFrom, seatTop, sitOn, stepTurnTime, turnDelta, turnTo, walkTo, type Block } from './blocking'
import { EMOTIONS, lineShape } from './emotions'
import { LOOK_YAW } from './acting'
import { parseBeats, type DramaBeat } from './script'

export interface DramaReport {
  warnings: { beat?: number; line?: string; message: string }[]
  did: string[]
}

/** A performer's or a prop's track in the performance: its marks, acting and (props) hold spans. */
export interface DramaTrack {
  marks: ActorMark[]
  acting?: ActingTrack
  holds?: HoldSpan[]
}

export interface DramaSolution {
  /** By entity id: performers and the props they handle. */
  tracks: Map<string, DramaTrack>
  /** Each prop's hold spans (performance seconds), by entity id. */
  holds: Map<string, HoldSpan[]>
  /** By the storyboard shot's id. */
  shotTakes: Map<string, BlockingTake>
  /** Cast members the scene doesn't hold yet (to spawn as `entityIds[who]`). */
  spawn: DramaCast[]
  /** Each cast member's entity id. */
  entityIds: Record<string, string>
  report: DramaReport
}

/** `acting: false` writes no acting tracks; `living: false` writes frozen holds (Task 19's "before"). */
export interface DramaSolveOpts {
  acting?: boolean
  living?: boolean
}

/** A walk leaving more than this off the body's facing turns on the spot first (rad). */
const WALK_TURN = (8 * Math.PI) / 180
/** A walk arrives, then settles this long before its living hold (the gait stepping into stance). */
const SETTLE = 0.35
/** A walk the director moves ends this long before its speaker's line. */
const BEFORE_LINE = 0.3
/** `after <line>` starts this long after the line ends. */
const AFTER_LINE = 0.3
/** `walk to <who>` stops this far from them (m). */
const NEAR = 0.7
/** Idles change every 6–12 s in a long hold, crossfading over this (s). */
const IDLE_XFADE = 0.5
/** A hand that has to reach further than this from where the performer stands walks in first (m). */
const ARM_REACH = 0.55
/** Posture spans weigh this. */
const POSTURE_WEIGHT = 0.8
/** A listener's look on a line starts this long before it (s), so the head is there as the words come. */
const LISTEN_AHEAD = 0.5
/** A seated performer turns in its chair: its chest may take this much yaw past the look's clamp (rad). */
const SEATED_TWIST = (40 * Math.PI) / 180

/** A cast member's entity id: its own, or one derived from the drama and its name. */
export function dramaEntityId(doc: Pick<DramaDoc, 'id' | 'cast'>, who: string): string {
  const c = doc.cast.find((x) => x.who === who)
  return c?.entityId ?? `${doc.id}-${who.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

interface SeatRef {
  spot: SeatSpot
  entity: Entity
  heading: number
}

interface Pose {
  pos: V3
  heading: number
  posture: 'stand' | 'sit'
  seat?: SeatRef
}

/** A run of marks a beat laid, and the pose it leaves the performer in. */
interface Seg {
  t0: number
  t1: number
  marks: ActorMark[]
  /** Moves the body (walks, turns, sits, rises), as opposed to a living hold. */
  move: boolean
  end: Pose
}

interface Perf {
  who: string
  id: string
  cast: DramaCast
  body: Body
  clips: boolean
  start: Pose
  segs: Seg[]
  free: number
  phase: number
  emotions: { t: number; emotion: EmotionId }[]
  acting: Required<Omit<ActingTrack, 'seed'>> & { seed: number }
  holding: Map<'L' | 'R', string>
}

const r6 = (t: number): number => Math.round(t * 1e6) / 1e6
const dist = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.z - b.z)
const first = (ids: readonly string[]): string | undefined => ids.find((id) => mocapClip(id))

/** Stage a drama: one performance, a take per storyboard shot, and a report. Throws on a script whose beats don't parse. */
export function solveDrama(doc: DramaDoc, scene: Scene, fps: number, opts: DramaSolveOpts = {}): DramaSolution {
  void fps
  const living = opts.living ?? true
  const withActing = opts.acting ?? true
  const report: DramaReport = { warnings: [], did: [] }
  const label = (e: Entity): string => e.label?.text || e.name
  const labelled = scene.entities.filter((e) => !e.assetId.startsWith('person.'))
  const spots = [...new Set(labelled.map(label))]
  const parsed = parseBeats(doc.beats, doc, spots)
  if (parsed.errors.length) throw new Error(parsed.errors.map((e) => e.message).join('\n'))
  const byLabel = (name: string): Entity | undefined => labelled.find((e) => label(e).toLowerCase() === name.toLowerCase())
  const lineById = new Map(doc.lines.map((l) => [l.id, l]))
  const T = Math.max(1, ...doc.shots.map((s) => s.start + s.duration), ...doc.lines.map((l) => l.end)) + 1
  const seatRef = (e: Entity): SeatRef => ({ spot: { assetId: e.assetId, position: e.transform.position, scale: e.transform.scale }, entity: e, heading: e.transform.rotationY })
  const seats = scene.entities.filter((e) => SEAT_ASSETS.has(e.assetId))

  // The performers.
  const perfs = new Map<string, Perf>()
  const entityIds: Record<string, string> = {}
  const spawn: DramaCast[] = []
  for (const c of doc.cast) {
    const id = dramaEntityId(doc, c.who)
    entityIds[c.who] = id
    const existing = scene.entities.find((e) => e.id === id)
    if (!existing) spawn.push(c)
    const params: Record<string, number | string> = { ...(existing?.params ?? {}), ...(c.build !== undefined ? { build: c.build } : {}), ...(c.height !== undefined ? { height: c.height } : {}) }
    const body: Body = { assetId: existing?.assetId ?? c.assetId, params, scale: existing?.transform.scale ?? 1 }
    const seatEntity = c.posture === 'sit' ? (c.seat ? byLabel(c.seat) : nearestSeat({ x: c.start.x, y: 0, z: c.start.z })) : undefined
    const seat = seatEntity && SEAT_ASSETS.has(seatEntity.assetId) ? seatRef(seatEntity) : undefined
    const clips = !!personDims(body.assetId, body.params).mocap
    const pos = { x: c.start.x, y: 0, z: c.start.z }
    const start: Pose = seat ? { pos: seatedAt(seat, body) ?? pos, heading: seat.heading, posture: 'sit', seat } : { pos, heading: c.start.heading, posture: c.posture }
    const seed = (doc.seed ^ hashId(c.who)) >>> 0
    perfs.set(c.who, { who: c.who, id, cast: c, body, clips, start, segs: [], free: 0, phase: 0, emotions: [], acting: { seed, posture: [], gestures: [], beats: [], looks: [], reaches: [] }, holding: new Map() })
  }
  function nearestSeat(p: V3): Entity | undefined {
    return [...seats].sort((a, b) => dist(a.transform.position, p) - dist(b.transform.position, p))[0]
  }
  /** Where a body sits on a seat (the chair idle's root), from the sit-down's own marks. */
  function seatedAt(seat: SeatRef, body: Body): V3 | undefined {
    if (!personDims(body.assetId, body.params).mocap) return undefined
    const run = sitOn(seat.spot, -100, body, { heading: seat.heading, phase: 0 })
    return run.marks.length ? { ...run.marks[run.marks.length - 1]!.position } : undefined
  }

  // Emotions: the lines' tags (or their explicit emotions) on their speakers, and `react` beats.
  for (const l of doc.lines) {
    const p = perfs.get(l.who)
    if (!p) continue
    const shape = lineShape(l.text, l.start, l.end)
    p.emotions.push(...(l.emotion ?? shape.emotions))
  }
  for (const p of perfs.values()) p.emotions.sort((a, b) => a.t - b.t)
  const emotionAt = (p: Perf, t: number): EmotionId => [...p.emotions].reverse().find((e) => e.t <= t + 1e-9)?.emotion ?? 'neutral'
  const tempoAt = (p: Perf, t: number): number => EMOTIONS[emotionAt(p, t)].tempo
  const idleAt = (p: Perf, t: number, posture: 'stand' | 'sit'): string => {
    const preset = EMOTIONS[emotionAt(p, t)]
    return first(posture === 'sit' ? preset.idle.sit : preset.idle.stand) ?? (posture === 'sit' ? 'sitChair' : 'idle')
  }
  for (const p of perfs.values()) {
    const idle = mocapClip(idleAt(p, 0, p.start.posture))
    p.phase = livePhase(doc.seed, p.id, idle?.duration ?? 2)
  }

  // Where performers are.
  const poseAt = (p: Perf, t: number): Pose => {
    let pose = p.start
    for (const s of p.segs) if (s.t1 <= t + 1e-9 || s.t0 <= t) pose = s.end
    return pose
  }
  const spotPos = (name: string, t: number): V3 | undefined => {
    const xz = name.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
    if (xz) return { x: Number(xz[1]), y: 0, z: Number(xz[2]) }
    const p = perfs.get(name)
    if (p) return poseAt(p, t).pos
    if (name === 'door') {
      const door = labelled.find((e) => /door/i.test(e.assetId) || /door/i.test(label(e)))
      if (door) return door.transform.position
    }
    return byLabel(name)?.transform.position
  }
  const busy = (p: Perf, t0: number, t1: number): boolean => p.segs.some((s) => s.t0 < t1 - 1e-6 && s.t1 > t0 + 1e-6)
  const addSeg = (p: Perf, block: Block, end: Pose, t0: number, move = true): void => {
    if (!block.marks.length) return
    p.segs.push({ t0, t1: block.end, marks: block.marks, move, end })
    p.segs.sort((a, b) => a.t0 - b.t0)
    p.free = Math.max(p.free, block.end)
  }

  function beatTime(b: DramaBeat): number {
    const a = b.anchor
    if (!a) return Number.NaN
    if ('at' in a) return a.at
    const l = lineById.get('after' in a ? a.after : 'on' in a ? a.on : a.with)!
    return 'after' in a ? l.end + AFTER_LINE : l.start
  }

  // The beats in time order (an unanchored beat follows its performer's beat before it).
  const lastOf = new Map<string, number>()
  const timed = parsed.beats.map((b, i) => {
    let t = beatTime(b)
    if (Number.isNaN(t)) t = lastOf.get(b.who) ?? 0
    lastOf.set(b.who, t)
    return { b, i, t }
  })
  timed.sort((x, y) => x.t - y.t || x.i - y.i)

  const sayTo = new Map<string, { to?: string; whileWalking?: boolean }>()
  for (const b of parsed.beats) if (b.verb === 'say' && b.object) sayTo.set(b.object, { ...(b.to ? { to: b.to } : {}), ...(b.whileWalking ? { whileWalking: true } : {}) })

  /** Rise first when seated (a walk, a stand beside …). */
  const standUp = (p: Perf, t: number): number => {
    const pose = poseAt(p, t)
    if (pose.posture !== 'sit') return t
    const start = Math.max(t, p.free)
    if (!p.clips || !pose.seat) {
      addSeg(p, { marks: [plainMark(start, pose.pos, pose.heading, 'stand')], end: start + 0.6 }, { ...pose, posture: 'stand', seat: undefined }, start)
      return start + 0.6
    }
    const rise = riseFrom(pose.seat.spot, start, p.body, { heading: pose.heading, phase: p.phase, idle: idleAt(p, start, 'stand'), sitIdle: idleAt(p, start, 'sit'), at: pose.pos })
    const endPos = rise.marks[rise.marks.length - 1]!.position
    addSeg(p, rise, { pos: { ...endPos }, heading: pose.heading, posture: 'stand' }, start)
    report.did.push(`${p.who} rises from ${label(pose.seat.entity)} at ${start.toFixed(1)} s`)
    return rise.end
  }

  /** A walk to `to` from t (turning first when it leaves at an angle), moved before its speaker's line when it can be. */
  const walk = (p: Perf, to: V3, t: number, beat?: DramaBeat): number => {
    let s = standUp(p, Math.max(t, p.free))
    const from = poseAt(p, s)
    if (dist(from.pos, to) < 0.05) return s
    const dir = headingOf({ x: to.x - from.pos.x, y: 0, z: to.z - from.pos.z })
    const tempo = tempoAt(p, s)
    // A walk leaving at an angle turns first (a travel leg faces its path at once: a snap).
    const turnT = Math.abs(turnDelta(from.heading, dir)) > WALK_TURN ? turnTime(p, from.heading, dir, s) : 0
    const trial = walkTo(from.pos, to, s + turnT, { tempo })
    const T = trial.end - (s + turnT)
    // A line can't start while its speaker walks: end the walk before it, or say so.
    const clash = doc.lines.find((l) => l.who === p.who && l.start > s - 1e-6 && l.start < s + turnT + T + SETTLE && !(beat?.whileWalking || sayTo.get(l.id)?.whileWalking))
    if (clash) {
      const s2 = clash.start - BEFORE_LINE - T - turnT
      // A walk anchored on a line (after / on / with it) stays there; one at a time or after the beat before may move.
      const pinned = !!beat?.anchor && !('at' in beat.anchor)
      if (!pinned && s2 >= p.free - 1e-9 && s2 >= 0) {
        report.did.push(`moved ${p.who}'s walk to end before ${clash.id} (${(s2 + turnT + T).toFixed(1)} s)`)
        s = s2
      } else report.warnings.push({ line: clash.id, ...(beat ? { beat: beat.line } : {}), message: `${clash.id} starts while ${p.who} walks (${(s + turnT).toFixed(1)}–${(s + turnT + T).toFixed(1)} s)` })
    }
    if (turnT > 0) turn(p, dir, s)
    const w = walkTo(from.pos, to, s + turnT, { tempo })
    addSeg(p, w, { pos: { ...to }, heading: dir, posture: 'stand' }, s + turnT)
    // It settles into its stance before the living hold takes over.
    const settled = w.end + SETTLE
    p.free = settled
    return settled
  }

  /** How long a turn on the spot from heading a to b takes from t (the turn clip's run and crossfades past STEP_TURN). */
  const turnTime = (p: Perf, a: number, b: number, t: number): number => {
    const pose = poseAt(p, t)
    const block = p.clips ? turnTo(pose.pos, a, b, t, { tempo: tempoAt(p, t), idle: idleAt(p, t, 'stand'), phase: p.phase, body: p.body }) : null
    return block ? block.end - t : stepTurnTime(turnDelta(a, b), tempoAt(p, t))
  }

  /** A turn on the spot to heading h from t (from when the performer is free, unless `exact`). */
  const turn = (p: Perf, h: number, t: number, exact = false): number => {
    const s = exact ? t : Math.max(t, p.free)
    const pose = poseAt(p, s)
    if (Math.abs(turnDelta(pose.heading, h)) < (5 * Math.PI) / 180) return s
    if (pose.posture === 'sit') return s
    const idle = idleAt(p, s, 'stand')
    if (!p.clips) {
      const dur = stepTurnTime(turnDelta(pose.heading, h), tempoAt(p, s))
      addSeg(p, { marks: [plainMark(s, pose.pos, pose.heading, 'stand', true), plainMark(s + dur, pose.pos, h, 'stand', true)], end: s + dur }, { ...pose, heading: h }, s)
      return s + dur
    }
    const block = turnTo(pose.pos, pose.heading, h, s, { tempo: tempoAt(p, s), idle, phase: p.phase, body: p.body })
    addSeg(p, block, { ...pose, heading: h }, s)
    return block.end
  }

  /** Sit on a seat from t: walk to where the sit-down starts, face the seat's way, sit. */
  const sit = (p: Perf, seat: SeatRef, t: number): number => {
    const s0 = Math.max(t, p.free)
    if (!p.clips) {
      const pos = seat.spot.position
      walk(p, { x: pos.x, y: 0, z: pos.z }, s0)
      const s = p.free
      addSeg(p, { marks: [plainMark(s, pos, seat.heading, 'sit')], end: s + 0.8 }, { pos, heading: seat.heading, posture: 'sit', seat }, s)
      return s + 0.8
    }
    const plan = sitOn(seat.spot, 0, p.body, { heading: seat.heading, phase: p.phase })
    const stand = plan.marks[0]!.position
    walk(p, { x: stand.x, y: 0, z: stand.z }, s0)
    const s1 = turn(p, seat.heading, p.free)
    const s = Math.max(s1, p.free)
    const block = sitOn(seat.spot, s + XFADE, p.body, { heading: seat.heading, phase: p.phase, idle: idleAt(p, s, 'sit') })
    const seated = block.marks[block.marks.length - 1]!.position
    addSeg(p, block, { pos: { ...seated }, heading: seat.heading, posture: 'sit', seat }, s + XFADE)
    report.did.push(`${p.who} sits on ${label(seat.entity)} at ${s.toFixed(1)} s`)
    return block.end
  }

  /** A reach of a hand onto a target, from t for `hold` seconds; the hand nearer the target unless given. */
  const reach = (p: Perf, target: { entityId: string; point: ReachPoint }, at: V3, t: number, hold: number, hand?: 'L' | 'R'): 'L' | 'R' => {
    const pose = poseAt(p, t)
    const local = toLocalXZ(pose, at)
    const side: 'L' | 'R' = hand ?? (local.x >= 0 ? 'R' : 'L')
    p.acting.reaches.push({ from: r6(t), to: r6(t + hold), hand: side, target, in: 0.5, out: 0.5 })
    return side
  }

  /** Get within arm's reach of a point first (walking to a spot 0.4 m off it on the near side). */
  const approach = (p: Perf, at: V3, t: number): number => {
    const pose = poseAt(p, Math.max(t, p.free))
    if (dist(pose.pos, at) <= ARM_REACH) return Math.max(t, p.free)
    const d = dist(pose.pos, at)
    const k = (d - 0.4) / d
    walk(p, { x: pose.pos.x + (at.x - pose.pos.x) * k, y: 0, z: pose.pos.z + (at.z - pose.pos.z) * k }, t)
    const s = turn(p, headingOf({ x: at.x - poseAt(p, p.free).pos.x, y: 0, z: at.z - poseAt(p, p.free).pos.z }), p.free)
    return Math.max(s, p.free)
  }

  // Props handled: their own marks and hold spans.
  const propMarks = new Map<string, ActorMark[]>()
  const holds = new Map<string, HoldSpan[]>()
  const propAt = (e: Entity): V3 => {
    const ms = propMarks.get(e.id)
    return ms?.length ? ms[ms.length - 1]!.position : e.transform.position
  }
  const take = (p: Perf, prop: Entity, t: number): { hand: 'L' | 'R'; t: number } => {
    const s = approach(p, propAt(prop), t)
    const hand = reach(p, { entityId: prop.id, point: 'grip' }, propAt(prop), s, 0.9)
    const grab = s + 0.5
    const list = holds.get(prop.id) ?? []
    list.push({ by: p.id, hand, from: r6(grab), to: r6(T) })
    holds.set(prop.id, list)
    const ms = propMarks.get(prop.id) ?? [plainMark(0, prop.transform.position, prop.transform.rotationY, 'stand')]
    ms.push(plainMark(grab, propAt(prop), prop.transform.rotationY, 'stand'))
    propMarks.set(prop.id, ms)
    p.holding.set(hand, prop.id)
    p.free = Math.max(p.free, s + 0.9)
    report.did.push(`${p.who} takes ${label(prop)} at ${s.toFixed(1)} s`)
    return { hand, t: s + 0.9 }
  }
  const putDown = (p: Perf, prop: Entity, onto: Entity | undefined, t: number): number => {
    const hand = [...p.holding.entries()].find(([, id]) => id === prop.id)?.[0]
    if (!hand) return t
    const span = holds.get(prop.id)!.find((h) => h.by === p.id && h.to >= T - 1e-6)!
    const top = onto ? { x: onto.transform.position.x, y: onto.transform.position.y + assetSpec(onto.assetId).height * onto.transform.scale, z: onto.transform.position.z } : propMarks.get(prop.id)![0]!.position
    const s = approach(p, top, Math.max(t, span.from + 0.5))
    // The prop sits where it goes from the moment it was taken (the hold hides it), so the hand reaches its grip there.
    const ms = propMarks.get(prop.id)!
    ms.push(plainMark(span.from + 0.01, top, prop.transform.rotationY, 'stand'))
    reach(p, { entityId: prop.id, point: 'grip' }, top, s, 0.9, hand)
    span.to = r6(s + 0.5)
    p.holding.delete(hand)
    p.free = Math.max(p.free, s + 0.9)
    report.did.push(`${p.who} puts down ${label(prop)} at ${s.toFixed(1)} s`)
    return s + 0.9
  }
  const toMouth = (p: Perf, propHint: RegExp, objectName: string | undefined, t: number, what: string): void => {
    let held = [...p.holding.entries()].find(([, id]) => !objectName || label(scene.entities.find((e) => e.id === id)!).toLowerCase() === objectName.toLowerCase())
    let tookHere: Entity | undefined
    let s = Math.max(t, p.free)
    if (!held) {
      const prop = objectName ? byLabel(objectName) : labelled.filter((e) => propHint.test(e.assetId) || propHint.test(label(e))).sort((a, b) => dist(a.transform.position, poseAt(p, s).pos) - dist(b.transform.position, poseAt(p, s).pos))[0]
      if (!prop) {
        report.warnings.push({ message: `${p.who} has nothing to ${what}` })
        return
      }
      const r = take(p, prop, s)
      held = [r.hand, prop.id]
      tookHere = prop
      s = r.t
    }
    p.acting.reaches.push({ from: r6(s), to: r6(s + 1.6), hand: held[0], target: { entityId: p.id, point: 'mouth' }, in: 0.5, out: 0.5 })
    p.free = Math.max(p.free, s + 1.6)
    report.did.push(`${p.who} ${what}s at ${s.toFixed(1)} s`)
    if (tookHere) putDown(p, tookHere, undefined, s + 1.6)
  }

  /** Each line's turns to face it, laid in time with the beats (a later touch picks its hand from the new facing). */
  const facing = (l: (typeof doc.lines)[number]): void => {
    const speaker = perfs.get(l.who)
    if (!speaker) return
    const to = sayTo.get(l.id)?.to ?? l.to
    const sp = poseAt(speaker, l.start)
    const listeners = [...perfs.values()].filter((q) => q !== speaker)
    const addressee = (to ? perfs.get(to) : undefined) ?? [...listeners].sort((a, b) => dist(poseAt(a, l.start).pos, sp.pos) - dist(poseAt(b, l.start).pos, sp.pos))[0]
    for (const q of listeners) faceIfNeeded(q, poseAt(speaker, l.start).pos, l.start, l.end)
    if (addressee) faceIfNeeded(speaker, poseAt(addressee, l.start).pos, l.start, l.end)
  }
  const events = [...timed.map((e) => ({ t: e.t, beat: e.b, line: undefined as (typeof doc.lines)[number] | undefined })), ...doc.lines.map((l) => ({ t: l.start - 0.6, beat: undefined as DramaBeat | undefined, line: l }))].sort((x, y) => x.t - y.t)

  // 1 · Blocking, beat by beat (and the lines' turns in time with them).
  for (const ev of events) {
    if (ev.line) {
      facing(ev.line)
      continue
    }
    const b = ev.beat!
    const p = perfs.get(b.who)!
    // An unanchored beat follows the performer's beat before it: once that has ended.
    const t = b.anchor ? ev.t : Math.max(ev.t, p.free)
    const target = b.object ? spotPos(b.object, t) : undefined
    switch (b.verb) {
      case 'walk to': {
        if (!target) break
        const other = perfs.get(b.object!)
        let to = target
        if (other) {
          const from = poseAt(p, t).pos
          const d = dist(from, target)
          to = d > NEAR ? { x: target.x + ((from.x - target.x) * NEAR) / d, y: 0, z: target.z + ((from.z - target.z) * NEAR) / d } : from
        } else {
          const e = byLabel(b.object!)
          if (e) {
            const from = poseAt(p, t).pos
            const d = dist(from, target)
            const stop = assetSpec(e.assetId).footprint * e.transform.scale + 0.35
            to = d > stop ? { x: target.x + ((from.x - target.x) * stop) / d, y: 0, z: target.z + ((from.z - target.z) * stop) / d } : from
          }
        }
        walk(p, to, t, b)
        report.did.push(`${p.who} walks to ${b.object} (${t.toFixed(1)}–${p.free.toFixed(1)} s)`)
        break
      }
      case 'stop':
        report.did.push(`${p.who} stops`)
        break
      case 'turn to':
      case 'face': {
        if (!target) break
        const pose = poseAt(p, Math.max(t, p.free))
        turn(p, headingOf({ x: target.x - pose.pos.x, y: 0, z: target.z - pose.pos.z }), t)
        break
      }
      case 'sit': {
        const e = b.object ? byLabel(b.object) : nearestSeat(poseAt(p, t).pos)
        if (!e || !SEAT_ASSETS.has(e.assetId)) {
          report.warnings.push({ beat: b.line, message: `${p.who} has no seat to sit on` })
          break
        }
        sit(p, seatRef(e), t)
        break
      }
      case 'rise':
        standUp(p, t)
        break
      case 'stand beside': {
        const other = perfs.get(b.object!)!
        const op = poseAt(other, t)
        const wSelf = personDims(p.body.assetId, p.body.params).bodyW
        const wOther = personDims(other.body.assetId, other.body.params).bodyW
        const off = b.touching ? 0.3 : Math.max(0.45, (wSelf + wOther) / 2 + 0.15)
        const sign = b.side === 'right' ? 1 : -1
        const to = toWorld({ x: sign * off, y: 0, z: 0 }, op.pos, op.heading, 1)
        walk(p, { x: to.x, y: 0, z: to.z }, t, b)
        // Beside them, facing their way; or facing them when the next thing said is to them.
        const next = doc.lines.find((l) => l.who === p.who && l.start >= p.free - 0.5 && l.start <= p.free + 3)
        const toThem = next && (sayTo.get(next.id)?.to ?? next.to) === other.who
        const here = poseAt(p, p.free).pos
        turn(p, toThem ? headingOf({ x: op.pos.x - here.x, y: 0, z: op.pos.z - here.z }) : op.heading, p.free)
        report.did.push(`${p.who} stands at ${other.who}'s ${b.side ?? 'left'} (${b.touching ? 'touching' : 'not touching'})`)
        break
      }
      case 'hand on shoulder': {
        const other = perfs.get(b.object!)!
        const op = poseAt(other, t)
        const s = approach(p, op.pos, t)
        const near = toLocalXZ(op, poseAt(p, s).pos).x >= 0 ? 'shoulderR' : 'shoulderL'
        const at = toWorld({ x: near === 'shoulderR' ? 0.18 : -0.18, y: 1.4, z: 0 }, op.pos, op.heading, 1)
        reach(p, { entityId: other.id, point: near }, at, s, b.forS ?? 2.5)
        p.free = Math.max(p.free, s + (b.forS ?? 2.5))
        report.did.push(`${p.who}'s hand on ${other.who}'s shoulder at ${s.toFixed(1)} s`)
        break
      }
      case 'take': {
        const e = byLabel(b.object!)
        if (e) take(p, e, t)
        break
      }
      case 'put down': {
        const e = byLabel(b.object!)
        if (e) putDown(p, e, b.on ? byLabel(b.on) : undefined, t)
        break
      }
      case 'sip':
        toMouth(p, /cup|mug|glass|bottle/i, b.object, t, 'sip')
        break
      case 'eat':
        toMouth(p, /bread|plate|bowl|food/i, b.object, t, 'eat')
        break
      case 'point at': {
        if (!target) break
        const pose = poseAt(p, t)
        const local = toLocalXZ(pose, target)
        const id = first(['point'])
        if (id) p.acting.gestures.push({ id, at: 0, from: r6(t), to: r6(t + 1.8), weight: 0.8, mask: 'arms', ...(local.x < 0 ? { mirror: true } : {}) })
        lookSpan(p, b.object!, target, t, t + 1.8)
        break
      }
      case 'look at':
        if (target) lookSpan(p, b.object!, target, t, t + 3)
        break
      case 'look away': {
        const pose = poseAt(p, t)
        p.acting.looks.push({ from: r6(t), to: r6(t + 1.5), target: { point: toWorld({ x: -1.5, y: 1.2, z: -1.5 }, pose.pos, pose.heading, 1) }, lag: 0.1, style: 'avert' })
        break
      }
      case 'nod':
        p.acting.beats.push({ t: r6(t), kind: 'nod', count: b.count ?? 1, speed: b.speed ?? 'normal', size: 1 })
        break
      case 'shake head':
        p.acting.beats.push({ t: r6(t), kind: 'shake', count: 2, speed: b.speed ?? 'normal', size: 1 })
        break
      case 'shrug': {
        const id = first(['shrug'])
        if (id) p.acting.gestures.push({ id, at: 0, from: r6(t), to: r6(t + (mocapClip(id)!.duration || 1.5)), weight: 0.8, mask: 'upper' })
        else p.acting.beats.push({ t: r6(t), kind: 'breath', count: 1, speed: 'normal', size: 2 })
        break
      }
      case 'react': {
        // Its emotion from here on (posture spans are laid after the blocking), and a reaction now.
        if (b.emotion) {
          p.emotions.push({ t, emotion: b.emotion })
          p.emotions.sort((x, y) => x.t - y.t)
        }
        const r = EMOTIONS[b.emotion ?? 'neutral'].reactions[0]
        if (r) reaction(p, r, t)
        break
      }
      case 'listen':
      case 'say':
        break
    }
  }

  /** A seated performer's looks may twist its chest past the clamp. */
  function seatedTwist(p: Perf, t: number): { twist?: number } {
    return poseAt(p, t).posture === 'sit' ? { twist: SEATED_TWIST } : {}
  }

  function lookSpan(p: Perf, name: string, at: V3, from: number, to: number): void {
    const other = perfs.get(name)
    p.acting.looks.push({ from: r6(from), to: r6(to), target: other ? { entityId: other.id } : { point: { ...at, y: at.y || 1.0 } }, lag: 0.2 })
  }

  function reaction(p: Perf, r: (typeof EMOTIONS)['neutral']['reactions'][number], t: number): void {
    if (r === 'nod') p.acting.beats.push({ t: r6(t), kind: 'nod', count: 1, speed: 'normal', size: 0.8 })
    else if (r === 'shake') p.acting.beats.push({ t: r6(t), kind: 'shake', count: 2, speed: 'normal', size: 0.8 })
    else if (r === 'tilt') p.acting.beats.push({ t: r6(t), kind: 'tilt', count: 1, speed: 'slow', size: 0.7 })
    else if (r === 'sigh') p.acting.beats.push({ t: r6(t), kind: 'sigh', count: 1, speed: 'normal', size: 1 })
    else if (r === 'flinch') p.acting.beats.push({ t: r6(t), kind: 'emphasis', count: 1, speed: 'quick', size: -1 })
    else {
      const pose = poseAt(p, t)
      p.acting.looks.push({ from: r6(t), to: r6(t + 1.2), target: { point: toWorld({ x: 1.2, y: 1.1, z: -1.2 }, pose.pos, pose.heading, 1) }, lag: 0, style: 'avert' })
    }
  }

  // 2 · The lines: looks, gestures, stresses, breaths, reactions.
  for (const l of doc.lines) {
    const speaker = perfs.get(l.who)
    if (!speaker) continue
    const to = sayTo.get(l.id)?.to ?? l.to
    const listeners = [...perfs.values()].filter((q) => q !== speaker)
    const sp = poseAt(speaker, l.start)
    const addressee = (to ? perfs.get(to) : undefined) ?? [...listeners].sort((a, b) => dist(poseAt(a, l.start).pos, sp.pos) - dist(poseAt(b, l.start).pos, sp.pos))[0]
    const rng = mulberry32((doc.seed ^ hashId(l.id)) >>> 0)
    for (const q of listeners) {
      // Listeners find the speaker as the line begins (their lag counted from half a second before it).
      q.acting.looks.push({ from: r6(l.start - LISTEN_AHEAD), to: r6(l.end), target: { entityId: speaker.id }, lag: r6(0.25 + rng() * 0.15), ...(EMOTIONS[emotionAt(q, l.start)].gaze.style !== 'hold' ? { style: EMOTIONS[emotionAt(q, l.start)].gaze.style } : {}), ...seatedTwist(q, l.start) })
      // A listener reacts on about one line in three that's said to them, at its end.
      if (q === addressee && rng() < 1 / 3) {
        const r = EMOTIONS[emotionAt(q, l.end)].reactions
        reaction(q, r[Math.floor(rng() * r.length)]!, l.end - 0.1)
      }
    }
    if (addressee) {
      speaker.acting.looks.push({ from: r6(l.start - 0.2), to: r6(l.end), target: { entityId: addressee.id }, lag: 0.2, ...seatedTwist(speaker, l.start) })
    }
    const shape = lineShape(l.text, l.start, l.end)
    for (const s of shape.stresses) speaker.acting.beats.push({ t: r6(s - 0.05), kind: 'emphasis', count: 1, speed: 'normal', size: 1 })
    for (const br of shape.breaths) speaker.acting.beats.push({ t: r6(br.t), kind: br.kind, count: 1, speed: 'normal', size: 1 })
    // Gestures on about half the long phrases (natural size), not while walking or handling a prop.
    const preset = EMOTIONS[emotionAt(speaker, l.start)]
    const seated = poseAt(speaker, l.start).posture === 'sit'
    const clip = first(seated ? ['talkSit', 'talk'] : ['talk2', 'talk'])
    if (clip) {
      for (const ph of shape.phrases) {
        if (ph.to - ph.from < 1.5 || rng() >= preset.gestureRate) continue
        if (speaker.segs.some((s) => s.move && s.t0 < ph.to && s.t1 > ph.from)) continue
        const [lo, hi] = preset.gestureWeight
        const c = mocapClip(clip)!
        speaker.acting.gestures.push({ id: clip, at: r6(rng() * Math.max(0, c.duration - (ph.to - ph.from))), from: r6(ph.from), to: r6(ph.to), weight: r6(lo + rng() * (hi - lo)), mask: seated ? 'arms' : 'upper' })
      }
    }
  }

  /** Turn a standing performer to face a point when a look there would pass the clamp for a line over 1 s. */
  function faceIfNeeded(q: Perf, at: V3, from: number, to: number): void {
    if (to - from <= 1) return
    const pose = poseAt(q, from)
    if (pose.posture === 'sit') return
    const want = headingOf({ x: at.x - pose.pos.x, y: 0, z: at.z - pose.pos.z })
    const d = turnDelta(pose.heading, want)
    if (Math.abs(d) <= LOOK_YAW) return
    // As the line begins, or as soon after as the performer is free (up to half a second into it).
    const s = Math.max(0, from - 0.6, ...q.segs.filter((sg) => sg.t0 <= from).map((sg) => sg.t1))
    const dur = turnTime(q, pose.heading, want, s)
    // Only into a gap with nothing laid after it (a later move started from the old facing).
    if (s > from + 0.5 || busy(q, s, s + dur) || q.segs.some((sg) => sg.t0 >= s - 1e-6)) {
      report.warnings.push({ message: `${q.who} can't turn to face the line at ${from.toFixed(1)} s (busy)` })
      return
    }
    turn(q, want, s, true)
    report.did.push(`${q.who} turns to face the line at ${s.toFixed(1)} s`)
  }

  // Posture spans from each performer's emotions.
  for (const p of perfs.values()) {
    p.emotions.forEach((e, i) => {
      const to = p.emotions[i + 1]?.t ?? T
      if (e.emotion !== 'neutral' && to > e.t) p.acting.posture.push({ from: r6(e.t), to: r6(to), emotion: e.emotion, weight: POSTURE_WEIGHT })
    })
  }

  // 3 · Holds in every gap, then one track per performer.
  const tracks = new Map<string, DramaTrack>()
  for (const p of perfs.values()) {
    const marks: ActorMark[] = []
    let cursor = 0
    let pose = p.start
    const fill = (a: number, b: number): void => {
      if (b - a < 1e-6) return
      marks.push(...holdRun(p, pose, a, b))
    }
    for (const s of p.segs) {
      fill(cursor, s.t0)
      marks.push(...s.marks)
      cursor = Math.max(cursor, s.t1 + (s.marks[s.marks.length - 1]?.gait === 'walk' ? SETTLE : 0))
      pose = s.end
    }
    fill(cursor, T)
    let joined = numberMarks(marks, `${p.id}-d`)
    if (!living) {
      // Frozen holds: each run of a living clip keeps the pose its first mark has (as a hold without a living clock).
      let runAt: { id: string; at: number } | null = null
      joined = joined.map((m) => {
        if (!m.clip?.live) {
          runAt = null
          return m
        }
        if (!runAt || runAt.id !== m.clip.id) runAt = { id: m.clip.id, at: m.clip.at }
        return { ...m, clip: { id: m.clip.id, at: runAt.at, ...(m.clip.mirror ? { mirror: true } : {}), ...(m.clip.seat !== undefined ? { seat: m.clip.seat } : {}) } }
      })
    }
    const byFrom = <S extends { from: number }>(list: S[]): S[] | undefined => (list.length ? [...list].sort((a, b) => a.from - b.from) : undefined)
    const a = p.acting
    const beats = a.beats.length ? [...a.beats].sort((x, y) => x.t - y.t) : undefined
    const acting: ActingTrack = { seed: a.seed, ...pick('posture', byFrom(a.posture)), ...pick('gestures', byFrom(a.gestures)), ...pick('beats', beats), ...pick('looks', byFrom(a.looks)), ...pick('reaches', byFrom(a.reaches)) }
    tracks.set(p.id, { marks: joined, ...(withActing ? { acting } : {}) })
  }
  for (const [id, ms] of propMarks) tracks.set(id, { marks: numberMarks(ms, `${id}-d`), holds: holds.get(id) ?? [] })

  /** A living hold from a to b where the performer is, changing idle every 6–12 s (seeded), or a plain mark for a body without clips. */
  function holdRun(p: Perf, pose: Pose, a: number, b: number): ActorMark[] {
    if (!p.clips) return [plainMark(a, pose.pos, pose.heading, pose.posture === 'sit' ? 'sit' : 'stand')]
    const seat = pose.posture === 'sit' && pose.seat ? seatTop(pose.seat.spot, 0, p.body) : undefined
    const rng = mulberry32((p.acting.seed ^ Math.round(a * 1000)) >>> 0)
    const out: ActorMark[] = []
    let t = a
    let idle = idleAt(p, a, pose.posture)
    while (t < b - 1e-6) {
      const preset = EMOTIONS[emotionAt(p, t)]
      const list = (pose.posture === 'sit' ? preset.idle.sit : preset.idle.stand).filter((id) => mocapClip(id))
      const len = 6 + rng() * 6
      const end = b - t > len + 3 ? t + len : b
      out.push(...holdLive({ pos: pose.pos, heading: pose.heading }, t, end, idle, p.phase, seat).marks)
      t = end
      if (t < b - 1e-6) {
        const next = list.length > 1 ? list[(list.indexOf(idle) + 1) % list.length]! : idle
        if (next !== idle) t += IDLE_XFADE
        idle = next
      }
    }
    return out
  }

  // 4 · A take per storyboard shot.
  const shotTakes = new Map<string, BlockingTake>()
  for (const shot of doc.shots) shotTakes.set(shot.id, sliceTake(tracks, shot.start, shot.duration, `${doc.id}-${shot.id}`))
  report.did.unshift(`staged ${perfs.size} performers over ${T.toFixed(1)} s in ${doc.shots.length} shots`)
  return { tracks, holds, shotTakes, spawn, entityIds, report }
}

/** `{ [k]: v }` when v is set, else nothing. */
function pick<K extends string, V>(k: K, v: V | undefined): Partial<Record<K, V>> {
  return v === undefined ? {} : ({ [k]: v } as Partial<Record<K, V>>)
}

function plainMark(time: number, pos: V3, heading: number, gait: 'stand' | 'sit', posed = false): ActorMark {
  return { id: '', time: r6(time), hold: 0, easeIn: 0, easeOut: 0, position: { ...pos }, gait, arriveHeading: heading, ...(posed ? { posedMove: true } : {}) }
}

/** A world point in a pose's body frame (x right, z back). */
function toLocalXZ(pose: { pos: V3; heading: number }, p: V3): { x: number; z: number } {
  const dx = p.x - pose.pos.x
  const dz = p.z - pose.pos.z
  const h = pose.heading
  return { x: dx * Math.cos(h) - dz * Math.sin(h), z: dx * Math.sin(h) + dz * Math.cos(h) }
}

/** Acting spans end this long after `to` at most (the longest blend out). */
const SPAN_TAIL = 2

/**
 * A storyboard shot's take: every mark of the performance shifted by
 * −start (so the evaluator sees the same legs, the same foot phase and the
 * same pose at a cut in both shots), the acting spans shifted the same way,
 * those that end before −2 s or start after the shot's end + 2 s dropped.
 */
export function sliceTake(tracks: ReadonlyMap<string, DramaTrack>, start: number, duration: number, id: string): BlockingTake {
  const shift = (t: number): number => r6(t - start)
  const near = (from: number, to: number): boolean => shift(to) >= -SPAN_TAIL && shift(from) <= duration + SPAN_TAIL
  const out: BlockingTake = { id, name: id, tracks: [] }
  for (const [entityId, tr] of tracks) {
    const marks = tr.marks.map((m) => ({ ...m, time: shift(m.time), ...(m.via ? { via: m.via.map((v) => ({ ...v })) } : {}), position: { ...m.position } }))
    const a = tr.acting
    const acting: ActingTrack | undefined = a
      ? {
          seed: a.seed,
          ...(a.posture ? { posture: a.posture.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.gestures ? { gestures: a.gestures.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.beats ? { beats: a.beats.filter((s) => near(s.t, s.t + 1)).map((s) => ({ ...s, t: shift(s.t) })) } : {}),
          ...(a.looks ? { looks: a.looks.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.reaches ? { reaches: a.reaches.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {})
        }
      : undefined
    out.tracks.push({ entityId, marks, ...(acting ? { acting } : {}), ...(tr.holds ? { holds: tr.holds.map((h) => ({ ...h, from: shift(h.from), to: shift(h.to) })) } : {}) })
  }
  return out
}
