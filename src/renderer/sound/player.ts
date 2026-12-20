// Fork addition (2026): plays a shot's sound clips from the playhead with Web Audio; see MODIFICATIONS.md.
import type { PlayedSound } from '@engine/sound'
import { scheduleFrom } from './schedule'

export interface AudioBufferLike {
  duration: number
}
interface NodeLike {
  connect(destination: unknown): unknown
  disconnect(): void
}
export interface GainLike extends NodeLike {
  gain: { value: number }
}
export interface SourceLike extends NodeLike {
  buffer: AudioBufferLike | null
  start(when: number, offset: number, duration: number): void
  stop(): void
}
/** The slice of AudioContext the player uses, so tests can fake it. */
export interface AudioContextLike {
  readonly currentTime: number
  readonly state: string
  readonly outputLatency?: number
  readonly destination: unknown
  resume(): Promise<void>
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>
  createBufferSource(): SourceLike
  createGain(): GainLike
}

export interface SoundState {
  /** Scene id + ':' + shot id: a change stops everything. */
  shotKey: string
  clips: PlayedSound[]
  playing: boolean
  time: number
  duration: number
  muted: boolean
  /** Project folder: decoded files are cached per folder. */
  folder?: string
}

interface PlayerDeps {
  context: () => AudioContextLike
  read: (path: string) => Promise<ArrayBuffer>
  /** Where files are decoded when it isn't the playing context (keeps the playing one unmade until the first play). */
  decoder?: () => Pick<AudioContextLike, 'decodeAudioData'>
}

/** A frame-to-frame difference in the playhead above this, against the audio clock, is a seek. */
const SEEK_SECONDS = 0.1

export class SoundPlayer {
  private ctx: AudioContextLike | null = null
  private master: GainLike | null = null
  private sources: { source: SourceLike; gain: GainLike }[] = []
  private cache = new Map<string, Promise<AudioBufferLike>>()
  private lengths = new Map<string, number>()
  private bad = new Set<string>()
  private cacheFolder: string | undefined
  private listeners = new Set<() => void>()
  private generation = 0
  private last: SoundState | null = null
  private clipsKey = ''
  private muted = false
  /** The playhead at the audio clock's `ctx` time (while active). */
  private anchor: { time: number; ctx: number; duration: number } | null = null

  constructor(private readonly deps: PlayerDeps) {}

  sync(state: SoundState): void {
    const prev = this.last
    this.last = state
    this.muted = state.muted
    if (this.master) this.master.gain.value = state.muted ? 0 : 1
    if (state.folder !== this.cacheFolder) {
      this.cache.clear()
      this.lengths.clear()
      this.bad.clear()
      this.cacheFolder = state.folder
    }
    if (!state.playing || state.clips.length === 0) {
      if (this.anchor || this.sources.length > 0) this.stopAll()
      this.clipsKey = ''
      return
    }
    const ctx = this.context()
    if (ctx.state !== 'running') {
      // Browsers keep a context suspended until a user gesture: the picture runs on its own clock until it runs.
      if (this.anchor) this.stopAll()
      void ctx.resume().catch(() => undefined)
      return
    }
    const key = state.clips.map((c) => `${c.id}|${c.path}|${c.start}|${c.offset ?? 0}|${c.gain ?? 1}`).join('\n')
    const changed = !this.anchor || !prev || prev.shotKey !== state.shotKey || key !== this.clipsKey
    this.clipsKey = key
    if (changed) return this.begin(state, state.time, ctx)
    const anchor = this.anchor!
    const heard = anchor.time + (ctx.currentTime - anchor.ctx)
    if (heard >= state.duration) return this.begin(state, heard % state.duration, ctx)
    const shown = this.position()
    if (shown !== undefined && Math.abs(state.time - shown) > SEEK_SECONDS) this.begin(state, state.time, ctx)
  }

  /** Where the picture should be, in shot seconds: the audio clock held back by the output latency. */
  position(): number | undefined {
    const anchor = this.anchor
    const ctx = this.ctx
    if (!anchor || !ctx || ctx.state !== 'running') return undefined
    const elapsed = ctx.currentTime - anchor.ctx
    const latency = ctx.outputLatency ?? 0
    const t = elapsed < latency ? anchor.time : anchor.time + elapsed - latency
    return anchor.duration > 0 ? t % anchor.duration : t
  }

  broken(): Set<string> {
    return new Set(this.bad)
  }

  /** Seconds of a decoded file, once it is decoded. */
  length(path: string): number | undefined {
    return this.lengths.get(path)
  }

  /** Decode files ahead of play (lengths and broken marks for the lane). */
  prepare(paths: string[], folder?: string): void {
    if (folder !== this.cacheFolder) {
      this.cache.clear()
      this.lengths.clear()
      this.bad.clear()
      this.cacheFolder = folder
    }
    for (const path of paths) void this.buffer(path).catch(() => undefined)
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  dispose(): void {
    this.stopAll()
    this.listeners.clear()
    this.cache.clear()
  }

  private context(): AudioContextLike {
    if (!this.ctx) {
      this.ctx = this.deps.context()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.muted ? 0 : 1
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }

  private buffer(path: string): Promise<AudioBufferLike> {
    let entry = this.cache.get(path)
    if (!entry) {
      const decode = async (): Promise<AudioBufferLike> => {
        const data = await this.deps.read(path)
        return (this.deps.decoder ? this.deps.decoder() : this.context()).decodeAudioData(data)
      }
      entry = decode().then(
        (buffer) => {
          this.lengths.set(path, buffer.duration)
          this.notify()
          return buffer
        },
        (error: unknown) => {
          this.bad.add(path)
          this.notify()
          throw error
        }
      )
      this.cache.set(path, entry)
    }
    return entry
  }

  private notify(): void {
    for (const cb of this.listeners) cb()
  }

  private stopAll(): void {
    this.generation++
    for (const { source, gain } of this.sources) {
      try {
        source.stop()
      } catch {
        // a source that never started has nothing to stop
      }
      source.disconnect()
      gain.disconnect()
    }
    this.sources = []
    this.anchor = null
  }

  private begin(state: SoundState, playhead: number, ctx: AudioContextLike): void {
    this.stopAll()
    const generation = this.generation
    this.anchor = { time: playhead, ctx: ctx.currentTime, duration: state.duration }
    const startedAt = ctx.currentTime
    for (const clip of state.clips) {
      void this.buffer(clip.path).then(
        (buffer) => {
          // A decode that lands after a stop, a seek or another shot starts nothing from this call.
          if (generation !== this.generation) return
          const now = ctx.currentTime
          const head = playhead + (now - startedAt)
          const [slot] = scheduleFrom([clip], head, new Map([[clip.path, buffer.duration]]), state.duration)
          if (!slot) return
          const source = ctx.createBufferSource()
          const gain = ctx.createGain()
          gain.gain.value = clip.gain ?? 1
          source.buffer = buffer
          source.connect(gain)
          gain.connect(this.master!)
          source.start(now + slot.delay, slot.offset, slot.duration)
          this.sources.push({ source, gain })
        },
        () => undefined
      )
    }
  }
}

let player: SoundPlayer | undefined

export function getSoundPlayer(): SoundPlayer | undefined {
  return player
}

export function setSoundPlayer(next: SoundPlayer | undefined): void {
  player = next
}
