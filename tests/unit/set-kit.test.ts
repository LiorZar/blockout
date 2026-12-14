// Fork addition (2026): tests for the floor-plan set kit; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { blockParams, formatCuts, parseCuts, pieceReach, wallParams, wallPieces } from '@engine/set-kit'
import { assetSpec, entityHeight } from '@engine/assets'

describe('set kit', () => {
  it('splits a wall around its openings', () => {
    expect(wallPieces(4, 3, [])).toEqual([{ x0: -2, x1: 2, y0: 0, y1: 3 }])
    expect(wallPieces(4, 3, [{ at: 0, w: 1, bottom: 0, top: 2.1 }])).toEqual([
      { x0: -2, x1: -0.5, y0: 0, y1: 3 },
      { x0: 0.5, x1: 2, y0: 0, y1: 3 },
      { x0: -0.5, x1: 0.5, y0: 2.1, y1: 3 }
    ])
    expect(wallPieces(4, 3, [{ at: 1, w: 1, bottom: 0.9, top: 2.1 }])).toEqual([
      { x0: -2, x1: 0.5, y0: 0, y1: 3 },
      { x0: 1.5, x1: 2, y0: 0, y1: 3 },
      { x0: 0.5, x1: 1.5, y0: 2.1, y1: 3 },
      { x0: 0.5, x1: 1.5, y0: 0, y1: 0.9 }
    ])
  })

  it('clamps gaps to the wall and drops empty pieces', () => {
    expect(wallPieces(4, 3, [{ at: 1.8, w: 1, bottom: 0, top: 2.1 }])[0]).toEqual({ x0: -2, x1: 1.3, y0: 0, y1: 3 })
    expect(wallPieces(4, 3, [{ at: 0, w: 4, bottom: 0, top: 3 }])).toEqual([])
    expect(wallPieces(4, 3, [{ at: 9, w: 1, bottom: 0, top: 2.1 }])).toEqual([{ x0: -2, x1: 2, y0: 0, y1: 3 }])
    expect(wallPieces(4, 2, [{ at: 0, w: 1, bottom: 0, top: 2.4 }])).toEqual([
      { x0: -2, x1: -0.5, y0: 0, y1: 2 },
      { x0: 0.5, x1: 2, y0: 0, y1: 2 }
    ])
  })

  it('reads and writes cuts', () => {
    expect(formatCuts(parseCuts('0,1,0,2.1;1.2,0.8,0.9,2.1'))).toBe('0,1,0,2.1;1.2,0.8,0.9,2.1')
    expect(parseCuts(undefined)).toEqual([])
    expect(parseCuts('1,2;x,1,0,2;0.5,1,0,2.1')).toEqual([{ at: 0.5, w: 1, bottom: 0, top: 2.1 }])
    expect(formatCuts([{ at: 1 / 3, w: 1, bottom: 0, top: 2.1 }])).toBe('0.333,1,0,2.1')
  })

  it('fills missing params with defaults', () => {
    expect(wallParams(undefined)).toEqual({ length: 1, thickness: 0.3, height: 3, cuts: '' })
    expect(wallParams({ length: '4', thickness: -1, height: 2.5, cuts: '0,1,0,2.1' })).toEqual({ length: 4, thickness: 0.3, height: 2.5, cuts: '0,1,0,2.1' })
    expect(blockParams({ w: 2, shape: 'cylinder' })).toEqual({ w: 2, d: 1, h: 0.75, shape: 'cylinder' })
    expect(blockParams({ shape: 'sphere' }).shape).toBe('box')
  })

  it('is in the catalog', () => {
    expect(assetSpec('set.wall').category).toBe('environment')
    expect(assetSpec('set.block').category).toBe('primitives')
  })

  it('a set wall and a set block report their own heights', () => {
    expect(entityHeight('set.wall', 1, { length: 6, thickness: 0.3, height: 3, cuts: '' })).toBe(3)
    expect(entityHeight('set.block', 1, { w: 3, d: 0.8, h: 2.85, shape: 'box', type: 'shelf' })).toBe(2.85)
    expect(entityHeight('set.block', 2, { w: 1, d: 1, h: 0.75 })).toBe(1.5)
    expect(entityHeight('person.man', 1, { height: 1.1 })).toBeCloseTo(assetSpec('person.man').height * 1.1)
  })

  it('reaches the edge of a set piece along a direction', () => {
    const bench = { w: 3, d: 0.8, h: 0.75 }
    expect(pieceReach('set.block', bench, 1, 0, 0, 1)).toBeCloseTo(0.4)
    expect(pieceReach('set.block', bench, 1, 0, 1, 0)).toBeCloseTo(1.5)
    expect(pieceReach('set.block', bench, 1, Math.PI / 2, 0, 1)).toBeCloseTo(1.5)
    expect(pieceReach('set.block', bench, 2, 0, 0, 1)).toBeCloseTo(0.8)
    expect(pieceReach('set.wall', { length: 6, thickness: 0.3, height: 3 }, 1, 0, 0, -1)).toBeCloseTo(0.15)
    expect(pieceReach('furniture.chair', {}, 1, 0, 0, 1)).toBeNull()
  })
})
