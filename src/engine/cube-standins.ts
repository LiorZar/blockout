// Fork addition (2026): Cube stand-ins mode for video-model guides (flat-coloured body-sized boxes with a pale top-front facing edge + colour-to-character map); see MODIFICATIONS.md.
/**
 * When Cube Stand-Ins mode is enabled on a scene or export, every cast
 * performer renders as a sharp-edged, flat-coloured rectangular box sized to
 * its body on the exact same marks and heading, with a pale top-front (-Z)
 * edge mark indicating facing direction. Video models (MAGI-2, H3 Max, LTX,
 * etc.) cleanly replace every coloured box with the referenced character when
 * given the accompanying `cube_map.json` + prompt Reference Key.
 *
 * PURE: no DOM / three.js / Electron.
 */

import { assetSpec, entityHeight } from './assets'
import { personDims } from './skeleton'
import type { Entity, Scene, Shot } from './types'

export interface CubePaletteEntry {
  name: string
  hex: string
}

/** High-contrast named colours (ordered to match the proven s5-beat1-cubes palette). */
export const CUBE_PALETTE: readonly CubePaletteEntry[] = [
  { name: 'blue', hex: '#1976FF' },
  { name: 'orange', hex: '#FF7000' },
  { name: 'violet', hex: '#903DE8' },
  { name: 'red', hex: '#EF303A' },
  { name: 'turquoise', hex: '#00D1BC' },
  { name: 'lime', hex: '#91DE26' },
  { name: 'pink', hex: '#F735BC' },
  { name: 'yellow', hex: '#FFEA27' },
  { name: 'coral', hex: '#FF5A5F' },
  { name: 'cyan', hex: '#00B4D8' },
  { name: 'amber', hex: '#F59E0B' },
  { name: 'emerald', hex: '#10B981' },
  { name: 'indigo', hex: '#6366F1' },
  { name: 'crimson', hex: '#E11D48' },
  { name: 'teal', hex: '#14B8A6' },
  { name: 'gold', hex: '#EAB308' }
]

export interface CubeBounds {
  w: number
  h: number
  d: number
}

export interface CubeStandInEntry {
  slot: number
  entityId: string
  name: string
  assetId: string
  colour: string
  hex: string
  /** World-space [width, height, depth] in metres (X, Y, Z). */
  dimensions: [number, number, number]
}

export interface CubeMapDocument {
  version: 1
  sceneId: string
  sceneName: string
  shotId: string
  shotName: string
  facingMark: string
  characters: CubeStandInEntry[]
}

const HEX_RE = /^#([0-9a-fA-F]{6})$/
const round4 = (n: number): number => Math.round(n * 10000) / 10000

/** Whether an entity participates as a coloured cube stand-in when cube mode is active. */
export function isCubeStandInEntity(e: Entity): boolean {
  if (e.excludeFromExport || e.heldBy) return false
  if (e.cubeStandIn === true) return true
  if (e.cubeStandIn === false) return false
  return e.assetId.startsWith('person.') || e.assetId.startsWith('animal.')
}

/** Resolve a palette name (e.g. "blue") or "#RRGGBB" hex string into `{ name, hex }`. */
export function resolveCubeColor(raw: string): CubePaletteEntry | null {
  const s = raw.trim()
  if (!s) return null
  const byName = CUBE_PALETTE.find((p) => p.name.toLowerCase() === s.toLowerCase())
  if (byName) return byName
  const normalizedHex = s.startsWith('#') ? s : `#${s}`
  if (!HEX_RE.test(normalizedHex)) return null
  const upper = normalizedHex.toUpperCase()
  const exact = CUBE_PALETTE.find((p) => p.hex.toUpperCase() === upper)
  if (exact) return exact
  return { name: nearestColorName(upper), hex: upper }
}

function hexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

function nearestColorName(hex: string): string {
  const [r, g, b] = hexRgb(hex)
  let best = CUBE_PALETTE[0]!.name
  let bestD = Infinity
  for (const p of CUBE_PALETTE) {
    const [pr, pg, pb] = hexRgb(p.hex)
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2
    if (d < bestD) {
      bestD = d
      best = p.name
    }
  }
  return best
}

/**
 * Compute world-space `[width, height, depth]` (X, Y, Z in metres) sized to
 * the entity's body (or loaded custom mesh bounds when provided for non-person
 * stand-ins like birds/animals).
 */
