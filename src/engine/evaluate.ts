// Modified in this fork (2026): live shot marks (shot-track.ts) solved from the lens asked for, lockFacing actor marks, held weapons, posed moves stay on the floor (floor.ts), root angles on the shortest arc, mocap clip marks (mocap/clip-marks.ts), the speed on a mark's arrival, bot footwork windows (the legs handed to clipStateAt), a tracked person aimed at its posed body when low (track-aim.ts), a leg into a posed move on the gait it departs with, a bot's foot phase (mocap/loop-phase.ts), a bot's speed as its first leg sets off, the entity states alone (evaluateEntities), speed warnings that know what a vehicle can do, legs bent by mark handles, glide warnings (drama/glide.ts), acting tracks (drama/apply.ts), props in a hand (drama/holds.ts), leg paths and plant-lock samples kept while what they read is unchanged; see MODIFICATIONS.md.
/**
 * The heart of Blockout: state(t).
 *
 * ShotEvaluator compiles a (scene, shot) pair into precomputed travel legs
 * and answers "where is everything at time t?" as a PURE function — no wall
 * clock, no incremental state. Playback, video export, stills, and glTF
 * baking all call the same evaluator, which is what makes exports
 * deterministic across machines.
 */

import { assetSpec, entityHeight } from './assets'
import { ASPECT_RATIOS, verticalFov } from './camera'
import { crossesLine } from './line-crossing'
import { easedProgress, lerp, lerpAngle, smoothstep } from './easing'
import { bodyLowY, posedMoveY } from './floor'
import { clipPosition, clipStateAt } from './mocap/clip-marks'
import { loopPhaseAt } from './mocap/loop-phase'
import { GAITS, checkSpeed, type SpeedVerdict } from './gaits'
import { Path, headingOf } from './path'
import { RIGS, RigNoise } from './rigs'
import { HALF_WINDOW, RIG_TOP_SPEED, cameraMessage, topSpeedIssue, vehicleIssues, vehicleLimits, vehicleMessage } from './vehicle-speed'
import { solveShot, type ShotSpec, type ShotSubject, type SolvedShot } from './shot'
import { evaluateShotTrack, shotTrackSegment } from './shot-track'
import { applyHolds } from './weapons'
import { trackAim } from './track-aim'
import { glideWarnings, type GlideWarning } from './drama/glide'
import { finalSampler, type FinalPose } from './mocap/final-pose'
import { animationInput, botInput } from './mocap/inputs'
import { mocapClipVersion } from './mocap/clip'
import { mocapVersion } from './mocap/registry'
import { seatSpots, seatUnder, seatTopOver } from './mocap/library-clips'
import { applyActing, gazeContext } from './drama/apply'
import type { LookMemo } from './drama/acting'
import { applyDramaHolds } from './drama/holds'
import { planRouteHeading } from './drama/heading'
import { walkClipAt } from './drama/walk-clips'
import type {
  ActorMark,
  BlockingTake,
  CameraMark,
  CameraState,
  Entity,
  EntityState,
  EntityTrack,
  GaitId,
  MarkBase,
  Scene,
  Shot,
  ShotState,
  V3
} from './types'

/**
 * Interpolate two joint-offset maps (missing keys read as 0). Returns
 * undefined when both sides are empty so unposed actors stay allocation-free.
 */
function lerpJoints(
  from: Record<string, number> | undefined,
  to: Record<string, number> | undefined,
  u: number
): Record<string, number> | undefined {
  if (!from && !to) return undefined
  const out: Record<string, number> = {}
  const keys = new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])
  for (const key of keys) {
    // Fork: the root channels (rootX / rootY / rootZ) are angles of the whole
    // body and take the shortest arc, so a full roll never spins back.
    if (ROOT_CHANNELS.has(key)) out[key] = lerpAngle(from?.[key] ?? 0, to?.[key] ?? 0, u)
    else out[key] = (from?.[key] ?? 0) + ((to?.[key] ?? 0) - (from?.[key] ?? 0)) * u
  }
  return out
}

const ROOT_CHANNELS = new Set(['rootX', 'rootY', 'rootZ'])

/** A leg's parts the gait rules read. */
type GaitLeg = { from: ActorMark; to: ActorMark; departTime: number; arriveTime: number; path: { length: number } }

/**
 * The gait of a leg toward a mark that doesn't travel: upstream walks there.
 * Fork (set-routines): a leg into a posed move (a motion's first pose, a bot's
 * clip) keeps the travelling gait it departs with while its pace isn't too
 * slow for it (`checkSpeed`), so a chase runs into its fall or tackle instead
 * of walking at a run's speed.
 */
function legGait(leg: GaitLeg): GaitId {
  const g = leg.from.gait
  if (!leg.to.posedMove || !GAITS[g].travels) return 'walk'
  const v = leg.path.length / Math.max(1e-6, leg.arriveTime - leg.departTime)
  const verdict = checkSpeed(g, v)
  return verdict.ok || verdict.kind !== 'tooSlow' ? g : 'walk'
}

/** The gait a leg plays (the rule trackStates applies to a state's gait): a locked leg (lockFacing, a posed move) its destination's, a travel leg its destination's travelling gait, else `legGait`. */
function legPlays(leg: GaitLeg): GaitId {
  const posed = !!(leg.from.posedMove && leg.to.posedMove)
  const locked = (leg.to.lockFacing || posed) && (leg.from.arriveHeading !== undefined || leg.to.arriveHeading !== undefined)
  return locked || GAITS[leg.to.gait].travels ? leg.to.gait : legGait(leg)
}

interface Leg<M extends MarkBase> {
  from: M
  to: M
  departTime: number
  arriveTime: number
  path: Path
  /** Cumulative travel distance at the start of this leg. */
  distanceBefore: number
}

