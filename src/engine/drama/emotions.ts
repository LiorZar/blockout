// Fork addition (2026): the twelve emotion presets, the screenplay tag lexicon, and a spoken line's timing (natural-motion); see MODIFICATIONS.md.
/**
 * Emotion presets are plain tunable data: each sets a posture, a tempo
 * (walks, turns, gestures), the idles it stands and sits on (the fetched
 * drama clips first, the library's own last), its gaze, the distance it
 * keeps, and the reactions it plays while listening. Natural acting size
 * (Lior's ruling): gestures weigh 0.4–0.6 and come on about half the long
 * phrases.
 *
 * `tagEmotion` reads a screenplay tag ("[quietly, weary]"); `lineShape`
 * times a line's tags, phrases and stressed words (a word in capitals)
 * across its voice span by its letters.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { EmotionId, V3 } from '../types'

export interface EmotionPreset {
  posture: { spine: V3; neck: V3; head: V3; shoulders: number }
  /** Walks, turns and gestures run this much faster (0.8..1.25). */
  tempo: number
  /** The share of a speaker's long phrases that get a gesture. */
  gestureRate: number
  gestureWeight: [number, number]
  /** Idles by posture, best first: the drama clips (Task 1's keys), then the library's own. */
  idle: { stand: string[]; sit: string[] }
  gaze: { style: 'hold' | 'avert' | 'dart'; glanceEvery: [number, number] }
  /** Metres closer (negative) or further than a neutral conversation distance. */
  distance: number
  reactions: ('nod' | 'shake' | 'tilt' | 'sigh' | 'flinch' | 'lookAway')[]
}

const v = (x: number, y = 0, z = 0): V3 => ({ x, y, z })
const Z = v(0)

const STAND = ['idleWeight', 'idleListen', 'idle']
const SIT = ['sitIdle2', 'sitChair']

export const EMOTIONS: Readonly<Record<EmotionId, EmotionPreset>> = {
  neutral: { posture: { spine: Z, neck: Z, head: Z, shoulders: 0 }, tempo: 1, gestureRate: 0.5, gestureWeight: [0.4, 0.55], idle: { stand: STAND, sit: SIT }, gaze: { style: 'hold', glanceEvery: [3, 6] }, distance: 0, reactions: ['nod', 'tilt'] },
  calm: { posture: { spine: v(-0.02), neck: Z, head: v(-0.03), shoulders: -0.02 }, tempo: 0.9, gestureRate: 0.4, gestureWeight: [0.4, 0.5], idle: { stand: ['idleWeight', 'idleListen', 'idle'], sit: ['sitListen', ...SIT] }, gaze: { style: 'hold', glanceEvery: [4, 6] }, distance: 0, reactions: ['nod', 'tilt'] },
  tender: { posture: { spine: v(0.06), neck: v(0.04), head: v(0.05, 0, 0.08), shoulders: -0.03 }, tempo: 0.85, gestureRate: 0.4, gestureWeight: [0.4, 0.5], idle: { stand: ['idleListen', 'idle'], sit: ['sitListen', ...SIT] }, gaze: { style: 'hold', glanceEvery: [4, 6] }, distance: -0.3, reactions: ['nod', 'tilt'] },
  happy: { posture: { spine: v(-0.04), neck: Z, head: v(-0.06), shoulders: 0.02 }, tempo: 1.1, gestureRate: 0.6, gestureWeight: [0.45, 0.6], idle: { stand: ['idleFemale', 'idleWeight', 'idle'], sit: SIT }, gaze: { style: 'hold', glanceEvery: [3, 5] }, distance: -0.1, reactions: ['nod', 'tilt'] },
  excited: { posture: { spine: v(-0.05), neck: v(0.02), head: v(-0.05), shoulders: 0.04 }, tempo: 1.2, gestureRate: 0.7, gestureWeight: [0.5, 0.6], idle: { stand: ['idleWeight', 'idle'], sit: SIT }, gaze: { style: 'dart', glanceEvery: [2, 4] }, distance: -0.1, reactions: ['nod', 'nod', 'tilt'] },
  weary: { posture: { spine: v(0.08), neck: v(0.08), head: v(0.14), shoulders: -0.06 }, tempo: 0.85, gestureRate: 0.3, gestureWeight: [0.4, 0.45], idle: { stand: ['idleSad', 'idleWeight', 'idle'], sit: SIT }, gaze: { style: 'avert', glanceEvery: [4, 7] }, distance: 0.1, reactions: ['sigh', 'nod'] },
  sad: { posture: { spine: v(0.12), neck: v(0.15), head: v(0.3), shoulders: -0.08 }, tempo: 0.8, gestureRate: 0.25, gestureWeight: [0.4, 0.45], idle: { stand: ['idleSad', 'idle'], sit: SIT }, gaze: { style: 'avert', glanceEvery: [3, 5] }, distance: 0.2, reactions: ['lookAway', 'sigh', 'nod'] },
  anxious: { posture: { spine: v(0.04), neck: v(0.04), head: v(0.06), shoulders: 0.06 }, tempo: 1.1, gestureRate: 0.5, gestureWeight: [0.4, 0.55], idle: { stand: ['idleNervous', 'idle'], sit: SIT }, gaze: { style: 'dart', glanceEvery: [1.5, 3] }, distance: 0.15, reactions: ['flinch', 'lookAway', 'nod'] },
  surprised: { posture: { spine: v(-0.06), neck: v(-0.03), head: v(-0.08), shoulders: 0.06 }, tempo: 1.15, gestureRate: 0.5, gestureWeight: [0.45, 0.6], idle: { stand: ['idleWeight', 'idle'], sit: SIT }, gaze: { style: 'hold', glanceEvery: [4, 7] }, distance: 0.1, reactions: ['flinch', 'tilt'] },
  frustrated: { posture: { spine: v(0.04), neck: v(0.02), head: v(0.04, 0, -0.04), shoulders: 0.04 }, tempo: 1.15, gestureRate: 0.6, gestureWeight: [0.45, 0.6], idle: { stand: ['idleImpatient', 'idleWeight', 'idle'], sit: SIT }, gaze: { style: 'dart', glanceEvery: [2, 4] }, distance: -0.05, reactions: ['shake', 'sigh', 'lookAway'] },
  angry: { posture: { spine: v(-0.05), neck: v(0.08), head: v(0.06), shoulders: 0.05 }, tempo: 1.25, gestureRate: 0.65, gestureWeight: [0.5, 0.6], idle: { stand: ['idleWeight', 'idle'], sit: SIT }, gaze: { style: 'hold', glanceEvery: [5, 8] }, distance: -0.2, reactions: ['shake', 'flinch'] },
  defiant: { posture: { spine: v(-0.06), neck: v(-0.02), head: v(-0.1), shoulders: 0.02 }, tempo: 1.05, gestureRate: 0.45, gestureWeight: [0.4, 0.55], idle: { stand: ['idleWeight', 'idle'], sit: SIT }, gaze: { style: 'hold', glanceEvery: [5, 8] }, distance: -0.05, reactions: ['shake', 'tilt'] }
}

