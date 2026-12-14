// Fork addition (2026): the floor-plan converter (apply_floor_plan / get_floor_plan); see MODIFICATIONS.md.
/**
 * Lior draws a set in the floor-plan editor (.claude/skills/floor-plan) and
 * copies it out as JSON v2. `applyFloorPlan` builds that plan into a scene:
 * each wall a `set.wall` with its doors and windows cut, each piece a seat
 * from the catalog or a `set.block`, each cast member a person with its path
 * as timed marks in the master take, and each camera its own shot.
 * `getFloorPlan` reads the scene back as a plan, so the two round-trip
 * exactly (every number to 0.001 m or 0.001°).
 *
 * The scene keeps the applied plan and what it built (`Scene.floorPlan`).
 * Entity and shot ids come from the scene id and stable plan keys
 * (`type:label#n`, walls `wall#i`), so a re-apply updates in place, removes
 * what left the plan and never touches what the plan doesn't own.
 *
 * Plan axes: metres, x east, z south, rot in degrees clockwise on the plan;
 * rotationY = pan = −rot·π/180, tilt = tilt·π/180.
 *
 * PURE: no DOM / three.js / Electron. Ids derive from the scene id and keys.
 */

import { ASSET_CATALOG, assetSpec } from './assets'
import { sharedMove } from './camera-move-names'
import { ASPECT_RATIOS, SENSORS } from './camera'
import { createActorMark, createCameraMark, createEntity, createShot } from './schema'
import { SET_BLOCK, SET_WALL, formatCuts, type WallCut } from './set-kit'
import type { ActorMark, AspectId, CameraMark, Entity, EntityTrack, Label, Scene, SensorId, Shot, V3 } from './types'

export interface PlanWall {
  x1: number
  z1: number
  x2: number
  z2: number
  t: number
  locked?: boolean
  group?: string
  [key: string]: unknown
}

export interface PlanItem {
  type: string
  label?: string
  x: number
  z: number
  w?: number
  d?: number
  rot: number
  h?: number
  shape?: string
  asset?: string
  /** An opening's wall: an index into `walls`. */
  wall?: number
  color?: string
  /** "mark" for a cast member of a type the plan's config defines (the editor writes it). */
  kind?: string
  /** Cast marks 2…n: [x, z] or [x, z, rot]. */
  path?: number[][]
  lens?: number
  sensor?: string
  aspect?: string
  height?: number
  tilt?: number
  move?: string
  moveDist?: number
  moveDeg?: number
  shot?: string
  aimAt?: string
  aimPoint?: number[]
  over?: string
  overPoint?: number[]
  words?: string
  hidden?: boolean
  locked?: boolean
  group?: string
  [key: string]: unknown
}

export type PlanV2 = Record<string, unknown> & { version: 2; wallHeight: number; walls: PlanWall[]; items: PlanItem[] }

export interface ApplyResult {
  entities: number
  walls: number
  cast: number
  shots: number
  warnings: string[]
}

export const PLAN_ID = (sceneId: string, key: string): string => sceneId + '-fp-' + encodeURIComponent(key)

const PLAN_ERROR = 'plan must be a floor-plan JSON object or text'
/** Opening height ranges above the floor (m). */
const OPENINGS: Record<string, [number, number]> = { door: [0, 2.1], ddoor: [0, 2.1], sdoor: [0, 2.1], arch: [0, 2.4], window: [0.9, 2.1] }
const SEATS: Record<string, string> = {
  chair: 'furniture.chair',
  stool: 'furniture.stool',
  bench: 'prop.bench',
  sofa: 'furniture.couch',
  armchair: 'furniture.armchair'
}
/** The editor's piece types; an unknown one without a size is worth a warning. */
const KNOWN_TYPES = new Set(
  ('door ddoor sdoor arch window pier column stairs table table4 rtable chair stool bench bed sofa armchair desk counter shelf ' +
    'wardrobe chest crate barrel spears rack workbench anvil forge lathe grindstone fireplace brazier lamp car cart tree rock prop ' +
    'other rug plant person camera').split(' ')
)
const CAST_ASSET = 'person.man'
const PIECE_GREY = '#8a8a92'
const WALK_SPEED = 1.4
/** A turn on the spot (a path mark at the previous mark's spot) takes this long (s). */
const TURN_TIME = 0.5
const ARC_STEP = 30
const LENS_RANGE: [number, number] = [8, 400]
const TILT_MAX = 89.9
const SHOT_MIN = 5
const SHOT_MAX = 15
const CAMERA_DEFAULTS = { lens: 35, sensor: 'super35', aspect: '16:9', height: 1.6, tilt: 0, move: 'static' }
/** The editor's camera moves (draw.js moveStart): rails along [forward, right], pans and arcs [sign, fixed degrees]. */
const RAIL_MOVES: Record<string, [number, number]> = {
  'dolly-in': [-1, 0],
  'crash-in': [-1, 0],
  'dolly-out': [1, 0],
  'truck-right': [0, -1],
  'side-track-right': [0, -1],
  'truck-left': [0, 1],
  'side-track-left': [0, 1]
}
const PAN_MOVES: Record<string, number> = { 'pan-left': 1, 'pan-right': -1, 'whip-pan': 1 }
const ARC_MOVES: Record<string, [number, number]> = { 'arc-left': [-1, 0], 'arc-right': [1, 0], orbit: [1, 180], 'orbit-360': [1, 360] }

