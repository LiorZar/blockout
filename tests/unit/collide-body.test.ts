// Fork addition (2026): body volumes for the collision check; see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DoubleSide, Mesh, Raycaster, Triangle, Vector3, type Object3D } from 'three'
import { buildAsset } from '@renderer/viewport/builders'
import { bodyVolumes, type ArmPart, type TorsoPart } from '@engine/collide/body'
import { botPose } from '@engine/mocap/clip'
import { clearMocapBodies, registerMocapBody } from '@engine/mocap/registry'
import { framePoint, personDims, poseFrames } from '@engine/skeleton'
import { fixtureSource } from './mocap-fixture'

const MANNEQUINS = ['person.mannequinMale', 'person.mannequinFemale']
const PARAMS: Record<string, number>[] = [{}, { height: 0.8, build: 1.3 }, { height: 1.2, build: 0.8 }]
const TORSO_MESH: Record<TorsoPart, string> = { chest: 'chestMesh', waist: 'waistMesh', pelvis: 'pelvisMesh', head: 'headMesh' }
const ARM_MESHES: Record<ArmPart, string[]> = {
  elbowJoint: ['elbowJoint'],
  forearm: ['forearm'],
  wrist: ['wrist'],
  hand: ['hand'],
  fingers: ['fingers', 'fingertips'],
  thumb: ['thumb', 'thumbTip']
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function named(root: Object3D, name: string): Mesh {
  let found: Mesh | undefined
  root.traverse((o) => {
    if (o instanceof Mesh && o.name === name) found = o
  })
  if (!found) throw new Error(`no mesh ${name}`)
  return found
}

const AXES = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)]

/** Parity inside test along +y, and the auditor's depth: the nearest of the six axis hits. */
function meshDepth(mesh: Mesh, p: Vector3): number {
  const ray = new Raycaster()
  ray.set(p, AXES[2]!)
  const hits = ray.intersectObject(mesh, false)
  let crossings = 0
  let last = -1
  for (const h of hits) {
    if (h.distance - last > 1e-6) crossings++
    last = h.distance
  }
  if (crossings % 2 === 0) return 0
  let best = Infinity
  for (const d of AXES) {
    ray.set(p, d)
    const first = ray.intersectObject(mesh, false)[0]
    if (first) best = Math.min(best, first.distance)
  }
  return best
}

/** Distance from p (world) to the mesh's triangles. */
function meshDistance(mesh: Mesh, p: Vector3): number {
  const pos = mesh.geometry.getAttribute('position')
  const index = mesh.geometry.getIndex()
  const tri = new Triangle()
  const q = new Vector3()
  let best = Infinity
  const n = index ? index.count : pos.count
  for (let i = 0; i < n; i += 3) {
    const at = (k: number): Vector3 => new Vector3().fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld)
    tri.set(at(0), at(1), at(2))
    tri.closestPointToPoint(p, q)
    best = Math.min(best, q.distanceTo(p))
  }
  return best
}

