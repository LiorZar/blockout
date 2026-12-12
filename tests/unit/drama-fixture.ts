// Fork addition (2026): shared fixtures for the natural-motion (drama) tests: fixture bots, synthetic loops, a legacy scene and a state digest; see MODIFICATIONS.md.
/**
 * Hand-built only: the fixture skeleton (`mocap-fixture.ts`) and made-up
 * clips (`mocap-clip-fixture.ts`). No Mixamo data.
 */

import { createHash } from 'node:crypto'
import { ShotEvaluator } from '@engine/evaluate'
import { registerMocapClip } from '@engine/mocap/clip'
import { registerMocapBody } from '@engine/mocap/registry'
import { createEntity, createProject } from '@engine/schema'
import type { ActorMark, Entity, ProjectDoc, Scene, Shot, V3 } from '@engine/types'
import { fixtureSource } from './mocap-fixture'
import { sweep, syntheticClip } from './mocap-clip-fixture'

export const MALE = 'person.mocapMale'
export const FEMALE = 'person.mocapFemale'

/** A looping n-frame clip at 30 fps whose channels follow one sine cycle. */
export function loopClip(id: string, frames: number, amp: Record<string, number>, o: { inPlace?: boolean } = {}): void {
  const poses = Array.from({ length: frames }, (_, f) => Object.fromEntries(Object.entries(amp).map(([k, a]) => [k, a * Math.sin((2 * Math.PI * f) / frames)])))
  registerMocapClip(id, syntheticClip(MALE, poses, { loop: true, inPlace: o.inPlace ?? true, grounded: true }))
}

/** A root-motion idle (as the library's): the hips sway 4 cm side to side over planted feet, the legs leaning to keep them put. */
export function swayClip(id = 'swayIdle', frames = 75, amp = 0.04): void {
  const sway = (f: number): number => amp * Math.sin((2 * Math.PI * f) / frames)
  const lean = (f: number): number => Math.asin(sway(f) / 0.88)
  registerMocapClip(id, syntheticClip(MALE, Array.from({ length: frames }, (_, f) => ({ hipLZ: lean(f), hipRZ: -lean(f), torsoZ: -lean(f) })), { loop: true, inPlace: false, hips: (f) => ({ x: sway(f), y: 0, z: 0 }) }))
}

/** The fixture bots and the synthetic clips the legacy scene plays. */
export function registerFixtureBots(): void {
  registerMocapBody(MALE, fixtureSource())
  registerMocapBody(FEMALE, fixtureSource(0.93))
  registerMocapClip('raise', syntheticClip(MALE, sweep({ shoulderLX: 0 }, { shoulderLX: -1.5, elbowL: 0.6 }, 31)))
  registerMocapClip('crouch', syntheticClip(MALE, sweep({}, { hipLX: -1.2, hipRX: -1.2, kneeL: 2.2, kneeR: 2.2, torsoX: 0.5 }, 11), { grounded: true }))
  // A 2 s breathing loop: the chest rises and falls, the arms sway a little.
  loopClip('breathe', 60, { torsoX: 0.04, headX: 0.03, shoulderLZ: 0.03, shoulderRZ: -0.03 })
}

let n = 0
export function mark(time: number, position: V3, extra: Partial<ActorMark> = {}): ActorMark {
  return { id: `dm${n++}`, time, hold: 0, easeIn: 0, easeOut: 0, position, gait: 'stand', ...extra }
}

export interface Staged {
  doc: ProjectDoc
  scene: Scene
  shot: Shot
  ev: () => ShotEvaluator
}

/** A project with one scene and a shot of `duration` holding the given performers and their marks. */
export function stage(cast: { assetId: string; marks: ActorMark[]; name?: string; params?: Entity['params'] }[], duration = 6): Staged & { entities: Entity[] } {
  const doc = createProject('Drama')
  const scene = doc.scenes[0]!
  const entities = cast.map((c, i) => {
    const e = createEntity(c.assetId, c.name ?? `P${i}`, c.marks[0]?.position ?? { x: 0, y: 0, z: 0 })
    if (c.params) e.params = { ...e.params, ...c.params }
    scene.entities.push(e)
    if (c.marks.length) scene.blocking[0]!.tracks.push({ entityId: e.id, marks: c.marks })
    return e
  })
  const shot = scene.shots[0]!
  shot.duration = duration
  return { doc, scene, shot, entities, ev: () => new ShotEvaluator(scene, shot) }
}

/**
 * An "old document": a bot on clip marks (a held clip, a run, a crossfade, a
 * walk into a clip), a mannequin on keyframed joints and a walk, and a prop.
 * Fixed ids, so its states digest the same on every run.
 */
export function legacyScene(): Staged {
  const p = (x: number, z: number): V3 => ({ x, y: 0, z })
  const bot: ActorMark[] = [
    { id: 'b0', time: 0, hold: 1, easeIn: 0, easeOut: 0.3, position: p(0, 0), gait: 'stand', posedMove: true, arriveHeading: 0.4, clip: { id: 'breathe', at: 0.2 } },
    { id: 'b1', time: 2, hold: 0.5, easeIn: 0, easeOut: 0, position: p(0, 0), gait: 'stand', posedMove: true, arriveHeading: 0.4, clip: { id: 'breathe', at: 1.2 } },
    { id: 'b2', time: 3, hold: 0, easeIn: 0, easeOut: 0, position: p(0.2, -0.1), gait: 'stand', posedMove: true, arriveHeading: 0.9, clip: { id: 'raise', at: 0.5 } },
    { id: 'b3', time: 5, hold: 0, easeIn: 0.3, easeOut: 0.3, position: p(1.5, -2), gait: 'walk', clip: { id: 'crouch', at: 0.1 } }
  ]
  const man: ActorMark[] = [
    { id: 'k0', time: 0.5, hold: 0.5, easeIn: 0, easeOut: 0.4, position: p(-1, 0), gait: 'stand', joints: { shoulderLX: -0.6, elbowL: 0.4 } },
    { id: 'k1', time: 3, hold: 0, easeIn: 0.4, easeOut: 0, position: p(-1, -2.5), gait: 'walk', arriveHeading: 1.2, joints: { headY: 0.3 } },
    { id: 'k2', time: 5, hold: 0, easeIn: 0, easeOut: 0, position: p(-1, -2.5), gait: 'stand', posedMove: true, arriveHeading: 1.2, joints: { torsoX: 0.3, kneeL: 0.8 } }
  ]
  const doc = createProject('Legacy')
  const scene = doc.scenes[0]!
  const ents: Entity[] = [
    { ...createEntity(MALE, 'Bot', p(0, 0)), id: 'e-bot' },
    { ...createEntity('person.mannequinMale', 'Man', p(-1, 0)), id: 'e-man' },
    { ...createEntity('furniture.chair', 'Chair', p(1, 1)), id: 'e-chair' }
  ]
  scene.entities.push(...ents)
  scene.blocking[0]!.tracks.push({ entityId: 'e-bot', marks: bot }, { entityId: 'e-man', marks: man })
  const shot = scene.shots[0]!
  shot.duration = 6
  return { doc, scene, shot, ev: () => new ShotEvaluator(scene, shot) }
}

/** sha256 of the entity states at `count` evenly spaced times over the shot. */
export function stateDigest(ev: ShotEvaluator, count = 50): string {
  const h = createHash('sha256')
  for (let i = 0; i < count; i++) h.update(JSON.stringify(ev.evaluate((ev.shot.duration * i) / (count - 1)).entities))
  return h.digest('hex')
}