const ASSET_IDS = new Set(ASSET_CATALOG.map((a) => a.id))
const SEAT_TYPES = new Map(Object.entries(SEATS).map(([t, a]) => [a, t]))

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0
const rad = (deg: number): number => (deg * Math.PI) / 180
const deg = (r: number): number => (r * 180) / Math.PI
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const isCast = (it: PlanItem): boolean => it.type === 'person' || it.kind === 'mark'
const isCamera = (it: PlanItem): boolean => it.type === 'camera'
const isOpening = (it: PlanItem): boolean => it.type in OPENINGS
const labelOf = (it: PlanItem): string => (typeof it.label === 'string' ? it.label : '')

/** Degrees in [0, 360), to 0.001. */
function normDeg(v: number): number {
  const r = r3(((v % 360) + 360) % 360)
  return r >= 360 ? 0 : r
}

function roundAll(v: unknown): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? r3(v) : v
  if (Array.isArray(v)) return v.map(roundAll)
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundAll(x)]))
  return v
}

/** A plan object or its JSON text, as JSON v2: numbers to 0.001, angles in [0, 360), camera defaults filled. Unknown fields stay. */
export function normalizePlan(input: unknown): PlanV2 {
  let raw = input
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      throw new Error(PLAN_ERROR)
    }
  }
  if (!isObj(raw)) throw new Error(PLAN_ERROR)
  const walls = raw.walls ?? []
  const items = raw.items ?? []
  if (!Array.isArray(walls) || !Array.isArray(items) || !walls.every(isObj) || !items.every(isObj)) throw new Error(PLAN_ERROR)
  const p = roundAll(raw) as Record<string, unknown>
  p.version = 2
  p.wallHeight = num(p.wallHeight, 0) > 0 ? p.wallHeight : 3
  p.walls = (p.walls as Record<string, unknown>[] | undefined) ?? []
  for (const w of p.walls as PlanWall[]) {
    for (const k of ['x1', 'z1', 'x2', 'z2'] as const) w[k] = num(w[k], 0)
    w.t = num(w.t, 0) > 0 ? w.t : 0.3
  }
  p.items = (p.items as Record<string, unknown>[] | undefined) ?? []
  for (const it of p.items as PlanItem[]) {
    if (typeof it.type !== 'string') it.type = 'other'
    it.x = num(it.x, 0)
    it.z = num(it.z, 0)
    it.rot = normDeg(num(it.rot, 0))
    if (Array.isArray(it.path)) {
      const path = it.path.filter((m) => Array.isArray(m) && m.length >= 2 && m.slice(0, 2).every((v) => typeof v === 'number'))
      for (const m of path) if (m.length > 2) m[2] = normDeg(num(m[2], 0))
      if (path.length > 0) it.path = path
      else delete it.path
    } else delete it.path
    if (isCamera(it)) for (const [k, v] of Object.entries(CAMERA_DEFAULTS)) if (typeof it[k] !== typeof v) it[k] = v
  }
  return p as PlanV2
}

