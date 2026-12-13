// Fork addition (2026): drama clip choices on invented poses only; see MODIFICATIONS.md.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { solveDrama } from '@engine/drama/solve'
import { clearMocapClips, poseLocals, registerMocapClip } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity, createProject, parseProject, serializeProject } from '@engine/schema'
import type { DramaDoc } from '@engine/types'
import { FEMALE, legacyScene, loopClip, MALE, registerFixtureBots, stage, stateDigest } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'
import { performanceOf } from './drama-performance'
import { sweep, syntheticClip } from './mocap-clip-fixture'
import { checkMotion } from '@engine/drama/check'
import { ShotEvaluator } from '@engine/evaluate'
import { numberMarks, riseFrom, sitOn } from '@engine/drama/blocking'
import { personDims, toWorld } from '@engine/skeleton'
import { bodyLowY } from '@engine/floor'
import { walkClipAt } from '@engine/drama/walk-clips'
import { animationInput, botInput } from '@engine/mocap/inputs'
import { finalSampler } from '@engine/mocap/final-pose'
import type { EntityState } from '@engine/types'
import { BONE_INDEX } from '@engine/mocap/rig'
import { stanceDrift, supports } from '@engine/drama/stance'

beforeEach(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterEach(() => {
  clearMocapClips()
  clearMocapBodies()
})

function drama(extra: Partial<DramaDoc> = {}): DramaDoc {
  return { ...DOC, id: 'clips-a', cast: [{ who: 'Actor', roleId: 'lead', assetId: MALE, start: { x: 0, z: 0, heading: 0 }, posture: 'stand' }], lines: [], beats: '', shots: [{ id: 's', start: 0, duration: 40 }], ...extra }
}

function solve(doc: DramaDoc) {
  return solveDrama(doc, createProject('Clips').scenes[0]!, 24)
}

function emptySet() {
  const scene = createProject('Clear floor').scenes[0]!
  return { scene, shot: scene.shots[0]!, entities: {} }
}

it('changes the idle at an emotion cue and never chooses a neutral fallback over an available sad take', () => {
  for (const id of ['idleWeight', 'idleListen', 'idleSad', 'idleNervous', 'idleFemale']) loopClip(id, 90, { torsoX: 0.03 })
  const result = solve(drama({ lines: [
    { id: 'sad', who: 'Actor', text: '[sad] Yes.', start: 2, end: 3 },
    { id: 'nervous', who: 'Actor', text: '[nervous] Now.', start: 14, end: 15 },
    { id: 'warm', who: 'Actor', text: '[warm] Thanks.', start: 26, end: 27 }
  ] }))
  const marks = result.tracks.get(result.entityIds.Actor!)!.marks
  for (const [time, id] of [[2, 'idleSad'], [14, 'idleNervous'], [26, 'idleFemale']] as const) {
    expect(marks.some((m) => m.time >= time && m.time <= time + 0.5 && m.clip?.id === id), id).toBe(true)
    expect(marks.filter((m) => m.time > time + 0.5 && m.time < time + 10).every((m) => m.clip?.id === id)).toBe(true)
  }
})

it('varies neutral idles without immediately repeating, independent of document ID', () => {
  for (const id of ['idleWeight', 'idleListen']) loopClip(id, 90, { torsoX: 0.03 })
  const doc = drama()
  const a = solve(doc)
  const b = solve({ ...doc, id: 'different-document' })
  const clips = (s: typeof a) => s.tracks.get(s.entityIds.Actor!)!.marks.map((m) => ({ time: m.time, id: m.clip?.id, at: m.clip?.at }))
  expect(clips(a)).toEqual(clips(b))
  const runs = clips(a).filter((_, i) => i % 2 === 0).map((m) => m.id)
  expect(new Set(runs)).toEqual(new Set(['idleWeight', 'idleListen']))
  for (let i = 1; i < runs.length; i++) expect(runs[i]).not.toBe(runs[i - 1])
})

it('uses angry talk from the line tag and seated talk from the stance', () => {
  for (const id of ['talk2', 'talkArgue', 'talkSit']) loopClip(id, 90, { shoulderRX: -0.4 })
  const angry = solve(drama({ lines: [{ id: 'line', who: 'Actor', text: '[angry] NO.', start: 2, end: 3 }] }))
  expect(angry.tracks.get(angry.entityIds.Actor!)!.acting!.gestures!.map((g) => g.id)).toEqual(['talkArgue'])
  const seated = solveDrama(drama({ cast: [DOC.cast[0]!], lines: [{ id: 'line', who: 'Father', text: '[angry] NO.', start: 2, end: 3 }] }), kitchen().scene, 24)
  expect(seated.tracks.get(seated.entityIds.Father!)!.acting!.gestures!.map((g) => g.id)).toEqual(['talkSit'])
})

it('names a missing requested take and its existing fallback without losing speech', () => {
  loopClip('talk2', 90, { shoulderRX: -0.4 })
  const result = solve(drama({ lines: [{ id: 'line', who: 'Actor', text: '[angry] NO.', start: 2, end: 3 }] }))
  expect(result.tracks.get(result.entityIds.Actor!)!.acting!.gestures!.map((g) => g.id)).toEqual(['talk'])
  expect(result.report.did.some((message) => /talkArgue/.test(message) && /fallback.*talk/.test(message))).toBe(true)
})

it('uses and names the legacy turn fallback when the new directional take is missing', () => {
  registerMocapClip('turnLeft', syntheticClip(MALE, sweep({}, { torsoY: 0.1 }, 31)))
  const result = performanceOf('Son turn to -3, 4 at 1', { cast: [DOC.cast[2]!] }, emptySet())
  expect(result.tracks.get(result.entityIds.Son!)!.acting?.gestures?.some((g) => g.id === 'turnLeft')).toBe(true)
  expect(result.report.did.some((message) => /turn90L.*fallback.*turnLeft/.test(message))).toBe(true)
})

it('uses soft masked head takes for weary and sad beats, with procedural fallback when absent', () => {
  for (const id of ['nodYes', 'nodThoughtful', 'shakeNo', 'shakeNoSoft'])
    registerMocapClip(id, syntheticClip(MALE, [...sweep({}, { headX: 0.12, shoulderRX: -1 }, 16), ...sweep({ headX: 0.12, shoulderRX: -1 }, {}, 16)]))
  const result = solve(drama({ beats: 'Actor react weary at 0\nActor nod x2 slow at 2\nActor shake head slow at 6' }))
  const acting = result.tracks.get(result.entityIds.Actor!)!.acting!
  expect((acting.gestures ?? []).some((g) => g.id === 'nodThoughtful' && g.mask === 'head' && g.from >= 1.9)).toBe(true)
  expect((acting.gestures ?? []).some((g) => g.id === 'shakeNoSoft' && g.mask === 'head' && g.from >= 5.9)).toBe(true)
  expect((acting.beats ?? []).filter((b) => b.kind === 'nod' || b.kind === 'shake')).toEqual([])
  clearMocapClips()
  registerDramaClips()
  const fallback = solve(drama({ beats: 'Actor nod x2 slow at 2' }))
  expect(fallback.tracks.get(fallback.entityIds.Actor!)!.acting!.beats!.some((b) => b.kind === 'nod' && b.count === 2)).toBe(true)
  expect(fallback.report.did.some((message) => /nodYes.*fallback.*procedural/.test(message))).toBe(true)
})

it('plays prop takes below contact IK and preserves ownership-switch continuity', () => {
  for (const id of ['pickUpSmall', 'putDownSmall', 'drink', 'reachShoulder'])
    loopClip(id, 60, { shoulderRX: -0.3, shoulderLX: -0.2, torsoX: 0.02 })
  const result = performanceOf('Mother sip cup at 0.4\nSon hand on Mother\'s shoulder at 5')
  const gestures = [...result.tracks.values()].flatMap((t) => t.acting?.gestures ?? [])
  for (const id of ['pickUpSmall', 'putDownSmall', 'drink', 'reachShoulder'])
    expect(gestures.some((g) => g.id === id && g.mask === 'upper'), id).toBe(true)
  for (const hold of result.holds.get(result.entities.cup!.id)!) {
    for (const t of [hold.from, hold.to]) {
      const pos = (time: number) => result.ev.evaluateEntities(time).find((e) => e.entityId === result.entities.cup!.id)!.position
      const a = pos(t - 1e-8)
      const b = pos(t + 1e-8)
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-6)
    }
  }
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'reach')!.pass).toBe(true)
})

