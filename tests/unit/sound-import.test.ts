// Fork addition (2026): importing sound files into a project; see MODIFICATIONS.md.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importSoundFile } from '../../src/main/sound-import'

let root = ''
let project = ''
let source = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'blockout-sound-'))
  project = join(root, 'project')
  source = join(root, 'source')
  await mkdir(project)
  await mkdir(source)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('importSoundFile', () => {
  it('copies into sounds/ under a sanitised, unique name', async () => {
    const file = join(source, 'hit.wav')
    await writeFile(file, Buffer.from([1, 2, 3, 4]))
    const out = await importSoundFile(project, file)
    expect(out.relativePath).toMatch(/^sounds\/[a-z0-9]+-hit\.wav$/)
    expect(await readFile(join(project, out.relativePath))).toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('reuses the copy of a file it already has', async () => {
    const file = join(source, 'hit.wav')
    await writeFile(file, Buffer.from([9, 9, 9]))
    const a = await importSoundFile(project, file)
    const b = await importSoundFile(project, file)
    expect(b.relativePath).toBe(a.relativePath)
    expect(await readdir(join(project, 'sounds'))).toHaveLength(1)
  })

  it('returns a file already in the project as it is', async () => {
    await mkdir(join(project, 'sounds'))
    const file = join(project, 'sounds', 'x.mp3')
    await writeFile(file, Buffer.from([5]))
    const out = await importSoundFile(project, file)
    expect(out.relativePath).toBe('sounds/x.mp3')
    expect(await readdir(join(project, 'sounds'))).toEqual(['x.mp3'])
  })

  it("refuses a file that isn't sound", async () => {
    const file = join(source, 'notes.txt')
    await writeFile(file, 'hi')
    await expect(importSoundFile(project, file)).rejects.toThrow(/not a sound file/)
  })
})
