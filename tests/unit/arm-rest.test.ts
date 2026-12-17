// Fork addition (2026): the rest turn of a hanging mannequin arm (collide/); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { volumesOf } from '@engine/collide/body'
import { selfCollisions } from '@engine/collide/self'
import { bodyShape } from '@engine/floor'
import { MOTION_PRESETS } from '@engine/motions'
import { proceduralPose } from '@engine/person-gait'
import { personDims, poseEffectors, poseFrames, restTurn, type PersonDims, type PoseFrames } from '@engine/skeleton'
import { solveArmIK } from '@engine/weapons'
import { buildAsset } from '@renderer/viewport/builders'

const MALE = 'person.mannequinMale'
const FEMALE = 'person.mannequinFemale'
const BODIES: [string, Record<string, number>][] = []
for (const id of [MALE, FEMALE]) for (const height of [0.8, 1.2]) for (const build of [0.8, 1.3]) BODIES.push([id, { height, build }])

/** Deepest (m) the forearm and hand reach into the pelvis and waist grown by `margin`. */
function hipDepth(d: PersonDims, frames: PoseFrames, margin: number): number {
  const vol = volumesOf(d)
  let worst = 0
  for (const a of vol.armAt(frames)) {
    if (a.part === 'elbowJoint') continue
    for (const t of ['pelvis', 'waist'] as const) worst = Math.max(worst, vol.depth(t, a.p, frames, undefined, margin))
  }
  return worst
}

const input = (gait: 'stand' | 'walk', phase: number, overrides?: Record<string, number>) => ({ gait, phase, speed: gait === 'walk' ? 1.3 : 0, distance: phase * 1.4, time: phase, overrides })

function noRest(d: PersonDims): PersonDims {
  return { ...d, armRest: undefined }
}

describe('the rest turn of a hanging mannequin arm', () => {
  it('armRest clears the hips', () => {
    for (const [id, params] of BODIES) {
      const d = personDims(id, params)
      expect(d.armRest, id).toBeGreaterThanOrEqual(0)
      const joints = proceduralPose(bodyShape(id, params), input('stand', 0)).joints
      const frames = poseFrames(d, joints)
      const r = selfCollisions(volumesOf(d), { frames, local: poseEffectors(d, joints) })
      expect(r.fails, `${id} ${JSON.stringify(params)}`).toEqual([])
      expect(r.warnings.filter((w) => w.kind === 'hipGraze'), `${id} ${JSON.stringify(params)}`).toEqual([])
      expect(hipDepth(d, frames, 0.009), `${id} ${JSON.stringify(params)}`).toBe(0)
    }
    // The female's forearm grazed her hip; the male's hanging arm clears by itself at the narrow builds.
    expect(personDims(FEMALE).armRest).toBeGreaterThan(0.05)
  })

  it('armRest is the smallest such turn', () => {
    for (const [id, params] of BODIES) {
      const d = personDims(id, params)
      if (!d.armRest) {
        expect(hipDepth(d, poseFrames(d, {}), 0.01), `${id} ${JSON.stringify(params)} clears with no turn`).toBe(0)
        continue
      }
      const less = { ...d, armRest: d.armRest * 0.95 }
      expect(hipDepth(less, poseFrames(less, {}), 0.01), `${id} ${JSON.stringify(params)}`).toBeGreaterThan(0)
    }
  })

  it('the channels never hold the rest turn', () => {
    const joints = proceduralPose(bodyShape(FEMALE), input('stand', 0)).joints
    expect(Math.abs(joints.shoulderLZ!)).toBeLessThan(1e-12)
    expect(Math.abs(joints.shoulderRZ!)).toBeLessThan(1e-12)
    const d = personDims(FEMALE)
    expect(restTurn(d, {}, 'L')).toBe(d.armRest)
    expect(restTurn(d, { shoulderLX: -0.6 }, 'L')).toBe(0)
    expect(restTurn(d, { shoulderLX: -0.6 }, 'R')).toBe(d.armRest)
  })

  it('posed arms are unchanged', () => {
    const clap = MOTION_PRESETS.find((m) => m.id === 'clap')!.keyframes.map((k) => k.joints)
    const guard = { shoulderRX: -0.9, elbowR: 1.8 }
    const d = personDims(MALE)
    const sh = poseFrames(d, {}).shoulderR.p
    const reach = solveArmIK(d, {}, 'R', { x: sh.x + 0.05, y: sh.y - 0.1, z: sh.z - 0.55 })
    const built = buildAsset(MALE, {})
    for (const joints of [...clap, guard, reach] as Record<string, number>[]) {
      for (const side of ['L', 'R'] as const) {
        const m = Math.max(...['X', 'Y', 'Z'].map((a) => Math.abs(joints[`shoulder${side}${a}`] ?? 0)), Math.abs(joints[`elbow${side}`] ?? 0))
        if (m < 0.6) continue
        const a = poseFrames(d, joints)
        const b = poseFrames(noRest(d), joints)
        for (const bone of [`shoulder${side}`, `elbow${side}`] as const) {
          for (let i = 0; i < 9; i++) expect(Object.is(a[bone].r[i], b[bone].r[i]), `${bone} r${i}`).toBe(true)
          for (const k of ['x', 'y', 'z'] as const) expect(Object.is(a[bone].p[k], b[bone].p[k]), `${bone} p.${k}`).toBe(true)
        }
        built.animate!({ ...input('stand', 0, joints), time: 0 })
        const z = built.group.getObjectByName(`shoulder${side}`)!.rotation.z
        expect(z).toBe(side === 'L' ? 0 - (joints.shoulderLZ ?? 0) : 0 + (joints.shoulderRZ ?? 0))
      }
    }
  })

  it('walk arms clear the hips', () => {
    for (const id of [MALE, FEMALE]) {
      const d = personDims(id)
      const vol = volumesOf(d)
      for (let f = 0; f < 24; f++) {
        const joints = proceduralPose(bodyShape(id), input('walk', f / 24)).joints
        const r = selfCollisions(vol, { frames: poseFrames(d, joints), local: poseEffectors(d, joints) })
        expect(r.fails, `${id} @${f}`).toEqual([])
        expect(r.warnings.filter((w) => w.kind === 'hipGraze'), `${id} @${f}`).toEqual([])
      }
    }
  })

  it('solveArmIK lands with the rest turn', () => {
    for (const id of [MALE, FEMALE]) {
      const d = personDims(id)
      for (const side of ['L', 'R'] as const) {
        const hand = poseEffectors(d, {})[side === 'L' ? 'handL' : 'handR']
        // The hanging hand itself, and a point 1 cm up and 2 cm in front of it (the arm hangs at full reach).
        for (const target of [hand, { x: hand.x, y: hand.y + 0.01, z: hand.z - 0.02 }]) {
          const got = poseEffectors(d, solveArmIK(d, {}, side, target))[side === 'L' ? 'handL' : 'handR']
          expect(Math.hypot(got.x - target.x, got.y - target.y, got.z - target.z), `${id} ${side}`).toBeLessThan(0.001)
        }
      }
    }
  })

  it('classic people have no rest turn', () => {
    for (const id of ['person.man', 'person.woman', 'person.child', 'person.elderly']) {
      const d = personDims(id)
      expect(d.armRest, id).toBeUndefined()
      expect(restTurn(d, {}, 'L')).toBe(0)
    }
  })
})
