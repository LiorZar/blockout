// Fork addition (2026): bot body volumes on the library's real Y Bot / X Bot (skipped without the local library; nothing from it is stored); see MODIFICATIONS.md.
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { registerMocapTemplate } from '@renderer/mocap/library'
import { bodyVolumes } from '@engine/collide/body'
import { botPose } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { framePoint, personDims, poseFrames } from '@engine/skeleton'
import { BONE_INDEX, MOCAP_BONES, type MocapBone } from '@engine/mocap/rig'
import { boneSkin, meshDepth, skinMesh } from '@engine/mocap/surface'
import type { V3 } from '@engine/types'
import { mocapLibraryDir, parseMocapManifest } from '../../src/shared/mocap-library'

const LIBRARY = mocapLibraryDir()
const HAS_LIBRARY = existsSync(join(LIBRARY, 'manifest.json'))
const BOTS = ['person.mocapMale', 'person.mocapFemale']

function parse(file: string): ReturnType<FBXLoader['parse']> {
  const buf = readFileSync(join(LIBRARY, file))
  return new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '')
}

beforeAll(() => {
  if (!HAS_LIBRARY) return
  const manifest = parseMocapManifest(JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')))!
  for (const body of ['male', 'female'] as const) {
    const c = manifest.characters.find((x) => x.body === body)!
    registerMocapTemplate(body === 'male' ? BOTS[0]! : BOTS[1]!, parse(c.file), c.name)
  }
}, 300_000)

afterAll(() => clearMocapBodies())

describe.skipIf(!HAS_LIBRARY)('bot volumes on the real skin', () => {
  it('measure the real torso: the spine deep inside, 10 cm off the chest outside, the rest forearm clear of the hips', () => {
    for (const id of BOTS) {
      const d = personDims(id)
      const pose = botPose(d.mocap!, {})
      const frames = poseFrames(d, {})
      const vol = bodyVolumes(id)
      expect(vol.kind, id).toBe('bot')
      const chest = framePoint(frames.torso, { x: 0, y: 0.25 * d.H / 1.78, z: 0 })
      expect(Math.max(vol.depth('chest', chest, frames, pose), vol.depth('waist', chest, frames, pose)), id).toBeGreaterThan(0.06)
      expect(vol.depth('chest', { ...chest, z: chest.z - 0.25 }, frames, pose), id).toBe(0)
      const arm = vol.armAt(frames, pose)
      const worst = Math.max(...arm.map((a) => vol.depth('pelvis', a.p, frames, pose)))
      expect(worst, id).toBeLessThan(0.015)
    }
  }, 120_000)

  it('give the posed skin and its depths whatever is asked first', () => {
    const set = (bones: readonly MocapBone[]): Set<number> => new Set(bones.map((b) => BONE_INDEX[b]))
    const parts = { chest: ['Spine1', 'Spine2'], waist: ['Spine'], pelvis: ['Hips'], head: ['Head'] } as const
    const arms = { Lforearm: 'LeftForeArm', Lhand: 'LeftHand', Rforearm: 'RightForeArm', Rhand: 'RightHand' } as const
    for (const id of BOTS) {
      const d = personDims(id)
      const m = d.mocap!
      const frames = poseFrames(d, {})
      const vol = bodyVolumes(id)
      const pose = botPose(m, {})
      const hips = pose.P[BONE_INDEX.Hips]!
      const grid: V3[] = []
      for (let i = 0; i < 7; i++) for (let j = 0; j < 10; j++) for (let k = 0; k < 7; k++) grid.push({ x: hips.x - 0.3 + 0.1 * i, y: hips.y - 0.15 + 0.1 * j, z: hips.z - 0.3 + 0.1 * k })
      // The answers straight from the skin, then from two copies of the pose asked in opposite orders.
      const all = boneSkin(m, pose, set(MOCAP_BONES))!.p
      const stride = Math.max(1, Math.ceil(all.length / 2500))
      const surface = all.filter((_, i) => i % stride === 0)
      const arm = Object.entries(arms).flatMap(([key, bone]) => boneSkin(m, pose, set([bone]))!.p.map((p) => `${key}|${p.x},${p.y},${p.z}`))
      const depth = Object.entries(parts).map(([, bones]) => {
        const skin = boneSkin(m, pose, set(bones))!
        const mesh = skinMesh(skin.p, skin.tri)
        // Only inside the part skin's bounds: past an open cut of the part the nearest face can read as inside.
        const lo = { x: Math.min(...skin.p.map((v) => v.x)), y: Math.min(...skin.p.map((v) => v.y)), z: Math.min(...skin.p.map((v) => v.z)) }
        const hi = { x: Math.max(...skin.p.map((v) => v.x)), y: Math.max(...skin.p.map((v) => v.y)), z: Math.max(...skin.p.map((v) => v.z)) }
        const inBounds = (q: V3): boolean => q.x >= lo.x && q.y >= lo.y && q.z >= lo.z && q.x <= hi.x && q.y <= hi.y && q.z <= hi.z
        return grid.map((q) => (inBounds(q) ? Math.max(0, meshDepth([q], mesh)) : 0))
      })
      const ask = (p: typeof pose, depthsFirst: boolean): { surface: V3[]; arm: string[]; depth: number[][] } => {
        const depths = (): number[][] => Object.keys(parts).map((t) => grid.map((q) => vol.depth(t as keyof typeof parts, q, frames, p)))
        const first = depthsFirst ? depths() : []
        const s = vol.surface(frames, p)
        const a = vol.armAt(frames, p).map((x) => `${x.side}${x.part}|${x.p.x},${x.p.y},${x.p.z}`)
        return { surface: s, arm: a, depth: depthsFirst ? first : depths() }
      }
      for (const depthsFirst of [false, true]) {
        const got = ask(structuredClone(pose), depthsFirst)
        expect(got.surface, id).toEqual(surface)
        expect(got.arm, id).toEqual(arm)
        expect(got.depth, id).toEqual(depth)
      }
      expect(depth.flat().some((x) => x > 0.05), id).toBe(true)
    }
  }, 120_000)
})
