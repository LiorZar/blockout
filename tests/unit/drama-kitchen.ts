// Fork addition (2026): the drama tests' kitchen: made-up clips on the fixture skeleton, a set, and a three-person script; see MODIFICATIONS.md.
import { registerMocapClip } from '@engine/mocap/clip'
import { createEntity, createProject } from '@engine/schema'
import type { DramaDoc, Entity, Scene, Shot } from '@engine/types'
import { sweep, syntheticClip } from './mocap-clip-fixture'
import { FEMALE, MALE, loopClip } from './drama-fixture'

const SEATED = { hipLX: -1.5, hipRX: -1.5, kneeL: 1.5, kneeR: 1.5 }

/** The clips a drama plays, made up on the fixture skeleton (no Mixamo data). */
export function registerDramaClips(): void {
  loopClip('idle', 90, { torsoX: 0.03, headX: 0.02, shoulderLZ: 0.04, shoulderRZ: -0.04 }, { inPlace: false })
  const sit = Array.from({ length: 60 }, (_, f) => ({ ...SEATED, torsoX: 0.03 * Math.sin((2 * Math.PI * f) / 60), headX: 0.02 * Math.sin((2 * Math.PI * f) / 60) }))
  registerMocapClip('sitChair', syntheticClip(MALE, sit, { loop: true, grounded: true, inPlace: false }))
  registerMocapClip('standToSit', syntheticClip(MALE, sweep({}, SEATED, 45), { grounded: true, inPlace: false }))
  registerMocapClip('sitToStand', syntheticClip(MALE, sweep(SEATED, {}, 45), { grounded: true, inPlace: false }))
  // No turn clips: a made-up turn spins the body on rigid legs (its feet slide); the turns here are stepped by the footwork.
  const talk = Array.from({ length: 90 }, (_, f) => ({ shoulderRX: -0.4 - 0.2 * Math.sin((2 * Math.PI * f) / 45), elbowR: 0.9, shoulderLX: -0.2, elbowL: 0.5 }))
  registerMocapClip('talk', syntheticClip(MALE, talk, { loop: true, inPlace: false }))
}

/** A kitchen: a table, three chairs, a cup and bread on the table, a door. */
export function kitchen(): { scene: Scene; shot: Shot; entities: Record<string, Entity> } {
  const doc = createProject('Drama')
  const scene = doc.scenes[0]!
  const add = (assetId: string, name: string, x: number, z: number, rot = 0, y = 0): Entity => {
    const e = { ...createEntity(assetId, name, { x, y, z }), id: `e-${name.replace(/\s/g, '-')}` }
    e.transform.rotationY = rot
    e.label = { text: name, color: '#888888' }
    scene.entities.push(e)
    return e
  }
  const entities = {
    table: add('furniture.kitchenTable', 'table', 0, 0),
    chairF: add('furniture.chair', 'father chair', 0, -1.0, Math.PI),
    chairM: add('furniture.chair', 'mother chair', 1.0, 0, Math.PI / 2),
    cup: add('prop.cup', 'cup', 0.7, 0.1, 0, 0.76),
    bread: add('prop.plate', 'bread', -0.2, -0.6, 0, 0.76),
    door: add('furniture.door', 'door', 0, 4.5)
  }
  return { scene, shot: scene.shots[0]!, entities }
}

export const DOC: DramaDoc = {
  id: 'dr1',
  name: 'Kitchen',
  seed: 11,
  shotIds: {},
  cast: [
    { who: 'Father', assetId: MALE, build: 1.2, start: { x: 0, z: -1, heading: Math.PI }, posture: 'sit', seat: 'father chair' },
    { who: 'Mother', assetId: FEMALE, start: { x: 1, z: 0, heading: Math.PI / 2 }, posture: 'sit', seat: 'mother chair' },
    { who: 'Son', assetId: MALE, start: { x: 0, z: 4, heading: 0 }, posture: 'stand' }
  ],
  lines: [
    { id: 'L1', who: 'Son', to: 'Father', text: "[quietly] Father. I'm back.", start: 4.6, end: 6.2 },
    { id: 'L2', who: 'Father', to: 'Son', text: '[surprised] You came back? After all this TIME?', start: 6.6, end: 9.4 },
    { id: 'L3', who: 'Mother', to: 'Son', text: '[tender] Sit with us.', start: 9.8, end: 11.0 },
    { id: 'L4', who: 'Son', to: 'Mother', text: '[weary] I can only stay a minute.', start: 16.6, end: 18.2 }
  ],
  beats: ['Son walk to table at 0.3', 'Son stop', 'Mother sip at 1.0', 'Father nod x2 quick after L1', 'Son stand beside Mother left not touching after L3', "Son hand on Mother's shoulder after L4"].join('\n'),
  shots: [
    { id: 'S1', start: 0, duration: 5.5 },
    { id: 'S2', start: 5.5, duration: 4.25 },
    { id: 'S3', start: 9.75, duration: 11.25 }
  ]
}

