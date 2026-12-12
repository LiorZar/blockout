// Fork addition (2026): head and root turns remain readable through prop transfers and route corners.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { checkMotion } from '@engine/drama/check'
import { ShotEvaluator } from '@engine/evaluate'
import { clearMocapClips, registerMocapClip } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { toWorld } from '@engine/skeleton'
import { createEntity } from '@engine/schema'
import { turnTo } from '@engine/drama/blocking'
import { MALE, loopClip, mark, registerFixtureBots, stage } from './drama-fixture'
import { syntheticClip } from './mocap-clip-fixture'

beforeAll(() => {
  registerFixtureBots()
  loopClip('head-idle', 60, {})
})
afterAll(() => { clearMocapBodies(); clearMocapClips() })

const degrees = 180 / Math.PI
const delta = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b))

it('keeps a prop look continuous while the loaded hand places and releases it', () => {
  const at = { x: 0, y: 0, z: 0 }
  const s = stage([{ assetId: MALE, marks: [mark(0, at, { clip: { id: 'head-idle', at: 0 } })] }], 3)
  const actor = s.entities[0]!
  const prop = createEntity('prop.cup', 'Cup', { x: 0, y: 1.1, z: -0.5 })
  const grip = { ...prop.transform.position, y: 1.13 }
  s.scene.entities.push(prop)
  const take = s.scene.blocking[0]!
  take.performanceStart = 0
  take.tracks.push({ entityId: prop.id, marks: [mark(0, prop.transform.position)], holds: [{ by: actor.id, hand: 'R', from: 0, to: 1.55, source: grip, destination: grip }] })
  take.tracks[0]!.acting = {
    seed: 1,
    looks: [{ from: 0, to: 3, target: { entityId: prop.id }, lag: 0 }],
    reaches: [{ from: 1, to: 1.95, hand: 'R', in: 0.45, out: 0.4, target: { entityId: prop.id, point: 'grip' }, grip }]
  }
  const ev = s.ev()
  const yaw = (t: number) => {
    const r = ev.finalPoseAt(actor.id, t)!.frames.head.r
    return Math.atan2(r[2]!, r[8]!)
  }
  const headings = Array.from({ length: 72 }, (_, f) => yaw(f / 24))
  const steps = headings.slice(1).map((h, i) => Math.abs(delta(h, headings[i]!)) * degrees)
  expect(Math.max(...steps)).toBeLessThanOrEqual(8)
  expect(Math.abs(delta(yaw(1.55), yaw(1.55 - 1e-6)))).toBeLessThan(1e-4)
  expect(Math.abs(yaw(2.5)) * degrees).toBeLessThan(1)
  expect(Math.abs(yaw(0.8)) * degrees).toBeGreaterThan(10)
  for (let f = 71; f >= 0; f--) expect(yaw(f / 24)).toBe(headings[f])
})

