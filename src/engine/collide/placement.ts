// Fork addition (2026): a body's spot against the set (the Drama Director's placement, floor-plan and MCP warnings); see MODIFICATIONS.md.
/**
 * `bodyInSet`: a body at a spot in its gait's rest pose, as the set check
 * judges it (`setCollisions`); floor plans and MCP moves report it, never
 * move it.
 *
 * `clearSpot`: where a body stands still (a start, a walk's end): its rest pose and, for
 * a bot, its idle clip through one loop (the hold sways inside that
 * envelope), with a walk's arrival (`arrivalCloud`: its last steps and its
 * settle, as the evaluator plays them) at a walk's end, checked against the set's static pieces as the set check judges
 * a body (`setCollisions`: 1 cm or deeper fails; feet on a floor slab do not
 * count). A failing spot moves to the first spot on rings 2 cm apart out to
 * 30 cm, 16 directions from the body's back round, where no point of the
 * envelope is inside a piece; with none, it stays and says how deep it is.
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import { ShotEvaluator } from '../evaluate'
import { mocapClip } from '../mocap/clip'
import { finalSampler } from '../mocap/final-pose'
import { createScene } from '../schema'
import { personDims, toWorld } from '../skeleton'
import type { ActorMark, Entity, EntityState, GaitId, V3 } from '../types'
import { bodyVolumes } from './body'
import { insideDepth, surfaceAbove } from './mesh'
import { bodySamples, setCollisions, SET_LIMIT, type CollisionSet, type SetPiece, type SetRow } from './set'

/** A travel gait's rest is a stand; a sit, a lie or a fall has no rest pose without its seat or its ground (not checked). */
const REST: Partial<Record<GaitId, GaitId>> = { walk: 'stand', jog: 'stand', run: 'stand', gesture: 'stand' }
const UNPOSED = new Set<GaitId>(['sit', 'lie', 'fall'])

/** A body at a spot in its gait's rest pose: its rows against the set's static pieces (1 cm or deeper). */
export function bodyInSet(set: CollisionSet, entity: Entity, at: { position: V3; heading: number; gait: GaitId }): SetRow[] {
  if (UNPOSED.has(at.gait)) return []
  const gait = REST[at.gait] ?? at.gait
  const placed: Entity = { ...entity, transform: { ...entity.transform, position: at.position, rotationY: at.heading } }
  const st: EntityState = { entityId: entity.id, position: at.position, heading: at.heading, gait, distanceTravelled: 0, speed: 0 }
  const pose = finalSampler(placed)(st, { gait, phase: 0, speed: 0, distance: 0, time: 0, scale: entity.transform.scale })
  const pieces = set.pieces.filter((p) => !p.moving && p.entityId !== entity.id)
  return setCollisions({ key: set.key, pieces }, { entities: [placed] }, [st], new Map([[entity.id, pose]])).filter((r) => r.a === entity.id && !r.expectedContact && !r.bodyContact)
}

/** "<who> stands 2.4 cm into <piece>" for the deepest row, or undefined. */
export function inSetWarning(set: CollisionSet, who: string, rows: SetRow[]): string | undefined {
  const worst = rows.reduce<SetRow | undefined>((a, r) => (!a || r.overlapCm > a.overlapCm ? r : a), undefined)
  return worst && `${who} stands ${worst.overlapCm.toFixed(1)} cm into ${set.pieces.find((p) => p.entityId === worst.b)?.name ?? worst.b}`
}

export interface SpotBody {
  assetId: string
  params?: Record<string, number | string>
  scale?: number
}

export type Spot =
  | { at: V3; moved: 0 }
  | { at: V3; moved: number; piece: string }
  | { at: V3; moved: 0; piece: string; overlapCm: number }

const RING = 0.02
const RINGS = 15
const DIRECTIONS = 16
/** The idle clip's samples through one loop. */
const IDLE_SAMPLES = 8
/** The envelope's points, one per cell of this size. */
const GRID = 0.01
/** Feet below this count only under a surface (as `setCollisions`). */
const FEET = 0.05

/** A body's surface at rest and through its idle, at the origin facing `heading`, one point per 1 cm cell. */
function envelope(body: SpotBody, heading: number): V3[] {
  const o = { x: 0, y: 0, z: 0 }
  const entity: Entity = { id: 'spot', assetId: body.assetId, name: 'spot', params: body.params, transform: { position: o, rotationY: heading, scale: body.scale ?? 1 } }
  const st: EntityState = { entityId: 'spot', position: o, heading, gait: 'stand', distanceTravelled: 0, speed: 0 }
  const sample = finalSampler(entity)
  const vol = bodyVolumes(body.assetId, body.params)
  const base = { gait: 'stand' as const, phase: 0, speed: 0, distance: 0, time: 0, scale: body.scale ?? 1 }
  const idle = personDims(body.assetId, body.params).mocap ? mocapClip('idle') : undefined
  const inputs = [base, ...(idle ? Array.from({ length: IDLE_SAMPLES }, (_, k) => ({ ...base, clip: { id: idle.id, t: (k * idle.duration) / IDLE_SAMPLES } })) : [])]
  const cells = new Map<string, V3>()
  for (const input of inputs)
    for (const p of bodySamples(vol, sample(st, input))) {
      const key = `${Math.round(p.x / GRID)},${Math.round(p.y / GRID)},${Math.round(p.z / GRID)}`
      if (!cells.has(key)) cells.set(key, p)
    }
  return [...cells.values()]
}

