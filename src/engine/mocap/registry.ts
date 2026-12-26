/**
 * The registered mocap bodies (fork addition; see MODIFICATIONS.md). The
 * renderer reads Y Bot and X Bot out of the user's local Mixamo library and
 * registers them here; until then (or with no library) a bot id stands in as
 * the matching studio mannequin everywhere, so nothing breaks and old
 * projects open. `mocapVersion` changes on every registration, for caches.
 *
 * PURE: no DOM / three.js / Electron. State is set once at startup (before
 * exports, which wait for the library), never on the `state(t)` path.
 */

import { assetSpec, clearDynamicAssets, registerDynamicAsset } from '../assets'
import type { PersonDims } from '../skeleton'
import { builtRig, clampBuild } from './build'
import { fitMocapRig, type MocapRig, type MocapSource } from './rig'

/** The bots and the studio mannequin each stands in as. */
export const MOCAP_STAND_IN: Readonly<Record<string, string>> = {
  'person.mocapMale': 'person.mannequinMale',
  'person.mocapFemale': 'person.mannequinFemale'
}

/** Prefix for custom Mixamo-rigged characters loaded from the local library. */
export const CUSTOM_MOCAP_PREFIX = 'person.mocap.'

export interface MocapBodyMeta {
  name?: string
  body?: 'male' | 'female'
  height?: number
  textured?: boolean
}

export type CastScope = 'global' | 'project'

const IDS = new Set(Object.keys(MOCAP_STAND_IN))
const GLOBAL_RIGS = new Map<string, { rig: MocapRig; meta?: MocapBodyMeta }>()
const PROJECT_RIGS = new Map<string, { rig: MocapRig; meta?: MocapBodyMeta }>()
const RIGS = new Map<string, MocapRig>()
const META = new Map<string, MocapBodyMeta>()
let version = 0

function rebuildRigs(): void {
  RIGS.clear()
  META.clear()
  clearDynamicAssets(CUSTOM_MOCAP_PREFIX)
  const applyEntry = (assetId: string, entry: { rig: MocapRig; meta?: MocapBodyMeta }): void => {
    RIGS.set(assetId, entry.rig)
    if (entry.meta) META.set(assetId, entry.meta)
    else META.delete(assetId)
    if (assetId.startsWith(CUSTOM_MOCAP_PREFIX)) {
      const body = entry.meta?.body ?? 'male'
      const height = entry.meta?.height && entry.meta.height > 0 ? entry.meta.height : body === 'female' ? 1.7 : 1.8
      const name = entry.meta?.name ?? assetId.slice(CUSTOM_MOCAP_PREFIX.length)
      registerDynamicAsset({
        id: assetId,
        name,
        category: 'people',
        height,
        footprint: body === 'female' ? 0.28 : 0.3,
        speedScale: 1,
        motion: 'biped',
        promptNoun: name
      })
    }
  }
  for (const [id, entry] of GLOBAL_RIGS) applyEntry(id, entry)
  // Project-bundled cast overrides same-key machine-local global entries.
  for (const [id, entry] of PROJECT_RIGS) applyEntry(id, entry)
  version++
}

export function isMocapAsset(assetId: string): boolean {
  return IDS.has(assetId) || assetId.startsWith(CUSTOM_MOCAP_PREFIX)
}

export function mocapBodyMeta(assetId: string): MocapBodyMeta | undefined {
  return META.get(assetId)
}

/** Fit and register a bot from its source (throws on a skeleton that isn't Mixamo's). */
export function registerMocapBody(assetId: string, src: MocapSource, meta?: MocapBodyMeta, scope: CastScope = 'global'): MocapRig {
  if (!isMocapAsset(assetId)) throw new Error(`${assetId} isn't a mocap body`)
  const custom = assetId.startsWith(CUSTOM_MOCAP_PREFIX)
  const body = meta?.body ?? (assetId === 'person.mocapFemale' ? 'female' : 'male')
  const height = meta?.height && meta.height > 0 ? meta.height : custom ? (body === 'female' ? 1.7 : 1.8) : assetSpec(assetId).height
  const rig = fitMocapRig(src, height)
  const bucket = scope === 'project' ? PROJECT_RIGS : GLOBAL_RIGS
  bucket.set(assetId, { rig, meta })
  rebuildRigs()
  return rig
}

/** Drop only project-scoped mocap bodies (restoring any shadowed global entries). */
export function clearProjectMocapBodies(): void {
  if (PROJECT_RIGS.size === 0) return
  PROJECT_RIGS.clear()
  rebuildRigs()
}

/** Fork (qa-fixes, mocap-qa bug 3): the library load in flight (the renderer's), and whether it has ended. */
let loading: Promise<void> | null = null
let loaded = true

/** The renderer's library load: until it ends, bots have bodies but not yet all their clips. */
export function trackMocapLoad(p: Promise<void>): void {
  loading = p
  loaded = false
  void p.then(
    () => {
      if (loading === p) loaded = true
    },
    () => {
      if (loading === p) loaded = true
    }
  )
}

/** Whether no library load is running (it ended, or none started). */
export function mocapLoadDone(): boolean {
  return loaded
}

/** Wait for the library load at most `ms`: true once it has ended, false on the timeout. */
export async function waitForMocap(ms: number): Promise<boolean> {
  if (loaded || !loading) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  const done = await Promise.race([loading.then(() => true, () => true), late])
  clearTimeout(timer)
  return done
}

/** Forget every registered bot (tests). */
export function clearMocapBodies(): void {
  GLOBAL_RIGS.clear()
  PROJECT_RIGS.clear()
  rebuildRigs()
}

export function mocapRig(assetId: string): MocapRig | undefined {
  return RIGS.get(assetId)
}

export function mocapVersion(): number {
  return version
}

/** The asset a body evaluates and renders as: a bot that isn't loaded stands in as its mannequin. */
export function mocapStandIn(assetId: string): string {
  if (!isMocapAsset(assetId) || RIGS.has(assetId)) return assetId
  return MOCAP_STAND_IN[assetId] ?? (META.get(assetId)?.body === 'female' ? 'person.mannequinFemale' : 'person.mannequinMale')
}

/**
 * A loaded bot's dims (height ×0.8..1.2), else undefined. Fork
 * (natural-motion): build ×0.8..1.3 widens the body (`bodyW`, `shoulderX`,
 * `hipX` and the rig's proxies, `build.ts`); build 1 is bit-identical to none.
 */
export function mocapDims(assetId: string, params?: Record<string, number | string>): PersonDims | undefined {
  const base = RIGS.get(assetId)
  if (!base) return undefined
  const h = params?.height
  const k = Math.min(1.2, Math.max(0.8, typeof h === 'number' ? h : 1))
  const w = clampBuild(params?.build)
  const rig = builtRig(base, w)
  const d = rig.dims
  return {
    H: d.H * k,
    s: d.s * k,
    legLen: d.legLen * k,
    headR: d.headR * k,
    torsoLen: d.torsoLen * k,
    bodyW: d.bodyW * k * w,
    shoulderX: d.shoulderX * k * w,
    hipX: d.hipX * k * w,
    shoulderY: d.shoulderY * k,
    upperArmLen: d.upperArmLen * k,
    lowerArmLen: d.lowerArmLen * k,
    upperLegLen: d.upperLegLen * k,
    lowerLegLen: d.lowerLegLen * k,
    baseLean: 0,
    mocap: w === 1 ? { rig, k } : { rig, k, w }
  }
}
