// Fork addition (2026): the overlay's marks and paths drawn as a few objects; see MODIFICATIONS.md.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

beforeAll(() => {
  const ctx = { fillText: () => undefined, measureText: () => ({ width: 27 }) }
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) })
})

const { MarkField } = await import('@renderer/viewport/mark-field')
const { LanePaths } = await import('@renderer/viewport/lane-paths')

const mark = (x: number, index: number, color = '#ff0000') => ({ position: { x, y: 0.01, z: 2 }, color, index })
const tapes = (f: InstanceType<typeof MarkField>): THREE.InstancedMesh => f.group.children.find((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh)!
const numbers = (f: InstanceType<typeof MarkField>): THREE.Mesh => f.group.children.find((o): o is THREE.Mesh => o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh))!

describe('MarkField', () => {
  it('draws any number of marks as one tape mesh and one number mesh, each at its place in its colour', () => {
    const f = new MarkField()
    f.set([mark(1, 1), mark(-3, 12, '#00ff00')])
    expect(f.group.children).toHaveLength(2)
    expect(tapes(f).count).toBe(2)
    const m = new THREE.Matrix4()
    tapes(f).getMatrixAt(1, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).toArray().map((v) => +v.toFixed(4))).toEqual([-3, 0.01, 2])
    const c = new THREE.Color()
    tapes(f).getColorAt(1, c)
    expect(c.getHexString()).toBe('00ff00')
    // "1" and "12": three digits, two triangles each.
    expect(numbers(f).geometry.getIndex()!.count).toBe(18)
    f.set(Array.from({ length: 500 }, (_, i) => mark(i, i + 1)))
    expect(f.group.children).toHaveLength(2)
    expect(tapes(f).count).toBe(500)
    f.set([])
    expect(tapes(f).visible || numbers(f).visible).toBe(false)
  })

  it('a two-digit number is centred on its mark', () => {
    const f = new MarkField()
    f.set([mark(0, 12)])
    const corner = numbers(f).geometry.getAttribute('corner')
    const xs = Array.from({ length: corner.count }, (_, i) => corner.getX(i))
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 6)
  })
})

describe('LanePaths', () => {
  const legs = [[{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }], [{ x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 2 }]]

  it('a lane is one line that stays while its marks do', () => {
    const p = new LanePaths()
    const marks = [{}]
    p.set([{ id: 'a', marks, color: '#ff0000', legs }, { id: 'b', marks: [{}], color: '#ff0000', legs }])
    expect(p.group.children).toHaveLength(2)
    const [a, b] = p.group.children as THREE.LineSegments[]
    expect(a!.geometry.getAttribute('position').count).toBe(4)
    expect(Array.from(a!.geometry.getAttribute('lineDistance').array)).toEqual([0, 1, 1, 3])
    p.set([{ id: 'a', marks, color: '#00ff00', legs }, { id: 'b', marks: [{}], color: '#ff0000', legs }])
    expect(p.group.children).toContain(a)
    expect(p.group.children).not.toContain(b)
    expect((a!.material as THREE.LineDashedMaterial).color.getHexString()).toBe('00ff00')
    p.set([])
    expect(p.group.children).toHaveLength(0)
  })
})
