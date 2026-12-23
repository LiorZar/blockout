// Fork tests (2026): BT.709 matrix and VUI tags on libx264 exports and concat stream copy.

import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFfmpegEncodeArgs } from '../../src/main/export-args'

const FFMPEG = process.env.BLOCKOUT_FFMPEG || 'ffmpeg'
const FFPROBE = process.env.BLOCKOUT_FFPROBE || 'ffprobe'

function hasFfmpeg(): boolean {
  try {
    execFileSync(FFMPEG, ['-version'], { stdio: 'ignore' })
    execFileSync(FFPROBE, ['-version'], { stdio: 'ignore' })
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

describe('buildFfmpegEncodeArgs', () => {
  it('sets BT.709 conversion matrix and VUI color tags', () => {
    const args = buildFfmpegEncodeArgs('out.mp4', { fps: 24, width: 1280, height: 720 })
    expect(args).toContain('vflip,scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709')
    expect(args[args.indexOf('-x264-params') + 1]).toBe('colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off')
    expect(args).toContain('-color_range')
    expect(args[args.indexOf('-color_range') + 1]).toBe('tv')
    expect(args[args.indexOf('-colorspace') + 1]).toBe('bt709')
    expect(args[args.indexOf('-color_primaries') + 1]).toBe('bt709')
    expect(args[args.indexOf('-color_trc') + 1]).toBe('bt709')
    expect(args).not.toContain('-maxrate')
    expect(args[args.length - 1]).toBe('out.mp4')
  })

  it('adds maxrate and bufsize when maxKbps is provided', () => {
    const args = buildFfmpegEncodeArgs('capped.mp4', { fps: 24, width: 1920, height: 1080, maxKbps: 12000 })
    expect(args[args.indexOf('-maxrate') + 1]).toBe('12000k')
    expect(args[args.indexOf('-bufsize') + 1]).toBe('24000k')
  })

  it.skipIf(!hasFfmpeg())('tags BT.709 and round-trips (200, 30, 30) within 2 levels (incl. concat -c copy)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'blockout-bt709-'))
    tempDirs.push(dir)
    const width = 64
    const height = 64
    const frame = Buffer.alloc(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      frame[i * 4] = 200
      frame[i * 4 + 1] = 30
      frame[i * 4 + 2] = 30
      frame[i * 4 + 3] = 255
    }
    const mp4 = join(dir, 'red.mp4')
    const args = buildFfmpegEncodeArgs(mp4, { fps: 24, width, height })
    execFileSync(FFMPEG, args, { input: frame, stdio: ['pipe', 'ignore', 'pipe'] })

    const probe = JSON.parse(
      execFileSync(FFPROBE, ['-v', 'quiet', '-print_format', 'json', '-show_streams', mp4]).toString()
    ) as { streams: Record<string, string>[] }
    const video = probe.streams.find((s) => s.codec_type === 'video')!
    expect(video.color_space).toBe('bt709')
    expect(video.color_primaries).toBe('bt709')
    expect(video.color_transfer).toBe('bt709')
    expect(video.color_range).toBe('tv')

    const decoded = execFileSync(FFMPEG, [
      '-v', 'error',
      '-i', mp4,
      '-vf', 'scale=in_color_matrix=bt709:in_range=tv',
      '-frames:v', '1',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-'
    ])
    const cx = Math.floor(width / 2)
    const cy = Math.floor(height / 2)
    const idx = (cy * width + cx) * 3
    expect(Math.abs(decoded[idx]! - 200)).toBeLessThanOrEqual(2)
    expect(Math.abs(decoded[idx + 1]! - 30)).toBeLessThanOrEqual(2)
    expect(Math.abs(decoded[idx + 2]! - 30)).toBeLessThanOrEqual(2)

    // Verify stream-copy concat preserves BT.709 tags without re-encoding.
    const list = join(dir, 'list.txt')
    const joined = join(dir, 'joined.mp4')
    const normalized = mp4.replace(/\\/g, '/').replace(/'/g, "'\\''")
    execFileSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(list)}, "file '${normalized}'\\nfile '${normalized}'\\n")`])
    execFileSync(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined], { stdio: 'ignore' })
    const joinedProbe = JSON.parse(
      execFileSync(FFPROBE, ['-v', 'quiet', '-print_format', 'json', '-show_streams', joined]).toString()
    ) as { streams: Record<string, string>[] }
    const joinedVideo = joinedProbe.streams.find((s) => s.codec_type === 'video')!
    expect(joinedVideo.color_space).toBe('bt709')
    expect(joinedVideo.color_primaries).toBe('bt709')
    expect(joinedVideo.color_transfer).toBe('bt709')
    expect(joinedVideo.color_range).toBe('tv')
  })
})