/** Fork (bot-slides): a leg's speed as it sets off (evaluateTrack's finite difference, from u = 0). */
function departSpeed(leg: Leg<ActorMark>): number {
  const du = 0.001
  return (easedProgress(du, leg.from.easeOut, leg.to.easeIn) * leg.path.length) / (du * (leg.arriveTime - leg.departTime))
}

/**
 * Fork (speed): a leg's path, kept with its destination mark. An edit leaves the other marks the same objects
 * (share.ts), so only the legs it bent are sampled again. The numbers that shape a path are compared, so a mark
 * changed in place (a solver's own working copy) gets a new one.
 */
const LEG_PATHS = new WeakMap<MarkBase, { shape: (number | undefined)[]; path: Path }>()

function legPath(from: MarkBase, to: MarkBase): Path {
  const shape: (number | undefined)[] = [from.position.x, from.position.y, from.position.z, to.position.x, to.position.y, to.position.z]
  for (const h of [from.handle, to.handle]) shape.push(h?.x, h?.y, h?.z)
  for (const v of to.via ?? []) shape.push(v.x, v.y, v.z)
  const known = LEG_PATHS.get(to)
  if (known && known.shape.length === shape.length && known.shape.every((v, i) => Object.is(v, shape[i]))) return known.path
  // The path keeps its own copies of the points: a mark moved in place must not reach into it.
  const copy = (v: V3): V3 => ({ x: v.x, y: v.y, z: v.z })
  const path = new Path([copy(from.position), ...(to.via ?? []).map(copy), copy(to.position)], undefined, { out: from.handle, in: to.handle })
  LEG_PATHS.set(to, { shape, path })
  return path
}

function buildLegs<M extends MarkBase>(marks: M[]): Leg<M>[] {
  const sorted = [...marks].sort((a, b) => a.time - b.time)
  const legs: Leg<M>[] = []
  let distanceBefore = 0
  for (let i = 0; i < sorted.length - 1; i++) {
    const from = sorted[i]!
    const to = sorted[i + 1]!
    // A hold reaching past the next mark's arrival would leave a 1ms
    // teleport; truncate the hold so there is always a real travel window.
    const departTime = Math.min(from.time + from.hold, Math.max(from.time, to.time - 0.1))
    const arriveTime = Math.max(to.time, departTime + 0.001)
    const path = legPath(from, to)
    legs.push({ from, to, departTime, arriveTime, path, distanceBefore })
    distanceBefore += path.length
  }
  return legs
}

/** Evaluate a mark track at time t: position, heading, progress info. */
function evaluateTrack<M extends MarkBase>(
  marks: M[],
  legs: Leg<M>[],
  t: number
): {
  position: V3
  travelHeading: number | null
  distanceTravelled: number
  speed: number
  leg: Leg<M> | null
  /** Mark we are at / most recently arrived at (null while travelling). */
  atMark: M | null
  legProgress: number
} {
  // Fork (speed): the legs are in time order already.
  const first = legs[0]?.from ?? [...marks].sort((a, b) => a.time - b.time)[0]!
  // Only handle "before the first mark" here — holding AT a mark is the
  // legs loop's job, which respects the truncated departure time (a hold
  // reaching past the next mark's arrival is shortened, not honored).
  if (legs.length === 0 || t <= first.time) {
    return {
      position: first.position,
      travelHeading: null,
      distanceTravelled: 0,
      speed: 0,
      leg: null,
      atMark: first,
      legProgress: 0
    }
  }
  for (const leg of legs) {
    if (t < leg.departTime) {
      // Holding at leg.from
      return {
        position: leg.from.position,
        travelHeading: null,
        distanceTravelled: leg.distanceBefore,
        speed: 0,
        leg: null,
        atMark: leg.from,
        legProgress: 0
      }
    }
    if (t <= leg.arriveTime) {
      const u = (t - leg.departTime) / (leg.arriveTime - leg.departTime)
      const progress = easedProgress(u, leg.from.easeOut, leg.to.easeIn)
      const d = progress * leg.path.length
      // Finite-difference instantaneous speed (pure in t).
      const du = 0.001
      // Fork (qa-fixes): on the arrival instant the difference looks back, so a frame landing on a mark keeps the leg's speed (it read 0, and a bot stood for that frame).
      const u2 = Math.min(1, u + du)
      const u1 = u2 < u + du ? u2 - du : u
      const p2 = easedProgress(u2, leg.from.easeOut, leg.to.easeIn)
      const p1 = u1 === u ? progress : easedProgress(u1, leg.from.easeOut, leg.to.easeIn)
      const speed =
        ((p2 - p1) * leg.path.length) / (du * (leg.arriveTime - leg.departTime))
      return {
        position: leg.path.pointAt(d),
        travelHeading: leg.path.length > 0.001 ? leg.path.headingAt(d) : null,
        distanceTravelled: leg.distanceBefore + d,
        speed,
        leg,
        atMark: null,
        legProgress: u
      }
    }
  }
  const last = legs[legs.length - 1]!
  return {
    position: last.to.position,
    travelHeading: null,
    distanceTravelled: last.distanceBefore + last.path.length,
    speed: 0,
    leg: null,
    atMark: last.to,
    legProgress: 1
  }
}

export interface SpeedWarning {
  entityId: string | 'camera'
  entityName: string
  fromMarkId: string
  toMarkId: string
  legIndex: number
  verdict: Exclude<SpeedVerdict, { ok: true }>
  gait: GaitId
  /** Fork (street-kit): the warning in words, for a vehicle's or a follow camera's (vehicle-speed.ts); people keep the verdict's suggestion. */
  message?: string
}

// Compile once for solve-time moving targets and full-run pace checks.
export function actorTrajectory(marks: ActorMark[]) {
  const legs = buildLegs(marks)
  return (t: number) => evaluateTrack(marks, legs, t)
}

/** Fork (speed): a bot's plant-lock memos and what they were worked out from, by its track (`ShotEvaluator.plantMemo`). */
const PLANT_MEMOS = new WeakMap<EntityTrack, { reads: unknown[]; memos: Map<string, object> }>()

