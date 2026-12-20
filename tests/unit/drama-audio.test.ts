// Fork addition (2026): drama voices: import, audio-only change, no restage; see MODIFICATIONS.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { audioOnlyChange, importDramaAudio } from '@renderer/sound/drama-audio'
import { useStore } from '@renderer/store'
import { clearMocapClips } from '@engine/mocap/clip'
import { clearMocapBodies } from '@engine/mocap/registry'
import { createProject } from '@engine/schema'
import type { DramaScript } from '@engine/types'
import { registerFixtureBots } from './drama-fixture'
import { DOC, kitchen, registerDramaClips } from './drama-kitchen'

const SCRIPT: DramaScript = { name: DOC.name, seed: DOC.seed, cast: DOC.cast, lines: DOC.lines, beats: DOC.beats, shots: DOC.shots }
const withAudio = (audio: Record<string, string>): DramaScript => ({ ...SCRIPT, lines: SCRIPT.lines.map((l) => (audio[l.id] ? { ...l, audio: audio[l.id] } : l)) })

describe('importDramaAudio', () => {
  const importSound = (_folder: string, path: string): Promise<{ relativePath: string }> =>
    Promise.resolve({ relativePath: `sounds/${path.split(/[\\/]/).pop()!.toLowerCase()}` })

  it('imports absolute voice paths and keeps project ones', async () => {
    const [a, b] = SCRIPT.lines
    const script = { ...SCRIPT, lines: [{ ...a!, audio: 'C:/v/L1.mp3' }, { ...b!, audio: 'sounds/l2.mp3' }, ...SCRIPT.lines.slice(2)] }
    const { script: out, warning } = await importDramaAudio(script, '/project', importSound)
    expect(warning).toBeUndefined()
    expect(out.lines[0]!.audio).toBe('sounds/l1.mp3')
    expect(out.lines[1]!.audio).toBe('sounds/l2.mp3')
  })

  it('returns the script as it is when no line has audio, even with no folder', async () => {
    expect(await importDramaAudio(SCRIPT, null, importSound)).toEqual({ script: SCRIPT })
  })

  it('with no project folder drops the voices and says so, so the script still stages', async () => {
    const first = SCRIPT.lines[0]!.id
    const { script, warning } = await importDramaAudio(withAudio({ [first]: 'C:/v/L1.mp3' }), null, importSound)
    expect(warning).toMatch(/voices not added: save the project first, then update the drama/)
    expect(script.lines.some((l) => l.audio !== undefined)).toBe(false)
    expect(script.lines.map((l) => l.id)).toEqual(SCRIPT.lines.map((l) => l.id))
  })

  it('refuses a path that leaves the project', async () => {
    await expect(importDramaAudio(withAudio({ [SCRIPT.lines[0]!.id]: '../x.mp3' }), '/project', importSound)).rejects.toThrow(/outside the project/)
  })
})

describe('audio only', { timeout: 20_000 }, () => {
  beforeAll(() => {
    registerFixtureBots()
    registerDramaClips()
  })
  afterAll(() => {
    clearMocapClips()
    clearMocapBodies()
  })

  function load(): void {
    const doc = createProject('Drama audio')
    const { scene } = kitchen()
    doc.scenes[0] = scene
    useStore.setState({ doc, sceneId: scene.id, shotId: scene.shots[0]!.id, time: 0, undoStack: [], redoStack: [], selection: null })
  }

  it('audioOnlyChange is true only when audio alone differs', () => {
    load()
    const id = useStore.getState().stageDrama({ script: SCRIPT }).dramaId
    const old = useStore.getState().scene()!.dramas!.find((d) => d.id === id)!
    const first = SCRIPT.lines[0]!.id
    expect(audioOnlyChange(old, withAudio({ [first]: 'sounds/a.mp3' }))).toBe(true)
    expect(audioOnlyChange(old, SCRIPT)).toBe(false)
    expect(audioOnlyChange(old, { ...withAudio({ [first]: 'sounds/a.mp3' }), beats: SCRIPT.beats + '\n# more' })).toBe(false)
    expect(audioOnlyChange(old, { ...withAudio({ [first]: 'sounds/a.mp3' }), lines: withAudio({ [first]: 'sounds/a.mp3' }).lines.map((l, i) => (i === 0 ? { ...l, end: l.end + 1 } : l)) })).toBe(false)
    expect(audioOnlyChange(old, { ...withAudio({ [first]: 'sounds/a.mp3' }), seed: SCRIPT.seed + 1 })).toBe(false)
  })

  it('update_drama with only new voices keeps the takes', () => {
    load()
    const id = useStore.getState().stageDrama({ script: SCRIPT }).dramaId
    const blocking = structuredClone(useStore.getState().scene()!.blocking)
    const steps = useStore.getState().undoStack.length
    const first = SCRIPT.lines[0]!.id
    const r = useStore.getState().updateDrama(id, withAudio({ [first]: 'sounds/a.mp3' }), false)
    expect(r.audioOnly).toBe(true)
    const scene = useStore.getState().scene()!
    expect(scene.blocking).toEqual(blocking)
    expect(scene.dramas![0]!.lines.find((l) => l.id === first)!.audio).toBe('sounds/a.mp3')
    expect(useStore.getState().undoStack.length).toBe(steps + 1)
    // Taking the voice away is audio-only too.
    useStore.getState().updateDrama(id, SCRIPT, false)
    expect(useStore.getState().scene()!.dramas![0]!.lines.find((l) => l.id === first)!.audio).toBeUndefined()
  })
})
