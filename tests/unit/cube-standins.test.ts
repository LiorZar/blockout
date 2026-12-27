// Fork addition (2026): unit tests for Cube Stand-Ins engine mapping, prompt Reference Key, Three.js box geometry, and schema round-trip; see MODIFICATIONS.md.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  CUBE_PALETTE,
  buildCubeMap,
  buildCubeMapDocument,
  formatCubeMapPrompt,
  isCubeStandInEntity,
  resolveCubeColor
} from '@engine/cube-standins'
import { getProfile } from '@engine/profiles'
import { generatePrompt } from '@engine/prompt'
import { createActorMark, createEntity, createProject, parseProject, serializeProject } from '@engine/schema'
import { buildCubeStandIn, disposeCubeStandIn } from '@renderer/viewport/cube-standin'
import { blockingMissingCast } from '@renderer/export/exporter'

describe('Cube Stand-Ins mode', () => {
  it('assigns unique high-contrast colours, honours overrides, and supports non-person opt-in', () => {
    const doc = createProject('Cube Guide')
    const sc = doc.scenes[0]!
    const agatha = createEntity('person.mannequinFemale', 'Agatha', { x: 0, y: 0, z: 0 })
    const rock = createEntity('person.mannequinMale', 'Rock', { x: 2, y: 0, z: 0 })
    rock.cubeColor = 'red'
    const hawk = createEntity('custom.hawk', 'Hawk', { x: -1, y: 1, z: 0 })
    hawk.cubeStandIn = true
    hawk.cubeColor = '#FF7000'
    const wall = createEntity('set.wall', 'Wall', { x: 0, y: 0, z: -5 })
    const sword = createEntity('weapon.sword', 'Sword', { x: 0, y: 0, z: 0 })
    sword.heldBy = { entityId: rock.id, hand: 'R' }
    sc.entities.push(agatha, rock, hawk, wall, sword)

    expect(isCubeStandInEntity(agatha)).toBe(true)
    expect(isCubeStandInEntity(hawk)).toBe(true)
    expect(isCubeStandInEntity(wall)).toBe(false)
    expect(isCubeStandInEntity(sword)).toBe(false)

    const bounds = new Map([[hawk.id, { w: 0.518, h: 0.7949, d: 0.404 }]])
    const map = buildCubeMap(sc, bounds)
    expect(map.length).toBe(3)
    expect(map.map((m) => m.name)).toEqual(['Agatha', 'Rock', 'Hawk'])
    expect(map[0]!.colour).toBe('blue')
    expect(map[0]!.hex).toBe('#1976FF')
    expect(map[1]!.colour).toBe('red')
    expect(map[1]!.hex).toBe('#EF303A')
    expect(map[2]!.colour).toBe('orange')
    expect(map[2]!.hex).toBe('#FF7000')
    expect(map[2]!.dimensions).toEqual([0.518, 0.7949, 0.404])
    // All colours distinct
    expect(new Set(map.map((m) => m.hex)).size).toBe(3)
    expect(CUBE_PALETTE.length).toBeGreaterThanOrEqual(8)
    expect(resolveCubeColor('turquoise')?.hex).toBe('#00D1BC')
    expect(resolveCubeColor('not-a-color')).toBeNull()
  })

  it('writes colour-to-character Reference Key into prompt.txt and cube_map.json document', () => {
    const doc = createProject('Cube Prompt')
    const sc = doc.scenes[0]!
    sc.cubeStandIns = true
    const agatha = createEntity('person.mannequinFemale', 'Agatha', { x: 0, y: 0, z: 0 })
    const akila = createEntity('person.mannequinMale', 'Akila', { x: 3, y: 0, z: 0 })
    sc.entities.push(agatha, akila)

    const cubeDoc = buildCubeMapDocument(sc, sc.shots[0]!)
    expect(cubeDoc.version).toBe(1)
    expect(cubeDoc.facingMark).toContain('-Z')
    expect(cubeDoc.characters.length).toBe(2)

    const refKey = formatCubeMapPrompt(cubeDoc.characters)
    expect(refKey).toContain('pale top-front edge')
    expect(refKey).toContain('Blue (#1976FF) = Agatha')
    expect(refKey).toContain('Orange (#FF7000) = Akila')

    const prompt = generatePrompt(sc, sc.shots[0]!, getProfile('minimax-h3-max'))
    expect(prompt).toContain('Blue (#1976FF) = Agatha')
    expect(prompt).toContain('Orange (#FF7000) = Akila')
  })

  it('builds a sharp-edged flat-coloured box grounded at y=0..h with pale top-front facing edge', () => {
    const group = buildCubeStandIn(0.52, 1.75, 0.33, '#1976FF')
    expect(group.children.length).toBe(2)
    const body = group.getObjectByName('cube_body') as THREE.Mesh
    const edge = group.getObjectByName('cube_facing_edge') as THREE.Mesh
    expect(body).toBeInstanceOf(THREE.Mesh)
    expect(edge).toBeInstanceOf(THREE.Mesh)
    expect(body.castShadow).toBe(true)
    expect(body.receiveShadow).toBe(false)
    expect(edge.castShadow).toBe(true)

    const bb = new THREE.Box3().setFromObject(group)
    expect(bb.min.y).toBeCloseTo(0, 5)
    expect(bb.max.y).toBeCloseTo(1.75, 5)
    expect(bb.max.x - bb.min.x).toBeCloseTo(0.52, 5)
    expect(bb.max.z - bb.min.z).toBeCloseTo(0.33, 5)

    // Facing edge sits strictly along the top-front (-Z) border
    const edgeBb = new THREE.Box3().setFromObject(edge)
    expect(edgeBb.max.y).toBeCloseTo(1.75, 5)
    expect(edgeBb.min.y).toBeCloseTo(1.75 - 0.016, 4)
    expect(edgeBb.min.z).toBeCloseTo(-0.33 / 2, 5)

    // Edge emissive is brighter (mixed toward white) than body emissive
    const bodyMat = body.material as THREE.MeshStandardMaterial
    const edgeMat = edge.material as THREE.MeshStandardMaterial
    expect(edgeMat.emissive.r + edgeMat.emissive.g + edgeMat.emissive.b).toBeGreaterThan(
      bodyMat.emissive.r + bodyMat.emissive.g + bodyMat.emissive.b
    )

    disposeCubeStandIn(group)
  })

  it('round-trips scene.cubeStandIns and entity cube overrides through schema parse/serialize', () => {
    const doc = createProject('Schema Cubes')
    const sc = doc.scenes[0]!
    sc.cubeStandIns = true
    const hawk = createEntity('custom.hawk', 'Hawk', { x: 0, y: 0, z: 0 })
    hawk.cubeStandIn = true
    hawk.cubeColor = '#FF7000'
    sc.entities.push(hawk)

    const { doc: parsed, issues } = parseProject(serializeProject(doc))
    expect(issues).toEqual([])
    expect(parsed?.scenes[0]?.cubeStandIns).toBe(true)
    expect(parsed?.scenes[0]?.entities[0]?.cubeStandIn).toBe(true)
    expect(parsed?.scenes[0]?.entities[0]?.cubeColor).toBe('#FF7000')
  })

  it('allows cube stand-in exports without global Mixamo clips while still flagging broken bundled cast clips', () => {
    const doc = createProject('Cube Guard')
    const sc = doc.scenes[0]!
    const agatha = createEntity('person.mocap.missing_agatha', 'Agatha', { x: 0, y: 0, z: 0 })
    sc.entities.push(agatha)
    const m0 = createActorMark({ x: 0, y: 0, z: 0 }, 0, 'stand')
    m0.clip = { id: 'walkFemale', at: 0 }
    const m1 = createActorMark({ x: 1, y: 0, z: 0 }, 1, 'stand')
    m1.clip = { id: 'bundled_custom_take', at: 0 }
    sc.blocking[0]!.tracks.push({ entityId: agatha.id, marks: [m0, m1] })

    // Without doc.cast.clips entry: normal export blocks, cube export ignores missing character + stock/unbundled clips.
    expect(blockingMissingCast(sc, doc, false).length).toBeGreaterThan(0)
    expect(blockingMissingCast(sc, doc, true)).toEqual([])

    // With explicit doc.cast.clips entry whose clip isn't loaded: cube export still flags the broken bundled clip.
    doc.cast = {
      clips: [{ key: 'bundled_custom_take', file: 'cast/bundled_custom_take.fbx', fps: 24 }]
    }
    expect(blockingMissingCast(sc, doc, true).map((m) => m.assetId)).toEqual(['bundled_custom_take'])
  })
})
