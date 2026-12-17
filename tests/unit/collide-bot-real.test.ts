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
})