/** An item's stable key: `type:label#n`, n counting earlier items of the same type and label. */
export function planKey(item: PlanItem, all: PlanItem[]): string {
  const i = all.indexOf(item)
  let n = 0
  for (let k = 0; k < i; k++) if (all[k]!.type === item.type && labelOf(all[k]!) === labelOf(item)) n++
  return `${item.type}:${labelOf(item)}#${n}`
}

function planKeys(items: PlanItem[]): string[] {
  const seen = new Map<string, number>()
  return items.map((it) => {
    const base = `${it.type}:${labelOf(it)}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    return `${base}#${n}`
  })
}

/* --------------------------------- walls --------------------------------- */

interface WallFrame {
  cx: number
  cz: number
  ux: number
  uz: number
  length: number
}

function wallFrame(w: PlanWall): WallFrame {
  const dx = w.x2 - w.x1
  const dz = w.z2 - w.z1
  const length = Math.hypot(dx, dz)
  return { cx: (w.x1 + w.x2) / 2, cz: (w.z1 + w.z2) / 2, ux: length > 0 ? dx / length : 1, uz: length > 0 ? dz / length : 0, length }
}

/** The wall a v1 opening (no `wall` index) sits in: within half its thickness plus 5 cm of the centre line. */
function wallUnder(walls: PlanWall[], x: number, z: number): number {
  return walls.findIndex((w) => {
    const f = wallFrame(w)
    const along = (x - f.cx) * f.ux + (z - f.cz) * f.uz
    const off = Math.abs(-(x - f.cx) * f.uz + (z - f.cz) * f.ux)
    return Math.abs(along) <= f.length / 2 + 1e-6 && off <= w.t / 2 + 0.05
  })
}

/* -------------------------------- cameras -------------------------------- */

interface Pose {
  x: number
  z: number
  rot: number
}

const aimPointOf = (cam: PlanItem): { x: number; z: number } | null => {
  const p = cam.aimPoint
  return Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' ? { x: p[0], z: p[1] } : null
}

/** The item a camera aims at: of the items labelled `aimAt` (that pass `ok`), the one nearest its aimPoint. */
function aimedItem(cam: PlanItem, items: PlanItem[], ok: (o: PlanItem) => boolean = () => true): PlanItem | undefined {
  if (typeof cam.aimAt !== 'string') return undefined
  const named = items.filter((o) => o !== cam && labelOf(o) === cam.aimAt && ok(o))
  const p = aimPointOf(cam)
  if (!p || named.length < 2) return named[0]
  return named.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a))
}

function aimTarget(cam: PlanItem, items: PlanItem[]): { x: number; z: number } | null {
  const t = aimedItem(cam, items)
  return t ? { x: t.x, z: t.z } : aimPointOf(cam)
}

/** Where a drawn move starts (the editor's moveStart); null for an arc with no target. The plan pose is where it ends. */
export function planMoveStart(cam: PlanItem, items: PlanItem[]): Pose | null {
  const move = cam.move ?? 'static'
  const r = rad(cam.rot)
  const rail = RAIL_MOVES[move]
  if (rail) {
    const d = num(cam.moveDist, 0)
    const fx = rail[0] * Math.sin(r) + rail[1] * Math.cos(r)
    const fz = rail[0] * -Math.cos(r) + rail[1] * Math.sin(r)
    return { x: r3(cam.x + d * fx), z: r3(cam.z + d * fz), rot: cam.rot }
  }
  const pan = PAN_MOVES[move]
  if (pan) return { x: cam.x, z: cam.z, rot: normDeg(cam.rot + pan * num(cam.moveDeg, 0)) }
  const arc = ARC_MOVES[move]
  if (arc) {
    const t = aimTarget(cam, items)
    if (!t) return null
    const a = rad(arc[0] * (arc[1] || num(cam.moveDeg, 0)))
    const vx = cam.x - t.x
    const vz = cam.z - t.z
    const x = t.x + vx * Math.cos(a) - vz * Math.sin(a)
    const z = t.z + vx * Math.sin(a) + vz * Math.cos(a)
    return { x: r3(x), z: r3(z), rot: normDeg(deg(Math.atan2(t.x - x, -(t.z - z)))) }
  }
  return { x: cam.x, z: cam.z, rot: cam.rot }
}

