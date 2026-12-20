// Fork addition (2026): shot sounds and the drama voices placed on them; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { createProject } from '@engine/schema'
import { parseProject, serializeProject } from '@engine/schema'
import { shotSounds } from '@engine/sound'
import { validateScript } from '@engine/drama/script'
import type { DramaDoc, DramaLine, Scene, Shot } from '@engine/types'

function line(id: string, start: number, end: number, audio?: string): DramaLine {
  return { id, who: 'A', text: 't', start, end, ...(audio ? { audio } : {}) }
}

function build(lines: DramaLine[]): { scene: Scene; shot: Shot } {
  const scene = createProject('p').scenes[0]!
  const shot = scene.shots[0]!
  shot.duration = 4
  scene.blocking[0]!.performanceStart = 10
  const drama: DramaDoc = {
    id: 'D1',
    name: 'd',
    seed: 1,
    cast: [{ who: 'A', assetId: 'person.man', start: { x: 0, z: 0, heading: 0 }, posture: 'stand' }],
    lines,
    beats: '',
    shots: [{ id: 'S1', start: 10, duration: 4 }],
    shotIds: { S1: shot.id }
  }
  scene.dramas = [drama]
  return { scene, shot }
}

describe('shotSounds', () => {
  it('places a voice at its line, in shot seconds', () => {
    const { scene, shot } = build([line('L1', 11.5, 12.5, 'sounds/l1.mp3')])
    expect(shotSounds(scene, shot)).toEqual([
      expect.objectContaining({ id: 'voice:D1:L1', kind: 'voice', path: 'sounds/l1.mp3', start: 1.5, lineId: 'L1' })
    ])
  })

  it('keeps a voice that overlaps either edge', () => {
    const { scene, shot } = build([line('L1', 9, 10.5, 'sounds/a.mp3'), line('L2', 13.5, 15, 'sounds/b.mp3')])
    const out = shotSounds(scene, shot)
    expect(out.find((s) => s.lineId === 'L1')?.start).toBe(-1)
    expect(out.find((s) => s.lineId === 'L2')?.start).toBe(3.5)
  })

  it('leaves out voices outside the window and lines without audio', () => {
    const { scene, shot } = build([
      line('L1', 5, 6, 'sounds/a.mp3'),
      line('L2', 14, 15, 'sounds/b.mp3'),
      line('L3', 11, 12)
    ])
    expect(shotSounds(scene, shot)).toEqual([])
  })

  it('a shot with no drama plays only its own clips', () => {
    const scene = createProject('p').scenes[0]!
    const shot = scene.shots[0]!
    shot.sounds = [{ id: 'a', path: 'sounds/a.wav', start: 0.5 }]
    expect(shotSounds(scene, shot)).toEqual([{ id: 'a', path: 'sounds/a.wav', start: 0.5, kind: 'placed' }])
  })

  it("a draft plays its main shot's voices", () => {
    const { scene, shot } = build([line('L1', 11.5, 12.5, 'sounds/l1.mp3')])
    const draft: Shot = { ...structuredClone(shot), id: 'draft1', draftOf: shot.id }
    scene.drafts = [draft]
    expect(shotSounds(scene, draft).map((s) => s.id)).toEqual(['voice:D1:L1'])
  })
})

describe('loading', () => {
  it('drops a bad path, never the shot or the drama', () => {
    const { scene, shot } = build([line('L1', 11, 12, '/abs.mp3'), line('L2', 12, 13, 'sounds/ok.mp3')])
    shot.sounds = [
      { id: 'a', path: 'C:/x.mp3', start: 0 },
      { id: 'b', path: '../x.mp3', start: 0 },
      { id: 'c', path: 'sounds/c.mp3', start: 1, gain: 3, offset: Number.NaN }
    ]
    const doc = createProject('p')
    doc.scenes = [scene]
    const back = parseProject(serializeProject(doc)).doc!
    const s = back.scenes[0]!
    expect(s.shots[0]!.sounds).toEqual([{ id: 'c', path: 'sounds/c.mp3', start: 1 }])
    expect(s.dramas).toHaveLength(1)
    expect(s.dramas![0]!.lines[0]!.audio).toBeUndefined()
    expect(s.dramas![0]!.lines[1]!.audio).toBe('sounds/ok.mp3')
  })

  it('validateScript checks audio is a string', () => {
    const base = {
      name: 'n',
      seed: 1,
      beats: '',
      cast: [{ who: 'A', assetId: 'person.man', start: { x: 0, z: 0, heading: 0 }, posture: 'stand' }],
      shots: [{ id: 'S1', start: 0, duration: 1 }]
    }
    const ok = { ...base, lines: [{ id: 'L1', who: 'A', text: 't', start: 0, end: 1, audio: 'sounds/x.mp3' }] }
    expect(validateScript(ok).errors).toEqual([])
    const bad = { ...base, lines: [{ id: 'L1', who: 'A', text: 't', start: 0, end: 1, audio: 5 }] }
    expect(validateScript(bad).errors).toContain('lines[0].audio: a string')
  })
})
