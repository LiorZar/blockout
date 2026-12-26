// Fork addition (2026): project-bundled cast characters & held props (doc.cast + scoped loading + anti-grey-fallback guard); see MODIFICATIONS.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { assetSpec } from '@engine/assets'
import { formatMissingCastError, missingCast, referencedCastAssets } from '@engine/cast'
import { clearMocapClips, mocapClip, registerMocapClip } from '@engine/mocap/clip'
import { clearMocapBodies, clearProjectMocapBodies, mocapRig, registerMocapBody } from '@engine/mocap/registry'
import { createEntity, createProject, parseProject, serializeProject, validateProject } from '@engine/schema'
import { buildCustomWeaponSpec, clearCustomWeapons, clearProjectCustomWeapons, registerCustomWeapon, weaponSpec } from '@engine/weapons'
import { clearProjectCast, mocapTemplate, registerCustomProp, registerMocapTemplate } from '@renderer/mocap/library'
import { clearCustomPropTemplates, isWeaponModel } from '@renderer/viewport/weapon-builders'
import { syntheticClip } from './mocap-clip-fixture'
import { fixtureCharacter } from './mocap-three-fixture'
import { extractMocap, fileUnit } from '@renderer/mocap/extract'

afterEach(() => {
  clearProjectCast()
  clearMocapClips()
  clearMocapBodies()
  clearCustomWeapons()
  clearCustomPropTemplates()
})