/** The shot's marks, and whether they make the plan's move (a still or undrawn move sits at the end pose). */
function cameraMarks(cam: PlanItem, items: PlanItem[], duration: number, warn: (s: string) => void): { marks: CameraMark[]; moves: boolean } {
  const label = labelOf(cam)
  const lens = num(cam.lens, CAMERA_DEFAULTS.lens)
  const focal = clamp(lens, LENS_RANGE[0], LENS_RANGE[1])
  if (focal !== lens) warn(`${label}: lens ${lens} mm clamped to ${focal} mm.`)
  const tiltDeg = num(cam.tilt, 0)
  const tilt = clamp(tiltDeg, -TILT_MAX, TILT_MAX)
  if (tilt !== tiltDeg) warn(`${label}: tilt clamped to ±${TILT_MAX}°.`)
  const y = num(cam.height, CAMERA_DEFAULTS.height)
  const mark = (x: number, z: number, panRad: number, time: number): CameraMark => createCameraMark({ x, y, z }, time, panRad, rad(tilt), focal)
  const end = (time: number): CameraMark => mark(cam.x, cam.z, -rad(cam.rot), time)
  const move = cam.move ?? 'static'
  const arc = ARC_MOVES[move]
  if (arc) {
    const t = aimTarget(cam, items)
    if (!t) {
      warn(`${label}: ${move} needs Aim at; built static.`)
      return { marks: [end(0)], moves: false }
    }
    const swing = arc[0] * (arc[1] || num(cam.moveDeg, 0))
    if (swing === 0) return { marks: [end(0)], moves: false }
    const n = Math.ceil(Math.abs(swing) / ARC_STEP)
    const vx = cam.x - t.x
    const vz = cam.z - t.z
    const marks: CameraMark[] = []
    for (let i = 0; i < n; i++) {
      const a = rad(swing * (1 - i / n))
      const x = t.x + vx * Math.cos(a) - vz * Math.sin(a)
      const z = t.z + vx * Math.sin(a) + vz * Math.cos(a)
      marks.push(mark(x, z, -Math.atan2(t.x - x, -(t.z - z)), r3((duration * i) / n)))
    }
    marks.push(end(duration))
    return { marks, moves: true }
  }
  // A still rail or pan, and a move the editor doesn't draw, sit at the end pose.
  // A prompt move (rack focus …) or the handheld rig has no path: the static marks are right and the shot names it.
  const pathless = ['prompt', 'rig'].includes(sharedMove(move)?.blockout ?? '')
  if (!(move in RAIL_MOVES || move in PAN_MOVES) && move !== 'static' && !pathless)
    warn(`${label}: ${move} is not drawn on the plan; built static. Lay it with apply_camera_move.`)
  const travel = RAIL_MOVES[move] ? num(cam.moveDist, 0) : PAN_MOVES[move] ? num(cam.moveDeg, 0) : 0
  if (travel === 0) return { marks: [end(0)], moves: pathless }
  const s = planMoveStart(cam, items)!
  return { marks: [mark(s.x, s.z, -rad(s.rot), 0), end(duration)], moves: true }
}

/* --------------------------------- cast ---------------------------------- */

function castMarks(it: PlanItem): ActorMark[] {
  const first = createActorMark({ x: it.x, y: 0, z: it.z }, 0)
  first.arriveHeading = -rad(it.rot)
  const marks = [first]
  let dist = 0
  let turns = 0
  let px = it.x
  let pz = it.z
  for (const p of it.path ?? []) {
    const step = Math.hypot(p[0]! - px, p[1]! - pz)
    if (step < 1e-6) turns++
    dist += step
    const m = createActorMark({ x: p[0]!, y: 0, z: p[1]! }, r3(dist / WALK_SPEED + turns * TURN_TIME))
    if (p.length > 2) m.arriveHeading = -rad(p[2]!)
    marks.push(m)
    px = p[0]!
    pz = p[1]!
  }
  return marks
}

/* --------------------------------- apply --------------------------------- */

