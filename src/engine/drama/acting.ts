// Fork addition (2026): the acting track at time t (posture, head beats; looks, gestures and reaches in later layers); see MODIFICATIONS.md.
/**
 * An acting track (`EntityTrack.acting`) evaluated at take time t: every
 * layer is a closed-form function of t, its own data and the other
 * performers' base poses at t (`ActingCtx.base`, the states before any
 * acting), so nothing accumulates and two performers acting on each other
 * never loop.
 *
 * PURE: no DOM / three.js / Electron.
 */

import { easedProgress, smoothstep } from '../easing'
import { mulberry32 } from './blocking'
import { EMOTIONS } from './emotions'
import { gripOf, reachPoint } from './holds'
import { poseEffectors, poseFrames, toWorld, type PersonDims } from '../skeleton'
import type { ActingTrack, ActState, EmotionId, EntityState, V3 } from '../types'

export interface LookStart {
  yaw: number
  pitch: number
  strength: number
}

export type LookMemo = WeakMap<object, LookStart>

/** What a performer's acting sees at t: itself and every performer's base state (before acting). */
export interface ActingCtx {
  self: EntityState
  dims: PersonDims
  base: Map<string, { state: EntityState; dims: PersonDims; scale?: number }>
  /** The performer's entity scale (default 1). */
  scale?: number
  /** Every other entity's state (props a hand reaches for), with its scale. */
  props?: Map<string, { state: EntityState; scale?: number }>
  stateAt?: (entityId: string, t: number) => EntityState | undefined
  lookStarts?: LookMemo
}

/** A posture preset's offsets (the ActState signs; shoulders raise, positive up). */
export interface Posture {
  spine: V3
  neck: V3
  head: V3
  shoulders: number
}

/** The posture of an emotion (its preset's, `emotions.ts`). */
export function postureOf(e: EmotionId): Posture {
  return (EMOTIONS[e] ?? EMOTIONS.neutral).posture
}

/** A posture span blends in over this after its start and out over this after its end (s): spans that abut crossfade. */
export const POSTURE_BLEND = 0.5

export const zeroAct = (): ActState => ({ spine: { x: 0, y: 0, z: 0 }, neck: { x: 0, y: 0, z: 0 }, head: { x: 0, y: 0, z: 0 }, shoulders: { L: 0, R: 0 } })

const addV = (a: V3, b: V3, w = 1): void => {
  a.x += b.x * w
  a.y += b.y * w
  a.z += b.z * w
}

/** A span's weight envelope: in over POSTURE_BLEND from `from`, out over it from `to`. */
function envelope(t: number, from: number, to: number): number {
  if (t < from || t > to + POSTURE_BLEND) return 0
  return smoothstep((t - from) / POSTURE_BLEND) * (1 - smoothstep((t - to) / POSTURE_BLEND))
}

/** The posture offsets at t (added into `out`); whether any span is on. */
function postureInto(track: ActingTrack, t: number, out: ActState): boolean {
  let on = false
  for (const s of track.posture ?? []) {
    const w = s.weight * envelope(t, s.from, s.to)
    if (w <= 0) continue
    on = true
    if (s.lean) out.lean = (out.lean ?? 0) + s.lean * w
    const p = postureOf(s.emotion)
    addV(out.spine, p.spine, w)
    addV(out.neck, p.neck, w)
    addV(out.head, p.head, w)
    out.shoulders.L += p.shoulders * w
    out.shoulders.R += p.shoulders * w
  }
  return on
}

/** A head beat's period (s) by speed. */
export const BEAT_PERIOD = { quick: 0.28, normal: 0.4, slow: 0.6 } as const

type Beat = NonNullable<ActingTrack['beats']>[number]

export function beatWindow(b: Beat) {
  const breath = b.kind === 'breath' || b.kind === 'sigh'
  const count = b.kind === 'tilt' || b.kind === 'emphasis' ? 1 : Math.max(1, Math.round(b.count))
  const duration = breath ? (b.inhale ?? 0.4) + (b.exhale ?? 0.4) : count * BEAT_PERIOD[b.speed] + 0.25
  return { from: breath ? b.t : b.t - 0.1, to: b.t + duration }
}

