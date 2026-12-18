// Fork addition (2026): view-space tests shared by drama checks and prompt generation.
import type { ActingTrack, CameraState, EntityTrack, Shot, V3 } from '../types'
import type { ShotEvaluator } from '../evaluate'
import { beatWindow } from './acting'

export function projectPoint(c: CameraState, p: V3, aspect: Shot['aspect']) {
  const x = p.x - c.position.x
  const y = p.y - c.position.y
  const z = p.z - c.position.z
  const lateral = x * Math.cos(c.pan) - z * Math.sin(c.pan)
  const forward = -x * Math.sin(c.pan) - z * Math.cos(c.pan)
  const depth = forward * Math.cos(c.tilt) + y * Math.sin(c.tilt)
  const up = y * Math.cos(c.tilt) - forward * Math.sin(c.tilt)
  const h = Math.tan(c.vfov / 2) * depth
  const [w0, h0] = aspect.split(':').map(Number)
  return { x: (lateral * Math.cos(c.roll) + up * Math.sin(c.roll)) / (h * w0! / h0!), y: (up * Math.cos(c.roll) - lateral * Math.sin(c.roll)) / h, depth }
}

export function inFrame(c: CameraState, p: V3, aspect: Shot['aspect']): boolean {
  const q = projectPoint(c, p, aspect)
  return q.depth > 0.05 && Math.max(Math.abs(q.x), Math.abs(q.y)) <= 1
}

// The full take remains the evaluation source. Only presentation gets a clipped copy.
export function shotWindow(ev: ShotEvaluator): { visible: Set<string>; tracks: EntityTrack[] } | undefined {
  const { shot, scene } = ev
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  if (!take || (take.performanceStart === undefined && !take.tracks.some((tr) => tr.acting || tr.holds))) return
  const visible = new Set<string>()
  const frames = new Map<string, { t: number; position: V3 }[]>()
  const eligible = new Map(scene.entities.filter((e) => !e.excludeFromExport).map((e) => [e.id, e]))
  const n = Math.max(1, Math.round(shot.duration * shot.fps))
  for (let i = 0; i < n; i++) {
    const t = i / shot.fps
    const { camera, entities } = ev.evaluate(t)
    for (const st of entities) {
      const e = eligible.get(st.entityId)
      if (!e) continue
      const pose = e.assetId.startsWith('person.') && ev.finalPoseAt(e.id, t, entities)
      const points = pose ? [pose.points.head, pose.points.chest, pose.points.pelvis, pose.points.handL, pose.points.handR] : [st.position]
      if (shot.camera.marks.length && !points.some((p) => inFrame(camera, p, shot.aspect))) continue
      visible.add(e.id)
      const list = frames.get(e.id) ?? []
      list.push({ t, position: st.position })
      frames.set(e.id, list)
    }
  }
  const tracks: EntityTrack[] = []
  for (const tr of take.tracks) {
    const seen = frames.get(tr.entityId)
    if (!seen?.length) continue
    const spans = <T extends { from: number; to: number }>(entries?: T[]) => entries?.flatMap((s) => {
      const part = seen.filter(({ t }) => t >= s.from && t < s.to)
      return part.length ? [{ ...s, from: part[0]!.t, to: Math.min(shot.duration, s.to, part.at(-1)!.t + 1 / shot.fps) }] : []
    })
    const a = tr.acting
    const acting: ActingTrack | undefined = a && {
      seed: a.seed, looks: spans(a.looks), gestures: spans(a.gestures), reaches: spans(a.reaches), posture: spans(a.posture), rests: spans(a.rests), restWays: a.restWays, swings: a.swings,
      beats: a.beats?.flatMap((b) => {
        const { from, to } = beatWindow(b)
        const first = seen.find((v) => v.t >= from && v.t < to)
        return first && b.t < shot.duration ? [{ ...b, t: Math.max(b.t, first.t) }] : []
      })
    }
    const marks = tr.marks.filter((m) => m.time >= 0 && m.time < shot.duration && seen.some(({ t }) => Math.abs(m.time - t) <= 0.5 / shot.fps))
      .map((m) => ({ ...m, hold: Math.min(m.hold, shot.duration - m.time) }))
    for (const [i, m] of tr.marks.entries()) {
      const prev = tr.marks[i - 1]
      if (!prev || m.gait !== 'walk') continue
      const part = seen.filter((v) => v.t >= prev.time + prev.hold && v.t <= m.time)
      if (part.length < 2) continue
      for (const f of [part[0]!, part.at(-1)!]) if (!marks.some((v) => Math.abs(v.time - f.t) < 1 / shot.fps))
        marks.push({ ...m, position: f.position, time: f.t, hold: 0 })
    }
    tracks.push({ entityId: tr.entityId, marks: marks.sort((x, y) => x.time - y.time), acting, holds: spans(tr.holds)?.filter((h) => visible.has(h.by)) })
  }
  return { visible, tracks }
}
