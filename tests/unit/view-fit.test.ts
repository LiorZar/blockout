// Fork addition (2026): the shadow map's fit, the cutaway and the labels' size; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Cutaway } from '@renderer/viewport/cutaway'
import { LABEL_SHARE, fitLabel } from '@renderer/viewport/label-fit'
import { SHADOW_MAP, fitSun } from '@renderer/viewport/sun-fit'

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): THREE.Box3 => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1))
/** Every corner of `b` inside the shadow camera of `sun`. */
function covers(sun: THREE.DirectionalLight, b: THREE.Box3): boolean {
  sun.updateMatrixWorld()
  sun.target.updateMatrixWorld()
  const cam = sun.shadow.camera
  cam.position.copy(sun.position)
  cam.lookAt(sun.target.position)
  cam.updateMatrixWorld()
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(cam)
    if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1) return false
  }
  return true
}

describe('fitSun', () => {
  const dir = new THREE.Vector3(12, 20, -9)

  it('covers a room wherever it stands, with several times the detail, from the same direction', () => {
    for (const at of [0, 40, -300]) {
      const sun = new THREE.DirectionalLight()
      const room = box(at - 5, 0, -4, at + 5, 3, 4)
      fitSun(sun, dir, room, new THREE.Box3())
      expect(covers(sun, room)).toBe(true)
      expect(sun.shadow.camera.right / SHADOW_MAP).toBeLessThan(25 / 2048 / 5)
      expect(sun.position.clone().sub(sun.target.position).normalize().distanceTo(dir.clone().normalize())).toBeLessThan(1e-6)
    }
  })

  it('a set too wide to cover is covered round the action, no wider than upstream', () => {
    const sun = new THREE.DirectionalLight()
    const action = box(100, 0, 0, 106, 2, 3)
    fitSun(sun, dir, box(-200, 0, -200, 200, 30, 200), action)
    expect(sun.shadow.camera.right).toBe(25)
    expect(covers(sun, action)).toBe(true)
    fitSun(sun, dir, box(-200, 0, -200, 200, 30, 200), new THREE.Box3())
    expect(sun.target.position.toArray()).toEqual([0, 0, 0])
  })

  it('an empty stage and a sun straight overhead still give a usable camera', () => {
    const sun = new THREE.DirectionalLight()
    fitSun(sun, new THREE.Vector3(0, 1, 0), new THREE.Box3(), new THREE.Box3())
    expect(sun.shadow.camera.projectionMatrix.elements.every(Number.isFinite)).toBe(true)
    expect(covers(sun, box(-1, 0, -1, 1, 2, 1))).toBe(true)
  })
})

describe('Cutaway', () => {
  const room = (): THREE.Group => {
    const g = new THREE.Group()
    const add = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial())
      m.position.set(x, y, z)
      g.add(m)
    }
    add(8, 0.1, 8, 0, -0.05, 0) // floor
    add(8, 0.1, 8, 0, 3, 0) // roof
    add(8, 3, 0.1, 0, 1.5, 4) // near wall
    add(8, 3, 0.1, 0, 1.5, -4) // far wall
    g.updateMatrixWorld(true)
    return g
  }
  const outside = new THREE.Vector3(0, 7, 12)
  const aim = new THREE.Vector3(0, 1, 0)
  const at = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z)

  it('opens the roof and the near wall from outside, keeps the floor, a standing head and the far wall', () => {
    const c = new Cutaway()
    c.aim(outside, aim, [room()])
    expect(c.hides(at(0, 3, 0))).toBe(true)
    expect(c.hides(at(0, 1.5, 4))).toBe(true)
    for (const kept of [at(0, 0, 0), at(0, 0, 3.9), at(0, 0.5, 4), at(0, 1.9, 0), at(0, 2.9, -4)]) expect(c.hides(kept)).toBe(false)
  })

  it('cuts nothing with the camera in the room, without a roof, or once closed; restore puts the cut back', () => {
    const c = new Cutaway()
    c.aim(at(0, 1.6, 3), aim, [room()])
    expect(c.hides(at(0, 3, 0))).toBe(false)
    const open = room()
    open.remove(open.children[1]!)
    c.forget()
    c.aim(outside, aim, [open])
    expect(c.hides(at(0, 3, 0))).toBe(false)
    c.forget()
    c.aim(outside, aim, [room()])
    const cut = c.planes.map((p) => p.clone())
    c.close()
    expect(c.hides(at(0, 3, 0))).toBe(false)
    c.restore(cut)
    expect(c.hides(at(0, 3, 0))).toBe(true)
  })

  it('a set piece it adopts is cut by both planes together and still casts its whole shadow', () => {
    const c = new Cutaway()
    const g = room()
    c.adopt(g)
    const m = (g.children[0] as THREE.Mesh).material as THREE.Material
    expect(m.clippingPlanes).toBe(c.planes)
    expect([m.clipIntersection, m.clipShadows]).toEqual([true, false])
  })
})

describe('fitLabel', () => {
  const label = (): THREE.Sprite => {
    const s = new THREE.Sprite()
    s.scale.set(1.2, 0.28, 1)
    return s
  }
  const camera = (z: number, fov: number): THREE.PerspectiveCamera => {
    const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 100)
    c.position.set(0, 0, z)
    c.updateMatrixWorld()
    return c
  }

  it('keeps its size from afar and shrinks to its share of a close frame, whatever drew it before', () => {
    const s = label()
    fitLabel(s, camera(1, 20))
    const height = s.scale.y / (2 * 1 * Math.tan(THREE.MathUtils.degToRad(10)))
    expect(height).toBeCloseTo(LABEL_SHARE, 6)
    expect(s.scale.x / s.scale.y).toBeCloseTo(1.2 / 0.28, 6)
    fitLabel(s, camera(20, 40))
    expect(s.scale.toArray()).toEqual([1.2, 0.28, 1])
  })
})
