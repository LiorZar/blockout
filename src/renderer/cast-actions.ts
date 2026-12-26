// Fork addition (2026): shared renderer actions for importing and packing project-bundled cast (UI + MCP); see MODIFICATIONS.md.
/**
 * Single source of truth for bundling custom rigged characters (`person.mocap.*`)
 * and custom held props (`prop.custom.*`) into `<Project>.blockout/cast/` and
 * `ProjectDoc.cast`. Called by both the Library / Viewport UI and the MCP
 * control handler so both paths behave identically and commit in one undo step.
 */

import {
  castCharacterAssetId,
  castPropAssetId,
  referencedCastAssets,
  type CastCharacterEntry,
  type CastClipEntry,
  type CastPropEntry,
  type CustomPropKind,
  type ProjectCast
} from '@engine/cast'
import { loadProjectCast } from './mocap/library'
import { saveOpenProject } from './save'
import { useStore } from './store'

export const CUSTOM_PROP_KINDS: readonly CustomPropKind[] = [
  'sword',
  'staff',
  'club',
  'knife',
  'axe',
  'shield',
  'kiteShield',
  'buckler'
]

/** Turn a filename or display name into a safe cast key (lowercase letters, digits, underscores). */
export function slugifyCastKey(raw: string): string {
  const base = raw.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return slug || 'custom_cast'
}

/**
 * Sensible `held-props.md`-compliant default geometry for a newly imported
 * custom held prop (upright on bottom at y=0, blade/top along +Y, shield face
 * facing -Z with rear grip at +Z).
 */
export function defaultPropGeometry(
  kind: CustomPropKind,
  height: number
): {
  hand: 'L' | 'R'
  grip: [number, number, number]
  tip: [number, number, number]
  radius?: number
  mass: number
} {
  const h = Number.isFinite(height) && height > 0.05 ? height : 1.0
  const r3 = (n: number): number => Math.round(n * 1000) / 1000
  if (kind === 'kiteShield') {
    return {
      hand: 'L',
      grip: [0, r3(h * 0.59), 0.068],
      tip: [0, r3(h * 0.625), -0.062],
      radius: r3(h * 0.2),
      mass: 4.5
    }
  }
  if (kind === 'shield') {
    return {
      hand: 'L',
      grip: [0, r3(h * 0.5), 0.06],
      tip: [0, r3(h * 0.5), -0.05],
      radius: r3(h * 0.5),
      mass: 3.0
    }
  }
  if (kind === 'buckler') {
    return {
      hand: 'R',
      grip: [0, r3(h * 0.5), 0.056],
      tip: [0, r3(h * 0.5), -0.048],
      radius: r3(h * 0.5),
      mass: 1.5
    }
  }
  if (kind === 'staff') {
    return {
      hand: 'R',
      grip: [0, r3(h * 0.5), 0],
      tip: [0, r3(h), 0],
      mass: 1.5
    }
  }
  if (kind === 'knife') {
    return {
      hand: 'R',
      grip: [0, r3(h * 0.2), 0],
      tip: [0, r3(h), 0],
      mass: 0.4
    }
  }
  return {
    hand: 'R',
    grip: [0, r3(h * 0.14), 0],
    tip: [0, r3(h), 0],
    mass: kind === 'axe' || kind === 'club' ? 1.8 : 1.2
  }
}

export interface ImportCastCharacterInput {
  sourcePath: string
  key: string
  name?: string
  body: 'male' | 'female'
  height?: number
  textured?: boolean
  undoLabel?: string
}

export interface ImportCastCharacterResult {
  assetId: string
  file: string
  bytes: number
  entry: CastCharacterEntry
}

