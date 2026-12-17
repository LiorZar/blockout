// Fork addition (2026): bodies and props in the set (the collision check); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { bodyVolumes } from '@engine/collide/body'
import { boxTris, triMesh } from '@engine/collide/mesh'
import { bodySamples, setCollisions, type CollisionSet, type SetPiece } from '@engine/collide/set'
import { selfCollisions } from '@engine/collide/self'
import { finalSampler, type FinalPose } from '@engine/mocap/final-pose'
import { personDims, poseFrames } from '@engine/skeleton'
import { solveArmIK } from '@engine/weapons'
import type { Entity, EntityState, GaitId, V3 } from '@engine/types'

const MALE = 'person.mannequinMale'

interface Body {
  e: Entity
  st: EntityState
  pose: FinalPose
}

function person(id: string, x: number, z: number, heading = 0, gait: GaitId = 'stand'): Body {
  const e: Entity = { id, assetId: MALE, name: id, transform: { position: { x, y: 0, z }, rotationY: heading, scale: 1 } }
  const st: EntityState = { entityId: id, position: { x, y: 0, z }, heading, gait, distanceTravelled: 0, speed: 0 }
  const pose = finalSampler(e)(st, { gait, phase: 0, speed: 0, distance: 0, time: 0 })
  return { e, st, pose }
}

const box = (id: string, min: V3, max: V3): SetPiece => ({ entityId: id, name: id, mesh: triMesh(boxTris(min, max)) })

function check(bodies: Body[], pieces: SetPiece[], extra: { e: Entity; st: EntityState }[] = []) {
  const set: CollisionSet = { key: 'test', pieces }
  return setCollisions(set, { entities: [...bodies.map((b) => b.e), ...extra.map((x) => x.e)] }, [...bodies.map((b) => b.st), ...extra.map((x) => x.st)], new Map(bodies.map((b) => [b.e.id, b.pose])))
}

const samples = (b: Body): V3[] => bodySamples(bodyVolumes(MALE), b.pose)

const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

