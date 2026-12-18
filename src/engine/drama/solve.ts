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
import { pieceReach } from '../set-kit'
import type { Body } from '../floor'
import { mocapClip } from '../mocap/clip'
import { SEAT_ASSETS, type SeatSpot } from '../mocap/library-clips'
import { actorTrajectory } from '../evaluate'
import { preflight } from './schedule'
import { route, segmentHits, solidsFor } from './clearance'
import type { SetBox } from '../camera-clear'
import { Path, headingOf } from '../path'
import { personDims, toWorld } from '../skeleton'
import { targetOutOfBody } from '../collide/clear-arm'
import { arrivalCloud, clearSpot } from '../collide/placement'
import { columnSpans } from '../collide/mesh'
import type { CollisionSet, SetPiece } from '../collide/set'
import type { ActingTrack, ActorMark, BlockingTake, DramaCast, DramaDoc, EmotionId, Entity, HoldSpan, ReachPoint, Scene, V3 } from '../types'
import { XFADE, hashId, holdLive, livePhase, mulberry32, numberMarks, riseFrom, seatTop, sitOn, stepTurnTime, turnDelta, turnTo, walkTo, type Block } from './blocking'
import { EMOTIONS, lineShape } from './emotions'
import { chooseDramaClip, idleChoices } from './clips'
import { headCueWeight, idleBlendSeconds } from './clip-limits'
import { speechPhase } from './speech-clips'
import { resolveFocus, present } from './focus'
import { beatWindow, GESTURE_FADE, LOOK_YAW } from './acting'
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
  supports?: Record<string, V3>
  solids?: SetBox[]
  acting?: boolean
  living?: boolean
  /** Fork (collide/): the set; a standing body's start and walk ends keep out of its static pieces. */
  collision?: CollisionSet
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
/** A seated performer turns in its chair: its chest may take this much yaw past the look's clamp (rad). */
const SEATED_TWIST = (69 * Math.PI) / 180

/** A cast member's entity id: its own, or one derived from the drama and its name. */
export function roleKey(c: DramaCast): string {
  return (c.roleId ?? c.who).trim().normalize('NFC').toLowerCase()
}

