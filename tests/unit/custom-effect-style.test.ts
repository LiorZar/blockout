// Fork addition (2026): unlit / glowing / additive / no-shadow styling for custom.* effect GLBs; see MODIFICATIONS.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createEntity, createProject, parseProject, serializeProject } from '@engine/schema'
import { applyCustomStyle, disposeCustomStyle, isEffectEntity } from '@renderer/viewport/custom-style'

function makeCustomGroup(): {
  root: THREE.Group
  opaqueMesh: THREE.Mesh
  translucentMesh: THREE.Mesh
  emissiveOnlyMesh: THREE.Mesh
  nativeUnlitMesh: THREE.Mesh
} {
  const root = new THREE.Group()
  const opaqueMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x80f4ff, emissive: 0x36ceff, roughness: 0.4 })
  )
  const translucentMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x54b4f6, emissive: 0x184f85, transparent: true, opacity: 0.25 })
  )
  const emissiveOnlyMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 1),
    new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x40c8ff, emissiveIntensity: 1.0 })
  )
  const nativeUnlitMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  )
  root.add(opaqueMesh, translucentMesh, emissiveOnlyMesh, nativeUnlitMesh)
  return { root, opaqueMesh, translucentMesh, emissiveOnlyMesh, nativeUnlitMesh }
}

describe('custom.* effect styling (unlit / glow / additive / noShadow)', () => {
  it('keeps opaque PBR meshes lit with shadows, but stops forcing castShadow on translucent or native-unlit glTF meshes', () => {
    const { root, opaqueMesh, translucentMesh, nativeUnlitMesh } = makeCustomGroup()
    applyCustomStyle(root, {})

    expect(opaqueMesh.material).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(opaqueMesh.castShadow).toBe(true)
    expect(opaqueMesh.receiveShadow).toBe(true)

    // alphaMode: BLEND translucent mesh must not cast a solid black shadow even with no flags.
    expect(translucentMesh.material).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(translucentMesh.castShadow).toBe(false)
    expect(translucentMesh.receiveShadow).toBe(true)

    // KHR_materials_unlit (MeshBasicMaterial) never casts or receives shadows.
    expect(nativeUnlitMesh.material).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(nativeUnlitMesh.castShadow).toBe(false)
    expect(nativeUnlitMesh.receiveShadow).toBe(false)

    disposeCustomStyle(root)
  })

  it('noShadow disables castShadow and receiveShadow while preserving lit PBR shading', () => {
    const { root, opaqueMesh } = makeCustomGroup()
    applyCustomStyle(root, { noShadow: true })
    expect(isEffectEntity({ noShadow: true })).toBe(false)
    expect(opaqueMesh.material).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(opaqueMesh.castShadow).toBe(false)
    expect(opaqueMesh.receiveShadow).toBe(false)
    disposeCustomStyle(root)
  })

  it('unlit and glow convert custom meshes to self-lit MeshBasicMaterial with no shadow and preserve translucent alpha/depthWrite', () => {
    const { root, opaqueMesh, translucentMesh, emissiveOnlyMesh } = makeCustomGroup()
    const origOpaque = opaqueMesh.material
    applyCustomStyle(root, { unlit: true, glow: 2.0 })

    expect(isEffectEntity({ unlit: true, glow: 2.0 })).toBe(true)
    expect(opaqueMesh.material).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(opaqueMesh.castShadow).toBe(false)
    expect(opaqueMesh.receiveShadow).toBe(false)
    const opaqueBasic = opaqueMesh.material as THREE.MeshBasicMaterial
    expect(opaqueBasic.color.b).toBeGreaterThan(1.5) // HDR boost for luminous core

    // Black baseColor with bright emissive picks up emissive channels.
    const emBasic = emissiveOnlyMesh.material as THREE.MeshBasicMaterial
    expect(emBasic).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(emBasic.color.b).toBeGreaterThan(1.5)

    // Translucent mesh keeps opacity, stays transparent, disables depthWrite to avoid self-occlusion.
    const transBasic = translucentMesh.material as THREE.MeshBasicMaterial
    expect(transBasic).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(transBasic.transparent).toBe(true)
    expect(transBasic.opacity).toBeCloseTo(0.25, 5)
    expect(transBasic.depthWrite).toBe(false)

    // Toggling off restores the exact original PBR material and shadow flags cleanly.
    applyCustomStyle(root, {})
    expect(opaqueMesh.material).toBe(origOpaque)
    expect(opaqueMesh.castShadow).toBe(true)
    expect(opaqueMesh.receiveShadow).toBe(true)

    disposeCustomStyle(root)
  })

  it('additive implies unlit + noShadow + AdditiveBlending + depthWrite false', () => {
    const { root, opaqueMesh } = makeCustomGroup()
    applyCustomStyle(root, { additive: true, glow: 1.8 })
    expect(isEffectEntity({ additive: true })).toBe(true)
    const mat = opaqueMesh.material as THREE.MeshBasicMaterial
    expect(mat).toBeInstanceOf(THREE.MeshBasicMaterial)
    expect(mat.blending).toBe(THREE.AdditiveBlending)
    expect(mat.transparent).toBe(true)
    expect(mat.depthWrite).toBe(false)
    expect(opaqueMesh.castShadow).toBe(false)
    expect(opaqueMesh.receiveShadow).toBe(false)
    disposeCustomStyle(root)
  })

  it('round-trips and sanitizes unlit/noShadow/glow/additive in project.json without polluting legacy entities', () => {
    const doc = createProject('FX Test')
    const bolt = createEntity('custom.link0', 'Lightning Bolt', { x: 0, y: 1, z: 0 })
    bolt.sourceFile = 'assets/link0.glb'
    bolt.unlit = true
    bolt.glow = 2.2
    bolt.additive = true
    const bubble = createEntity('custom.field5', 'Gravity Bubble', { x: 2, y: 0, z: 0 })
    bubble.sourceFile = 'assets/field5.glb'
    bubble.unlit = true
    bubble.noShadow = true
    bubble.glow = 50 // clamped to 10
    const bad = createEntity('custom.plain', 'Plain Prop', { x: -2, y: 0, z: 0 })
    bad.sourceFile = 'assets/plain.glb'
    ;(bad as unknown as Record<string, unknown>).unlit = false
    ;(bad as unknown as Record<string, unknown>).glow = -3
    doc.scenes[0]!.entities.push(bolt, bubble, bad)

    const { doc: parsed, issues } = parseProject(serializeProject(doc))
    expect(issues).toEqual([])
    const ents = parsed!.scenes[0]!.entities
    expect(ents[0]).toMatchObject({ unlit: true, glow: 2.2, additive: true })
    expect(ents[1]).toMatchObject({ unlit: true, noShadow: true, glow: 10 })
    expect(ents[2]).not.toHaveProperty('unlit')
    expect(ents[2]).not.toHaveProperty('noShadow')
    expect(ents[2]).not.toHaveProperty('glow')
    expect(ents[2]).not.toHaveProperty('additive')
  })
})
