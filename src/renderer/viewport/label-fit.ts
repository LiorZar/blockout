// Fork addition (2026): name labels that stay small in a close view; see MODIFICATIONS.md.
import * as THREE from 'three'

/** The tallest a name label may stand in a frame (share of its height). Sized in the world, one filled a close-up and hid the face behind it. */
export const LABEL_SHARE = 0.055

const at = new THREE.Vector3()
const scale = new THREE.Vector3()

/** Scale a label for this camera: its own size in the world, smaller where that would fill more of the frame. */
export function fitLabel(label: THREE.Sprite, camera: THREE.PerspectiveCamera): void {
  const own = (label.userData.own ??= label.scale.clone()) as THREE.Vector3
  label.getWorldPosition(at)
  const parent = label.parent ? label.parent.getWorldScale(scale).y : 1
  const ahead = Math.max(0.05, at.applyMatrix4(camera.matrixWorldInverse).z * -1)
  const share = (own.y * parent) / (2 * ahead * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))
  label.scale.copy(own).multiplyScalar(Math.min(1, LABEL_SHARE / share))
}
