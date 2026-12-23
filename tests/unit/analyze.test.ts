// Fork tests (2026): analyze.ts model/params/error handling and short-video frame extraction (no live API calls).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ANALYZE_MODEL, analyzeReference, extractFrame } from '../../src/main/analyze'

const FFMPEG = process.env.BLOCKOUT_FFMPEG || 'ffmpeg'

function hasFfmpeg(): boolean {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makePngFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'blockout-analyze-'))
  tempDirs.push(dir)
  const file = join(dir, 'ref.png')
  writeFileSync(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  return file
}

const VALID_LAYOUT = {
  entities: [
    { assetId: 'person.man', x: 0, z: 0, rotationDeg: 0, pose: 'stand', label: 'A', labelColor: '#3b82f6', scale: 1 }
  ],
  lighting: 'day',
  camera: { x: 0, y: 1.6, z: 4, panDeg: 0, tiltDeg: 0, focalLength: 35 },
  notes: 'Staged one subject.'
}

describe('analyzeReference (mocked client)', () => {
  it('calls claude-opus-5-6 with adaptive thinking and effort, no sampling params', async () => {
    const img = makePngFixture()
    const create = vi.fn(async () => ({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(VALID_LAYOUT) }]
    }))
    const res = await analyzeReference(img, { client: { messages: { create } } as never })
    expect(res).toEqual({ ok: true, layout: VALID_LAYOUT })
    expect(ANALYZE_MODEL).toBe('claude-opus-5-6')
    const params = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    expect(params.model).toBe('claude-opus-5-6')
    expect(params.thinking).toEqual({ type: 'adaptive' })
    expect((params.output_config as Record<string, unknown>).effort).toBe('medium')
    expect(params).not.toHaveProperty('temperature')
    expect(params).not.toHaveProperty('top_p')
    expect(params).not.toHaveProperty('top_k')
  })

  it('handles max_tokens, schema_enforcement_failed, refusal, and bad JSON gracefully', async () => {
    const img = makePngFixture()

    const maxTok = await analyzeReference(img, {
      client: {
        messages: {
          create: async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"entit' }] })
        }
      } as never
    })
    expect(maxTok.ok).toBe(false)
    if (!maxTok.ok) expect(maxTok.error).toMatch(/max_tokens/)

    const schemaFail = await analyzeReference(img, {
      client: {
        messages: {
          create: async () => ({ stop_reason: 'schema_enforcement_failed', content: [] })
        }
      } as never
    })
    expect(schemaFail.ok).toBe(false)
    if (!schemaFail.ok) expect(schemaFail.error).toMatch(/schema/i)

    const refused = await analyzeReference(img, {
      client: {
        messages: {
          create: async () => ({ stop_reason: 'refusal', content: [] })
        }
      } as never
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toMatch(/declined/i)

    const badJson = await analyzeReference(img, {
      client: {
        messages: {
          create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{broken' }] })
        }
      } as never
    })
    expect(badJson.ok).toBe(false)
    if (!badJson.ok) expect(badJson.error).toMatch(/invalid JSON/i)
  })

  it.skipIf(!hasFfmpeg())('extractFrame falls back to t=0 on clips shorter than 1 second', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'blockout-short-vid-'))
    tempDirs.push(dir)
    const video = join(dir, 'short.mp4')
    execFileSync(
      FFMPEG,
      ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=0.4:r=10', '-pix_fmt', 'yuv420p', video],
      { stdio: 'ignore' }
    )
    const frame = await extractFrame(video, { tempDir: dir, ffmpegPath: FFMPEG })
    expect(statSync(frame).size).toBeGreaterThan(0)
  })
})
