// Fork addition (2026): hybrid Mixamo + custom-pose Motion Sketch JSON v1 round-trip; see MODIFICATIONS.md.
/**
 * `getMotionSketch` exports a time window of a shot's cast tracks (positions,
 * airborne height, headings, Mixamo `clip` spans, custom `jointsDeg`,
 * `lockFacing`, `posedMove`, curve handles/via, and optional camera marks) as
 * clean JSON v1 for an LLM agent or an interactive Pose & Motion Editor.
 *
 * `applyMotionSketch` validates everything on a deep clone before touching the
 * scene, merges non-destructively (updating only listed `tracks`, and inside
 * `window` when provided), and leaves `track.acting`, `track.holds`,
 * `Entity.holds`, `Scene.fights`, `Scene.dramas`, unlisted tracks, and
 * omitted camera tracks untouched.
 *
 * Units: metres, seconds, angles in degrees (`jointsDeg`, `arriveHeadingDeg`,
 * camera `panDeg`/`tiltDeg`/`rollDeg`), hand curl `handL`/`handR` in `0..1`.
 *
 * PURE: no DOM / three.js / Electron.
 */

import { entityHeight } from './assets'
import { GAITS } from './gaits'
import { newId } from './ids'
import { jointsToDeg, resolveJointsParam } from './joints'
import { mocapClip, mocapClipIds } from './mocap/clip'
import { createActorMark, createCameraMark } from './schema'
import { shotIn } from './shots'
import type { ActorMark, CameraMark, Entity, GaitId, MarkClip, Scene, Shot, V3 } from './types'

export interface MotionSketchWindow {
  from: number
  to: number
}

export interface MotionSketchClipMeta {
  id: string
  duration: number
  fps: number
  loop: boolean
  inPlace: boolean
}

export interface MotionSketchMarkClip {
  id: string
  at: number
  mirror?: boolean
  live?: boolean
  seat?: number
  as?: string
  headWeight?: number
}

export interface MotionSketchMark {
  id?: string
  time: number
  hold?: number
  easeIn?: number
  easeOut?: number
  x: number
  y: number
  z: number
  gait: GaitId
  arriveHeadingDeg?: number | null
  lockFacing?: boolean
  posedMove?: boolean
  jointsDeg?: Record<string, number> | null
  /** Optional radian alternative accepted on apply (mutually exclusive with jointsDeg). */
  joints?: Record<string, number> | null
  clip?: MotionSketchMarkClip | null
  via?: V3[] | null
  handle?: V3 | null
}

export interface MotionSketchTrack {
  entityId: string
  name?: string
  assetId?: string
  height?: number
  held?: { weaponId: string; assetId: string; hand: 'L' | 'R' }[]
  marks: MotionSketchMark[]
}

export interface MotionSketchCameraMark {
  id?: string
  time: number
  hold?: number
  easeIn?: number
  easeOut?: number
  x: number
  y: number
  z: number
  panDeg: number
  tiltDeg: number
  rollDeg?: number
  focalLength: number
  focusDistance?: number | null
  via?: V3[] | null
  handle?: V3 | null
}

export interface MotionSketchV1 {
  version: 1
  shotId: string
  takeId: string
  fps: number
  duration: number
  window?: MotionSketchWindow
  clips?: MotionSketchClipMeta[]
  tracks: MotionSketchTrack[]
  camera?: MotionSketchCameraMark[]
}

export interface GetMotionSketchOptions {
  from?: number
  to?: number
  entityIds?: string[]
  includeCamera?: boolean
}

export interface ApplyMotionSketchOptions {
  /** Override known Mixamo clip IDs for validation (defaults to currently loaded `mocapClipIds()`). */
  knownClips?: ReadonlySet<string>
  /** Optional per-entity clip sets for `custom.*` entities with embedded glTF animations. */
  entityClips?: ReadonlyMap<string, ReadonlySet<string>>
}

export interface ApplyMotionSketchResult {
  tracksUpdated: number
  marksWritten: number
  cameraUpdated: boolean
  warnings: string[]
}

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI
const EPS = 1e-6

const cleanZero = (n: number): number => (Object.is(n, -0) || n === 0 ? 0 : n)
const round2 = (n: number): number => cleanZero(Math.round(n * 100) / 100)
const round3 = (n: number): number => cleanZero(Math.round(n * 1000) / 1000)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function roundV3(v: V3): V3 {
  return { x: round3(v.x), y: round3(v.y), z: round3(v.z) }
}