describe('mannequin body volumes', () => {
  it('match the rendered torso, waist, pelvis and head', () => {
    const rnd = mulberry32(7)
    for (const id of MANNEQUINS) {
      for (const params of PARAMS) {
        const b = buildAsset(id, params)
        b.group.updateMatrixWorld(true)
        const vol = bodyVolumes(id, params)
        const frames = poseFrames(personDims(id, params), {})
        for (const part of Object.keys(TORSO_MESH) as TorsoPart[]) {
          const mesh = named(b.group, TORSO_MESH[part])
          ;(mesh.material as { side: number }).side = DoubleSide
          mesh.geometry.computeBoundingBox()
          const box = mesh.geometry.boundingBox!.clone().expandByScalar(0.02)
          let agree = 0
          let worst = 0
          const N = 600
          for (let i = 0; i < N; i++) {
            const local = new Vector3(box.min.x + rnd() * (box.max.x - box.min.x), box.min.y + rnd() * (box.max.y - box.min.y), box.min.z + rnd() * (box.max.z - box.min.z))
            const w = local.applyMatrix4(mesh.matrixWorld)
            const want = meshDepth(mesh, w)
            const got = vol.depth(part, { x: w.x, y: w.y, z: w.z }, frames)
            if (want > 0 === got > 0) agree++
            if (want > 0 && got > 0) worst = Math.max(worst, Math.abs(want - got))
          }
          const label = `${id} ${JSON.stringify(params)} ${part}`
          expect(agree / N, label).toBeGreaterThanOrEqual(0.99)
          expect(worst, label).toBeLessThanOrEqual(0.005)
        }
      }
    }
  }, 60_000)

  it('sample the rendered arm parts', () => {
    for (const id of MANNEQUINS) {
      for (const params of [PARAMS[0]!, PARAMS[1]!]) {
        const joints = { shoulderLX: 0.4, elbowL: 1.1, shoulderRZ: 0.3, elbowR: 0.6 }
        const b = buildAsset(id, params)
        b.animate!({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0, overrides: joints })
        b.group.updateMatrixWorld(true)
        const frames = poseFrames(personDims(id, params), joints)
        const vol = bodyVolumes(id, params)
        expect(vol.kind).toBe('mannequin')
        expect(vol.armAt(frames).length).toBe(vol.arm.length)
        for (const part of Object.keys(ARM_MESHES) as ArmPart[]) {
          for (const side of ['L', 'R'] as const) {
            const samples = vol.arm.filter((a) => a.part === part && a.side === side)
            expect(samples.length, `${id} ${part}${side}`).toBeGreaterThan(5)
            const meshes = ARM_MESHES[part].map((n) => named(b.group, `${n}${side}`))
            let worst = 0
            for (const a of samples) {
              const w = framePoint(frames[a.bone]!, a.p)
              const v = new Vector3(w.x, w.y, w.z)
              worst = Math.max(worst, Math.min(...meshes.map((m) => meshDistance(m, v))))
            }
            expect(worst, `${id} ${JSON.stringify(params)} ${part}${side}`).toBeLessThanOrEqual(0.004)
          }
        }
      }
    }
  }, 60_000)

  it('keeps the rendered mannequin geometry when its tables move', () => {
    // Pinned from the mesh builder before its section tables moved to collide/sculpt.ts.
    let digest = ''
    for (const id of MANNEQUINS) {
      const b = buildAsset(id, { height: 1.1, build: 1.2 })
      b.group.traverse((o) => {
        if (!(o instanceof Mesh)) return
        const pos = o.geometry.getAttribute('position')
        let acc = 0
        for (let i = 0; i < pos.count; i++) acc += pos.getX(i) * 1.3 + pos.getY(i) * 1.7 + pos.getZ(i) * 2.1
        digest += `${o.name}:${pos.count}:${acc.toFixed(7)};`
      })
    }
    expect(digest).toBe(
    [
      'neck:66:5.6632894;',
      'headMesh:222:66.9213030;',
      'nose:34:2.1492991;',
      'elbowJointL:77:-0.2201893;',
      'forearmL:98:-23.1764252;',
      'wristL:77:-0.1230470;',
      'handL:62:-36.8685294;',
      'fingersL:38:-0.9341595;',
      'fingertipsL:50:-2.7154921;',
      'thumbL:26:-0.5786495;',
      'thumbTipL:26:-0.9341595;',
      'shoulderJointL:77:-0.2719986;',
      'deltoidL:130:-9.6701420;',
      'upperArmL:98:-32.8451436;',
      'elbowJointR:77:-0.2201893;',
      'forearmR:98:-23.1764252;',
      'wristR:77:-0.1230470;',
      'handR:62:-36.8685294;',
      'fingersR:38:-0.9341595;',
      'fingertipsR:50:-2.7154921;',
      'thumbR:26:-0.5786495;',
      'thumbTipR:26:-0.9341595;',
      'shoulderJointR:77:-0.2719986;',
      'deltoidR:130:-6.7826346;',
      'upperArmR:98:-32.8451436;',
      'waistMesh:50:3.4605506;',
      'chestMesh:514:329.8136002;',
      'seamWaist:132:10.5664919;',
      'seam0:100:16.8318076;',
      'seam1:116:30.5952862;',
      'seam2:68:-2.9964956;',
      'seam3:68:12.5389866;',
      'seam4:84:6.1240221;',
      'seam5:84:70.1160553;',
      'kneeJointL:77:-0.2719986;',
      'kneecapL:99:-0.3489538;',
      'shinL:130:-57.1030915;',
      'footL:114:-113.3479923;',
      'hipJointL:77:-0.3626648;',
      'thighL:114:-36.6803683;',
      'kneeJointR:77:-0.2719986;',
      'kneecapR:99:-0.3489538;',
      'shinR:130:-57.1030915;',
      'footR:114:-113.3479923;',
      'hipJointR:77:-0.3626648;',
      'thighR:114:-36.3471944;',
      'pelvisMesh:194:-0.4298152;',
      'neck:66:5.1040411;',
      'headMesh:222:63.5454956;',
      'nose:34:2.0298938;',
      'elbowJointL:77:-0.1788427;',
      'forearmL:98:-21.8888457;',
      'wristL:77:-0.0999415;',
      'handL:62:-34.3987425;',
      'fingersL:38:-0.8205035;',
      'fingertipsL:50:-2.3851073;',
      'thumbL:26:-0.5082471;',
      'thumbTipL:26:-0.8205035;',
      'shoulderJointL:77:-0.2209233;',
      'deltoidL:130:-8.7641206;',
      'upperArmL:98:-30.9018086;',
      'elbowJointR:77:-0.1788427;',
      'forearmR:98:-21.8888457;',
      'wristR:77:-0.0999415;',
      'handR:62:-34.3987425;',
      'fingersR:38:-0.8205035;',
      'fingertipsR:50:-2.3851073;',
      'thumbR:26:-0.5082471;',
      'thumbTipR:26:-0.8205035;',
      'shoulderJointR:77:-0.2209233;',
      'deltoidR:130:-6.5595408;',
      'upperArmR:98:-30.9018086;',
      'waistMesh:50:3.2682978;',
      'chestMesh:578:346.0800832;',
      'seamWaist:132:9.8868133;',
      'seam0:100:21.5006743;',
      'seam1:52:-0.6673705;',
      'seam2:52:7.6637276;',
      'seam3:84:61.6712425;',
      'kneeJointL:77:-0.2311988;',
      'kneecapL:99:-0.2966108;',
      'shinL:130:-54.1806119;',
      'footL:114:-107.0508819;',
      'hipJointL:77:-0.3425167;',
      'thighL:114:-34.1967957;',
      'kneeJointR:77:-0.2311988;',
      'kneecapR:99:-0.2966108;',
      'shinR:130:-54.1806119;',
      'footR:114:-107.0508819;',
      'hipJointR:77:-0.3425167;',
      'thighR:114:-33.6723552;',
      'pelvisMesh:194:3.1548369;'
    ].join('')
    )
  })
})