it('keeps a prop grip closed through open-finger gestures and eases it away after release', () => {
  const fingers = { LeftHandIndex1: 1, RightHandIndex1: 1, LeftToe_End: 1, RightToe_End: 1 }
  registerMocapClip('boxIdle', syntheticClip(MALE, [{}], { curl: fingers }))
  for (const id of ['pickUpSmall', 'putDownSmall'])
    registerMocapClip(id, syntheticClip(MALE, Array.from({ length: 31 }, () => ({ shoulderRX: -0.3 })), { curl: { LeftHandIndex1: 0, RightHandIndex1: 0 } }))
  const result = performanceOf('Father take bread at 0.4\nFather put down bread at 3')
  const id = result.entityIds.Father!
  const hold = result.holds.get(result.entities.bread!.id)![0]!
  const name = `${hold.hand === 'L' ? 'Left' : 'Right'}HandIndex1`
  const other = `${hold.hand === 'L' ? 'Right' : 'Left'}HandIndex1`
  const m = personDims(MALE, result.scene.entities.find((e) => e.id === id)!.params).mocap!
  const curl = (t: number, finger = name) => {
    const q = poseLocals(m, result.ev.finalPoseAt(id, t)!.pose!).get(finger)!
    return 2 * Math.atan2(q[2], q[3])
  }
  for (const t of [hold.from, hold.from + 0.1, 2, hold.to - 1 / 24]) {
    expect(curl(t)).toBeGreaterThan(0.8)
    expect(Math.abs(curl(t, other))).toBeLessThan(0.1)
    for (const side of ['Left', 'Right']) expect(curl(t, `${side}Toe_End`)).toBeCloseTo(0, 6)
  }
  expect(curl(hold.from - 0.2)).toBeCloseTo(0, 6)
  expect(curl(hold.to + 0.2)).toBeCloseTo(0, 6)
  for (const t of [hold.from, hold.to]) expect(Math.abs(curl(t - 1e-8) - curl(t + 1e-8))).toBeLessThan(1e-6)
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'reach')!.pass).toBe(true)
})

it('plays the active part of a long prop take at native tempo through its contact window', () => {
  const poses = Array.from({ length: 301 }, (_, f) => {
    const u = Math.max(0, 1 - Math.abs(f - 150) / 30)
    return { shoulderRX: -0.6 * u, elbowR: 0.5 * u, torsoX: 0.12 * u }
  })
  registerMocapClip('putDownSmall', syntheticClip(MALE, poses))
  const result = performanceOf('Father take bread at 0.4\nFather put down bread at 3')
  const id = result.entityIds.Father!
  const layers = (t: number) => {
    const state = result.ev.evaluateEntities(t).find((s) => s.entityId === id)!
    const act = (state.acting ?? state.clip?.act)!
    return act.layers ?? (act.gesture ? [act.gesture] : [])
  }
  const a = layers(3.4).find((g) => g.id === 'putDownSmall')!
  const b = layers(3.4 + 1 / 24).find((g) => g.id === 'putDownSmall')!
  expect(a.t).toBeGreaterThan(3.8)
  expect(a.t).toBeLessThan(6.2)
  expect(b.t - a.t).toBeLessThanOrEqual(1 / 24 + 1e-8)
})