export async function importCastCharacterInStore(
  input: ImportCastCharacterInput
): Promise<ImportCastCharacterResult> {
  const s = useStore.getState()
  const folder = s.projectFolder
  if (!folder) throw new Error('import_cast_character: save the project to a folder first.')
  const key = input.key.trim()
  if (!input.sourcePath) throw new Error('import_cast_character: sourcePath is required.')
  if (!key) throw new Error('import_cast_character: key is required (e.g. "agatha").')
  if (input.body !== 'male' && input.body !== 'female') {
    throw new Error('import_cast_character: body must be "male" or "female".')
  }
  const name = (input.name ?? key).trim() || key
  const copied = await window.blockout.importCastFile(folder, input.sourcePath)
  const entry: CastCharacterEntry = {
    key,
    name,
    body: input.body,
    file: copied.relativePath,
    ...(input.height && input.height > 0 ? { height: input.height } : {}),
    ...(input.textured !== undefined ? { textured: input.textured } : {})
  }
  const assetId = castCharacterAssetId(entry)
  useStore.getState().mutate(input.undoLabel ?? 'import cast character', (doc) => {
    const cast: ProjectCast = {
      characters: [...(doc.cast?.characters ?? [])],
      ...(doc.cast?.props?.length ? { props: [...doc.cast.props] } : {}),
      ...(doc.cast?.clips?.length ? { clips: [...doc.cast.clips] } : {})
    }
    const idx = cast.characters!.findIndex((c) => castCharacterAssetId(c) === assetId)
    if (idx >= 0) cast.characters![idx] = entry
    else cast.characters!.push(entry)
    doc.cast = cast
  })
  await loadProjectCast(folder, useStore.getState().doc?.cast)
  return { assetId, file: copied.relativePath, bytes: copied.bytes, entry }
}

export interface ImportCustomPropInput {
  sourcePath: string
  key: string
  name?: string
  kind: CustomPropKind
  hand?: 'L' | 'R'
  twoHanded?: boolean
  grip: [number, number, number]
  tip: [number, number, number]
  support?: [number, number, number]
  height?: number
  mass?: number
  radius?: number
  undoLabel?: string
}

export interface ImportCustomPropResult {
  assetId: string
  file: string
  bytes: number
  entry: CastPropEntry
}

export async function importCustomPropInStore(
  input: ImportCustomPropInput
): Promise<ImportCustomPropResult> {
  const s = useStore.getState()
  const folder = s.projectFolder
  if (!folder) throw new Error('import_custom_prop: save the project to a folder first.')
  const key = input.key.trim()
  if (!input.sourcePath) throw new Error('import_custom_prop: sourcePath is required.')
  if (!key) throw new Error('import_custom_prop: key is required (e.g. "wooden_sword").')
  if (!CUSTOM_PROP_KINDS.includes(input.kind)) {
    throw new Error(`import_custom_prop: kind must be one of ${CUSTOM_PROP_KINDS.join(', ')}.`)
  }
  const name = (input.name ?? key).trim() || key
  const copied = await window.blockout.importCastFile(folder, input.sourcePath)
  const entry: CastPropEntry = {
    key,
    name,
    file: copied.relativePath,
    kind: input.kind,
    ...(input.hand ? { hand: input.hand } : {}),
    ...(input.twoHanded !== undefined ? { twoHanded: input.twoHanded } : {}),
    grip: input.grip,
    tip: input.tip,
    ...(input.support ? { support: input.support } : {}),
    ...(input.height && input.height > 0 ? { height: input.height } : {}),
    ...(input.mass && input.mass > 0 ? { mass: input.mass } : {}),
    ...(input.radius && input.radius > 0 ? { radius: input.radius } : {})
  }
  const assetId = castPropAssetId(entry)
  useStore.getState().mutate(input.undoLabel ?? 'import custom prop', (doc) => {
    const cast: ProjectCast = {
      ...(doc.cast?.characters?.length ? { characters: [...doc.cast.characters] } : {}),
      props: [...(doc.cast?.props ?? [])],
      ...(doc.cast?.clips?.length ? { clips: [...doc.cast.clips] } : {})
    }
    const idx = cast.props!.findIndex((p) => castPropAssetId(p) === assetId)
    if (idx >= 0) cast.props![idx] = entry
    else cast.props!.push(entry)
    doc.cast = cast
  })
  await loadProjectCast(folder, useStore.getState().doc?.cast)
  return { assetId, file: copied.relativePath, bytes: copied.bytes, entry }
}

export interface ImportCastClipInput {
  sourcePath: string
  key: string
  name?: string
  group?: string
  character?: string
  fps?: number
  loop?: boolean
  inPlace?: boolean
  undoLabel?: string
}

export interface ImportCastClipResult {
  key: string
  file: string
  bytes: number
  entry: CastClipEntry
}

