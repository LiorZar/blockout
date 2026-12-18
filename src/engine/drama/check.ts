// Fork addition (2026): the motion check: the natural-motion goal metrics on a shot (natural-motion); see MODIFICATIONS.md.
// Check final animated poses at the export frames. Switch instants are
// additional contact observations and never extend an exported shot.

import { actorTrajectory, ShotEvaluator } from '../evaluate'
import { headingOf } from '../path'
import { exportFrameCount } from '../export-frames'
import { supports, stanceDrift, type Feet } from './stance'
import { lineShape } from './emotions'
import { inFrame, projectPoint } from './shot-window'
import { contactCheck, type Contacts } from './contact'
import { reposed, type FinalPose } from '../mocap/final-pose'
import type { MocapDims } from '../mocap/fk'
import { settleBotArm, swingBotArm } from '../collide/clear-arm'
import { restWays, slabFrame, type SlabFrame } from '../collide/table-rest'
import { restsInto, zeroAct } from './acting'
import { bodyVolumes } from '../collide/body'
import { selfCollisions, SELF_LIMITS, type SelfRow } from '../collide/self'
import { setCollisions, SET_LIMIT, type CollisionSet, type SetRow } from '../collide/set'
import { personDims, poseEffectors, toWorld, type PersonDims } from '../skeleton'
import type { ActingTrack, ActorMark, BlockingTake, EntityState, Scene, Shot, V3 } from '../types'

interface SpeechObservation {
  line: string
  status: 'quiet' | 'accent' | 'directed' | 'offCamera'
  score: number
  samples: number
}

type Line = { who: string; to?: string; start: number; end: number; still?: boolean; text?: string; id?: string }

type Status = 'pass' | 'fail' | 'notApplicable' | 'unavailable'

export interface MotionMetric {
  status?: Status
  samples?: number
  id: 'stillness' | 'look' | 'head' | 'jumps' | 'footSlide' | 'reach' | 'walk' | 'glide' | 'self' | 'collision'
  pass: boolean
  worst: number
  limit: number
  where?: { entityId: string; t: number }
  note: string
}

export interface MotionReport {
  status?: Status
  note?: string
  frames?: number
  walks?: WalkRun[]
  contacts?: Contacts
  headStepDeg?: number
  headWarning?: string
  framing?: string[]
  speech?: SpeechObservation[]
  offCamera?: number
  /** Fork (collide/): an arm in its own torso or head, hands crossed (worst per body, arm and kind). */
  selfCollisions?: (SelfRow & { entityId: string; t: number })[]
  /** Fork (collide/): a forearm grazing its own pelvis (worst per body and arm). */
  collisionWarnings?: (SelfRow & { entityId: string; t: number })[]
  /** Fork (collide/): bodies and props in the set and in each other (worst per pair). */
  collisions?: (SetRow & { t: number })[]
  /** Fork (collide/): the arm swings a staged bot's take carries for the pose measured (its own and any this check settled), for its acting track. */
  swings?: (NonNullable<ActingTrack['swings']>[number] & { entityId: string })[]
  /** Fork (collide/): the ways out of their tables the check planned for a staged bot's arms and measured with, for its acting track. */
  restWays?: (NonNullable<ActingTrack['restWays']>[number] & { entityId: string })[]
  shotId: string
  metrics: MotionMetric[]
  pass: boolean
}

/** The goal limits (spec, Goals). */
export const MOTION_LIMITS = { still: 0.5, stillSpeed: 0.003, lookLag: 0.4, lookDeg: 20, lookShare: 0.7, headSpeed: 192, pelvisJump: 0.03, handJump: 0.08, fastGesture: 1.5, slide: 0.03, contact: 0.03, reach: 0.02, walkMin: 1.1, walkMax: 1.5, ramp: 0.5, walkDist: 1, glide: 0.05 }

const L = MOTION_LIMITS
const d3 = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const angDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

interface Sample {
  st: EntityState
  head: V3
  chest: V3
  pelvis: V3
  handL: V3
  handR: V3
  footL: V3
  footR: V3
  /** The head's forward heading in the world. */
  look: number
  pitch: number
  visible: boolean
  size: number
  feet: Feet
}

