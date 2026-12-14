// Fork addition (2026): the floor-plan set kit (walls with openings cut, blocks); see MODIFICATIONS.md.
/**
 * The set kit a floor plan builds into (floor-plan.ts). `set.wall` is one
 * plan wall: a box `length` long along its local X, `thickness` deep and
 * `height` tall, origin at the floor centre, with the plan's doors, arches
 * and windows cut out of it (`params.cuts`, "at,w,bottom,top;…", `at`
 * measured from the wall's centre along its X). `set.block` is a plan piece
 * Blockout has no model for: a box or cylinder `w × h × d`.
 *
 * `wallPieces` lists a wall's boxes as plain data; the renderer draws them
 * (renderer/viewport/set-kit.ts) and tests read them here.
 *
 * PURE: no DOM / three.js / Electron, no randomness.
 */

export const SET_WALL = 'set.wall'
export const SET_BLOCK = 'set.block'

export interface WallCut {
  /** Centre of the opening along the wall's X, from the wall's centre (m). */
  at: number
  /** Opening width (m). */
  w: number
  /** Opening bottom and top above the floor (m). */
  bottom: number
  top: number
}

export interface WallBox {
  x0: number
  x1: number
  y0: number
  y1: number
}

export interface WallParams {
  length: number
  thickness: number
  height: number
  cuts: string
}

export interface BlockParams {
  w: number
  d: number
  h: number
  shape: 'box' | 'cylinder'
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v))
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function parseCuts(s: string | number | undefined): WallCut[] {
  if (typeof s !== 'string' || !s.trim()) return []
  const out: WallCut[] = []
  for (const part of s.split(';')) {
    const v = part.split(',').map((x) => parseFloat(x))
    if (v.length < 4 || v.slice(0, 4).some((x) => !Number.isFinite(x))) continue
    out.push({ at: v[0]!, w: v[1]!, bottom: v[2]!, top: v[3]! })
  }
  return out
}

export function formatCuts(c: WallCut[]): string {
  return c.map((k) => [k.at, k.w, k.bottom, k.top].map((v) => String(r3(v))).join(',')).join(';')
}

/** A wall's boxes: full-height segments between the gaps, then each gap's lintel and sill. */
export function wallPieces(length: number, height: number, cuts: WallCut[]): WallBox[] {
  const half = Math.max(0, length) / 2
  const H = Math.max(0, height)
  const gaps = cuts
    .map((c) => ({
      x0: clamp(c.at - c.w / 2, -half, half),
      x1: clamp(c.at + c.w / 2, -half, half),
      y0: clamp(c.bottom, 0, H),
      y1: clamp(c.top, 0, H)
    }))
    .filter((g) => g.x1 - g.x0 > 1e-6 && g.y1 - g.y0 > 1e-6)
    .sort((a, b) => a.x0 - b.x0)
  const out: WallBox[] = []
  const push = (x0: number, x1: number, y0: number, y1: number): void => {
    if (x1 - x0 > 1e-6 && y1 - y0 > 1e-6) out.push({ x0: r3(x0), x1: r3(x1), y0: r3(y0), y1: r3(y1) })
  }
  let c = -half
  for (const g of gaps) {
    if (g.x0 > c) push(c, g.x0, 0, H)
    c = Math.max(c, g.x1)
  }
  push(c, half, 0, H)
  for (const g of gaps) {
    push(g.x0, g.x1, g.y1, H)
    push(g.x0, g.x1, 0, g.y0)
  }
  return out
}

export function wallParams(p?: Record<string, number | string>): WallParams {
  return {
    length: num(p?.length, 1),
    thickness: num(p?.thickness, 0.3),
    height: num(p?.height, 3),
    cuts: typeof p?.cuts === 'string' ? p.cuts : ''
  }
}

export function blockParams(p?: Record<string, number | string>): BlockParams {
  return { w: num(p?.w, 1), d: num(p?.d, 1), h: num(p?.h, 0.75), shape: p?.shape === 'cylinder' ? 'cylinder' : 'box' }
}

/**
 * How far from a set piece's centre its edge lies along world direction
 * (dx, dz), the piece turned by `heading` (rotationY) and scaled by `scale`;
 * null for an asset that isn't a set wall or block.
 */
export function pieceReach(assetId: string, params: Record<string, number | string> | undefined, scale: number, heading: number, dx: number, dz: number): number | null {
  let hx: number
  let hz: number
  if (assetId === SET_WALL) {
    const w = wallParams(params)
    hx = w.length / 2
    hz = w.thickness / 2
  } else if (assetId === SET_BLOCK) {
    const b = blockParams(params)
    hx = b.w / 2
    hz = b.d / 2
  } else return null
  const n = Math.hypot(dx, dz) || 1
  const lx = Math.abs((dx * Math.cos(heading) - dz * Math.sin(heading)) / n)
  const lz = Math.abs((dx * Math.sin(heading) + dz * Math.cos(heading)) / n)
  return scale * Math.min(lx > 1e-9 ? hx / lx : Infinity, lz > 1e-9 ? hz / lz : Infinity)
}

/** A set wall's or block's own height (its params), before the entity's scale; null for any other asset. */
export function pieceHeight(assetId: string, params: Record<string, number | string> | undefined): number | null {
  if (assetId === SET_WALL) return wallParams(params).height
  if (assetId === SET_BLOCK) return blockParams(params).h
  return null
}