/** Builds a plan into a copy of the scene; the input scene is never mutated. Throws on a malformed plan. */
export function applyFloorPlan(scene: Scene, input: unknown): { scene: Scene; result: ApplyResult } {
  const plan = normalizePlan(input)
  const next = structuredClone(scene)
  const warnings: string[] = []
  const warn = (s: string): void => {
    warnings.push(s)
  }
  const old = next.floorPlan ?? { plan: {}, ids: {}, shotIds: {} }
  const ids: Record<string, string> = {}
  const shotIds: Record<string, string> = {}
  const byId = new Map(next.entities.map((e) => [e.id, e]))
  if (next.blocking.length === 0) next.blocking.push({ id: PLAN_ID(next.id, 'take'), name: 'Master', tracks: [] })
  const take = next.blocking[0]!

  const upsert = (key: string, assetId: string, name: string, position: V3, rotationY: number, params?: Record<string, number | string>, label?: Label): Entity => {
    const id = PLAN_ID(next.id, key)
    let e = byId.get(id)
    if (!e) {
      e = createEntity(assetId, name, position)
      e.id = id
      next.entities.push(e)
      byId.set(id, e)
    }
    e.assetId = assetId
    e.name = name
    e.transform = { position, rotationY, scale: 1 }
    if (params) e.params = params
    else delete e.params
    if (label) e.label = label
    else delete e.label
    ids[key] = id
    return e
  }

  // Openings → cuts on their walls.
  const cuts: WallCut[][] = plan.walls.map(() => [])
  for (const it of plan.items) {
    if (!isOpening(it)) continue
    let wi = it.wall
    if (wi !== undefined && (!Number.isInteger(wi) || wi < 0 || wi >= plan.walls.length)) {
      warn(`${labelOf(it) || it.type}: wall index ${wi} out of range; no cut.`)
      continue
    }
    if (wi === undefined) wi = wallUnder(plan.walls, it.x, it.z)
    if (wi < 0) continue
    const f = wallFrame(plan.walls[wi]!)
    const [bottom, top] = OPENINGS[it.type]!
    cuts[wi]!.push({ at: (it.x - f.cx) * f.ux + (it.z - f.cz) * f.uz, w: num(it.w, 1), bottom, top })
  }

  plan.walls.forEach((w, i) => {
    const f = wallFrame(w)
    const params = { length: r3(f.length), thickness: w.t, height: plan.wallHeight, cuts: formatCuts(cuts[i]!) }
    upsert(`wall#${i}`, SET_WALL, `Wall ${i + 1}`, { x: f.cx, y: 0, z: f.cz }, -Math.atan2(f.uz, f.ux), params)
  })

  const keys = planKeys(plan.items)
  let cast = 0
  let longest = 0
  const castIds = new Map<PlanItem, string>()
  plan.items.forEach((it, i) => {
    if (isOpening(it) || isCamera(it)) return
    const key = keys[i]!
    const label = labelOf(it)
    const name = label || it.type
    const pos = { x: it.x, y: 0, z: it.z }
    const heading = -rad(it.rot)
    const asset = typeof it.asset === 'string' && ASSET_IDS.has(it.asset) ? it.asset : undefined
    if (isCast(it)) {
      const e = upsert(key, asset ?? CAST_ASSET, name, pos, heading, undefined, { text: label, color: typeof it.color === 'string' ? it.color : PIECE_GREY })
      cast++
      castIds.set(it, e.id)
      take.tracks = take.tracks.filter((t) => t.entityId !== e.id)
      if (it.path) {
        const marks = castMarks(it)
        longest = Math.max(longest, marks[marks.length - 1]!.time)
        take.tracks.push({ entityId: e.id, marks })
      }
      return
    }
    const pieceLabel = label ? { text: label, color: PIECE_GREY } : undefined
    const seat = asset ?? SEATS[it.type]
    if (seat) {
      upsert(key, seat, name, pos, heading, undefined, pieceLabel)
      return
    }
    if (!KNOWN_TYPES.has(it.type) && (it.w === undefined || it.d === undefined)) warn(`Unknown type "${it.type}" built as a block.`)
    const params = { w: num(it.w, 1), d: num(it.d, 1), h: num(it.h, 0.75), shape: it.shape === 'round' ? 'cylinder' : 'box', type: it.type }
    upsert(key, SET_BLOCK, name, pos, heading, params, pieceLabel)
  })

  const oldShots = new Set(Object.values(old.shotIds))
  plan.items.forEach((it, i) => {
    if (!isCamera(it)) return
    const key = keys[i]!
    const label = labelOf(it)
    const id = old.shotIds[key] ?? PLAN_ID(next.id, key)
    let shot = next.shots.find((s) => s.id === id)
    if (!shot) {
      shot = createShot(next, label || 'Camera')
      shot.id = id
      shot.duration = clamp(Math.ceil(longest), SHOT_MIN, SHOT_MAX)
      next.shots.push(shot)
    }
    shot.cameraName = label
    shot.aspect = typeof it.aspect === 'string' && it.aspect in ASPECT_RATIOS ? (it.aspect as AspectId) : '16:9'
    shot.camera.sensorId = typeof it.sensor === 'string' && it.sensor in SENSORS ? (it.sensor as SensorId) : 'super35'
    const move = typeof it.move === 'string' ? it.move : 'static'
    const laid = cameraMarks(it, plan.items, shot.duration, warn)
    shot.camera.marks = laid.marks
    // camera.move (which the prompt names) is the plan's move only when the marks make it, or it is a prompt or rig move.
    if (move === 'static' || laid.moves) shot.camera.move = move
    else delete shot.camera.move
    if (sharedMove(move)?.blockout === 'rig') {
      shot.camera.rig = 'handheld'
      shot.camera.rigIntensity = 0.5
    }
    const aimed = aimedItem(it, plan.items, isCast)
    if (aimed?.path && castIds.has(aimed)) shot.camera.trackEntityId = castIds.get(aimed)
    else delete shot.camera.trackEntityId
    if (typeof it.words === 'string' && it.words) shot.notes = it.words
    else delete shot.notes
    shotIds[key] = id
    oldShots.delete(id)
  })

  // What left the plan goes, with its tracks; nothing the plan doesn't own is touched.
  const owned = new Set(Object.values(ids))
  const gone = new Set(Object.values(old.ids).filter((id) => !owned.has(id)))
  next.entities = next.entities.filter((e) => !gone.has(e.id))
  for (const b of next.blocking) b.tracks = b.tracks.filter((t: EntityTrack) => !gone.has(t.entityId))
  next.shots = next.shots.filter((s) => !oldShots.has(s.id))
  if (next.shots.length === 0) next.shots.push(createShot(next, `${next.number}A`)) // a scene keeps at least one shot

  next.floorPlan = { plan, ids, shotIds }
  const result = { entities: owned.size, walls: plan.walls.length, cast, shots: Object.keys(shotIds).length, warnings }
  return { scene: next, result }
}