/** Fork (collide/): the set the collision metric checks against (the renderer builds it); without one the metric does not apply. */
export interface MotionCheckOpts {
  collision?: CollisionSet
}

/** The motion check of a shot. `lines` are in shot seconds, `who` / `to` entity ids; without lines the look is not measured. */
export function checkMotion(scene: Scene, shot: Shot, lines: Line[], fps = shot.fps, opts: MotionCheckOpts = {}): MotionReport {
  const steps = checkMotionSteps(scene, shot, lines, fps, opts)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** `checkMotion` a frame at a time: it yields after each frame it samples, so a caller can slice the work. */
export function* checkMotionSteps(scene: Scene, shot: Shot, lines: Line[], fps = shot.fps, opts: MotionCheckOpts = {}): Generator<void, MotionReport> {
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
  const n = exportFrameCount({ duration: shot.duration, fps }) - 1
  // Fork (collide/): the staged bots' ways out of their tables, planned on the take without its rests; the check measures with them.
  const ways = yield* planWays(scene, shot, take, fps, n)
  const ev = new ShotEvaluator(ways ? withWays(scene, take!, ways) : scene, shot)
  const people = scene.entities.filter((e) => e.assetId.startsWith('person.') && !e.excludeFromExport && (!e.dramaOwner || take?.dramaEntities?.includes(e.id)))
  const dims = new Map<string, PersonDims>(people.map((e) => [e.id, personDims(e.assetId, e.params)]))
  const contacts = contactCheck(ev, take)
  // Fork (collide/): the staged bots (an acting track in a drama take) whose arms the check settles, and their swings per frame.
  const settles = new Set(take?.performanceStart !== undefined ? take.tracks.filter((tr) => tr.acting).map((tr) => tr.entityId) : [])
  const swingAt = new Map<string, Record<'L' | 'R', number[]>>()
  const positions: Map<string, V3>[] = []
  const frames: Map<string, Sample>[] = []
  const selfWorst = new Map<string, SelfRow & { entityId: string; t: number }>()
  const grazeWorst = new Map<string, SelfRow & { entityId: string; t: number }>()
  const setWorst = new Map<string, SetRow & { t: number }>()
  const keep = <R extends { depthCm?: number; overlapCm?: number }>(m: Map<string, R>, key: string, row: R): void => {
    const old = m.get(key)
    if (!old || (row.depthCm ?? row.overlapCm ?? 0) > (old.depthCm ?? old.overlapCm ?? 0)) m.set(key, row)
  }
  for (let f = 0; f <= n; f++) {
    const t = Math.min(shot.duration, f / fps)
    const { entities: states, camera } = ev.evaluate(t)
    positions.push(new Map(states.map((st) => [st.entityId, st.position])))
    const poses = new Map<string, FinalPose>()
    const row = new Map<string, Sample>()
    for (const e of people) {
      const st = states.find((s) => s.entityId === e.id)
      let pose = st && ev.finalPoseAt(e.id, t, states)
      const vol = bodyVolumes(e.assetId, e.params)
      const selfOf = (p: FinalPose) => selfCollisions(vol, { frames: p.frames, local: p.local, pose: p.pose, world: p.world, scale: p.scale })
      let self = pose ? selfOf(pose) : undefined
      const m = dims.get(e.id)!.mocap
      if (st && pose && self && m && settles.has(e.id)) {
        const s = settled(m, pose, self.fails, (st.clip?.act ?? st.acting)?.swing)
        if (s.pose !== pose) self = selfOf((pose = s.pose))
        if (s.swing.L || s.swing.R) {
          let row = swingAt.get(e.id)
          if (!row) swingAt.set(e.id, (row = { L: new Array<number>(n + 1).fill(0), R: new Array<number>(n + 1).fill(0) }))
          row.L[f] = s.swing.L
          row.R[f] = s.swing.R
        }
      }
      if (st && pose && self) {
        poses.set(e.id, pose)
        const visible = !shot.camera.marks.length || inFrame(camera, pose.points.head, shot.aspect)
        const depth = projectPoint(camera, pose.points.head, shot.aspect).depth
        const size = shot.camera.marks.length ? Math.min(1, 1.6 / Math.max(0.001, depth * Math.tan(camera.vfov / 2))) : 1
        row.set(e.id, sample(st, pose, supports(st, pose, dims.get(e.id)!, e.transform.scale, e.assetId), visible, size))
        for (const r of self.fails) keep(selfWorst, `${e.id}|${r.arm ?? ''}|${r.kind}`, { ...r, entityId: e.id, t })
        for (const r of self.warnings) keep(grazeWorst, `${e.id}|${r.arm ?? ''}`, { ...r, entityId: e.id, t })
      }
    }
    if (opts.collision) for (const r of setCollisions(opts.collision, scene, states, poses, take)) keep(setWorst, `${r.a}|${r.b}`, { ...r, t })
    contacts.observe(t, states, poses)
    frames.push(row)
    yield
  }
  const at = (f: number): number => Math.min(shot.duration, f / fps)
  const metrics: MotionMetric[] = []

  // Stillness: the longest run of frames with every tracked point under the speed.
  {
    let worst = 0
    let where: MotionMetric['where']
    for (const e of people) {
      let run = 0
      for (let f = 1; f <= n; f++) {
        const a = frames[f - 1]!.get(e.id)
        const b = frames[f]!.get(e.id)
        if (!a || !b) continue
        const v = Math.max(d3(a.head, b.head), d3(a.chest, b.chest), d3(a.handL, b.handL), d3(a.handR, b.handR)) * fps
        run = v < L.stillSpeed ? run + 1 : 0
        if (run / fps > worst) {
          worst = run / fps
          where = { entityId: e.id, t: at(f) }
        }
      }
    }
    metrics.push({ id: 'stillness', pass: worst <= L.still, worst, limit: L.still, ...(where ? { where } : {}), note: 'longest time a body holds still (s)' })
  }

  let lookSamples = 0
  let offCamera = 0
  let headStepDeg = 0
  let headSamples = 0
  let headWhere: MotionMetric['where']
  for (let f = 1; f < frames.length; f++) for (const [id, b] of frames[f]!) {
    const a = frames[f - 1]!.get(id)
    if (!a) continue
    headSamples++
    const step = Math.hypot(angDiff(a.look, b.look), a.pitch - b.pitch) * 180 / Math.PI
    if (step > headStepDeg) {
      headStepDeg = step
      headWhere = { entityId: id, t: at(f) }
    }
  }
  const headLimit = L.headSpeed / fps
  metrics.push({ id: 'head', pass: headStepDeg <= headLimit, worst: headStepDeg, limit: headLimit, where: headWhere, note: `head yaw/pitch change (degrees/frame), ${L.headSpeed} degrees/s maximum` })
  // Look: the share of each line (after the lag) each listener's head is on the speaker's.
  {
    let worst = 1
    let where: MotionMetric['where']
    let measured = false
    for (const l of lines) {
      for (const e of people) {
        if (e.id === l.who) continue
        let on = 0
        let all = 0
        for (let f = 0; f <= n; f++) {
          const t = at(f)
          if (t < l.start + L.lookLag || t > l.end) continue
          const me = frames[f]!.get(e.id)
          if (!me || lines.some((v) => v.who === e.id && t >= v.start && t < v.end)) continue
          const track = take?.tracks.find((tr) => tr.entityId === e.id)?.acting
          const intent = track?.looks?.find((v) => t >= v.from && t < v.to)
          if (track && !intent) continue
          const aim = intent?.target ?? { entityId: l.who }
          if (intent?.priority && intent.priority < 4 && 'entityId' in aim && aim.entityId !== l.who) continue
          const p = 'point' in aim ? aim.point : frames[f]!.get(aim.entityId)?.head ?? positions[f]!.get(aim.entityId)
          if (!p) continue
          if (!me.visible) {
            offCamera++
            continue
          }
          const dx = p.x - me.head.x
          const dz = p.z - me.head.z
          const yaw = angDiff(me.look, headingOf({ x: dx, y: 0, z: dz }))
          const pitch = Math.atan2(p.y - me.head.y, Math.hypot(dx, dz))
          all++
          if (Math.max(yaw, Math.abs(pitch - me.pitch)) <= L.lookDeg * Math.PI / 180) on++
        }
        if (all < 3) continue
        lookSamples += all
        measured = true
        if (on / all < worst) {
          worst = on / all
          where = { entityId: e.id, t: l.start }
        }
      }
    }
    metrics.push({ id: 'look', pass: !measured || worst >= L.lookShare, worst: measured ? worst : 1, limit: L.lookShare, ...(where ? { where } : {}), note: measured ? 'lowest share of a line a listener looks at the speaker' : 'no lines to measure' })
  }

  // Jumps: the change of a frame's step, at the pelvis and the hands (hands skipped where a gesture is fast by design).
  {
    let worstPelvis = 0
    let worstHand = 0
    let where: MotionMetric['where']
    for (const e of people) {
      for (let f = 2; f <= n; f++) {
        const [a, b, c] = [frames[f - 2]!.get(e.id), frames[f - 1]!.get(e.id), frames[f]!.get(e.id)]
        if (!a || !b || !c) continue
        const pop = (k: 'pelvis' | 'handL' | 'handR'): number => Math.hypot(c[k].x - 2 * b[k].x + a[k].x, c[k].y - 2 * b[k].y + a[k].y, c[k].z - 2 * b[k].z + a[k].z)
        const p = pop('pelvis')
        if (p / L.pelvisJump > Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)) where = { entityId: e.id, t: at(f) }
        worstPelvis = Math.max(worstPelvis, p)
        const act = c.st.clip?.act ?? c.st.acting
        const handPop = (side: 'L' | 'R') => {
          const g = act?.gesture
          if (g && g.mask !== 'head' && (!g.hand || side === g.hand) && !act?.reach?.[side] &&
            fastGesture(dims.get(e.id)!, g.id, g.t, g.mirror, fps, side)) return 0
          return pop(side === 'L' ? 'handL' : 'handR')
        }
        const h = Math.max(handPop('L'), handPop('R'))
        if (h / L.handJump > Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)) where = { entityId: e.id, t: at(f) }
        worstHand = Math.max(worstHand, h)
      }
    }
    const worst = Math.max(worstPelvis / L.pelvisJump, worstHand / L.handJump)
    metrics.push({ id: 'jumps', pass: worst <= 1, worst, limit: 1, ...(where ? { where } : {}), note: `worst pop over its limit (pelvis ${(worstPelvis * 100).toFixed(1)} cm / 3, hands ${(worstHand * 100).toFixed(1)} cm / 8)` })
  }

  let footSamples = 0
  let stanceCount = 0
  {
    let worst = 0
    let where: MotionMetric['where']
    for (const e of people) for (const side of ['L', 'R'] as const) {
      const support = frames.map((row) => row.get(e.id)?.feet[side])
      const drift = stanceDrift(support, fps)
      footSamples += drift.frames
      stanceCount += drift.contacts
      if (drift.worst > worst) {
        worst = drift.worst
        where = { entityId: e.id, t: at(drift.index) }
      }
    }
    metrics.push({ id: 'footSlide', pass: worst <= L.slide, worst, limit: L.slide, where, note: `maximum drift during ${stanceCount} heel/toe contacts (m)` })
  }

  const c = contacts.result
  metrics.push({ id: 'reach', pass: !c.missing && Math.max(c.miss, c.jump) <= L.reach, worst: c.miss, limit: L.reach, where: c.where, note: `${c.samples} contacts, ${c.switches} switches, ${c.missing} missing, prop jump ${(c.jump * 100).toFixed(2)} cm` })

  const walks: WalkRun[] = []
  for (const e of people) {
    const marks = take?.tracks.find((tr) => tr.entityId === e.id)?.marks
    if (marks?.length) walks.push(...measureWalks(e.id, marks, shot, take?.performanceStart, fps))
  }
  const worstWalk = walks.slice().sort((a, b) => b.bad - a.bad)[0]
  metrics.push({ id: 'walk', pass: !worstWalk?.bad, worst: worstWalk?.bad ?? 0, limit: 0,
    ...(worstWalk ? { where: { entityId: worstWalk.entityId, t: Math.max(0, worstWalk.from - ev.performanceStart) } } : {}),
    note: worstWalk?.note ?? 'no walks' })

  // Glides.
  {
    const g = ev.glides()
    const top = [...g].sort((a, b) => b.metres - a.metres)[0]
    metrics.push({ id: 'glide', pass: !top, worst: top?.metres ?? 0, limit: L.glide, ...(top ? { where: { entityId: top.entityId, t: top.from } } : {}), note: top ? top.message : 'no glides' })
  }

  const speech: SpeechObservation[] = []
  for (const line of lines) {
    if (line.start >= shot.duration || line.end <= 0 || !line.text) continue
    const { stresses } = lineShape(line.text, line.start, line.end)
    const cues = stresses.length ? stresses : [(line.start + line.end) / 2]
    let score = 0
    let samples = 0
    for (const cue of cues) {
      const span: Sample[] = []
      for (let f = Math.max(0, Math.ceil(Math.max(line.start, cue - 0.42) * fps)); f <= n && f / fps < Math.min(line.end, cue + 0.42); f++) {
        const point = frames[f]!.get(line.who)
        if (point?.visible) span.push(point)
      }
      samples += span.length
      for (const [i, a] of span.entries()) for (const b of span.slice(i + 1)) {
        const relative = (v: Sample, k: 'chest' | 'handL' | 'handR') => ({
          x: v[k].x - v.pelvis.x, y: v[k].y - v.pelvis.y, z: v[k].z - v.pelvis.z
        })
        const change = (k: 'chest' | 'handL' | 'handR') => d3(relative(a, k), relative(b, k))
        const hand = (side: 'L' | 'R') => {
          const occupied = (v: Sample) => (v.st.clip?.act ?? v.st.acting)?.reach?.[side]
          return occupied(a) || occupied(b) ? 0 : change(side === 'L' ? 'handL' : 'handR')
        }
        const angle = Math.hypot(angDiff(a.look, b.look), a.pitch - b.pitch)
        score = Math.max(score, Math.max(angle / 0.14, change('chest') / 0.035, hand('L') / 0.07, hand('R') / 0.07) * Math.min(a.size, b.size))
      }
    }
    speech.push({ line: line.id ?? line.who, samples, score, status: line.still ? 'directed' : samples < 3 ? 'offCamera' : score >= 1 ? 'accent' : 'quiet' })
  }
  // Fork (collide/): arms in their own body; bodies and props in the set.
  const selfCollisionRows = [...selfWorst.values()]
  {
    const top = selfCollisionRows.reduce<(typeof selfCollisionRows)[number] | undefined>((a, r) => (!a || r.depthCm > a.depthCm ? r : a), undefined)
    const worst = top ? top.depthCm / 100 : 0
    metrics.push({ id: 'self', pass: !top, worst, limit: SELF_LIMITS.depth, ...(top ? { where: { entityId: top.entityId, t: top.t } } : {}), note: top ? `${top.kind === 'handsCrossed' ? 'hands crossed' : `arm ${top.arm} ${top.part} into ${top.into}`} ${top.depthCm} cm` : 'no arm in its own body' })
  }
  const collisionRows = [...setWorst.values()]
  {
    const bad = collisionRows.filter((r) => !r.expectedContact && !r.bodyContact)
    const top = bad.reduce<(typeof bad)[number] | undefined>((a, r) => (!a || r.overlapCm > a.overlapCm ? r : a), undefined)
    metrics.push({ id: 'collision', pass: !top, worst: top ? top.overlapCm / 100 : 0, limit: SET_LIMIT, ...(top ? { where: { entityId: top.a, t: top.t } } : {}), note: top ? `${top.a} in ${top.b} ${top.overlapCm} cm` : 'nothing in the set' })
  }
  const total = frames.reduce((sum, row) => sum + row.size, 0)
  const counts = { stillness: total, look: lookSamples, head: headSamples, jumps: total, reach: c.samples, walk: walks.length, footSlide: footSamples, glide: total, self: total, collision: opts.collision ? total : 0 }
  for (const m of metrics) {
    m.samples = counts[m.id]
    m.status = !total || (m.id === 'reach' && c.missing) ? 'unavailable' : !m.samples ? 'notApplicable' : m.pass ? 'pass' : 'fail'
    if (!m.samples) m.note = !total ? 'No eligible actors' : m.id === 'look' ? 'Silent, solo or no eligible on-screen listener' : m.id === 'collision' ? 'No set to check against' : 'No applicable events'
  }
  const headWarning = headStepDeg > headLimit ? `Fast head change: ${headStepDeg.toFixed(1)}° in one frame` : undefined
  const pass = total > 0 && metrics.every((m) => m.pass && m.status !== 'unavailable')
  const collide = {
    ...(selfCollisionRows.length ? { selfCollisions: selfCollisionRows } : {}),
    ...(grazeWorst.size ? { collisionWarnings: [...grazeWorst.values()] } : {}),
    ...(collisionRows.length ? { collisions: collisionRows } : {}),
    ...(swingAt.size ? { swings: swingRuns(swingAt, n, fps) } : {}),
    ...(ways?.size ? { restWays: [...ways].flatMap(([entityId, list]) => list.map((w) => ({ entityId, ...w }))) } : {})
  }
  return { shotId: shot.id, status: !total ? 'unavailable' : pass ? 'pass' : 'fail', frames: frames.length, speech, walks, contacts: contacts.result, headStepDeg, headWarning, offCamera, ...collide, metrics, pass }
}