describe('bodies in the set', () => {
  it('places a pose in the world and back', () => {
    const b = person('A', 1.2, -0.4, 0.7)
    const q = { x: 0.1, y: 1.1, z: -0.05 }
    const back = b.pose.toLocal(b.pose.world(q))
    expect(back.x).toBeCloseTo(q.x, 9)
    expect(back.y).toBeCloseTo(q.y, 9)
    expect(back.z).toBeCloseTo(q.z, 9)
    expect(b.pose.world(b.pose.local.handR).x).toBeCloseTo(b.pose.points.handR.x, 9)
  })

  it('finds a standing body 2.4 cm into a chair, and nothing 10 cm away', () => {
    const b = person('A', 0, 0)
    const front = Math.min(...samples(b).map((p) => p.z))
    const chair = (dz: number): SetPiece => box('set-chair', { x: -1, y: -0.5, z: front - 0.5 + dz }, { x: 1, y: 2.5, z: front + 0.024 + dz })
    const rows = check([b], [chair(0)])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.a).toBe('A')
    expect(rows[0]!.b).toBe('set-chair')
    expect(rows[0]!.overlapCm).toBeGreaterThan(2.1)
    expect(rows[0]!.overlapCm).toBeLessThan(2.7)
    expect(rows[0]!.expectedContact).toBeUndefined()
    expect(check([b], [chair(-0.1)])).toEqual([])
  })

  it('expects a sitting body on its seat, and fails its shins in the bench shelf', () => {
    const b = person('A', 0, 0, 0, 'sit')
    const pel = b.pose.points.pelvis
    const all = samples(b)
    const bottom = Math.min(...all.filter((p) => Math.hypot(p.x - pel.x, p.z - pel.z) < 0.15).map((p) => p.y))
    const seat = box('set-chair', { x: pel.x - 0.25, y: 0, z: pel.z - 0.25 }, { x: pel.x + 0.25, y: bottom + 0.02, z: pel.z + 0.25 })
    const rows = check([b], [seat])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.b === 'set-chair' && r.expectedContact)).toBe(true)
    const knee = b.pose.points.kneeL
    const shin = all.filter((p) => p.y > 0.17 && p.y < knee.y - 0.15)
    const front = Math.min(...shin.map((p) => p.z))
    const shelf = box('set-bench', { x: -1, y: 0.12, z: front - 0.4 }, { x: 1, y: knee.y - 0.1, z: front + 0.023 })
    const bench = check([b], [seat, shelf]).filter((r) => r.b === 'set-bench')
    expect(bench).toHaveLength(1)
    expect(bench[0]!.expectedContact).toBeUndefined()
    expect(bench[0]!.overlapCm).toBeGreaterThanOrEqual(2)
  })

  it('lets feet stand on a floor slab but not in a chair leg', () => {
    const b = person('A', 0, 0)
    const slab = box('set-floor', { x: -3, y: -0.1, z: -3 }, { x: 3, y: 0, z: 3 })
    expect(check([b], [slab])).toEqual([])
    const left = samples(b).filter((p) => p.y < 0.05 && p.x < 0)
    const toe = Math.min(...left.map((p) => p.z))
    const leg = box('set-leg', { x: -0.5, y: 0, z: toe - 0.3 }, { x: 0, y: 0.45, z: toe + 0.04 })
    const rows = check([b], [slab, leg])
    expect(rows.map((r) => r.b)).toEqual(['set-leg'])
  })

  it('skips a held prop against its holder, and tests it where it renders', () => {
    const b = person('A', 0, 0)
    const hand = b.pose.points.handR
    const prop: Entity = { id: 'prop-cup', assetId: 'prop.cup', name: 'cup', transform: { position: hand, rotationY: 0, scale: 1 }, holds: [{ by: 'A', hand: 'R', from: 0, to: 10 }] }
    const cup: SetPiece = { entityId: 'prop-cup', name: 'cup', mesh: triMesh(boxTris({ x: -0.04, y: -0.06, z: -0.04 }, { x: 0.04, y: 0.06, z: 0.04 })), moving: true }
    const at = (position: V3, propTilt?: number): EntityState => ({ entityId: 'prop-cup', position, heading: 0, gait: 'stand', distanceTravelled: 0, speed: 0, ...(propTilt ? { propTilt } : {}) })
    expect(check([b], [cup], [{ e: prop, st: at(hand) }])).toEqual([])
    const shelf = box('set-shelf', { x: 1, y: 0.5, z: -0.5 }, { x: 2, y: 0.9, z: 0.5 })
    const rows = check([b], [cup, shelf], [{ e: prop, st: at({ x: 1.05, y: 0.95, z: 0 }, 0.5) }])
    expect(rows.map((r) => `${r.a}>${r.b}`)).toEqual(['prop-cup>set-shelf'])
  })

  it('reports two bodies chest to chest as body contact', () => {
    const a = person('A', 0, 0)
    const b = person('B', 0, -0.15, Math.PI)
    const rows = check([a, b], [])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.bodyContact)).toBe(true)
  })

  it('in one mesh with its own table and walls, expects only the seat under a sitting body', () => {
    const b = person('A', 0, 0, 0, 'sit')
    const pel = b.pose.points.pelvis
    const all = samples(b)
    const bottom = Math.min(...all.filter((p) => Math.hypot(p.x - pel.x, p.z - pel.z) < 0.15).map((p) => p.y))
    const seat = boxTris({ x: pel.x - 0.25, y: 0, z: pel.z - 0.25 }, { x: pel.x + 0.25, y: bottom + 0.02, z: pel.z + 0.25 })
    const knee = b.pose.points.kneeL
    const shin = all.filter((p) => p.y > 0.17 && p.y < knee.y - 0.15)
    const front = Math.min(...shin.map((p) => p.z))
    const shelf = boxTris({ x: -1, y: 0.12, z: front - 0.4 }, { x: 1, y: knee.y - 0.1, z: front + 0.023 })
    const wall = boxTris({ x: -3, y: 0, z: 2 }, { x: 3, y: 2.5, z: 2.1 })
    const room = (...parts: Float32Array[]): SetPiece => ({ entityId: 'room', name: 'room', mesh: triMesh(join(...parts)) })
    const rows = check([b], [room(seat, shelf, wall)])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.b).toBe('room')
    expect(rows[0]!.expectedContact).toBeUndefined()
    expect(rows[0]!.overlapCm).toBeGreaterThanOrEqual(2)
    expect(check([b], [room(seat, wall)])).toEqual([])
  })

  it('does not take a standing body for a sitting one by its clip name', () => {
    const b = person('A', 0, 0)
    const pel = b.pose.points.pelvis
    const crate = box('set-crate', { x: pel.x - 0.25, y: 0, z: pel.z - 0.25 }, { x: pel.x + 0.25, y: 0.47, z: pel.z + 0.25 })
    const rows = check([{ ...b, st: { ...b.st, clip: { id: 'sit-ups', t: 0 } } }], [crate])
    expect(rows.map((r) => r.b)).toEqual(['set-crate'])
    expect(rows[0]!.expectedContact).toBeUndefined()
  })

  it('scales a body by its transform: its samples and its self depth', () => {
    const builds: Record<string, number>[] = [{}, { height: 0.8, build: 1.3 }, { height: 1.2, build: 0.8 }]
    for (const params of builds) {
      const d = personDims(MALE, params)
      const sh = poseFrames(d, {}).shoulderR.p
      const overrides = solveArmIK(d, {}, 'R', { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - 0.3 })
      const at = (scale: number) => {
        const e: Entity = { id: 'A', assetId: MALE, name: 'A', params, transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale } }
        const st: EntityState = { entityId: 'A', position: { x: 0, y: 0, z: 0 }, heading: 0, gait: 'stand', distanceTravelled: 0, speed: 0 }
        const pose = finalSampler(e)(st, { gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0, overrides, scale })
        const self = selfCollisions(bodyVolumes(MALE, params), { frames: pose.frames, local: pose.local, pose: pose.pose, world: pose.world, scale: pose.scale })
        return { samples: bodySamples(bodyVolumes(MALE, params), pose), self: self.fails.find((r) => r.kind === 'armInTorso' && r.arm === 'R') }
      }
      const one = at(1)
      const big = at(1.25)
      expect(big.samples).toHaveLength(one.samples.length)
      for (let i = 0; i < one.samples.length; i++) {
        expect(big.samples[i]!.x).toBeCloseTo(one.samples[i]!.x * 1.25, 9)
        expect(big.samples[i]!.y).toBeCloseTo(one.samples[i]!.y * 1.25, 9)
        expect(big.samples[i]!.z).toBeCloseTo(one.samples[i]!.z * 1.25, 9)
      }
      expect(one.self, JSON.stringify(params)).toBeDefined()
      expect(Math.abs(big.self!.depthCm - one.self!.depthCm * 1.25), JSON.stringify(params)).toBeLessThan(0.15)
    }
  })
})
