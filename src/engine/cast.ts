/**
 * Project-bundled custom cast characters (`person.mocap.<key>`) and held props
 * (`prop.custom.<key>`) — pure engine types, sanitization, and missing-cast
 * detection (fork addition; see MODIFICATIONS.md).
 *
 * PURE: no DOM, no three.js, no Node/Electron imports.
 */

import { mocapClip, mocapClipIds } from './mocap/clip'
import { CUSTOM_MOCAP_PREFIX, isMocapAsset, mocapRig } from './mocap/registry'
import { CUSTOM_PROP_PREFIX, isCustomPropAsset, weaponSpec } from './weapons'
import type { ProjectDoc, Scene } from './types'

export type CustomPropKind = 'sword' | 'staff' | 'club' | 'knife' | 'axe' | 'shield' | 'kiteShield' | 'buckler'

export interface CastCharacterEntry {
  key: string
  name: string
  body: 'male' | 'female'
  file: string
  /** Optional explicit assetId (e.g. 'person.mocap.agatha'); defaults to `person.mocap.${key}` in project cast. */
  assetId?: string
  /** Standing height in metres (default: 1.8 for male, 1.7 for female). */
  height?: number
  /** Keep the character's embedded materials and textures instead of grey mannequin plastic. */
  textured?: boolean
}

export interface CastPropEntry {
  key: string
  name: string
  file: string
  kind: CustomPropKind
  /** Optional explicit assetId (must start with 'prop.custom.'); default: `prop.custom.${key}`. */
  assetId?: string
  /** Default holding hand ('L' or 'R'). */
  hand?: 'L' | 'R'
  twoHanded?: boolean
  /** Model-space grip point [x, y, z] in glTF metres (Y-up). */
  grip: [number, number, number]
  /** Model-space tip / boss face point [x, y, z] in glTF metres (Y-up). */
  tip: [number, number, number]
  /** Optional off-hand grip point [x, y, z] for two-handed weapons. */
  support?: [number, number, number]
  /** Total height in metres (auto-measured from GLB bounds if omitted). */
  height?: number
  /** Mass in kg (defaults by kind). */
  mass?: number
  /** Shield radius / half-width in metres (defaults by kind). */
  radius?: number
}

export interface CastClipEntry {
  /** Clip id referenced by `ActorMark.clip.id` (e.g. 'c0', 'agatha_flip'). */
  key: string
  /** Project-relative path under cast/ (e.g. 'cast/c0.fbx'). */
  file: string
  /** Optional display name. */
  name?: string
  /** Optional grouping label (e.g. 'Three pushes'). */
  group?: string
  /** Source character name, key, or assetId whose A-rest the FBX was authored on (default: male bot). */
  character?: string
  /** Sampling frame rate (default 30). */
  fps?: number
  loop?: boolean
  inPlace?: boolean
}

export interface ProjectCast {
  /** Project-relative paths under cast/ (e.g. 'cast/agatha_mixamo.glb'). */
  characters?: CastCharacterEntry[]
  /** Project-relative paths under cast/ (e.g. 'cast/wooden-sword.glb'). */
  props?: CastPropEntry[]
  /** Project-relative paths under cast/ for custom FBX animation clips (e.g. 'cast/c0.fbx'). */
  clips?: CastClipEntry[]
}

export interface MissingCastItem {
  assetId: string
  kind: 'character' | 'prop' | 'clip'
  entityIds: string[]
  expectedFile?: string
}

const VALID_PROP_KINDS = new Set<CustomPropKind>(['sword', 'staff', 'club', 'knife', 'axe', 'shield', 'kiteShield', 'buckler'])

function vec3(v: unknown): [number, number, number] | null {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? [v[0] as number, v[1] as number, v[2] as number]
    : null
}

/** Asset ID a bundled character registers under. */
export function castCharacterAssetId(c: CastCharacterEntry): string {
  return c.assetId && c.assetId.startsWith(CUSTOM_MOCAP_PREFIX) ? c.assetId : `${CUSTOM_MOCAP_PREFIX}${c.key}`
}

/** Asset ID a bundled prop registers under. */
export function castPropAssetId(p: CastPropEntry): string {
  return p.assetId && p.assetId.startsWith(CUSTOM_PROP_PREFIX) ? p.assetId : `${CUSTOM_PROP_PREFIX}${p.key}`
}

