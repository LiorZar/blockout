// Fork addition (main-thread, 2026): the editor overlay's time labels share their materials and textures, look as the
// builders make them, and a rebuild never frees the shared ones; see MODIFICATIONS.md.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

beforeAll(() => {
  // The builders draw their numbers on a canvas: a stand-in one (no 2D context) is enough here.
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) })
})

const { labelSprite } = await import('@renderer/viewport/builders')
const { isShared, sharedLabelSprite, warmOverlay } = await import('@renderer/viewport/overlay-cache')

/** An object tree's shape: names, types, transforms and the parts' colours. */
function shape(o: THREE.Object3D): unknown {
  const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined
  return {
    name: o.name,
    type: o.type,
    p: o.position.toArray(),
    q: o.quaternion.toArray(),
    s: o.scale.toArray(),
    color: m?.color?.getHexString(),
    box: (o as THREE.Mesh).geometry && !(o instanceof THREE.Sprite) ? (o as THREE.Mesh).geometry.getAttribute('position').array.length : undefined,
    children: o.children.map(shape)
  }
}

describe('shared overlay resources', () => {
  it('a time label is labelSprite, shared per text and colour', () => {
    const a = sharedLabelSprite('t=1.5s', '#f5a524')
    expect(shape(a)).toEqual(shape(labelSprite('t=1.5s', '#f5a524')))
    expect(sharedLabelSprite('t=1.5s', '#f5a524').material).toBe(a.material)
    expect(sharedLabelSprite('t=1.6s', '#f5a524').material).not.toBe(a.material)
    expect(sharedLabelSprite('t=1.5s', '#7dd3fc').material).not.toBe(a.material)
    expect(isShared(a.material) && isShared(a.material.map)).toBe(true)
    // A clone's own scale: the overlay shrinks its labels without touching the shared one.
    a.scale.multiplyScalar(0.8)
    expect(sharedLabelSprite('t=1.5s', '#f5a524').scale.toArray()).toEqual(labelSprite('t=1.5s', '#f5a524').scale.toArray())
  })

  it("the warm-up compiles the overlay's objects and the chrome it is given, once per renderer and fog, and takes each program into use", async () => {
    const compiled: THREE.Object3D[][] = []
    const compileAsync = (o: THREE.Object3D): Promise<void> => {
      compiled.at(-1)!.push(o)
      return Promise.resolve()
    }
    // One program per material type, as three shares a program between materials of one key.
    const used: string[] = []
    const programs = new Map<string, { getUniforms(): void }>()
    const program = (type: string): { getUniforms(): void } => {
      if (!programs.has(type)) programs.set(type, { getUniforms: () => void used.push(type) })
      return programs.get(type)!
    }
    const properties = { get: (m: THREE.Material) => ({ currentProgram: program(m.type) }) }
    const renderer = { compileAsync, properties } as unknown as THREE.WebGLRenderer
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const box = new THREE.BoxHelper(new THREE.Object3D())
    const gizmo = new THREE.Group()
    const types = (os: THREE.Object3D[]): string[] => {
      const out = new Set<string>()
      for (const o of os) o.traverse((c) => out.add(c.type))
      return [...out].sort()
    }
    const run = (): THREE.Object3D[] => {
      compiled.push([])
      warmOverlay(renderer, scene, camera, [box, gizmo])
      return compiled.at(-1)!
    }
    const first = run()
    expect(first.slice(1)).toEqual([box, gizmo])
    // A mark (tape and number), a time label, a dashed path, a chevron.
    expect(types(first.slice(0, 1))).toEqual(['Group', 'Line', 'Mesh', 'Sprite'])
    expect(run()).toEqual([])
    scene.fog = new THREE.Fog(0x000000, 1, 50)
    expect(run()).toHaveLength(3)
    expect(run()).toEqual([])
    scene.fog = new THREE.FogExp2(0x000000, 0.02)
    expect(run()).toHaveLength(3)
    // Taken into use one at a time while idle: each program of the mark, label, path, chevron and box once a warm-up.
    await new Promise((r) => setTimeout(r, 50))
    expect(new Set(used)).toEqual(new Set(['MeshBasicMaterial', 'SpriteMaterial', 'LineDashedMaterial', 'LineBasicMaterial']))
    expect(used.filter((t) => t === 'LineBasicMaterial')).toHaveLength(3)
  })
})
