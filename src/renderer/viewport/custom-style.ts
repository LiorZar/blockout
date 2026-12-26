/**
 * Custom model effect appearance (`unlit`, `noShadow`, `glow`, `additive`) for
 * `custom.*` GLB entities (fork addition; see MODIFICATIONS.md).
 *
 * Allows VFX meshes (lightning bolts, rim glows, force fields/bubbles) to draw
 * unlit/self-luminous with no cast or received shadows, while keeping opaque
 * set/prop GLBs unchanged. Also avoids forcing hard black shadows onto glTF
 * materials that are already `KHR_materials_unlit` (`MeshBasicMaterial`) or
 * `alphaMode: "BLEND"` translucent (`transparent && opacity < 0.95`).
 */

import * as THREE from 'three'
import type { Entity } from '@engine/types'

export type CustomEffectFlags = Pick<Entity, 'unlit' | 'noShadow' | 'glow' | 'additive'>

const ORIG_MAT_KEY = '__origCustomMaterial'
const DERIVED_MAT_KEY = '__derivedCustomStyle'

/** True when an entity requests unlit/glowing/additive effect rendering. */
export function isEffectEntity(e: CustomEffectFlags): boolean {
  return e.unlit === true || e.additive === true || (typeof e.glow === 'number' && Number.isFinite(e.glow) && e.glow > 0)
}

function isDerived(mat: THREE.Material): boolean {
  return (mat.userData as Record<string, unknown>)[DERIVED_MAT_KEY] === true
}

function disposeDerivedMaterials(mat: THREE.Material | THREE.Material[]): void {
  const list = Array.isArray(mat) ? mat : [mat]
  for (const m of list) if (m && isDerived(m)) m.dispose()
}

function makeUnlitMaterial(orig: THREE.Material, glow: number, additive: boolean): THREE.MeshBasicMaterial {
  const src = orig as THREE.MeshStandardMaterial
  const color = new THREE.Color(1, 1, 1)
  const hasColor = 'color' in src && src.color instanceof THREE.Color
  const hasEmissive = 'emissive' in src && src.emissive instanceof THREE.Color
  if (hasColor && hasEmissive) {
    const ei = typeof src.emissiveIntensity === 'number' && Number.isFinite(src.emissiveIntensity) ? src.emissiveIntensity : 1
    color.setRGB(
      Math.max(src.color.r, src.emissive.r * ei),
      Math.max(src.color.g, src.emissive.g * ei),
      Math.max(src.color.b, src.emissive.b * ei)
    )
  } else if (hasColor) {
    color.copy(src.color)
  } else if (hasEmissive) {
    const ei = typeof src.emissiveIntensity === 'number' && Number.isFinite(src.emissiveIntensity) ? src.emissiveIntensity : 1
    color.copy(src.emissive).multiplyScalar(ei)
  }
  if (glow !== 1) color.multiplyScalar(glow)

  const opacity = typeof orig.opacity === 'number' ? orig.opacity : 1
  const transparent = additive || orig.transparent || opacity < 1
  const map = ('map' in src && src.map) || ('emissiveMap' in src && src.emissiveMap) || null
  const alphaMap = 'alphaMap' in src && src.alphaMap ? src.alphaMap : null

  const basic = new THREE.MeshBasicMaterial({
    color,
    map,
    alphaMap,
    alphaTest: orig.alphaTest,
    opacity,
    transparent,
    side: orig.side,
    vertexColors: orig.vertexColors,
    depthWrite: transparent ? false : orig.depthWrite,
    blending: additive ? THREE.AdditiveBlending : orig.blending,
    toneMapped: true
  })
  ;(basic.userData as Record<string, unknown>)[DERIVED_MAT_KEY] = true
  return basic
}

/**
 * Apply shadow and unlit/glow/additive material styling to a loaded `custom.*`
 * glTF root. Safe to call repeatedly as entity flags change: stashes each
 * mesh's original GLB material(s) so toggling flags off restores them cleanly.
 */
export function applyCustomStyle(root: THREE.Object3D, entity: CustomEffectFlags): void {
  const wantUnlit = isEffectEntity(entity)
  const wantAdditive = entity.additive === true
  const glow = typeof entity.glow === 'number' && Number.isFinite(entity.glow) && entity.glow > 0 ? entity.glow : 1
  const wantNoShadow = entity.noShadow === true || wantUnlit

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const ud = o.userData as Record<string, unknown>
    if (!(ORIG_MAT_KEY in ud)) ud[ORIG_MAT_KEY] = o.material
    const origMat = ud[ORIG_MAT_KEY] as THREE.Material | THREE.Material[]

    // Clean up any previously synthesized unlit material before swapping.
    if (o.material !== origMat) disposeDerivedMaterials(o.material)

    if (wantUnlit) {
      o.material = Array.isArray(origMat)
        ? origMat.map((m) => makeUnlitMaterial(m, glow, wantAdditive))
        : makeUnlitMaterial(origMat, glow, wantAdditive)
    } else {
      o.material = origMat
    }

    const origList = Array.isArray(origMat) ? origMat : [origMat]
    const nativeUnlit = origList.length > 0 && origList.every((m) => m instanceof THREE.MeshBasicMaterial)
    const translucent = origList.length > 0 && origList.every((m) => m.transparent && m.opacity < 0.95)
    o.castShadow = !wantNoShadow && !nativeUnlit && !translucent
    o.receiveShadow = !wantNoShadow && !nativeUnlit
  })
}

/** Dispose any stashed original materials not currently assigned on `mesh.material`. */
export function disposeCustomStyle(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const ud = o.userData as Record<string, unknown>
    const origMat = ud[ORIG_MAT_KEY] as THREE.Material | THREE.Material[] | undefined
    if (origMat && origMat !== o.material) {
      const list = Array.isArray(origMat) ? origMat : [origMat]
      for (const m of list) m.dispose()
    }
    delete ud[ORIG_MAT_KEY]
  })
}
