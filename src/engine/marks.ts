// Fork addition (2026): editing marks as a group on the timeline (move, copy, paste, snap); see MODIFICATIONS.md.
/**
 * A shot's lanes are its camera's marks and its take's tracks. Everything here
 * works on marks by id across lanes and is PURE: the callers pass a document
 * they may change (`store.mutate`) or only read.
 */
import { newId } from './ids'
import { shotIn } from './shots'
import type { ActorMark, CameraMark, MarkBase, Scene, V3 } from './types'

export type LaneId = string | 'camera'

export interface MarkLane {
  id: LaneId
  marks: MarkBase[]
}

/** The lanes of a scene's shot, the camera first. */
export function markLanes(scene: Scene | null | undefined, shotId: string | null | undefined): MarkLane[] {
  const shot = shotIn(scene, shotId)
  if (!scene || !shot) return []
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  return [{ id: 'camera', marks: shot.camera.marks }, ...(take?.tracks.map((t) => ({ id: t.entityId, marks: t.marks })) ?? [])]
}

/** The shift nearest `dt` that keeps these marks inside the shot (marks already past its end only move back). */
export function clampShift(marks: MarkBase[], dt: number, duration: number): number {
  if (marks.length === 0) return 0
  const first = Math.min(...marks.map((m) => m.time))
  const last = Math.max(...marks.map((m) => m.time + m.hold))
  return Math.min(Math.max(dt, -first), Math.max(0, duration - last))
}

/** Move marks in time, each by the same shift, to the microsecond. */
export function shiftMarks(lanes: MarkLane[], ids: ReadonlySet<string>, dt: number): void {
  for (const lane of lanes) for (const m of lane.marks) if (ids.has(m.id)) m.time = Math.max(0, Math.round((m.time + dt) * 1e6) / 1e6)
}

/** `time` on the shot's frame grid. */
export function onFrame(time: number, fps: number): number {
  return Math.round((Math.round(time * fps) / fps) * 1e6) / 1e6
}

/** `time` pulled onto the nearest target within `reach` seconds, else onto the frame grid. */
export function snapTime(time: number, targets: Iterable<number>, reach: number, fps: number): number {
  let best: number | null = null
  for (const t of targets) if (Math.abs(t - time) <= reach && (best === null || Math.abs(t - time) < Math.abs(best - time))) best = t
  return best ?? onFrame(time, fps)
}

/** Marks lifted from a shot, their times from the first one. */
export interface MarkClip {
  lanes: MarkLane[]
}

export function copyMarks(lanes: MarkLane[], ids: ReadonlySet<string>): MarkClip | null {
  const picked = lanes.map((lane) => ({ id: lane.id, marks: structuredClone(lane.marks.filter((m) => ids.has(m.id))) })).filter((lane) => lane.marks.length > 0)
  if (picked.length === 0) return null
  const start = Math.min(...picked.flatMap((lane) => lane.marks.map((m) => m.time)))
  for (const lane of picked) for (const m of lane.marks) m.time -= start
  return { lanes: picked }
}

/** Another performer's lane to paste one lane of marks into, and where that performer stands then. */
export interface PasteInto {
  entityId: string
  position: V3
}

/**
 * Put copied marks into a scene's shot from `at` on, with new ids: into their own lanes (made again when gone, while
 * the performer is still there), or one performer's into another's (`into`), the path moved to start where that one
 * stands. Marks past the shot's end are left out and counted.
 */
export function pasteMarks(scene: Scene, shotId: string, clip: MarkClip, at: number, into?: PasteInto): { ids: string[]; left: number } {
  const shot = shotIn(scene, shotId)
  const take = scene.blocking.find((b) => b.id === shot?.blockingTakeId)
  const ids: string[] = []
  let left = 0
  if (!shot || !take) return { ids, left }
  for (const lane of clip.lanes) {
    const moved = into && clip.lanes.length === 1 && lane.id !== 'camera' ? into : undefined
    const id = moved?.entityId ?? lane.id
    if (id !== 'camera' && !scene.entities.some((e) => e.id === id)) {
      left += lane.marks.length
      continue
    }
    const first = lane.marks.reduce((a, b) => (b.time < a.time ? b : a))
    const shift = moved ? { x: moved.position.x - first.position.x, z: moved.position.z - first.position.z } : { x: 0, z: 0 }
    const fresh: MarkBase[] = []
    for (const m of structuredClone(lane.marks)) {
      m.time = Math.round((m.time + at) * 1e6) / 1e6
      if (m.time > shot.duration + 1e-6) {
        left++
        continue
      }
      m.id = newId(id === 'camera' ? 'cmark' : 'mark')
      m.position = { x: m.position.x + shift.x, y: m.position.y, z: m.position.z + shift.z }
      if (m.via) m.via = m.via.map((v) => ({ x: v.x + shift.x, y: v.y, z: v.z + shift.z }))
      fresh.push(m)
      ids.push(m.id)
    }
    if (fresh.length === 0) continue
    if (id === 'camera') {
      shot.camera.marks.push(...(fresh as CameraMark[]))
      delete shot.camera.move // the path is no longer the move's
      continue
    }
    let track = take.tracks.find((t) => t.entityId === id)
    if (!track) take.tracks.push((track = { entityId: id, marks: [] }))
    track.marks.push(...(fresh as ActorMark[]))
  }
  return { ids, left }
}
