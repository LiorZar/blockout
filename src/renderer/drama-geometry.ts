// Fork addition (2026): measure imported meshes before staging. Only plain geometry crosses into the solver.
import { Box3, Mesh, Vector3, type Object3D } from 'three'
import { toWorld } from '@engine/skeleton'
import type { DramaDoc, Entity, Scene, Shot, V3 } from '@engine/types'
import { blockerOf, type SetBox } from '@engine/camera-clear'
import { ShotEvaluator } from '@engine/evaluate'
import { exportFrameCount } from '@engine/export-frames'
import { inFrame } from '@engine/drama/shot-window'
import { dramaEntityId } from '@engine/drama/solve'
import { occupancyBoxes } from '@engine/collide/occupancy'
import type { CollisionSet } from '@engine/collide/set'

const pieces = new Map<string, Box3[]>()
const triangles = new Map<string, Float32Array>()

export function registerDramaGeometry(sourceFile: string, root: Object3D): void {
  root.updateMatrixWorld(true)
  const boxes: Box3[] = []
  root.traverseVisible((o) => {
    if (!(o instanceof Mesh)) return
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
    const box = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)
    if (!box.isEmpty()) boxes.push(box)
  })
  pieces.set(sourceFile, boxes)
  triangles.set(sourceFile, trianglesOf(root))
}

export function customPieces(entity: Entity): readonly Box3[] | undefined {
  return entity.sourceFile ? pieces.get(entity.sourceFile) : undefined
}

/** Fork (collide/): an imported model's triangles in its own space, once it has loaded. */
export function customTriangles(entity: Entity): Float32Array | undefined {
  return entity.sourceFile ? triangles.get(entity.sourceFile) : undefined
}

/** Fork (collide/): the visible meshes' triangles under `root`, in root's space (9 floats each), minus `skip`. */
export function trianglesOf(root: Object3D, skip?: ReadonlySet<Object3D>): Float32Array {
  root.updateMatrixWorld(true)
  const inv = root.matrixWorld.clone().invert()
  const out: number[] = []
  const v = new Vector3()
  root.traverseVisible((o) => {
    if (!(o instanceof Mesh) || skip?.has(o)) return
    const pos = o.geometry.getAttribute('position')
    if (!pos) return
    const m = inv.clone().multiply(o.matrixWorld)
    const index = o.geometry.getIndex()
    const n = index ? index.count : pos.count
    for (let i = 0; i + 2 < n; i += 3)
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(m)
        out.push(v.x, v.y, v.z)
      }
  })
  return new Float32Array(out)
}

export function dramaSupports(scene: Scene): Record<string, V3> {
  const out: Record<string, V3> = {}
  for (const e of scene.entities) {
    const boxes = customPieces(e)
    if (!boxes?.length) continue
    const b = boxes.reduce((a, v) => v.max.y > a.max.y ? v : a)
    const { position, rotationY, scale } = e.transform
    out[e.id] = toWorld({ x: (b.min.x + b.max.x) / 2, y: b.max.y, z: (b.min.z + b.max.z) / 2 }, position, rotationY, scale)
  }
  return out
}

/** Imported meshes as boxes: their floor cells from the set (`collide/occupancy.ts`), else their parts' bounds. */
export function dramaSolids(scene: Scene, set?: CollisionSet): SetBox[] {
  const out: SetBox[] = []
  const imported = new Set(scene.entities.filter((e) => e.sourceFile && !e.excludeFromExport && !e.heldBy && !e.attachedTo).map((e) => e.id))
  const cells = set ? occupancyBoxes({ key: set.key, pieces: set.pieces.filter((p) => imported.has(p.entityId)) }) : []
  out.push(...cells)
  for (const e of scene.entities) {
    if (!imported.has(e.id) || cells.some((b) => b.entityId === e.id)) continue
    const { position, rotationY, scale } = e.transform
    for (const { min, max } of customPieces(e) ?? []) {
      const hx = (max.x - min.x) * scale / 2
      const hz = (max.z - min.z) * scale / 2
      const y0 = position.y + min.y * scale
      const y1 = position.y + max.y * scale
      if (y1 < 0.35 || y0 > 1.8 || (y1 - y0 < 0.15 && Math.max(hx, hz) < 0.25)) continue
      const { x, z } = toWorld({ x: (min.x + max.x) / 2, y: 0, z: (min.z + max.z) / 2 }, position, rotationY, scale)
      out.push({ x, z, hx, hz, y0, y1, heading: rotationY, entityId: e.id, name: e.label?.text ?? e.name })
    }
  }
  return out
}

export function framingIssues(scene: Scene, shot: Shot, doc: DramaDoc, boxes: SetBox[]): string[] {
  const spec = doc.shots.find((s) => doc.shotIds[s.id] === shot.id)
  if (!spec?.subjects?.length || !shot.camera.marks.length) return []
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const ev = new ShotEvaluator(scene, shot)
  const last = (exportFrameCount(shot) - 1) / shot.fps
  const issues = new Set<string>()
  for (const who of spec.subjects) {
    const id = dramaEntityId(doc, who)
    const acting = take?.tracks.find((tr) => tr.entityId === id)?.acting
    const times = [0, last, ...(acting?.beats ?? []).map((b) => b.t), ...(acting?.reaches ?? []).map((r) => r.from + r.in)]
    for (const t of times) {
      if (t < 0 || t > last) continue
      const { camera, entities } = ev.evaluate(t)
      const actor = entities.find((e) => e.entityId === id)
      const pose = ev.finalPoseAt(id, t, entities)
      if (!pose || !actor) {
        issues.add(who + ' is absent')
        continue
      }
      const check = (label: string, p: V3, ignore: string) => {
        const blocked = blockerOf(camera.position, p, { boxes, bodies: [] }, new Set([ignore]))
        if (blocked || !inFrame(camera, p, shot.aspect)) issues.add(`${label} ${blocked ? 'behind ' + blocked : 'cropped'} at ${t.toFixed(2)} s`)
      }
      check(who + ' head', pose.points.head, id)
      check(who + ' chest', pose.points.chest, id)
      const r = pose.frames.head.r
      const face = toWorld({ x: -r[2]!, y: -r[5]!, z: -r[8]! }, { x: 0, y: 0, z: 0 }, actor.heading, 1)
      const head = pose.points.head
      const toLens = { x: camera.position.x - head.x, y: camera.position.y - head.y, z: camera.position.z - head.z }
      if (face.x * toLens.x + face.y * toLens.y + face.z * toLens.z <= 0) issues.add(`${who} faces away at ${t.toFixed(2)} s`)
      for (const tr of take?.tracks ?? []) {
        const held = tr.holds?.find((h) => h.by === id && h.from <= t && t < h.to)
        if (!held) continue
        const prop = entities.find((e) => e.entityId === tr.entityId)
        if (prop) check(tr.entityId, prop.position, tr.entityId)
        check(who + ' hand', held.hand === 'L' ? pose.points.handL : pose.points.handR, tr.entityId)
      }
    }
  }
  return [...issues]
}