function parseV3(raw: unknown, defaultY: number, label: string): V3 {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${label} must be { x, z } (y optional), in meters.`)
  }
  const o = raw as Record<string, unknown>
  if (!isFiniteNum(o.x) || !isFiniteNum(o.z)) {
    throw new Error(`${label} must have finite numeric x and z.`)
  }
  if (o.y !== undefined && !isFiniteNum(o.y)) {
    throw new Error(`${label}.y must be a finite number.`)
  }
  return {
    x: cleanZero(o.x),
    y: cleanZero(o.y === undefined ? defaultY : o.y),
    z: cleanZero(o.z)
  }
}

/** Validate a `MarkClip` payload (shared by Motion Sketch and MCP mark tools). */
export function validateMarkClip(
  raw: unknown,
  knownClips?: ReadonlySet<string>,
  label = 'clip'
): MarkClip {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${label} must be an object { id, at, mirror?, live?, seat?, as?, headWeight? }.`)
  }
  const o = raw as Record<string, unknown>
  if (typeof o.id !== 'string' || o.id.trim().length === 0) {
    throw new Error(`${label}.id must be a non-empty clip id string.`)
  }
  const id = o.id.trim()
  if (knownClips && knownClips.size > 0 && !knownClips.has(id)) {
    throw new Error(
      `${label}: unknown mocap clip "${id}" — call list_mocap_clips for loaded clip ids.`
    )
  }
  if (!isFiniteNum(o.at) || o.at < 0) {
    throw new Error(`${label}.at must be a finite number >= 0 (seconds).`)
  }
  if (o.mirror !== undefined && typeof o.mirror !== 'boolean') {
    throw new Error(`${label}.mirror must be a boolean.`)
  }
  if (o.live !== undefined && typeof o.live !== 'boolean') {
    throw new Error(`${label}.live must be a boolean.`)
  }
  if (o.seat !== undefined && !isFiniteNum(o.seat)) {
    throw new Error(`${label}.seat must be a finite number.`)
  }
  if (o.as !== undefined && typeof o.as !== 'string') {
    throw new Error(`${label}.as must be a string.`)
  }
  if (o.headWeight !== undefined && (!isFiniteNum(o.headWeight) || o.headWeight < 0 || o.headWeight > 1)) {
    throw new Error(`${label}.headWeight must be a finite number between 0 and 1.`)
  }
  const out: MarkClip = { id, at: cleanZero(o.at) }
  if (o.mirror === true) out.mirror = true
  if (o.live === true) out.live = true
  if (o.seat !== undefined) out.seat = cleanZero(o.seat)
  if (o.as !== undefined && o.as.length > 0) out.as = o.as
  if (o.headWeight !== undefined) out.headWeight = cleanZero(o.headWeight)
  return out
}

function defaultSketchEntity(e: Entity, trackedIds: ReadonlySet<string>): boolean {
  if (trackedIds.has(e.id)) return true
  if (e.heldBy) return false
  return e.assetId.startsWith('person.') || e.assetId.startsWith('vehicle.') || e.assetId.startsWith('animal.')
}

function exportActorMark(m: ActorMark): MotionSketchMark {
  const jointsDeg = jointsToDeg(m.joints)
  const out: MotionSketchMark = {
    id: m.id,
    time: round3(m.time),
    hold: round3(m.hold),
    easeIn: round3(m.easeIn),
    easeOut: round3(m.easeOut),
    x: round3(m.position.x),
    y: round3(m.position.y),
    z: round3(m.position.z),
    gait: m.gait,
    arriveHeadingDeg: m.arriveHeading !== undefined ? round2(m.arriveHeading * RAD_TO_DEG) : null,
    lockFacing: m.lockFacing === true,
    posedMove: m.posedMove === true,
    jointsDeg: jointsDeg ?? null,
    clip: m.clip
      ? {
          id: m.clip.id,
          at: round3(m.clip.at),
          ...(m.clip.mirror ? { mirror: true } : {}),
          ...(m.clip.live ? { live: true } : {}),
          ...(m.clip.seat !== undefined ? { seat: round3(m.clip.seat) } : {}),
          ...(m.clip.as ? { as: m.clip.as } : {}),
          ...(m.clip.headWeight !== undefined ? { headWeight: round3(m.clip.headWeight) } : {})
        }
      : null,
    via: m.via && m.via.length > 0 ? m.via.map(roundV3) : null,
    handle: m.handle ? roundV3(m.handle) : null
  }
  return out
}