export async function importCastClipInStore(
  input: ImportCastClipInput
): Promise<ImportCastClipResult> {
  const s = useStore.getState()
  const folder = s.projectFolder
  if (!folder) throw new Error('import_cast_clip: save the project to a folder first.')
  const key = input.key.trim()
  if (!input.sourcePath) throw new Error('import_cast_clip: sourcePath is required.')
  if (!key) throw new Error('import_cast_clip: key is required (e.g. "c0").')
  const copied = await window.blockout.importCastFile(folder, input.sourcePath)
  const entry: CastClipEntry = {
    key,
    file: copied.relativePath,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    ...(input.group?.trim() ? { group: input.group.trim() } : {}),
    ...(input.character?.trim() ? { character: input.character.trim() } : {}),
    ...(input.fps && Number.isFinite(input.fps) && input.fps > 0 ? { fps: input.fps } : {}),
    ...(input.loop !== undefined ? { loop: input.loop } : {}),
    ...(input.inPlace !== undefined ? { inPlace: input.inPlace } : {})
  }
  useStore.getState().mutate(input.undoLabel ?? 'import cast clip', (doc) => {
    const cast: ProjectCast = {
      ...(doc.cast?.characters?.length ? { characters: [...doc.cast.characters] } : {}),
      ...(doc.cast?.props?.length ? { props: [...doc.cast.props] } : {}),
      clips: [...(doc.cast?.clips ?? [])]
    }
    const idx = cast.clips!.findIndex((c) => c.key === key)
    if (idx >= 0) cast.clips![idx] = entry
    else cast.clips!.push(entry)
    doc.cast = cast
  })
  await loadProjectCast(folder, useStore.getState().doc?.cast)
  return { key, file: copied.relativePath, bytes: copied.bytes, entry }
}

export interface PackProjectCastOptions {
  sourceDir?: string
  manifestPath?: string
  save?: boolean
  undoLabel?: string
}

export interface PackProjectCastResult {
  packedCharacters: { assetId: string; file: string; bytes: number }[]
  packedProps: { assetId: string; file: string; bytes: number }[]
  packedClips: { key: string; file: string; bytes: number }[]
  unresolved: string[]
  saved: boolean
}