/** A head beat's parts at t: undefined outside it. */
export function beatAt(beat: Beat, t: number): Partial<Pick<ActState, 'spine' | 'neck' | 'head'>> & { shoulders?: number } | undefined {
  const span = beatWindow(beat)
  if (t < span.from || t > span.to) return undefined
  const u = t - beat.t
  const size = beat.size
  if (beat.kind === 'breath' || beat.kind === 'sigh') {
    const D = (beat.inhale ?? 0.4) + (beat.exhale ?? 0.4)
    if (u < 0 || u > D) return undefined
    const peak = beat.inhale ?? 0.4
    const s = Math.sin(Math.PI / 2 * (u <= peak ? u / peak : (D - u) / (D - peak))) * size * (beat.kind === 'breath' ? 1 : -1)
    return { spine: { x: -0.05 * s, y: 0, z: 0 }, shoulders: 0.04 * s }
  }
  const P = BEAT_PERIOD[beat.speed] ?? BEAT_PERIOD.normal
  const count = beat.kind === 'emphasis' || beat.kind === 'tilt' ? 1 : Math.max(1, Math.round(beat.count))
  const decay = Math.pow(0.84, Math.max(0, Math.min(count - 1, Math.floor(u / P))))
  const A = decay * size * (beat.kind === 'emphasis' ? 0.12 : 0.18)
  const run = count * P
  const SETTLE = 0.25
  const ANTIC = 0.1
  if (u < -ANTIC || u > run + SETTLE) return undefined
  let v: number
  if (beat.kind === 'tilt') v = u < 0 ? 0 : u <= run ? A * Math.sin((Math.PI * u) / run) : 0
  else if (u < 0) v = -0.15 * A * Math.sin((Math.PI * (u + ANTIC)) / ANTIC)
  else if (u <= run) v = beat.kind === 'shake' ? A * Math.sin((2 * Math.PI * u) / P) : A * Math.sin((Math.PI * u) / P) ** 2
  else {
    // A damped settle the other way.
    const s = (u - run) / SETTLE
    v = -0.1 * A * Math.sin(Math.PI * s) * (1 - s)
  }
  if (beat.kind === 'shake') return { neck: { x: 0, y: 0.2 * v, z: 0 }, head: { x: 0, y: 0.8 * v, z: 0 } }
  if (beat.kind === 'tilt') return { neck: { x: 0, y: 0, z: 0.3 * v }, head: { x: 0, y: 0, z: 0.7 * v } }
  return { neck: { x: 0.3 * v, y: 0, z: 0 }, head: { x: 0.7 * v, y: 0, z: 0 } }
}

/** The head beats at t (added into `out`); whether any is on. */
function beatsInto(track: ActingTrack, t: number, out: ActState): boolean {
  let on = false
  let focus = 0
  for (const l of track.looks ?? []) {
    const start = l.from + l.lag
    focus = Math.max(focus, smoothstep((t - start + 0.15) / 0.15) * (1 - smoothstep((t - start) / 0.6)))
  }
  for (const b of track.beats ?? []) {
    const r = beatAt(b, t)
    if (!r) continue
    on = true
    const settle = b.kind === 'nod' || b.kind === 'shake' || b.kind === 'tilt' ? 1 - 0.35 * focus : 1
    if (r.spine) addV(out.spine, r.spine)
    if (r.neck) addV(out.neck, r.neck, settle)
    if (r.head) addV(out.head, r.head, settle)
    if (r.shoulders) {
      out.shoulders.L += r.shoulders
      out.shoulders.R += r.shoulders
    }
  }
  return on
}

/* --------------------------------- look --------------------------------- */

/** The look's reach (rad): yaw and pitch past these turn the body instead (the director's job). */
export const LOOK_YAW = (70 * Math.PI) / 180
export const LOOK_PITCH = (35 * Math.PI) / 180
/** Past this yaw a target going round behind lets the head ease back to the front by 180° (it never whips across). */
const BEHIND = (130 * Math.PI) / 180
/** The turn's share on the chest (split over Spine1 / Spine2), the neck and the head. */
const SPREAD = { spine: 0.2, neck: 0.3, head: 0.5 }

type Look = NonNullable<ActingTrack['looks']>[number]

/** A clamped yaw: itself up to `limit`, held there to BEHIND (or 20° past the limit), then back to 0 at straight behind (continuous). */
function clampYaw(y: number, limit = LOOK_YAW): number {
  const a = Math.abs(y)
  const behind = Math.max(BEHIND, limit + (20 * Math.PI) / 180)
  if (a <= limit) return y
  if (a <= behind) return Math.sign(y) * limit
  return Math.sign(y) * limit * Math.max(0, (Math.PI - a) / (Math.PI - behind))
}

