// Fork addition (2026): meshes for the floor-plan set kit (src/engine/set-kit.ts); see MODIFICATIONS.md.
/**
 * Draws `set.wall` (one box per wallPieces box, so a door is a real gap the
 * set readers see) and `set.block` (a box or an elliptic cylinder), in the
 * grey set material. Origin at the floor, forward −Z, deterministic.
 */

import * as THREE from 'three'
import { blockParams, parseCuts, wallParams, wallPieces } from '@engine/set-kit'

const WALL_GREY = 0x8a8a92

function greyMesh(geo: THREE.BufferGeometry): THREE.Mesh {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: WALL_GREY }))
  m.castShadow = true
  m.receiveShadow = true
  ;(m.userData as { origColor?: number }).origColor = WALL_GREY
  return m
}

export function setWallGroup(params?: Record<string, number | string>): THREE.Group {
  const p = wallParams(params)
  const group = new THREE.Group()
  group.name = 'set.wall'
  for (const b of wallPieces(p.length, p.height, parseCuts(p.cuts))) {
    const m = greyMesh(new THREE.BoxGeometry(b.x1 - b.x0, b.y1 - b.y0, p.thickness))
    m.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0)
    group.add(m)
  }
  return group
}

export function setBlockGroup(params?: Record<string, number | string>): THREE.Group {
  const p = blockParams(params)
  const group = new THREE.Group()
  group.name = 'set.block'
  const m = greyMesh(p.shape === 'cylinder' ? new THREE.CylinderGeometry(p.w / 2, p.w / 2, p.h, 24) : new THREE.BoxGeometry(p.w, p.h, p.d))
  if (p.shape === 'cylinder') m.scale.z = p.d / p.w
  m.position.y = p.h / 2
  group.add(m)
  return group
}
