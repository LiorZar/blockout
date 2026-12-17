// Fork addition (2026): the Scene 4 armory collision cases as scenes (fixtures of the collision check); see MODIFICATIONS.md.
// tests/fixtures/scene4-collisions.json is written by .maestro/collision/make-fixtures.py from the live
// runner's specs (cast, acting, holds and props; no camera, no art). The set is the armory's v7 geometry
// (.maestro/tlp-scene4/build_armory_set.py) as boxes.
import { readFileSync } from 'fs'
import { join } from 'path'
import { boxTris, triMesh } from '@engine/collide/mesh'
import type { CollisionSet, SetPiece } from '@engine/collide/set'
import { createScene, createShot } from '@engine/schema'
import type { ActorMark, Entity, EntityTrack, Scene, Shot, V3 } from '@engine/types'

export type Scene4Case = 'N1' | 'N2' | 'N3' | 'N4' | 'N5' | 'S51neg' | 'S64'

interface Placed {
  x: number
  y?: number
  z: number
  rot: number
  pose?: string
  marks?: ActorMark[]
}

interface CaseData {
  t: number
  cast: Record<string, Placed>
  props: Record<string, Placed>
  acting: Record<string, unknown>
  holds: Record<string, { by: string; hand: 'L' | 'R' }>
}

const DATA = JSON.parse(readFileSync(join(__dirname, '../fixtures/scene4-collisions.json'), 'utf-8')) as {
  entities: Pick<Entity, 'id' | 'assetId' | 'params' | 'transform'>[]
  cases: Record<Scene4Case, CaseData>
}

/** A Scene 4 case staged as the live runner stages it, and its chair's place. */
export function scene4Case(id: Scene4Case): { scene: Scene; shot: Shot; t: number; chair: { x: number; z: number; rot: number } } {
  const c = DATA.cases[id]
  const marks: Record<string, Placed> = { ...c.cast, ...c.props }
  const scene = createScene(4)
  scene.entities = DATA.entities.map((e) => {
    const m = marks[e.id]
    const p = e.transform.position
    return {
      ...structuredClone(e),
      name: e.id,
      transform: { position: m ? { x: m.x, y: m.y ?? p.y, z: m.z } : { ...p }, rotationY: m ? m.rot : e.transform.rotationY, scale: e.transform.scale }
    }
  })
  const poseMarks = (eid: string): ActorMark[] => {
    const m = marks[eid]
    if (m?.marks) return m.marks
    return m?.pose ? [{ id: `pose-${eid}`, time: 0, hold: 100, easeIn: 0, easeOut: 0, position: { x: m.x, y: 0, z: m.z }, gait: m.pose as ActorMark['gait'], arriveHeading: m.rot }] : []
  }
  const acted = Object.keys(c.acting)
  const tracks: EntityTrack[] = [
    ...Object.entries(c.acting).map(([entityId, acting]) => ({ entityId, marks: poseMarks(entityId), acting: acting as EntityTrack['acting'] })),
    ...scene.entities.filter((e) => e.id.startsWith('char-') && !acted.includes(e.id) && poseMarks(e.id).length).map((e) => ({ entityId: e.id, marks: poseMarks(e.id) })),
    ...Object.entries(c.holds).map(([entityId, h]) => {
      const e = scene.entities.find((x) => x.id === entityId)!
      const rest: V3 = { ...e.transform.position }
      const mark: ActorMark = { id: `rest-${entityId}`, time: 0, hold: 100, easeIn: 0, easeOut: 0, position: rest, gait: 'stand', arriveHeading: e.transform.rotationY }
      return { entityId, marks: [mark], holds: [{ by: h.by, hand: h.hand, from: -10, to: 100, source: rest }] }
    })
  ]
  const take = scene.blocking[0]!
  take.tracks = tracks
  if (tracks.length) take.performanceStart = 0
  const shot: Shot = { ...createShot(scene, id), duration: 1 / 24 }
  scene.shots = [shot]
  const chair = scene.entities.find((e) => e.id === 'set-chair')!.transform
  return { scene, shot, t: c.t, chair: { x: chair.position.x, z: chair.position.z, rot: chair.rotationY } }
}

type Box = [number, number, number, number, number, number] // x0, x1, y0, y1, z0, z1