/** A walk's arrival: before its arrival mark and after it (s), and the samples a second. */
const ARRIVE_BEFORE = 0.4
const ARRIVE_AFTER = 0.35
const ARRIVE_RATE = 24

/**
 * A walk's arrival as the evaluator plays it: the body's surface over its
 * last steps and its settle (`ARRIVE_BEFORE` before the walk's last mark to
 * `ARRIVE_AFTER` after it), relative to where it stops, one point per 1 cm
 * cell. `marks` is the walk (a departure and an arrival, its walk clips on it).
 */
export function arrivalCloud(body: SpotBody, marks: readonly ActorMark[]): V3[] {
  const end = marks.at(-1)!
  const scene = createScene(1)
  const shot = scene.shots[0]!
  const entity: Entity = { id: 'spot', assetId: body.assetId, name: 'spot', params: body.params, transform: { position: { ...marks[0]!.position }, rotationY: 0, scale: body.scale ?? 1 } }
  scene.entities = [entity]
  scene.blocking = [{ id: 'arrive', name: 'arrive', performanceStart: 0, tracks: [{ entityId: entity.id, marks: marks.map((m) => ({ ...m, position: { ...m.position } })) }] }]
  const ev = new ShotEvaluator(scene, { ...shot, blockingTakeId: 'arrive', duration: end.time + ARRIVE_AFTER + 1 })
  const vol = bodyVolumes(body.assetId, body.params)
  const cells = new Map<string, V3>()
  const n = Math.round((ARRIVE_BEFORE + ARRIVE_AFTER) * ARRIVE_RATE)
  for (let i = 0; i <= n; i++) {
    const t = Math.max(0, end.time - ARRIVE_BEFORE + i / ARRIVE_RATE)
    const states = ev.evaluateEntities(t)
    const pose = ev.finalPoseAt(entity.id, t, states)
    if (!pose) continue
    for (const q of bodySamples(vol, pose)) {
      const p = { x: q.x - end.position.x, y: q.y, z: q.z - end.position.z }
      const key = `${Math.round(p.x / GRID)},${Math.round(p.y / GRID)},${Math.round(p.z / GRID)}`
      if (!cells.has(key)) cells.set(key, p)
    }
  }
  return [...cells.values()]
}

/** The deepest a cloud moved to `at` goes into a piece (0 when clear); stops at `enough`. */
function depthIn(piece: SetPiece, cloud: V3[], at: V3, enough = Infinity): number {
  const { min, max } = piece.mesh
  let worst = 0
  for (const c of cloud) {
    const p = { x: c.x + at.x, y: c.y + at.y, z: c.z + at.z }
    if (p.x < min.x || p.y < min.y || p.z < min.z || p.x > max.x || p.y > max.y || p.z > max.z) continue
    const d = insideDepth(piece.mesh, p)
    if (d <= worst) continue
    if (p.y < FEET) {
      const above = surfaceAbove(piece.mesh, p)
      if (above === null || above <= FEET) continue
    }
    worst = d
    if (worst >= enough) break
  }
  return worst
}

/**
 * A body's standing spot: as it is when clear, the nearest clear spot within 30 cm (that `ok` accepts), or as it is with its overlap.
 * `arrival` (a walk's end): the walk's arrival too (`arrivalCloud`), moved with the spot.
 */
export function clearSpot(set: CollisionSet, body: SpotBody, at: V3, heading: number, ignore: ReadonlySet<string> = new Set(), ok: (p: V3) => boolean = () => true, arrival: readonly V3[] = []): Spot {
  const pieces = set.pieces.filter((p) => !p.moving && !ignore.has(p.entityId))
  if (!pieces.length) return { at, moved: 0 }
  const cloud = [...envelope(body, heading), ...arrival]
  let hit: { piece: string; depth: number } | undefined
  for (const piece of pieces) {
    const depth = depthIn(piece, cloud, at)
    if (depth > SET_LIMIT && (!hit || depth > hit.depth)) hit = { piece: piece.name, depth }
  }
  if (!hit) return { at, moved: 0 }
  const back = toWorld({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, heading, 1)
  const a0 = Math.atan2(back.z, back.x)
  for (let r = 1; r <= RINGS; r++)
    for (let d = 0; d < DIRECTIONS; d++) {
      const a = a0 + (d * 2 * Math.PI) / DIRECTIONS
      const p = { x: at.x + Math.cos(a) * r * RING, y: at.y, z: at.z + Math.sin(a) * r * RING }
      if (pieces.every((piece) => depthIn(piece, cloud, p, 1e-9) === 0) && ok(p)) return { at: p, moved: r * RING, piece: hit.piece }
    }
  return { at, moved: 0, piece: hit.piece, overlapCm: Math.round(hit.depth * 1000) / 10 }
}