/* ---------------------------------- read --------------------------------- */

const readRot = (rotationY: number): number => normDeg(-deg(rotationY))

function readPath(scene: Scene, entityId: string): number[][] | undefined {
  const marks = scene.blocking[0]?.tracks.find((t) => t.entityId === entityId)?.marks ?? []
  const path = marks.slice(1).map((m) => {
    const p = [r3(m.position.x), r3(m.position.z)]
    if (m.arriveHeading !== undefined) p.push(readRot(m.arriveHeading))
    return p
  })
  return path.length > 0 ? path : undefined
}

function readCamera(it: PlanItem, shot: Shot): void {
  const m = shot.camera.marks[shot.camera.marks.length - 1]
  if (!m) return
  it.x = r3(m.position.x)
  it.z = r3(m.position.z)
  it.height = r3(m.position.y)
  it.rot = readRot(m.pan)
  const tilt = r3(deg(m.tilt))
  const lens = r3(m.focalLength)
  const storedTilt = num(it.tilt, 0)
  const storedLens = num(it.lens, CAMERA_DEFAULTS.lens)
  it.tilt = r3(clamp(storedTilt, -TILT_MAX, TILT_MAX)) === tilt ? storedTilt : tilt
  it.lens = r3(clamp(storedLens, LENS_RANGE[0], LENS_RANGE[1])) === lens ? storedLens : lens
}

