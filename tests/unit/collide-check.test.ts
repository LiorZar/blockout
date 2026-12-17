// Fork addition (2026): the motion check's self and collision metrics on the Scene 4 cases; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { checkMotion } from '@engine/drama/check'
import { volumesOf } from '@engine/collide/body'
import { selfCollisions } from '@engine/collide/self'
import { ShotEvaluator } from '@engine/evaluate'
import { personDims, poseEffectors, poseFrames, toWorld } from '@engine/skeleton'
import { solveArmIK } from '@engine/weapons'
import { armorySet, scene4Case, type Scene4Case } from './collision-fixture'

function run(id: Scene4Case, withSet = true) {
  const { scene, shot, chair } = scene4Case(id)
  return checkMotion(scene, shot, [], 24, withSet ? { collision: armorySet(chair) } : {})
}

const metric = (r: ReturnType<typeof checkMotion>, id: 'self' | 'collision') => r.metrics.find((m) => m.id === id)!

/** Each reach of a case at its time: the reaching body's posed joints, its grip (entity-local) and how far the hand lands from it. */
function hands(id: Scene4Case) {
  const { scene, shot, t } = scene4Case(id)
  const states = new ShotEvaluator(scene, shot).evaluateEntities(t)
  return scene.blocking[0]!.tracks.flatMap((tr) => (tr.acting?.reaches ?? []).map((r) => {
    const e = scene.entities.find((x) => x.id === tr.entityId)!
    const st = states.find((x) => x.entityId === tr.entityId)!
    const dims = personDims(e.assetId, e.params)
    const hand = toWorld(poseEffectors(dims, st.joints)[r.hand === 'L' ? 'handL' : 'handR'], st.position, st.heading, e.transform.scale)
    const g = r.grip!
    const c = Math.cos(st.heading)
    const sn = Math.sin(st.heading)
    const k = e.transform.scale
    const target = { x: ((g.x - st.position.x) * c - (g.z - st.position.z) * sn) / k, y: (g.y - st.position.y) / k, z: ((g.x - st.position.x) * sn + (g.z - st.position.z) * c) / k }
    return { who: tr.entityId, hand: r.hand, dims, joints: st.joints ?? {}, target, miss: Math.hypot(hand.x - g.x, hand.y - g.y, hand.z - g.z) }
  }))
}

describe('the motion check on the Scene 4 cases', () => {
  it('N1: Akila standing in the chair fails', () => {
    const r = run('N1')
    expect(metric(r, 'collision').status).toBe('fail')
    const row = r.collisions!.find((c) => c.a === 'char-akila' && c.b === 'set-chair')!
    expect(row.overlapCm).toBeGreaterThan(1.5)
    expect(row.overlapCm).toBeLessThan(3.5)
    expect(row.expectedContact).toBeUndefined()
  })

  it('N2: the chair moved, nothing collides', () => {
    const r = run('N2')
    expect(metric(r, 'collision').status).toBe('pass')
    expect(metric(r, 'self').status).toBe('pass')
  })

  it('N3: Akila inside the pier fails', () => {
    const r = run('N3')
    expect(metric(r, 'collision').status).toBe('fail')
    const row = r.collisions!.find((c) => c.a === 'char-akila' && c.b === 'set-shell')!
    expect(row.overlapCm).toBeGreaterThan(20)
  })

  it('N5: Akila seated on the chair is expected contact', () => {
    const r = run('N5')
    expect(metric(r, 'collision').status).toBe('pass')
    expect(r.collisions!.some((c) => c.a === 'char-akila' && c.b === 'set-chair' && c.expectedContact)).toBe(true)
  })

  it('S51neg: hands pushed into the head fail', () => {
    const r = run('S51neg')
    expect(metric(r, 'self').status).toBe('fail')
    expect(r.selfCollisions!.some((x) => x.entityId === 'char-akila' && (x.hits?.head ?? 0) > 1.5)).toBe(true)
  })

  it('N4: Akila\'s reach clears his chest, the hand on its grip', () => {
    expect(metric(run('N4'), 'self').status).toBe('pass')
    for (const h of hands('N4')) expect(h.miss, `${h.who} ${h.hand}`).toBeLessThan(0.02)
  })

  it('S64: Agatha\'s reaches clear her chest, the hands on their grips', () => {
    expect(metric(run('S64'), 'self').status).toBe('pass')
    for (const h of hands('S64')) expect(h.miss, `${h.who} ${h.hand}`).toBeLessThan(0.02)
  })

  it('N4 and S64 before the fix still fail (plain arm IK)', () => {
    for (const [id, who] of [['N4', 'char-akila'], ['S64', 'char-agatha']] as const) {
      const h = hands(id).filter((x) => x.who === who)
      let joints = { ...h[0]!.joints }
      for (const x of h) {
        delete joints[`shoulder${x.hand}Y`]
        joints = { ...joints, ...solveArmIK(x.dims, joints, x.hand, x.target) }
      }
      const r = selfCollisions(volumesOf(h[0]!.dims), { frames: poseFrames(h[0]!.dims, joints), local: poseEffectors(h[0]!.dims, joints) })
      expect(r.fails.some((f) => f.kind === 'armInTorso' && f.into === 'chest' && f.depthCm > 5), id).toBe(true)
    }
  })

  it('does not apply the collision metric without a set, and does not fail on it', () => {
    const r = run('N1', false)
    expect(metric(r, 'collision').status).toBe('notApplicable')
    expect(metric(r, 'collision').pass).toBe(true)
    expect(r.collisions).toBeUndefined()
  })
})
