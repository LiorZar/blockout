// Fork addition (2026): the sun's shadow map fitted to the set and the action; see MODIFICATIONS.md.
/**
 * One shadow map covered a fixed 50 x 50 m square around the origin: 2.4 cm a
 * texel, so in a room sunlight leaked in a saw-tooth along the ceiling and the
 * edges of shadows stepped. The square is fitted here to the box the set and
 * the action take up, seen from the sun, never wider than before; a set wider
 * than that is covered round the action, wherever on it that is. A pure
 * function of the document (not of the frame), so shadows don't swim and
 * exports stay deterministic.
 */

import * as THREE from 'three'

export const SHADOW_MAP = 4096
/** Half the widest square covered (m), upstream's. */
const WIDEST = 25
/** Half the narrowest: a lone figure keeps a shadow a few metres long. */
const NARROWEST = 4
/** Room left round the box (m). */
const MARGIN = 1
/** A shadow starts this far off its caster (m), whatever the map's depth. */
const OFFSET = 0.012

/** Aim `sun` (its direction is `dir`, toward the sun) and its shadow camera at `stage` (everything) or, when that is too wide, at `action`. */
export function fitSun(sun: THREE.DirectionalLight, dir: THREE.Vector3, stage: THREE.Box3, action: THREE.Box3): void {
  const center = stage.isEmpty() ? new THREE.Vector3() : stage.getCenter(new THREE.Vector3())
  const size = stage.isEmpty() ? new THREE.Vector3() : stage.getSize(new THREE.Vector3())
  if (Math.max(size.x, size.z) > WIDEST * 2) {
    if (action.isEmpty()) center.set(0, 0, 0)
    else action.getCenter(center)
  }
  const toward = dir.clone().normalize()
  const view = new THREE.Matrix4().lookAt(toward, new THREE.Vector3(), new THREE.Object3D().up)
  const inverse = view.clone().invert()
  let half = NARROWEST
  let depth = NARROWEST
  for (let i = 0; i < 8; i++) {
    const corner = new THREE.Vector3(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size).applyMatrix4(inverse)
    half = Math.max(half, Math.abs(corner.x) + MARGIN, Math.abs(corner.y) + MARGIN)
    depth = Math.max(depth, Math.abs(corner.z) + MARGIN)
  }
  half = Math.min(half, WIDEST)
  const camera = sun.shadow.camera
  // Casters above the box (a crane shot's prop, a plane) still cast: the camera stands well back.
  const back = depth + 40
  sun.position.copy(center).addScaledVector(toward, back)
  sun.target.position.copy(center)
  camera.left = -half
  camera.right = half
  camera.top = half
  camera.bottom = -half
  camera.near = 0.5
  camera.far = back + depth + 10
  camera.updateProjectionMatrix()
  sun.shadow.bias = -OFFSET / (camera.far - camera.near)
  // A surface at a grazing angle is read a texel and a half off itself.
  sun.shadow.normalBias = (3 * half) / SHADOW_MAP
}