/** The tag lexicon: a word of a screenplay tag and what it plays. */
const LEXICON: Readonly<Record<string, EmotionId | 'breath' | 'sigh'>> = {
  weary: 'weary',
  tired: 'weary',
  defiant: 'defiant',
  firm: 'defiant',
  calm: 'calm',
  knowing: 'calm',
  gentle: 'calm',
  neutral: 'neutral',
  surprised: 'surprised',
  shocked: 'surprised',
  frustrated: 'frustrated',
  annoyed: 'frustrated',
  angry: 'angry',
  furious: 'angry',
  sad: 'sad',
  hurt: 'sad',
  anxious: 'anxious',
  nervous: 'anxious',
  happy: 'happy',
  warm: 'happy',
  delighted: 'happy',
  excited: 'excited',
  tender: 'tender',
  loving: 'tender',
  inhales: 'breath',
  sighs: 'sigh'
}

/** An emotion, breath or sigh. Delivery modifiers are collected separately by lineShape. */
export function tagEmotion(tag: string): EmotionId | 'breath' | 'sigh' | null {
  for (const word of tag.toLowerCase().split(/[^a-z]+/)) {
    if (Object.hasOwn(LEXICON, word)) return LEXICON[word]!
  }
  return null
}

export interface LineShape {
  quiet: boolean
  unknown: string[]
  emotions: { t: number; emotion: EmotionId }[]
  breaths: { t: number; kind: 'breath' | 'sigh' }[]
  phrases: { from: number; to: number }[]
  stresses: number[]
}

const PHRASE_END = /[,.…?!—]/
const LETTER = /\p{L}/u

/**
 * A line's acting beats in seconds over its voice span [start, end]: its
 * tags' emotions and breaths, its phrases (split at , . … ? ! —) and its
 * stressed words (2+ letters, all capitals), each at its place in the line
 * counted in letters (tags, spaces and punctuation take no time).
 */
export function lineShape(text: string, start: number, end: number): LineShape {
  // The spoken letters, and each tag and phrase break by the letter count before it.
  const tags: { at: number; tag: string }[] = []
  const breaks: number[] = []
  const words: { from: number; to: number; caps: boolean }[] = []
  let letters = 0
  let word: { from: number; text: string } | null = null
  const endWord = (): void => {
    if (!word) return
    const w = word.text
    words.push({ from: word.from, to: letters, caps: w.length >= 2 && w === w.toUpperCase() && w !== w.toLowerCase() })
    word = null
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '[') {
      const close = text.indexOf(']', i)
      if (close > i) {
        endWord()
        tags.push({ at: letters, tag: text.slice(i + 1, close) })
        i = close
        continue
      }
    }
    if (LETTER.test(c)) {
      if (!word) word = { from: letters, text: '' }
      word.text += c
      letters++
      continue
    }
    if (c === "'" && word) continue
    endWord()
    if (PHRASE_END.test(c) && breaks[breaks.length - 1] !== letters) breaks.push(letters)
  }
  endWord()
  const total = Math.max(1, letters)
  const at = (n: number): number => start + ((end - start) * n) / total
  const out: LineShape = { quiet: false, unknown: [], emotions: [], breaths: [], phrases: [], stresses: [] }
  for (const t of tags) {
    for (const token of t.tag.split(',').map((v) => v.trim().toLowerCase())) {
      if (token === 'quietly') {
        out.quiet = true
        continue
      }
      const e = tagEmotion(token)
      if (e === 'breath' || e === 'sigh') out.breaths.push({ t: at(t.at), kind: e })
      else if (e) out.emotions.push({ t: at(t.at), emotion: e })
      else out.unknown.push(token)
    }
  }
  let from = 0
  for (const b of [...breaks.filter((b) => b > 0 && b < letters), letters]) {
    if (b > from) out.phrases.push({ from: at(from), to: at(b) })
    from = b
  }
  if (out.phrases.length > 0) out.phrases[out.phrases.length - 1]!.to = end
  for (const w of words) if (w.caps) out.stresses.push(at((w.from + w.to) / 2))
  return out
}