describe('project-bundled cast (doc.cast)', () => {
  it('round-trips doc.cast through parseProject and serializeProject with normalized portable paths', () => {
    const doc = createProject('Scene 5')
    doc.cast = {
      characters: [
        { key: 'agatha', name: 'Agatha', body: 'female', file: 'cast\\agatha_mixamo.glb', height: 1.75, textured: true }
      ],
      props: [
        {
          key: 'wooden_sword',
          name: 'Wooden Practice Sword',
          file: 'cast\\wooden-sword.glb',
          kind: 'sword',
          hand: 'R',
          grip: [0, 0.11, 0],
          tip: [0, 0.96, 0],
          height: 0.96,
          mass: 1.0
        }
      ]
    }
    const { doc: parsed, issues } = parseProject(JSON.stringify(doc))
    expect(issues).toEqual([])
    expect(parsed?.cast?.characters?.[0]?.file).toBe('cast/agatha_mixamo.glb')
    expect(parsed?.cast?.props?.[0]?.file).toBe('cast/wooden-sword.glb')

    const serialized = serializeProject(parsed!)
    const { doc: reparsed } = parseProject(serialized)
    expect(reparsed?.cast).toEqual(parsed?.cast)
  })

  it('rejects escaping or absolute cast file paths and leaves legacy projects without cast untouched', () => {
    const legacy = createProject('Legacy')
    const { doc: parsedLegacy, issues: legacyIssues } = parseProject(JSON.stringify(legacy))
    expect(legacyIssues).toEqual([])
    expect(parsedLegacy?.cast).toBeUndefined()
    expect(JSON.parse(serializeProject(parsedLegacy!))).not.toHaveProperty('cast')

    const bad = createProject('Bad Cast')
    bad.cast = {
      characters: [{ key: 'agatha', name: 'Agatha', body: 'female', file: '../outside.glb' }],
      props: [{ key: 'sword', name: 'Sword', file: 'C:\\temp\\sword.glb', kind: 'sword', grip: [0, 0.1, 0], tip: [0, 1, 0] }]
    }
    const badIssues = validateProject(bad)
    expect(badIssues.some((i) => i.path === 'cast.characters[0].file')).toBe(true)
    expect(badIssues.some((i) => i.path === 'cast.props[0].file')).toBe(true)
  })

  it('gives project-scoped characters and props precedence over global entries and restores globals on clear', () => {
    const char = fixtureCharacter(1)
    const src = extractMocap(char, fileUnit(char))
    const id = 'person.mocap.agatha'

    registerMocapBody(id, src, { name: 'Global Agatha', body: 'female', height: 1.65, textured: true }, 'global')
    expect(mocapRig(id)?.dims.H).toBeCloseTo(1.65, 5)
    expect(assetSpec(id).name).toBe('Global Agatha')

    registerMocapBody(id, src, { name: 'Project Agatha', body: 'female', height: 1.75, textured: true }, 'project')
    expect(mocapRig(id)?.dims.H).toBeCloseTo(1.75, 5)
    expect(assetSpec(id).name).toBe('Project Agatha')

    clearProjectMocapBodies()
    expect(mocapRig(id)?.dims.H).toBeCloseTo(1.65, 5)
    expect(assetSpec(id).name).toBe('Global Agatha')

    const propId = 'prop.custom.wooden_sword'
    const globalSpec = buildCustomWeaponSpec({ assetId: propId, kind: 'sword', grip: { x: 0, y: 0.1, z: 0 }, tip: { x: 0, y: 0.9, z: 0 }, mass: 0.9 })
    const projectSpec = buildCustomWeaponSpec({ assetId: propId, kind: 'sword', grip: { x: 0, y: 0.11, z: 0 }, tip: { x: 0, y: 0.96, z: 0 }, mass: 1.2 })
    registerCustomWeapon(globalSpec, { name: 'Global Sword', height: 0.9 }, 'global')
    expect(weaponSpec(propId)?.mass).toBe(0.9)
    expect(assetSpec(propId).name).toBe('Global Sword')

    registerCustomWeapon(projectSpec, { name: 'Project Sword', height: 0.96 }, 'project')
    expect(weaponSpec(propId)?.mass).toBe(1.2)
    expect(assetSpec(propId).name).toBe('Project Sword')

    clearProjectCustomWeapons()
    expect(weaponSpec(propId)?.mass).toBe(0.9)
    expect(assetSpec(propId).name).toBe('Global Sword')
  })

  it('clearProjectCast drops only project templates while keeping global bots and sampled clips cached', () => {
    registerMocapTemplate('person.mocapMale', fixtureCharacter(1), 'Y Bot', undefined, 'global')
    registerMocapClip('walk', syntheticClip('person.mocapMale', [{}, {}], { inPlace: true, loop: true }))

    registerMocapTemplate(
      'person.mocap.agatha',
      fixtureCharacter(0.95),
      'Project Agatha',
      { name: 'Project Agatha', body: 'female', height: 1.75, textured: true },
      'project'
    )
    const propGroup = new THREE.Group()
    propGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.96, 0.04), new THREE.MeshStandardMaterial()))
    registerCustomProp(
      { key: 'wooden_sword', name: 'Wooden Sword', file: 'cast/wooden-sword.glb', kind: 'sword', grip: [0, 0.11, 0], tip: [0, 0.96, 0], height: 0.96 },
      propGroup,
      'project'
    )

    expect(mocapTemplate('person.mocap.agatha')).toBeDefined()
    expect(isWeaponModel('prop.custom.wooden_sword')).toBe(true)

    clearProjectCast()
    expect(mocapTemplate('person.mocap.agatha')).toBeUndefined()
    expect(isWeaponModel('prop.custom.wooden_sword')).toBe(false)
    expect(mocapTemplate('person.mocapMale')).toBeDefined()
    expect(mocapClip('walk')).toBeDefined()
  })

  it('detects missing custom cast models and skips built-in mocapMale/Female and hidden entities', () => {
    const doc = createProject('Missing Guard')
    doc.cast = {
      characters: [{ key: 'agatha', name: 'Agatha', body: 'female', file: 'cast/agatha_mixamo.glb', height: 1.75, textured: true }],
      props: [{ key: 'wooden_sword', name: 'Wooden Sword', file: 'cast/wooden-sword.glb', kind: 'sword', grip: [0, 0.11, 0], tip: [0, 0.96, 0] }]
    }
    const scene = doc.scenes[0]!
    const agatha = createEntity('person.mocap.agatha', 'Agatha', { x: 0, y: 0, z: 0 })
    const sword = createEntity('prop.custom.wooden_sword', 'Sword', { x: 1, y: 0, z: 0 })
    const baseBot = createEntity('person.mocapMale', 'Y Bot', { x: 2, y: 0, z: 0 })
    const hidden = createEntity('person.mocap.hidden_extra', 'Hidden', { x: 3, y: 0, z: 0 })
    hidden.excludeFromExport = true
    scene.entities.push(agatha, sword, baseBot, hidden)

    const refs = referencedCastAssets(doc)
    expect(refs.characters).toEqual(['person.mocap.agatha', 'person.mocap.hidden_extra'])
    expect(refs.props).toEqual(['prop.custom.wooden_sword'])

    const before = missingCast(scene, doc)
    expect(before).toEqual([
      { assetId: 'person.mocap.agatha', kind: 'character', entityIds: [agatha.id], expectedFile: 'cast/agatha_mixamo.glb' },
      { assetId: 'prop.custom.wooden_sword', kind: 'prop', entityIds: [sword.id], expectedFile: 'cast/wooden-sword.glb' }
    ])
    const msg = formatMissingCastError(before)
    expect(msg).toContain('person.mocap.agatha (expected cast/agatha_mixamo.glb)')
    expect(msg).toContain('prop.custom.wooden_sword (expected cast/wooden-sword.glb)')

    // Once registered in project scope, missingCast is empty.
    const char = fixtureCharacter(1)
    registerMocapBody('person.mocap.agatha', extractMocap(char, fileUnit(char)), { name: 'Agatha', body: 'female', height: 1.75, textured: true }, 'project')
    registerCustomWeapon(
      buildCustomWeaponSpec({ assetId: 'prop.custom.wooden_sword', kind: 'sword', grip: { x: 0, y: 0.11, z: 0 }, tip: { x: 0, y: 0.96, z: 0 } }),
      { name: 'Wooden Sword', height: 0.96 },
      'project'
    )
    expect(missingCast(scene, doc)).toEqual([])
  })
})