function exportCameraMark(m: CameraMark): MotionSketchCameraMark {
  return {
    id: m.id,
    time: round3(m.time),
    hold: round3(m.hold),
    easeIn: round3(m.easeIn),
    easeOut: round3(m.easeOut),
    x: round3(m.position.x),
    y: round3(m.position.y),
    z: round3(m.position.z),
    panDeg: round2(m.pan * RAD_TO_DEG),
    tiltDeg: round2(m.tilt * RAD_TO_DEG),
    rollDeg: round2((m.roll ?? 0) * RAD_TO_DEG),
    focalLength: round2(m.focalLength),
    focusDistance: m.focusDistance !== undefined ? round3(m.focusDistance) : null,
    via: m.via && m.via.length > 0 ? m.via.map(roundV3) : null,
    handle: m.handle ? roundV3(m.handle) : null
  }
}

/** Export a shot's cast tracks (and optional camera marks) as MotionSketchV1 JSON. */
export function getMotionSketch(
  scene: Scene,
  shot: Shot,
  opts?: GetMotionSketchOptions
): MotionSketchV1 {
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
  if (!take) throw new Error(`Shot "${shot.id}" has no blocking take.`)

  const from = opts?.from ?? 0
  const to = opts?.to ?? shot.duration
  if (!isFiniteNum(from) || !isFiniteNum(to) || from < 0 || from > to) {
    throw new Error(`Invalid window [${String(from)}, ${String(to)}] — require 0 <= from <= to.`)
  }

  const byId = new Map(scene.entities.map((e) => [e.id, e]))
  const trackedIds = new Set(take.tracks.filter((t) => t.marks.length > 0).map((t) => t.entityId))

  let entities: Entity[]
  if (opts?.entityIds && opts.entityIds.length > 0) {
    entities = []
    const seen = new Set<string>()
    for (const id of opts.entityIds) {
      const e = byId.get(id)
      if (!e) throw new Error(`getMotionSketch: unknown entity "${id}".`)
      if (!seen.has(id)) {
        seen.add(id)
        entities.push(e)
      }
    }
  } else {
    entities = scene.entities.filter((e) => defaultSketchEntity(e, trackedIds))
  }

  const tracks: MotionSketchTrack[] = entities.map((e) => {
    const tr = take.tracks.find((t) => t.entityId === e.id)
    const marks = [...(tr?.marks ?? [])]
      .filter((m) => m.time >= from - EPS && m.time <= to + EPS)
      .sort((a, b) => a.time - b.time)
      .map(exportActorMark)
    const held = scene.entities
      .filter((w) => w.heldBy?.entityId === e.id)
      .map((w) => ({ weaponId: w.id, assetId: w.assetId, hand: w.heldBy!.hand }))
    return {
      entityId: e.id,
      name: e.label?.text || e.name,
      assetId: e.assetId,
      height: round3(entityHeight(e.assetId, e.transform.scale, e.params)),
      ...(held.length > 0 ? { held } : {}),
      marks
    }
  })

  const clips: MotionSketchClipMeta[] = mocapClipIds()
    .sort()
    .map((id) => {
      const c = mocapClip(id)!
      return {
        id: c.id,
        duration: round3(c.duration),
        fps: c.fps,
        loop: c.loop,
        inPlace: c.inPlace
      }
    })

  const out: MotionSketchV1 = {
    version: 1,
    shotId: shot.id,
    takeId: take.id,
    fps: shot.fps,
    duration: round3(shot.duration),
    window: { from: round3(from), to: round3(to) },
    clips,
    tracks
  }

  if (opts?.includeCamera) {
    out.camera = [...shot.camera.marks]
      .filter((m) => m.time >= from - EPS && m.time <= to + EPS)
      .sort((a, b) => a.time - b.time)
      .map(exportCameraMark)
  }

  return out
}

const SKETCH_ERROR = 'sketch must be a MotionSketchV1 JSON object or text (version: 1)'

function parseSketchInput(input: unknown): Record<string, unknown> {
  let obj: unknown = input
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input)
    } catch {
      throw new Error(SKETCH_ERROR)
    }
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    throw new Error(SKETCH_ERROR)
  }
  const rec = obj as Record<string, unknown>
  if (rec.version !== 1 || !Array.isArray(rec.tracks)) {
    throw new Error(SKETCH_ERROR)
  }
  return rec
}