it('keeps two masked nods visible under a priority look without moving the arms or exceeding the head gate', () => {
  registerMocapClip('nodYes', syntheticClip(MALE, [...sweep({}, { headX: 0.3, shoulderRX: -1 }, 16), ...sweep({ headX: 0.3, shoulderRX: -1 }, {}, 16)]))
  const result = performanceOf('Son nod x2 slow at 2', {
    lines: [{ id: 'look', who: 'Father', to: 'Son', text: 'Stay here.', start: 0, end: 5 }],
    shots: [{ id: 'full', start: 0, duration: 6 }, { id: 'cut', start: 2.31, duration: 2 }]
  })
  const id = result.entityIds.Son!
  const baseScene = structuredClone(result.scene)
  for (const take of baseScene.blocking) for (const track of take.tracks)
    if (track.entityId === id && track.acting) track.acting.gestures = track.acting.gestures?.filter((g) => g.mask !== 'head')
  const base = new ShotEvaluator(baseScene, result.ev.shot)
  const pitch = (r: number[]) => Math.atan2(-r[5]!, Math.hypot(r[2]!, r[8]!))
  const peaks = [0, 0]
  for (let f = 47; f < 81; f++) {
    const t = f / 24
    const p = result.ev.finalPoseAt(id, t)!
    const b = base.finalPoseAt(id, t)!
    const k = t < 2.675 ? 0 : 1
    peaks[k] = Math.max(peaks[k]!, Math.abs(pitch(p.frames.head.r) - pitch(b.frames.head.r)))
    for (const key of ['handL', 'handR', 'footL', 'footR', 'pelvis'] as const) expect(p.points[key]).toEqual(b.points[key])
  }
  for (const peak of peaks) expect(peak * 180 / Math.PI).toBeGreaterThan(1)
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
  const cut = result.shotAt(1)
  for (const t of [1.1, 0.3, 0, 0.8]) {
    const a = cut.finalPoseAt(id, t)!.frames.head.r
    const b = result.ev.finalPoseAt(id, t + 2.31)!.frames.head.r
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6))
  }
})

it('uses seated listening on a voice cue and acknowledges with a masked upper-body take', () => {
  for (const id of ['sitListen', 'sitIdle2', 'acknowledge']) loopClip(id, 60, { torsoX: 0.02 })
  const result = performanceOf('Mother acknowledge at 4', { lines: [{ id: 'l', who: 'Son', to: 'Mother', text: 'Yes.', start: 2, end: 3 }] })
  const track = result.tracks.get(result.entityIds.Mother!)!
  expect(track.marks.some((m) => m.time >= 2 && m.time <= 2.5 && m.clip?.id === 'sitListen')).toBe(true)
  expect(track.marks.some((m) => m.time < 2 && m.clip?.id === 'sitIdle2')).toBe(true)
  expect(track.acting!.gestures!.some((g) => g.id === 'acknowledge' && g.mask === 'upper')).toBe(true)
})

it('aligns both chair-transition variants to the same seat and uses role-seeded variants', () => {
  const seated = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }
  registerMocapClip('standToSit2', syntheticClip(MALE, sweep({}, seated, 45), { grounded: true, inPlace: false }))
  registerMocapClip('sitToStand2', syntheticClip(MALE, sweep(seated, {}, 45), { grounded: true, inPlace: false }))
  const seat = { assetId: 'furniture.chair', position: { x: 0, y: 0, z: 0 }, scale: 1 }
  const body = { assetId: MALE }
  const a = sitOn(seat, 0, body, { heading: 0, phase: 0 })
  const b = sitOn(seat, 0, body, { heading: 0, phase: 0, clip: 'standToSit2' })
  expect(b.marks[0]!.clip!.id).toBe('standToSit2')
  expect(b.marks.at(-1)!.position).toEqual(a.marks.at(-1)!.position)
  const up = riseFrom(seat, 3, body, { heading: 0, phase: 0, idle: 'idle', clip: 'sitToStand2' })
  expect(up.marks.some((m) => m.clip?.id === 'sitToStand2')).toBe(true)
  const result = performanceOf('Father rise at 1\nFather sit on father chair at 10\nFather rise at 20\nFather sit on father chair at 28', { shots: [{ id: 's', start: 0, duration: 40 }] })
  const played = new Set(result.tracks.get(result.entityIds.Father!)!.marks.map((m) => m.clip?.id))
  for (const id of ['standToSit', 'standToSit2', 'sitToStand', 'sitToStand2']) expect(played.has(id), id).toBe(true)
})

it('uses directional turn takes for authored turns and keeps the requested final facing', () => {
  for (const id of ['turn90L', 'turn90R', 'turn180'])
    registerMocapClip(id, syntheticClip(MALE, sweep({}, { kneeL: 0.1 }, 25)))
  for (const [target, clip, heading] of [['-3, 4', 'turn90L', Math.PI / 2], ['3, 4', 'turn90R', -Math.PI / 2], ['0, 7', 'turn180', Math.PI]] as const) {
    const result = performanceOf(`Son turn to ${target} at 1`)
    const track = result.tracks.get(result.entityIds.Son!)!
    expect(track.marks.some((m) => m.clip?.id === clip) || track.acting?.gestures?.some((g) => g.id === clip), clip).toBe(true)
    const final = result.ev.evaluateEntities(10).find((e) => e.entityId === result.entityIds.Son)!.heading
    expect(Math.cos(final - heading)).toBeCloseTo(1, 6)
  }
})

