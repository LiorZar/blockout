// Fork addition (2026): the self-collision check (an arm in its own torso or head); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { bodyVolumes, type ArmPoint } from '@engine/collide/body'
import { armIntrusion, selfCollisions, type SelfInput } from '@engine/collide/self'
import { framePoint, personDims, poseEffectors, poseFrames } from '@engine/skeleton'
import { solveArmIK } from '@engine/weapons'
import type { V3 } from '@engine/types'

const MALE = 'person.mannequinMale'
const FEMALE = 'person.mannequinFemale'

function still(id: string, joints: Record<string, number>): SelfInput {
  const d = personDims(id)
  return { frames: poseFrames(d, joints), local: poseEffectors(d, joints) }
}

function reach(id: string, base: Record<string, number>, side: 'L' | 'R', target: V3): Record<string, number> {
  return { ...base, ...solveArmIK(personDims(id), base, side, target) }
}

describe('self-collision', () => {
  it('passes both mannequins standing with their arms at rest', () => {
    for (const id of [MALE, FEMALE]) expect(selfCollisions(bodyVolumes(id), still(id, {})).fails, id).toEqual([])
  })

  // The female rest forearm grazed the hip until the rest turn (arm-rest.test.ts).
  it('the female rest forearm clears the hip', () => {
    const r = selfCollisions(bodyVolumes(FEMALE), still(FEMALE, {}))
    expect(r.fails).toEqual([])
    expect(r.warnings.filter((w) => w.kind === 'hipGraze')).toEqual([])
  })

  it('fails a near reach whose forearm folds into the chest', () => {
    const d = personDims(MALE)
    const sh = poseFrames(d, {}).shoulderR.p
    const joints = reach(MALE, {}, 'R', { x: sh.x - 0.15, y: sh.y - 0.1, z: sh.z - 0.3 })
    const r = selfCollisions(bodyVolumes(MALE), still(MALE, joints))
    const row = r.fails.find((f) => f.kind === 'armInTorso' && f.arm === 'R')
    expect(row?.into).toBe('chest')
    expect(row!.depthCm).toBeGreaterThan(3)
    expect(armIntrusion(bodyVolumes(MALE), poseFrames(d, joints), 'R')).toBeGreaterThan(0.03)
    expect(armIntrusion(bodyVolumes(MALE), poseFrames(d, {}), 'R')).toBe(0)
  })

  it('fails hands inside the head', () => {
    const d = personDims(MALE)
    const f = poseFrames(d, {})
    const head = framePoint(f.head, { x: 0, y: d.headR + 0.06 * d.s, z: 0 })
    let joints = reach(MALE, {}, 'R', { x: head.x + 0.03, y: head.y, z: head.z })
    joints = reach(MALE, joints, 'L', { x: head.x - 0.03, y: head.y, z: head.z })
    const r = selfCollisions(bodyVolumes(MALE), still(MALE, joints))
    expect(r.fails.filter((x) => (x.hits?.head ?? 0) > 1.5).map((x) => x.arm).sort()).toEqual(['L', 'R'])
  })

  it('fails a left palm crossed more than 10 cm past the right', () => {
    const d = personDims(MALE)
    const chest = poseEffectors(d, {}).chest
    let joints = reach(MALE, {}, 'R', { x: 0.1, y: chest.y - 0.1, z: -0.42 })
    joints = reach(MALE, joints, 'L', { x: 0.25, y: chest.y - 0.1, z: -0.46 })
    const r = selfCollisions(bodyVolumes(MALE), still(MALE, joints))
    expect(r.fails.some((x) => x.kind === 'handsCrossed' && x.depthCm > 10)).toBe(true)
  })

  // Spec §1: a hand resting on the surface is within 1.5 cm and passes, also where the waist front lies inside the 10 cm core.
  it('passes a hand resting on the belly at every build, and fails one pressed 2.5 cm in', () => {
    for (const build of [0.8, 1, 1.3]) {
      const params = { build }
      const d = personDims(MALE, params)
      const vol = bodyVolumes(MALE, params)
      const input = still(MALE, {})
      const e = poseEffectors(d, {})
      const y = e.pelvis.y + 0.45 * (e.chest.y - e.pelvis.y)
      // Under the body's front (where the chest overlaps the waist, the chest's front is outermost).
      const inside = (p: V3): number => Math.max(...(['chest', 'waist', 'pelvis'] as const).map((t) => vol.depth(t, p, input.frames)))
      const at = (sink: number): ArmPoint[] =>
        [0.02, 0.03, 0.04].map((x) => {
          let z = -0.4
          while (inside({ x, y, z }) <= 0 && z < 0) z += 0.0005
          const p = { x, y, z: z + sink }
          const depth = inside(p)
          expect(depth, `build ${build}`).toBeGreaterThan(sink * 0.7)
          expect(depth, `build ${build}`).toBeLessThan(sink + 0.002)
          return { side: 'R' as const, part: 'hand' as const, p }
        })
      const fails = (sink: number) => selfCollisions({ ...vol, armAt: () => at(sink) }, input).fails.filter((r) => r.kind === 'armInTorso')
      expect(fails(0.006), `build ${build}`).toEqual([])
      expect(fails(0.025).length, `build ${build}`).toBe(1)
    }
  })
})