/** A person's head in the world, from its base state. */
function headOf(state: EntityState, dims: PersonDims, scale = 1): V3 {
  return toWorld(poseEffectors(dims, state.joints, state.clip).head, state.position, state.heading, scale)
}

/** The yaw (counter-clockwise) and pitch (down positive) from the performer's head to a world point, in its body frame, clamped (`twist` past the clamp). */
function lookAngles(ctx: ActingCtx, target: V3, twist = 0): { yaw: number; pitch: number; rawYaw: number } {
  const from = headOf(ctx.self, ctx.dims, ctx.scale)
  const dx = target.x - from.x
  const dz = target.z - from.z
  const h = ctx.self.heading
  // The direction in the body's frame (toWorld turned back).
  const lx = dx * Math.cos(h) - dz * Math.sin(h)
  const lz = dx * Math.sin(h) + dz * Math.cos(h)
  const yaw = Math.atan2(-lx, -lz)
  const pitch = -Math.atan2(target.y - from.y, Math.max(1e-6, Math.hypot(lx, lz)))
  return { yaw: clampYaw(yaw, LOOK_YAW + twist), pitch: Math.min(LOOK_PITCH, Math.max(-LOOK_PITCH, pitch)), rawYaw: yaw }
}

/** The chest, neck and head offsets of a look at `target` (world) at weight w: the clamped turn spread 20 / 30 / 50 %. */
export function lookAt(ctx: ActingCtx, target: V3, w: number): { spine: V3; neck: V3; head: V3 } {
  const { yaw, pitch } = lookAngles(ctx, target)
  const part = (k: number): V3 => ({ x: pitch * k * w, y: yaw * k * w, z: 0 })
  return { spine: part(SPREAD.spine), neck: part(SPREAD.neck), head: part(SPREAD.head) }
}

/** Where a look span aims at t: a point, or another person's head (its base pose at t); undefined when the person isn't there. */
function lookTarget(look: Look, ctx: ActingCtx, t?: number): V3 | undefined {
  if ('point' in look.target) return vec(look.target.point) ? look.target.point : undefined
  const b = ctx.base.get(look.target.entityId)
  if (b) return headOf(t === undefined ? b.state : ctx.stateAt?.(b.state.entityId, t) ?? b.state, b.dims, b.scale)
  const prop = ctx.props?.get(look.target.entityId)
  return prop && gripOf(t === undefined ? prop.state : ctx.stateAt?.(prop.state.entityId, t) ?? prop.state, prop.scale)
}

/** Seconds a look blends onto a new target, a small turn to a full one (a dart takes 2/3 of it), and back to the front after its span. */
const LOOK_IN: [number, number] = [0.3, 0.6]
const LOOK_DART = 2 / 3
/** Peak look speed (rad/s), with room under the final-pose gate for the clip and head beats. */
const TURN_PACE = (160 * Math.PI) / 180
const TURN_RAMP = 0.08
const RELEASE_PACE = (132 * Math.PI) / 180
const LOOK_OUT = 0.6

/** A look span's glance-aways (seeded): every 3–6 s in a span over 3 s, each 0.6–1.0 s, 25–40° off to the far side (or 20° down when averting). */
function glanceAt(track: ActingTrack, i: number, look: Look, t: number): { yaw: number; pitch: number } {
  const start = look.from + look.lag
  if (look.to - start <= 3) return { yaw: 0, pitch: 0 }
  // Seeded by the span's own shape (not its index or its times), so a shot's slice of the track glances as the whole does.
  void i
  const rng = mulberry32((track.seed * 7919 + Math.round((look.to - look.from) * 1000) * 104729 + Math.round(look.lag * 1000) + 17) >>> 0)
  const dart = look.style === 'dart'
  let at = start + (dart ? 1.5 + rng() * 1.5 : 3 + rng() * 3)
  while (at < look.to - 1) {
    const len = dart ? 0.4 + rng() * 0.3 : 0.6 + rng() * 0.4
    const size = ((25 + rng() * 15) * Math.PI) / 180
    const side = rng() < 0.5 ? -1 : 1
    if (t >= at && t <= at + len) {
      const e = Math.sin((Math.PI * (t - at)) / len) ** 2
      return look.style === 'avert' ? { yaw: 0, pitch: ((20 * Math.PI) / 180) * e } : { yaw: side * size * e, pitch: 0 }
    }
    at += len + (dart ? 1.5 + rng() * 1.5 : 3 + rng() * 3)
  }
  return { yaw: 0, pitch: 0 }
}

