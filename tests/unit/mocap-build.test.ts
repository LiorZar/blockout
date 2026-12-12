// Fork addition (2026): a mocap bot's body build (natural-motion: Roland kept bulky); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildAsset } from '@renderer/viewport/builders'
import { registerMocapTemplate } from '@renderer/mocap/library'
import { bodyLowY } from '@engine/floor'
import { jointLocals, mocapPose } from '@engine/mocap/fk'
import { supportPoints } from '@engine/mocap/surface'
import { BONE_INDEX } from '@engine/mocap/rig'
import { clearMocapBodies } from '@engine/mocap/registry'
import { personDims, poseEffectors } from '@engine/skeleton'
import { fixtureCharacter } from './mocap-three-fixture'
import { lowestSkinned } from './mocap-ground'

const MALE = 'person.mocapMale'

beforeAll(() => registerMocapTemplate(MALE, fixtureCharacter()))
afterAll(() => clearMocapBodies())

const POSES: Record<string, number>[] = [
  {},
  { shoulderLX: -1.2, elbowL: 0.8, torsoX: 0.2 },
  { hipLX: -1.2, hipRX: -1.2, kneeL: 1.8, kneeR: 1.8 },
  { torsoY: 0.5, headX: -0.3, shoulderRZ: 0.6 },
  { rootX: 0.3, kneeL: 0.5, elbowR: 1.4 }
]

/** World x extent of the CPU-skinned chest vertices (Spine1 / Spine2 the most weighted bone) between heights y0 and y1. */
function widthAt(root: THREE.Object3D, y0: number, y1: number): number {
  root.updateMatrixWorld(true)
  let lo = Infinity
  let hi = -Infinity
  const v = new THREE.Vector3()
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    const pos = mesh.geometry.getAttribute('position')
    const idx = mesh.geometry.getAttribute('skinIndex')
    const wgt = mesh.geometry.getAttribute('skinWeight')
    for (let i = 0; i < pos.count; i++) {
      let dom = 0
      for (let k = 1; k < 4; k++) if (wgt.getComponent(i, k) > wgt.getComponent(i, dom)) dom = k
      if (!/Spine[12]$/.test(mesh.skeleton.bones[idx.getComponent(i, dom)]!.name)) continue
      mesh.applyBoneTransform(i, v.fromBufferAttribute(pos, i)).applyMatrix4(mesh.matrixWorld)
      if (v.y < y0 || v.y > y1) continue
      lo = Math.min(lo, v.x)
      hi = Math.max(hi, v.x)
    }
  })
  return hi - lo
}

describe('bot build', () => {
  it('build 1 and no build are bit-identical', () => {
    const a = personDims(MALE)
    const b = personDims(MALE, { build: 1 })
    expect(b).toEqual(a)
    expect(b.mocap!.rig).toBe(a.mocap!.rig)
    for (const j of POSES) {
      expect(poseEffectors(b, j)).toEqual(poseEffectors(a, j))
      expect(bodyLowY({ assetId: MALE, params: { build: 1 } }, j)).toBe(bodyLowY({ assetId: MALE }, j))
    }
  })

  it('build 1.3 widens, keeps height', () => {
    const a = personDims(MALE)
    const b = personDims(MALE, { build: 1.3 })
    expect(b.bodyW).toBeCloseTo(a.bodyW * 1.3, 9)
    expect(b.shoulderX).toBeCloseTo(a.shoulderX * 1.3, 9)
    expect(b.hipX).toBeCloseTo(a.hipX * 1.3, 9)
    expect(b.H).toBe(a.H)
    expect(b.mocap!.w).toBe(1.3)
    // Clamped to 0.8..1.3.
    expect(personDims(MALE, { build: 2 }).mocap!.w).toBe(1.3)
    expect(Math.abs(bodyLowY({ assetId: MALE, params: { build: 1.3 } }, {}) - bodyLowY({ assetId: MALE }, {}))).toBeLessThan(0.002)
    // The proxies widen across the body: the support points at chest height, the capsules and the torso loft.
    const chest = (m: NonNullable<typeof a.mocap>): number => {
      const chestBones = new Set([BONE_INDEX.Spine1, BONE_INDEX.Spine2])
      const pts = supportPoints(m, mocapPose(m, jointLocals({}))).filter((q) => chestBones.has(q.bone)).map((q) => q.p)
      return Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
    }
    const ratio = chest(b.mocap!) / chest(a.mocap!)
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(1.35)
    const ra = a.mocap!.rig
    const rb = b.mocap!.rig
    ra.capsules.forEach((c, i) => expect(rb.capsules[i]!.r).toBeCloseTo(c.r * 1.3, 9))
    expect(rb.torso.rings[0]![0]![0]).toBeCloseTo(ra.torso.rings[0]![0]![0] * 1.3, 9)
  })

  it('inflated skin grows the girth', () => {
    const a = buildAsset(MALE)
    const b = buildAsset(MALE, { build: 1.3 })
    a.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0 })
    b.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0 })
    const ratio = widthAt(b.group, 1.2, 1.4) / widthAt(a.group, 1.2, 1.4)
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(1.35)
    expect(Math.abs(lowestSkinned(b.group) - lowestSkinned(a.group))).toBeLessThan(0.005)
  })
})
