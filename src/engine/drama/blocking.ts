// Fork addition (2026): the Drama Director's blocking primitives (living holds, walks, turns, sits and rises); see MODIFICATIONS.md.
/**
 * Marks a drama performance is built from. Every primitive returns ordinary
 * actor marks; the living ones carry `clip.live` so a hold keeps breathing.
 *
 * PURE: no DOM / three.js / Electron.
 */

import { lerpAngle } from '../easing'
import type { Body } from '../floor'
import { mocapClip, mocapClipPose } from '../mocap/clip'
import { BLEND } from '../mocap/clip-marks'
import type { MocapDims } from '../mocap/fk'
import { motionRun, seatTopOver, type SeatSpot } from '../mocap/library-clips'
import { qrot } from '../mocap/quat'
import { headingOf, Path } from '../path'
import { personDims } from '../skeleton'
import type { ActorMark, MarkClip, V3 } from '../types'
import { headTakeWeight } from './clip-limits'

/** FNV-1a, 32-bit: a stable number for an id. */
export function hashId(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32: a seeded PRNG in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A performer's start phase on a loop of `duration` s, so two performers never breathe in step: seeded by the drama's seed and the entity id. */
export function livePhase(seed: number, entityId: string, duration: number): number {
  if (!(duration > 0)) return 0
  const v = mulberry32((seed ^ hashId(entityId)) >>> 0)() * duration
  return v < duration ? v : 0
}

/* ------------------------------ primitives ------------------------------ */

/** A run of marks and the time its last one lands. */
export interface Block {
  marks: ActorMark[]
  end: number
}

/** Where a performer stands and faces. */
export interface Spot {
  pos: V3
  heading: number
}

/** Seconds a clip crossfades into the next (the evaluator's travel-leg blend). */
export const XFADE = BLEND

const r6 = (t: number): number => Math.round(t * 1e6) / 1e6

/**
 * A posed mark on clip `id`. A performer's idles run on one clock: `phase`
 * is that clock at performance time 0, so a living clip mark at t reads
 * `phase + t` and every mark of one idle agrees with the next.
 */
function posedMark(time: number, pos: V3, heading: number, clip: MarkClip): ActorMark {
  return { id: '', time: r6(time), hold: 0, easeIn: 0, easeOut: 0, position: { ...pos }, gait: 'stand', posedMove: true, arriveHeading: heading, clip }
}

function boundHead(mark: MarkClip): MarkClip {
  const clip = mocapClip(mark.id)
  const headWeight = clip && clip.duration > 0 ? headTakeWeight(mark.id, clip.duration, 1) : 1
  return headWeight < 1 ? { ...mark, headWeight } : mark
}

const liveClip = (id: string, phase: number, t: number, seat?: number): MarkClip => boundHead({ id, at: r6(phase + t), live: true, ...(seat !== undefined ? { seat } : {}) })

/** A living hold on `idle` from t0 to t1 (two living marks; `seat` sits it on a seat top). */
export function holdLive(at: Spot, t0: number, t1: number, idle: string, phase: number, seat?: number): Block {
  return { marks: [posedMark(t0, at.pos, at.heading, liveClip(idle, phase, t0, seat)), posedMark(t1, at.pos, at.heading, liveClip(idle, phase, t1, seat))], end: t1 }
}

/** A drama walking pace (m/s) at an emotion's tempo. */
export function walkPace(tempo: number): number {
  return Math.min(1.5, Math.max(1.1, 1.3 * tempo))
}

/** A drama walk's time and its eased share at each end: at least 0.6 s getting up to pace and slowing from it. */
export function walkTiming(d: number, pace: number): { T: number; e: number } {
  if (!(d > 0)) return { T: 0, e: 0 }
  let T = d / pace + 0.6
  let e = 0.6 / T
  if (e > 0.45) {
    e = 0.45
    T = d / (pace * (1 - e))
  }
  return { T, e }
}

/**
 * A drama walk from `from` (where the performer stands at t0) to `to`: a
 * departure mark carrying the ease out (it joins the mark before it) and a
 * plain `walk` arrival, no clip, so the gait loop steps every metre.
 */
export function walkTo(from: V3, to: V3, t0: number, o: { tempo: number; via?: V3[] }): Block {
  const path = o.via?.length ? new Path([from, ...o.via, to]) : undefined
  const d = path?.length ?? Math.hypot(to.x - from.x, to.z - from.z)
  const { T, e } = walkTiming(d, d < 0.8 ? Math.min(0.86, d * 2.1) : walkPace(o.tempo))
  const heading = headingOf({ x: to.x - from.x, y: 0, z: to.z - from.z })
  const depart: ActorMark = { id: '', time: r6(t0), hold: 0, easeIn: 0, easeOut: e, position: { ...from }, gait: 'stand' }
  const arrive: ActorMark = { id: '', time: r6(t0 + T), hold: 0, easeIn: e, easeOut: 0, position: { ...to }, gait: 'walk', arriveHeading: heading }
  if (path) {
    arrive.via = o.via
    arrive.arriveHeading = path.headingAt(d)
  }
  return { marks: [depart, arrive], end: r6(t0 + T) }
}

/** Turns up to this are stepped on the idle (footwork); beyond it a turn clip plays. */
export const STEP_TURN = Math.PI / 3

/** The shortest signed turn from heading a to b (rad; positive turns left, counter-clockwise). */
export function turnDelta(a: number, b: number): number {
  return lerpAngle(a, b, 1) - a
}

/** How long a stepped turn of `d` rad takes at an emotion's tempo. */
export function stepTurnTime(d: number, tempo: number): number {
  return (0.4 + (0.5 * Math.abs(d)) / Math.PI) / tempo
}

/** A clip's own turn of the body (rad, counter-clockwise) from clip time a to b, off its hips. */
export function clipYaw(m: MocapDims, id: string, a: number, b: number): number {
  const yaw = (t: number): number => {
    const pose = mocapClipPose(m, { id, t })
    if (!pose) return 0
    const f = qrot(pose.G[0]!, { x: 0, y: 0, z: -1 })
    return headingOf(f)
  }
  return turnDelta(yaw(a), yaw(b))
}

/** The turn clip for a turn of `d` rad: the 180 for most of a half turn, else left or right (the library's, fetched or not). */
function turnClip(d: number): string | undefined {
  const pick = (ids: string[]): string | undefined => ids.find((id) => mocapClip(id))
  if (Math.abs(d) >= (135 * Math.PI) / 180) {
    const half = pick(['turn180'])
    if (half) return half
  }
  return d > 0 ? pick(['turn90L', 'turnLeft']) : pick(['turn90R', 'turnRight'])
}

/**
 * Turning on the spot from heading `from` to `to` at t0, on the performer's
 * idle: up to STEP_TURN stepped on two living idle marks (the footwork steps
 * the posed turn); beyond it the turn clip plays (crossfaded in and out) and
 * any turn left over is stepped. Never a snap.
 */
export function turnTo(at: V3, from: number, to: number, t0: number, o: { tempo: number; idle: string; phase: number; body?: Body; pivot?: boolean }): Block {
  const d = turnDelta(from, to)
  if (Math.abs(d) < 1e-4) return { marks: [], end: t0 }
  const stepped = (h0: number, start: number): Block => {
    const dd = turnDelta(h0, to)
    const T = stepTurnTime(dd, o.tempo)
    // The head starts first, within the existing scheduled turn duration.
    const lead = Math.min(0.1, T * 0.25)
    const first = posedMark(start, at, h0, liveClip(o.idle, o.phase, start))
    const a = { ...posedMark(start + lead, at, h0, liveClip(o.idle, o.phase, start + lead)), easeOut: 0.25 }
    const b = { ...posedMark(start + T, at, h0 + dd, liveClip(o.idle, o.phase, start + T)), easeIn: 0.25 }
    return { marks: [first, a, b], end: r6(start + T) }
  }
  const id = !o.pivot && Math.abs(d) > STEP_TURN ? turnClip(d) : undefined
  const clip = id ? mocapClip(id) : undefined
  if (!id || !clip) return stepped(from, t0)
  const m = o.body ? personDims(o.body.assetId, o.body.params).mocap : undefined
  const D = clip.duration
  const yaw = m ? clipYaw(m, id, 0, D) : Math.sign(d) * (Math.PI / 2)
  const start = t0 + XFADE
  const stop = start + D / o.tempo
  const facing = from + yaw
  const marks = [
    posedMark(t0, at, from, liveClip(o.idle, o.phase, t0)),
    posedMark(start, at, from, { id, at: 0 }),
    posedMark(stop, at, from, { id, at: r6(D) }),
    posedMark(stop + XFADE, at, facing, liveClip(o.idle, o.phase, stop + XFADE))
  ]
  if (Math.abs(turnDelta(facing, to)) < (2 * Math.PI) / 180) {
    marks[3]!.arriveHeading = facing + turnDelta(facing, to)
    return { marks, end: r6(stop + XFADE) }
  }
  const rest = stepped(facing, stop + XFADE)
  return { marks: [...marks, ...rest.marks.slice(1)], end: rest.end }
}

/** The seat top over a floor a seat spot gives a body, for its seated marks. */
export function seatTop(seat: SeatSpot, floorY: number, body: Body): number {
  return seatTopOver(seat, floorY, body.scale ?? 1)
}

/**
 * Sitting down on a seat prop at t0 (`heading` the way the seat faces): the
 * stand-to-sit over it, then the chair idle living on the performer's clock.
 * Ends on the first chair-idle mark.
 */
export function sitOn(seat: SeatSpot, t0: number, body: Body, o: { heading: number; phase: number; idle?: string; clip?: string }): Block {
  const run = motionRun('sit-down', body, { ...seat.position }, o.heading, t0, t0 + 30, false, [seat], undefined, o.clip)
  if (!run || run.length < 3) {
    // No chair clips: a sit on the floor where the seat is, held living.
    const floor = run ?? []
    return { marks: floor.map((mk) => ({ ...mk, id: '' })), end: floor.length ? floor[floor.length - 1]!.time : t0 }
  }
  const [a, b, c] = run as ActorMark[]
  const idle = o.idle && mocapClip(o.idle) ? o.idle : c!.clip!.id
  const sitIdle: ActorMark = { ...c!, id: '', clip: { ...liveClip(idle, o.phase, c!.time, c!.clip!.seat) } }
  const descent = [a!, b!].map((m) => ({ ...m, id: '', clip: m.clip?.id === 'standToSit2' ? boundHead(m.clip) : m.clip }))
  return { marks: [...descent, sitIdle], end: sitIdle.time }
}

/**
 * Rising from a seat prop at t0, where the performer sits (`at`, or over the
 * seat): from the chair idle into the sit-to-stand (its first frames on the
 * seat, so the hips never pop), ending standing on the idle, living.
 */
export function riseFrom(seat: SeatSpot, t0: number, body: Body, o: { heading: number; phase: number; idle: string; sitIdle?: string; at?: V3; clip?: string }): Block {
  const pos = o.at ?? { ...seat.position }
  const top = seatTop(seat, pos.y, body)
  const sitIdle = o.sitIdle ?? 'sitChair'
  const first = posedMark(t0, pos, o.heading, liveClip(sitIdle, o.phase, t0, top))
  const id = o.clip ?? 'sitToStand'
  const up = mocapClip(id) ? motionRun('stand-up', body, pos, o.heading, t0 + XFADE, t0 + XFADE + 30, false, [], undefined, id) : null
  if (!up || up.length < 2) {
    const stand = posedMark(t0 + 1, pos, o.heading, liveClip(o.idle, o.phase, t0 + 1))
    return { marks: [first, stand], end: stand.time }
  }
  const [a, b] = up as ActorMark[]
  const rise = [a!, b!].map((m) => ({ ...m, id: '', clip: { ...(id === 'sitToStand2' ? boundHead(m.clip!) : m.clip!), seat: top } }))
  const stand = posedMark(b!.time + XFADE, b!.position, o.heading, liveClip(o.idle, o.phase, b!.time + XFADE))
  return { marks: [first, ...rise, stand], end: stand.time }
}

/**
 * Join runs of marks into one track and number them `<prefix><n>`: a mark
 * landing where and when the one before it does is the same mark (it keeps
 * the earlier one's pose and takes the later one's ease out).
 */
export function numberMarks(marks: readonly ActorMark[], prefix: string): ActorMark[] {
  const out: ActorMark[] = []
  for (const mk of [...marks].sort((x, y) => x.time - y.time)) {
    const prev = out[out.length - 1]
    const same = prev && Math.abs(prev.time - mk.time) < 1e-6 && Math.hypot(prev.position.x - mk.position.x, prev.position.z - mk.position.z) < 1e-6
    if (prev && same) out[out.length - 1] = { ...prev, easeOut: mk.easeOut }
    else out.push({ ...mk })
  }
  return out.map((mk, i) => ({ ...mk, id: `${prefix}${i}` }))
}
