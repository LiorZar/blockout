// Fork addition (2026): bodies and props in the set (the collision check); see MODIFICATIONS.md.
/**
 * Bodies and moving props inside the set, as the Scene 4 auditor judged them
 * (`.maestro/tlp-scene4/tools/live.spec.ts`, section 4): a surface point of a
 * body (or of a moving prop) inside a set piece, 1 cm or deeper, fails.
 * Feet below 5 cm count only under a surface (a chair rung, a table) — a
 * floor slab they stand on does not. A sitting body's seat (the piece under
 * its pelvis) is expected contact. A prop and the hand that holds it skip
 * each other. A body inside another body's torso is reported as contact.
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import { bodyVolumes, TORSO_PARTS, type BodyVolumes } from './body'
import { insideDepth, surfaceAbove, surfaceBelow, type TriMesh } from './mesh'
import type { FinalPose } from '../mocap/final-pose'
import type { BlockingTake, Entity, EntityState, V3 } from '../types'

/** A set piece: a static piece in world space, or a moving one (a prop with marks or a hold) in its entity's own space. */
export interface SetPiece {
  entityId: string
  name: string
  mesh: TriMesh
  moving?: true
}

export interface CollisionSet {
  key: string
  pieces: SetPiece[]
}

export interface SetRow {
  a: string
  b: string
  overlapCm: number
  points: number
  deepestAt: V3
  /** The seat a sitting body sits on. */
  expectedContact?: true
  /** A body in another body (reported; never a failure). */
  bodyContact?: true
}

export const SET_LIMIT = 0.01
const FEET = 0.05
const SPACING = 0.03

/** A posed body's surface points in the world. */
export function bodySamples(vol: BodyVolumes, pose: FinalPose): V3[] {
  return vol.surface(pose.frames, pose.pose).map(pose.world)
}

interface Placed {
  piece: SetPiece
  toLocal: (w: V3) => V3
  toWorld: (l: V3) => V3
  scale: number
  min: V3
  max: V3
}

/** A piece where it renders: a moving one is posed as SceneManager poses its root (YXZ: tilt, heading; then position and scale). */
function place(piece: SetPiece, st: EntityState | undefined, scale: number): Placed {
  if (!piece.moving || !st) return { piece, toLocal: (w) => w, toWorld: (l) => l, scale: 1, min: piece.mesh.min, max: piece.mesh.max }
  const ch = Math.cos(st.heading)
  const sh = Math.sin(st.heading)
  const ct = Math.cos(st.propTilt ?? 0)
  const stt = Math.sin(st.propTilt ?? 0)
  const p = st.position
  const toWorld = (l: V3): V3 => {
    const y = (l.y * ct - l.z * stt) * scale
    const z = (l.y * stt + l.z * ct) * scale
    const x = l.x * scale
    return { x: p.x + x * ch + z * sh, y: p.y + y, z: p.z - x * sh + z * ch }
  }
  const toLocal = (w: V3): V3 => {
    const dx = w.x - p.x
    const dz = w.z - p.z
    const x = (dx * ch - dz * sh) / scale
    const z = (dx * sh + dz * ch) / scale
    const y = (w.y - p.y) / scale
    return { x, y: y * ct + z * stt, z: -y * stt + z * ct }
  }
  const { min: a, max: b } = piece.mesh
  const min = { x: Infinity, y: Infinity, z: Infinity }
  const max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (let i = 0; i < 8; i++) {
    const w = toWorld({ x: i & 1 ? b.x : a.x, y: i & 2 ? b.y : a.y, z: i & 4 ? b.z : a.z })
    min.x = Math.min(min.x, w.x)
    min.y = Math.min(min.y, w.y)
    min.z = Math.min(min.z, w.z)
    max.x = Math.max(max.x, w.x)
    max.y = Math.max(max.y, w.y)
    max.z = Math.max(max.z, w.z)
  }
  return { piece, toLocal, toWorld, scale, min, max }
}