/**
 * The looks at t (added into `out`): each span in time order takes over
 * from the look before it as it blends in from `from + lag`. Both the
 * onset and release allow enough time for the angle being turned, so a
 * look stays continuous and returns to the front after the last span.
 */
function unfocusedHead(track: ActingTrack, t: number, ctx: ActingCtx, self: EntityState) {
  const act = zeroAct()
  postureInto(track, t, act)
  beatsInto(track, t, act)
  const layers = gestureLayers(track, t)
  act.gesture = layers.at(-1)
  if (layers.length > 1) act.layers = layers
  const clip = ctx.dims.mocap && self.clip ? { ...self.clip, act } : self.clip
  return poseFrames(ctx.dims, self.joints, clip).head.r
}

function looksInto(track: ActingTrack, t: number, ctx: ActingCtx | undefined, out: ActState): boolean {
  const looks = track.looks ?? []
  if (!ctx || looks.length === 0) return false
  const order = looks.map((l, i) => ({ l, i })).sort((a, b) => a.l.from + a.l.lag - (b.l.from + b.l.lag))
  const starts = ctx.lookStarts ?? new WeakMap<object, LookStart>()
  const head = unfocusedHead(track, t, ctx, ctx.self)
  const baseYaw = Math.atan2(head[2]!, head[8]!)
  const basePitch = Math.atan2(head[5]!, Math.hypot(head[2]!, head[8]!))
  let strength = 0
  let yaw = 0
  let pitch = 0
  let on = false
  for (const [index, { l, i }] of order.entries()) {
    const s = l.from + l.lag
    const tail = Math.max(LOOK_OUT, Math.hypot(LOOK_YAW + Math.max(0, l.twist ?? 0) + Math.abs(baseYaw), LOOK_PITCH + Math.abs(basePitch)) / RELEASE_PACE)
    if (t < s || t > l.to + tail) continue
    const target = lookTarget(l, ctx)
    if (!target) continue
    const twist = Math.max(0, l.twist ?? 0)
    const a = lookAngles(ctx, target, twist)
    const initialSelf = ctx.stateAt?.(ctx.self.entityId, s)
    const initialCtx = initialSelf ? { ...ctx, self: initialSelf } : ctx
    let anchor = starts.get(l)
    if (!anchor) {
      const previous = zeroAct()
      const base = new Map([...ctx.base].map(([id, b]) => [id, { ...b, state: ctx.stateAt?.(id, s) ?? b.state }]))
      const props = ctx.props && new Map([...ctx.props].map(([id, p]) => [id, { ...p, state: ctx.stateAt?.(id, s) ?? p.state }]))
      if (index) looksInto({ ...track, looks: order.slice(0, index).map(v => v.l) }, s, { ...initialCtx, base, props, lookStarts: starts }, previous)
      anchor = { yaw: previous.spine.y + previous.neck.y + previous.head.y, pitch: previous.spine.x + previous.neck.x + previous.head.x, strength: previous.gaze?.weight ?? 0 }
      starts.set(l, anchor)
    }
    const initial = lookAngles(initialCtx, lookTarget(l, initialCtx, s) ?? target, twist)
    const endHeading = ctx.stateAt?.(ctx.self.entityId, l.to)?.heading ?? ctx.self.heading
    const rootTurn = initialSelf ? Math.atan2(Math.sin(endHeading - initialSelf.heading), Math.cos(endHeading - initialSelf.heading)) : 0
    const turning = Math.abs(rootTurn) > 0.01
    const ih = initialSelf ? unfocusedHead(track, s, ctx, initialSelf) : head
    const iy = Math.atan2(ih[2]!, ih[8]!)
    const ip = Math.atan2(ih[5]!, Math.hypot(ih[2]!, ih[8]!))
    // Corrective gaze also removes the clip's head tilt. Budget that motion,
    // then ramp to a bounded speed over a few export frames.
    const by = l.priority ? baseYaw * (1 - strength * 0.9) : 0
    const bp = l.priority ? basePitch * (1 - strength * 0.9) : 0
    // Anchor the duration to the cue's initial body/target poses. Recomputing
    // it from a turning root makes the same head turn accelerate midway.
    const turn = Math.hypot((turning ? initial.rawYaw : initial.yaw) - anchor.yaw - (l.priority ? iy * (1 - anchor.strength * 0.9) : 0), initial.pitch - anchor.pitch - (l.priority ? ip * (1 - anchor.strength * 0.9) : 0))
    const pace = TURN_PACE - Math.min(1, Math.abs(ip)) * (20 * Math.PI / 180)
    const blend = Math.max((LOOK_IN[0] + (LOOK_IN[1] - LOOK_IN[0]) * Math.min(1, turn / LOOK_YAW)) * (l.style === 'dart' ? LOOK_DART : 1), turn / pace + TURN_RAMP)
    const release = Math.max(LOOK_OUT, Math.hypot(a.yaw - by, a.pitch - bp) / RELEASE_PACE)
    if (t > l.to + release) continue
    const up = easedProgress((t - s) / blend, TURN_RAMP / blend, TURN_RAMP / blend)
    const down = 1 - easedProgress((t - l.to) / release, 0.2, 0.2)
    const o = up * down
    if (o <= 0) continue
    const g = glanceAt(track, i, l, t)
    const ty = turning ? a.rawYaw + g.yaw : clampYaw(a.yaw + g.yaw, LOOK_YAW + twist)
    const tp = Math.min(LOOK_PITCH, Math.max(-LOOK_PITCH, a.pitch + g.pitch))
    // The previous focus is frozen at the new cue during onset. Its own
    // release must not accelerate a second turn underneath this one.
    yaw = (anchor.yaw + (ty - anchor.yaw) * up) * down + yaw * (1 - down)
    pitch = (anchor.pitch + (tp - anchor.pitch) * up) * down + pitch * (1 - down)
    strength = (anchor.strength + ((l.priority ? 1 : 0) - anchor.strength) * up) * down + strength * (1 - down)
    if (turning && initialSelf) {
      const moved = Math.atan2(Math.sin(ctx.self.heading - initialSelf.heading), Math.cos(ctx.self.heading - initialSelf.heading))
      // Ease the gaze in world space while the root catches up. Clamping
      // before this blend would add the root and head's peak turn rates.
      yaw = clampYaw(yaw - moved * (1 - up) * down, LOOK_YAW + twist)
    }
    on = true
  }
  if (!on) return false
  // Up to the clamp spread over chest, neck and head; a twist past it all on the chest.
  const base = Math.max(-LOOK_YAW, Math.min(LOOK_YAW, yaw))
  if (strength) out.gaze = { yaw: yaw + out.head.y, pitch: pitch + out.head.x, weight: strength }
  addV(out.spine, { x: pitch * SPREAD.spine, y: base * SPREAD.spine + (yaw - base), z: 0 })
  addV(out.neck, { x: pitch * SPREAD.neck, y: base * SPREAD.neck, z: 0 })
  addV(out.head, { x: pitch * SPREAD.head, y: base * SPREAD.head, z: 0 })
  return true
}