export function cubeStandInSize(
  e: Entity,
  customBounds?: CubeBounds
): [number, number, number] {
  const scale = e.transform.scale > 0 && Number.isFinite(e.transform.scale) ? e.transform.scale : 1
  if (customBounds && customBounds.w > 0.02 && customBounds.h > 0.02 && customBounds.d > 0.02) {
    return [
      round4(customBounds.w * scale),
      round4(customBounds.h * scale),
      round4(customBounds.d * scale)
    ]
  }
  if (e.assetId.startsWith('person.')) {
    const dims = personDims(e.assetId, e.params)
    const h = dims.H * scale
    // Use anatomical shoulder span (2 * shoulderX + deltoid margin) rather than raw
    // skin-mesh bodyW, which flared tunics/cloaks inflate into overly wide slabs.
    const rawW = dims.shoulderX * 2 + dims.H * 0.08
    const baseW = Math.min(dims.H * 0.42, Math.max(0.36, rawW))
    const baseD = Math.min(dims.H * 0.26, Math.max(0.24, baseW * 0.62))
    return [round4(baseW * scale), round4(h), round4(baseD * scale)]
  }
  const h = Math.max(0.25, entityHeight(e.assetId, scale, e.params))
  const spec = assetSpec(e.assetId)
  const w = Math.max(0.25, (spec.category === 'animals' ? h * 0.65 : h * 0.55))
  const d = Math.max(0.22, w * 0.72)
  return [round4(w), round4(h), round4(d)]
}

/**
 * Deterministic colour-to-character map for a scene: every qualifying cast
 * entity gets a unique high-contrast colour (honouring explicit `entity.cubeColor`
 * first) and body-fitted box dimensions.
 */
export function buildCubeMap(
  scene: Scene,
  boundsByEntity?: ReadonlyMap<string, CubeBounds>
): CubeStandInEntry[] {
  const standIns = scene.entities.filter(isCubeStandInEntity)
  const usedHex = new Set<string>()
  const explicit = new Map<string, CubePaletteEntry>()

  for (const e of standIns) {
    if (typeof e.cubeColor === 'string') {
      const resolved = resolveCubeColor(e.cubeColor)
      if (resolved) {
        explicit.set(e.id, resolved)
        usedHex.add(resolved.hex.toUpperCase())
      }
    }
  }

  let paletteIdx = 0
  const pickNext = (): CubePaletteEntry => {
    for (let tries = 0; tries < CUBE_PALETTE.length; tries++) {
      const cand = CUBE_PALETTE[(paletteIdx + tries) % CUBE_PALETTE.length]!
      if (!usedHex.has(cand.hex.toUpperCase())) {
        paletteIdx = (paletteIdx + tries + 1) % CUBE_PALETTE.length
        usedHex.add(cand.hex.toUpperCase())
        return cand
      }
    }
    const cand = CUBE_PALETTE[paletteIdx % CUBE_PALETTE.length]!
    paletteIdx = (paletteIdx + 1) % CUBE_PALETTE.length
    return cand
  }

  return standIns.map((e, i) => {
    const color = explicit.get(e.id) ?? pickNext()
    const dims = cubeStandInSize(e, boundsByEntity?.get(e.id))
    return {
      slot: i + 1,
      entityId: e.id,
      name: e.label?.text || e.name,
      assetId: e.assetId,
      colour: color.name,
      hex: color.hex,
      dimensions: dims
    }
  })
}

export function buildCubeMapDocument(
  scene: Scene,
  shot: Shot,
  entriesOrBounds?: CubeStandInEntry[] | ReadonlyMap<string, CubeBounds>
): CubeMapDocument {
  const characters = Array.isArray(entriesOrBounds)
    ? entriesOrBounds
    : buildCubeMap(scene, entriesOrBounds)
  return {
    version: 1,
    sceneId: scene.id,
    sceneName: scene.name,
    shotId: shot.id,
    shotName: shot.name,
    facingMark: 'pale top-front edge (-Z)',
    characters
  }
}

/** Reference Key block appended to `prompt.txt` when exporting cube stand-ins. */
export function formatCubeMapPrompt(entries: CubeStandInEntry[]): string {
  if (entries.length === 0) return ''
  const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s)
  const lines = [
    'Each coloured box stands for one living performer. Replace every box completely from the first frame, even in the distance. The pale top-front edge indicates the front. Discard the boxes, their colours, edge marks and rectangular shadows:'
  ]
  for (const c of entries) {
    const [w, h, d] = c.dimensions
    lines.push(`- ${cap(c.colour)} (${c.hex}) = ${c.name} (${w.toFixed(2)} x ${h.toFixed(2)} x ${d.toFixed(2)} m)`)
  }
  return lines.join('\n')
}
