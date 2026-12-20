// Fork addition (2026): sound clips in the store, one undo step each; see MODIFICATIONS.md.
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '@renderer/store'
import { createProject } from '@engine/schema'

function load(): string {
  const doc = createProject('Sound store')
  const scene = doc.scenes[0]!
  useStore.setState({ doc, sceneId: scene.id, shotId: scene.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
  return scene.shots[0]!.id
}

const doc = (): unknown => structuredClone(useStore.getState().doc)

describe('sound clips in the store', () => {
  let shotId = ''
  beforeEach(() => {
    shotId = load()
  })

  it('adds, moves, edits and removes a clip, one undo step each', () => {
    const s = useStore.getState()
    let before = doc()
    const clip = s.addSound({ shotId, path: 'sounds/a.wav', start: 1 })
    expect(useStore.getState().shot()!.sounds).toEqual([clip])
    useStore.getState().undo()
    expect(doc()).toEqual(before)
    useStore.getState().redo()

    before = doc()
    useStore.getState().updateSound(shotId, clip.id, { start: 2 })
    expect(useStore.getState().shot()!.sounds![0]!.start).toBe(2)
    useStore.getState().undo()
    expect(doc()).toEqual(before)
    useStore.getState().redo()

    before = doc()
    useStore.getState().updateSound(shotId, clip.id, { gain: 0.5, offset: 1.5, label: 'hit' })
    expect(useStore.getState().shot()!.sounds![0]).toMatchObject({ gain: 0.5, offset: 1.5, label: 'hit' })
    useStore.getState().undo()
    expect(doc()).toEqual(before)
    useStore.getState().redo()

    before = doc()
    useStore.getState().removeSound(shotId, clip.id)
    expect(useStore.getState().shot()!.sounds).toEqual([])
    useStore.getState().undo()
    expect(doc()).toEqual(before)
  })

  it('refuses to move a voice, and an unknown clip', () => {
    expect(() => useStore.getState().updateSound(shotId, 'voice:d:L1', { start: 1 })).toThrow(/a voice/)
    expect(() => useStore.getState().removeSound(shotId, 'sound_x')).toThrow(/no sound "sound_x"/)
  })

  it('refuses a path outside the project', () => {
    expect(() => useStore.getState().addSound({ shotId, path: 'C:/x.wav', start: 0 })).toThrow(/inside the project/)
  })

  it('a draft keeps its clips, and promoting it carries them', () => {
    useStore.getState().addSound({ shotId, path: 'sounds/a.wav', start: 0.5 })
    useStore.getState().saveDraftOfShot()
    const scene = useStore.getState().scene()!
    const draft = scene.drafts![0]!
    expect(draft.sounds).toEqual(scene.shots[0]!.sounds)
    useStore.getState().addSound({ shotId: draft.id, path: 'sounds/b.wav', start: 1 })
    useStore.getState().promoteDraft(draft.id)
    const after = useStore.getState().scene()!
    expect(after.shots[0]!.sounds).toEqual(after.drafts![0]!.sounds)
    expect(after.shots[0]!.sounds).toHaveLength(2)
  })

  it('clamps gain to 0..2', () => {
    const clip = useStore.getState().addSound({ shotId, path: 'sounds/a.wav', start: 0, gain: 5 })
    expect(clip.gain).toBe(2)
    useStore.getState().updateSound(shotId, clip.id, { gain: -1 })
    expect(useStore.getState().shot()!.sounds![0]!.gain).toBe(0)
  })
})
