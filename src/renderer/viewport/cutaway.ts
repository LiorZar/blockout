// Fork addition (2026): looking into a closed room from outside; see MODIFICATIONS.md.
/**
 * An indoor set has a roof, so the editor's view of it from outside was a
 * closed box with the cast somewhere under it. While the point the view orbits
 * is under a roof, the set is cut open for that view alone, like a section
 * drawing: everything above a plane that passes just over the cast there and
 * slopes down toward the camera is left out, so the near walls drop to knee
 * height and the far ones stay whole. Only the set is cut, never the cast or
 * props placed by hand. The shot camera's views, the shadows and every export
 * see the whole room.
 */

import * as THREE from 'three'

/** The cut passes this far over the floor where the view is aimed (m): just over a standing head. */
const HEAD = 2.1
/** It drops this much per metre toward the camera, to no lower than KNEE. */
const SLOPE = 0.5
const KNEE = 0.6
/** A camera lower than this over the floor (m) is in the room, or looking at it from the side: nothing is cut. */
const OUTSIDE = 2.6
/** The aim has to move this far (m) before the roof is looked for again. */
const STEP = 0.25
const NOWHERE = 1e7

export class Cutaway {
  /** Keeps what is under either one: the slope, and the knee-high rest. */
  readonly planes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), NOWHERE), new THREE.Plane(new THREE.Vector3(0, -1, 0), NOWHERE)]
  private readonly up = new THREE.Raycaster()
  private looked = new THREE.Vector3(Infinity, 0, 0)
  private roofed = false
  private open = false

  /** Let a set piece be cut (its own materials; shadows are cast whole). */
  adopt(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.Material[]) {
        m.clippingPlanes = this.planes
        m.clipIntersection = true
        m.clipShadows = false
      }
    })
  }

  /** The set changed: look for the roof again. */
  forget(): void {
    this.looked.set(Infinity, 0, 0)
  }

  /** Aim the cut for a view from `camera` round `aim`, over these set pieces. */
  aim(camera: THREE.Vector3, aim: THREE.Vector3, set: THREE.Object3D[]): void {
    if (this.looked.distanceTo(aim) > STEP) {
      this.looked.copy(aim)
      this.up.set(new THREE.Vector3(aim.x, 0.3, aim.z), new THREE.Vector3(0, 1, 0))
      // A floor's underside or a table over the aim is no roof.
      this.roofed = this.up.intersectObjects(set, true).some((h) => h.point.y > HEAD)
    }
    this.open = this.roofed && camera.y > OUTSIDE
    if (!this.open) return this.close()
    const toward = new THREE.Vector3(camera.x - aim.x, 0, camera.z - aim.z)
    if (toward.lengthSq() < 1e-6) toward.set(0, 0, 0)
    else toward.normalize()
    const [slope, knee] = this.planes as [THREE.Plane, THREE.Plane]
    slope.normal.set(-SLOPE * toward.x, -1, -SLOPE * toward.z).normalize()
    slope.constant = -slope.normal.dot(new THREE.Vector3(aim.x, HEAD, aim.z))
    knee.constant = KNEE
  }

  /** Show the set whole (the planes stay, out of reach, so no shader changes). */
  close(): void {
    this.open = false
    for (const p of this.planes) {
      p.normal.set(0, -1, 0)
      p.constant = NOWHERE
    }
  }

  /** Put back planes that `close` moved away. */
  restore(planes: THREE.Plane[]): void {
    planes.forEach((p, i) => this.planes[i]!.copy(p))
    this.open = planes.some((p) => p.constant < NOWHERE)
  }

  /** Whether a point of the set is cut from the view: a click goes through it. */
  hides(point: THREE.Vector3): boolean {
    return this.open && this.planes.every((p) => p.distanceToPoint(point) < 0)
  }
}