/** The scene as a JSON v2 plan: the applied plan with every owned pose read back, or a plan read from scratch. */
export function getFloorPlan(scene: Scene): PlanV2 {
  const doc = scene.floorPlan
  let plan: PlanV2 | null = null
  if (doc) {
    try {
      plan = normalizePlan(doc.plan)
    } catch {
      plan = null
    }
  }
  if (!doc || !plan) return readScene(scene)
  const byId = new Map(scene.entities.map((e) => [e.id, e]))

  const wallMap = new Map<number, number>()
  const walls: PlanWall[] = []
  plan.walls.forEach((w, i) => {
    const e = byId.get(doc.ids[`wall#${i}`] ?? '')
    if (!e) return
    const a = -e.transform.rotationY
    const half = num(e.params?.length, wallFrame(w).length) / 2
    const { x, z } = e.transform.position
    Object.assign(w, {
      x1: r3(x - half * Math.cos(a)),
      z1: r3(z - half * Math.sin(a)),
      x2: r3(x + half * Math.cos(a)),
      z2: r3(z + half * Math.sin(a)),
      t: r3(num(e.params?.thickness, w.t))
    })
    wallMap.set(i, walls.length)
    walls.push(w)
  })

  const keys = planKeys(plan.items)
  const items: PlanItem[] = []
  plan.items.forEach((it, i) => {
    const key = keys[i]!
    if (isCamera(it)) {
      const shot = scene.shots.find((s) => s.id === doc.shotIds[key])
      if (!shot) return
      readCamera(it, shot)
    } else if (!isOpening(it)) {
      const e = byId.get(doc.ids[key] ?? '')
      if (!e) return
      it.x = r3(e.transform.position.x)
      it.z = r3(e.transform.position.z)
      it.rot = readRot(e.transform.rotationY)
      if (isCast(it)) {
        const path = readPath(scene, e.id)
        if (path) it.path = path
        else delete it.path
      }
    } else if (typeof it.wall === 'number' && Number.isInteger(it.wall) && it.wall >= 0 && it.wall < plan!.walls.length) {
      const wi = wallMap.get(it.wall)
      if (wi === undefined) delete it.wall
      else it.wall = wi
    }
    items.push(it)
  })
  plan.walls = walls
  plan.items = items
  return plan
}

function readScene(scene: Scene): PlanV2 {
  const walls: PlanWall[] = []
  const items: PlanItem[] = []
  let wallHeight = 0
  for (const e of scene.entities) {
    if (e.heldBy || e.attachedTo) continue
    const { position: p, rotationY, scale } = e.transform
    const k = scale > 0 ? scale : 1
    const base = { label: e.label?.text || e.name, x: r3(p.x), z: r3(p.z) }
    if (e.assetId === SET_WALL) {
      const length = num(e.params?.length, 1) * k
      const a = -rotationY
      walls.push({
        x1: r3(p.x - (length / 2) * Math.cos(a)),
        z1: r3(p.z - (length / 2) * Math.sin(a)),
        x2: r3(p.x + (length / 2) * Math.cos(a)),
        z2: r3(p.z + (length / 2) * Math.sin(a)),
        t: r3(num(e.params?.thickness, 0.3) * k)
      })
      wallHeight = Math.max(wallHeight, num(e.params?.height, 3) * k)
      continue
    }
    const spec = assetSpec(e.assetId)
    const rot = readRot(rotationY)
    if (e.assetId === SET_BLOCK) {
      const it: PlanItem = { type: String(e.params?.type ?? 'other'), ...base, w: r3(num(e.params?.w, 1) * k), d: r3(num(e.params?.d, 1) * k), rot, h: r3(num(e.params?.h, 0.75) * k) }
      if (e.params?.shape === 'cylinder') it.shape = 'round'
      items.push(it)
      continue
    }
    if (spec.category === 'people') {
      const it: PlanItem = { type: 'person', ...base, w: 0.5, d: 0.5, rot }
      if (e.label?.color) it.color = e.label.color
      if (e.assetId !== CAST_ASSET) it.asset = e.assetId
      const path = readPath(scene, e.id)
      if (path) it.path = path
      items.push(it)
      continue
    }
    const size = r3(spec.footprint * k)
    const seat = SEAT_TYPES.get(e.assetId)
    const it: PlanItem = { type: seat ?? 'other', ...base, w: size, d: size, rot, h: r3(spec.height * k) }
    if (!seat) it.asset = e.assetId
    items.push(it)
  }
  for (const shot of scene.shots) {
    if (shot.camera.marks.length === 0) continue
    const it: PlanItem = { type: 'camera', label: shot.cameraName || shot.name, x: 0, z: 0, w: 0.5, d: 0.5, rot: 0, ...CAMERA_DEFAULTS }
    it.sensor = shot.camera.sensorId
    it.aspect = shot.aspect
    readCamera(it, shot)
    if (shot.notes) it.words = shot.notes
    items.push(it)
  }
  return { floorplan: scene.name, version: 2, wallHeight: r3(wallHeight || 3), walls, items, notes: [], strokes: [] }
}