it('eases a routed walk through a tight corner with the head leading the root', () => {
  const start = { x: 0, y: 0, z: 0 }
  const end = { x: 0.75, y: 0, z: -1.49 }
  const s = stage([{ assetId: MALE, marks: [
    mark(0, start, { easeOut: 0.25 }),
    mark(2.35, end, { gait: 'walk', easeIn: 0.25, via: [{ x: 0.14, y: 0, z: -1.605 }] }),
    mark(3, end)
  ] }], 3)
  const take = s.scene.blocking[0]!
  take.performanceStart = 0
  take.tracks[0]!.acting = { seed: 1 }
  const ev = s.ev()
  const samples = Array.from({ length: 72 }, (_, f) => {
    const states = ev.evaluateEntities(f / 24)
    const st = states[0]!
    const r = ev.finalPoseAt(st.entityId, f / 24, states)!.frames.head.r
    const forward = toWorld({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, { x: 0, y: 0, z: 0 }, st.heading, 1)
    return { root: st.heading, head: Math.atan2(-forward.x, -forward.z), position: st.position }
  })
  const speed = (part: 'root' | 'head') => Math.max(...samples.slice(1).map((s, i) => Math.abs(delta(s[part], samples[i]![part])) * degrees))
  expect(speed('root')).toBeLessThanOrEqual(8)
  expect(speed('head')).toBeLessThanOrEqual(8)
  expect(samples.some((s, i) => i > 12 && i < 55 && delta(s.root, s.head) * degrees > 3)).toBe(true)
  expect(samples.at(-1)!.position).toEqual(end)
  for (let f = 71; f >= 0; f--) expect(ev.evaluateEntities(f / 24)[0]!.heading).toBe(samples[f]!.root)
  const cut = structuredClone(s.scene)
  cut.blocking[0]!.performanceStart = 1.5
  for (const track of cut.blocking[0]!.tracks) for (const m of track.marks) m.time -= 1.5
  const sliced = new ShotEvaluator(cut, { ...s.shot, duration: 1.5 })
  for (let f = 0; f < 36; f++) {
    const a = sliced.finalPoseAt(s.entities[0]!.id, f / 24)!.points
    const b = ev.finalPoseAt(s.entities[0]!.id, 1.5 + f / 24)!.points
    for (const joint of ['head', 'handL', 'handR', 'pelvis', 'footL', 'footR'] as const)
      expect(Math.hypot(a[joint].x - b[joint].x, a[joint].y - b[joint].y, a[joint].z - b[joint].z)).toBeLessThan(1e-9)
  }
})

it('scales the head turn gate with the export frame rate', () => {
  for (const fps of [24, 30]) {
    const at = { x: 0, y: 0, z: 0 }
    const s = stage([{ assetId: MALE, marks: [
      mark(0, at, { clip: { id: 'head-idle', at: 0 }, joints: { headY: 0 } }),
      mark(1 / fps, at, { clip: { id: 'head-idle', at: 0 }, joints: { headY: 7 / degrees } })
    ] }], 0.25)
    s.shot.fps = fps
    const report = checkMotion(s.scene, s.shot, [])
    const head = report.metrics.find(m => m.id === 'head')
    expect(head?.pass).toBe(fps === 24)
    expect(head?.where?.entityId).toBe(s.entities[0]!.id)
    expect(head?.where?.t).toBe(1 / fps)
    expect(report.pass).toBe(fps === 24)
  }
})

it('eases a large priority focus turn within the same head speed limit', () => {
  const at = { x: 0, y: 0, z: 0 }
  const s = stage([{ assetId: MALE, marks: [mark(0, at, { clip: { id: 'head-idle', at: 0 } })] }], 4)
  s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, looks: [{
    from: 0.2, to: 3, lag: 0, priority: 2, twist: 40 / degrees,
    target: { point: { x: -3 * Math.sin(105 / degrees), y: 1.6, z: -3 * Math.cos(105 / degrees) } }
  }] }
  const report = checkMotion(s.scene, s.shot, [])
  expect(report.headStepDeg).toBeLessThanOrEqual(8)
  const r = s.ev().finalPoseAt(s.entities[0]!.id, 2)!.frames.head.r
  expect(Math.abs(delta(Math.atan2(r[2]!, r[8]!), 105 / degrees)) * degrees).toBeLessThan(8)
})

it('lets the head lead a paced body turn without adding their peak speeds', () => {
  const at = { x: 0, y: 0, z: 0 }
  const from = -90 / degrees
  const to = -175 / degrees
  const block = turnTo(at, from, to, 0.2, { tempo: 1.25, idle: 'head-idle', phase: 0, pivot: true })
  const s = stage([{ assetId: MALE, marks: [
    mark(0, at, { posedMove: true, arriveHeading: from, clip: { id: 'head-idle', at: 0, live: true } }),
    ...block.marks.map((m, i) => ({ ...m, id: 'turn' + i })),
    mark(3, at, { posedMove: true, arriveHeading: to, clip: { id: 'head-idle', at: 3, live: true } })
  ] }], 3)
  s.scene.blocking[0]!.performanceStart = 0
  s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, looks: [{ from: 0.2, to: 3, lag: 0, priority: 3, target: { point: { x: -3 * Math.sin(to), y: 1.6, z: -3 * Math.cos(to) } } }] }
  const ev = s.ev()
  const report = checkMotion(s.scene, s.shot, [])
  expect(report.headStepDeg).toBeLessThanOrEqual(8)
  expect(ev.evaluateEntities(0.3)[0]!.heading).toBeCloseTo(from, 6)
  const r = ev.finalPoseAt(s.entities[0]!.id, 0.3)!.frames.head.r
  expect(Math.abs(Math.atan2(r[2]!, r[8]!)) * degrees).toBeGreaterThan(2)
})

it('budgets the starting head tilt while turning to a short speaking cue', () => {
  registerMocapClip('bowed-head', syntheticClip(MALE, Array.from({ length: 60 }, () => ({ torsoX: 0.15, headX: 0.4 })), { loop: true, inPlace: false }))
  const at = { x: 0, y: 0, z: 0 }
  const s = stage([{ assetId: MALE, marks: [mark(0, at, { clip: { id: 'bowed-head', at: 0 } })] }], 3)
  s.scene.blocking[0]!.tracks[0]!.acting = { seed: 1, looks: [{ from: 0.2, to: 1.8, lag: 0, priority: 2, target: { point: { x: -2.6, y: 2.35, z: -1.5 } } }] }
  const report = checkMotion(s.scene, s.shot, [{ who: 'voice', start: 0.2, end: 1.8 }])
  expect(report.headStepDeg).toBeLessThanOrEqual(8)
  expect(report.metrics.find(m => m.id === 'look')?.pass).toBe(true)
})

