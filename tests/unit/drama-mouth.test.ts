// Fork addition (2026): a bot's hand at its mouth stops at its face (collide/); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mocapVolumes } from '@engine/collide/body'
import { reachPoint } from '@engine/drama/holds'
import { jointLocals, mocapPose, poseFramesOf } from '@engine/mocap/fk'
import { reachArmReport } from '@engine/mocap/reach'
import { clearMocapBodies } from '@engine/mocap/registry'
import { personDims, poseFrames, poseEffectors, toWorld } from '@engine/skeleton'
import type { EntityState, V3 } from '@engine/types'
import { FEMALE, MALE, registerFixtureBots } from './drama-fixture'

beforeAll(() => registerFixtureBots())
afterAll(() => clearMocapBodies())

const at = (heading = 0): EntityState => ({ entityId: 'b', position: { x: 0.4, y: 0, z: -0.3 }, heading, gait: 'stand', distanceTravelled: 0, speed: 0 })

describe('mouth', () => {
  it.each([[MALE, 1], [FEMALE, 1], [MALE, 1.15]])('a hand at the mouth of %s (height %s) stays out of the head', (assetId, height) => {
    const dims = personDims(assetId, { height })
    const m = dims.mocap!
    const st = at(0.7)
    const pose = mocapPose(m, jointLocals({}))
    const vol = mocapVolumes(m)
    const frames = poseFramesOf(m, pose)
    // The mouth in the body's own frame (the reach's target space).
    const w = reachPoint(st, dims, 'mouth')
    const c = Math.cos(st.heading)
    const s = Math.sin(st.heading)
    const dx = w.x - st.position.x
    const dz = w.z - st.position.z
    const target: V3 = { x: dx * c - dz * s, y: w.y, z: dx * s + dz * c }
    for (const side of ['L', 'R'] as const) {
      const reached = reachArmReport(m, pose, side, target, 1).pose
      let worst = 0
      for (const a of vol.armAt(frames, reached)) if (a.side === side && a.part === 'hand') worst = Math.max(worst, vol.depth('head', a.p, frames, reached))
      expect(worst, side).toBeLessThan(0.005)
    }
  })

  it("keeps a mannequin's mouth 12 cm under and in front of its head", () => {
    const dims = personDims('person.mannequinMale')
    const st = at(0.3)
    const r = poseFrames(dims, undefined).head.r
    const head = toWorld(poseEffectors(dims, undefined).head, st.position, st.heading, 1)
    const want = toWorld({ x: -r[1]! * 0.12 - r[2]! * 0.12, y: -r[4]! * 0.12 - r[5]! * 0.12, z: -r[7]! * 0.12 - r[8]! * 0.12 }, head, st.heading, 1)
    const got = reachPoint(st, dims, 'mouth')
    expect(Math.hypot(got.x - want.x, got.y - want.y, got.z - want.z)).toBeLessThan(1e-12)
  })
})
