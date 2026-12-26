// Fork addition (2026): custom textured Mixamo characters in the local mocap library; see MODIFICATIONS.md.
import * as THREE from 'three'
import { afterAll, describe, expect, it } from 'vitest'
import { allAssets, assetSpec } from '@engine/assets'
import { clearMocapClips, registerMocapClip } from '@engine/mocap/clip'
import { gaitClipId } from '@engine/mocap/gait-clips'
import { clearMocapBodies, isMocapAsset, mocapRig, mocapStandIn } from '@engine/mocap/registry'
import { animatePerson } from '@engine/person-gait'
import { createEntity, createProject, parseProject } from '@engine/schema'
import { personDims } from '@engine/skeleton'
import { allWeaponSpecs, clearCustomWeapons, handFrame, heldPointLocal, holdJoints, shieldCarryWeight, weaponRotation, weaponSpec } from '@engine/weapons'
import { weaponPieces } from '@engine/weapon-shape'
import { buildMocapPerson } from '@renderer/mocap/body'
import { assetListed, registerCustomProp, registerMocapTemplate } from '@renderer/mocap/library'
import { buildWeapon, clearCustomPropTemplates, isWeaponModel } from '@renderer/viewport/weapon-builders'
import { parseMocapManifest } from '../../src/shared/mocap-library'
import { syntheticClip } from './mocap-clip-fixture'
import { fixtureCharacter } from './mocap-three-fixture'

afterAll(() => {
  clearMocapClips()
  clearMocapBodies()
  clearCustomWeapons()
  clearCustomPropTemplates()
})

