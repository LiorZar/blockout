// Fork addition (2026): unit test verifying fight_coverage clears handheld rig when switching off follow mode; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { createProject } from '@engine/schema'

const { useStore } = await import('@renderer/store')

describe('fight coverage rig restore', () => {
  it('restores sticks rig when switching from follow (handheld) to master coverage', () => {
    const doc = createProject('Coverage Rig')
    const sc = doc.scenes[0]!
    useStore.setState({
      doc,
      sceneId: sc.id,
      shotId: sc.shots[0]!.id,
      time: 0,
      undoStack: [],
      redoStack: [],
      selection: null
    })

    const { fightId } = useStore.getState().stageFight({
      beats: [
        { attacker: 0, move: 'jab', target: 'head', outcomes: ['hit'], power: 0.7 },
        { attacker: 1, move: 'cross', target: 'body', outcomes: ['block'], power: 0.7 }
      ],
      at: { x: 0, z: 0, heading: 0 },
      coverage: 'follow'
    })
    expect(useStore.getState().shot()!.camera.rig).toBe('handheld')
    expect(useStore.getState().shot()!.camera.rigIntensity).toBeCloseTo(0.4, 5)

    useStore.getState().coverFight(fightId, 'master')
    expect(useStore.getState().shot()!.camera.rig).toBe('sticks')
    expect(useStore.getState().shot()!.camera.rigIntensity).toBe(0)
  })
})