it('plays body-specific walk ends on the existing route and plant grid, including cuts and reverse seeks', () => {
  const steps = Array.from({ length: 31 }, (_, f) => {
    const p = 2 * Math.PI * f / 30
    return { hipLX: 0.3 * Math.sin(p), hipRX: -0.3 * Math.sin(p), kneeL: 0.9 * Math.max(0, -Math.cos(p)), kneeR: 0.9 * Math.max(0, Math.cos(p)) }
  })
  for (const id of ['walk', 'walkFemale']) registerMocapClip(id, syntheticClip(MALE, steps, { loop: true, grounded: true }))
  for (const id of ['walkStart', 'walkStop', 'walkStartF', 'walkStopF'])
    registerMocapClip(id, syntheticClip(MALE, steps, { inPlace: false, hips: (f) => ({ x: 0, y: -bodyLowY({ assetId: MALE }, steps[f]!), z: -f / 60 }) }))
  for (const assetId of [MALE, FEMALE]) {
    const result = performanceOf('Son walk to 0, -4 at 1', { cast: [{ ...DOC.cast[2]!, assetId }], shots: [{ id: 'full', start: 0, duration: 12 }, { id: 'cut', start: 1.31, duration: 10 }] }, emptySet())
    const id = result.entityIds.Son!
    const seen = new Set<string>()
    const bare = structuredClone(result.scene)
    for (const take of bare.blocking) for (const track of take.tracks) for (const mark of track.marks) delete mark.walkClips
    const baseline = new ShotEvaluator(bare, result.ev.shot)
    for (let f = 0; f < 288; f++) {
      const a = result.ev.evaluateEntities(f / 24).find((e) => e.entityId === id)!
      const b = baseline.evaluateEntities(f / 24).find((e) => e.entityId === id)!
      expect(a.position).toEqual(b.position)
      if (a.walkClip) {
        seen.add(a.walkClip.id)
        if (f % 6 === 0) {
          const actual = result.ev.finalPoseAt(id, f / 24)!.points
          const expected = baseline.finalPoseAt(id, f / 24)!.points
          for (const key of ['pelvis', 'footL', 'footR'] as const)
            expect(Math.hypot(actual[key].x - expected[key].x, actual[key].y - expected[key].y, actual[key].z - expected[key].z), `plant ${assetId} ${key} frame ${f}`).toBeLessThan(1e-6)
        }
      }
    }
    expect(seen).toEqual(new Set(assetId === FEMALE ? ['walkStartF', 'walkStopF'] : ['walkStart', 'walkStop']))
    const before = checkMotion(bare, result.ev.shot, []).metrics
    for (const metric of checkMotion(result.scene, result.ev.shot, []).metrics.filter((m) => ['head', 'jumps', 'footSlide', 'glide'].includes(m.id))) {
      // The invented loop has a sharp knee reversal; transitions must not
      // worsen its baseline. Runtime real takes face every absolute gate.
      const limit = Math.max(metric.limit, before.find((m) => m.id === metric.id)!.worst)
      expect(metric.worst, `${assetId} ${metric.id} at ${metric.where?.t}`).toBeLessThanOrEqual(limit)
    }
    const cut = result.shotAt(1)
    for (const t of [5.6, 0.3, 0, 5.9]) {
      const a = cut.finalPoseAt(id, t)!.points
      const b = result.ev.finalPoseAt(id, t + 1.31)!.points
      for (const key of ['head', 'pelvis', 'handL', 'handR', 'footL', 'footR'] as const)
        expect(Math.hypot(a[key].x - b[key].x, a[key].y - b[key].y, a[key].z - b[key].z), assetId + ' ' + key + ' at ' + t).toBeLessThan(1e-6)
    }
  }
})