describe('classic grey-box volumes', () => {
  it('measure the torso capsule, head and pelvis box, and carry no arm samples', () => {
    const d = personDims('person.man')
    const frames = poseFrames(d, {})
    const vol = bodyVolumes('person.man')
    expect(vol.kind).toBe('classic')
    expect(vol.arm).toEqual([])
    expect(vol.armAt(frames)).toEqual([])
    const r = d.bodyW * 0.5
    const chestCentre = framePoint(frames.torso, { x: 0, y: 0.7 * d.torsoLen, z: 0 })
    const waistCentre = framePoint(frames.torso, { x: 0, y: 0.3 * d.torsoLen, z: 0 })
    expect(vol.depth('chest', chestCentre, frames)).toBeCloseTo(r, 6)
    expect(vol.depth('waist', chestCentre, frames)).toBe(0)
    expect(vol.depth('waist', waistCentre, frames)).toBeCloseTo(r, 6)
    expect(vol.depth('head', framePoint(frames.head, { x: 0, y: d.headR + 0.06 * d.s, z: 0 }), frames)).toBeCloseTo(d.headR, 6)
    expect(vol.depth('pelvis', framePoint(frames.pelvis, { x: 0, y: 0.02 * d.s, z: 0 }), frames)).toBeCloseTo(0.09 * d.s, 6)
    expect(vol.depth('chest', framePoint(frames.torso, { x: r + 0.01, y: 0.7 * d.torsoLen, z: 0 }), frames)).toBe(0)
  })
})

describe('bot volumes on the fixture skeleton', () => {
  const MALE = 'person.mocapMale'
  beforeAll(() => registerMocapBody(MALE, fixtureSource()))
  afterAll(() => clearMocapBodies())

  it('put the spine inside the body and a point well off it outside', () => {
    const d = personDims(MALE)
    const pose = botPose(d.mocap!, {})
    const frames = poseFrames(d, {})
    const vol = bodyVolumes(MALE)
    expect(vol.kind).toBe('bot')
    const spine = frames.torso.p
    const chest = framePoint(frames.torso, { x: 0, y: 0.2, z: 0 })
    expect(vol.depth('chest', chest, frames, pose) + vol.depth('waist', chest, frames, pose)).toBeGreaterThan(0.03)
    expect(vol.depth('pelvis', frames.pelvis.p, frames, pose)).toBeGreaterThan(0.03)
    expect(vol.depth('chest', { x: spine.x, y: chest.y, z: chest.z - 0.4 }, frames, pose)).toBe(0)
    expect(vol.depth('chest', chest, frames)).toBe(0)
  })

  it('give each arm a posed forearm and hand surface', () => {
    const d = personDims(MALE)
    const joints = { shoulderRX: -0.6, elbowR: 1.2 }
    const pose = botPose(d.mocap!, joints)
    const frames = poseFrames(d, joints)
    const arm = bodyVolumes(MALE).armAt(frames, pose)
    for (const side of ['L', 'R'] as const) {
      expect(arm.filter((a) => a.side === side && a.part === 'forearm').length, side).toBeGreaterThan(3)
      expect(arm.filter((a) => a.side === side && a.part === 'hand').length, side).toBeGreaterThan(0)
    }
    const hand = frames.elbowR
    const near = arm.filter((a) => a.side === 'R' && a.part === 'forearm').map((a) => Math.hypot(a.p.x - hand.p.x, a.p.y - hand.p.y, a.p.z - hand.p.z))
    expect(Math.min(...near)).toBeLessThan(0.15)
  })
})