/* ------------------------------- gestures ------------------------------- */

/** A gesture fades in and out over this inside its span (s): long enough that a raised arm comes down at under 8 cm a frame. */
export const GESTURE_FADE = 0.6

function gestureLayers(track: ActingTrack, t: number): NonNullable<ActState['gesture']>[] {
  const active = (track.gestures ?? []).filter((g) => t > g.from && t < g.to)
  active.sort((a, b) => Number(!!b.automatic) - Number(!!a.automatic) || a.from - b.from)
  return active.map((g) => {
    const fade = Math.min(GESTURE_FADE, (g.to - g.from) / 2)
    const w = g.weight * smoothstep((t - g.from) / fade) * smoothstep((g.to - t) / fade)
    return { id: g.id, t: g.at + (t - g.from) * (g.rate ?? 1), ...(g.relative ? { relative: true } : {}), ...(g.keepHead ? { keepHead: true } : {}), ...(g.mirror ? { mirror: true } : {}), ...(g.hand ? { hand: g.hand } : {}), w, mask: g.mask }
  })
}

export function gestureAt(track: ActingTrack, t: number): ActState['gesture'] {
  return gestureLayers(track, t).at(-1)
}

/* -------------------------------- reaches ------------------------------- */

/** The elbow leads a reaching hand by this (s). */
export const ELBOW_LEAD = 0.06

