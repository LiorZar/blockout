// Fork addition (2026): the Fight Director on mocap bots leaves every other body as it was — procedural people, the studio mannequins and unloaded bots solve exactly as before phase 3; see MODIFICATIONS.md.
import { createHash } from 'crypto'
import { describe, expect, it } from 'vitest'
import { parseFightScript } from '@engine/fight/script'
import { solveFight, type FighterInput } from '@engine/fight/solve'
import type { FightDoc } from '@engine/types'

const SCRIPTS: Record<string, string> = {
  punches: 'A jab cross to head -> hit, hit power 0.7\nB uppercut to head -> hit power 0.8\nA haymaker to head -> hit power 0.8\nB hook to head -> hit power 0.8\nA spinning-backfist to head -> block power 0.8\nB spinning-back-fist to head -> ko power 1',
  kicks: 'A front kick to body -> hit power 1\nB side kick to body -> hit power 1\nA teep-push-kick to body -> hit power 1',
  grapples: 'A shove to body -> hit power 1\nB tackle to body -> hit power 1\nA grapple-shove to body -> hit power 1\nB takedown-lunge to body -> hit power 1',
  weapons: 'A slash to head -> parry, hit power 1\nB swing to body -> block, hit power 1\nA thrust to body -> hit power 1'
}

/** Each solution's tracks and report, rounded to 1e-6 (on a shifted grid) and hashed, as the solver gave them before phase 3 (commit ea6ad37). */
const BEFORE: Record<string, string> = {
  'punches|person.man': 'd171c3181a8dba0a',
  'punches|person.mannequinMale': '28c46e829b9d8630',
  'punches|person.mocapMale': '28c46e829b9d8630',
  'kicks|person.man': '3d98ff65b3845403',
  'kicks|person.mannequinMale': 'e2abb28fbc2f097e',
  'kicks|person.mocapMale': 'e2abb28fbc2f097e',
  'grapples|person.man': '7c84b4c104ebbc5c',
  'grapples|person.mannequinMale': '7d86b423757d19fb',
  'grapples|person.mocapMale': '7d86b423757d19fb',
  'weapons|person.man': '9acdd352814247d5',
  'weapons|person.mannequinMale': 'b998cbe7dec3bc76',
  'weapons|person.mocapMale': 'b998cbe7dec3bc76'
}

const PAIRS: [string, string][] = [
  ['person.man', 'person.woman'],
  ['person.mannequinMale', 'person.mannequinFemale'],
  // No library registered: the bots stand in as the mannequins.
  ['person.mocapMale', 'person.mocapFemale']
]

/**
 * V8's sin / exp / pow can differ by 1 ulp between x64 and arm64, so numbers are rounded to 1e-6 (a micrometre or a micro-radian) before hashing.
 * The solver's constants are dyadic (-0.2890625 * 1e6 is exactly x.5), so the rounding grid is shifted by OFFSET to keep them off a tie.
 */
const PRECISION = 1e6
const OFFSET = 0.3141

function digest(value: unknown, nudge = (x: number) => x): string {
  const text = JSON.stringify(value, (_k, v) => {
    if ('number' !== typeof v || !Number.isFinite(v)) return v
    return Math.round(nudge(v) * PRECISION + OFFSET) / PRECISION + 0
  })
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function solve(name: string, pair: [string, string]): unknown {
  const parsed = parseFightScript(SCRIPTS[name]!, ['A', 'B'])
  if (!('beats' in parsed)) throw new Error(parsed.error)
  const fight = { id: 'f', name: 'f', fighterIds: ['a', 'b'], beats: parsed.beats, startT: 0.4, origin: { x: 0, z: 0, heading: 0 }, beatGap: 0.35, exaggeration: 1.5 } as unknown as FightDoc
  const armed = name === 'weapons'
  const f = (id: string, assetId: string, x: number, weapon: string): FighterInput => ({
    entityId: id,
    assetId,
    scale: 1,
    start: { x, y: 0, z: 0 },
    ...(armed ? { weapons: [{ assetId: weapon, hand: 'R' as const, scale: 1 }] } : {})
  })
  const sol = solveFight(fight, [f('a', pair[0], -0.55, 'prop.sword'), f('b', pair[1], 0.55, 'prop.baseballBat')], { duration: 20, fps: 24 })
  return { tracks: sol.tracks, report: sol.report }
}

describe('fights on every body but a loaded bot are unchanged', { timeout: 30_000 }, () => {
  it('procedural people, studio mannequins and unloaded bots solve exactly as before', () => {
    for (const name of Object.keys(SCRIPTS))
      for (const pair of PAIRS) expect(digest(solve(name, pair)), `${name} ${pair[0]}`).toBe(BEFORE[`${name}|${pair[0]}`])
  })

  it('moving every number by 1 ulp (the x64 / arm64 difference) leaves the hash alone', () => {
    const up = (x: number): number => x * (1 + Number.EPSILON)
    const down = (x: number): number => x * (1 - Number.EPSILON)
    const base = PAIRS[0]!
    for (const name of Object.keys(SCRIPTS)) {
      const sol = solve(name, base)
      const expected = BEFORE[`${name}|${base[0]}`]
      expect(digest(sol, up), `${name} up`).toBe(expected)
      expect(digest(sol, down), `${name} down`).toBe(expected)
      expect(digest(sol, (x) => x + 1e-5), `${name} real change`).not.toBe(expected)
    }
  })
})