it('bounds a fast captured head beat even when its clip is compressed into a short cue', () => {
  const poses = Array.from({ length: 61 }, (_, f) => ({ headY: f === 30 ? 0.8 : 0 }))
  registerMocapClip('shakeNo', syntheticClip(MALE, poses))
  const result = performanceOf('Son shake head quick at 2')
  const report = checkMotion(result.scene, result.ev.shot, [])
  expect(report.metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('keeps a prop take from replacing the directed head performance', () => {
  registerMocapClip('pickUpSmall', syntheticClip(MALE, sweep({}, { headY: 0.8, shoulderRX: -0.3 }, 31)))
  const result = performanceOf('Mother take cup at 1')
  const id = result.entityIds.Mother!
  const bare = structuredClone(result.scene)
  for (const take of bare.blocking) for (const tr of take.tracks)
    if (tr.entityId === id && tr.acting) tr.acting.gestures = []
  const before = new ShotEvaluator(bare, result.ev.shot)
  const a = result.ev.finalPoseAt(id, 1.5)!.frames.head.r
  const b = before.finalPoseAt(id, 1.5)!.frames.head.r
  expect(Math.atan2(a[2]!, a[8]!)).toBeCloseTo(Math.atan2(b[2]!, b[8]!), 6)
})

it('round-trips valid transition choices and drops malformed choices without losing the walk', () => {
  const doc = createProject('Transition schema')
  const scene = doc.scenes[0]!
  scene.blocking[0]!.tracks.push({ entityId: 'actor', marks: [
    { id: 'a', time: 0, position: { x: 0, y: 0, z: 0 }, gait: 'stand', hold: 0, easeIn: 0, easeOut: 0, walkClips: { start: 'walkStart', stop: 'walkStop' } },
    { id: 'b', time: 2, position: { x: 0, y: 0, z: -2 }, gait: 'walk', hold: 0, easeIn: 0, easeOut: 0, walkClips: { start: 12 as unknown as string, stop: '' } }
  ] })
  const loaded = parseProject(serializeProject(doc)).doc!.scenes[0]!.blocking[0]!.tracks[0]!.marks
  expect(loaded[0]!.walkClips).toEqual({ start: 'walkStart', stop: 'walkStop' })
  expect(loaded[1]!.walkClips).toBeUndefined()
  expect(loaded[1]!.position.z).toBe(-2)
})

it('an explicit look stays on its target when the selected idle already bows the head', () => {
  for (const id of ['idleWeight', 'idleListen']) registerMocapClip(id, syntheticClip(MALE, Array.from({ length: 60 }, () => ({ headX: 0.9 })), { loop: true }))
  const result = performanceOf('Son look at 0, -4 at 1', { cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }] }, emptySet())
  const id = result.entityIds.Son!
  const state = result.ev.evaluateEntities(2).find((e) => e.entityId === id)!
  const pose = result.ev.finalPoseAt(id, 2)!
  const r = pose.frames.head.r
  const forward = toWorld({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, { x: 0, y: 0, z: 0 }, state.heading, 1)
  const target = { x: -pose.points.head.x, y: 1 - pose.points.head.y, z: -4 - pose.points.head.z }
  const dot = forward.x * target.x + forward.y * target.y + forward.z * target.z
  const error = Math.acos(Math.max(-1, Math.min(1, dot / Math.hypot(target.x, target.y, target.z)))) * 180 / Math.PI
  expect(error).toBeLessThanOrEqual(20)
})

it('eases a walk take in when the walk begins on export frame zero', () => {
  loopClip('walk', 31, { hipLX: 0.3, hipRX: -0.3 })
  registerMocapClip('walkStart', syntheticClip(MALE, Array.from({ length: 31 }, () => ({ headY: 0.5 })), { inPlace: false, hips: (f) => ({ x: 0, y: 0, z: -f / 30 }) }))
  const result = performanceOf('Son walk to 0, -4 at 0', { cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }] }, emptySet())
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('does not skip preparation frames when a walk take pauses its root', () => {
  registerMocapClip('walkStart', syntheticClip(MALE, Array.from({ length: 31 }, (_, f) => ({ torsoY: f / 60 })), {
    inPlace: false, hips: (f) => ({ x: 0, y: 0, z: -(f < 10 ? f * 0.02 : f < 20 ? 0.2 : 0.2 + (f - 20) * 0.03) })
  }))
  const actor = createEntity(MALE, 'Walker', { x: 0, y: 0, z: 0 })
  const at = (distance: number, elapsed: number) => walkClipAt({ start: 'walkStart' }, actor, 4, distance, { elapsed, duration: 4, leave: 0.15, arrive: 0.15 })!
  const a = at(0.19, 0.4)
  const b = at(0.21, 0.4 + 1 / 24)
  expect(b.t - a.t).toBeGreaterThan(0)
  expect(b.t - a.t).toBeLessThan(0.15)
})

it('fits a turn take into the stepped blocking cue instead of delaying fixed speech', () => {
  registerMocapClip('turn90L', syntheticClip(MALE, sweep({}, { torsoY: 0.2, kneeL: 0.1 }, 61)))
  const result = performanceOf('Son turn to -3, 4 at 1', { cast: [DOC.cast[2]!], lines: [{ id: 'l', who: 'Son', text: 'No.', start: 2.3, end: 3 }] }, emptySet())
  const facing = result.ev.evaluateEntities(2.25).find((e) => e.entityId === result.entityIds.Son)!.heading
  expect(facing).toBeCloseTo(Math.PI / 2, 6)
})

it('keeps the final stop pose after arrival when the captured root stops before the arms settle', () => {
  registerMocapClip('walkStop', syntheticClip(MALE, Array.from({ length: 31 }, (_, f) => ({ shoulderRX: -f / 30 })), {
    inPlace: false, hips: (f) => ({ x: 0, y: 0, z: -Math.min(20, f) / 40 })
  }))
  const actor = createEntity(MALE, 'Walker', { x: 0, y: 0, z: 0 })
  const arriving = walkClipAt({ stop: 'walkStop' }, actor, 4, 4, { elapsed: 4, duration: 4, leave: 0.15, arrive: 0.15 })!
  const stopped = walkClipAt({ stop: 'walkStop' }, actor, 4, 4)!
  expect(arriving.t).toBe(1)
  expect(stopped.t).toBe(1)
})

it('keeps a non-binary stop distance on the inclusive arrival boundary', () => {
  registerMocapClip('walkStop', syntheticClip(MALE, Array.from({ length: 31 }, () => ({})), { inPlace: false, hips: (f) => ({ x: 0, y: 0, z: -f / 300 }) }))
  const actor = createEntity(MALE, 'Walker', { x: 0, y: 0, z: 0 })
  expect(walkClipAt({ stop: 'walkStop' }, actor, 3.25, 3.25)?.id).toBe('walkStop')
})

it('finishes changing idle soon after a movement ends in a new emotion', () => {
  for (const id of ['idleWeight', 'idleListen', 'idleSad']) loopClip(id, 90, { torsoX: 0.03 })
  const result = performanceOf('Son turn to -3, 4 at 1', { cast: [DOC.cast[2]!], lines: [{ id: 'l', who: 'Son', text: '[weary] Yes.', start: 1.3, end: 2 }] }, emptySet())
  const state = result.ev.evaluateEntities(2.3).find((e) => e.entityId === result.entityIds.Son)!
  expect(state.clip?.id).toBe('idleSad')
  expect(state.clip?.from).toBeUndefined()
  expect(state.clip?.w ?? 1).toBe(1)
})

it('keeps a drama idle planted when its captured root sways over shallow foot contacts', () => {
  registerMocapClip('idleWeight', syntheticClip(MALE, Array.from({ length: 91 }, () => ({ torsoX: 0.02 })), {
    loop: true, inPlace: false, hips: (f) => ({ x: 0.06 * Math.sin(f / 90 * 2 * Math.PI), y: 0, z: 0 })
  }))
  const result = performanceOf('', { cast: [DOC.cast[2]!] }, emptySet())
  const report = checkMotion(result.scene, result.ev.shot, [])
  expect(report.metrics.find((m) => m.id === 'footSlide')!.pass).toBe(true)
  expect(report.metrics.find((m) => m.id === 'glide')!.pass).toBe(true)
})

it('keeps a large idle change and a new focus within the same head-speed budget', () => {
  for (const [id, headX] of [['idleSad', 0.8], ['idleWeight', -0.1], ['idleListen', -0.1]] as const)
    registerMocapClip(id, syntheticClip(MALE, Array.from({ length: 60 }, () => ({ headX })), { loop: true }))
  const result = performanceOf('', {
    cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }, { ...DOC.cast[0]!, posture: 'stand', seat: undefined, start: { x: 0, z: -4, heading: Math.PI } }],
    lines: [{ id: 'a', who: 'Son', to: 'Father', text: '[weary] Yes.', start: 0, end: 1 }, { id: 'b', who: 'Son', to: 'Father', text: '[defiant] No.', start: 2, end: 3 }]
  }, emptySet())
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('bounds a nervous idle head scan without changing its body clock', () => {
  registerMocapClip('idleNervous', syntheticClip(MALE, Array.from({ length: 61 }, (_, f) => ({ headY: f === 30 ? 1 : 0, torsoX: 0.02 })), { loop: true }))
  const result = performanceOf('Son react anxious at 0', { cast: [DOC.cast[2]!] }, emptySet())
  const id = result.entityIds.Son!
  const a = result.ev.evaluateEntities(1).find((e) => e.entityId === id)!.clip!
  const b = result.ev.evaluateEntities(1.5).find((e) => e.entityId === id)!.clip!
  expect(a.id).toBe('idleNervous')
  expect(b.t - a.t).toBeCloseTo(0.5, 6)
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('does not pull a settled idle back to a previous walking plant at full blend weight', () => {
  loopClip('walk', 31, { hipLX: 0.3, hipRX: -0.3 })
  registerMocapClip('idleWeight', syntheticClip(MALE, Array.from({ length: 61 }, () => ({ hipLZ: 0.2, hipRZ: 0.2 })), { loop: true, grounded: true }))
  const result = performanceOf('Son walk to 0, -2 at 0', { cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }] }, emptySet())
  const id = result.entityIds.Son!
  const marks = result.tracks.get(id)!.marks
  const arrival = marks.find((m) => m.gait === 'walk')!
  const idle = marks.find((m) => m.time > arrival.time && m.clip?.id === 'idleWeight')!
  const a = result.ev.finalPoseAt(id, idle.time - 1e-8)!.points
  const b = result.ev.finalPoseAt(id, idle.time + 1e-8)!.points
  for (const key of ['pelvis', 'footL', 'footR'] as const)
    expect(Math.hypot(a[key].x - b[key].x, a[key].y - b[key].y, a[key].z - b[key].z), key).toBeLessThan(1e-6)
})

it('lands the arriving weight-shift idle without sliding a foot during the last blend frames', () => {
  loopClip('walk', 31, { hipLX: 0.3, hipRX: -0.3 })
  registerMocapClip('idleWeight', syntheticClip(MALE, Array.from({ length: 61 }, (_, f) => ({ hipLZ: 0.2, hipRZ: 0.2, torsoZ: 0.02 * Math.sin(f / 10) })), { loop: true, grounded: true }))
  const result = performanceOf('Son walk to 0, -2 at 0', { cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }] }, emptySet())
  const id = result.entityIds.Son!
  const entity = result.scene.entities.find((e) => e.id === id)!
  const marks = result.tracks.get(id)!.marks
  const arrival = marks.find((m) => m.gait === 'walk')!
  const idle = marks.find((m) => m.time > arrival.time && m.clip?.id === 'idleWeight')!
  const feet = []
  for (let f = Math.ceil((idle.time - 0.3) * 24); f <= Math.ceil((idle.time + 0.5) * 24); f++) {
    const states = result.ev.evaluateEntities(f / 24)
    const state = states.find((s) => s.entityId === id)!
    feet.push(supports(state, result.ev.finalPoseAt(id, f / 24, states)!, personDims(entity.assetId, entity.params), entity.transform.scale, entity.assetId))
  }
  for (const side of ['L', 'R'] as const) expect(stanceDrift(feet.map((s) => s[side]), 24).worst).toBeLessThanOrEqual(0.015)
})

