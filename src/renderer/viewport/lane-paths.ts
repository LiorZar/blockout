// Fork addition (2026): each lane's path drawn as one dashed line; see MODIFICATIONS.md.
/**
 * The overlay's paths. A line per leg cost a draw call each (~1,400 in a busy
 * scene) and a new material, so a new shader program, on every edit. Here a
 * lane is one LineSegments that stays while its marks and colour do, and the
 * materials are kept per colour. Editor chrome: never in an export's passes;
 * the top-down diagram draws them.
 */

import * as THREE from 'three'

export interface LanePath {
  id: string
  /** What the lane's legs were made from: the same object, the same path. */
  marks: unknown
  color: string
  /** Each leg's points in order. */
  legs: { x: number; y: number; z: number }[][]
}

/** The paths float this far over the floor (m). */
const LIFT = 0.02

const materials = new Map<string, THREE.LineDashedMaterial>()

function material(color: string): THREE.LineDashedMaterial {
  let m = materials.get(color)
  if (!m) materials.set(color, (m = new THREE.LineDashedMaterial({ color, dashSize: 0.15, gapSize: 0.1, transparent: true, opacity: 0.8 })))
  return m
}

/** The legs as segments, the dash running on from one leg into the next. */
function geometry(legs: LanePath['legs']): THREE.BufferGeometry {
  const segments = legs.reduce((n, leg) => n + Math.max(0, leg.length - 1), 0)
  const position = new Float32Array(segments * 6)
  const distance = new Float32Array(segments * 2)
  let i = 0
  let along = 0
  for (const leg of legs) {
    for (let k = 1; k < leg.length; k++) {
      const a = leg[k - 1]!
      const b = leg[k]!
      position[i * 6] = a.x
      position[i * 6 + 1] = a.y + LIFT
      position[i * 6 + 2] = a.z
      position[i * 6 + 3] = b.x
      position[i * 6 + 4] = b.y + LIFT
      position[i * 6 + 5] = b.z
      distance[i * 2] = along
      along += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
      distance[i * 2 + 1] = along
      i++
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geo.setAttribute('lineDistance', new THREE.BufferAttribute(distance, 1))
  return geo
}

export class LanePaths {
  readonly group = new THREE.Group()
  private lines = new Map<string, { path: LanePath; line: THREE.LineSegments }>()

  constructor() {
    this.group.name = 'paths'
  }

  set(paths: LanePath[]): void {
    const wanted = new Map(paths.filter((p) => p.legs.some((leg) => leg.length > 1)).map((p) => [p.id, p]))
    for (const [id, was] of this.lines) {
      const next = wanted.get(id)
      if (next && next.marks === was.path.marks) {
        if (next.color !== was.path.color) was.line.material = material(next.color)
        was.path = next
        wanted.delete(id)
        continue
      }
      this.group.remove(was.line)
      was.line.geometry.dispose()
      this.lines.delete(id)
    }
    for (const path of wanted.values()) {
      const line = new THREE.LineSegments(geometry(path.legs), material(path.color))
      this.group.add(line)
      this.lines.set(path.id, { path, line })
    }
  }
}
