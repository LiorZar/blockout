// Fork addition (2026): the welcome screen's recent projects; see MODIFICATIONS.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forgetRecent, listRecent, readRecent, rememberRecent } from '../../src/main/recent'

let dir: string
const project = (name: string): string => {
  const folder = join(dir, `${name}.blockout`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'project.json'), '{}')
  return folder
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'blockout-recent-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('recent projects', () => {
  it('newest first, each once, a dozen at most', async () => {
    const file = join(dir, 'config', 'recent.json')
    expect(await listRecent(file)).toEqual([])
    const folders = Array.from({ length: 14 }, (_, i) => project(`P${i}`))
    for (const [i, f] of folders.entries()) await rememberRecent(file, f, i)
    await rememberRecent(file, folders[5]!, 100)
    const list = await listRecent(file)
    expect(list).toHaveLength(12)
    expect(list.slice(0, 3).map((r) => r.name)).toEqual(['P5', 'P13', 'P12'])
    await forgetRecent(file, folders[13]!)
    expect((await listRecent(file)).map((r) => r.name)).not.toContain('P13')
  })

  it('a project that is gone is hidden, not dropped; a broken file is an empty list', async () => {
    const file = join(dir, 'recent.json')
    const [a, b] = [project('A'), project('B')]
    await rememberRecent(file, a, 1)
    await rememberRecent(file, b, 2)
    rmSync(b, { recursive: true })
    expect((await listRecent(file)).map((r) => r.name)).toEqual(['A'])
    expect(await readRecent(file)).toHaveLength(2)
    writeFileSync(file, '{ nope')
    expect(await listRecent(file)).toEqual([])
  })
})
