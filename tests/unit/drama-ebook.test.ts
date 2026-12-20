// Fork addition (2026): the adapter preserves spoken IDs and recorded times on a common frame grid.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { validateScript } from '@engine/drama/script'

let dir: string
const shots = Array.from({ length: 10 }, (_, i) => ({ id: 'S' + i }))
const placements = shots.map(({ id }, i) => ({ id, shot: id, start: i * 3.3 + 0.300123, end: i * 3.3 + 2.8 }))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'drama-ebook-'))
  const root = join(dir, 'TLP/storyboard/scenes')
  mkdirSync(root, { recursive: true })
  const text = shots.map(({ id }) => ({ id, kind: 'line', text: 'Hello', speaker: 'A' }))
  const lines = shots.map(({ id }) => ({ lineId: id, shotId: id }))
  writeFileSync(join(root, 'one.json'), JSON.stringify({ scene: { text, breakdown: { shots, lines } } }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
function run(data?: unknown) {
  const file = join(dir, 'voice.json')
  if (data) writeFileSync(file, JSON.stringify(data))
  return spawnSync(process.execPath, ['scripts/drama-from-ebook.mjs', dir, 'one', ...(data ? ['--placement', file] : [])], { encoding: 'utf8' })
}

it('#29 refuses broken joins and reports estimated audio', () => {
  for (const data of [placements.slice(1), [...placements, placements[0]], [{ ...placements[0], shot: 'bad' }, ...placements.slice(1)]]) {
    expect(run(data).status).not.toBe(0)
    expect(run(data).stdout).toBe('')
  }
  expect(run().stderr).toMatch(/estimate/i)
})

it('#29 ten 3.30s shots end on frame 792 without moving the voices', () => {
  const result = run(placements)
  expect(result.status).toBe(0)
  const draft = validateScript(JSON.parse(result.stdout)).script!
  expect(draft.lines.map((l) => l.start)).toEqual(placements.map((v) => v.start))
  expect(draft.shots.reduce((n, s) => n + Math.round(s.duration * 24), 0)).toBe(792)
  for (const [i, s] of draft.shots.entries()) if (i) expect(draft.shots[i - 1]!.start + draft.shots[i - 1]!.duration).toBeCloseTo(s.start, 9)
})

it('writes the voice file for each line it finds', () => {
  const audio = join(dir, 'voices')
  mkdirSync(audio)
  writeFileSync(join(audio, 'S3.mp3'), 'not really an mp3')
  const file = join(dir, 'voice.json')
  writeFileSync(file, JSON.stringify(placements))
  const result = spawnSync(process.execPath, ['scripts/drama-from-ebook.mjs', dir, 'one', '--placement', file, '--audio', audio], { encoding: 'utf8' })
  expect(result.status).toBe(0)
  const draft = validateScript(JSON.parse(result.stdout)).script!
  expect(draft.lines.find((l) => l.id === 'S3')!.audio).toBe(join(audio, 'S3.mp3'))
  expect(draft.lines.filter((l) => l.audio !== undefined)).toHaveLength(1)
})
