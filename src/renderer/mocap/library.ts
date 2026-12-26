/**
 * The local Mixamo library in the renderer (fork addition; see
 * MODIFICATIONS.md). At startup `loadMocapLibrary` asks the main process for
 * the manifest; with one, it parses the first male and female character
 * (three's FBXLoader), registers each with the engine as
 * `person.mocapMale` / `person.mocapFemale` and keeps the parsed scene as the
 * template every bot visual clones; then it samples every clip (phase 2) and
 * registers it. Without a library nothing loads and the bots stay hidden.
 * `mocapReady` resolves once loading is over (exports wait for it),
 * `onMocapLoaded` / `useMocapLoaded` tell the scene and the panels.
 */

import { useSyncExternalStore } from 'react'
import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { castCharacterAssetId, type ProjectCast } from '@engine/cast'
import { mocapClip, mocapClipIds, registerMocapClip, type MocapClipSource } from '@engine/mocap/clip'
import { clipWarp } from '@engine/mocap/gait-clips'
import {
  clearProjectMocapBodies,
  CUSTOM_MOCAP_PREFIX,
  isMocapAsset,
  mocapLoadDone,
  mocapRig,
  registerMocapBody,
  trackMocapLoad,
  type CastScope,
  type MocapBodyMeta
} from '@engine/mocap/registry'
import {
  buildCustomWeaponSpec,
  clearProjectCustomWeapons,
  CUSTOM_PROP_PREFIX,
  defaultWeaponPieces,
  registerCustomWeapon
} from '@engine/weapons'
import type { MocapManifest, MocapManifestCharacter, MocapManifestClip, MocapManifestProp } from '../../shared/mocap-library'
import { relayMocap } from '../fight-offthread'
import { clearProjectCustomPropTemplates, registerCustomPropTemplate } from '../viewport/weapon-builders'
import { readClipTake } from './clips'
import type { ClipJob, ClipReply } from './clip-worker'
import { extractMocap, fileUnit, primaryBones } from './extract'

const BODY_ASSET = { male: 'person.mocapMale', female: 'person.mocapFemale' } as const

export interface MocapTemplate {
  /** The parsed character (never shown; visuals clone it). */
  root: THREE.Group
  /** Metres per file unit. */
  unit: number
  name: string
  /** Each mixamorig bone's bind transform under its parent, by name. */
  bindLocal: Map<string, THREE.Matrix4>
  /** Fork (custom avatars): keep embedded materials/textures instead of grey mannequin plastic. */
  textured?: boolean
}

const GLOBAL_TEMPLATES = new Map<string, MocapTemplate>()
const PROJECT_TEMPLATES = new Map<string, MocapTemplate>()
const LISTENERS = new Set<() => void>()
let loading: Promise<void> | null = null
let projectCastLoading: Promise<void> | null = null
let projectCastSeq = 0
let projectCastDone = true
let clips: MocapManifestClip[] = []
let loads = 0
/** Fork (qa-fixes): clips sampled and registered so far. */
let sampled = 0

function activeTemplate(assetId: string): MocapTemplate | undefined {
  return PROJECT_TEMPLATES.get(assetId) ?? GLOBAL_TEMPLATES.get(assetId)
}

function activeTemplateIds(): string[] {
  if (PROJECT_TEMPLATES.size === 0) return [...GLOBAL_TEMPLATES.keys()]
  return [...new Set([...GLOBAL_TEMPLATES.keys(), ...PROJECT_TEMPLATES.keys()])]
}

