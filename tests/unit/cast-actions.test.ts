// Fork addition (2026): unit tests for shared cast-actions helpers (slugify, defaultPropGeometry); see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { CUSTOM_PROP_KINDS, defaultPropGeometry, slugifyCastKey } from '@renderer/cast-actions'

describe('cast-actions helpers', () => {
  it('slugifies file paths and display names cleanly', () => {
    expect(slugifyCastKey('D:/cast/Agatha Mixamo.glb')).toBe('agatha_mixamo')
    expect(slugifyCastKey('practice-soldier-1.glb')).toBe('practice_soldier_1')
    expect(slugifyCastKey('  ---  .fbx')).toBe('custom_cast')
  })

  it('produces held-props.md defaults for every custom prop kind', () => {
    for (const kind of CUSTOM_PROP_KINDS) {
      const g = defaultPropGeometry(kind, 1.0)
      expect(g.grip.length).toBe(3)
      expect(g.tip.length).toBe(3)
      expect(g.mass).toBeGreaterThan(0)
      if (kind === 'kiteShield' || kind === 'shield') {
        expect(g.hand).toBe('L')
        expect(g.grip[2]).toBeGreaterThan(0)
        expect(g.tip[2]).toBeLessThan(0)
        expect(g.radius).toBeGreaterThan(0)
      } else if (kind === 'buckler') {
        expect(g.hand).toBe('R')
        expect(g.grip[2]).toBeGreaterThan(0)
        expect(g.tip[2]).toBeLessThan(0)
      } else {
        expect(g.hand).toBe('R')
        expect(g.tip[1]).toBeGreaterThan(g.grip[1])
      }
    }
  })
})