it('keeps both feet down when an arriving idle has the same stance as its base', () => {
  registerMocapClip('idleWeight', syntheticClip(MALE, [{}, {}], { loop: true, grounded: true }))
  const entity = createEntity(MALE, 'Standing', { x: 0, y: 0, z: 0 })
  const state: EntityState = { entityId: entity.id, position: entity.transform.position, heading: 0, gait: 'stand', speed: 0, distanceTravelled: 0, dramaMotion: true }
  const input = (t: number) => ({ ...animationInput(entity, state, t), drama: true, clip: { id: 'idleWeight', t, w: t * 4 } })
  const at = { x: 0, z: 0, heading: 0 }
  const pose = finalSampler(entity)(state, { ...input(0.125), plant: { rate: 96, k0: 0, k1: 12, at, memo: {}, mixed: true, still: true, sample: (k) => ({ input: input(k / 96), at, mixed: true, still: true }) } })
  const feet = supports(state, pose, personDims(MALE), 1, MALE)
  expect(feet.L).toBeDefined()
  expect(feet.R).toBeDefined()
})

it('samples plant history without recomputing acting while retaining its clip clock', () => {
  const result = performanceOf('Son nod at 1', { cast: [DOC.cast[2]!] }, emptySet())
  const full = result.ev.poseStatesAt(1.2).find((e) => e.entityId === result.entityIds.Son)!
  const base = result.ev.poseStatesAt(1.2, false).find((e) => e.entityId === result.entityIds.Son)!
  expect(full.clip?.act).toBeDefined()
  expect(base.clip?.act).toBeUndefined()
  expect(base.acting).toBeUndefined()
  expect(base.clip?.t).toBe(full.clip?.t)
  expect(base.position).toEqual(full.position)
})

