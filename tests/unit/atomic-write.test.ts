// Fork tests (2026): atomicWrite helper (sibling temp, fsync, rename, cleanup on failure).

import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atomicWrite } from '../../src/main/atomic-write'

const tempDirs: string[] = []
afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('atomicWrite', () => {
  it('writes and overwrites files cleanly with no leftover temp files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'blockout-atomic-'))
    tempDirs.push(dir)
    const target = join(dir, 'project.json')

    await atomicWrite(target, '{"version":1}')
    expect(await readFile(target, 'utf-8')).toBe('{"version":1}')
    expect(await readdir(dir)).toEqual(['project.json'])

    await atomicWrite(target, '{"version":1,"updated":true}')
    expect(await readFile(target, 'utf-8')).toBe('{"version":1,"updated":true}')
    expect(await readdir(dir)).toEqual(['project.json'])
  })

  it('removes the sibling temp file when rename fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'blockout-atomic-fail-'))
    tempDirs.push(dir)
    const targetDir = join(dir, 'occupied-target')
    await mkdir(targetDir)
    await writeFile(join(targetDir, 'keep.txt'), 'safe', 'utf-8')

    await expect(atomicWrite(targetDir, 'boom')).rejects.toThrow()
    expect(await readdir(dir)).toEqual(['occupied-target'])
    expect(await readFile(join(targetDir, 'keep.txt'), 'utf-8')).toBe('safe')
  })
})