function sample(st: EntityState, pose: FinalPose, feet: Feet, visible: boolean, size: number): Sample {
  const r = pose.frames.head.r
  const f = toWorld({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, { x: 0, y: 0, z: 0 }, st.heading, 1)
  return { st, ...pose.points, size, look: headingOf(f), pitch: Math.atan2(f.y, Math.hypot(f.x, f.z)), feet, visible }
}

function fastGesture(dims: PersonDims, id: string, t: number, mirror: boolean | undefined, fps: number, side: 'L' | 'R'): boolean {
  const a = poseEffectors(dims, undefined, { id, t, mirror })
  const b = poseEffectors(dims, undefined, { id, t: t + 1 / fps, mirror })
  const key = side === 'L' ? 'handL' : 'handR'
  return d3(a[key], b[key]) * fps > L.fastGesture
}

interface WalkRun {
  id: string
  entityId: string
  from: number
  to: number
  peak: number
  bad: number
  note: string
}

const walkCache = new Map<string, WalkRun[]>()

function measureWalks(entityId: string, marks: ActorMark[], shot: Shot, origin: number | undefined, fps: number): WalkRun[] {
  const start = origin ?? 0
  const full = marks.map((m) => ({ ...m, time: Math.round((m.time + start) * 1e6) / 1e6 }))
  const key = JSON.stringify([entityId, fps, origin === undefined ? shot.duration : null, full])
  let runs = walkCache.get(key)
  if (!runs) {
    runs = []
    const at = actorTrajectory(full)
    const end = origin === undefined ? shot.duration : Math.max(...full.map((m) => m.time))
    const n = Math.max(1, Math.round(end * fps))
    let speeds: number[] = []
    let distance = 0
    let from = 0
    for (let f = 0; f <= n; f++) {
      const t = f / fps
      const st = f < n ? at(t) : null
      if (st && st.speed > 0.05 && st.leg?.to.gait === 'walk') {
        if (!speeds.length) {
          from = t
          distance = st.distanceTravelled
        }
        speeds.push(st.speed)
        continue
      }
      if (!speeds.length) continue
      const peak = Math.max(...speeds)
      if (at(t).distanceTravelled - distance >= L.walkDist - 0.005) {
        const up = from === 0 && origin === undefined ? null : speeds.findIndex((v) => v >= 0.9 * peak) / fps
        const down = f === n && origin === undefined ? null : speeds.reverse().findIndex((v) => v >= 0.9 * peak) / fps
        const bad = Math.max(L.walkMin - peak, peak - L.walkMax, 0) / L.walkMin + Math.max(0, L.ramp - (up ?? L.ramp), L.ramp - (down ?? L.ramp)) / L.ramp
        const note = `peak ${peak.toFixed(2)} m/s, ramps ${up?.toFixed(2) ?? 'unobserved'} / ${down?.toFixed(2) ?? 'unobserved'} s`
        runs.push({ id: `${entityId}@${from}-${t}`, entityId, from, to: t, peak, bad, note })
      }
      speeds = []
    }
    if (walkCache.size >= 64) walkCache.delete(walkCache.keys().next().value!)
    walkCache.set(key, runs)
  }
  return runs.filter((r) => r.to > start && r.from < start + shot.duration).map((r) => ({ ...r }))
}

/**
 * Fork (collide/): a staged bot's final pose with each arm the self check
 * found in its body swung out (`settleBotArm`), and the swing each arm now
 * carries (the take's own, `stored`, plus the new; the same pose when none).
 */
function settled(m: MocapDims, pose: FinalPose, fails: SelfRow[], stored: Partial<Record<'L' | 'R', number>> | undefined): { pose: FinalPose; swing: Record<'L' | 'R', number> } {
  const swing = { L: stored?.L ?? 0, R: stored?.R ?? 0 }
  let p = pose.pose
  if (!p) return { pose, swing }
  for (const side of ['L', 'R'] as const) {
    if (!fails.some((r) => r.kind === 'armInTorso' && r.arm === side)) continue
    const extra = settleBotArm(m, p, side)
    if (!extra) continue
    p = swingBotArm(m, p, side, extra)
    swing[side] += extra
  }
  return { pose: p === pose.pose ? pose : reposed(m, pose, p), swing }
}

type Ways = Map<string, NonNullable<ActingTrack['restWays']>>
const OUT: SlabFrame = { in: false, up: 0, down: 0, over: true }

/**
 * Fork (collide/): each staged bot's ways out of its table per stretch (`restWays`), from its arms' poses in the take
 * with its rests left out, a frame at a time; undefined when no staged bot rests at a table.
 */
function* planWays(scene: Scene, shot: Shot, take: BlockingTake | undefined, fps: number, n: number): Generator<void, Ways | undefined> {
  const rested = take?.performanceStart !== undefined ? take.tracks.filter((tr) => tr.acting?.rests?.length) : []
  if (!take || !rested.length) return undefined
  const bare = new ShotEvaluator(withTracks(scene, take, (tr) => (rested.includes(tr) ? { ...tr, acting: { ...tr.acting!, rests: [], restWays: [] } } : tr)), shot)
  const bots = rested.flatMap((tr) => {
    const e = scene.entities.find((x) => x.id === tr.entityId)
    const dims = e && personDims(e.assetId, e.params)
    return e && dims?.mocap ? [{ tr, e, dims, m: dims.mocap, L: [] as SlabFrame[], R: [] as SlabFrame[] }] : []
  })
  for (let f = 0; f <= n; f++) {
    const t = Math.min(shot.duration, f / fps)
    const states = bare.evaluate(t).entities
    for (const b of bots) {
      const self = states.find((s) => s.entityId === b.e.id)
      const act = zeroAct()
      const pose = self && restsInto(b.tr.acting!, t, { self, dims: b.dims, base: new Map(), scale: b.e.transform.scale }, act) ? bare.finalPoseAt(b.e.id, t, states)?.pose : undefined
      const reach = (self?.clip?.act ?? self?.acting)?.reach
      for (const side of ['L', 'R'] as const) {
        const r = reach?.[side]
        b[side].push(pose && act.rest ? slabFrame(b.m, pose, side, act.rest, r && (r.w > 0 || (r.we ?? 0) > 0) ? r.target : undefined) : OUT)
      }
    }
    yield
  }
  return new Map(bots.map((b) => [b.e.id, (['L', 'R'] as const).flatMap((hand) => restWays(b[hand], fps).map((w) => ({ hand, ...w })))]))
}

/** A scene whose take has its tracks mapped (the evaluator reads the take from the scene). */
function withTracks(scene: Scene, take: BlockingTake, map: (tr: BlockingTake['tracks'][number]) => BlockingTake['tracks'][number]): Scene {
  return { ...scene, blocking: scene.blocking.map((b) => (b === take ? { ...take, tracks: take.tracks.map(map) } : b)) }
}

/** A scene whose take carries the planned ways (a staged bot with none planned, none). */
function withWays(scene: Scene, take: BlockingTake, ways: Ways): Scene {
  return withTracks(scene, take, (tr) => (ways.has(tr.entityId) && tr.acting ? { ...tr, acting: { ...tr.acting, restWays: ways.get(tr.entityId)! } } : tr))
}

/** Away from zero to 1e-4 rad, so a stored swing never falls short of the clear edge it was settled to. */
const roundSwing = (a: number): number => (Math.sign(a) * Math.ceil(Math.abs(a) * 1e4 - 1e-6)) / 1e4

/** Fork (collide/): per-frame swings as runs of the frames that carry one, each with a zero frame either side where the shot has one. */
function swingRuns(swingAt: Map<string, Record<'L' | 'R', number[]>>, n: number, fps: number): NonNullable<MotionReport['swings']> {
  const out: NonNullable<MotionReport['swings']> = []
  for (const [entityId, row] of swingAt)
    for (const hand of ['L', 'R'] as const) {
      const a = row[hand]
      for (let f = 0; f <= n; f++) {
        if (!a[f]) continue
        let end = f
        while (end < n && a[end + 1]) end++
        const from = Math.max(0, f - 1)
        const to = Math.min(n, end + 1)
        out.push({ entityId, hand, from: from / fps, step: 1 / fps, angles: a.slice(from, to + 1).map(roundSwing) })
        f = to
      }
    }
  return out
}

/** Fork (collide/): a shot's take as the check reads it, its swings and ways left out (a take they alone changed is the same take). */
export function takeKey(scene: Scene, shotId: string): string | undefined {
  const shot = scene.shots.find((s) => s.id === shotId)
  const take: BlockingTake | undefined = shot && scene.blocking.find((b) => b.id === shot.blockingTakeId)
  return take && JSON.stringify(take, (k, v: unknown) => (k === 'swings' || k === 'restWays' ? undefined : v))
}

/**
 * Fork (collide/): each report's swings and ways out of the table written
 * into its shot's take, in place: a staged bot's acting track gets the ones
 * found for it, and loses its own when none were. Whether any track changed;
 * `write: false` only tells.
 */
export function storeSwings(scene: Scene, reports: MotionReport[], write = true): boolean {
  let changed = false
  for (const r of reports) {
    if (!r.frames) continue
    const shot = scene.shots.find((s) => s.id === r.shotId)
    const take = shot && scene.blocking.find((b) => b.id === shot.blockingTakeId)
    if (take?.performanceStart === undefined) continue
    for (const tr of take.tracks) {
      if (!tr.acting) continue
      const runs = (r.swings ?? []).filter((s) => s.entityId === tr.entityId).map((s) => ({ hand: s.hand, from: s.from, step: s.step, angles: s.angles }))
      const ways = (r.restWays ?? []).filter((w) => w.entityId === tr.entityId).map((w) => ({ hand: w.hand, from: w.from, to: w.to, over: w.over, ...(w.flip ? { flip: true as const } : {}) }))
      if (JSON.stringify(runs) === JSON.stringify(tr.acting.swings ?? []) && JSON.stringify(ways) === JSON.stringify(tr.acting.restWays ?? [])) continue
      changed = true
      if (!write) return true
      if (runs.length) tr.acting.swings = runs
      else delete tr.acting.swings
      if (ways.length) tr.acting.restWays = ways
      else delete tr.acting.restWays
    }
  }
  return changed
}