/** A mesh's surface points (local), ≤ SPACING apart on each triangle, at most `cap` of them. */
function meshSamples(m: TriMesh, cap = 4000): V3[] {
  const T = m.tris
  const out: V3[] = []
  for (let i = 0; i + 8 < T.length && out.length < cap; i += 9) {
    const a = { x: T[i]!, y: T[i + 1]!, z: T[i + 2]! }
    const b = { x: T[i + 3]!, y: T[i + 4]!, z: T[i + 5]! }
    const c = { x: T[i + 6]!, y: T[i + 7]!, z: T[i + 8]! }
    const edge = Math.max(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z), Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z))
    const k = Math.min(12, Math.max(1, Math.ceil(edge / SPACING)))
    for (let u = 0; u <= k; u++)
      for (let v = 0; u + v <= k; v++) {
        const w = k - u - v
        out.push({ x: (a.x * u + b.x * v + c.x * w) / k, y: (a.y * u + b.y * v + c.y * w) / k, z: (a.z * u + b.z * v + c.z * w) / k })
      }
  }
  return out
}

const inBox = (p: V3, min: V3, max: V3): boolean => p.x >= min.x && p.y >= min.y && p.z >= min.z && p.x <= max.x && p.y <= max.y && p.z <= max.z

/** The prop ↔ holder pairs of the scene and the take ("a|b", both ways). */
function heldPairs(entities: readonly Entity[], take: BlockingTake | undefined): Set<string> {
  const out = new Set<string>()
  const add = (a: string, b: string): void => {
    out.add(`${a}|${b}`)
    out.add(`${b}|${a}`)
  }
  for (const e of entities) {
    if (e.heldBy) add(e.id, e.heldBy.entityId)
    for (const h of e.holds ?? []) add(e.id, h.by)
  }
  for (const tr of take?.tracks ?? []) for (const h of tr.holds ?? []) add(tr.entityId, h.by)
  return out
}

/** Sitting: the procedural sit, or a clip that sits on a seat top (`ClipState.seat`). */
const sits = (st: EntityState): boolean => st.gait === 'sit' || st.clip?.seat !== undefined || st.clip?.from?.seat !== undefined

/** A seat piece with a footprint larger than this (m²) is a set with its seats built in (one imported mesh). */
const SEAT_AREA = 2.5
/** In such a piece only the seat itself is expected: within this of the pelvis across the floor (m)… */
const SEAT_REACH = 0.5
/** …and no lower than this under the seat top (m), so shins in a table shelf of the same mesh still fail. */
const SEAT_DROP = 0.05

