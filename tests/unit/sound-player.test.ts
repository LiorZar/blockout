// Fork addition (2026): the sound player's schedule maths and playback control; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import type { PlayedSound } from '@engine/sound'
import { SoundPlayer, type AudioContextLike, type SoundState } from '@renderer/sound/player'
import { scheduleFrom } from '@renderer/sound/schedule'

const clip = (id: string, path: string, start: number, extra: Partial<PlayedSound> = {}): PlayedSound => ({
  id,
  path,
  start,
  kind: 'placed',
  ...extra
})

describe('scheduleFrom', () => {
  const lengths = new Map([['a.wav', 2], ['long.wav', 10]])
  it('delays a clip that starts later', () => {
    expect(scheduleFrom([clip('a', 'a.wav', 2)], 0.5, lengths, 5)[0]).toMatchObject({ delay: 1.5, offset: 0 })
  })
  it('starts a clip that began before the shot mid-file', () => {
    expect(scheduleFrom([clip('a', 'a.wav', -1)], 0, lengths, 5)[0]).toMatchObject({ delay: 0, offset: 1 })
  })
  it('adds the clip offset', () => {
    expect(scheduleFrom([clip('a', 'a.wav', 0, { offset: 3 })], 1, new Map([['a.wav', 9]]), 5)[0]).toMatchObject({ offset: 4 })
  })
  it('leaves out a clip that has ended', () => {
    expect(scheduleFrom([clip('a', 'a.wav', 0)], 2.5, lengths, 5)).toEqual([])
  })
  it('cuts the duration to the shot end', () => {
    expect(scheduleFrom([clip('l', 'long.wav', 1)], 0, lengths, 4)[0]).toMatchObject({ delay: 1, duration: 3 })
  })
  it('leaves out a clip that starts at or after the shot end', () => {
    expect(scheduleFrom([clip('l', 'long.wav', 4)], 0, lengths, 4)).toEqual([])
  })
})

interface Call {
  path: string
  when: number
  offset: number
  duration: number
  gain: number
  stopped: boolean
}

function fakeContext(over: { state?: string; outputLatency?: number; failing?: string[] } = {}) {
  const calls: Call[] = []
  const master = { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined }
  const madeGains: { gain: { value: number }; connect: () => void; disconnect: () => void }[] = []
  const ctx = {
    currentTime: 0,
    state: over.state ?? 'running',
    outputLatency: over.outputLatency,
    destination: {},
    resumed: 0,
    resume() {
      ctx.resumed++
      return Promise.resolve()
    },
    decodeAudioData(data: ArrayBuffer) {
      const path = new TextDecoder().decode(data)
      return over.failing?.includes(path) ? Promise.reject(new Error('bad file')) : Promise.resolve({ duration: 10, path })
    },
    createBufferSource() {
      const call: Call = { path: '', when: 0, offset: 0, duration: 0, gain: 1, stopped: false }
      let node: { gain: { value: number } } | undefined
      return {
        buffer: null as unknown as { duration: number },
        connect: (g: { gain: { value: number } }) => {
          node = g
        },
        disconnect: () => undefined,
        start(when: number, offset: number, duration: number) {
          Object.assign(call, { when, offset, duration, path: (this.buffer as unknown as { path: string }).path, gain: node?.gain.value ?? 1 })
          calls.push(call)
        },
        stop() {
          call.stopped = true
        }
      }
    },
    createGain: () => madeGains.shift() ?? { gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined }
  }
  madeGains.push(master)
  return { ctx: ctx as unknown as AudioContextLike & { currentTime: number; state: string; resumed: number }, calls, master }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; ++i) await Promise.resolve()
}

function make(over: Parameters<typeof fakeContext>[0] = {}) {
  const f = fakeContext(over)
  const player = new SoundPlayer({
    context: () => f.ctx,
    read: (path) => Promise.resolve(new TextEncoder().encode(path).buffer as ArrayBuffer)
  })
  return { ...f, player }
}

const state = (over: Partial<SoundState> = {}): SoundState => ({
  shotKey: 's:1',
  clips: [clip('a', 'a.wav', 0), clip('b', 'b.wav', 2)],
  playing: true,
  time: 0.5,
  duration: 4,
  muted: false,
  ...over
})