export class ShotEvaluator {
  readonly scene: Scene
  readonly shot: Shot
  private cameraLegs: Leg<CameraMark>[]
  private entityLegs = new Map<string, { entity: Entity; marks: ActorMark[]; legs: Leg<ActorMark>[]; drama: boolean }>()
  private rigNoise: RigNoise
  private staticEntities: Entity[] = []

  /** Fork (natural-motion): the shot's take (its acting tracks). */
  private readonly take: BlockingTake | undefined

  /** Fork (qa-fixes): false leaves a bot's feet to its clips (no footwork windows, mocap/footwork.ts): the fight solve's own checks. */
  private readonly footwork: boolean

  /** Fork (speed): the scene and shot are the store's own, so never change in place: a bot's samples may outlive this evaluator (`plantMemo`). */
  private readonly committed: boolean

  constructor(scene: Scene, shot: Shot, opts: { footwork?: boolean; committed?: boolean } = {}) {
    this.scene = scene
    this.shot = shot
    this.footwork = opts.footwork ?? true
    this.committed = opts.committed ?? false
    this.cameraLegs = shot.camera.marks.length >= 2 ? buildLegs(shot.camera.marks) : []
    this.rigNoise = new RigNoise(shot.camera.rig, shot.camera.seed)

    const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
    this.take = take
    const tracked = new Set<string>()
    if (take) {
      for (const track of take.tracks) {
        const entity = scene.entities.find((e) => e.id === track.entityId)
        if (!entity || track.marks.length === 0) continue
        tracked.add(entity.id)
        this.entityLegs.set(entity.id, {
          entity,
          marks: track.marks,
          legs: track.marks.length >= 2 ? buildLegs(track.marks) : [],
          drama: take.performanceStart !== undefined && (!!track.acting || track.marks.some((m) => !!m.walkClips))
        })
        const sorted = [...track.marks].sort((a, b) => a.time - b.time)
        this.trackFirstTime.set(entity.id, sorted[0]!.time)
        // Boarding marks: on arrival, the entity rides the target entity.
        for (const mark of sorted) {
          if (mark.attachTo) {
            this.boardMarks.set(entity.id, [...(this.boardMarks.get(entity.id) ?? []), mark])
          }
        }
      }
    }
    this.staticEntities = scene.entities.filter((e) => !tracked.has(e.id) && (!e.dramaOwner || take?.dramaEntities?.includes(e.id)))
  }

  /** First mark time per tracked entity (marriage applies before this). */
  private trackFirstTime = new Map<string, number>()
  /** Boarding marks per entity, in time order. */
  private boardMarks = new Map<string, import('./types').ActorMark[]>()
  /** Cached boarding offsets, keyed by mark id (pure per document). */
  private boardOffsets = new Map<string, { x: number; y: number; z: number; rotY: number }>()

  /** Position + heading of one entity at time t (for boarding offsets). */
  private poseOf(entityId: string, t: number): { position: V3; heading: number } {
    const trackInfo = this.entityLegs.get(entityId)
    if (trackInfo) {
      const r = evaluateTrack(trackInfo.marks, trackInfo.legs, t)
      const heading =
        r.travelHeading ??
        r.atMark?.arriveHeading ??
        this.lastTravelHeading(trackInfo.legs, t) ??
        trackInfo.entity.transform.rotationY
      return { position: r.position, heading }
    }
    const entity = this.scene.entities.find((e) => e.id === entityId)
    return entity
      ? { position: entity.transform.position, heading: entity.transform.rotationY }
      : { position: { x: 0, y: 0, z: 0 }, heading: 0 }
  }

  /**
   * Boarding: after arriving at a mark with attachTo, the entity follows the
   * target vehicle at the offset captured at boarding time — walk to the bus
   * door at mark 3, then ride the bus wherever it goes.
   */
  private resolveBoardings(entities: EntityState[], time: number): void {
    if (this.boardMarks.size === 0) return
    const byId = new Map(entities.map((e) => [e.entityId, e]))
    for (const [entityId, marks] of this.boardMarks) {
      // Latest boarding already reached at this time wins.
      let active: import('./types').ActorMark | null = null
      for (const m of marks) if (time >= m.time) active = m
      if (!active?.attachTo) continue
      const rider = byId.get(entityId)
      const vehicle = byId.get(active.attachTo)
      if (!rider || !vehicle) continue

      let offset = this.boardOffsets.get(active.id)
      if (!offset) {
        const vAtBoard = this.poseOf(active.attachTo, active.time)
        const dx = active.position.x - vAtBoard.position.x
        const dz = active.position.z - vAtBoard.position.z
        const cos = Math.cos(vAtBoard.heading)
        const sin = Math.sin(vAtBoard.heading)
        offset = {
          x: dx * cos - dz * sin,
          y: active.position.y - vAtBoard.position.y,
          z: dx * sin + dz * cos,
          rotY: active.arriveHeading !== undefined ? active.arriveHeading - vAtBoard.heading : 0
        }
        this.boardOffsets.set(active.id, offset)
      }

      const cos = Math.cos(vehicle.heading)
      const sin = Math.sin(vehicle.heading)
      rider.position = {
        x: vehicle.position.x + offset.x * cos + offset.z * sin,
        y: vehicle.position.y + offset.y,
        z: vehicle.position.z - offset.x * sin + offset.z * cos
      }
      rider.heading = vehicle.heading + offset.rotY
      rider.gait = 'stand'
      rider.speed = vehicle.speed
      rider.distanceTravelled = vehicle.distanceTravelled
      if (active.joints) rider.joints = { ...active.joints }
    }
  }

  evaluate(t: number): ShotState {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const entities = this.evaluateEntities(time)
    return { time, camera: this.evaluateCamera(time, entities), entities }
  }

  private acted(time: number): EntityState[] {
    const entities = this.trackStates(time)
    applyHolds(this.scene.entities, entities, { time, states: this.holderAt })
    applyActing(this.scene, this.take, entities, time, this.lookStartAt, this.gazeAnchors)
    return entities
  }