it('settles a repeated nod while taking a new focus', () => {
  registerMocapClip('nodding-idle', syntheticClip(MALE, Array.from({ length: 60 }, () => ({ torsoX: 0.1, headX: 0.3 })), { loop: true, inPlace: false }))
  for (const cue of [0.25, 0.35, 0.45, 0.55]) {
    const at = { x: 0, y: 0, z: 0 }
    const s = stage([{ assetId: MALE, marks: [mark(0, at, { clip: { id: 'nodding-idle', at: 0 } })] }], 3)
    s.scene.blocking[0]!.tracks[0]!.acting = {
      seed: 1,
      looks: [{ from: cue, to: 2, lag: 0, priority: 3, twist: 0.7, target: { point: { x: -2.6, y: 2.1, z: 0.5 } } }],
      beats: [{ kind: 'nod', t: 0.1, count: 2, speed: 'quick', size: 1 }]
    }
    expect(checkMotion(s.scene, s.shot, []).headStepDeg, 'cue ' + cue).toBeLessThanOrEqual(8)
    const without = structuredClone(s.scene)
    without.blocking[0]!.tracks[0]!.acting!.beats = []
    const plain = new ShotEvaluator(without, s.shot)
    const acted = s.ev()
    const pitch = (ev: ShotEvaluator, t: number) => {
      const r = ev.finalPoseAt(s.entities[0]!.id, t)!.frames.head.r
      return Math.atan2(r[5]!, Math.hypot(r[2]!, r[8]!))
    }
    const nods = Array.from({ length: 23 }, (_, f) => pitch(acted, f / 24) - pitch(plain, f / 24))
    expect(nods.filter((v, i) => i > 0 && i < nods.length - 1 && v > 0.02 && v > nods[i - 1]! && v >= nods[i + 1]!).length).toBe(2)
  }
})

it('keeps focus handoffs identical across a cut and cold reverse seeks', () => {
  const at = { x: 0, y: 0, z: 0 }
  const s = stage([
    { assetId: MALE, marks: [mark(0, at, { clip: { id: 'head-idle', at: 0 } })] },
    { assetId: MALE, marks: [mark(0, { x: -2, y: 0, z: -1 }), mark(4, { x: 2, y: 0, z: -1 }, { gait: 'walk' })] }
  ], 4)
  const take = s.scene.blocking[0]!
  take.performanceStart = 0
  take.tracks[0]!.acting = { seed: 3, looks: [
    { from: 0.4, to: 1.7, lag: 0.05, priority: 1, target: { entityId: s.entities[1]!.id } },
    { from: 1.8, to: 3.6, lag: 0.02, priority: 2, target: { point: { x: 2, y: 1.6, z: -1 } } }
  ] }
  const cut = structuredClone(s.scene)
  cut.blocking[0]!.performanceStart = 1.93
  for (const tr of cut.blocking[0]!.tracks) {
    for (const m of tr.marks) m.time -= 1.93
    for (const l of tr.acting?.looks ?? []) { l.from -= 1.93; l.to -= 1.93 }
  }
  const whole = s.ev()
  const sliced = new ShotEvaluator(cut, { ...s.shot, duration: 2.07 })
  for (const t of [1.3, 0.04, 0.8, 0, 1.9, 0.04]) {
    const a = whole.finalPoseAt(s.entities[0]!.id, t + 1.93)!.frames.head.r
    const b = sliced.finalPoseAt(s.entities[0]!.id, t)!.frames.head.r
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(1e-10)
  }
})

it('anchors a held-prop focus from the cue time, independent of the first seek', () => {
  const at = { x: 0, y: 0, z: 0 }
  const s = stage([{ assetId: MALE, marks: [mark(0, at, { clip: { id: 'head-idle', at: 0 } })] }], 4)
  const actor = s.entities[0]!
  const prop = createEntity('prop.cup', 'Cup', { x: 0, y: 1.1, z: -0.5 })
  const grip = { ...prop.transform.position, y: 1.13 }
  s.scene.entities.push(prop)
  const take = s.scene.blocking[0]!
  take.performanceStart = 0
  take.tracks.push({ entityId: prop.id, marks: [mark(0, prop.transform.position)], holds: [{ by: actor.id, hand: 'R', from: 0, to: 1.55, source: grip, destination: grip }] })
  take.tracks[0]!.acting = {
    seed: 1,
    looks: [{ from: 0, to: 1.3, lag: 0, target: { entityId: prop.id } }, { from: 1.3, to: 3.5, lag: 0, priority: 2, target: { point: { x: 2, y: 1.6, z: -1 } } }],
    reaches: [{ from: 1, to: 1.95, hand: 'R', in: 0.45, out: 0.4, target: { entityId: prop.id, point: 'grip' }, grip }]
  }
  const early = s.ev()
  const late = s.ev()
  early.evaluateEntities(1.3)
  late.evaluateEntities(3)
  const a = early.finalPoseAt(actor.id, 1.4)!.frames.head.r
  const b = late.finalPoseAt(actor.id, 1.4)!.frames.head.r
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(1e-10)
})
