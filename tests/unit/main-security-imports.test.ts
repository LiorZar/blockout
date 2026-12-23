// Fork tests (2026): security helpers, discovery PID ownership, and import validation/sanitization.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isAllowedExternalUrl,
  isNavigationAllowed,
  isPathInsideOrEqual,
  isSamePath,
  requireStringArg
} from '../../src/main/security'
import {
  assertAllowedExtension,
  SCAN_EXTENSIONS,
  REFERENCE_VIDEO_EXTENSIONS,
  uniqueImportDisplayName,
  uniqueImportFilename
} from '../../src/main/imports'

vi.mock('electron', () => ({ app: {}, ipcMain: {} }))
const { removeDiscoveryIfOwnedSync } = await import('../../src/main/control')

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('security helpers', () => {
  it('checks same-path and inside-or-equal without prefix leaks', () => {
    expect(isSamePath('/tmp/proj', '/tmp/proj/')).toBe(true)
    expect(isPathInsideOrEqual('/tmp/proj/assets/a.glb', '/tmp/proj')).toBe(true)
    expect(isPathInsideOrEqual('/tmp/proj2/assets/a.glb', '/tmp/proj')).toBe(false)
    expect(isPathInsideOrEqual('/tmp/proj/../secret.txt', '/tmp/proj')).toBe(false)
  })

  it('guards navigation and external URLs', () => {
    expect(isNavigationAllowed('https://evil.example', null)).toBe(false)
    expect(isNavigationAllowed('http://localhost:5173/foo', 'http://localhost:5173')).toBe(true)
    expect(isNavigationAllowed('https://evil.example', 'http://localhost:5173')).toBe(false)
    const allow = new Set(['wasserman.ai'])
    expect(isAllowedExternalUrl('https://www.wasserman.ai/about', allow)).toBe(true)
    expect(isAllowedExternalUrl('http://wasserman.ai/about', allow)).toBe(false)
    expect(isAllowedExternalUrl('javascript:alert(1)', allow)).toBe(false)
  })

  it('validates required string IPC args', () => {
    expect(requireStringArg('abc', 'id')).toBe('abc')
    expect(() => requireStringArg('', 'id')).toThrow()
    expect(() => requireStringArg(123, 'id')).toThrow()
  })
})

describe('removeDiscoveryIfOwnedSync', () => {
  it('removes control.json only when pid matches', () => {
    const dir = mkdtempSync(join(tmpdir(), 'blockout-pid-'))
    tempDirs.push(dir)
    const file = join(dir, 'control.json')

    writeFileSync(file, JSON.stringify({ pid: 999999 }), 'utf-8')
    expect(removeDiscoveryIfOwnedSync(file, 1234)).toBe(false)
    expect(existsSync(file)).toBe(true)

    writeFileSync(file, JSON.stringify({ pid: 1234 }), 'utf-8')
    expect(removeDiscoveryIfOwnedSync(file, 1234)).toBe(true)
    expect(existsSync(file)).toBe(false)

    writeFileSync(file, '{broken', 'utf-8')
    expect(removeDiscoveryIfOwnedSync(file, 1234)).toBe(false)
    expect(readFileSync(file, 'utf-8')).toBe('{broken')
  })
})

describe('import helpers', () => {
  it('enforces scan and reference video extension allowlists', () => {
    expect(() => assertAllowedExtension('/a/room.ply', SCAN_EXTENSIONS, 'scan')).not.toThrow()
    expect(() => assertAllowedExtension('/a/room.SPLAT', SCAN_EXTENSIONS, 'scan')).not.toThrow()
    expect(() => assertAllowedExtension('/a/room.exe', SCAN_EXTENSIONS, 'scan')).toThrow(/Unsupported scan format/)
    expect(() => assertAllowedExtension('/a/clip.mp4', REFERENCE_VIDEO_EXTENSIONS, 'reference video')).not.toThrow()
    expect(() => assertAllowedExtension('/a/clip.txt', REFERENCE_VIDEO_EXTENSIONS, 'reference video')).toThrow(/Unsupported reference video format/)
  })

  it('sanitizes filenames and avoids same-ms collisions', () => {
    const a = uniqueImportFilename('C:\\tmp\\CON..?.ply')
    const b = uniqueImportFilename('C:\\tmp\\CON..?.ply')
    expect(a).not.toBe(b)
    expect(a.endsWith('.ply')).toBe(true)
    expect(a).not.toMatch(/[?<>]/)
    expect(uniqueImportDisplayName('/tmp/My Scan?.ply')).toBe('My-Scan')
  })
})