/** Every bone's bind pose under its parent, from the skinned meshes' bind matrices. */
function bindLocals(root: THREE.Group): Map<string, THREE.Matrix4> {
  root.updateMatrixWorld(true)
  const world = new Map<THREE.Object3D, THREE.Matrix4>()
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    mesh.skeleton.bones.forEach((b, i) => {
      if (!world.has(b)) world.set(b, mesh.bindMatrix.clone().multiply(mesh.skeleton.boneInverses[i]!.clone().invert()))
    })
  })
  const out = new Map<string, THREE.Matrix4>()
  for (const [name, bone] of primaryBones(root)) {
    const parent = bone.parent!
    const pw = world.get(parent) ?? parent.matrixWorld
    out.set(name, new THREE.Matrix4().copy(pw).invert().multiply(world.get(bone) ?? bone.matrixWorld))
  }
  return out
}

/** Parse a character file from the library (`.fbx`, `.glb`, or `.gltf`). */
async function parseCharacter(file: string, buf: ArrayBuffer): Promise<THREE.Group> {
  if (/\.(glb|gltf)$/i.test(file)) {
    const gltf = await new GLTFLoader().parseAsync(buf, '')
    return gltf.scene
  }
  return new FBXLoader().parse(buf, '')
}

/** Resolve the assetId a manifest character registers under (global library). */
function characterAssetId(c: MocapManifestCharacter): string {
  if (c.assetId) return c.assetId
  const base = BODY_ASSET[c.body]
  if (!GLOBAL_TEMPLATES.has(base) && !c.textured) return base
  return `${CUSTOM_MOCAP_PREFIX}${c.key}`
}

/** Register a parsed custom held-prop GLB with the engine, renderer and fight worker. */
export function registerCustomProp(p: MocapManifestProp, root: THREE.Group, scope: CastScope = 'global'): string {
  const assetId = p.assetId ?? `${CUSTOM_PROP_PREFIX}${p.key}`
  const box = new THREE.Box3().setFromObject(root)
  const measured = box.isEmpty() ? 1 : Math.max(0.05, box.max.y - box.min.y)
  const height = p.height ?? measured
  const grip = { x: p.grip[0], y: p.grip[1], z: p.grip[2] }
  const tip = { x: p.tip[0], y: p.tip[1], z: p.tip[2] }
  const support = p.support ? { x: p.support[0], y: p.support[1], z: p.support[2] } : undefined
  const spec = buildCustomWeaponSpec({ assetId, kind: p.kind, hand: p.hand, twoHanded: p.twoHanded, grip, tip, support, mass: p.mass })
  const pieces = defaultWeaponPieces(p.kind, grip, tip, height, p.radius)
  const meta = { name: p.name, height, pieces }
  registerCustomWeapon(spec, meta, scope)
  registerCustomPropTemplate(assetId, root, height, scope)
  relayMocap({ kind: 'weapon', spec, meta, scope })
  return assetId
}

/** Register a parsed character as a bot (the loader's way in, and the tests'). */
export function registerMocapTemplate(
  assetId: string,
  root: THREE.Group,
  name = assetId,
  meta?: MocapBodyMeta,
  scope: CastScope = 'global'
): MocapTemplate {
  const unit = fileUnit(root)
  const src = extractMocap(root, unit)
  registerMocapBody(assetId, src, meta, scope)
  relayMocap({ kind: 'body', assetId, src, ...(meta ? { meta } : {}), scope }) // fork (fight-speed): the fight solver's worker registers it too
  const t: MocapTemplate = { root, unit, name, bindLocal: bindLocals(root), ...(meta?.textured ? { textured: true } : {}) }
  ;(scope === 'project' ? PROJECT_TEMPLATES : GLOBAL_TEMPLATES).set(assetId, t)
  return t
}

export function mocapTemplate(assetId: string): MocapTemplate | undefined {
  return mocapRig(assetId) ? activeTemplate(assetId) : undefined
}

/** Drop only project-scoped custom characters and held props (global library + 125 clips stay cached). */
export function clearProjectCast(): void {
  const had = PROJECT_TEMPLATES.size > 0
  PROJECT_TEMPLATES.clear()
  clearProjectMocapBodies()
  clearProjectCustomWeapons()
  clearProjectCustomPropTemplates()
  relayMocap({ kind: 'clearProject' })
  if (had) notify()
}