  private lookStarts = new Map<number, Map<string, EntityState>>()
  private gazeAnchors = new Map<string, LookMemo>()

  private lookStartAt = (entityId: string, time: number): EntityState | undefined => {
    let states = this.lookStarts.get(time)
    if (!states) {
      const raw = this.trackStates(time)
      const { props } = gazeContext(this.scene, this.take, raw, time)
      states = new Map(raw.map(state => [state.entityId, props.get(state.entityId)?.state ?? state]))
      this.lookStarts.set(time, states)
    }
    return states.get(entityId)
  }

  evaluateEntities(t: number): EntityState[] {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const states = this.acted(time)
    applyDramaHolds(this.scene.entities, states, time, this.take, (id) => this.finalPoseAt(id, time, states))
    return states
  }

  get performanceStart(): number {
    const start = this.take?.performanceStart
    return typeof start === 'number' && Number.isFinite(start) ? Math.max(0, start) : 0
  }

  // Only pose history may cross shot zero. The public shot and camera remain clamped.
  poseStatesAt(absolute: number, includeActing = true): EntityState[] {
    const time = Math.min(this.shot.duration, Math.max(0, absolute) - this.performanceStart)
    return includeActing ? this.acted(time) : this.trackStates(time)
  }

  private samplers = new Map<string, ReturnType<typeof finalSampler>>()

  /** Fork (speed): the lowest point of a posed mark's body, worked out once per evaluator (every frame of its legs reads it). */
  private keyframeLow(entity: Entity, mark: ActorMark): number | undefined {
    if (!this.committed) return undefined
    let low = this.keyframeLows.get(mark)
    if (low === undefined) this.keyframeLows.set(mark, (low = bodyLowY({ assetId: entity.assetId, params: entity.params, scale: entity.transform.scale }, mark.joints)))
    return low
  }
  private keyframeLows = new Map<ActorMark, number>()

  /**
   * Fork (speed): the object a bot's plant-lock samples are kept under (`BotInputs.memo`), one per `use`. A bot whose
   * states come from its own track alone keeps it into the next document's evaluator while that track (and the entity,
   * the fights, the shot's length, the clips) is unchanged, so an edit elsewhere doesn't work out its feet again. One
   * that reads another entity (a ride, a held weapon, a seat, acting) starts over with each evaluator.
   */
  plantMemo(entityId: string, use: string): object {
    const key = `${use}|${entityId}`
    let memo = this.plantMemos.get(key)
    if (!memo) this.plantMemos.set(key, (memo = this.carriedMemo(entityId, use) ?? {}))
    return memo
  }
  private plantMemos = new Map<string, object>()

  private carriedMemo(entityId: string, use: string): object | null {
    if (!this.committed) return null
    const info = this.entityLegs.get(entityId)
    const track = this.take?.tracks.find((tr) => tr.entityId === entityId)
    if (!info || !track || info.drama || track.acting || info.entity.attachedTo) return null
    if (track.marks.some((m) => m.attachTo || m.gait === 'sit')) return null
    if (this.scene.entities.some((e) => e.heldBy?.entityId === entityId)) return null
    const reads: unknown[] = [info.entity, this.scene.fights, this.shot.duration, this.performanceStart, this.footwork, mocapClipVersion(), mocapVersion()]
    let kept = PLANT_MEMOS.get(track)
    if (!kept || kept.reads.some((v, i) => !Object.is(v, reads[i]))) PLANT_MEMOS.set(track, (kept = { reads, memos: new Map() }))
    let memo = kept.memos.get(use)
    if (!memo) kept.memos.set(use, (memo = {}))
    return memo
  }

  finalPoseAt(id: string, t: number, states?: EntityState[]): FinalPose | undefined {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const entity = this.scene.entities.find((e) => e.id === id)
    if (!entity?.assetId.startsWith('person.')) return undefined
    const current = states ?? this.acted(time)
    const st = current.find((e) => e.entityId === id)
    if (!st) return undefined
    const tracked = this.entityLegs.has(id)
    const absolute = time + this.performanceStart
    const at = (u: number) => Math.min(this.shot.duration + this.performanceStart, Math.max(0, u))
    const samples = new Map([[absolute, current]])
    const statesAt = (u: number) => {
      const key = at(u)
      let row = samples.get(key)
      if (!row) samples.set(key, (row = this.poseStatesAt(key, !st.dramaMotion)))
      return row
    }
    const stateAt = (u: number) => statesAt(u).find((e) => e.entityId === id) ?? null
    const inputAt = (u: number) => {
      const state = stateAt(u)
      if (!state) return null
      const input = animationInput(entity, state, at(u), tracked)
      if (input.gait === 'sit') {
        const spot = seatUnder(seatSpots(this.scene.entities, (key) => statesAt(u).find((e) => e.entityId === key)?.position), state.position)
        input.seated = !!spot
        if (spot) input.seat = seatTopOver(spot, state.position.y, entity.transform.scale)
      }
      return input
    }
    const input = inputAt(absolute)!
    if (entity.assetId.startsWith('person.mocap'))
      botInput(entity, st, input, { inputAt, stateAt, memo: this.plantMemo(id, 'pose'), fights: this.scene.fights, held: new Set() })
    let sample = this.samplers.get(id)
    if (!sample) this.samplers.set(id, (sample = finalSampler(entity)))
    return sample(st, input)
  }

  /**
   * Fork (held-weapons): the states from the marks alone (no holds, no camera, a posed move not grounded) at another
   * time, clamped to the shot; remembered by time (pure per document).
   */
  private holderAt = (t: number): EntityState[] => {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    let states = this.aheadStates.get(time)
    if (!states) {
      if (this.aheadStates.size >= 256) this.aheadStates.clear()
      states = this.trackStates(time, false)
      this.aheadStates.set(time, states)
    }
    return states
  }
  private aheadStates = new Map<number, EntityState[]>()