function parseWindow(raw: unknown): MotionSketchWindow | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('window must be { from, to } in seconds.')
  }
  const o = raw as Record<string, unknown>
  if (!isFiniteNum(o.from) || !isFiniteNum(o.to) || o.from < 0 || o.from > o.to) {
    throw new Error('window must have finite numbers with 0 <= from <= to.')
  }
  return { from: o.from, to: o.to }
}

/**
 * Validate and apply a MotionSketchV1 payload onto a clone of `scene`.
 * Throws before mutating anything if any track, mark, joint channel, or clip
 * reference is invalid.
 */
export function applyMotionSketch(
  scene: Scene,
  shotId: string,
  input: unknown,
  opts?: ApplyMotionSketchOptions
): { scene: Scene; result: ApplyMotionSketchResult } {
  const raw = parseSketchInput(input)
  const targetShot = shotIn(scene, shotId)
  if (!targetShot) throw new Error(`applyMotionSketch: no shot "${shotId}" in scene "${scene.id}".`)
  const targetTake = scene.blocking.find((b) => b.id === targetShot.blockingTakeId) ?? scene.blocking[0]
  if (!targetTake) throw new Error(`applyMotionSketch: shot "${shotId}" has no blocking take.`)

  const win = parseWindow(raw.window)
  const knownClips = opts?.knownClips ?? new Set(mocapClipIds())
  const entitiesById = new Map(scene.entities.map((e) => [e.id, e]))
  const warnings: string[] = []

  // 1. Validate every track and mark upfront before writing anything.
  const seenEntities = new Set<string>()
  const parsedTracks: { entityId: string; marks: ActorMark[] }[] = []

  for (let ti = 0; ti < (raw.tracks as unknown[]).length; ti++) {
    const tRaw = (raw.tracks as unknown[])[ti]
    if (typeof tRaw !== 'object' || tRaw === null || Array.isArray(tRaw)) {
      throw new Error(`tracks[${ti}] must be an object { entityId, marks }.`)
    }
    const tr = tRaw as Record<string, unknown>
    if (typeof tr.entityId !== 'string' || !entitiesById.has(tr.entityId)) {
      throw new Error(`tracks[${ti}]: unknown entityId "${String(tr.entityId ?? '')}".`)
    }
    const entity = entitiesById.get(tr.entityId)!
    const trackClips = entity.assetId.startsWith('custom.')
      ? opts?.entityClips?.get(tr.entityId)
      : knownClips
    if (seenEntities.has(tr.entityId)) {
      throw new Error(`tracks[${ti}]: duplicate entityId "${tr.entityId}".`)
    }
    seenEntities.add(tr.entityId)
    if (!Array.isArray(tr.marks)) {
      throw new Error(`tracks[${ti}] (${tr.entityId}): marks must be an array.`)
    }

    const usedMarkIds = new Set<string>()
    const builtMarks: ActorMark[] = []

    for (let mi = 0; mi < tr.marks.length; mi++) {
      const mRaw = tr.marks[mi]
      const ctx = `tracks[${ti}].marks[${mi}] (${tr.entityId})`
      if (typeof mRaw !== 'object' || mRaw === null || Array.isArray(mRaw)) {
        throw new Error(`${ctx} must be an object.`)
      }
      const m = mRaw as Record<string, unknown>
      if (!isFiniteNum(m.time) || m.time < 0) {
        throw new Error(`${ctx}.time must be a finite number >= 0.`)
      }
      if (win && (m.time < win.from - EPS || m.time > win.to + EPS)) {
        throw new Error(`${ctx}.time (${m.time}) falls outside window [${win.from}, ${win.to}].`)
      }
      if (m.time > targetShot.duration + EPS) {
        warnings.push(`${tr.entityId} mark at ${round3(m.time)}s exceeds shot duration (${targetShot.duration}s).`)
      }
      if (!isFiniteNum(m.x) || !isFiniteNum(m.z)) {
        throw new Error(`${ctx}: x and z must be finite numbers.`)
      }
      if (m.y !== undefined && !isFiniteNum(m.y)) {
        throw new Error(`${ctx}.y must be a finite number.`)
      }
      const y = m.y === undefined ? 0 : m.y
      const gait = m.gait
      if (typeof gait !== 'string' || !(gait in GAITS)) {
        throw new Error(`${ctx}.gait "${String(gait ?? '')}" is invalid. Valid: ${Object.keys(GAITS).join(', ')}.`)
      }
      if (m.hold !== undefined && (!isFiniteNum(m.hold) || m.hold < 0)) {
        throw new Error(`${ctx}.hold must be a finite number >= 0.`)
      }
      if (m.easeIn !== undefined && (!isFiniteNum(m.easeIn) || m.easeIn < 0 || m.easeIn > 1)) {
        throw new Error(`${ctx}.easeIn must be a finite number in [0, 1].`)
      }
      if (m.easeOut !== undefined && (!isFiniteNum(m.easeOut) || m.easeOut < 0 || m.easeOut > 1)) {
        throw new Error(`${ctx}.easeOut must be a finite number in [0, 1].`)
      }
      if (m.arriveHeadingDeg !== undefined && m.arriveHeadingDeg !== null && !isFiniteNum(m.arriveHeadingDeg)) {
        throw new Error(`${ctx}.arriveHeadingDeg must be a finite number or null.`)
      }
      if (m.lockFacing !== undefined && typeof m.lockFacing !== 'boolean') {
        throw new Error(`${ctx}.lockFacing must be a boolean.`)
      }
      if (m.posedMove !== undefined && typeof m.posedMove !== 'boolean') {
        throw new Error(`${ctx}.posedMove must be a boolean.`)
      }

      const joints = resolveJointsParam(m.joints, m.jointsDeg, `${ctx}.joints`)
      let clip: MarkClip | undefined
      if (m.clip !== undefined && m.clip !== null) {
        clip = validateMarkClip(m.clip, trackClips, `${ctx}.clip`)
      }

      let via: V3[] | undefined
      if (m.via !== undefined && m.via !== null) {
        if (!Array.isArray(m.via)) throw new Error(`${ctx}.via must be an array of { x, y?, z } points or null.`)
        via = m.via.map((p, vi) => parseV3(p, y, `${ctx}.via[${vi}]`))
      }

      let handle: V3 | undefined
      if (m.handle !== undefined && m.handle !== null) {
        handle = parseV3(m.handle, 0, `${ctx}.handle`)
      }

      const mark = createActorMark({ x: cleanZero(m.x), y: cleanZero(y), z: cleanZero(m.z) }, cleanZero(m.time), gait as GaitId)
      if (typeof m.id === 'string' && m.id.trim().length > 0 && !usedMarkIds.has(m.id.trim())) {
        mark.id = m.id.trim()
      }
      usedMarkIds.add(mark.id)
      if (m.hold !== undefined) mark.hold = cleanZero(m.hold)
      if (m.easeIn !== undefined) mark.easeIn = cleanZero(m.easeIn)
      if (m.easeOut !== undefined) mark.easeOut = cleanZero(m.easeOut)
      if (isFiniteNum(m.arriveHeadingDeg)) mark.arriveHeading = cleanZero(m.arriveHeadingDeg * DEG_TO_RAD)
      if (m.lockFacing === true) mark.lockFacing = true
      if (m.posedMove === true) mark.posedMove = true
      if (joints) mark.joints = joints
      if (clip) mark.clip = clip
      if (via && via.length > 0) mark.via = via
      if (handle) mark.handle = handle
      builtMarks.push(mark)
    }

    parsedTracks.push({ entityId: tr.entityId, marks: builtMarks })
  }

  let parsedCamera: CameraMark[] | undefined
  if (raw.camera !== undefined) {
    if (!Array.isArray(raw.camera)) {
      throw new Error('camera must be an array of camera marks when provided.')
    }
    const usedCamIds = new Set<string>()
    parsedCamera = []
    for (let ci = 0; ci < raw.camera.length; ci++) {
      const cRaw = raw.camera[ci]
      const ctx = `camera[${ci}]`
      if (typeof cRaw !== 'object' || cRaw === null || Array.isArray(cRaw)) {
        throw new Error(`${ctx} must be an object.`)
      }
      const c = cRaw as Record<string, unknown>
      if (!isFiniteNum(c.time) || c.time < 0) throw new Error(`${ctx}.time must be a finite number >= 0.`)
      if (win && (c.time < win.from - EPS || c.time > win.to + EPS)) {
        throw new Error(`${ctx}.time (${c.time}) falls outside window [${win.from}, ${win.to}].`)
      }
      if (!isFiniteNum(c.x) || !isFiniteNum(c.y) || !isFiniteNum(c.z)) {
        throw new Error(`${ctx}: x, y, and z must be finite numbers.`)
      }
      if (!isFiniteNum(c.panDeg) || !isFiniteNum(c.tiltDeg)) {
        throw new Error(`${ctx}: panDeg and tiltDeg must be finite numbers.`)
      }
      if (c.rollDeg !== undefined && !isFiniteNum(c.rollDeg)) {
        throw new Error(`${ctx}.rollDeg must be a finite number.`)
      }
      if (!isFiniteNum(c.focalLength) || c.focalLength <= 0) {
        throw new Error(`${ctx}.focalLength must be a positive finite number.`)
      }
      if (c.focusDistance !== undefined && c.focusDistance !== null && (!isFiniteNum(c.focusDistance) || c.focusDistance <= 0)) {
        throw new Error(`${ctx}.focusDistance must be a positive finite number or null.`)
      }
      if (c.hold !== undefined && (!isFiniteNum(c.hold) || c.hold < 0)) throw new Error(`${ctx}.hold must be >= 0.`)
      if (c.easeIn !== undefined && (!isFiniteNum(c.easeIn) || c.easeIn < 0 || c.easeIn > 1)) throw new Error(`${ctx}.easeIn must be in [0, 1].`)
      if (c.easeOut !== undefined && (!isFiniteNum(c.easeOut) || c.easeOut < 0 || c.easeOut > 1)) throw new Error(`${ctx}.easeOut must be in [0, 1].`)

      const cm = createCameraMark(
        { x: cleanZero(c.x), y: cleanZero(c.y), z: cleanZero(c.z) },
        cleanZero(c.time),
        cleanZero(c.panDeg * DEG_TO_RAD),
        cleanZero(clamp(c.tiltDeg, -89.9, 89.9) * DEG_TO_RAD),
        clamp(c.focalLength, 8, 400)
      )
      if (typeof c.id === 'string' && c.id.trim().length > 0 && !usedCamIds.has(c.id.trim())) {
        cm.id = c.id.trim()
      }
      usedCamIds.add(cm.id)
      if (isFiniteNum(c.rollDeg) && c.rollDeg !== 0) cm.roll = cleanZero(c.rollDeg * DEG_TO_RAD)
      if (isFiniteNum(c.focusDistance)) cm.focusDistance = Math.max(0.1, c.focusDistance)
      if (c.hold !== undefined) cm.hold = cleanZero(c.hold)
      if (c.easeIn !== undefined) cm.easeIn = cleanZero(c.easeIn)
      if (c.easeOut !== undefined) cm.easeOut = cleanZero(c.easeOut)
      if (c.via !== undefined && c.via !== null) {
        if (!Array.isArray(c.via)) throw new Error(`${ctx}.via must be an array or null.`)
        const via = c.via.map((p, vi) => parseV3(p, c.y as number, `${ctx}.via[${vi}]`))
        if (via.length > 0) cm.via = via
      }
      if (c.handle !== undefined && c.handle !== null) {
        cm.handle = parseV3(c.handle, 0, `${ctx}.handle`)
      }
      parsedCamera.push(cm)
    }
  }

  // 2. Apply onto a deep clone of the scene (windowed non-clobbering merge).
  const next = structuredClone(scene)
  const nextShot = shotIn(next, shotId)!
  const nextTake = next.blocking.find((b) => b.id === nextShot.blockingTakeId) ?? next.blocking[0]!

  let marksWritten = 0
  for (const pt of parsedTracks) {
    let track = nextTake.tracks.find((t) => t.entityId === pt.entityId)
    if (!track) {
      track = { entityId: pt.entityId, marks: [] }
      nextTake.tracks.push(track)
    }
    const kept = win
      ? track.marks.filter((m) => m.time < win.from - EPS || m.time > win.to + EPS)
      : []
    // Avoid id collisions between kept marks outside window and newly written marks.
    const keptIds = new Set(kept.map((m) => m.id))
    for (const m of pt.marks) {
      if (keptIds.has(m.id)) m.id = newId('mk')
    }
    track.marks = [...kept, ...pt.marks].sort((a, b) => a.time - b.time)
    marksWritten += pt.marks.length
  }

  let cameraUpdated = false
  if (parsedCamera !== undefined) {
    const keptCam = win
      ? nextShot.camera.marks.filter((m) => m.time < win.from - EPS || m.time > win.to + EPS)
      : []
    const keptCamIds = new Set(keptCam.map((m) => m.id))
    for (const cm of parsedCamera) {
      if (keptCamIds.has(cm.id)) cm.id = newId('cm')
    }
    nextShot.camera.marks = [...keptCam, ...parsedCamera].sort((a, b) => a.time - b.time)
    delete nextShot.camera.move
    cameraUpdated = true
  }

  return {
    scene: next,
    result: {
      tracksUpdated: parsedTracks.length,
      marksWritten,
      cameraUpdated,
      warnings
    }
  }
}
