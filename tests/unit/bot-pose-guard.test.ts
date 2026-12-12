// Fork addition (2026): non-drama animated joints at every export frame, captured on 16120a4 with synthetic bodies and clips.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { parseFightScript } from '@engine/fight/script'
import { solveFight } from '@engine/fight/solve'
import { GAITS } from '@engine/gaits'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { generateSequence } from '@engine/sequences'
import { personDims } from '@engine/skeleton'
import type { FightDoc } from '@engine/types'
import { registerMocapTemplate } from '@renderer/mocap/library'
import { botInput } from '@renderer/mocap/scene'
import { primaryBones } from '@renderer/mocap/extract'
import { buildAsset, type AnimInput } from '@renderer/viewport/builders'
import { FEMALE, MALE, loopClip, mark, stage } from './drama-fixture'
import { registerFightClips } from './mocap-fight-fixture'
import { fixtureCharacter } from './mocap-three-fixture'

const duration = 3
const fps = 24
const origin = { x: 0, z: 0, heading: 0 }
const bodies: [string, string] = [MALE, FEMALE]

beforeAll(() => {
  registerMocapTemplate(MALE, fixtureCharacter())
  registerMocapTemplate(FEMALE, fixtureCharacter(0.93))
  registerFightClips(MALE)
  loopClip('idle', 60, { torsoX: 0.04 })
  for (const id of ['walk', 'run'])
    loopClip(id, id === 'walk' ? 31 : 17, { hipLX: 0.4, hipRX: -0.4, shoulderRX: 0.35, shoulderLX: -0.35 })
})

afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

function fixture(kind: string) {
  if (kind === 'fight') {
    const parsed = parseFightScript('A jab cross to head -> hit, hit power 0.5', ['A', 'B'])
    if (!('beats' in parsed)) throw new Error(parsed.error)
    const fight: FightDoc = { id: 'f', name: 'f', fighterIds: ['a', 'b'], beats: parsed.beats, startT: 0.4, origin, beatGap: 0.35, exaggeration: 1.5 }
    const actor = (i: number) => ({ entityId: fight.fighterIds[i]!, assetId: bodies[i]!, scale: 1, start: { x: i ? 0.55 : -0.55, y: 0, z: 0 } })
    const sol = solveFight(fight, [actor(0), actor(1)], { duration, fps })
    const s = stage(bodies.map((assetId, i) => ({ assetId, marks: sol.tracks[i]!.map((m, k) => ({ ...m, id: 'm' + k })) })), duration)
    fight.fighterIds = [s.entities[0]!.id, s.entities[1]!.id]
    s.scene.fights = [fight]
    return s
  }
  if (kind === 'chase') {
    const cast = generateSequence({ type: 'footChase', style: 'weaving', count: 2, duration, origin, bodies })
    return stage(cast.map(({ assetId, marks }) => ({ assetId, marks: marks.map((m, i) => ({ ...m, id: 'm' + i })) })), duration)
  }
  const end = { x: 0, y: 0, z: -2.4 }
  return stage([{ assetId: MALE, marks: [mark(0, { ...end, z: 0 }, { easeOut: 0.2 }), mark(2, end, { gait: 'walk', easeIn: 0.25 }), mark(3, end)] }], duration)
}

it.each(['fight', 'chase', 'walk'])('%s keeps the original rendered joints', (kind) => {
  const s = fixture(kind)
  s.shot.fps = fps
  const ev = s.ev()
  const visuals = s.entities.map((e) => {
    const vis = buildAsset(e.assetId)
    const bones = primaryBones(vis.group)
    const stateAt = (t: number) => ev.evaluateEntities(t).find((st) => st.entityId === e.id)!
    const inputAt = (t: number): AnimInput => {
      const time = Math.max(0, Math.min(duration, t))
      const st = stateAt(time)
      const stride = GAITS[st.gait].strideLength
      return { time, gait: st.gait, phase: stride ? (st.distanceTravelled / stride) % 1 : 0, speed: st.speed, distance: st.distanceTravelled, overrides: st.joints }
    }
    return (t: number) => {
      const st = stateAt(t)
      const input = inputAt(t)
      botInput(e, st, input, { inputAt, stateAt, held: new Set(), fights: s.scene.fights, memo: ev })
      vis.animate!(input)
      vis.group.position.copy(st.position)
      vis.group.rotation.y = st.heading
      vis.group.updateMatrixWorld(true)
      const bone = (id: string) => bones.get(id)!.getWorldPosition(new Vector3())
      const palm = (side: string) => vis.group.getObjectByName('grip' + side)!.localToWorld(new Vector3(0, -personDims(e.assetId).lowerArmLen, 0))
      return { head: bone('Head'), palmL: palm('L'), palmR: palm('R'), pelvis: bone('Hips'), footL: bone('LeftToeBase'), footR: bone('RightToeBase') }
    }
  })
  const file = join(__dirname, '../fixtures/drama/' + kind + '.joints.gz')
  const frames = Array.from({ length: Math.round(duration * fps) }, (_, f) => visuals.map((sample) => sample(f / fps)))
  const baseline = gunzipSync(readFileSync(file))
  let offset = 0
  let worst = 0
  for (const [f, row] of frames.entries()) for (const [index, actor] of row.entries()) {
    for (const [joint, actual] of Object.entries(actor)) {
      const expected = new Vector3(baseline.readDoubleLE(offset), baseline.readDoubleLE(offset + 8), baseline.readDoubleLE(offset + 16))
      offset += 24
      const delta = actual.distanceTo(expected)
      if (!(delta <= 1e-6)) throw new Error(`${kind} frame ${f} actor ${index} ${joint}: ${delta} m`)
      worst = Math.max(worst, delta)
    }
  }
  expect(offset).toBe(baseline.length)
  console.log(kind, frames.length, 'frames, max delta (m)', worst)
})
