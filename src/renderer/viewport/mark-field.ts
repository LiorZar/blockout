// Fork addition (2026): every spike-tape mark of the overlay drawn in two calls; see MODIFICATIONS.md.
/**
 * The overlay's marks, looking as `markMesh` (builders.ts) draws one: a "T" of
 * tape on the floor in the lane's colour and its number floating above it. A
 * mark was a group of two meshes and a sprite, so a scene of fifteen lanes with
 * a hundred marks each cost ~4,500 draw calls a frame and as many objects on
 * every edit. Here the tapes are one InstancedMesh and the numbers one mesh of
 * camera-facing digits from one texture. Marks are display only (the timeline
 * picks and moves them). Editor chrome: never in an export's passes; the
 * top-down diagram draws them.
 */

import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export interface FieldMark {
  position: { x: number; y: number; z: number }
  color: string
  index: number
}

/** markMesh's number: a 128 px canvas on a 0.35 m sprite, 48 px bold digits. */
const M_PER_PX = 0.35 / 128
const CELL = 64
const FONT = 'bold 48px sans-serif'
const NUMBER_Y = 0.3

let digits: { texture: THREE.CanvasTexture; widths: number[] } | null = null

/** The ten digits in a row, each centred in its cell, and how far each one advances (px). */
function digitSheet(): { texture: THREE.CanvasTexture; widths: number[] } {
  if (digits) return digits
  const canvas = document.createElement('canvas')
  canvas.width = CELL * 10
  canvas.height = CELL
  const ctx = canvas.getContext('2d')
  const widths: number[] = []
  if (ctx) {
    ctx.fillStyle = '#ffffff'
    ctx.font = FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let d = 0; d < 10; d++) {
      ctx.fillText(`${d}`, CELL * (d + 0.5), CELL / 2)
      widths.push(ctx.measureText(`${d}`).width)
    }
  }
  digits = { texture: new THREE.CanvasTexture(canvas), widths }
  return digits
}

function tapeGeometry(): THREE.BufferGeometry {
  const across = new THREE.BoxGeometry(0.4, 0.02, 0.08).translate(0, 0.011, -0.14)
  const stem = new THREE.BoxGeometry(0.08, 0.02, 0.4).translate(0, 0.011, 0.06)
  const merged = mergeGeometries([across, stem])
  across.dispose()
  stem.dispose()
  return merged
}

/** A digit's corner stands off its mark in the view plane, as a sprite does. */
function numberMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ map: digitSheet().texture, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 corner;')
      .replace('#include <project_vertex>', 'vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );\nmvPosition.xy += corner;\ngl_Position = projectionMatrix * mvPosition;')
  }
  material.customProgramCacheKey = () => 'mark-number'
  return material
}

export class MarkField {
  readonly group = new THREE.Group()
  private readonly tapeGeo = tapeGeometry()
  private readonly tapeMat = new THREE.MeshBasicMaterial({ color: 0xffffff })
  private tapes: THREE.InstancedMesh | null = null
  private readonly numbers = new THREE.Mesh(new THREE.BufferGeometry(), numberMaterial())
  /** How many tapes the instance buffers hold. */
  private room = 0

  constructor() {
    this.group.name = 'marks'
    this.numbers.visible = false
    // The digits stand off their marks in the shader: their bounds are the marks', too small to cull by.
    this.numbers.frustumCulled = false
    this.group.add(this.numbers)
  }

  set(marks: FieldMark[]): void {
    this.setTapes(marks)
    this.setNumbers(marks)
  }

  /** The marks' tapes, for the top-down diagram's bounds. */
  get bounded(): THREE.Object3D[] {
    return this.tapes && this.tapes.count > 0 ? [this.tapes] : []
  }

  dispose(): void {
    this.tapes?.dispose()
    this.tapeGeo.dispose()
    this.tapeMat.dispose()
    this.numbers.geometry.dispose()
    this.numbers.material.dispose()
  }

  private setTapes(marks: FieldMark[]): void {
    if (marks.length > this.room) {
      if (this.tapes) {
        this.group.remove(this.tapes)
        this.tapes.dispose()
      }
      this.room = Math.max(64, Math.ceil(marks.length * 1.5))
      this.tapes = new THREE.InstancedMesh(this.tapeGeo, this.tapeMat, this.room)
      this.group.add(this.tapes)
    }
    if (!this.tapes) return
    const at = new THREE.Matrix4()
    const colors = new Map<string, THREE.Color>()
    marks.forEach((m, i) => {
      this.tapes!.setMatrixAt(i, at.makeTranslation(m.position.x, m.position.y, m.position.z))
      let c = colors.get(m.color)
      if (!c) colors.set(m.color, (c = new THREE.Color(m.color)))
      this.tapes!.setColorAt(i, c)
    })
    this.tapes.count = marks.length
    this.tapes.visible = marks.length > 0
    this.tapes.instanceMatrix.needsUpdate = true
    if (this.tapes.instanceColor) this.tapes.instanceColor.needsUpdate = true
    this.tapes.boundingSphere = null
    this.tapes.boundingBox = null
  }

  private setNumbers(marks: FieldMark[]): void {
    const { widths } = digitSheet()
    const quads = marks.reduce((n, m) => n + `${m.index}`.length, 0)
    const position = new Float32Array(quads * 12)
    const corner = new Float32Array(quads * 8)
    const uv = new Float32Array(quads * 8)
    const index = new Uint32Array(quads * 6)
    let q = 0
    for (const m of marks) {
      const text = `${m.index}`
      let x = -[...text].reduce((w, d) => w + (widths[Number(d)] ?? 0), 0) / 2
      for (const ch of text) {
        const d = Number(ch)
        const width = widths[d] ?? 0
        const left = (x + width / 2 - CELL / 2) * M_PER_PX
        const half = (CELL / 2) * M_PER_PX
        for (let c = 0; c < 4; c++) {
          const right = c === 1 || c === 2
          const top = c >= 2
          position.set([m.position.x, m.position.y + NUMBER_Y, m.position.z], (q * 4 + c) * 3)
          corner.set([left + (right ? CELL * M_PER_PX : 0), top ? half : -half], (q * 4 + c) * 2)
          uv.set([(d + (right ? 1 : 0)) / 10, top ? 1 : 0], (q * 4 + c) * 2)
        }
        index.set([0, 1, 2, 0, 2, 3].map((v) => q * 4 + v), q * 6)
        x += width
        q++
      }
    }
    const old = this.numbers.geometry
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3))
    geo.setAttribute('corner', new THREE.BufferAttribute(corner, 2))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geo.setIndex(new THREE.BufferAttribute(index, 1))
    this.numbers.geometry = geo
    this.numbers.visible = quads > 0
    old.dispose()
  }
}