/** Load a project's bundled cast characters and props from `<projectFolder>/cast/` into project scope. */
export function loadProjectCast(projectFolder: string | null, cast: ProjectCast | undefined): Promise<void> {
  const seq = ++projectCastSeq
  projectCastDone = false
  const job = (async () => {
    clearProjectCast()
    const chars = cast?.characters ?? []
    const props = cast?.props ?? []
    const api = typeof window !== 'undefined' ? window.blockout : undefined
    if (!projectFolder || !api?.readProjectFile || (chars.length === 0 && props.length === 0)) {
      if (seq === projectCastSeq) projectCastDone = true
      return
    }
    let loadedChars = 0
    let loadedProps = 0
    for (const c of chars) {
      if (seq !== projectCastSeq) return
      const assetId = castCharacterAssetId(c)
      try {
        const buf = await api.readProjectFile(projectFolder, c.file)
        if (seq !== projectCastSeq) return
        const root = await parseCharacter(c.file, buf)
        if (seq !== projectCastSeq) return
        const keepMaterials = c.textured ?? true
        const meta: MocapBodyMeta = {
          name: c.name,
          body: c.body,
          ...(c.height ? { height: c.height } : {}),
          ...(keepMaterials ? { textured: true } : {})
        }
        const t = registerMocapTemplate(assetId, root, c.name, meta, 'project')
        const rig = mocapRig(assetId)!
        loadedChars++
        console.log(`[mocap] project ${c.name} as ${assetId}: ${t.bindLocal.size} bones, ${rig.points.length} floor points, ${rig.capsules.length} capsules`)
      } catch (e) {
        console.warn(`[mocap] project ${c.name} (${c.file}) didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    for (const p of props) {
      if (seq !== projectCastSeq) return
      try {
        const buf = await api.readProjectFile(projectFolder, p.file)
        if (seq !== projectCastSeq) return
        const root = await parseCharacter(p.file, buf)
        if (seq !== projectCastSeq) return
        const assetId = registerCustomProp(p, root, 'project')
        loadedProps++
        console.log(`[mocap] project prop ${p.name} as ${assetId} (${p.kind})`)
      } catch (e) {
        console.warn(`[mocap] project prop ${p.name} (${p.file}) didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (seq !== projectCastSeq) return
    projectCastDone = true
    console.log(`[mocap] project cast: ${loadedChars}/${chars.length} characters, ${loadedProps}/${props.length} props`)
    notify()
    if (sampled > 0) warmClipWarps()
  })()
  projectCastLoading = job
  return job
}

/** The library's clips (phase 2 plays them). */
export function mocapClips(): MocapManifestClip[] {
  return clips
}

/** Fork (speed): parses the clip files off the main thread (clip-worker.ts); null once it can't be used. */
let parser: Worker | null | undefined
const parsing = new Map<number, (src: MocapClipSource | null) => void>()
let jobs = 0

/** A clip file parsed and sampled in the worker; null when it can't be (parse it here then). */
function parseElsewhere(file: ArrayBuffer, opts: ClipJob['opts']): Promise<MocapClipSource | null> {
  if (parser === undefined) {
    try {
      parser = new Worker(new URL('./clip-worker.ts', import.meta.url), { type: 'module' })
      parser.onmessage = (e: MessageEvent<ClipReply>): void => {
        parsing.get(e.data.id)?.('src' in e.data ? e.data.src : null)
        parsing.delete(e.data.id)
      }
      parser.onerror = (): void => {
        parser = null
        for (const done of parsing.values()) done(null)
        parsing.clear()
      }
    } catch {
      parser = null
    }
  }
  const worker = parser
  if (!worker) return Promise.resolve(null)
  return new Promise((resolve) => {
    const id = ++jobs
    parsing.set(id, resolve)
    worker.postMessage({ id, file, opts } satisfies ClipJob)
  })
}

/** Register a sampled clip with the engine and the fight solver's worker. */
function registerClip(id: string, src: MocapClipSource): void {
  registerMocapClip(id, src)
  relayMocap({ kind: 'clip', id, src }) // fork (fight-speed): the fight solver's worker registers it too
}

/** Sample a parsed clip file and register it with the engine (the loader's way in, and the tests'). */
export function registerClipTake(id: string, root: THREE.Object3D, source: string, opts: { fps?: number; loop?: boolean; inPlace?: boolean } = {}): void {
  const t = activeTemplate(source)
  const take = (root as THREE.Object3D & { animations?: THREE.AnimationClip[] }).animations?.[0]
  if (!t || !take) throw new Error(`clip ${id}: ${t ? 'no take in the file' : `${source} isn't loaded`}`)
  registerClip(id, readClipTake(root, take, { unit: t.unit, fps: opts.fps ?? 30, source, loop: opts.loop, inPlace: opts.inPlace }))
}

function notify(): void {
  loads++
  for (const l of LISTENERS) l()
}

/** Load the library once (a missing or broken one leaves the bots hidden). */
export function loadMocapLibrary(): Promise<void> {
  const fresh = !loading
  loading ??= (async () => {
    const api = window.blockout
    let manifest: MocapManifest | null = null
    try {
      manifest = (await api?.mocapList?.()) ?? null
    } catch {
      manifest = null
    }
    if (!manifest) return
    clips = manifest.clips
    const byName = new Map<string, string>()
    for (const c of manifest.characters) {
      const assetId = characterAssetId(c)
      if (GLOBAL_TEMPLATES.has(assetId)) continue
      try {
        const root = await parseCharacter(c.file, await api.mocapRead(c.file))
        const isCustom = assetId.startsWith(CUSTOM_MOCAP_PREFIX)
        const keepMaterials = c.textured ?? isCustom
        const meta: MocapBodyMeta | undefined =
          isCustom || c.height || keepMaterials
            ? { name: c.name, body: c.body, ...(c.height ? { height: c.height } : {}), ...(keepMaterials ? { textured: true } : {}) }
            : undefined
        const t = registerMocapTemplate(assetId, root, c.name, meta, 'global')
        if (!byName.has(c.name)) byName.set(c.name, assetId)
        const rig = mocapRig(assetId)!
        console.log(`[mocap] ${c.name} as ${assetId}: ${t.bindLocal.size} bones, ${rig.points.length} floor points, ${rig.capsules.length} capsules`)
      } catch (e) {
        console.warn(`[mocap] ${c.name} (${c.file}) didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    for (const p of manifest.props ?? []) {
      try {
        const root = await parseCharacter(p.file, await api.mocapRead(p.file))
        const assetId = registerCustomProp(p, root, 'global')
        console.log(`[mocap] prop ${p.name} as ${assetId} (${p.kind})`)
      } catch (e) {
        console.warn(`[mocap] prop ${p.name} (${p.file}) didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    notify()
    // Phase 2: the clips, each sampled once into plain data (bots play them from the engine).
    let ok = 0
    for (const c of manifest.clips) {
      const source = (c.character && byName.get(c.character)) || BODY_ASSET.male
      const srcTpl = GLOBAL_TEMPLATES.get(source)
      if (!srcTpl) continue
      try {
        const file = await api.mocapRead(c.file)
        const src = await parseElsewhere(file, { unit: srcTpl.unit, fps: c.fps ?? 30, source, loop: c.loop, inPlace: c.inPlace })
        if (src) registerClip(c.key, src)
        else registerClipTake(c.key, new FBXLoader().parse(file, ''), source, { fps: c.fps, loop: c.loop, inPlace: c.inPlace })
        ok++
        sampled++
      } catch (e) {
        console.warn(`[mocap] clip ${c.key} (${c.file}) didn't load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    parser?.terminate()
    parser = undefined
    console.log(`[mocap] library: ${manifest.characters.length} characters, ${manifest.clips.length} clips, ${ok} sampled`)
    notify()
    warmClipWarps()
  })()
  // Fork (qa-fixes, mocap-qa bug 3): tools that cast or move bots wait for it (control/handler.ts, store.ts fightNotice).
  if (fresh) trackMocapLoad(loading)
  return loading
}

/**
 * Fork (main-thread): each bot's in-place loops measured for travel (`clipWarp`, cached) one per idle slice once the
 * library is in, so the first frame that plays one (a staged fight's commit) doesn't measure it. The same numbers,
 * earlier.
 */
function warmClipWarps(): void {
  if (typeof requestIdleCallback !== 'function') return
  const jobs = activeTemplateIds().flatMap((assetId) => mocapClipIds().map((id) => [assetId, mocapClip(id)!] as const)).filter(([, c]) => c.inPlace)
  const step = (): void => {
    const job = jobs.shift()
    if (!job) return
    const rig = mocapRig(job[0])
    if (rig) clipWarp({ rig, k: 1 }, job[1], job[0])
    requestIdleCallback(step)
  }
  requestIdleCallback(step)
}

/** Fork (qa-fixes): whether the library and active project cast have finished loading, the bots loaded and the clips sampled. */
export function mocapStatus(): { ready: boolean; bots: string[]; clips: number } {
  return { ready: mocapLoadDone() && projectCastDone, bots: activeTemplateIds(), clips: sampled }
}

/** Resolves when both the machine-local Mixamo library and the open project's bundled cast have loaded. */
export function mocapReady(): Promise<void> {
  if (!loading && !projectCastLoading) return Promise.resolve()
  return Promise.all([loading ?? Promise.resolve(), projectCastLoading ?? Promise.resolve()]).then(() => undefined)
}

/** Resolves when the open project's bundled cast has finished loading. */
export function projectCastReady(): Promise<void> {
  return projectCastLoading ?? Promise.resolve()
}

/** Alias of `mocapReady()` awaiting both global Mixamo library and project-bundled cast. */
export function allCastReady(): Promise<void> {
  return mocapReady()
}

export function onMocapLoaded(cb: () => void): () => void {
  LISTENERS.add(cb)
  return () => LISTENERS.delete(cb)
}

/** Re-renders a panel when the library or project cast loads; true once any bot is available. */
export function useMocapLoaded(): boolean {
  useSyncExternalStore(onMocapLoaded, () => loads)
  return GLOBAL_TEMPLATES.size > 0 || PROJECT_TEMPLATES.size > 0
}

/** A bot asset the user can place right now. */
export function mocapAvailable(assetId: string): boolean {
  return !!mocapTemplate(assetId)
}

/** Whether pickers and list_assets offer an asset: everything but a bot that isn't loaded. */
export function assetListed(assetId: string): boolean {
  return !isMocapAsset(assetId) || mocapAvailable(assetId)
}

/** The male / female body pairs the Fight Director and the Choreographer spawn; Mocap only with the library. */
export const BODY_SETS: { id: 'classic' | 'mannequin' | 'mocap'; name: string; assets?: [string, string] }[] = [
  { id: 'classic', name: 'Classic' },
  { id: 'mannequin', name: 'Mannequin', assets: ['person.mannequinMale', 'person.mannequinFemale'] },
  { id: 'mocap', name: 'Mocap (Mixamo)', assets: ['person.mocapMale', 'person.mocapFemale'] }
]

export type BodySetId = (typeof BODY_SETS)[number]['id']

/** The body sets on offer now, and the default: Mocap when the library has loaded. */
export function bodySets(loaded: boolean): { sets: typeof BODY_SETS; preferred: BodySetId } {
  return { sets: BODY_SETS.filter((b) => b.id !== 'mocap' || loaded), preferred: loaded ? 'mocap' : 'classic' }
}
