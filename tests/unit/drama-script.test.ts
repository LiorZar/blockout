// Fork addition (2026): drama scripts: validation, the beat grammar, and the scene's dramas in the document; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { DRAMA_VERBS, parseBeats, validateScript } from '@engine/drama/script'
import { createProject, parseProject, serializeProject } from '@engine/schema'
import type { DramaDoc, DramaScript } from '@engine/types'
import { dramaEntityId } from '@engine/drama/solve'

const SCRIPT: DramaScript = {
  name: 'Test',
  seed: 7,
  cast: [
    { who: 'Agatha', assetId: 'person.mocapFemale', start: { x: 0, z: 2, heading: 0 }, posture: 'stand' },
    { who: 'Roland', assetId: 'person.mocapMale', build: 1.25, start: { x: 0, z: -1, heading: Math.PI }, posture: 'sit', seat: 'chair' },
    { who: 'Anwn', assetId: 'person.mocapFemale', start: { x: 1, z: -1, heading: Math.PI }, posture: 'sit', seat: 'chair 2' }
  ],
  lines: [
    { id: 'L1', who: 'Agatha', to: 'Roland', text: "[quietly] Father, I'm leaving.", start: 2, end: 4 },
    { id: 'L5', who: 'Anwn', text: '[sad] Then go.', start: 5, end: 6.2 }
  ],
  beats: '',
  shots: [{ id: 'S01', start: 0, duration: 4 }, { id: 'S02', start: 4, duration: 4 }]
}

const SPOTS = ['chair', 'chair 2', 'table', 'cup', 'bread', 'door']

describe('drama script', () => {
  it("parses Lior's beats", () => {
    const text = "Agatha walk to Roland\nAgatha stop\nAgatha say L1 to Roland\nAgatha hand on Anwn's shoulder after L5\nRoland rise from chair at 1.2\nAgatha stand beside Anwn left not touching\nAgatha nod x2 quick"
    const { beats, errors } = parseBeats(text, SCRIPT, SPOTS)
    expect(errors).toEqual([])
    expect(beats.map((b) => b.verb)).toEqual(['walk to', 'stop', 'say', 'hand on shoulder', 'rise', 'stand beside', 'nod'])
    expect(beats[0]).toMatchObject({ who: 'Agatha', object: 'Roland', anchor: null, line: 1 })
    expect(beats[2]).toMatchObject({ object: 'L1', to: 'Roland' })
    expect(beats[3]).toMatchObject({ object: 'Anwn', anchor: { after: 'L5' } })
    expect(beats[4]).toMatchObject({ who: 'Roland', object: 'chair', anchor: { at: 1.2 } })
    expect(beats[5]).toMatchObject({ object: 'Anwn', side: 'left', touching: false })
    expect(beats[6]).toMatchObject({ count: 2, speed: 'quick' })
  })

  it('reads the other forms', () => {
    const text = '# a comment\n\nAnwn nod twice slow on L1\nRoland look at Agatha with L1\nAgatha walk to 1.5, -0.5 while walking\nAgatha hand on Roland\'s shoulder for 2\nAgatha take cup\nAgatha put down cup on table\nAnwn react frustrated\nRoland sit on chair\nAgatha turn to door\nAnwn nod ×3'
    const { beats, errors } = parseBeats(text, SCRIPT, SPOTS)
    expect(errors).toEqual([])
    expect(beats[0]).toMatchObject({ verb: 'nod', count: 2, speed: 'slow', anchor: { on: 'L1' }, line: 3 })
    expect(beats[1]).toMatchObject({ verb: 'look at', object: 'Agatha', anchor: { with: 'L1' } })
    expect(beats[2]).toMatchObject({ verb: 'walk to', object: '1.5, -0.5', whileWalking: true })
    expect(beats[3]).toMatchObject({ verb: 'hand on shoulder', object: 'Roland', forS: 2 })
    expect(beats[4]).toMatchObject({ verb: 'take', object: 'cup' })
    expect(beats[5]).toMatchObject({ verb: 'put down', object: 'cup', on: 'table' })
    expect(beats[6]).toMatchObject({ verb: 'react', emotion: 'frustrated' })
    expect(beats[7]).toMatchObject({ verb: 'sit', object: 'chair' })
    expect(beats[8]).toMatchObject({ verb: 'turn to', object: 'door' })
    expect(beats[9]).toMatchObject({ verb: 'nod', count: 3 })
  })

  it('typo is an error, not a guess', () => {
    const r = parseBeats('Agtha nod', SCRIPT, SPOTS)
    expect(r.beats).toEqual([])
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]!.line).toBe(1)
    expect(r.errors[0]!.message).toMatch(/unknown person "Agtha" \(cast: Agatha, Roland, Anwn\)/)
    expect(parseBeats('Agatha nood', SCRIPT, SPOTS).errors[0]!.message).toMatch(/unknown verb "nood"/)
    expect(parseBeats('Agatha walk to Narnia', SCRIPT, SPOTS).errors[0]!.message).toMatch(/unknown spot "Narnia"/)
  })

  it('unknown line id', () => {
    const r = parseBeats('Roland look at Agatha on L99', SCRIPT, SPOTS)
    expect(r.errors[0]!.message).toMatch(/L99/)
    expect(r.beats).toEqual([])
  })

  it('validates a script', () => {
    expect(validateScript(SCRIPT)).toEqual({ script: SCRIPT, errors: [] })
    const bad = { ...SCRIPT, lines: [{ ...SCRIPT.lines[0]!, who: 'Nobody' }], shots: 'no' }
    const r = validateScript(bad)
    expect(r.script).toBeNull()
    expect(r.errors.join('\n')).toMatch(/lines\[0\]\.who.*Nobody/)
    expect(r.errors.join('\n')).toMatch(/shots/)
    expect(DRAMA_VERBS.length).toBeGreaterThanOrEqual(21)
  })

  it('schema round trip', () => {
    const doc = createProject('D')
    const drama: DramaDoc = { ...SCRIPT, id: 'drama-1', shotIds: { S01: 'shot-a' } }
    doc.scenes[0]!.dramas = [drama]
    const back = parseProject(serializeProject(doc)).doc!
    expect(back.scenes[0]!.dramas).toEqual([drama])
    const plain = parseProject(serializeProject(createProject('E'))).doc!
    expect('dramas' in plain.scenes[0]!).toBe(false)
  })
})

