/**
 * Shared overlay resources (fork addition, main-thread; see MODIFICATIONS.md).
 *
 * SceneManager rebuilds the selected lane's time labels on every selection
 * change, and each `labelSprite` makes a canvas and a texture. They share one
 * per text and colour here: made once by the builders' own `labelSprite` and
 * cloned (`Object3D.clone` shares geometry and material), so labels look as
 * before; shared resources are flagged and a rebuild never disposes them. The
 * marks themselves are one field (mark-field.ts).
 *
 * `warmOverlay` compiles the overlay's and the selection's shader programs
 * (`compileAsync`) and takes them into use while the editor idles, so the
 * first marks of a staged fight and its selection box and gizmo don't link
 * them on the frame that shows them. Editor chrome only: nothing here is in
 * an export.
 */

import * as THREE from 'three'
import { labelSprite } from './builders'
import { MarkField } from './mark-field'

const SHARED = 'overlayShared'

/** Whether a geometry, material or texture is shared by the overlay (never disposed by a rebuild). */
export function isShared(r: { userData: Record<string, unknown> } | null | undefined): boolean {
  return !!r?.userData[SHARED]
}

function share<T extends { userData: Record<string, unknown> }>(r: T): T {
  r.userData[SHARED] = true
  return r
}

/** A template's own geometry, materials and maps, flagged shared. */
function shareAll(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh || c instanceof THREE.Sprite) {
      if (!(c instanceof THREE.Sprite)) share(c.geometry)
      const mats = Array.isArray(c.material) ? c.material : [c.material]
      for (const m of mats as THREE.Material[]) {
        share(m)
        const map = (m as THREE.SpriteMaterial).map
        if (map) share(map)
      }
    }
  })
}

const labels = new Map<string, THREE.Sprite>()

/** Run `f` when the editor idles. */
function idle(f: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(f)
  else setTimeout(f, 0)
}

/** labelSprite(text, color), its texture and material shared with every label of that text and colour. */
export function sharedLabelSprite(text: string, color: string): THREE.Sprite {
  const key = `${color}\n${text}`
  let s = labels.get(key)
  if (!s) {
    s = labelSprite(text, color)
    shareAll(s)
    labels.set(key, s)
  }
  return s.clone()
}

/** One of each overlay object (a mark, a time label, a path line, a chevron), kept so their programs stay compiled. */
let warm: THREE.Group | null = null
/** The fog each renderer's overlay programs were compiled for (fog is in their key). */
const warmed = new WeakMap<THREE.WebGLRenderer, string>()

/** A WebGLProgram as three keeps it: `getUniforms` takes it into use (its link checked, its uniforms read) the first time. */
type Program = { getUniforms(): unknown }

/**
 * An object's programs taken into use, one per idle slice. Without KHR_parallel_shader_compile three's compileAsync
 * resolves at once and a program's link still stalls the first frame that draws with it (three's "may cause a stall
 * when it's first used"); this way the stall is spent while the editor idles.
 */
function takeIntoUse(renderer: THREE.WebGLRenderer, root: THREE.Object3D): void {
  const programs = new Set<Program>()
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
    for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
      const p = (renderer.properties.get(mat) as { currentProgram?: Program }).currentProgram
      if (p) programs.add(p)
    }
  })
  const next = (): void => {
    const p = programs.values().next().value
    if (!p) return
    programs.delete(p)
    p.getUniforms()
    idle(next)
  }
  idle(next)
}

/**
 * Compile the overlay's shader programs for the scene's current state in the background, with `extra` objects of the
 * scene's chrome (the selection box, the gizmo), once per renderer and fog, then take them into use while the editor
 * idles (takeIntoUse). Call after the scene's environment (fog) is set.
 */
export function warmOverlay(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, extra: THREE.Object3D[] = []): void {
  const fog = !scene.fog ? 'none' : (scene.fog as THREE.FogExp2).isFogExp2 ? 'exp2' : 'linear'
  if (warmed.get(renderer) === fog) return
  warmed.set(renderer, fog)
  if (!warm) {
    warm = new THREE.Group()
    const marks = new MarkField()
    marks.set([{ position: { x: 0, y: 0, z: 0 }, color: '#f5a524', index: 1 }])
    warm.add(marks.group, sharedLabelSprite('t=0.0s', '#f5a524'))
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]),
      new THREE.LineDashedMaterial({ color: 0x7dd3fc, dashSize: 0.15, gapSize: 0.1, transparent: true, opacity: 0.8 })
    )
    line.computeLineDistances()
    const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), new THREE.MeshBasicMaterial({ color: 0xf5a524, transparent: true, opacity: 0.9 }))
    warm.add(line, chevron)
  }
  for (const o of [warm, ...extra]) void renderer.compileAsync(o, camera, scene).then(() => takeIntoUse(renderer, o), () => undefined)
}