export async function packProjectCastInStore(
  opts?: PackProjectCastOptions
): Promise<PackProjectCastResult> {
  const s = useStore.getState()
  const folder = s.projectFolder
  const doc = s.doc
  if (!doc) throw new Error('No project open.')
  if (!folder) throw new Error('pack_project_cast: save the project to a folder first.')

  const refs = referencedCastAssets(doc)
  const sourceDir = opts?.sourceDir?.replace(/[\\/]+$/, '')
  const manifestPath = opts?.manifestPath
  const save = opts?.save ?? true

  const externalManifest = manifestPath ? await window.blockout.readCastManifest(manifestPath) : null
  const globalManifest = await window.blockout.mocapList().catch(() => null)
  const extBase = sourceDir ?? (manifestPath ? manifestPath.replace(/[\\/][^\\/]+$/, '') : undefined)
  const joinExt = (base: string, rel: string): string => `${base}/${rel.replace(/^[\\/]+/, '')}`

  const extChars = new Map<string, CastCharacterEntry>()
  const extProps = new Map<string, CastPropEntry>()
  const extClips = new Map<string, CastClipEntry>()
  for (const c of externalManifest?.characters ?? []) extChars.set(castCharacterAssetId(c), c)
  for (const p of externalManifest?.props ?? []) extProps.set(castPropAssetId(p), p)
  for (const cl of externalManifest?.clips ?? []) extClips.set(cl.key, cl)

  const globalChars = new Map<string, CastCharacterEntry>()
  const globalProps = new Map<string, CastPropEntry>()
  for (const c of globalManifest?.characters ?? []) globalChars.set(castCharacterAssetId(c), c)
  for (const p of globalManifest?.props ?? []) globalProps.set(castPropAssetId(p), p)

  const existingChars = new Map<string, CastCharacterEntry>()
  const existingProps = new Map<string, CastPropEntry>()
  const existingClips = new Map<string, CastClipEntry>()
  for (const c of doc.cast?.characters ?? []) existingChars.set(castCharacterAssetId(c), c)
  for (const p of doc.cast?.props ?? []) existingProps.set(castPropAssetId(p), p)
  for (const cl of doc.cast?.clips ?? []) existingClips.set(cl.key, cl)

  const packedCharacters: { assetId: string; file: string; bytes: number }[] = []
  const packedProps: { assetId: string; file: string; bytes: number }[] = []
  const packedClips: { key: string; file: string; bytes: number }[] = []
  const unresolved: string[] = []
  const nextChars = new Map<string, CastCharacterEntry>(existingChars)
  const nextProps = new Map<string, CastPropEntry>(existingProps)
  const nextClips = new Map<string, CastClipEntry>(existingClips)

  for (const assetId of refs.characters) {
    const ext = extChars.get(assetId)
    const glob = globalChars.get(assetId)
    const cur = existingChars.get(assetId)
    let entry: CastCharacterEntry | null = null
    let copied: { relativePath: string; bytes: number } | null = null
    if (ext && extBase) {
      copied = await window.blockout.importCastFile(folder, joinExt(extBase, ext.file))
      entry = { ...ext, file: copied.relativePath }
    } else if (glob) {
      copied = await window.blockout.importCastFile(folder, glob.file, { fromMocap: true })
      entry = { ...glob, file: copied.relativePath }
    } else if (cur) {
      try {
        const buf = await window.blockout.readProjectFile(folder, cur.file)
        copied = { relativePath: cur.file, bytes: buf.byteLength }
        entry = cur
      } catch {
        entry = null
      }
    }
    if (entry && copied) {
      nextChars.set(assetId, entry)
      packedCharacters.push({ assetId, file: copied.relativePath, bytes: copied.bytes })
    } else {
      unresolved.push(assetId)
    }
  }

  for (const assetId of refs.props) {
    const ext = extProps.get(assetId)
    const glob = globalProps.get(assetId)
    const cur = existingProps.get(assetId)
    let entry: CastPropEntry | null = null
    let copied: { relativePath: string; bytes: number } | null = null
    if (ext && extBase) {
      copied = await window.blockout.importCastFile(folder, joinExt(extBase, ext.file))
      entry = { ...ext, file: copied.relativePath }
    } else if (glob) {
      copied = await window.blockout.importCastFile(folder, glob.file, { fromMocap: true })
      entry = { ...glob, file: copied.relativePath }
    } else if (cur) {
      try {
        const buf = await window.blockout.readProjectFile(folder, cur.file)
        copied = { relativePath: cur.file, bytes: buf.byteLength }
        entry = cur
      } catch {
        entry = null
      }
    }
    if (entry && copied) {
      nextProps.set(assetId, entry)
      packedProps.push({ assetId, file: copied.relativePath, bytes: copied.bytes })
    } else {
      unresolved.push(assetId)
    }
  }

  // Bundle referenced custom clips from explicit external manifest (never copies stock global Mixamo clips).
  for (const clipKey of refs.clips) {
    const ext = extClips.get(clipKey)
    const cur = existingClips.get(clipKey)
    let entry: CastClipEntry | null = null
    let copied: { relativePath: string; bytes: number } | null = null
    if (ext && extBase) {
      copied = await window.blockout.importCastFile(folder, joinExt(extBase, ext.file))
      entry = { ...ext, file: copied.relativePath }
    } else if (cur) {
      try {
        const buf = await window.blockout.readProjectFile(folder, cur.file)
        copied = { relativePath: cur.file, bytes: buf.byteLength }
        entry = cur
      } catch {
        entry = null
      }
    }
    if (entry && copied) {
      nextClips.set(clipKey, entry)
      packedClips.push({ key: clipKey, file: copied.relativePath, bytes: copied.bytes })
    } else if (ext || cur) {
      unresolved.push(`clip:${clipKey}`)
    }
  }

  const charsArr = [...nextChars.values()]
  const propsArr = [...nextProps.values()]
  const clipsArr = [...nextClips.values()]
  useStore.getState().mutate(opts?.undoLabel ?? 'pack project cast', (d) => {
    if (charsArr.length > 0 || propsArr.length > 0 || clipsArr.length > 0) {
      d.cast = {
        ...(charsArr.length > 0 ? { characters: charsArr } : {}),
        ...(propsArr.length > 0 ? { props: propsArr } : {}),
        ...(clipsArr.length > 0 ? { clips: clipsArr } : {})
      }
    } else {
      delete d.cast
    }
  })
  await loadProjectCast(folder, useStore.getState().doc?.cast)
  let saved = false
  if (save) {
    const res = await saveOpenProject()
    if (!res.ok) throw new Error(`pack_project_cast: cast bundled, but save failed: ${res.error}`)
    saved = true
  }
  return { packedCharacters, packedProps, packedClips, unresolved, saved }
}