/** Boxes in a piece's own frame, placed as an entity places them (yaw, then position). */
function piece(entityId: string, boxes: Box[], at: { x: number; z: number; rot: number } = { x: 0, z: 0, rot: 0 }): SetPiece {
  const c = Math.cos(at.rot)
  const s = Math.sin(at.rot)
  const parts = boxes.map(([x0, x1, y0, y1, z0, z1]) => boxTris({ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }))
  const tris = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let k = 0
  for (const p of parts)
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i]!
      const z = p[i + 2]!
      tris[k++] = at.x + x * c + z * s
      tris[k++] = p[i + 1]!
      tris[k++] = at.z - x * s + z * c
    }
  return { entityId, name: entityId, mesh: triMesh(tris) }
}

// build_armory_set.py, v7.
const CEIL = 3.5
const T = 0.6
const [W_IN, E_IN, N_IN, S_IN] = [-6.5, 6.5, -5.0, 4.3]
const [W_OUT, E_OUT, N_OUT, S_OUT] = [W_IN - T, E_IN + T, N_IN - T, S_IN + T]
const PIER: [number, number, number, number] = [-1.4, -0.3, 0.45, 1.65]
const HL = 1.5
const HW = 0.45
const TOP = 0.85

/** The armory: the shell (floor slab, walls, inner wall, pier), the pier crates, the workbench and the ladder chair where `chair` puts it. */
export function armorySet(chair: { x: number; z: number; rot: number } = { x: 0.7, z: -1.05, rot: 0 }): CollisionSet {
  const shell = piece('set-shell', [
    [W_OUT, E_OUT, -0.1, 0, N_OUT, S_OUT],
    [W_OUT, E_OUT, 0, CEIL, N_OUT, N_IN],
    [W_OUT, E_OUT, 0, CEIL, S_IN, S_OUT],
    [E_IN, E_OUT, 0, CEIL, N_IN, S_IN],
    [W_OUT, W_IN, 0, CEIL, N_IN, S_IN],
    [W_IN, PIER[0] + 0.1, 0, CEIL, 0.8, 1.3],
    [PIER[0], PIER[1], 0, CEIL, PIER[2], PIER[3]]
  ])
  const crates = piece('set-pier-crates', [[-0.275, 0.275, 0, 0.5, -0.275, 0.275], [-0.245, 0.225, 0.5, 0.95, -0.235, 0.225]], { x: 0, z: 0.85, rot: 0 })
  const legs: Box[] = []
  for (const lx of [-HW + 0.06, HW - 0.2]) for (const lz of [-HL + 0.1, HL - 0.24]) legs.push([lx, lx + 0.14, 0, TOP - 0.1, lz, lz + 0.14])
  const bench = piece('set-workbench', [
    [-HW, HW, TOP - 0.1, TOP, -HL, HL],
    ...legs,
    [-HW + 0.06, HW - 0.06, 0.22, 0.28, -HL + 0.1, HL - 0.1],
    [-0.3, 0.3, 0.28, 0.62, 0.3, 0.9],
    [-0.3, 0.3, 0.28, 0.55, -1.0, -0.4],
    [-HW - 0.02, -HW + 0.4, TOP, TOP + 0.012, -0.55, 0.1],
    [-HW - 0.02, -HW, TOP - 0.42, TOP, -0.55, 0.1]
  ], { x: 0.3, z: -1.8, rot: Math.PI / 2 })
  const chairLegs: Box[] = []
  for (const lx of [-0.19, 0.15]) for (const lz of [-0.19, 0.15]) chairLegs.push([lx, lx + 0.04, 0, 0.42, lz, lz + 0.04])
  const ladder = piece('set-chair', [
    [-0.21, 0.21, 0.42, 0.47, -0.21, 0.21],
    ...chairLegs,
    [-0.21, -0.17, 0.42, 1.0, 0.17, 0.21],
    [0.17, 0.21, 0.42, 1.0, 0.17, 0.21],
    ...[0.62, 0.78, 0.94].map((sy): Box => [-0.19, 0.19, sy, sy + 0.06, 0.175, 0.205]),
    [-0.19, 0.19, 0.12, 0.15, -0.19, -0.16]
  ], chair)
  return { key: `armory|${chair.x}|${chair.z}|${chair.rot}`, pieces: [shell, crates, bench, ladder] }
}