it('keeps a stop take on the same lead foot when the gait slows below its idle threshold', () => {
  const steps = Array.from({ length: 31 }, (_, f) => {
    const p = 2 * Math.PI * f / 30
    return { hipLX: 0.3 * Math.sin(p), hipRX: -0.3 * Math.sin(p), kneeL: 0.5 * Math.max(0, -Math.cos(p)), kneeR: 0.5 * Math.max(0, Math.cos(p)) }
  })
  registerMocapClip('walk', syntheticClip(MALE, steps, { loop: true, grounded: true }))
  registerMocapClip('walkStop', syntheticClip(MALE, [{ kneeR: 0.5, hipRX: -0.2, shoulderRX: -1.2 }]))
  const entity = createEntity(MALE, 'Walker', { x: 0, y: 0, z: 0 })
  const sample = finalSampler(entity)
  for (const phase of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const arm = (speed: number) => {
      const state: EntityState = { entityId: entity.id, position: entity.transform.position, heading: 0, gait: 'walk', speed, distanceTravelled: 3.3, loopPhase: phase, dramaMotion: true, walkClip: { id: 'walkStop', t: 0, w: 1, joinT: 0, joinDistance: -0.1 } }
      const input = animationInput(entity, state, 2)
      botInput(entity, state, input, { inputAt: () => null, held: new Set() })
      return sample(state, input).pose!.G[BONE_INDEX.RightArm]!
    }
    const moving = arm(0.06)
    const stopping = arm(0.04)
    moving.forEach((value, i) => expect(value, `phase ${phase}`).toBeCloseTo(stopping[i]!, 6))
  }
})

it('keeps an authored captured shake ahead of automatic talk and stress accents', () => {
  registerMocapClip('shakeNo', syntheticClip(MALE, Array.from({ length: 31 }, (_, f) => ({ headY: 0.3 * Math.sin(Math.PI * f / 30) }))))
  const result = performanceOf('Son shake head at 2.3', { cast: [DOC.cast[2]!], lines: [{ id: 'l', who: 'Son', text: 'NO.', start: 2, end: 3.5 }] }, emptySet())
  const acting = result.tracks.get(result.entityIds.Son!)!.acting!
  expect(acting.gestures!.filter((g) => g.automatic)).toEqual([])
  expect(acting.beats?.filter((b) => b.kind === 'emphasis') ?? []).toEqual([])
})