  private routeHeadings = new WeakMap<Path, (distance: number) => number>()

  private routeFacing(leg: Leg<ActorMark>): (distance: number) => number {
    let heading = this.routeHeadings.get(leg.path)
    if (!heading) {
      const eased = Math.min(0.98, leg.from.easeOut + leg.to.easeIn)
      const peakSpeed = leg.path.length / ((leg.arriveTime - leg.departTime) * (1 - eased / 2))
      heading = planRouteHeading(leg.path, peakSpeed)
      this.routeHeadings.set(leg.path, heading)
    }
    return heading
  }

  /** Every entity's state at `time` from its marks, boardings and marriages (`grounded` false: a posed move's floor line skipped). */
  private trackStates(time: number, grounded = true): EntityState[] {
    const entities: EntityState[] = []

    for (const { entity, marks, legs, drama } of this.entityLegs.values()) {
      const r = evaluateTrack(marks, legs, time)
      const arriveHeading = r.atMark?.arriveHeading
      // Fork: a lockFacing destination keeps the marks' facing (and its own
      // gait) while travelling — fighters back off facing the opponent. So
      // does a leg between two motion-playback marks (posedMove): a motion
      // plays without a walk cycle under it; travel legs stay upstream.
      const posed = !!(r.leg?.from.posedMove && r.leg.to.posedMove)
      const locked =
        r.leg && (r.leg.to.lockFacing || posed) && (r.leg.from.arriveHeading !== undefined || r.leg.to.arriveHeading !== undefined)
          ? r.leg
          : null
      const route = this.take?.performanceStart !== undefined && entity.assetId.startsWith('person.') && !locked && r.leg?.to.gait === 'walk' && r.leg.to.via?.length ? r.leg : undefined
      const routeDistance = route ? r.distanceTravelled - route.distanceBefore : 0
      const facing = route && this.routeFacing(route)
      const heading = locked
        ? lerpAngle(
            locked.from.arriveHeading ?? locked.to.arriveHeading!,
            locked.to.arriveHeading ?? locked.from.arriveHeading!,
            easedProgress(r.legProgress, locked.from.easeOut, locked.to.easeIn)
          )
        : (facing ? facing(routeDistance) : r.travelHeading ?? arriveHeading ?? this.lastTravelHeading(legs, time) ?? entity.transform.rotationY)
      // Gait: while travelling, the gait of the mark we travel toward;
      // while holding, the gait of the mark we're at.
      const gait: GaitId = r.leg ? r.leg.to.gait : (r.atMark?.gait ?? 'stand')
      const spec = GAITS[gait]
      // Joints: hold the mark's pose at a mark; interpolate between the
      // departure and arrival marks' poses while travelling (eased with the
      // same curve as the travel itself so limbs land with the body).
      let joints = r.leg
        ? lerpJoints(
            r.leg.from.joints,
            r.leg.to.joints,
            easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn)
          )
        : r.atMark?.joints
          ? { ...r.atMark.joints }
          : undefined
      if (route && facing) {
        const ahead = facing(Math.min(route.path.length, routeDistance + r.speed * 0.18))
        const lead = Math.max(-0.25, Math.min(0.25, lerpAngle(heading, ahead, 1) - heading))
        joints = { ...joints, headY: (joints?.headY ?? 0) + lead * 0.7 }
      }
      // Fork: on a posed move the body's lowest point travels straight from
      // keyframe to keyframe, so a body folding onto the floor never dips through it.
      const from = posed ? locked?.from : undefined
      const to = posed ? locked?.to : undefined
      // Fork: mocap clip marks (mocap/clip-marks.ts): the clip a bot plays, its root travel and floor line;
      // custom.* entities also carry ClipState so embedded glTF AnimationClips play deterministically.
      const u = r.leg ? easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn) : 0
      const isPerson = entity.assetId.startsWith('person.')
      const isCustom = entity.assetId.startsWith('custom.')
      const clip = isPerson
        ? clipStateAt(r, time, u, entity, this.footwork ? legs : undefined, drama)
        : isCustom
          ? clipStateAt(r, time, u)
          : undefined
      const position = isPerson && clip
        ? clipPosition(entity, r, u, heading, r.position, clip)
        : grounded && from?.joints && to?.joints && isPerson
          ? {
              ...r.position,
              y: posedMoveY(
                { assetId: entity.assetId, params: entity.params, scale: entity.transform.scale },
                { y: from.position.y, joints: from.joints, low: this.keyframeLow(entity, from) },
                { y: to.position.y, joints: to.joints, low: this.keyframeLow(entity, to) },
                joints,
                easedProgress(r.legProgress, from.easeOut, to.easeIn)
              )
            }
          : r.position
      // Fork (set-routines): a bot's gait loops on one foot phase (mocap/loop-phase.ts).
      const loopPhase = entity.assetId.startsWith('person.') ? loopPhaseAt(entity, legs, r.distanceTravelled, legPlays) : undefined
      // Fork (bot-slides): a bot on its first mark as its first leg sets off reads that leg's speed (it read 0, so frame 0 stood and crossfaded into the gait).
      const first = legs[0]
      const speed = r.speed === 0 && loopPhase !== undefined && first && r.atMark?.time === first.from.time && Math.abs(first.departTime - time) < 1e-9 ? departSpeed(first) : r.speed
      const walk = this.take?.performanceStart !== undefined && !locked && r.leg?.to.gait === 'walk' && r.leg.to.walkClips ? r.leg : undefined
      const stopped = this.take?.performanceStart !== undefined && r.leg?.from.walkClips?.stop
        ? legs.find((leg) => leg.to === r.leg!.from) : undefined
      const walkClip = walk ? walkClipAt(walk.to.walkClips!, entity, walk.path.length, r.distanceTravelled - walk.distanceBefore, { elapsed: time - walk.departTime, duration: walk.arriveTime - walk.departTime, leave: walk.from.easeOut, arrive: walk.to.easeIn })
        : stopped ? walkClipAt(stopped.to.walkClips!, entity, stopped.path.length, stopped.path.length) : undefined
      entities.push({
        entityId: entity.id,
        position,
        heading,
        gait: locked ? locked.to.gait : r.leg && spec.travels ? gait : r.leg ? legGait(r.leg) : gait,
        distanceTravelled: r.distanceTravelled,
        speed,
        joints,
        ...(drama && entity.assetId.startsWith('person.') ? { dramaMotion: true as const } : {}),
        ...(clip ? { clip } : {}),
        ...(walkClip ? { walkClip } : {}),
        ...(loopPhase !== undefined ? { loopPhase } : {})
      })
    }

    for (const entity of this.staticEntities) {
      entities.push({
        entityId: entity.id,
        position: entity.transform.position,
        heading: entity.transform.rotationY,
        gait: 'stand',
        distanceTravelled: 0,
        speed: 0
      })
    }

    this.resolveBoardings(entities, time)
    this.resolveMarriages(entities, time)
    return entities
  }

  /**
   * Married entities ride their parent: world pose = parent pose ∘ the local
   * offset captured at marry time. Own blocking marks override the marriage.
   * Multiple passes resolve chains (rider on cart on truck); marry-time
   * cycle guards keep this finite.
   */
  private resolveMarriages(entities: EntityState[], time: number): void {
    const byId = new Map(entities.map((e) => [e.entityId, e]))
    for (let pass = 0; pass < 4; pass++) {
      let changed = false
      for (const entity of this.scene.entities) {
        if (!entity.attachedTo || !entity.attachedLocal) continue
        // Own marks win — but only once they begin: a married rider with a
        // track starting at t=8 rides the vehicle until 8s, then walks its
        // own marks (stepping OFF the plane after it lands).
        const firstMark = this.trackFirstTime.get(entity.id)
        if (firstMark !== undefined && time >= firstMark) continue
        const child = byId.get(entity.id)
        const parent = byId.get(entity.attachedTo)
        if (!child || !parent) continue
        const local = entity.attachedLocal
        const cosH = Math.cos(parent.heading)
        const sinH = Math.sin(parent.heading)
        const nx = parent.position.x + local.x * cosH + local.z * sinH
        const ny = parent.position.y + local.y
        const nz = parent.position.z - local.x * sinH + local.z * cosH
        const nh = parent.heading + local.rotY
        if (
          Math.abs(child.position.x - nx) > 1e-9 ||
          Math.abs(child.position.y - ny) > 1e-9 ||
          Math.abs(child.position.z - nz) > 1e-9 ||
          Math.abs(child.heading - nh) > 1e-9
        ) {
          changed = true
        }
        child.position = { x: nx, y: ny, z: nz }
        child.heading = nh
        // Ride the parent's motion for animation purposes (a married cart's
        // wheels spin with the truck); the pose itself comes from params.pose.
        child.speed = parent.speed
        child.distanceTravelled = parent.distanceTravelled
      }
      if (!changed) break
    }
  }

  private lastTravelHeading<M extends MarkBase>(legs: Leg<M>[], t: number): number | null {
    // Heading held after finishing a leg = tangent at that leg's end.
    let latest: Leg<M> | null = null
    for (const leg of legs) {
      if (t >= leg.arriveTime && leg.path.length > 0.001) latest = leg
    }
    if (!latest) return null
    return latest.path.headingAt(latest.path.length)
  }

  private evaluateCamera(time: number, entities: EntityState[]): CameraState {
    const cam = this.shot.camera
    const marks = cam.marks

    let position: V3
    let pan: number
    let tilt: number
    let roll: number
    let focalLength: number
    let focusDistance: number | undefined
    // Live shot marks (fork): re-solved from the subjects every frame.
    const shotTrack = marks.some((m) => m.shot)
    const activeShot = shotTrack && !!shotTrackSegment(marks, time).active.shot

    if (shotTrack) {
      const pose = evaluateShotTrack(marks, time, (m) => this.solveShotMark(m, entities))
      position = pose.position
      pan = pose.pan
      tilt = pose.tilt
      roll = pose.roll
      focalLength = pose.focalLength
      focusDistance = pose.focusDistance
    } else if (marks.length === 0) {
      // Sane default: eye-height, pulled back, aimed at origin.
      position = { x: 5, y: 1.6, z: 5 }
      pan = headingOf({ x: -5, y: 0, z: -5 })
      tilt = 0
      roll = 0
      focalLength = 35
      focusDistance = undefined
    } else if (marks.length === 1) {
      const m = marks[0]!
      position = m.position
      pan = m.pan
      tilt = m.tilt
      roll = m.roll
      focalLength = m.focalLength
      focusDistance = m.focusDistance
    } else {
      const r = evaluateTrack(marks, this.cameraLegs, time)
      position = r.position
      if (r.leg) {
        const u = smoothstep(easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn))
        pan = lerpAngle(r.leg.from.pan, r.leg.to.pan, u)
        tilt = lerpAngle(r.leg.from.tilt, r.leg.to.tilt, u)
        roll = lerpAngle(r.leg.from.roll, r.leg.to.roll, u)
        focalLength = lerp(r.leg.from.focalLength, r.leg.to.focalLength, u)
        const f0 = r.leg.from.focusDistance
        const f1 = r.leg.to.focusDistance
        focusDistance = f0 !== undefined && f1 !== undefined ? lerp(f0, f1, u) : (f1 ?? f0)
      } else {
        const m = r.atMark!
        pan = m.pan
        tilt = m.tilt
        roll = m.roll
        focalLength = m.focalLength
        focusDistance = m.focusDistance
      }
    }

    // Car mount: marks are in the mount entity's local frame.
    if (cam.rig === 'carMount' && cam.mountEntityId && !shotTrack) {
      const mount = entities.find((e) => e.entityId === cam.mountEntityId)
      if (mount) {
        // Rotate the camera's local offset by the mount's heading
        // (Y-rotation: x' = x cosθ + z sinθ, z' = -x sinθ + z cosθ).
        const cosH = Math.cos(mount.heading)
        const sinH = Math.sin(mount.heading)
        const lx = position.x
        const lz = position.z
        position = {
          x: mount.position.x + lx * cosH + lz * sinH,
          y: mount.position.y + position.y,
          z: mount.position.z - lx * sinH + lz * cosH
        }
        pan = pan + mount.heading
      }
    }

    // Aim lock: point at the tracked subject regardless of how the position
    // moves (marks, recorded flights, mounts, presets) — the drone-following-
    // the-plane shot. Runs after mounts (aim from the FINAL position) and
    // before rig noise so handheld/steadicam texture still layers on top.
    // If marks set a focusDistance, focus is pulled to the subject's live
    // distance; deep focus (undefined) stays deep.
    if (cam.trackEntityId && !activeShot) {
      const subject = entities.find((e) => e.entityId === cam.trackEntityId)
      const docEntity = this.scene.entities.find((e) => e.id === cam.trackEntityId)
      if (subject && docEntity) {
        // Fork (set-routines): a person low on the ground is aimed at, not the air above them (track-aim.ts).
        const aim = trackAim(docEntity, subject)
        const dx = aim.x - position.x
        const dy = aim.y - position.y
        const dz = aim.z - position.z
        const flat = Math.hypot(dx, dz)
        if (flat > 1e-4 || Math.abs(dy) > 1e-4) {
          pan = headingOf({ x: dx, y: 0, z: dz })
          tilt = Math.atan2(dy, Math.max(flat, 1e-4))
          if (focusDistance !== undefined) {
            focusDistance = Math.max(0.3, Math.hypot(dx, dy, dz))
          }
        }
      }
    }

    const noise = this.rigNoise.offsetAt(time, cam.rigIntensity)
    return {
      position: {
        x: position.x + noise.dx,
        y: position.y + noise.dy,
        z: position.z + noise.dz
      },
      pan: pan + noise.dpan,
      tilt: tilt + noise.dtilt,
      roll: roll + noise.droll,
      focalLength,
      focusDistance,
      vfov: verticalFov(cam.sensorId, focalLength, this.shot.aspect)
    }
  }

  /** Solve one shot mark from the live entity states; null when it can't (deleted subject …). */
  private solveShotMark(m: CameraMark, entities: EntityState[]): SolvedShot | null {
    // Fork (shot-clear): a mark keeps the solved focal length, its view's `closer` already in it; solve from the lens asked for.
    return m.shot ? this.solveShotSpec(m.shot, m.focalLength / (m.shot.view?.closer ?? 1), entities) : null
  }

  /** Solve shot words against the blocking at time t (null when a subject is missing). */
  solveShotAt(spec: ShotSpec, t: number, focalLength: number): SolvedShot | null {
    return this.solveShotSpec(spec, focalLength, this.evaluate(t).entities)
  }

  private solveShotSpec(spec: ShotSpec, focalLength: number, entities: EntityState[]): SolvedShot | null {
    const subjects: ShotSubject[] = []
    for (const es of entities) {
      const e = this.scene.entities.find((x) => x.id === es.entityId)
      if (!e) continue
      // Static joint_* params layer under mark joints, as in the renderer.
      let joints = es.joints
      for (const [key, v] of Object.entries(e.params ?? {})) {
        if (key.startsWith('joint_') && typeof v === 'number' && v !== 0) {
          joints = { ...joints, [key.slice(6)]: (joints?.[key.slice(6)] ?? 0) + v }
        }
      }
      subjects.push({
        id: e.id,
        assetId: e.assetId,
        params: e.params,
        scale: e.transform.scale,
        position: es.position,
        heading: es.heading,
        joints,
        ...(es.clip ? { clip: es.clip } : {})
      })
    }
    try {
      return solveShot(spec, subjects, {
        sensorId: this.shot.camera.sensorId,
        aspect: this.shot.aspect,
        focalLength
      })
    } catch {
      return null
    }
  }

  /** Speed sanity warnings for every travel leg in the shot's blocking. */
  warnings(): SpeedWarning[] {
    // Fork (street-kit): worked out once per evaluator (a vehicle's path is sampled).
    if (this.speedWarnings) return this.speedWarnings
    const out: SpeedWarning[] = []
    for (const { entity, legs } of this.entityLegs.values()) {
      const spec = assetSpec(entity.assetId)
      // Fork (street-kit): a vehicle is checked on its path against what it can do, not against a person's gaits.
      const limits = vehicleLimits(entity.assetId)
      if (limits) {
        out.push(...this.vehicleWarnings(entity, legs, limits))
        continue
      }
      legs.forEach((leg, i) => {
        const duration = leg.arriveTime - leg.departTime
        if (duration <= 0 || leg.path.length < 0.05) return
        const impliedSpeed = leg.path.length / duration
        const verdict = checkSpeed(leg.to.gait, impliedSpeed, spec.speedScale)
        if (!verdict.ok) {
          out.push({
            entityId: entity.id,
            entityName: entity.label?.text || entity.name,
            fromMarkId: leg.from.id,
            toMarkId: leg.to.id,
            legIndex: i,
            verdict,
            gait: leg.to.gait
          })
        }
      })
    }
    out.push(...this.followCameraWarnings())
    this.speedWarnings = out
    return out
  }

  /** Fork (street-kit): the memo of warnings(). */
  private speedWarnings: SpeedWarning[] | null = null

  /** Fork (natural-motion): a bot's root travelling under a clip that doesn't step it (drama/glide.ts); worked out once per evaluator. */
  glides(): GlideWarning[] {
    if (!this.glideMemo) {
      // Only a bot on clip marks can glide; its base states (no acting, no holds) are all the check reads.
      const clips = [...this.entityLegs.values()].some((t) => t.marks.some((m) => m.clip))
      this.glideMemo = clips ? glideWarnings(this, this.scene, 1 / this.shot.fps, (t) => this.trackStates(Math.min(Math.max(0, t), this.shot.duration))) : []
    }
    return this.glideMemo
  }
  private glideMemo: GlideWarning[] | null = null

  /** Fork (street-kit): a vehicle's top speed, launches, stops and corners over the shot (vehicle-speed.ts). */
  private vehicleWarnings(entity: Entity, legs: Leg<ActorMark>[], limits: NonNullable<ReturnType<typeof vehicleLimits>>): SpeedWarning[] {
    if (legs.length === 0) return []
    const at = (t: number): V3 => this.poseOf(entity.id, t).position
    const name = entity.label?.text || entity.name
    const noun = assetSpec(entity.assetId).promptNoun
    return vehicleIssues(at, 0, this.shot.duration, limits).map((issue) => {
      let i = Math.max(0, legs.findIndex((l) => issue.t <= l.arriveTime + 1e-9))
      if (issue.kind === 'accel' || issue.kind === 'brake') {
        // Fork: speeding up or braking is measured over a window: the leg to fix is the fastest one in it, not the slow one beside it.
        const pace = (l: Leg<ActorMark>): number => l.path.length / (l.arriveTime - l.departTime)
        legs.forEach((l, k) => {
          if (l.departTime < issue.t + HALF_WINDOW && l.arriveTime > issue.t - HALF_WINDOW && pace(l) > pace(legs[i]!)) i = k
        })
      }
      const leg = legs[i] ?? legs[legs.length - 1]!
      return {
        entityId: entity.id,
        entityName: name,
        fromMarkId: leg.from.id,
        toMarkId: leg.to.id,
        legIndex: i,
        verdict: { ok: false, kind: 'tooFast', impliedSpeed: issue.speed, suggestion: 'addTime' },
        gait: leg.to.gait,
        message: vehicleMessage(name, noun, issue, limits)
      }
    })
  }

  /** Fork (street-kit): a camera that follows a moving subject faster than its rig can (a camera car always keeps up with its mount). */
  private followCameraWarnings(): SpeedWarning[] {
    const cam = this.shot.camera
    if (!cam.trackEntityId || this.cameraLegs.length === 0 || (cam.rig === 'carMount' && cam.mountEntityId)) return []
    const subject = this.entityLegs.get(cam.trackEntityId)
    if (!subject || subject.legs.length === 0) return []
    const at = (t: number): V3 => evaluateTrack(cam.marks, this.cameraLegs, t).position
    const top = RIG_TOP_SPEED[cam.rig]
    const issue = topSpeedIssue(at, 0, this.shot.duration, top)
    if (!issue) return []
    const i = Math.max(0, this.cameraLegs.findIndex((l) => issue.t <= l.arriveTime + 1e-9))
    const leg = this.cameraLegs[i] ?? this.cameraLegs[this.cameraLegs.length - 1]!
    const name = subject.entity.label?.text || subject.entity.name
    return [
      {
        entityId: 'camera',
        entityName: 'Camera',
        fromMarkId: leg.from.id,
        toMarkId: leg.to.id,
        legIndex: i,
        verdict: { ok: false, kind: 'tooFast', impliedSpeed: issue.speed, suggestion: 'addTime' },
        gait: 'run',
        message: cameraMessage(name, RIGS[cam.rig].name, issue.speed, top)
      }
    ]
  }

  /**
   * 180°-rule check: consecutive camera marks that show the same two people
   * from opposite sides of the line between them (each at its mark's time), so
   * screen direction flips. Fork: the two are the ones the marks frame
   * (line-crossing.ts), not the first two of the scene, and the camera is the
   * one that films (a shot-words mark solved, a mount, an aim lock). Returns
   * the mark indices (1-based) of each crossing.
   */
  lineCrossings(): { fromMark: number; toMark: number }[] {
    const people = this.scene.entities.filter((e) => e.assetId.startsWith('person.'))
    const marks = [...this.shot.camera.marks].sort((x, y) => x.time - y.time)
    if (people.length < 2 || marks.length < 2) return []
    const setups = marks.map((mark) => {
      const time = Math.min(Math.max(0, mark.time), this.shot.duration)
      const states = this.trackStates(time, false)
      const cam = this.evaluateCamera(time, states)
      const at = new Map(states.map((st) => [st.entityId, st.position]))
      return {
        view: { position: cam.position, pan: cam.pan, tilt: cam.tilt, vfov: cam.vfov, hfov: 2 * Math.atan(Math.tan(cam.vfov / 2) * ASPECT_RATIOS[this.shot.aspect]) },
        people: people.flatMap((e) => {
          const position = at.get(e.id)
          return position ? [{ id: e.id, position, height: entityHeight(e.assetId, e.transform.scale, e.params) }] : []
        })
      }
    })
    return setups.slice(1).flatMap((to, i) => (crossesLine(setups[i]!, to) ? [{ fromMark: i + 1, toMark: i + 2 }] : []))
  }

  /** Path polylines for viewport/diagram rendering. */
  paths(): { entityId: string | 'camera'; color?: string; points: V3[] }[] {
    const out: { entityId: string | 'camera'; color?: string; points: V3[] }[] = []
    for (const { entity, legs } of this.entityLegs.values()) {
      for (const leg of legs) {
        out.push({ entityId: entity.id, color: entity.label?.color, points: leg.path.polyline() })
      }
    }
    for (const leg of this.cameraLegs) {
      out.push({ entityId: 'camera', points: leg.path.polyline() })
    }
    return out
  }

  /** Subject height helper for auto-framing UIs. */
  subjectHeight(entityId: string): number {
    const e = this.scene.entities.find((x) => x.id === entityId)
    if (!e) return 1.7
    return entityHeight(e.assetId, e.transform.scale, e.params)
  }
}