/** A reach span's weight at t: up over `in` from `from`, down over `out` to `to`. */
export function reachWeight(r: NonNullable<ActingTrack['reaches']>[number], t: number): number {
  if (t < r.from || t > r.to) return 0
  const up = r.in > 0 ? smoothstep((t - r.from) / r.in) : 1
  const down = r.out > 0 ? 1 - smoothstep((t - (r.to - r.out)) / r.out) : 1
  return up * down
}

/** Where a reach lands (world): a point on a person's base pose, or a prop's grip. */
function reachTarget(r: NonNullable<ActingTrack['reaches']>[number], ctx: ActingCtx): V3 | undefined {
  if (r.grip) return r.grip
  const who = ctx.base.get(r.target.entityId)
  if (who) return reachPoint(who.state, who.dims, r.target.point, who.scale)
  const prop = ctx.props?.get(r.target.entityId)
  return prop ? gripOf(prop.state, prop.scale) : undefined
}

/** A world point in the performer's own frame (entity-local metres, `toWorld` turned back). */
function toLocal(ctx: ActingCtx, p: V3): V3 {
  const s = ctx.scale ?? 1
  const h = ctx.self.heading
  const dx = p.x - ctx.self.position.x
  const dz = p.z - ctx.self.position.z
  return { x: (dx * Math.cos(h) - dz * Math.sin(h)) / s, y: (p.y - ctx.self.position.y) / s, z: (dx * Math.sin(h) + dz * Math.cos(h)) / s }
}

/**
 * The reaching hands at t (into `out`): per hand the span weighing most (the
 * later one on a tie, so the next reach's elbow lead never cuts the one
 * still easing out), its target entity-local, the elbow's weight ahead.
 */
export function reachesInto(track: ActingTrack, t: number, ctx: ActingCtx | undefined, out: ActState): boolean {
  if (!ctx || !track.reaches?.length) return false
  const best: Partial<Record<'L' | 'R', { from: number; v: { target: V3; w: number; we: number } }>> = {}
  for (const r of track.reaches) {
    const w = reachWeight(r, t)
    const we = Math.max(w, reachWeight(r, t + ELBOW_LEAD))
    if (w <= 0 && we <= 0) continue
    const prev = best[r.hand]
    if (prev && (prev.v.w > w || (prev.v.w === w && prev.from > r.from))) continue
    const target = reachTarget(r, ctx)
    if (!target) continue
    best[r.hand] = { from: r.from, v: { target: toLocal(ctx, target), w, we } }
  }
  const reach: NonNullable<ActState['reach']> = {}
  if (best.L) reach.L = best.L.v
  if (best.R) reach.R = best.R.v
  if (!reach.L && !reach.R) return false
  out.reach = reach
  return true
}

/** Fork (collide/): the arms' settled swings at t, linear between a run's frames. */
export function swingsInto(track: ActingTrack, t: number, out: ActState): boolean {
  let on = false
  for (const r of track.swings ?? []) {
    const n = r.angles.length
    const k = (t - r.from) / r.step
    if (!(n > 0 && k >= 0 && k <= n - 1)) continue
    const i = Math.min(Math.floor(k), Math.max(0, n - 2))
    const a = n === 1 ? r.angles[0]! : r.angles[i]! + (r.angles[i + 1]! - r.angles[i]!) * (k - i)
    if (a === 0) continue
    ;(out.swing ??= {})[r.hand] = a
    on = true
  }
  return on
}

/** Fork (collide/): the table top a seated performer's forearms rest on at t, in its own frame, and the planned way out per arm (how far round the edge, on a flip). */
export function restsInto(track: ActingTrack, t: number, ctx: ActingCtx | undefined, out: ActState): boolean {
  if (!ctx || !track.rests?.length) return false
  const r = track.rests.find((x) => t >= x.from && t <= x.to)
  if (!r) return false
  const s = ctx.scale ?? 1
  const y = ctx.self.position.y
  out.rest = {
    top: (r.top - y) / s,
    bottom: (r.bottom - y) / s,
    area: r.area.map((p) => {
      const l = toLocal(ctx, { x: p.x, y, z: p.z })
      return { x: l.x, z: l.z }
    })
  }
  for (const w of track.restWays ?? []) {
    if (t < w.from || t > w.to) continue
    ;(out.rest.over ??= {})[w.hand] = w.over
    if (w.flip) (out.rest.round ??= {})[w.hand] = w.to > w.from ? (t - w.from) / (w.to - w.from) : 1
    else if (out.rest.round) delete out.rest.round[w.hand]
  }
  return true
}