it('keeps an unopposed captured head beat readable while meeting the angular gate', () => {
  registerMocapClip('shakeNo', syntheticClip(MALE, Array.from({ length: 31 }, (_, f) => ({ headY: 0.3 * Math.sin(Math.PI * f / 30) }))))
  const result = performanceOf('Son shake head at 2', { cast: [DOC.cast[2]!] }, emptySet())
  let peak = 0
  for (let f = 46; f < 79; f++) {
    const r = result.ev.finalPoseAt(result.entityIds.Son!, f / 24)!.frames.head.r
    peak = Math.max(peak, Math.abs(Math.atan2(r[2]!, r[8]!)) * 180 / Math.PI)
  }
  expect(peak).toBeGreaterThan(5)
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('plays a captured two-swing shake once across the authored shake instead of doubling its frequency', () => {
  registerMocapClip('shakeNo', syntheticClip(MALE, Array.from({ length: 61 }, (_, f) => ({ headY: 0.35 * Math.sin(4 * Math.PI * f / 60) }))))
  const result = performanceOf('Son shake head at 2', { cast: [DOC.cast[2]!] }, emptySet())
  const yaw: number[] = []
  for (let f = 45; f < 81; f++) {
    const r = result.ev.finalPoseAt(result.entityIds.Son!, f / 24)!.frames.head.r
    yaw.push(Math.atan2(r[2]!, r[8]!) * 180 / Math.PI)
  }
  const peaks = yaw.filter((v, i) => i > 0 && i < yaw.length - 1 && v > 1 && v > yaw[i - 1]! && v > yaw[i + 1]!)
  expect(peaks).toHaveLength(2)
  expect(Math.max(...yaw) - Math.min(...yaw)).toBeGreaterThan(16)
  expect(checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('retains the head acknowledgement as well as its upper-body gesture', () => {
  registerMocapClip('acknowledge', syntheticClip(MALE, Array.from({ length: 31 }, (_, f) => ({ headY: 0.3 * Math.sin(Math.PI * f / 30) }))))
  const result = performanceOf('Son acknowledge at 1', { cast: [DOC.cast[2]!] }, emptySet())
  const r = result.ev.finalPoseAt(result.entityIds.Son!, 1.5)!.frames.head.r
  expect(Math.abs(Math.atan2(r[2]!, r[8]!))).toBeGreaterThan(0.04)
})

it('does not expand off-screen head repetitions beyond the performance and preroll', () => {
  registerMocapClip('nodYes', syntheticClip(MALE, sweep({}, { headX: 0.1 }, 31)))
  const result = performanceOf('Son nod x1000 quick at 0', { cast: [DOC.cast[2]!], shots: [{ id: 's', start: 0, duration: 3 }] }, emptySet())
  expect(result.tracks.get(result.entityIds.Son!)!.acting!.gestures!.length).toBeLessThanOrEqual(20)
  expect(result.report.warnings.some((w) => /outside/.test(w.message))).toBe(true)
  expect(result.report.warnings.some((w) => w.message.includes('280.25'))).toBe(true)
})

it('chooses an active talking interval around the stressed word instead of a quiet part of a long take', () => {
  registerMocapClip('talkSit', syntheticClip(MALE, Array.from({ length: 301 }, (_, f) => ({ shoulderRX: f >= 240 && f <= 270 ? -1.2 * Math.sin(Math.PI * (f - 240) / 30) : 0 })), { loop: true }))
  const result = performanceOf('', { cast: [DOC.cast[0]!], lines: [{ id: 'l', who: 'Father', text: 'NO.', start: 1, end: 2.5 }] })
  const gesture = result.tracks.get(result.entityIds.Father!)!.acting!.gestures!.find((g) => g.automatic)!
  expect(gesture.id).toBe('talkSit')
  expect(gesture.at).toBeGreaterThanOrEqual(7)
  expect(gesture.at).toBeLessThanOrEqual(8.5)
})

it('mirrors a one-handed speech take onto the free hand', () => {
  registerMocapClip('talkArgue', syntheticClip(MALE, Array.from({ length: 61 }, (_, f) => ({ shoulderRX: -0.8 * Math.sin(Math.PI * f / 60) })), { loop: true }))
  const result = performanceOf('Son take cup at 0', {
    cast: [{ ...DOC.cast[2]!, height: 0.9, start: { x: 0.6, z: 0.3, heading: 0 } }],
    lines: [{ id: 'l', who: 'Son', text: '[angry] NO.', start: 2, end: 3.5 }]
  })
  expect(result.holds.get(result.entities.cup!.id)![0]!.hand).toBe('R')
  const gesture = result.tracks.get(result.entityIds.Son!)!.acting!.gestures!.find((g) => g.automatic)!
  expect(gesture.hand).toBe('L')
  expect(gesture.mirror).toBe(true)
})

it('budgets the acted starting head rather than only the captured pose when taking a focus', () => {
  registerMocapClip('idleSad', syntheticClip(MALE, Array.from({ length: 61 }, () => ({ headX: 0.9, headY: -0.8 })), { loop: true }))
  const result = performanceOf('Son react weary at 0', {
    cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }, { ...DOC.cast[0]!, posture: 'stand', seat: undefined, height: 1.1, start: { x: 0, z: -2, heading: Math.PI } }],
    lines: [{ id: 'l', who: 'Father', to: 'Son', text: 'Listen.', start: 2, end: 3.6 }]
  }, emptySet())
  const metric = checkMotion(result.scene, result.ev.shot, []).metrics.find((m) => m.id === 'head')!
  expect(metric.pass, JSON.stringify(metric)).toBe(true)
})

it('keeps the incoming idle through a turn lead-in instead of switching it in a tenth of a second', () => {
  registerMocapClip('idleWeight', syntheticClip(MALE, Array.from({ length: 61 }, () => ({ shoulderRX: -1 })), { loop: true }))
  registerMocapClip('idleListen', syntheticClip(MALE, Array.from({ length: 61 }, () => ({ shoulderRX: 0 })), { loop: true }))
  for (const seed of [1, 2, 3, 4]) {
    const result = performanceOf('Son turn to -3, 4 at 1', { seed, cast: [DOC.cast[2]!] }, emptySet())
    const marks = result.tracks.get(result.entityIds.Son!)!.marks
    const incoming = marks.find((m) => m.time === 1)!.clip!.id
    expect(marks.filter((m) => m.time >= 1 && m.time <= 1.65).every((m) => m.clip?.id === incoming)).toBe(true)
  }
})

it('keeps the planted correction while leaving an idle at near-zero speed', () => {
  registerMocapClip('idleWeight', syntheticClip(MALE, Array.from({ length: 91 }, () => ({})), {
    loop: true, inPlace: false, hips: (f) => ({ x: 0.06 * Math.sin(f / 90 * 2 * Math.PI), y: 0, z: 0 })
  }))
  loopClip('walk', 31, { hipLX: 0.3, hipRX: -0.3 })
  const result = performanceOf('Son walk to 0, -4 at 1', { cast: [{ ...DOC.cast[2]!, start: { x: 0, z: 0, heading: 0 } }] }, emptySet())
  const id = result.entityIds.Son!
  const a = result.ev.finalPoseAt(id, 1 - 1e-8)!.points
  const b = result.ev.finalPoseAt(id, 1 + 1e-8)!.points
  for (const key of ['pelvis', 'footL', 'footR'] as const)
    expect(Math.hypot(a[key].x - b[key].x, a[key].y - b[key].y, a[key].z - b[key].z), key).toBeLessThan(1e-6)
})

it('bounds captured head movement in a chair-transition variant', () => {
  const seated = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }
  const poses = sweep(seated, {}, 45).map((pose, f) => ({ ...pose, headY: f === 22 ? 1 : 0 }))
  registerMocapClip('sitToStand2', syntheticClip(MALE, poses, { grounded: true, inPlace: false }))
  const chair = { assetId: 'furniture.chair', position: { x: 0, y: 0, z: 0 }, scale: 1 }
  const block = riseFrom(chair, 1, { assetId: MALE }, { heading: 0, phase: 0, idle: 'idle', clip: 'sitToStand2' })
  const s = stage([{ assetId: MALE, marks: numberMarks(block.marks, 'rise') }], block.end + 1)
  s.scene.blocking[0]!.performanceStart = 0
  expect(checkMotion(s.scene, s.shot, []).metrics.find((m) => m.id === 'head')!.pass).toBe(true)
})

it('keeps unowned mocap tracks unchanged inside a take with a drama performance clock', () => {
  const scene = legacyScene()
  const baseline = stateDigest(scene.ev())
  scene.scene.blocking[0]!.performanceStart = 0
  expect(stateDigest(scene.ev())).toBe(baseline)
})