/** Sanitize an array of character entries; drops malformed records and (when given) non-portable paths. */
export function sanitizeCastCharacters(raw: unknown, normalizePath?: (p: string) => string | null): CastCharacterEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CastCharacterEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const c = item as Partial<CastCharacterEntry>
    if (typeof c.key !== 'string' || !c.key.trim() || typeof c.name !== 'string' || !c.name.trim()) continue
    if (c.body !== 'male' && c.body !== 'female') continue
    if (typeof c.file !== 'string' || !c.file.trim()) continue
    const file = normalizePath ? normalizePath(c.file) : c.file
    if (!file) continue
    const assetId = typeof c.assetId === 'string' && c.assetId.startsWith(CUSTOM_MOCAP_PREFIX) ? c.assetId : undefined
    const dedupeKey = assetId ?? c.key
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    out.push({
      key: c.key,
      name: c.name,
      body: c.body,
      file,
      ...(assetId ? { assetId } : {}),
      ...(typeof c.height === 'number' && Number.isFinite(c.height) && c.height > 0 ? { height: c.height } : {}),
      ...(typeof c.textured === 'boolean' ? { textured: c.textured } : {})
    })
  }
  return out
}

/** Sanitize an array of custom prop entries; drops malformed records and (when given) non-portable paths. */
export function sanitizeCastProps(raw: unknown, normalizePath?: (p: string) => string | null): CastPropEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CastPropEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const p = item as Partial<CastPropEntry>
    if (typeof p.key !== 'string' || !p.key.trim() || typeof p.name !== 'string' || !p.name.trim()) continue
    if (typeof p.file !== 'string' || !p.file.trim()) continue
    if (!VALID_PROP_KINDS.has(p.kind as CustomPropKind)) continue
    const grip = vec3(p.grip)
    const tip = vec3(p.tip)
    if (!grip || !tip) continue
    const file = normalizePath ? normalizePath(p.file) : p.file
    if (!file) continue
    const assetId = typeof p.assetId === 'string' && p.assetId.startsWith(CUSTOM_PROP_PREFIX) ? p.assetId : undefined
    const dedupeKey = assetId ?? p.key
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const support = vec3(p.support)
    out.push({
      key: p.key,
      name: p.name,
      file,
      kind: p.kind as CustomPropKind,
      ...(assetId ? { assetId } : {}),
      ...(p.hand === 'L' || p.hand === 'R' ? { hand: p.hand } : {}),
      ...(typeof p.twoHanded === 'boolean' ? { twoHanded: p.twoHanded } : {}),
      grip,
      tip,
      ...(support ? { support } : {}),
      ...(typeof p.height === 'number' && Number.isFinite(p.height) && p.height > 0 ? { height: p.height } : {}),
      ...(typeof p.mass === 'number' && Number.isFinite(p.mass) && p.mass > 0 ? { mass: p.mass } : {}),
      ...(typeof p.radius === 'number' && Number.isFinite(p.radius) && p.radius > 0 ? { radius: p.radius } : {})
    })
  }
  return out
}

/** Sanitize an array of custom animation clip entries; drops malformed records and non-portable paths. */
export function sanitizeCastClips(raw: unknown, normalizePath?: (p: string) => string | null): CastClipEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CastClipEntry[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const c = item as Partial<CastClipEntry>
    if (typeof c.key !== 'string' || !c.key.trim()) continue
    if (typeof c.file !== 'string' || !c.file.trim()) continue
    const file = normalizePath ? normalizePath(c.file) : c.file
    if (!file) continue
    const key = c.key.trim()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      key,
      file,
      ...(typeof c.name === 'string' && c.name.trim() ? { name: c.name.trim() } : {}),
      ...(typeof c.group === 'string' && c.group.trim() ? { group: c.group.trim() } : {}),
      ...(typeof c.character === 'string' && c.character.trim() ? { character: c.character.trim() } : {}),
      ...(typeof c.fps === 'number' && Number.isFinite(c.fps) && c.fps > 0 ? { fps: c.fps } : {}),
      ...(typeof c.loop === 'boolean' ? { loop: c.loop } : {}),
      ...(typeof c.inPlace === 'boolean' ? { inPlace: c.inPlace } : {})
    })
  }
  return out
}

/** Sanitize `ProjectDoc.cast`, returning undefined when empty so legacy projects serialize identically. */
export function sanitizeProjectCast(raw: unknown, normalizePath: (p: string) => string | null): ProjectCast | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as { characters?: unknown; props?: unknown; clips?: unknown }
  const characters = sanitizeCastCharacters(obj.characters, normalizePath)
  const props = sanitizeCastProps(obj.props, normalizePath)
  const clips = sanitizeCastClips(obj.clips, normalizePath)
  if (characters.length === 0 && props.length === 0 && clips.length === 0) return undefined
  return {
    ...(characters.length > 0 ? { characters } : {}),
    ...(props.length > 0 ? { props } : {}),
    ...(clips.length > 0 ? { clips } : {})
  }
}