describe('custom textured mocap characters', () => {
  it('parses optional assetId, height and textured flags from manifest.json', () => {
    const m = parseMocapManifest({
      version: 1,
      characters: [
        { key: 'yBot', name: 'Y Bot', body: 'male', file: 'characters/y-bot.fbx' },
        {
          key: 'agatha',
          name: 'Agatha (Practice Braid)',
          body: 'female',
          file: 'characters/agatha.glb',
          height: 1.75,
          textured: true
        },
        {
          key: 'agathaFlat',
          name: 'Agatha (Blender)',
          body: 'female',
          file: 'characters/agatha-flat.glb',
          height: 1.75,
          textured: false
        }
      ],
      clips: []
    })
    expect(m?.characters).toHaveLength(3)
    expect(m?.characters[1]).toEqual({
      key: 'agatha',
      name: 'Agatha (Practice Braid)',
      body: 'female',
      file: 'characters/agatha.glb',
      height: 1.75,
      textured: true
    })
    expect(m?.characters[2]?.textured).toBe(false)
  })

  it('clamps and clones PBR materials on non-skinned bone-parented meshes too', () => {
    const id = 'person.mocap.rigidTest'
    const char = fixtureCharacter(1)
    const prop = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshStandardMaterial({ color: 0xaa763e, metalness: 0.9, roughness: 0.1 })
    )
    prop.name = 'RigidAccessory'
    char.add(prop)
    registerMocapTemplate(id, char, 'Rigid Test', { name: 'Rigid Test', body: 'female', height: 1.7, textured: true })
    const built = buildMocapPerson(id, undefined, animatePerson)!
    const cloned = built.group.getObjectByName('RigidAccessory') as THREE.Mesh
    expect(cloned).toBeDefined()
    expect(cloned.castShadow).toBe(true)
    const mat = cloned.material as THREE.MeshStandardMaterial
    expect(mat.color.getHex()).toBe(0xaa763e)
    expect(mat.metalness).toBeLessThanOrEqual(0.25)
    expect(mat.roughness).toBeGreaterThanOrEqual(0.45)
  })

  it('registers a custom character with its height, female gait and preserved textured materials', () => {
    const id = 'person.mocap.agatha'
    expect(isMocapAsset(id)).toBe(true)
    expect(assetListed(id)).toBe(false)
    expect(mocapStandIn(id)).toBe('person.mannequinMale')

    const char = fixtureCharacter(0.95)
    char.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh
      if (!mesh.isSkinnedMesh) return
      mesh.material = new THREE.MeshStandardMaterial({ color: 0x6b3f24, metalness: 0.9, roughness: 0.2 })
    })
    registerMocapTemplate('person.mocapMale', fixtureCharacter(), 'Y Bot')
    registerMocapTemplate(id, char, 'Agatha (Practice Braid)', {
      name: 'Agatha (Practice Braid)',
      body: 'female',
      height: 1.75,
      textured: true
    })

    expect(assetListed(id)).toBe(true)
    expect(mocapRig(id)?.dims.H).toBeCloseTo(1.75, 6)
    expect(assetSpec(id).name).toBe('Agatha (Practice Braid)')
    expect(assetSpec(id).height).toBe(1.75)
    expect(assetSpec(id).category).toBe('people')
    expect(allAssets().some((a) => a.id === id)).toBe(true)

    registerMocapClip('walk', syntheticClip('person.mocapMale', [{}, {}], { inPlace: true, loop: true }))
    registerMocapClip('walkFemale', syntheticClip('person.mocapMale', [{}, {}], { inPlace: true, loop: true }))
    expect(gaitClipId(id, 'walk', 1.2)).toBe('walkFemale')

    const built = buildMocapPerson(id, undefined, animatePerson)!
    expect(built).not.toBeNull()
    let mat: THREE.MeshStandardMaterial | null = null
    built.group.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh
      if (mesh.isSkinnedMesh) mat = mesh.material as THREE.MeshStandardMaterial
    })
    expect(mat).not.toBeNull()
    expect(mat!.color.getHex()).toBe(0x6b3f24)
    expect(mat!.metalness).toBeLessThanOrEqual(0.25)
    expect(mat!.roughness).toBeGreaterThanOrEqual(0.45)

    // Label tint must not wash out a textured character's outfit colors.
    built.setTint('#3b82f6')
    expect(mat!.color.getHex()).toBe(0x6b3f24)
  })

  it('parses and registers custom held-prop GLBs (kite shield & wooden sword)', () => {
    const m = parseMocapManifest({
      version: 1,
      characters: [{ key: 'yBot', name: 'Y Bot', body: 'male', file: 'characters/y-bot.fbx' }],
      clips: [],
      props: [
        {
          key: 'rock_kite',
          name: "Rock's Kite Shield",
          file: 'props/rock-kite-shield.glb',
          kind: 'kiteShield',
          hand: 'L',
          grip: [0, 0.9, 0.05],
          tip: [0, 0.9, -0.05],
          height: 1.45,
          radius: 0.34
        },
        {
          key: 'wooden_sword',
          name: 'Wooden Practice Sword',
          file: 'props/wooden-sword.glb',
          kind: 'sword',
          hand: 'R',
          grip: [0, 0.11, 0],
          tip: [0, 0.96, 0]
        }
      ]
    })
    expect(m?.props).toHaveLength(2)

    const shieldGroup = new THREE.Group()
    shieldGroup.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(0.68, 1.45, 0.06),
        new THREE.MeshStandardMaterial({ color: 0x8a6a42, metalness: 0.85, roughness: 0.2 })
      )
    )
    const id = registerCustomProp(m!.props![0]!, shieldGroup)
    expect(id).toBe('prop.custom.rock_kite')
    expect(isWeaponModel(id)).toBe(true)
    expect(weaponSpec(id)?.kind).toBe('shield')
    expect(weaponSpec(id)?.defaultHand).toBe('L')
    expect(allWeaponSpecs().some((w) => w.assetId === id)).toBe(true)
    expect(assetSpec(id).category).toBe('weapons')
    expect(weaponPieces(id).length).toBeGreaterThan(6)

    const built = buildWeapon(id)
    let pbr: THREE.MeshStandardMaterial | null = null
    built.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) pbr = (o as THREE.Mesh).material as THREE.MeshStandardMaterial
    })
    expect(pbr).not.toBeNull()
    expect(pbr!.metalness).toBeLessThanOrEqual(0.25)
    expect(pbr!.roughness).toBeGreaterThanOrEqual(0.45)
  })

  it('carries custom shields low at the side in idle/walk and raises upright to guard/block', () => {
    const kiteGroup = new THREE.Group()
    kiteGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.63, 1.6, 0.06), new THREE.MeshStandardMaterial()))
    const kiteId = registerCustomProp(
      {
        key: 'test_kite',
        name: 'Test Kite',
        file: 'props/test-kite.glb',
        kind: 'kiteShield',
        hand: 'L',
        grip: [0, 0.94, 0.068],
        tip: [0, 1.0, -0.062],
        height: 1.6,
        radius: 0.315
      },
      kiteGroup
    )
    const bucklerGroup = new THREE.Group()
    bucklerGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.424, 0.424, 0.05), new THREE.MeshStandardMaterial()))
    const bucklerId = registerCustomProp(
      {
        key: 'test_buckler',
        name: 'Test Buckler',
        file: 'props/test-buckler.glb',
        kind: 'buckler',
        hand: 'R',
        grip: [0, 0.212, 0.056],
        tip: [0, 0.212, -0.0475],
        height: 0.424,
        radius: 0.212
      },
      bucklerGroup
    )

    // Built-in prop.shield keeps its existing raised idle pose unchanged.
    expect(weaponSpec('prop.shield')?.shieldCarry).toBeUndefined()

    // Custom kite shield (left hand) in idle: low carry, upright (+Y up), boss facing left-outward (-X), foot near/above floor.
    const rockDims = personDims('person.man', { height: 2.0 / 1.78 })
    const kite = weaponSpec(kiteId)!
    const idleKiteJ = holdJoints(rockDims, undefined, [{ spec: kite, hand: 'L', scale: 1 }])
    const fIdleL = handFrame(rockDims, idleKiteJ, 'L')
    expect(shieldCarryWeight({ hand: fIdleL.p, handRot: fIdleL.r, shoulder: fIdleL.shoulder, torso: fIdleL.torso })).toBe(1)
    const rLowL = weaponRotation(kite, 'L', { hand: fIdleL.p, handRot: fIdleL.r, shoulder: fIdleL.shoulder, torso: fIdleL.torso })
    // Model +Y (col 1) strictly up; outer boss -Model Z (-col 2) faces outward (-X) and slightly forward (-Z).
    expect(rLowL[4]).toBeCloseTo(1, 5)
    expect(-rLowL[2]).toBeLessThan(-0.85)
    expect(-rLowL[8]).toBeLessThan(-0.2)
    const foot = heldPointLocal(rockDims, idleKiteJ, 'L', kite, { x: 0, y: 0, z: 0 }, 1)
    const top = heldPointLocal(rockDims, idleKiteJ, 'L', kite, { x: 0, y: 1.6, z: 0 }, 1)
    expect(foot.y).toBeGreaterThan(0.02)
    expect(foot.y).toBeLessThan(0.25)
    expect(top.y).toBeLessThan(1.85) // stays below 2.0 m Rock's head

    // Custom buckler (right hand) in idle: low carry, upright, boss facing right-outward (+X).
    const leafDims = personDims('person.man', { height: 1.65 / 1.78 })
    const buckler = weaponSpec(bucklerId)!
    const idleBucklerJ = holdJoints(leafDims, undefined, [{ spec: buckler, hand: 'R', scale: 1 }])
    const fIdleR = handFrame(leafDims, idleBucklerJ, 'R')
    expect(shieldCarryWeight({ hand: fIdleR.p, handRot: fIdleR.r, shoulder: fIdleR.shoulder, torso: fIdleR.torso })).toBe(1)
    const rLowR = weaponRotation(buckler, 'R', { hand: fIdleR.p, handRot: fIdleR.r, shoulder: fIdleR.shoulder, torso: fIdleR.torso })
    expect(rLowR[4]).toBeCloseTo(1, 5)
    expect(-rLowR[2]).toBeGreaterThan(0.85)
    expect(-rLowR[8]).toBeLessThan(-0.2)

    // Raised guard / block pose: shieldCarryWeight drops to 0 and shield uses UPRIGHT_SHIELD_HOLD (top up, boss forward -Z).
    const guardJ = { shoulderLX: -0.75, shoulderLZ: 0.1, elbowL: 1.95 }
    const fGuardL = handFrame(rockDims, guardJ, 'L')
    expect(shieldCarryWeight({ hand: fGuardL.p, handRot: fGuardL.r, shoulder: fGuardL.shoulder, torso: fGuardL.torso })).toBe(0)
    const rGuardL = weaponRotation(kite, 'L', { hand: fGuardL.p, handRot: fGuardL.r, shoulder: fGuardL.shoulder, torso: fGuardL.torso })
    expect(rGuardL[4]).toBeGreaterThan(0.6)
    expect(-rGuardL[8]).toBeLessThan(-0.6)
  })

  it('preserves heldBy on unloaded prop.custom.* entities during parseProject', () => {
    const doc = createProject('Custom Hold Roundtrip')
    const holder = createEntity('person.mocap.soldier1', 'Soldier 1', { x: 0, y: 0, z: 0 })
    const sword = createEntity('prop.custom.unloaded_sword', 'Wooden Sword', { x: 0, y: 0, z: 0 })
    sword.heldBy = { entityId: holder.id, hand: 'R' }
    const dangling = createEntity('prop.custom.unloaded_sword', 'Dangling', { x: 0, y: 0, z: 0 })
    dangling.heldBy = { entityId: 'missing_holder', hand: 'R' }
    doc.scenes[0]!.entities.push(holder, sword, dangling)

    const { doc: parsed } = parseProject(JSON.stringify(doc))
    expect(parsed).not.toBeNull()
    const ents = parsed!.scenes[0]!.entities
    expect(ents.find((e) => e.id === sword.id)?.heldBy).toEqual({ entityId: holder.id, hand: 'R' })
    expect(ents.find((e) => e.id === dangling.id)?.heldBy).toBeUndefined()
  })
})
