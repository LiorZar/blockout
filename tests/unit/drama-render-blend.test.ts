// Fork addition (2026): the rendered bot keeps its acting continuous through a walk's blends out of and into a living clip (natural-motion final review); see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildAsset, type AnimInput } from '@renderer/viewport/builders'
import { registerMocapTemplate } from '@renderer/mocap/library'
import { holdLive, numberMarks, walkTo } from '@engine/drama/blocking'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import type { ActingTrack, EntityState } from '@engine/types'
import { fixtureCharacter } from './mocap-three-fixture'
import { MALE, loopClip, stage } from './drama-fixture'

beforeAll(() => {
  registerMocapTemplate(MALE, fixtureCharacter())
  loopClip('breathe', 60, { torsoX: 0.03, headX: 0.02 })
})
afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
})

describe('acting through a walk blend, as rendered', () => {
  it('a sad walker leaving and reaching a living hold has no head pop', () => {
    const O = { x: 0, y: 0, z: 0 }
    const to = { x: 0, y: 0, z: -3 }
    const hold = holdLive({ pos: O, heading: 0 }, 0, 1, 'breathe', 0.2)
    const walk = walkTo(O, to, 1, { tempo: 1 })
    const after = holdLive({ pos: to, heading: 0 }, walk.end + 0.35, walk.end + 2, 'breathe', 0.2)
    const s = stage([{ assetId: MALE, marks: numberMarks([...hold.marks, ...walk.marks, ...after.marks], 'w') }], walk.end + 2)
    const acting: ActingTrack = { seed: 1, posture: [{ from: -1, to: 20, emotion: 'sad', weight: 1 }] }
    s.scene.blocking[0]!.tracks[0]!.acting = acting
    const ev = s.ev()
    const visual = buildAsset(MALE)
    const head = (): THREE.Vector3 => {
      visual.group.updateMatrixWorld(true)
      const m = visual.group.getObjectByName('head')!
      return new THREE.Vector3().setFromMatrixPosition(m.matrixWorld)
    }
    const at = (t: number): { st: EntityState; h: THREE.Vector3 } => {
      const st = ev.evaluate(t).entities[0]!
      const input: AnimInput = { gait: st.gait, phase: 0, speed: st.speed, distance: st.distanceTravelled, time: t, scale: 1, ...(st.joints ? { overrides: st.joints } : {}), ...(st.clip ? { clip: st.clip } : {}) }
      visual.animate!(input)
      return { st, h: head() }
    }
    // The head in the body's own frame, frame by frame across both blends.
    let prev: THREE.Vector3 | null = null
    let worst = 0
    for (const [a, b] of [[0.8, 1.6], [walk.end - 0.6, walk.end + 0.8]] as const) {
      prev = null
      for (let f = Math.round(a * 24); f <= Math.round(b * 24); f++) {
        const { st, h } = at(f / 24)
        void st
        // The visual sits at the body's root (SceneManager moves its group): the head is already in the body's frame.
        const local = h
        if (prev) worst = Math.max(worst, local.distanceTo(prev))
        prev = local
      }
    }
    expect(worst).toBeLessThan(0.02)
  })
})
