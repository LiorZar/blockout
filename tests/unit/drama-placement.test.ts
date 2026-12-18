// Fork addition (2026): the Drama Director keeps standing bodies out of the set (collide/); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bodyVolumes } from '@engine/collide/body'
import { boxTris, triMesh } from '@engine/collide/mesh'
import { bodySamples, setCollisions, type CollisionSet } from '@engine/collide/set'
import { solveDrama } from '@engine/drama/solve'
import { dramaSolveKey } from '@engine/drama/solve-memo'
import { ShotEvaluator } from '@engine/evaluate'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createEntity, createProject } from '@engine/schema'
import type { DramaDoc, Scene, V3 } from '@engine/types'
import { MALE, registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'

beforeAll(() => {
  registerFixtureBots()
  registerDramaClips()
})
afterAll(() => {
  clearMocapBodies()
  clearMocapClips()
})

const doc = (beats: string): DramaDoc => ({
  id: 'dp',
  name: 'Placement',
  seed: 3,
  shotIds: {},
  cast: [{ who: 'Son', assetId: MALE, start: { x: 0, z: 0, heading: 0 }, posture: 'stand' }],
  lines: [],
  beats,
  shots: [{ id: 's', start: 0, duration: 4 }]
})

/** A solve played back: the scene with its cast, and the cast's world surface and set rows at a time. */
function played(d: DramaDoc, set?: CollisionSet) {
  const scene: Scene = createProject('Placement').scenes[0]!
  const sol = solveDrama(d, scene, 24, set ? { collision: set } : {})
  for (const c of sol.spawn) scene.entities.push({ ...createEntity(c.assetId, c.who, { x: c.start.x, y: 0, z: c.start.z }), id: sol.entityIds[c.who]! })
  const take = sol.shotTakes.get('s')!
  scene.blocking.push(take)
  const ev = new ShotEvaluator(scene, { ...scene.shots[0]!, id: 's', duration: 4, blockingTakeId: take.id })
  const id = sol.entityIds.Son!
  const at = (t: number) => {
    const states = ev.evaluateEntities(t)
    const pose = ev.finalPoseAt(id, t, states)!
    const e = scene.entities.find((x) => x.id === id)!
    return { states, pose, samples: bodySamples(bodyVolumes(e.assetId, e.params), pose), position: states.find((s) => s.entityId === id)!.position }
  }
  const rows = (t: number): string[] => {
    const a = at(t)
    return set ? setCollisions(set, scene, a.states, new Map([[id, a.pose]]), take).filter((r) => r.a === id && !r.expectedContact && !r.bodyContact).map((r) => `${r.b} ${r.overlapCm} cm`) : []
  }
  return { sol, at, rows }
}

/** A crate whose -x face is `into` m inside the body's +x side (the body's surface at that time). */
function crateBeside(samples: V3[], into: number): CollisionSet {
  const maxX = Math.max(...samples.map((p) => p.x))
  const minZ = Math.min(...samples.map((p) => p.z))
  const maxZ = Math.max(...samples.map((p) => p.z))
  return { key: `crate-${maxX}`, pieces: [{ entityId: 'crate', name: 'crate', mesh: triMesh(boxTris({ x: maxX - into, y: 0, z: minZ - 0.2 }, { x: maxX - into + 0.4, y: 1.2, z: maxZ + 0.2 })) }] }
}

const flat = (p: V3, q: V3): number => Math.hypot(p.x - q.x, p.z - q.z)

/** Frame times from `from` to `to` at 24 fps. */
const times = (from: number, to: number): number[] => Array.from({ length: Math.round((to - from) * 24) + 1 }, (_, i) => from + i / 24)

/** A played walk's arrival: its last steps and its settle (0.4 s before its arrival mark to 0.35 s after). */
function arriving(p: ReturnType<typeof played>): number[] {
  const arrive = p.sol.tracks.get(p.sol.entityIds.Son!)!.marks.find((m) => m.gait === 'walk')!.time
  return times(arrive - 0.4, arrive + 0.35)
}

describe('drama placement', () => {
  it('moves a body that starts 2.4 cm into a crate to the nearest clear spot', () => {
    const plain = played(doc('Son nod at 1'))
    const set = crateBeside(plain.at(0).samples, 0.024)
    const moved = played(doc('Son nod at 1'), set)
    const shift = flat(moved.at(0).position, plain.at(0).position)
    expect(shift).toBeGreaterThan(0.005)
    expect(shift).toBeLessThanOrEqual(0.3)
    expect(moved.sol.report.did.some((d) => /^Moved Son 0\.\d\d m to clear crate$/.test(d)), moved.sol.report.did.join('; ')).toBe(true)
    expect(moved.rows(0)).toEqual([])
  })

  it('moves a walk that arrives 2.4 cm into a crate', () => {
    const plain = played(doc('Son walk to 1.5, 0 at 0.3'))
    const end = plain.at(3.9)
    expect(flat(end.position, { x: 1.5, y: 0, z: 0 })).toBeLessThan(0.01)
    // Its arrival as played (its last steps, its settle and its stand) goes 2.4 cm into the crate.
    const arrival = arriving(plain)
    const set = crateBeside([...arrival, 3.9].flatMap((t) => plain.at(t).samples), 0.024)
    const moved = played(doc('Son walk to 1.5, 0 at 0.3'), set)
    expect(moved.sol.report.did.some((d) => /^Moved Son 0\.\d\d m to clear crate$/.test(d)), moved.sol.report.did.join('; ')).toBe(true)
    expect(flat(moved.at(3.9).position, end.position)).toBeLessThanOrEqual(0.3)
    for (const t of [...arriving(moved), 3.9]) expect(moved.rows(t), `${t.toFixed(3)} s`).toEqual([])
  })

  it('moves a walk whose last steps reach into a crate its stand clears', () => {
    const plain = played(doc('Son walk to 1.5, 0 at 0.3'))
    const arrive = arriving(plain)
    const stand = [...times(arrive.at(-1)! + 0.3, 3.9)].flatMap((t) => plain.at(t).samples)
    const steps = arrive.flatMap((t) => plain.at(t).samples)
    // The side where the last steps reach furthest past the stand.
    const sides = [
      { k: 'x' as const, s: 1 },
      { k: 'x' as const, s: -1 },
      { k: 'z' as const, s: 1 },
      { k: 'z' as const, s: -1 }
    ].map((d) => ({ ...d, stand: Math.max(...stand.map((p) => d.s * p[d.k])), steps: Math.max(...steps.map((p) => d.s * p[d.k])) }))
    const side = sides.reduce((a, b) => (b.steps - b.stand > a.steps - a.stand ? b : a))
    expect(side.steps - side.stand, JSON.stringify(sides)).toBeGreaterThan(0.05)
    // A crate on that side that the stand clears and the last steps go 3 cm into.
    const face = side.s * (side.steps - 0.03)
    const far = face + side.s * 0.4
    const lo = { x: -3, y: 0, z: -3 }
    const hi = { x: 3, y: 1.8, z: 3 }
    lo[side.k] = Math.min(face, far)
    hi[side.k] = Math.max(face, far)
    const set: CollisionSet = { key: 'swing', pieces: [{ entityId: 'crate', name: 'crate', mesh: triMesh(boxTris(lo, hi)) }] }
    const moved = played(doc('Son walk to 1.5, 0 at 0.3'), set)
    expect(moved.sol.report.did.some((d) => /^Moved Son 0\.\d\d m to clear crate$/.test(d)), moved.sol.report.did.join('; ')).toBe(true)
    for (const t of [...arriving(moved), 3.9]) expect(moved.rows(t), `${t.toFixed(3)} s`).toEqual([])
  })

  it('warns and leaves a body boxed in on all sides', () => {
    const plain = played(doc('Son nod at 1'))
    const s = plain.at(0).samples
    const lo = { x: Math.min(...s.map((p) => p.x)) - 0.5, y: 0, z: Math.min(...s.map((p) => p.z)) - 0.5 }
    const hi = { x: Math.max(...s.map((p) => p.x)) + 0.5, y: 2.2, z: Math.max(...s.map((p) => p.z)) + 0.5 }
    const set: CollisionSet = { key: 'boxed', pieces: [{ entityId: 'crate', name: 'crate', mesh: triMesh(boxTris(lo, hi)) }] }
    const boxed = played(doc('Son nod at 1'), set)
    expect(flat(boxed.at(0).position, plain.at(0).position)).toBeLessThan(1e-9)
    expect(boxed.sol.report.did.some((d) => d.startsWith('Moved Son'))).toBe(false)
    expect(boxed.sol.report.warnings.some((w) => /^Son stands \d+(\.\d)? cm into crate at s$/.test(w.message)), JSON.stringify(boxed.sol.report.warnings)).toBe(true)
  })

  it('leaves a seated body on its seat', () => {
    const { scene } = kitchen()
    const chair = scene.entities.find((e) => e.label?.text === 'father chair')!
    const c = chair.transform.position
    const set: CollisionSet = { key: 'chair', pieces: [{ entityId: chair.id, name: 'father chair', mesh: triMesh(boxTris({ x: c.x - 0.25, y: 0, z: c.z - 0.25 }, { x: c.x + 0.25, y: 0.47, z: c.z + 0.25 })) }] }
    const plain = solveDrama(DOC, kitchen().scene, 24)
    const seated = solveDrama(DOC, scene, 24, { collision: set })
    const id = plain.entityIds.Father!
    expect(seated.tracks.get(id)!.marks[0]!.position).toEqual(plain.tracks.get(id)!.marks[0]!.position)
    expect(seated.report.did.some((d) => d.startsWith('Moved Father'))).toBe(false)
    expect(seated.report.warnings.some((w) => w.message.startsWith('Father stands'))).toBe(false)
  })

  it('keys the remembered solve by the set', () => {
    const { scene } = kitchen()
    const a: CollisionSet = { key: 'a', pieces: [] }
    const b: CollisionSet = { key: 'b', pieces: [] }
    expect(dramaSolveKey(DOC, scene, 24, { collision: a })).not.toBe(dramaSolveKey(DOC, scene, 24, { collision: b }))
    expect(dramaSolveKey(DOC, scene, 24, { collision: a })).toBe(dramaSolveKey(DOC, scene, 24, { collision: { key: 'a', pieces: [] } }))
  })
})