export function dramaEntityId(doc: Pick<DramaDoc, 'id' | 'cast' | 'bindings'>, who: string): string {
  const c = doc.cast.find((x) => x.who === who)
  if (!doc.bindings && 'shotIds' in doc && doc.shotIds && Object.keys(doc.shotIds).length)
    return c?.entityId ?? `${doc.id}-${who.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  const key = c ? roleKey(c) : who
  return c?.entityId ?? (doc.bindings && Object.hasOwn(doc.bindings, key) ? doc.bindings[key] : undefined) ?? `${doc.id}-${encodeURIComponent(key)}`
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
  acting: Required<Omit<ActingTrack, 'seed' | 'rests' | 'restWays' | 'swings'>> & { seed: number }
  holding: Map<'L' | 'R', string>
  variants: Map<string, string>
}

const r6 = (t: number): number => Math.round(t * 1e6) / 1e6
/**
 * Fork (collide/): where a seated body's table is looked for, in its own frame (m): ±x across, from
 * `near` to `far` in front, on a `step` grid; a table's top is a solid at most `thick` deep, `low` to
 * `high` over the seat, under 4 or more columns.
 */
const REST_ZONE = { x: 0.6, near: 0.15, far: 0.85, step: 0.02, thick: 0.12, low: 0.1, high: 0.55, columns: 4 }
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
  preflight(doc, scene, parsed.beats)
  const byLabel = (name: string): Entity | undefined => labelled.find((e) => label(e).toLowerCase() === name.toLowerCase())
  const lineById = new Map(doc.lines.map((l) => [l.id, l]))
  const T = Math.max(1, ...doc.shots.map((s) => s.start + s.duration), ...doc.lines.map((l) => l.end)) + 1
  const seatRef = (e: Entity): SeatRef => ({ spot: { assetId: e.assetId, position: e.transform.position, scale: e.transform.scale }, entity: e, heading: e.transform.rotationY })
  const boxes = solidsFor(scene, opts.solids)
  const seatMoves = new Map<string, V3>()
  const seats = scene.entities.filter((e) => SEAT_ASSETS.has(e.assetId))
  function fitSeat(seat: SeatRef, body: Body): void {
    const origin = seat.spot.position
    const radius = personDims(body.assetId, body.params).bodyW * 0.28
    const blocker = (v: V3) => boxes.find((box) => box.entityId !== seat.entity.id && box.y1 >= v.y + 0.65 && segmentHits(box, v, v, radius))
    const hit = blocker(origin)
    if (!hit || seat.entity.excludeFromExport) return
    if (doc.set?.some((piece) => piece.label === label(seat.entity))) {
      for (let i = 1; i <= 24; i++) {
        const candidate = toWorld({ x: 0, y: 0, z: i * 0.02 }, origin, seat.heading, 1)
        if (blocker(candidate)) continue
        seatMoves.set(seat.entity.id, candidate)
        for (const b of boxes.filter((v) => v.entityId === seat.entity.id)) {
          b.x += candidate.x - origin.x
          b.z += candidate.z - origin.z
        }
        seat.spot = { ...seat.spot, position: candidate }
        report.did.push(`Moved ${label(seat.entity)} back ${(i * 0.02).toFixed(2)} m in this take to clear ${hit.name}`)
        return
      }
    }
    report.warnings.push({ message: `${label(seat.entity)} blocked by ${hit.name}` })
  }
  const shotAt = (t: number): string => (doc.shots.find((s) => s.start <= t + 1e-9 && t < s.start + s.duration) ?? doc.shots.at(-1))?.id ?? ''
  /** Fork (collide/): a standing spot out of the set's pieces (moved up to 30 cm), or a warning; `arrival`: a walk's arrival there (`arrivalCloud`). */
  function placed(who: string, body: Body, at: V3, heading: number, t: number, ignore?: string, ok?: (p: V3) => boolean, arrival?: V3[]): V3 {
    if (!opts.collision) return at
    const spot = clearSpot(opts.collision, body, at, heading, new Set(ignore ? [ignore] : []), ok, arrival)
    if ('overlapCm' in spot) report.warnings.push({ message: `${who} stands ${spot.overlapCm.toFixed(1)} cm into ${spot.piece} at ${shotAt(t)}` })
    else if ('piece' in spot) report.did.push(`Moved ${who} ${spot.moved.toFixed(2)} m to clear ${spot.piece}`)
    return spot.at
  }

  // The performers.
  const perfs = new Map<string, Perf>()
  const entityIds: Record<string, string> = Object.create(null)
  const spawn: DramaCast[] = []
  for (const c of doc.cast) {
    const id = dramaEntityId(doc, c.who)
    if (Object.values(entityIds).includes(id)) throw new Error(`duplicate resolved entityId: ${id}`)
    entityIds[c.who] = id
    const existing = scene.entities.find((e) => e.id === id)
    if (!existing) spawn.push(c)
    const params: Record<string, number | string> = { ...(existing?.params ?? {}), ...(c.build !== undefined ? { build: c.build } : {}), ...(c.height !== undefined ? { height: c.height } : {}) }
    const body: Body = { assetId: existing?.assetId ?? c.assetId, params, scale: existing?.transform.scale ?? 1 }
    const seatEntity = c.posture === 'sit' ? (c.seat ? byLabel(c.seat) : nearestSeat({ x: c.start.x, y: 0, z: c.start.z })) : undefined
    const seat = seatEntity && SEAT_ASSETS.has(seatEntity.assetId) ? seatRef(seatEntity) : undefined
    if (seat) fitSeat(seat, body)
    const clips = !!personDims(body.assetId, body.params).mocap
    if (!clips && body.assetId.startsWith('person.mocap')) report.did.push(`${c.who}: library unavailable, using the mannequin fallback`)
    if (clips && !mocapClip('idle')) throw new Error(`cast[${doc.cast.indexOf(c)}]: missing idle clip`)
    if (clips && !mocapClip('walk')) report.did.push(`${c.who}: using the procedural walk fallback`)
    const pos = seat ? { x: c.start.x, y: 0, z: c.start.z } : placed(c.who, body, { x: c.start.x, y: 0, z: c.start.z }, c.start.heading, 0)
    const start: Pose = seat ? { pos: seatedAt(seat, body) ?? pos, heading: seat.heading, posture: 'sit', seat } : { pos, heading: c.start.heading, posture: c.posture }
    const seed = (doc.seed ^ hashId(roleKey(c))) >>> 0
    perfs.set(c.who, { who: c.who, id, cast: c, body, clips, start, segs: [], free: 0, phase: 0, emotions: [], acting: { seed, posture: [], gestures: [], beats: [], looks: [], reaches: [] }, holding: new Map(), variants: new Map() })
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
    report.did.push(`${l.id}: ${shape.quiet ? 'quiet ' : ''}${(l.emotion ?? shape.emotions).map((e) => e.emotion + '@' + e.t.toFixed(2)).join(', ') || 'carry emotion'}`)
    for (const tag of shape.unknown) report.warnings.push({ line: l.id, message: `Unknown direction [${tag}] on ${l.id}` })
  }
  for (const p of perfs.values()) p.emotions.sort((a, b) => a.t - b.t)
  const emotionAt = (p: Perf, t: number): EmotionId => [...p.emotions].reverse().find((e) => e.t <= t + 1e-9)?.emotion ?? 'neutral'
  const tempoAt = (p: Perf, t: number): number => EMOTIONS[emotionAt(p, t)].tempo
  const listeningAt = (p: Perf, t: number): boolean => doc.lines.some((l) => l.who !== p.who && l.start <= t && t < l.end) && !doc.lines.some((l) => l.who === p.who && l.start <= t && t < l.end)
  const idleAt = (p: Perf, t: number, posture: 'stand' | 'sit'): string => {
    const { preferred, fallback } = idleChoices(emotionAt(p, t), posture === 'sit', listeningAt(p, t))
    return chooseDramaClip(preferred, fallback, p.acting.seed, `idle:${t}`).id ?? (posture === 'sit' ? 'sitChair' : 'idle')
  }
  const chairClip = (p: Perf, kind: 'sitToStand' | 'standToSit', t: number): string => {
    const choice = chooseDramaClip([kind + '2', kind], [], p.acting.seed, `${kind}:${t}`, p.variants.get(kind))
    const id = choice.id ?? kind
    p.variants.set(kind, id)
    if (!mocapClip(kind + '2')) report.did.push(`${p.who}: missing ${kind}2 at ${t.toFixed(2)} s; fallback ${id}`)
    return id
  }
  for (const p of perfs.values()) {
    const idle = mocapClip(idleAt(p, 0, p.start.posture))
    p.phase = livePhase(doc.seed, roleKey(p.cast), idle?.duration ?? 2)
  }

  // Where performers are.
  const poseAt = (p: Perf, t: number): Pose => {
    let pose = p.start
    for (const s of p.segs) {
      if (s.t0 > t) break
      if (s.t1 <= t + 1e-9) pose = s.end
      else {
        const st = actorTrajectory(s.marks)(t)
        const u = (t - s.t0) / (s.t1 - s.t0)
        const heading = st.travelHeading ?? (pose.heading + u * turnDelta(pose.heading, s.end.heading))
        return { ...pose, pos: st.position, heading }
      }
    }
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
    if (b.verb === 'say') return lineById.get(b.object!)!.start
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
    const seat = pose.seat
    const clip = chairClip(p, 'sitToStand', start)
    const rising = (heading: number) => riseFrom(seat.spot, start, p.body, { heading, phase: p.phase, idle: idleAt(p, start, 'stand'), sitIdle: idleAt(p, start, 'sit'), at: pose.pos, clip })
    let heading = pose.heading
    let rise = rising(heading)
    const clear = (r: Block) => !boxes.some((b) => b.entityId !== seat.entity.id &&
      segmentHits(b, pose.pos, r.marks.at(-1)!.position, radius(p)))
    if (!clear(rise)) {
      // Turn in the chair first. Keep the rise clip's complete root travel.
      for (const delta of [1.56, 1.8, -1.56, -1.8]) {
        const alt = rising(pose.heading + delta)
        if (!clear(alt)) continue
        heading = pose.heading + delta
        rise = alt
        const pre = Math.max(p.free, start - 1.1)
        if (pre < start) {
          const pivot = holdLive(pose, pre, start, idleAt(p, pre, 'sit'), p.phase, seatTop(seat.spot, 0, p.body))
          pivot.marks[1]!.arriveHeading = heading
          addSeg(p, pivot, { ...pose, heading }, pre)
        }
        break
      }
    }
    if (!clear(rise)) {
      const blocker = boxes.find((b) => b.entityId !== seat.entity.id && segmentHits(b, pose.pos, rise.marks.at(-1)!.position, radius(p)))
      problem(`No clear rise from ${label(seat.entity)} past ${blocker?.name}`)
      return t
    }
    const endPos = rise.marks[rise.marks.length - 1]!.position
    addSeg(p, rise, { pos: { ...endPos }, heading, posture: 'stand' }, start)
    report.did.push(`${p.who} rises from ${label(pose.seat.entity)} at ${start.toFixed(1)} s`)
    return rise.end
  }

  /** A walk to `to` from t (turning first when it leaves at an angle), moved before its speaker's line when it can be. */
  const radius = (p: Perf) => Math.max(0.18, Math.min(0.235, personDims(p.body.assetId, p.body.params).bodyW * 0.48)) * (p.body.scale ?? 1)
  const freePoint = (p: Perf, point: V3, ignore?: string) => !boxes.some((b) => b.entityId !== ignore && segmentHits(b, point, point, radius(p)))
  const walk = (p: Perf, to: V3, t: number, beat?: DramaBeat, seatId?: string): number => {
    let s = standUp(p, Math.max(t, p.free))
    const from = poseAt(p, s)
    if (from.posture === 'sit' || dist(from.pos, to) < 0.05) return s
    const pad = radius(p)
    const solids = boxes.filter((b) => b.entityId !== seatId && !segmentHits(b, from.pos, from.pos, pad))
    let path = route(solids, from.pos, to, pad)
    const tempoTo = (q: V3): number => (dist(from.pos, q) < 0.8 ? 0.85 : Math.max(1, tempoAt(p, s)))
    if (opts.collision && 'via' in path) {
      const last = path.via.at(-1) ?? from.pos
      // The walk as it would arrive: its last steps and its settle count at its end (collide/).
      const ahead = walkTo(from.pos, to, s, { tempo: tempoTo(to), via: path.via })
      const ends = walkEnds(p, s).ends
      if (ends.start || ends.stop) ahead.marks.at(-1)!.walkClips = ends
      const spot = placed(p.who, p.body, to, headingOf({ x: to.x - last.x, y: 0, z: to.z - last.z }), t, seatId, (q) => 'via' in route(solids, from.pos, q, pad), arrivalCloud(p.body, ahead.marks))
      if (spot !== to) {
        to = spot
        path = route(solids, from.pos, to, pad)
      }
    }
    if (!('via' in path)) {
      report.warnings.push({ beat: beat?.line, message: `${p.who} cannot reach the mark past ${path.obstacle.name}` })
      return s
    }
    const travel = new Path([from.pos, ...path.via, to])
    const dir = travel.headingAt(0)
    const tempo = tempoTo(to)
    // A walk leaving at an angle turns first (a travel leg faces its path at once: a snap).
    const turnT = Math.abs(turnDelta(from.heading, dir)) > WALK_TURN ? turnTime(p, from.heading, dir, s) : 0
    const trial = walkTo(from.pos, to, s + turnT, { tempo, via: path.via })
    const T = trial.end - (s + turnT)
    // A line can't start while its speaker walks: end the walk before it, or say so.
    const clash = doc.lines.find((l) => l.who === p.who && l.end > s + turnT && l.start < s + turnT + T + BEFORE_LINE - 1e-6 && !(beat?.whileWalking || sayTo.get(l.id)?.whileWalking))
    if (clash) {
      const s2 = clash.start - BEFORE_LINE - T - turnT
      // A walk anchored on a line (after / on / with it) stays there; one at a time or after the beat before may move.
      const pinned = !!beat?.anchor && !('at' in beat.anchor)
      if (!pinned && s2 >= p.free - 1e-9 && s2 >= 0) {
        report.did.push(`moved ${p.who}'s walk to end before ${clash.id} (${(s2 + turnT + T).toFixed(1)} s)`)
        s = s2
      } else report.warnings.push({ line: clash.id, ...(beat ? { beat: beat.line } : {}), message: `${clash.id} starts while ${p.who} walks (${(s + turnT).toFixed(1)}–${(s + turnT + T).toFixed(1)} s)` })
    }
    for (const line of doc.lines) {
      if (line.who !== p.who || beat?.whileWalking || sayTo.get(line.id)?.whileWalking) continue
      if (line.end > s + turnT && line.start < s + turnT + T && !report.warnings.some((w) => w.line === line.id))
        report.warnings.push({ beat: beat?.line, line: line.id, message: `${line.id} overlaps ${p.who}'s walk ${s + turnT}–${s + turnT + T} s` })
    }
    if (turnT > 0) turn(p, dir, s)
    const w = walkTo(from.pos, to, s + turnT, { tempo, via: path.via })
    if (p.clips) {
      const { ends, missing } = walkEnds(p, s)
      for (const requested of missing) report.did.push(`${p.who}: missing ${requested} at ${s.toFixed(2)} s; fallback ${p.body.assetId === 'person.mocapFemale' ? 'walkFemale' : 'walk'}`)
      if (ends.start || ends.stop) w.marks.at(-1)!.walkClips = ends
    }
    addSeg(p, w, { pos: { ...to }, heading: travel.headingAt(travel.length), posture: 'stand' }, s + turnT)
    // It settles into its stance before the living hold takes over.
    const settled = w.end + SETTLE
    p.free = settled
    return settled
  }

  /** A walk's start and stop clips from t (a body without clips has none), and the ones the library lacks. */
  const walkEnds = (p: Perf, t: number): { ends: NonNullable<ActorMark['walkClips']>; missing: string[] } => {
    const ends: NonNullable<ActorMark['walkClips']> = {}
    const missing: string[] = []
    if (!p.clips) return { ends, missing }
    for (const end of ['start', 'stop'] as const) {
      const base = end === 'start' ? 'walkStart' : 'walkStop'
      const requested = base + (p.body.assetId === 'person.mocapFemale' ? 'F' : '')
      const choice = chooseDramaClip([requested], [], p.acting.seed, `${requested}:${t}`)
      if (choice.id) ends[end] = choice.id
      else missing.push(requested)
    }
    return { ends, missing }
  }

  /**
   * Fork (collide/): the table top in front of a seated body (a static piece's solid top in REST_ZONE, its own
   * seat left out): its median top and bottom, and the rectangle (its frame) its columns cover, in the world.
   */
  function tableBefore(p: Perf, seated: Pose): { top: number; bottom: number; area: { x: number; z: number }[] } | undefined {
    if (!opts.collision) return undefined
    const k = p.body.scale ?? 1
    const seatY = seated.seat ? seatTop(seated.seat.spot, 0, p.body) : 0
    const z = REST_ZONE
    const nx = Math.round((2 * z.x) / z.step)
    const nz = Math.round((z.far - z.near) / z.step)
    const found = new Map<SetPiece, { x: number; z: number; y0: number; y1: number }[]>()
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= nz; j++) {
        const lx = -z.x + i * z.step
        const lz = -(z.near + j * z.step)
        const w = toWorld({ x: lx, y: 0, z: lz }, seated.pos, seated.heading, 1)
        for (const piece of opts.collision.pieces) {
          if (piece.moving || piece.entityId === seated.seat?.entity.id) continue
          const top = columnSpans(piece.mesh, w.x, w.z).find((sp) => sp.y1 - sp.y0 <= z.thick * k && sp.y1 >= seatY + z.low * k && sp.y1 <= seatY + z.high * k)
          if (!top) continue
          const list = found.get(piece) ?? []
          list.push({ x: lx, z: lz, y0: top.y0, y1: top.y1 })
          found.set(piece, list)
        }
      }
    const cols = [...found.values()].reduce<{ x: number; z: number; y0: number; y1: number }[]>((a, b) => (b.length > a.length ? b : a), [])
    if (cols.length < z.columns) return undefined
    const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1]!
    const h = z.step / 2
    const x0 = Math.min(...cols.map((c) => c.x)) - h
    const x1 = Math.max(...cols.map((c) => c.x)) + h
    const z0 = Math.min(...cols.map((c) => c.z)) - h
    const z1 = Math.max(...cols.map((c) => c.z)) + h
    const corner = (x: number, cz: number): { x: number; z: number } => {
      const w = toWorld({ x, y: 0, z: cz }, seated.pos, seated.heading, 1)
      return { x: r6(w.x), z: r6(w.z) }
    }
    return { top: r6(median(cols.map((c) => c.y1))), bottom: r6(median(cols.map((c) => c.y0))), area: [corner(x0, z0), corner(x1, z0), corner(x1, z1), corner(x0, z1)] }
  }

  /** Fork (collide/): a bot's table tops, one per span it sits (from its sit-down to the end of its rise). */
  function restsOf(p: Perf): NonNullable<ActingTrack['rests']> {
    const out: NonNullable<ActingTrack['rests']> = []
    if (!opts.collision || !p.clips) return out
    let seated: Pose | undefined = p.start.posture === 'sit' ? p.start : undefined
    let from = 0
    const close = (to: number): void => {
      const table = seated && tableBefore(p, seated)
      if (table) out.push({ from: r6(from), to: r6(to), ...table })
      seated = undefined
    }
    for (const s of p.segs) {
      if (s.end.posture === 'sit' && !seated) {
        seated = s.end
        from = s.t0
      } else if (s.end.posture !== 'sit' && seated) close(s.t1)
    }
    close(T)
    return out
  }

  /** The stepped turn keeps the blocking clock; a recorded upper body follows it. */
  const turnTime = (p: Perf, a: number, b: number, t: number): number => {
    const pose = poseAt(p, t)
    const block = p.clips ? turnTo(pose.pos, a, b, t, { tempo: tempoAt(p, t), idle: idleAt(p, t, 'stand'), phase: p.phase, body: p.body, pivot: true }) : null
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
    const block = turnTo(pose.pos, pose.heading, h, s, { tempo: tempoAt(p, s), idle, phase: p.phase, body: p.body, pivot: true })
    const requested = Math.abs(turnDelta(pose.heading, h)) >= Math.PI * 0.75 ? 'turn180' : turnDelta(pose.heading, h) > 0 ? 'turn90L' : 'turn90R'
    const large = Math.abs(turnDelta(pose.heading, h)) > Math.PI / 3
    const fallback = large && requested !== 'turn180' ? [turnDelta(pose.heading, h) > 0 ? 'turnLeft' : 'turnRight'] : []
    const choice = chooseDramaClip(large ? [requested] : [], fallback, p.acting.seed, `turn:${s}`)
    if (choice.id && p.holding.size < 2) {
      const hand = p.holding.has('L') ? 'R' : p.holding.has('R') ? 'L' : undefined
      p.acting.gestures.push({ id: choice.id, at: 0, from: s, to: block.end, rate: mocapClip(choice.id)!.duration / (block.end - s), weight: 0.35, mask: 'upper', keepHead: true, ...(hand ? { hand } : {}) })
      if (choice.fallback) report.did.push(`${p.who}: missing ${requested} at ${s.toFixed(2)} s; fallback ${choice.id}`)
    }
    else if (large) report.did.push(`${p.who}: ${choice.id ? 'hands reserved for' : 'missing'} ${requested} at ${s.toFixed(2)} s; fallback stepped turn`)
    addSeg(p, block, { ...pose, heading: h }, s)
    return block.end
  }

  /** Sit on a seat from t: walk to where the sit-down starts, face the seat's way, sit. */
  const sit = (p: Perf, seat: SeatRef, t: number): number => {
    const s0 = Math.max(t, p.free)
    if (!p.clips) {
      const pos = seat.spot.position
      const s = walk(p, { x: pos.x, y: 0, z: pos.z }, s0, undefined, seat.entity.id)
      addSeg(p, { marks: [plainMark(s, pos, seat.heading, 'sit')], end: s + 0.8 }, { pos, heading: seat.heading, posture: 'sit', seat }, s)
      return s + 0.8
    }
    const clip = chairClip(p, 'standToSit', s0)
    const plan = sitOn(seat.spot, 0, p.body, { heading: seat.heading, phase: p.phase, clip })
    if (!plan.marks.length) throw new Error(`beat ${beat}: unavailable standToSit on ${label(seat.entity)}`)
    const stand = plan.marks[0]!.position
    const arrived = walk(p, { x: stand.x, y: 0, z: stand.z }, s0, undefined, seat.entity.id)
    if (dist(poseAt(p, arrived).pos, stand) > 0.05) return arrived
    const s1 = turn(p, seat.heading, arrived)
    const s = Math.max(s1, p.free)
    const block = sitOn(seat.spot, s + XFADE, p.body, { heading: seat.heading, phase: p.phase, idle: idleAt(p, s, 'sit'), clip })
    const seated = block.marks[block.marks.length - 1]!.position
    const start = poseAt(p, s)
    block.marks.unshift(holdLive(start, s, s + XFADE, idleAt(p, s, 'stand'), p.phase).marks[0]!)
    addSeg(p, block, { pos: { ...seated }, heading: seat.heading, posture: 'sit', seat }, s)
    report.did.push(`${p.who} sits on ${label(seat.entity)} at ${s.toFixed(1)} s`)
    return block.end
  }

  /** A reach of a hand onto a target, from t for `hold` seconds; the hand nearer the target unless given. */
  const reach = (p: Perf, target: { entityId: string; point: ReachPoint }, at: V3, t: number, hold: number, hand?: 'L' | 'R'): 'L' | 'R' => {
    const pose = poseAt(p, t)
    const local = toLocalXZ(pose, at)
    const near = local.x >= 0 ? 'R' : 'L'
    const side = hand ?? (p.holding.has(near) ? (near === 'R' ? 'L' : 'R') : near)
    p.acting.reaches.push({ from: r6(t), to: r6(t + hold), hand: side, target, in: Math.min(0.5, hold * 0.5), out: Math.min(0.5, hold * 0.5) })
    if (target.point === 'grip') {
      const r = p.acting.reaches.at(-1)!
      const scale = scene.entities.find((e) => e.id === target.entityId)!.transform.scale
      r.grip = { ...at, y: at.y + 0.03 * scale }
      r.in = 0.45
      r.out = 0.4
    }
    // Fork (collide/): a target inside the body is moved out at play time (apply.ts); say so.
    const goal = p.acting.reaches.at(-1)!.grip ?? at
    const there = toLocalXZ(pose, goal)
    const k = p.body.scale ?? 1
    const moved = pose.posture === 'stand' ? targetOutOfBody(personDims(p.body.assetId, p.body.params), {}, { x: there.x / k, y: (goal.y - pose.pos.y) / k, z: there.z / k }).shift * k : 0
    if (moved > 0.005) report.did.push(`${p.who}'s ${side === 'L' ? 'left' : 'right'} reach moved ${moved.toFixed(2)} m out of the body at ${t.toFixed(2)} s`)
    return side
  }

  /** Get within arm's reach of a point first (walking to a spot 0.4 m off it on the near side). */
  const approach = (p: Perf, at: V3, t: number): number => {
    const pose = poseAt(p, Math.max(t, p.free))
    const d0 = dist(pose.pos, at)
    const dims = personDims(p.body.assetId, p.body.params)
    const side = toLocalXZ(pose, at).x > 0 ? 1 : -1
    const shoulder = toWorld({ x: dims.shoulderX * side, y: 0, z: 0 }, pose.pos, pose.heading, p.body.scale ?? 1)
    const scale = p.body.scale ?? 1
    const arm = (dims.upperArmLen + dims.lowerArmLen) * scale
    if (pose.seat && d0 > 0.48 * scale && dist(shoulder, at) <= arm * 1.32) {
      const start = Math.max(t, p.free)
      // A forward grip also costs the lateral shoulder offset and the drop
      // to the tabletop. Prepare the lean before the reach hits full weight.
      const lean = Math.min(0.55, (d0 / scale - 0.48) * 4.5)
      p.acting.posture.push({ from: start, to: start + 0.6, emotion: 'neutral', weight: 1, lean })
      return start
    }
    if (d0 <= ARM_REACH * scale || dist(shoulder, at) < arm * 0.92) return Math.max(t, p.free)
    const d = dist(pose.pos, at)
    const k = (d - 0.4) / d
    const dest = { x: pose.pos.x + (at.x - pose.pos.x) * k, y: 0, z: pose.pos.z + (at.z - pose.pos.z) * k }
    if (freePoint(p, dest)) walk(p, dest, t)
    else if (d > 0.75) problem(`No free contact mark for ${p.who} near ${boxes.find((box) => segmentHits(box, dest, dest, radius(p)))?.name}`)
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
  function contactTake(p: Perf, requested: string, fallback: string[], from: number, to: number, hand: 'L' | 'R'): void {
    if (!p.clips) return
    const choice = chooseDramaClip([requested], fallback, p.acting.seed, `${requested}:${from}`)
    if (choice.fallback) report.did.push(`${p.who}: missing ${requested} at ${from.toFixed(2)} s; fallback ${choice.id ?? 'IK only'}`)
    if (!choice.id) return
    const span = to - from
    const phase = speechPhase(choice.id, span, Math.min(0.5, span / 2), p.acting.seed ^ hashId(`${requested}:${from}`), hand)
    p.acting.gestures.push({ id: choice.id, ...phase, from: r6(from), to: r6(to), rate: Math.min(1, mocapClip(choice.id)!.duration / span), weight: 0.45, mask: 'upper', keepHead: true, hand })
  }
  let beat = 0
  const problem = (message: string) => report.warnings.push({ beat, message })
  const take = (p: Perf, prop: Entity, t: number): undefined | { hand: 'L' | 'R'; t: number } => {
    const at = Math.max(t, p.free)
    const conflict = holds.get(prop.id)?.find((h) => h.to > at)
    if (conflict || prop.heldBy || p.holding.size === 2) {
      problem(conflict ? `${label(prop)} already reserved by beat ${conflict.beat}` : `${p.who} cannot take ${label(prop)}: no free hand or prop`)
      return undefined
    }
    const s = approach(p, propAt(prop), at)
    const hand = reach(p, { entityId: prop.id, point: 'grip' }, propAt(prop), s, 0.9)
    contactTake(p, 'pickUpSmall', ['pickUp'], s, s + 0.9, hand)
    const grab = s + 0.5
    const list = holds.get(prop.id) ?? []
    list.push({ beat, by: p.id, hand, from: r6(grab), to: r6(T), source: { ...propAt(prop) } })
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
    if (!hand) {
      problem(`${p.who} does not hold ${label(prop)}`)
      return t
    }
    const span = holds.get(prop.id)!.find((h) => h.by === p.id && h.to >= T - 1e-6)!
    const top = onto ? opts.supports?.[onto.id] ?? (onto.assetId.startsWith('custom.') ? undefined :
      { ...onto.transform.position, y: onto.transform.position.y + assetSpec(onto.assetId).height * onto.transform.scale }) : span.source
    if (!top) {
      problem(`No support bounds for ${onto ? label(onto) : label(prop)}`)
      return t
    }
    const s = approach(p, top, Math.max(t, p.free, span.from + 0.5))
    const ms = propMarks.get(prop.id)!
    ms.push(plainMark(s + 0.5, top, prop.transform.rotationY, 'stand'))
    reach(p, { entityId: prop.id, point: 'grip' }, top, s, 0.9, hand)
    contactTake(p, 'putDownSmall', ['pickUp'], s, s + 0.9, hand)
    span.destination = { ...top }
    span.to = r6(s + 0.5)
    p.holding.delete(hand)
    p.free = Math.max(p.free, s + 0.9)
    report.did.push(`${p.who} puts down ${label(prop)} at ${s.toFixed(1)} s`)
    return s + 0.9
  }
  const toMouth = (p: Perf, propHint: RegExp, objectName: string | undefined, t: number, what: string): void => {
    let held = [...p.holding.entries()].find(([, id]) => {
      const e = scene.entities.find((x) => x.id === id)!
      return objectName ? label(e).toLowerCase() === objectName.toLowerCase() : propHint.test(e.assetId) || propHint.test(label(e))
    })
    let tookHere: Entity | undefined
    let s = Math.max(t, p.free)
    if (!held) {
      const prop = objectName ? byLabel(objectName) : labelled.filter((e) => propHint.test(e.assetId) || propHint.test(label(e))).sort((a, b) => dist(a.transform.position, poseAt(p, s).pos) - dist(b.transform.position, poseAt(p, s).pos))[0]
      if (!prop) {
        report.warnings.push({ message: `${p.who} has nothing to ${what}` })
        return
      }
      const r = take(p, prop, s)
      if (!r) return
      held = [r.hand, prop.id]
      tookHere = prop
      s = r.t
    }
    p.acting.reaches.push({ from: r6(s), to: r6(s + 1.6), hand: held[0], target: { entityId: p.id, point: 'mouth' }, in: 0.5, out: 0.5, sip: what === 'sip' })
    if (what === 'sip') contactTake(p, 'drink', [], s, s + 1.6, held[0])
    p.free = Math.max(p.free, s + 1.6)
    report.did.push(`${p.who} ${what}s at ${s.toFixed(1)} s`)
    if (tookHere) putDown(p, tookHere, undefined, s + 1.6)
  }

  /** Each line's turns to face it, laid in time with the beats (a later touch picks its hand from the new facing). */
  const directed = (q: Perf, t: number) => q.acting.looks.some((a) => a.from <= t && t < a.to && (a.priority ?? 4) === 4)
  const facing = (l: (typeof doc.lines)[number]): void => {
    const speaker = perfs.get(l.who)
    if (!speaker) return
    const to = sayTo.get(l.id)?.to ?? l.to
    const sp = poseAt(speaker, l.start)
    const listeners = [...perfs.values()].filter((q) => q !== speaker && (!q.cast.presence || q.cast.presence.some((p) => p.from < l.end && p.to > l.start)))
    const addressee = (to ? perfs.get(to) : undefined) ?? [...listeners].sort((a, b) => dist(poseAt(a, l.start).pos, sp.pos) - dist(poseAt(b, l.start).pos, sp.pos))[0]
    for (const q of listeners) {
      if (directed(q, l.start) || !present(q.cast, l.start) || doc.lines.some((other) => other.who === q.who && other.start <= l.start && l.start < other.end)) continue
      const first = doc.lines.filter((v) => v.start <= l.start && l.start < v.end).sort((a, b) => Number(b.to === q.who) - Number(a.to === q.who) || b.start - a.start || a.id.localeCompare(b.id))[0]
      if (first === l) faceIfNeeded(q, sp.pos, l.start + (q === addressee ? 0 : 0.2), l.end)
    }
    if (addressee && !directed(speaker, l.start) && present(addressee.cast, l.start)) faceIfNeeded(speaker, poseAt(addressee, l.start).pos, l.start, l.end)
  }
  const events = [...timed.map((e) => ({ t: e.t, beat: e.b, line: undefined as (typeof doc.lines)[number] | undefined })), ...doc.lines.map((l) => ({ t: l.start, beat: undefined as DramaBeat | undefined, line: l }))].sort((x, y) => x.t - y.t)

  // 1 · Blocking, beat by beat (and the lines' turns in time with them).
  const endOf = new Map<string, number>()
  const sceneEnd = Math.max(0, ...doc.shots.map((shot) => shot.start + shot.duration))
  for (const ev of events) {
    if (ev.line) {
      facing(ev.line)
      continue
    }
    const b = ev.beat!
    beat = b.line
    const p = perfs.get(b.who)!
    // An unanchored beat follows the performer's beat before it: once that has ended.
    const t = b.anchor || b.verb === 'say' ? ev.t : Math.max(ev.t, p.free, endOf.get(p.id) ?? 0)
    const prior = p.free
    const headCount = p.acting.beats.length
    const gestureCount = p.acting.gestures.length
    const lookCount = p.acting.looks.length
    let end = t
    const target = b.object ? spotPos(b.object, t) : undefined
    switch (b.verb) {
      case 'walk to': {
        if (!target) break
        const other = perfs.get(b.object!)
        let to = target
        if (other) {
          const from = poseAt(p, Math.max(t, p.free)).pos
          for (let i = 0; i < 3; i++) {
            const live = poseAt(other, Math.max(t, p.free) + dist(from, to) / 1.3 + 0.6).pos
            const d = dist(from, live)
            const angle = Math.atan2(from.z - live.z, from.x - live.x)
            const options = [0, 0.5, -0.5, 1, -1, 1.57, -1.57, Math.PI].map((a) => ({
              x: live.x + NEAR * Math.cos(angle + a), y: 0, z: live.z + NEAR * Math.sin(angle + a)
            }))
            to = d <= NEAR ? from : options.find((v) => freePoint(p, v)) ?? options[0]!
          }
        } else {
          const e = byLabel(b.object!)
          if (e) {
            const from = poseAt(p, t).pos
            const d = dist(from, target)
            // Fork (floor-plan converter): a set wall or block stops at its own edge, not its catalog footprint.
            const edge = pieceReach(e.assetId, e.params, e.transform.scale, e.transform.rotationY, from.x - target.x, from.z - target.z)
            const stop = (edge ?? assetSpec(e.assetId).footprint * e.transform.scale) + 0.35
            to = d > stop ? { x: target.x + ((from.x - target.x) * stop) / d, y: 0, z: target.z + ((from.z - target.z) * stop) / d } : from
          }
        }
        if (other) {
          const start = Math.max(t, p.free)
          const from = poseAt(p, start)
          const line = doc.lines.find((l) => l.who === p.who && l.start > start && !b.whileWalking)
          if (line) {
            const facing = headingOf({ x: to.x - from.pos.x, y: 0, z: to.z - from.pos.z })
            const remaining = line.start - BEFORE_LINE - start - Math.max(0.66, turnTime(p, from.heading, facing, start))
            const max = remaining * 0.55 * Math.min(1.5, tempoAt(p, start) * 1.3)
            if (max > 0.1 && dist(from.pos, to) > max) {
              const dx = to.x - from.pos.x
              const dz = to.z - from.pos.z
              const choices = [Math.atan2(dz, dx), dx > 0 ? 0 : Math.PI, dz > 0 ? 1.57 : -1.57]
              const shorter = choices.map((a) => ({ x: from.pos.x + max * Math.cos(a), y: 0, z: from.pos.z + max * Math.sin(a) })).find((v) => freePoint(p, v))
              if (shorter) {
                to = shorter
                report.did.push(`shortened approach before ${line.id} to ${max.toFixed(2)} m`)
              }
            }
          }
        }
        walk(p, to, t, b)
        report.did.push(`${p.who} walks to ${b.object} (${t.toFixed(1)}–${p.free.toFixed(1)} s)`)
        break
      }
      case 'stop': {
        const leg = [...p.segs].reverse().find((v) => v.marks.at(-1)?.gait === 'walk')
        if (!leg || Math.abs(leg.t1 + SETTLE - t) > 0.05) problem(`${p.who} has no walk ending at ${t.toFixed(2)} s`)
        else report.did.push(`${p.who} stops at ${leg.t1.toFixed(2)} s and settles by ${t.toFixed(2)} s`)
        break
      }
      case 'turn to':
      case 'face': {
        if (!target) break
        const pose = poseAt(p, Math.max(t, p.free))
        const want = headingOf({ x: target.x - pose.pos.x, y: 0, z: target.z - pose.pos.z })
        if (pose.posture === 'sit' || Math.abs(turnDelta(pose.heading, want)) <= WALK_TURN) {
          const through = doc.lines.find((l) => l.who === b.object && l.start <= t && l.end > t)?.end ?? t + 1
          p.acting.looks.push({ from: t, to: through, priority: 4, lag: 0.05, target: perfs.has(b.object!) ? { entityId: perfs.get(b.object!)!.id } : { point: target }, ...seatedTwist(p, t) })
          report.did.push(`${p.who} faces ${b.object} with the chest and head`)
        } else turn(p, want, t)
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
        const candidates = [sign, -sign].flatMap((side) => [0, -0.18, 0.18, -0.36, 0.36, -0.37, 0.37, -0.4, 0.4, -0.45, 0.45].map((z) =>
          toWorld({ x: side * Math.max(0.458, Math.sqrt(Math.max(0, off * off - z * z))), y: 0, z }, op.pos, op.heading, 1)))
        const to = candidates.find((point) => freePoint(p, point))
        if (!to) {
          problem(`No clear side beside ${other.who}: ${boxes.find((box) => segmentHits(box, candidates[0]!, candidates[0]!, radius(p)))?.name}`)
          break
        }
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
        if (p.holding.size === 2) {
          problem(`${p.who} has no free hand`)
          break
        }
        const other = perfs.get(b.object!)!
        const before = poseAt(p, Math.max(t, p.free))
        const goal = poseAt(other, t)
        const nearSide = toLocalXZ(goal, before.pos).x >= 0 ? 1 : -1
        const shoulder = toWorld({ x: nearSide * personDims(other.body.assetId, other.body.params).shoulderX, y: 0, z: 0 }, goal.pos, goal.heading, 1)
        const s = approach(p, shoulder, t)
        const op = poseAt(other, s)
        const near = toLocalXZ(op, poseAt(p, s).pos).x >= 0 ? 'shoulderR' : 'shoulderL'
        const at = toWorld({ x: near === 'shoulderR' ? 0.18 : -0.18, y: 1.4, z: 0 }, op.pos, op.heading, 1)
        const span = b.forS ?? 2.5
        if (op.posture === 'sit' && poseAt(p, s).posture === 'stand') {
          p.acting.posture.push({ from: s, to: s + span - 0.5, emotion: 'neutral', weight: 1, lean: 0.21 })
        }
        const hand = reach(p, { entityId: other.id, point: near }, at, s, span)
        contactTake(p, 'reachShoulder', [], s, s + span, hand)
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
        if (id) p.acting.gestures.push({ id, at: 0, from: r6(t), to: r6(t + 1.8), weight: 0.8, mask: 'arms', hand: local.x < 0 ? 'L' : 'R', ...(local.x < 0 ? { mirror: true } : {}) })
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
        end = headBeat(p, { t: r6(t), kind: 'nod', count: b.count ?? 1, speed: b.speed ?? 'normal', size: 1 })
        break
      case 'shake head':
        end = headBeat(p, { t: r6(t), kind: 'shake', count: 2, speed: b.speed ?? 'normal', size: 1 })
        break
      case 'acknowledge':
      case 'shrug': {
        const id = first([b.verb])
        if (id) {
          const to = r6(t + (mocapClip(id)!.duration || 1.5))
          p.acting.gestures.push({ id, at: 0, from: r6(t), to, weight: 0.8, mask: 'upper', keepHead: true })
          if (b.verb === 'acknowledge') p.acting.gestures.push({ id, at: 0, from: r6(t), to, weight: 0.4, mask: 'head', relative: true })
        }
        else {
          report.did.push(`${p.who}: missing ${b.verb} at ${t.toFixed(2)} s; fallback procedural ${b.verb === 'shrug' ? 'breath' : 'nod'}`)
          p.acting.beats.push({ t: r6(t), kind: b.verb === 'shrug' ? 'breath' : 'nod', count: 1, speed: 'normal', size: b.verb === 'shrug' ? 2 : 0.8 })
        }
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
      case 'listen': {
        const line = doc.lines.find((l) => l.who !== p.who && l.end > t)
        if (line) {
          end = line.end
          p.acting.looks.push({ from: Math.max(t, line.start), to: end, target: { entityId: perfs.get(line.who)!.id }, lag: 0.05, ...seatedTwist(p, t) })
        } else problem(`${p.who} has no speech to listen to`)
        break
      }
      case 'say':
        end = lineById.get(b.object!)!.end
        break
    }
    if (p.free > prior) end = Math.max(end, p.free)
    for (const head of p.acting.beats.slice(headCount)) end = Math.max(end, beatWindow(head).to)
    for (const span of [...p.acting.looks.slice(lookCount), ...p.acting.gestures.slice(gestureCount)]) end = Math.max(end, span.to)
    endOf.set(p.id, end)
    report.did.push(`beat ${b.line} ${p.who} ${b.verb} ${t.toFixed(2)}–${end.toFixed(2)} s`)
    if (t < 0 || end > sceneEnd + 1e-5 || !doc.shots.some((sh) => t < sh.start + sh.duration && end >= sh.start))
      problem(`${p.who} ${b.verb} ${t.toFixed(2)}–${end.toFixed(2)} s extends outside the shot windows (end ${sceneEnd.toFixed(2)} s)`)
  }

  /** A seated performer's looks may twist its chest past the clamp. */
  function seatedTwist(p: Perf, t: number): { twist?: number } {
    return poseAt(p, t).posture === 'sit' ? { twist: SEATED_TWIST } : {}
  }

  function lookSpan(p: Perf, name: string, at: V3, from: number, to: number): void {
    const other = perfs.get(name) ?? byLabel(name)
    p.acting.looks.push({ from: r6(from), to: r6(to), target: other ? { entityId: other.id } : { point: { ...at, y: at.y || 1.0 } }, lag: 0.2, priority: 4 })
  }

  function reaction(p: Perf, r: (typeof EMOTIONS)['neutral']['reactions'][number], t: number): void {
    if (r === 'nod') headBeat(p, { t: r6(t), kind: 'nod', count: 1, speed: 'normal', size: 0.8 })
    else if (r === 'shake') headBeat(p, { t: r6(t), kind: 'shake', count: 2, speed: 'normal', size: 0.8 })
    else if (r === 'tilt') p.acting.beats.push({ t: r6(t), kind: 'tilt', count: 1, speed: 'slow', size: 0.7 })
    else if (r === 'sigh') p.acting.beats.push({ t: r6(t), kind: 'sigh', count: 1, speed: 'normal', size: 1 })
    else if (r === 'flinch') p.acting.beats.push({ t: r6(t), kind: 'emphasis', count: 1, speed: 'quick', size: -1 })
    else {
      const pose = poseAt(p, t)
      p.acting.looks.push({ from: r6(t), to: r6(t + 1.2), target: { point: toWorld({ x: 1.2, y: 1.1, z: -1.2 }, pose.pos, pose.heading, 1) }, lag: 0, style: 'avert' })
    }
  }

  function headBeat(p: Perf, b: NonNullable<ActingTrack['beats']>[number]): number {
    const window = beatWindow(b)
    const soft = ['sad', 'weary'].includes(emotionAt(p, b.t))
    const requested = b.kind === 'nod' ? soft ? 'nodThoughtful' : 'nodYes' : soft ? 'shakeNoSoft' : 'shakeNo'
    const choice = chooseDramaClip([requested], [], p.acting.seed, `head:${b.t}`)
    if (!p.clips || !choice.id) {
      p.acting.beats.push(b)
      report.did.push(`${p.who}: missing ${requested} at ${b.t.toFixed(2)} s; fallback procedural ${b.kind}`)
      return window.to
    }
    // A captured shake is already the complete back-and-forth gesture.
    // The procedural count describes its swings, not repeat takes.
    const count = b.kind === 'shake' ? 1 : Math.max(1, Math.round(b.count))
    const span = (window.to - window.from) / count
    for (let i = 0; i < count && window.from + i * span < T; i++) p.acting.gestures.push({ id: choice.id, at: 0, from: r6(window.from + i * span), to: r6(window.from + (i + 1) * span), rate: mocapClip(choice.id)!.duration / span, weight: (b.kind === 'shake' ? 0.5 : 0.4) * b.size, mask: 'head', relative: true })
    return window.to
  }

  // 2 · The lines: looks, gestures, stresses, breaths, reactions.
  for (const l of doc.lines) {
    const speaker = perfs.get(l.who)
    if (!speaker) continue
    const to = sayTo.get(l.id)?.to ?? l.to
    const listeners = [...perfs.values()].filter((q) => q !== speaker && (!q.cast.presence || q.cast.presence.some((p) => p.from < l.end && p.to > l.start)))
    const sp = poseAt(speaker, l.start)
    const addressee = (to ? perfs.get(to) : undefined) ?? [...listeners].sort((a, b) => dist(poseAt(a, l.start).pos, sp.pos) - dist(poseAt(b, l.start).pos, sp.pos))[0]
    const rng = mulberry32((doc.seed ^ hashId(l.id)) >>> 0)
    const cueOrder = [...listeners].sort((a, b) => Number(b === addressee) - Number(a === addressee) || a.acting.seed - b.acting.seed || a.who.localeCompare(b.who))
    const short = l.end - l.start < 1.8
    const firstCue = mulberry32((cueOrder[0]?.acting.seed ?? 0) ^ hashId(l.id))()
    const firstLag = (short ? 0.001 : 0.01) + firstCue * (short ? 0.004 : 0.04)
    for (const q of listeners) {
      const cue = mulberry32(q.acting.seed ^ hashId(l.id))
      const direct = q === addressee
      // Keep the addressee prompt, with visibly separate reactions from
      // the other roles even when the line is shorter than two seconds.
      const jitter = cue()
      const rank = cueOrder.indexOf(q)
      const lag = r6(firstLag + rank * 0.055 + (rank ? jitter * 0.004 : 0))
      for (const span of speaker.cast.presence ?? [{ from: l.start, to: l.end }]) {
        const from = Math.max(span.from, l.start)
        const to = Math.min(span.to, l.end)
        if (to > from) q.acting.looks.push({ from, to, target: { entityId: speaker.id }, line: l.id, priority: direct ? 2 : 1, lag, style: EMOTIONS[emotionAt(q, from)].gaze.style, ...seatedTwist(q, from) })
      }
      const stress = lineShape(l.text, l.start, l.end).stresses.at(-1)
      const at = (stress ?? l.end) + cue() * 0.22 + (direct ? 0 : 0.16)
      if (present(q.cast, at) && !directed(q, at) && !doc.lines.some((line) => line.who === q.who && line.start <= at && at < line.end) && cue() < (direct ? 1 / 3 : 0.12)) {
        const r = EMOTIONS[emotionAt(q, at)].reactions
        reaction(q, r[Math.floor(cue() * r.length)]!, at)
      }
    }
    if (addressee && present(addressee.cast, l.start)) {
      speaker.acting.looks.push({ from: l.start, to: l.end, target: { entityId: addressee.id }, line: l.id, priority: 3, lag: 0, ...seatedTwist(speaker, l.start) })
    }
    if (l.still) continue
    const shape = lineShape(l.text, l.start, l.end)
    const hasBeat = (t: number) => speaker.acting.beats.some((b) => b.kind !== 'breath' && Math.abs(b.t - t) < 0.65) || speaker.acting.gestures.some((g) => g.mask === 'head' && g.from - 0.1 <= t && t <= g.to)
    for (const s of shape.stresses) if (!hasBeat(s)) speaker.acting.beats.push({ t: r6(s - 0.2), kind: 'emphasis', count: 1, speed: 'normal', size: 1 })
    for (const br of shape.breaths) {
      const inhale = Math.min(0.62, 0.18 + (l.end - br.t) * 0.15)
      speaker.acting.beats.push({ t: r6(br.t), kind: br.kind, count: 1, speed: 'normal', size: 1, inhale, exhale: Math.max(0.55, l.end - br.t - inhale + 0.15) })
    }
    // Gestures on about half the long phrases (natural size), not while walking or handling a prop.
    const seated = poseAt(speaker, l.start).posture === 'sit'
    const previousTalk = speaker.acting.gestures.filter((g) => g.automatic).at(-1)?.id
    {
      let previous = previousTalk
      for (const ph of shape.phrases) {
        const preset = EMOTIONS[emotionAt(speaker, ph.from)]
        const requested = seated ? ['talkSit'] : emotionAt(speaker, ph.from) === 'angry' ? ['talkArgue'] : ['talk2', 'talk']
        const choice = chooseDramaClip(requested, ['talk'], speaker.acting.seed, `talk:${l.id}:${ph.from}`, previous)
        const clip = choice.id
        if (!clip) continue
        const stress = shape.stresses.find((t) => t >= ph.from && t <= ph.to)
        const short = ph.to - ph.from < 1.5
        const strongest = shape.phrases.reduce((a, b) => a.to - a.from >= b.to - b.from ? a : b)
        if (!stress && (short ? strongest !== ph || shape.stresses.length > 0 : rng() >= preset.gestureRate)) continue
        if (speaker.acting.beats.some((b) => b.kind === 'shake' && b.t < ph.to && b.t + 0.8 > ph.from)) continue
        if (speaker.acting.gestures.some((g) => g.mask === 'head' && g.id.startsWith('shakeNo') && g.from < ph.to && g.to > ph.from)) continue
        if (speaker.segs.some((s) => s.move && s.t0 < ph.to && s.t1 > ph.from)) continue
        const [lo, hi] = preset.gestureWeight
        const used = new Set([...holds.values()].flat().filter((h) => h.by === speaker.id && h.from < ph.to && h.to > ph.from).map((h) => h.hand))
        for (const r of speaker.acting.reaches) if (r.from < ph.to && r.to > ph.from) used.add(r.hand)
        if (used.size === 2) continue
        const hand = used.size ? used.has('L') ? 'R' : 'L' : undefined
        const last = speaker.acting.gestures.filter((g) => g.automatic && g.id === clip).at(-1)
        const phase = speechPhase(clip, ph.to - ph.from, (stress ?? (ph.from + ph.to) / 2) - ph.from, speaker.acting.seed ^ Math.floor(rng() * 4294967296), hand, last)
        speaker.acting.gestures.push({ automatic: true, ...(hand ? { hand } : {}), id: clip, ...phase, at: r6(phase.at), from: r6(ph.from), to: r6(ph.to), weight: r6((stress ? hi : lo + rng() * (hi - lo)) * (short ? 0.48 : 1) * (shape.quiet ? 0.65 : 1)), mask: seated ? 'arms' : 'upper', keepHead: true })
        previous = clip
        if (choice.fallback) report.did.push(`${speaker.who}: missing ${choice.requested.join('/')} at ${ph.from.toFixed(2)} s; fallback ${clip}`)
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
    const s = Math.max(0, from, ...q.segs.filter((sg) => sg.t0 <= from).map((sg) => sg.t1))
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
      marks.push(...holdRun(p, pose, a, b, marks.at(-1)))
    }
    for (const s of p.segs) {
      fill(cursor, s.t0)
      const incoming = marks.at(-1)
      const first = s.marks[0]?.clip
      // Keep the incoming living base through a turn's short head lead-in.
      // The following hold owns any change of idle or emotion.
      const keep = incoming?.clip?.live && Math.abs(incoming.time - s.t0) < 1e-6 && first?.live && s.marks.every((m) => m.clip?.live && m.clip.id === first.id)
      marks.push(...(keep ? s.marks.map((m) => ({ ...m, clip: { ...m.clip!, id: incoming.clip!.id, headWeight: incoming.clip!.headWeight } })) : s.marks))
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
        return { ...m, clip: { id: m.clip.id, at: runAt.at, ...(m.clip.headWeight !== undefined ? { headWeight: m.clip.headWeight } : {}), ...(m.clip.mirror ? { mirror: true } : {}), ...(m.clip.seat !== undefined ? { seat: m.clip.seat } : {}) } }
      })
    }
    const byFrom = <S extends { from: number }>(list: S[]): S[] | undefined => (list.length ? [...list].sort((a, b) => a.from - b.from) : undefined)
    const a = p.acting
    a.looks = resolveFocus(a.looks, p.cast)
    for (const g of a.gestures.filter((g) => g.mask === 'head' && g.relative)) {
      const focus = a.looks.some((l) => l.from + l.lag < g.to && l.from + l.lag + 0.9 > g.from || l.to < g.to && l.to + 1.2 > g.from)
      const moving = [...perfs.values()].some((q) => q.segs.some((s) => s.move && s.t0 < g.to && s.t1 + SETTLE > g.from))
      const mood = p.emotions.some((e) => e.t < g.to && e.t + 0.5 > g.from)
      const overlap = a.gestures.some((other) => other !== g && other.mask === 'head' && other.from < g.to - 1e-6 && other.to > g.from + 1e-6)
      g.weight = headCueWeight(g.id, g.to - g.from, g.weight, focus || moving || mood || overlap ? 32 : 144, GESTURE_FADE)
      report.did.push(`${p.who}: ${g.id} head weight ${g.weight.toFixed(3)} at ${g.from.toFixed(2)} s to keep the turn-speed budget`)
    }
    const beats = a.beats.length ? [...a.beats].sort((x, y) => x.t - y.t) : undefined
    const acting: ActingTrack = { seed: a.seed, ...pick('posture', byFrom(a.posture)), ...pick('gestures', byFrom(a.gestures)), ...pick('beats', beats), ...pick('looks', byFrom(a.looks)), ...pick('reaches', byFrom(a.reaches)), ...pick('rests', byFrom(restsOf(p))) }
    tracks.set(p.id, { marks: joined, ...(withActing ? { acting } : {}) })
  }
  for (const [id, position] of seatMoves) tracks.set(id, { marks: [plainMark(0, position, scene.entities.find((e) => e.id === id)!.transform.rotationY, 'stand')] })
  for (const [id, ms] of propMarks) tracks.set(id, { marks: numberMarks(ms, `${id}-d`), holds: holds.get(id) ?? [] })

  /** A living hold from a to b where the performer is, changing idle every 6–12 s (seeded), or a plain mark for a body without clips. */
  function holdRun(p: Perf, pose: Pose, a: number, b: number, entering?: ActorMark): ActorMark[] {
    if (!p.clips) return [plainMark(a, pose.pos, pose.heading, pose.posture === 'sit' ? 'sit' : 'stand')]
    const seat = pose.posture === 'sit' && pose.seat ? seatTop(pose.seat.spot, 0, p.body) : undefined
    const rng = mulberry32((p.acting.seed ^ Math.round(a * 1000)) >>> 0)
    const out: ActorMark[] = []
    let t = a
    let previous: string | undefined
    while (t < b - 1e-6) {
      const { preferred, fallback } = idleChoices(emotionAt(p, t), pose.posture === 'sit', listeningAt(p, t))
      const choice = chooseDramaClip(preferred, fallback, p.acting.seed, `idle:${t}`, previous)
      const idle = choice.id ?? (pose.posture === 'sit' ? 'sitChair' : 'idle')
      const prior = out.at(-1) ?? entering
      if (prior?.clip && prior.clip.id !== idle && (!out.length ? Math.abs(prior.time - a) < 1e-6 : true))
        t = Math.min(b, Math.max(t, prior.time + idleBlendSeconds(prior.clip.id, idle, p.phase + prior.time)))
      const len = 6 + rng() * 6
      const voice = pose.posture === 'sit' ? doc.lines.flatMap((l) => [l.start, l.end]).filter((v) => v > t + 1e-6) : []
      const nextEmotion = Math.min(p.emotions.find((e) => e.t > t + 1e-6)?.t ?? b, ...voice)
      const end = Math.min(b - t > len + 3 ? t + len : b, nextEmotion)
      out.push(...holdLive({ pos: pose.pos, heading: pose.heading }, t, end, idle, p.phase, seat).marks)
      if (choice.fallback) report.did.push(`${p.who}: missing ${choice.requested.join('/')} at ${t.toFixed(2)} s; fallback ${idle}`)
      const headWeight = out.at(-1)?.clip?.headWeight
      if (headWeight !== undefined) report.did.push(`${p.who}: ${idle} head weight ${headWeight.toFixed(3)} at ${t.toFixed(2)} s to keep the turn-speed budget`)
      t = end
      if (t < b - 1e-6 && (preferred.length > 1 || nextEmotion === end)) t = Math.min(b, t + IDLE_XFADE)
      previous = idle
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
  const near = (from: number, to: number): boolean => to >= -SPAN_TAIL && shift(from) <= duration + SPAN_TAIL
  const out: BlockingTake = { id, name: id, tracks: [], performanceStart: start }
  for (const [entityId, tr] of tracks) {
    const marks = tr.marks.map((m) => ({ ...m, time: shift(m.time), ...(m.via ? { via: m.via.map((v) => ({ ...v })) } : {}), position: { ...m.position } }))
    const a = tr.acting
    const acting: ActingTrack | undefined = a
      ? {
          seed: a.seed,
          ...(a.posture ? { posture: a.posture.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.gestures ? { gestures: a.gestures.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.beats ? { beats: a.beats.filter((s) => near(beatWindow(s).from, beatWindow(s).to)).map((s) => ({ ...s, t: shift(s.t) })) } : {}),
          ...(a.looks ? { looks: a.looks.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.reaches ? { reaches: a.reaches.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
          ...(a.rests ? { rests: a.rests.filter((s) => near(s.from, s.to)).map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {})
        }
      : undefined
    out.tracks.push({ entityId, marks, ...(acting ? { acting } : {}), ...(tr.holds ? { holds: tr.holds.map((h) => ({ ...h, from: shift(h.from), to: shift(h.to) })) } : {}) })
  }
  return out
}