/** Every body and moving prop in the set (and bodies in each other), one row per pair at 1 cm or deeper. */
export function setCollisions(
  set: CollisionSet,
  scene: { entities: readonly Entity[] },
  states: EntityState[],
  poses: Map<string, FinalPose>,
  take?: BlockingTake
): SetRow[] {
  const byId = new Map(scene.entities.map((e) => [e.id, e]))
  const stateOf = new Map(states.map((s) => [s.entityId, s]))
  const held = heldPairs(scene.entities, take)
  const placed = set.pieces.map((p) => place(p, stateOf.get(p.entityId), byId.get(p.entityId)?.transform.scale ?? 1))
  const rows: SetRow[] = []

  interface Mover {
    id: string
    samples: V3[]
    person: boolean
    seat?: string
    /** The seat under the pelvis when its piece is a whole set: where the expected contact is. */
    zone?: V3
    /** The samples' bounds. */
    lo: V3
    hi: V3
  }
  const bounded = (m: Omit<Mover, 'lo' | 'hi'>): Mover => {
    const lo = { x: Infinity, y: Infinity, z: Infinity }
    const hi = { x: -Infinity, y: -Infinity, z: -Infinity }
    for (const p of m.samples) {
      lo.x = Math.min(lo.x, p.x)
      lo.y = Math.min(lo.y, p.y)
      lo.z = Math.min(lo.z, p.z)
      hi.x = Math.max(hi.x, p.x)
      hi.y = Math.max(hi.y, p.y)
      hi.z = Math.max(hi.z, p.z)
    }
    return { ...m, lo, hi }
  }
  const movers: Mover[] = []
  const bodies: { id: string; vol: BodyVolumes; pose: FinalPose }[] = []
  for (const [id, pose] of poses) {
    const e = byId.get(id)
    const st = stateOf.get(id)
    if (!e || !st) continue
    const vol = bodyVolumes(e.assetId, e.params)
    bodies.push({ id, vol, pose })
    let seat: string | undefined
    let zone: V3 | undefined
    if (sits(st)) {
      let top = -Infinity
      let under: Placed | undefined
      for (const pl of placed) {
        if (pl.piece.entityId === id) continue
        const q = pl.toLocal(pose.points.pelvis)
        const below = surfaceBelow(pl.piece.mesh, q)
        if (below === null) continue
        const y = pl.toWorld({ ...q, y: below }).y
        if (y > top) {
          top = y
          seat = pl.piece.entityId
          under = pl
        }
      }
      if (under && (under.max.x - under.min.x) * (under.max.z - under.min.z) > SEAT_AREA) zone = { x: pose.points.pelvis.x, y: top, z: pose.points.pelvis.z }
    }
    movers.push(bounded({ id, samples: bodySamples(vol, pose), person: true, seat, zone }))
  }
  for (const pl of placed) if (pl.piece.moving) movers.push(bounded({ id: pl.piece.entityId, samples: meshSamples(pl.piece.mesh).map(pl.toWorld), person: false }))

  for (const m of movers) {
    for (const pl of placed) {
      const b = pl.piece.entityId
      if (b === m.id || held.has(`${m.id}|${b}`)) continue
      if (m.hi.x < pl.min.x || m.hi.y < pl.min.y || m.hi.z < pl.min.z || m.lo.x > pl.max.x || m.lo.y > pl.max.y || m.lo.z > pl.max.z) continue
      const zone = m.seat === b ? m.zone : undefined
      let worst = 0
      let n = 0
      let at: V3 | undefined
      for (const p of m.samples) {
        if (!inBox(p, pl.min, pl.max)) continue
        if (zone && p.y >= zone.y - SEAT_DROP && Math.hypot(p.x - zone.x, p.z - zone.z) <= SEAT_REACH) continue
        const q = pl.toLocal(p)
        const d = insideDepth(pl.piece.mesh, q) * pl.scale
        if (d <= 0) continue
        if (m.person && p.y < FEET) {
          const above = surfaceAbove(pl.piece.mesh, q)
          if (above === null || pl.toWorld({ ...q, y: above }).y <= FEET) continue
        }
        n++
        if (d > worst) {
          worst = d
          at = p
        }
      }
      if (worst <= SET_LIMIT || !at) continue
      rows.push({ a: m.id, b, overlapCm: Math.round(worst * 1000) / 10, points: n, deepestAt: at, ...(m.seat === b && !zone ? { expectedContact: true as const } : {}) })
    }
  }

  for (const a of movers) {
    if (!a.person) continue
    for (const o of bodies) {
      if (o.id === a.id) continue
      let worst = 0
      let n = 0
      let at: V3 | undefined
      const c = o.pose.points.chest
      const reach = 0.9 * o.pose.scale
      for (const p of a.samples) {
        if (Math.abs(p.x - c.x) > reach || Math.abs(p.y - c.y) > reach || Math.abs(p.z - c.z) > reach) continue
        const q = o.pose.toLocal(p)
        let d = 0
        for (const t of TORSO_PARTS) d = Math.max(d, o.vol.depth(t, q, o.pose.frames, o.pose.pose) * o.pose.scale)
        if (d <= 0) continue
        n++
        if (d > worst) {
          worst = d
          at = p
        }
      }
      if (worst <= SET_LIMIT || !at) continue
      rows.push({ a: a.id, b: o.id, overlapCm: Math.round(worst * 1000) / 10, points: n, deepestAt: at, bodyContact: true })
    }
  }
  return rows
}