/** A performer's acting at take time t, or undefined when no layer is on. */
export function actingAt(track: ActingTrack, t: number, ctx: ActingCtx | undefined): ActState | undefined {
  const out = zeroAct()
  const layers = gestureLayers(track, t)
  const gesture = layers.at(-1)
  if (layers.length > 1) out.layers = layers
  if (gesture) out.gesture = gesture
  const on = [postureInto(track, t, out), beatsInto(track, t, out), looksInto(track, t, ctx, out), !!gesture, reachesInto(track, t, ctx, out), restsInto(track, t, ctx, out), swingsInto(track, t, out)].some(Boolean)
  return on ? out : undefined
}

/* -------------------------------- schema -------------------------------- */

const EMOTION_IDS: ReadonlySet<string> = new Set(['neutral', 'calm', 'tender', 'happy', 'excited', 'weary', 'sad', 'anxious', 'surprised', 'frustrated', 'angry', 'defiant'])
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const vec = (v: unknown): boolean => obj(v) && num(v.x) && num(v.y) && num(v.z)

const VALID: { [K in keyof Omit<ActingTrack, 'seed'>]-?: (e: Record<string, unknown>) => boolean } = {
  posture: (e) => num(e.from) && num(e.to) && EMOTION_IDS.has(e.emotion as string) && num(e.weight) && (e.lean === undefined || num(e.lean)),
  gestures: (e) => str(e.id) && num(e.at) && num(e.from) && num(e.to) && num(e.weight) && ['upper', 'arms', 'head'].includes(e.mask as string) && (e.rate === undefined || num(e.rate) && e.rate > 0) && (e.keepHead === undefined || typeof e.keepHead === 'boolean') && (e.relative === undefined || typeof e.relative === 'boolean') && (e.mirror === undefined || typeof e.mirror === 'boolean'),
  beats: (e) => num(e.t) && ['nod', 'shake', 'tilt', 'emphasis', 'breath', 'sigh'].includes(e.kind as string) && num(e.count) && ['quick', 'normal', 'slow'].includes(e.speed as string) && num(e.size),
  looks: (e) => num(e.from) && num(e.to) && num(e.lag) && (e.priority === undefined || num(e.priority)) && obj(e.target) && ((str(e.target.entityId) && !Object.hasOwn(e.target, 'point')) || (vec(e.target.point) && !Object.hasOwn(e.target, 'entityId'))) && (e.style === undefined || ['hold', 'avert', 'dart'].includes(e.style as string)) && (e.twist === undefined || num(e.twist)),
  reaches: (e) => num(e.from) && num(e.to) && (e.hand === 'L' || e.hand === 'R') && num(e.in) && num(e.out) && obj(e.target) && str(e.target.entityId) && (e.grip === undefined || vec(e.grip)) && ['shoulderL', 'shoulderR', 'handL', 'handR', 'back', 'grip', 'mouth'].includes(e.target.point as string),
  rests: (e) => num(e.from) && num(e.to) && num(e.top) && num(e.bottom) && Array.isArray(e.area) && e.area.length >= 3 && e.area.every((p) => obj(p) && num(p.x) && num(p.z)),
  restWays: (e) => (e.hand === 'L' || e.hand === 'R') && num(e.from) && num(e.to) && typeof e.over === 'boolean' && (e.flip === undefined || e.flip === true),
  swings: (e) => (e.hand === 'L' || e.hand === 'R') && num(e.from) && num(e.step) && e.step > 0 && Array.isArray(e.angles) && e.angles.every(num)
}

/** Drop a loaded document's malformed acting (a track's whole field when it isn't one, else each malformed entry); never throws. */
export function sanitizeActing(scene: { blocking?: unknown }): void {
  const takes = Array.isArray(scene.blocking) ? scene.blocking : []
  for (const take of takes) {
    const tracks = obj(take) && Array.isArray(take.tracks) ? take.tracks : []
    for (const tr of tracks) {
      if (!obj(tr) || tr.acting === undefined) continue
      const a = tr.acting
      if (!obj(a) || !num(a.seed)) {
        delete tr.acting
        continue
      }
      for (const key of Object.keys(VALID) as (keyof typeof VALID)[]) {
        if (a[key] === undefined) continue
        a[key] = Array.isArray(a[key]) ? (a[key] as unknown[]).filter((e) => obj(e) && VALID[key](e)) : []
      }
    }
  }
}
