// Fork addition (2026): the emotion presets, the screenplay tag lexicon, and a line's phrases and stresses; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { EMOTIONS, lineShape, tagEmotion } from '@engine/drama/emotions'
import { postureOf } from '@engine/drama/acting'
import type { EmotionId } from '@engine/types'

const IDS: EmotionId[] = ['neutral', 'calm', 'tender', 'happy', 'excited', 'weary', 'sad', 'anxious', 'surprised', 'frustrated', 'angry', 'defiant']

describe('emotions', () => {
  it('scene tags map', () => {
    expect(tagEmotion('quietly, weary')).toBe('weary')
    expect(tagEmotion('defiant')).toBe('defiant')
    expect(tagEmotion('calm, knowing')).toBe('calm')
    expect(tagEmotion('inhales')).toBe('breath')
    expect(tagEmotion('sighs')).toBe('sigh')
    expect(tagEmotion('firm')).toBe('defiant')
    expect(tagEmotion('Furious')).toBe('angry')
    expect(tagEmotion('laughs')).toBeNull()
    expect(tagEmotion('whispering, sad')).toBe('sad')
  })

  it('mid-line switch', () => {
    const s = lineShape('[surprised] You too? What? [frustrated] How do you KNOW this?', 0, 3.2)
    expect(s.emotions).toHaveLength(2)
    expect(s.emotions[0]).toEqual({ t: 0, emotion: 'surprised' })
    expect(s.emotions[1]!.emotion).toBe('frustrated')
    expect(Math.abs(s.emotions[1]!.t - 1.0)).toBeLessThanOrEqual(0.3)
    expect(s.stresses).toHaveLength(1)
    expect(Math.abs(s.stresses[0]! - 2.6)).toBeLessThanOrEqual(0.4)
  })

  it('phrases', () => {
    const s = lineShape("Father, I'm leaving tomorrow... and I'm going to FIND her.", 0, 5.92)
    expect(s.phrases).toHaveLength(3)
    expect(s.stresses).toHaveLength(1)
    expect(s.phrases[0]!.from).toBe(0)
    expect(s.phrases[2]!.to).toBeCloseTo(5.92, 9)
    for (let i = 1; i < s.phrases.length; i++) expect(s.phrases[i]!.from).toBeCloseTo(s.phrases[i - 1]!.to, 9)
  })

  it('breaths from tags', () => {
    const s = lineShape('[inhales] Fine. [sighs] Have it your way.', 2, 4)
    expect(s.breaths.map((b) => b.kind)).toEqual(['breath', 'sigh'])
    expect(s.breaths[0]!.t).toBe(2)
    expect(s.emotions).toEqual([])
  })

  it('presets complete', () => {
    for (const id of IDS) {
      const p = EMOTIONS[id]
      expect(p, id).toBeDefined()
      expect(p.tempo).toBeGreaterThanOrEqual(0.8)
      expect(p.tempo).toBeLessThanOrEqual(1.25)
      expect(p.gestureWeight[0]).toBeGreaterThanOrEqual(0.4)
      expect(p.gestureWeight[1]).toBeLessThanOrEqual(0.6)
      expect(p.idle.stand.length).toBeGreaterThan(0)
      expect(p.idle.sit.length).toBeGreaterThan(0)
      expect(postureOf(id)).toEqual(p.posture)
    }
    expect(EMOTIONS.neutral.tempo).toBe(1)
    expect(EMOTIONS.angry.tempo).toBe(1.25)
    expect(EMOTIONS.sad.tempo).toBe(0.8)
    expect(EMOTIONS.angry.distance).toBeCloseTo(-0.2, 9)
    expect(EMOTIONS.sad.distance).toBeCloseTo(0.2, 9)
    expect(EMOTIONS.tender.distance).toBeCloseTo(-0.3, 9)
    // The fallbacks close each idle list: the library's own idle and chair idle.
    expect(EMOTIONS.sad.idle.stand.at(-1)).toBe('idle')
    expect(EMOTIONS.sad.idle.sit.at(-1)).toBe('sitChair')
  })
})

it('#22 separates quiet delivery from emotion and ignores inherited tags', () => {
  expect(tagEmotion('constructor')).toBeNull()
  expect(tagEmotion('quietly, weary')).toBe('weary')
  const shape = lineShape('[quietly, weary] Again? [neutral] Yes. [unknown]', 0, 3)
  expect(shape.emotions.map((v) => v.emotion)).toEqual(['weary', 'neutral'])
  expect(shape.quiet).toBe(true)
  expect(shape.unknown).toContain('unknown')
})