describe('drama script: review fixes', () => {
  it('a seat or prop label ending in digits is a spot, not a line', () => {
    const r = parseBeats('Roland sit on chair2\nAgatha put down cup on table1\nRoland look at Agatha on L99', SCRIPT, [...SPOTS, 'chair2', 'table1'])
    expect(r.beats[0]).toMatchObject({ verb: 'sit', object: 'chair2', anchor: null })
    expect(r.beats[1]).toMatchObject({ verb: 'put down', object: 'cup', on: 'table1' })
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]!.message).toMatch(/L99/)
  })

  it('a line emotion outside the twelve is an error naming its field', () => {
    const r = validateScript({ ...SCRIPT, lines: [{ ...SCRIPT.lines[0]!, emotion: [{ t: 2, emotion: 'grumpy' }] }] })
    expect(r.script).toBeNull()
    expect(r.errors.join('\n')).toMatch(/lines\[0\]\.emotion\[0\].*grumpy/)
    expect(validateScript({ ...SCRIPT, lines: [{ ...SCRIPT.lines[0]!, emotion: [{ t: 2, emotion: 'sad' }] }] }).errors).toEqual([])
  })
})

it('#13 preserves distinct Unicode aliases and resolves quoted multiword roles', () => {
  const cast = ['阿华', '安娜', 'King Roland'].map((who) => ({ ...SCRIPT.cast[0]!, who }))
  const script = { ...SCRIPT, cast, lines: [] }
  const doc = { ...script, id: 'dr' }
  expect(dramaEntityId(doc, '阿华')).not.toBe(dramaEntityId(doc, '安娜'))
  expect(parseBeats('"King Roland" nod\n阿华 face "King Roland"', script, []).errors).toEqual([])
  expect(validateScript({ ...script, cast: cast.map((c) => ({ ...c, entityId: 'p' })) }).errors.length).toBeGreaterThan(0)
  expect(validateScript({ ...script, cast: [...cast, { ...cast[2]!, who: 'king roland' }] }).errors.length).toBeGreaterThan(0)
})