describe('SoundPlayer', () => {
  it('starts every clip from the playhead on play', async () => {
    const { player, calls, ctx } = make()
    ctx.currentTime = 3
    player.sync(state())
    await flush()
    expect(calls.map((c) => [c.path, c.when, c.offset])).toEqual([
      ['a.wav', 3, 0.5],
      ['b.wav', 4.5, 0]
    ])
  })

  it('does not make a context before the first play', () => {
    let made = 0
    const f = fakeContext()
    const player = new SoundPlayer({ context: () => (made++, f.ctx), read: () => Promise.resolve(new ArrayBuffer(0)) })
    player.sync(state({ playing: false }))
    expect(made).toBe(0)
  })

  it('plays each clip at its own gain', async () => {
    const { player, calls } = make()
    player.sync(state({ clips: [clip('a', 'a.wav', 0, { gain: 0.5 }), clip('b', 'b.wav', 0)] }))
    await flush()
    expect(calls.map((c) => c.gain)).toEqual([0.5, 1])
  })

  it('stops everything on pause', async () => {
    const { player, calls } = make()
    player.sync(state())
    await flush()
    player.sync(state({ playing: false }))
    expect(calls.every((c) => c.stopped)).toBe(true)
  })

  it('restarts on a seek, not on the frame-by-frame advance', async () => {
    const { player, calls, ctx } = make()
    player.sync(state({ time: 0 }))
    await flush()
    expect(calls).toHaveLength(2)
    ctx.currentTime = 0.5
    player.sync(state({ time: 0.5 }))
    await flush()
    expect(calls).toHaveLength(2)
    ctx.currentTime = 0.6
    player.sync(state({ time: 2 }))
    await flush()
    expect(calls.slice(0, 2).every((c) => c.stopped)).toBe(true)
    expect(calls.length).toBeGreaterThan(2)
    expect(calls[2]).toMatchObject({ path: 'a.wav', offset: 2 })
  })

  it('restarts at the loop', async () => {
    const { player, calls, ctx } = make()
    player.sync(state({ time: 3.9 }))
    await flush()
    ctx.currentTime = 0.05
    player.sync(state({ time: 0 }))
    await flush()
    expect(calls.filter((c) => !c.stopped).map((c) => [c.path, c.offset])).toEqual([
      ['a.wav', 0],
      ['b.wav', 0]
    ])
  })

  it('restarts at the loop when the audio clock passes the shot end', async () => {
    const { player, calls, ctx } = make()
    player.sync(state({ time: 3.5 }))
    await flush()
    ctx.currentTime = 0.6
    player.sync(state({ time: 3.9 }))
    await flush()
    const live = calls.filter((c) => !c.stopped)
    expect(live[0]).toMatchObject({ path: 'a.wav' })
    expect(live[0]!.offset).toBeCloseTo(0.1, 6)
  })

  it('mutes through the master gain without touching the sources', async () => {
    const { player, calls, master } = make()
    player.sync(state())
    await flush()
    player.sync(state({ muted: true, time: 0.5 }))
    await flush()
    expect(master.gain.value).toBe(0)
    expect(calls).toHaveLength(2)
    expect(calls.some((c) => c.stopped)).toBe(false)
  })

  it('plays the others when one file fails to decode', async () => {
    const { player, calls } = make({ failing: ['a.wav'] })
    player.sync(state())
    await flush()
    expect(calls.map((c) => c.path)).toEqual(['b.wav'])
    expect([...player.broken()]).toEqual(['a.wav'])
  })

  it('ignores a decode that lands after the shot changed', async () => {
    const { ctx } = make()
    let release: (b: { duration: number }) => void = () => undefined
    const gated = {
      ...ctx,
      decodeAudioData: () => new Promise<{ duration: number }>((r) => (release = r))
    } as unknown as AudioContextLike
    const started: number[] = []
    gated.createBufferSource = () =>
      ({ buffer: null, connect: () => undefined, disconnect: () => undefined, start: () => started.push(1), stop: () => undefined }) as never
    gated.createGain = () => ({ gain: { value: 1 }, connect: () => undefined, disconnect: () => undefined })
    const player = new SoundPlayer({ context: () => gated, read: () => Promise.resolve(new ArrayBuffer(0)) })
    player.sync(state({ clips: [clip('a', 'a.wav', 0)] }))
    await flush()
    player.sync(state({ shotKey: 's:2', clips: [], playing: false }))
    release({ duration: 3 })
    await flush()
    expect(started).toEqual([])
  })
})

describe('SoundPlayer.position', () => {
  it('follows the context clock, behind by the output latency', async () => {
    const { player, ctx } = make({ outputLatency: 0.02 })
    player.sync(state({ time: 1 }))
    await flush()
    ctx.currentTime = 0.5
    expect(player.position()).toBeCloseTo(1.48, 9)
  })

  it('wraps at the shot end', async () => {
    const { player, ctx } = make({ outputLatency: 0.02 })
    player.sync(state({ time: 3.8 }))
    await flush()
    ctx.currentTime = 0.5
    expect(player.position()).toBeCloseTo(0.28, 9)
  })

  it('holds the start until the output latency has passed', () => {
    const { player, ctx } = make({ outputLatency: 0.05 })
    player.sync(state({ time: 1 }))
    ctx.currentTime = 0.01
    expect(player.position()).toBe(1)
  })

  it('is undefined while the context is suspended', () => {
    const { player, ctx } = make({ state: 'suspended' })
    player.sync(state())
    expect(ctx.resumed).toBe(1)
    expect(player.position()).toBeUndefined()
  })

  it('is undefined with no clips, or paused', async () => {
    const { player } = make()
    player.sync(state({ clips: [] }))
    expect(player.position()).toBeUndefined()
    player.sync(state())
    await flush()
    expect(player.position()).toBeDefined()
    player.sync(state({ playing: false }))
    expect(player.position()).toBeUndefined()
  })
})
