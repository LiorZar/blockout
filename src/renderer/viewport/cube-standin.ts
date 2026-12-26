// Fork addition (2026): Three.js sharp-edged flat-coloured cube stand-in mesh with pale top-front facing edge; see MODIFICATIONS.md.
/**
 * Builds the proven video-model cube stand-in geometry (matching
 * `s5-beat1-cubes/make.py`):
 * - Single sharp-edged rectangular box resting on y = 0..h, centered on X/Z,
 *   local front along -Z.
 * - Thin pale facing strip (1.6 cm if h > 1 m else 1.3 cm) wrapping cleanly
 *   around the top-front (-Z) edge onto the front, top, and upper-front corners
 *   of both sides — no decal, extra silhouette, or protruding nose.
 * - Low-diffuse / high-emissive MeshStandardMaterial (0.075× diffuse + 0.82×
 *   emissive, roughness 1, metalness 0) so the flat colour stays unmistakable
 *   under any sun angle while still casting a clean ground shadow.
 */

import * as THREE from 'three'

function srgbByteToLinear(b: number): number {
  return b > 10 ? Math.pow((b / 255 + 0.055) / 1.055, 2.4) : b / 3294.6
}

function linearColorFromHex(hex: string, tintWhite = 0): THREE.Color {
  const clean = hex.replace('#', '')
  const rByte = parseInt(clean.slice(0, 2), 16) || 0
  const gByte = parseInt(clean.slice(2, 4), 16) || 0
  const bByte = parseInt(clean.slice(4, 6), 16) || 0
  const mix = (v: number): number => v * (1 - tintWhite) + 255 * tintWhite
  const c = new THREE.Color()
  c.setRGB(
    srgbByteToLinear(mix(rByte)),
    srgbByteToLinear(mix(gByte)),
    srgbByteToLinear(mix(bByte)),
    THREE.LinearSRGBColorSpace
  )
  return c
}

function makeFlatMaterial(tone: THREE.Color): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: tone.clone().multiplyScalar(0.075),
    emissive: tone.clone(),
    emissiveIntensity: 0.82,
    roughness: 1,
    metalness: 0
  })
}

type V3Tuple = [number, number, number]

function buildPartGeometry(positions: number[], normals: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/**
 * Build a flat-coloured sharp-edged cube stand-in resting on y = 0..h, facing -Z.
 * `w`, `h`, `d` are in local entity space (before `visual.root.scale`).
 */
export function buildCubeStandIn(w: number, h: number, d: number, hex: string): THREE.Group {
  const safeW = Math.max(0.05, w)
  const safeH = Math.max(0.05, h)
  const safeD = Math.max(0.05, d)
  const hx = safeW / 2
  const hz = safeD / 2
  const strip = Math.min(safeH * 0.25, safeD * 0.25, safeH > 1 ? 0.016 : 0.013)

  const bodyPos: number[] = []
  const bodyNorm: number[] = []
  const edgePos: number[] = []
  const edgeNorm: number[] = []

  const pushQuad = (
    a: V3Tuple,
    b: V3Tuple,
    c: V3Tuple,
    e: V3Tuple,
    n: V3Tuple,
    isEdge: boolean
  ): void => {
    const pos = isEdge ? edgePos : bodyPos
    const norm = isEdge ? edgeNorm : bodyNorm
    for (const v of [a, b, c, a, c, e]) {
      pos.push(v[0], v[1], v[2])
      norm.push(n[0], n[1], n[2])
    }
  }

  // Front (-Z), Back (+Z), Left (-X), Right (+X), split at y = safeH - strip
  for (const [ya, yb] of [
    [0, safeH - strip],
    [safeH - strip, safeH]
  ] as const) {
    const topBand = yb === safeH
    // Front (-Z): outward normal (0, 0, -1)
    pushQuad([-hx, ya, -hz], [-hx, yb, -hz], [hx, yb, -hz], [hx, ya, -hz], [0, 0, -1], topBand)
    // Back (+Z): outward normal (0, 0, +1)
    pushQuad([-hx, ya, hz], [hx, ya, hz], [hx, yb, hz], [-hx, yb, hz], [0, 0, 1], false)
    // Left (-X) & Right (+X), split along Z at -hz + strip
    for (const [za, zb] of [
      [-hz, -hz + strip],
      [-hz + strip, hz]
    ] as const) {
      const frontStrip = za === -hz
      const isEdge = topBand && frontStrip
      // Right (+X)
      pushQuad([hx, ya, za], [hx, yb, za], [hx, yb, zb], [hx, ya, zb], [1, 0, 0], isEdge)
      // Left (-X)
      pushQuad([-hx, ya, zb], [-hx, yb, zb], [-hx, yb, za], [-hx, ya, za], [-1, 0, 0], isEdge)
    }
  }

  // Top (+Y) & Bottom (-Y), split along Z at -hz + strip
  for (const [za, zb] of [
    [-hz, -hz + strip],
    [-hz + strip, hz]
  ] as const) {
    const frontStrip = za === -hz
    // Top (+Y)
    pushQuad([-hx, safeH, za], [-hx, safeH, zb], [hx, safeH, zb], [hx, safeH, za], [0, 1, 0], frontStrip)
    // Bottom (-Y)
    pushQuad([-hx, 0, za], [hx, 0, za], [hx, 0, zb], [-hx, 0, zb], [0, -1, 0], false)
  }

  const group = new THREE.Group()
  group.name = '__cube_standin'
  group.userData.cubeKey = `${safeW.toFixed(4)}|${safeH.toFixed(4)}|${safeD.toFixed(4)}|${hex.toUpperCase()}`

  const bodyMesh = new THREE.Mesh(
    buildPartGeometry(bodyPos, bodyNorm),
    makeFlatMaterial(linearColorFromHex(hex, 0))
  )
  bodyMesh.name = 'cube_body'
  bodyMesh.castShadow = true
  bodyMesh.receiveShadow = false

  const edgeMesh = new THREE.Mesh(
    buildPartGeometry(edgePos, edgeNorm),
    makeFlatMaterial(linearColorFromHex(hex, 0.32))
  )
  edgeMesh.name = 'cube_facing_edge'
  edgeMesh.castShadow = true
  edgeMesh.receiveShadow = false

  group.add(bodyMesh, edgeMesh)
  return group
}

export function disposeCubeStandIn(group: THREE.Group): void {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose()
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) m.dispose()
    }
  })
}