/** Every custom character (`person.mocap.<key>`), custom prop (`prop.custom.<key>`), and mocap clip id referenced across a project. */
export function referencedCastAssets(doc: ProjectDoc): { characters: string[]; props: string[]; clips: string[] } {
  const chars = new Set<string>()
  const props = new Set<string>()
  const clips = new Set<string>()
  for (const scene of doc.scenes) {
    const mocapEnts = new Set<string>()
    for (const e of scene.entities) {
      if (e.assetId.startsWith(CUSTOM_MOCAP_PREFIX)) chars.add(e.assetId)
      else if (isCustomPropAsset(e.assetId)) props.add(e.assetId)
      if (isMocapAsset(e.assetId)) mocapEnts.add(e.id)
    }
    for (const take of scene.blocking) {
      for (const track of take.tracks) {
        if (!mocapEnts.has(track.entityId)) continue
        for (const m of track.marks) {
          if (m.clip?.id) clips.add(m.clip.id)
        }
      }
    }
  }
  return { characters: [...chars].sort(), props: [...props].sort(), clips: [...clips].sort() }
}

/**
 * Pure anti-grey-fallback detector: lists every custom character (`person.mocap.<key>`)
 * not currently registered in `mocapRig()`, every custom held prop (`prop.custom.<key>`)
 * not currently registered in `weaponSpec()`, and every missing mocap clip referenced
 * on visible mocap performers (when bundled in `doc.cast.clips`, when the clip library
 * is loaded, or when referenced on a custom `person.mocap.<key>`).
 */
export function missingCast(scene: Scene, doc?: ProjectDoc): MissingCastItem[] {
  const charFile = new Map<string, string>()
  const propFile = new Map<string, string>()
  const clipFile = new Map<string, string>()
  for (const c of doc?.cast?.characters ?? []) charFile.set(castCharacterAssetId(c), c.file)
  for (const p of doc?.cast?.props ?? []) propFile.set(castPropAssetId(p), p.file)
  for (const cl of doc?.cast?.clips ?? []) clipFile.set(cl.key, cl.file)

  const byKey = new Map<string, MissingCastItem>()
  const visibleEnts = new Map<string, { assetId: string }>()
  for (const e of scene.entities) {
    if (e.excludeFromExport) continue
    visibleEnts.set(e.id, e)
    let kind: 'character' | 'prop' | null = null
    if (e.assetId.startsWith(CUSTOM_MOCAP_PREFIX) && !mocapRig(e.assetId)) kind = 'character'
    else if (isCustomPropAsset(e.assetId) && !weaponSpec(e.assetId)) kind = 'prop'
    if (!kind) continue
    const mapKey = `${kind}:${e.assetId}`
    const existing = byKey.get(mapKey)
    if (existing) {
      existing.entityIds.push(e.id)
    } else {
      const expectedFile = kind === 'character' ? charFile.get(e.assetId) : propFile.get(e.assetId)
      byKey.set(mapKey, {
        assetId: e.assetId,
        kind,
        entityIds: [e.id],
        ...(expectedFile ? { expectedFile } : {})
      })
    }
  }

  const anyClipLoaded = mocapClipIds().length > 0
  for (const take of scene.blocking) {
    for (const track of take.tracks) {
      const ent = visibleEnts.get(track.entityId)
      if (!ent || !isMocapAsset(ent.assetId)) continue
      const isCustomBot = ent.assetId.startsWith(CUSTOM_MOCAP_PREFIX)
      for (const m of track.marks) {
        const clipId = m.clip?.id
        if (!clipId || mocapClip(clipId)) continue
        const expectedFile = clipFile.get(clipId)
        if (!expectedFile && !anyClipLoaded && !isCustomBot) continue
        const mapKey = `clip:${clipId}`
        const existing = byKey.get(mapKey)
        if (existing) {
          if (!existing.entityIds.includes(track.entityId)) existing.entityIds.push(track.entityId)
        } else {
          byKey.set(mapKey, {
            assetId: clipId,
            kind: 'clip',
            entityIds: [track.entityId],
            ...(expectedFile ? { expectedFile } : {})
          })
        }
      }
    }
  }

  return [...byKey.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.assetId.localeCompare(b.assetId))
}

/** Human-readable strict-export error naming every missing cast asset/clip and expected file path. */
export function formatMissingCastError(items: MissingCastItem[]): string {
  const parts = items.map((m) => {
    const tag = m.kind === 'clip' ? `clip:${m.assetId}` : m.assetId
    return m.expectedFile ? `${tag} (expected ${m.expectedFile})` : tag
  })
  return `Cannot export with missing custom cast models or clips (would fall back to placeholders): ${parts.join(', ')}. Run pack_project_cast or bundle files under cast/ (or pass allowFallback: true).`
}
