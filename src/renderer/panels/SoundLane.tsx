// Fork addition (2026): the Timeline's sound lane and the helpers that add sound files; see MODIFICATIONS.md.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { shotSounds, type PlayedSound } from '@engine/sound'
import type { Scene, Shot } from '@engine/types'
import { useStore } from '../store'
import { getSoundPlayer } from '../sound/player'

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)
/** Shown until a file is decoded. */
const STUB_SECONDS = 1
const ROW_HEIGHT = 24

/** Import a sound file into the project and put it on a shot; says what went wrong in a toast. */
export async function addSoundFile(shotId: string, sourcePath: string, start: number): Promise<void> {
  const s = useStore.getState()
  if (!s.projectFolder) {
    s.toast('Save the project first: sounds are stored in its folder.', 'error')
    return
  }
  try {
    const imported = await window.blockout.importSound(s.projectFolder, sourcePath)
    useStore.getState().addSound({ shotId, path: imported.relativePath, start, label: imported.name })
  } catch (e) {
    useStore.getState().toast(`Couldn't add the sound: ${(e as Error).message}`, 'error')
  }
}

interface Bar {
  clip: PlayedSound
  row: number
}

/** Stack bars that overlap in time into rows. */
function stack(clips: PlayedSound[], lengthOf: (c: PlayedSound) => number): Bar[] {
  const ends: number[] = []
  return [...clips]
    .sort((a, b) => a.start - b.start)
    .map((clip) => {
      let row = ends.findIndex((end) => end <= clip.start + 1e-6)
      if (row < 0) row = ends.length
      ends[row] = clip.start + lengthOf(clip)
      return { clip, row }
    })
}

interface MenuState {
  id: string
  x: number
  y: number
}

export function SoundLane({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element | null {
  const duration = shot.duration
  const clips = useMemo(() => shotSounds(scene, shot), [scene, shot])
  const [, bump] = useState(0)
  const [drag, setDrag] = useState<{ id: string; start: number } | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const laneRef = useRef<HTMLDivElement | null>(null)
  const player = getSoundPlayer()

  useEffect(() => player?.onChange(() => bump((n) => n + 1)), [player])
  const offsetRef = useRef<HTMLInputElement>(null)
  const committed = useRef<{ id: string; value: number } | null>(null)
  const commitOffset = (clipId: string, current: number): void => {
    const input = offsetRef.current
    if (!input) return
    const offset = Number(input.value)
    const known = committed.current?.id === clipId ? committed.current.value : current // a close after Enter must not commit twice
    if (input.value === '' || !Number.isFinite(offset) || offset < 0 || offset === known) return
    committed.current = { id: clipId, value: offset }
    useStore.getState().updateSound(shot.id, clipId, { offset })
  }
  useEffect(() => {
    committed.current = null
    if (!menu) return
    // The menu unmounts on this pointerdown, and a removed input may never blur: keep what was typed.
    const close = (): void => {
      const clip = clips.find((c) => c.id === menu.id)
      if (clip) commitOffset(clip.id, clip.offset ?? 0)
      setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])

  if (clips.length === 0) return null

  const broken = player?.broken() ?? new Set<string>()
  const lengthOf = (c: PlayedSound): number => Math.max(0.05, (player?.length(c.path) ?? STUB_SECONDS) - (c.offset ?? 0))
  const bars = stack(clips, lengthOf)
  const rows = Math.max(1, ...bars.map((b) => b.row + 1))

  const beginDrag = (clip: PlayedSound, e: ReactPointerEvent<HTMLElement>): void => {
    if (clip.kind === 'voice' || e.button !== 0) return
    e.stopPropagation()
    const width = laneRef.current?.clientWidth ?? 400
    const startX = e.clientX
    const state = { id: clip.id, start: clip.start }
    setDrag({ ...state })
    const onMove = (ev: PointerEvent): void => {
      state.start = clip.start + ((ev.clientX - startX) / width) * duration
      setDrag({ ...state })
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDrag(null)
      if (Math.abs(state.start - clip.start) > 1e-6) useStore.getState().updateSound(shot.id, clip.id, { start: Math.round(state.start * 100) / 100 })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const menuClip = menu ? clips.find((c) => c.id === menu.id) : undefined

  return (
    <div className="timeline-track sound-track" style={{ height: rows * ROW_HEIGHT + 10 }}>
      <span className="timeline-track-label">🔊 SOUND</span>
      <div className="timeline-track-lane" ref={laneRef}>
        {bars.map(({ clip, row }) => {
          const start = drag?.id === clip.id ? drag.start : clip.start
          const length = lengthOf(clip)
          const from = clamp(start, 0, duration)
          const to = clamp(start + length, 0, duration)
          const isBroken = broken.has(clip.path)
          const title = isBroken
            ? `can't play ${clip.path}`
            : clip.kind === 'voice'
              ? `voice of line ${clip.lineId}: move the line in the drama`
              : `${clip.path} — drag to move, right-click for more`
          return (
            <div
              key={clip.id}
              className={`sound-bar ${clip.kind}${isBroken ? ' broken' : ''}`}
              data-sound-id={clip.id}
              style={{ left: `${(from / duration) * 100}%`, width: `${((to - from) / duration) * 100}%`, top: 5 + row * ROW_HEIGHT }}
              title={title}
              onPointerDown={(e) => beginDrag(clip, e)}
              onContextMenu={(e) => {
                e.preventDefault()
                if (clip.kind === 'placed') setMenu({ id: clip.id, x: e.clientX, y: e.clientY })
              }}
            >
              <span className="sound-bar-label">{isBroken ? '⚠ ' : ''}{clip.label ?? clip.path.split('/').pop()}</span>
            </div>
          )
        })}
      </div>
      {menu && menuClip && (
        <div className="sound-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          <label>
            Gain
            <input
              key={`gain-${menuClip.id}`}
              type="range"
              min={0}
              max={2}
              step={0.05}
              defaultValue={menuClip.gain ?? 1}
              onPointerUp={(e) => useStore.getState().updateSound(shot.id, menuClip.id, { gain: Number(e.currentTarget.value) })}
              onKeyUp={(e) => useStore.getState().updateSound(shot.id, menuClip.id, { gain: Number(e.currentTarget.value) })}
            />
          </label>
          <label>
            Offset (s)
            <input
              key={`offset-${menuClip.id}`}
              type="number"
              min={0}
              step={0.1}
              defaultValue={menuClip.offset ?? 0}
              ref={offsetRef}
              onBlur={() => commitOffset(menuClip.id, menuClip.offset ?? 0)}
              onKeyDown={(e) => {
                if ('Enter' === e.key) commitOffset(menuClip.id, menuClip.offset ?? 0)
              }}
            />
          </label>
          <button
            className="btn small danger"
            onClick={() => {
              useStore.getState().removeSound(shot.id, menuClip.id)
              setMenu(null)
            }}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  )
}
