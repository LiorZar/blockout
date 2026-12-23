// Modified for cross-platform Windows support and the fork's fight re-solve, vehicle speed warnings and glide warnings (natural-motion) and a playhead drawn without the lanes in 2026; see MODIFICATIONS.md.
/**
 * Shoot-mode bottom timeline: transport, a scrubbable second-ruler, and one
 * lane per moving entity (camera first) with draggable mark pills. Reads and
 * writes the doc exclusively through the store; drags update local state for
 * live feedback and commit a single undoable mutate on pointer-up.
 */

import { memo, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { refightShot, toastRefight, useStore } from '../store'
import { evaluatorFor } from '../evaluator-cache' // fork (speed)
import { GAITS } from '@engine/gaits'
import type { ActorMark, CameraMark, MarkBase, Scene, Shot } from '@engine/types'
import { SoundLane, addSoundFile } from './SoundLane' // fork (sound)
import { Playhead, TimeReadout, useShotChecks } from './playhead' // fork (speed)
import { SOUND_EXTENSIONS, isSoundFileName } from '../../shared/sound-files'

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/** Human-readable label for a speed-warning suggestion. */
function suggestionLabel(suggestion: string): string {
  if (suggestion === 'addTime') return 'more time'
  const g = GAITS[suggestion as keyof typeof GAITS]
  return g ? g.name.toLowerCase() : suggestion
}

interface TimelineLane {
  key: string
  entityId: string | 'camera'
  label: JSX.Element
  marks: MarkBase[]
}

/** Live drag state: which mark, which handle, and its provisional values. */
interface DragState {
  entityId: string | 'camera'
  markId: string
  mode: 'move' | 'stretch'
  time: number
  hold: number
}

export function Timeline(): JSX.Element {
  const scene = useStore((s) => s.scene())
  const shot = useStore((s) => s.shot())
  const playing = useStore((s) => s.playing)
  const selection = useStore((s) => s.selection)
  const setTime = useStore((s) => s.setTime)
  const setPlaying = useStore((s) => s.setPlaying)
  const muted = useStore((s) => s.muted) // fork (sound)
  const setMuted = useStore((s) => s.setMuted)
  const setSelection = useStore((s) => s.setSelection)
  const toggleMarkSelected = useStore((s) => s.toggleMarkSelected)
  const mutate = useStore((s) => s.mutate)

  const [drag, setDrag] = useState<DragState | null>(null)
  const [panelHeight, setPanelHeight] = useState(240)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // Drag the top edge to resize the whole timeline — big casts need lanes.
  const onResizeStart = (e: ReactPointerEvent): void => {
    e.preventDefault()
    const startY = e.clientY
    const startH = panelHeight
    const move = (ev: PointerEvent): void => {
      setPanelHeight(Math.min(window.innerHeight * 0.6, Math.max(110, startH + (startY - ev.clientY))))
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const evaluator = useMemo(
    () => (scene && shot ? evaluatorFor(scene, shot) : null),
    [scene, shot]
  )
  const { crossings, warnings, glides } = useShotChecks(evaluator)
  // Fork (speed): the lanes are memoised; they reach the current handlers through this.
  const handlers = useRef<LaneHandlers | null>(null)

  if (!scene || !shot) {
    return <div className="timeline" />
  }

  const duration = shot.duration
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)

  /* --------------------------- build the lanes --------------------------- */
  const selectAllMarksInLane = useStore.getState().selectAllMarksInLane
  const laneLabelProps = (entityId: string | 'camera'): React.HTMLAttributes<HTMLSpanElement> => ({
    onClick: () => selectAllMarksInLane(entityId),
    style: { cursor: 'pointer' },
    title: 'Click: select ALL marks in this lane (⌫ deletes them together)'
  })

  const lanes: TimelineLane[] = []
  lanes.push({
    key: 'camera',
    entityId: 'camera',
    label: (
      <span className="timeline-track-label" {...laneLabelProps('camera')}>
        🎥 CAMERA
      </span>
    ),
    marks: shot.camera.marks
  })
  if (take) {
    for (const track of take.tracks) {
      const entity = scene.entities.find((e) => e.id === track.entityId)
      if (!entity) continue
      const color = entity.label?.color ?? '#9b9ba6'
      const name = entity.label?.text || entity.name
      lanes.push({
        key: entity.id,
        entityId: entity.id,
        label: (
          <span className="timeline-track-label" {...laneLabelProps(entity.id)}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: color,
                flexShrink: 0
              }}
            />
            {name}
          </span>
        ),
        marks: track.marks
      })
    }
  }

  const anyMarks = lanes.some((l) => l.marks.length > 0)

  /* ----------------------------- transport ------------------------------- */
  const onDuration = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const raw = Number(e.target.value)
    if (Number.isNaN(raw)) return
    const next = clamp(raw, 0.5, 60)
    let fights: ReturnType<typeof refightShot> = []
    mutate('shot duration', (doc) => {
      const sc = doc.scenes.find((s) => s.id === scene.id)
      const sh = sc?.shots.find((s) => s.id === shot.id)
      if (!sc || !sh) return
      // Duration only — NEVER clamp marks. The blocking take is SHARED
      // across shots (coverage model): clamping would silently destroy
      // every other shot's choreography, and the evaluator handles marks
      // beyond the duration fine (they're simply not reached).
      sh.duration = next
      fights = refightShot(sc, sh) // Fork: staged fights follow the new end.
    })
    toastRefight(fights)
    if (useStore.getState().time > next) setTime(next)
  }

  const onFps = (e: React.ChangeEvent<HTMLSelectElement>): void => {
    const fps = Number(e.target.value)
    if (Number.isNaN(fps)) return
    let fights: ReturnType<typeof refightShot> = []
    mutate('shot fps', (doc) => {
      const sh = doc.scenes.flatMap((s) => s.shots).find((s) => s.id === shot.id)
      if (sh) sh.fps = fps
      // Fork: staged fights move their impacts onto the new frame grid.
      const sc = doc.scenes.find((s) => s.id === scene.id)
      if (sc && sh) fights = refightShot(sc, sh)
    })
    toastRefight(fights)
  }

  /* ------------------------------- ruler --------------------------------- */
  const ticks: number[] = []
  for (let t = 0; t <= Math.floor(duration); t++) ticks.push(t)

  const scrubTo = (clientX: number, el: HTMLElement): void => {
    const rect = el.getBoundingClientRect()
    const x = clamp(clientX - rect.left, 0, rect.width)
    setPlaying(false)
    setTime(clamp((x / rect.width) * duration, 0, duration))
  }

  const onRulerPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    scrubTo(e.clientX, el)
  }
  const onRulerPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTo(e.clientX, e.currentTarget)
  }

  /* ------------------------------- pills --------------------------------- */
  const laneWidth = (): number => {
    const body = bodyRef.current
    if (!body) return 400
    const lane = body.querySelector('.timeline-track-lane')
    return lane ? (lane as HTMLElement).clientWidth : 400
  }

  const beginDrag = (
    entityId: string | 'camera',
    mark: MarkBase,
    mode: 'move' | 'stretch',
    e: ReactPointerEvent<HTMLElement>
  ): void => {
    e.stopPropagation()
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    const w = laneWidth()
    const startX = e.clientX
    const startTime = mark.time
    const startHold = mark.hold
    // Shift-click multi-selection is handled on click (toggleMarkSelected);
    // don't collapse it to a single mark here on pointer-down.
    if (!e.shiftKey) setSelection({ kind: 'mark', entityId, markId: mark.id })

    const localState: DragState = { entityId, markId: mark.id, mode, time: startTime, hold: startHold }
    setDrag(localState)

    const onMove = (ev: PointerEvent): void => {
      const dt = ((ev.clientX - startX) / w) * duration
      if (mode === 'move') {
        localState.time = clamp(startTime + dt, 0, duration - startHold)
        setTime(localState.time)
      } else {
        localState.hold = clamp(startHold + dt, 0, duration - startTime)
      }
      setDrag({ ...localState })
    }

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      mutate(mode === 'move' ? 'move mark' : 'stretch mark', (doc) => {
        const m = findMarkInDoc(doc, scene.id, shot.id, entityId, mark.id)
        if (!m) return
        if (mode === 'move') m.time = clamp(localState.time, 0, duration - m.hold)
        else m.hold = clamp(localState.hold, 0, duration - m.time)
      })
      setDrag(null)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const deleteMark = (entityId: string | 'camera', markId: string): void => {
    mutate('delete mark', (doc) => {
      const sc = doc.scenes.find((s) => s.id === scene.id)
      const sh = sc?.shots.find((s) => s.id === shot.id)
      if (!sc || !sh) return
      if (entityId === 'camera') {
        sh.camera.marks = sh.camera.marks.filter((m) => m.id !== markId)
        delete sh.camera.move // fork (shared-camera-moves): the path is no longer the move's
      } else {
        const tk = sc.blocking.find((b) => b.id === sh.blockingTakeId)
        const tr = tk?.tracks.find((t) => t.entityId === entityId)
        if (tr) tr.marks = tr.marks.filter((m) => m.id !== markId)
      }
    })
    if (selection?.kind === 'mark' && selection.markId === markId) setSelection(null)
  }

  /* ------------------------------- sound --------------------------------- */
  // Fork (sound): a button (file picker) and a drop on the timeline add a sound clip.
  const onAddSound = async (): Promise<void> => {
    const path = await window.blockout.pickFile([{ name: 'Sound', extensions: SOUND_EXTENSIONS }])
    if (path) await addSoundFile(shot.id, path, Math.round(useStore.getState().time * 100) / 100)
  }
  const onDropSound = (e: React.DragEvent<HTMLDivElement>): void => {
    // Fork (sound): a drop of files is always ours, or Electron would navigate the window to the file.
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    const dropped = [...e.dataTransfer.files]
    for (const f of dropped) if (!isSoundFileName(f.name)) useStore.getState().toast(`not a sound file: ${f.name}`, 'error')
    const files = dropped.filter((f) => isSoundFileName(f.name))
    if (files.length === 0) return
    const lane = bodyRef.current?.querySelector('.timeline-track-lane')?.getBoundingClientRect()
    const at = lane && lane.width > 0 ? clamp(((e.clientX - lane.left) / lane.width) * duration, 0, duration) : useStore.getState().time
    for (const file of files) void addSoundFile(shot.id, window.blockout.pathForFile(file), Math.round(at * 100) / 100)
  }

  // Fork: one chip for every 180° crossing; a click goes to the next one after the playhead.
  const camMarks = [...shot.camera.marks].sort((a, b) => a.time - b.time)
  const onNextCrossing = (): void => {
    const time = useStore.getState().time
    const cuts = crossings.flatMap((c) => camMarks[c.toMark - 1] ?? []) // the checks may be an edit behind
    const mark = cuts.find((m) => m.time > time + 1e-3) ?? cuts[0]
    if (!mark) return
    setPlaying(false)
    setTime(clamp(mark.time, 0, duration))
    setSelection({ kind: 'mark', entityId: 'camera', markId: mark.id })
  }

  handlers.current = {
    onSelect: (entityId, markId, shiftKey) => {
      if (shiftKey) toggleMarkSelected(entityId, markId)
      else setSelection({ kind: 'mark', entityId, markId })
    },
    onBeginDrag: beginDrag,
    onDelete: deleteMark
  }
  /** The marks selected in a lane: one, several, or none. */
  const selectedIn = (entityId: string): string | string[] | null => {
    if (selection?.kind === 'mark') return selection.entityId === entityId ? selection.markId : null
    if (selection?.kind === 'marks') return selection.entityId === entityId || selection.entityId === '*' ? selection.markIds : null
    return null
  }

  return (
    <div
      className="timeline"
      style={{ height: panelHeight }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={onDropSound}
    >
      <div
        className="timeline-resizer"
        onPointerDown={onResizeStart}
        title="Drag to resize the timeline"
      />
      <div className="timeline-toolbar">
        <button className="btn small" onClick={() => setPlaying(!playing)}>
          {playing ? '⏸' : '▶'}
        </button>
        <button
          className="btn small"
          onClick={() => setMuted(!muted)}
          title={muted ? 'Sound is muted: click to hear the shot' : 'Mute the sound of the shot'}
        >
          {muted ? '🔇' : '🔊'}
        </button>
        <button className="btn small" onClick={() => void onAddSound()} title="Add a sound file (voice, effect, music) at the playhead, or drop one on the timeline">
          + Sound
        </button>
        <TimeReadout duration={duration} />
        <label className="timeline-field">
          <span>Dur</span>
          <input
            type="number"
            min={0.5}
            max={60}
            step={0.5}
            value={duration}
            onChange={onDuration}
            style={{ width: 62 }}
          />
        </label>
        <label className="timeline-field">
          <span>fps</span>
          <select value={shot.fps} onChange={onFps} style={{ width: 58 }}>
            <option value={24}>24</option>
            <option value={25}>25</option>
            <option value={30}>30</option>
          </select>
        </label>
        <button
          className="btn small"
          disabled={!anyMarks}
          onClick={() => useStore.getState().selectAllMarks()}
          title={`Select every mark on every lane (${window.blockout.platform.primaryModifier}A) — then ⌫ deletes them all, or shift times together in the inspector`}
        >
          Select all
        </button>
        <div className="timeline-warnings">
          {crossings.length > 0 && (
            <span
              className="warning-chip"
              style={{ cursor: 'pointer' }}
              onClick={onNextCrossing}
              title={`The camera crosses the 180° line (the axis between your two lead characters) between these marks — screen direction will flip. Intentional crossings are fine; otherwise keep coverage on one side.\n\nCamera marks: ${crossings.map((c) => `${c.fromMark} → ${c.toMark}`).join(', ')}\nClick: go to the next one`}
            >
              🎬 180° line crossed{crossings.length > 1 ? ` ×${crossings.length}` : `: cam mark ${crossings[0]!.fromMark} → ${crossings[0]!.toMark}`}
            </span>
          )}
          {warnings.map((w) => (
            <span
              key={`${w.entityId}-${w.legIndex}-${w.message ?? ''}`}
              className="warning-chip"
              style={{ cursor: 'pointer' }}
              onClick={() =>
                setSelection({ kind: 'mark', entityId: w.entityId, markId: w.toMarkId })
              }
            >
              {/* Fork (street-kit): a vehicle's or a follow camera's warning comes in words. */}
              {w.message ? (
                `⚠ ${w.message}`
              ) : (
                <>
                  ⚠ {w.entityName}: implied {w.verdict.impliedSpeed.toFixed(1)} m/s — try{' '}
                  {suggestionLabel(w.verdict.suggestion)}
                </>
              )}
            </span>
          ))}
          {/* Fork (natural-motion): a bot gliding under a clip that doesn't step it. */}
          {glides.map((g) => (
            <span key={`glide-${g.entityId}-${g.from}`} className="warning-chip" style={{ cursor: 'pointer' }} onClick={() => setSelection({ kind: 'entity', entityId: g.entityId })}>
              ⚠ {g.message}
            </span>
          ))}
        </div>
      </div>

      {/* Fork: the ruler, the lanes and the playhead share one scrolled box, so a time is the same x in all three. */}
      <div className="timeline-body" ref={bodyRef}>
        <div className="timeline-content">
        <div className="timeline-ruler-row">
          <div
            className="timeline-ruler"
            onPointerDown={onRulerPointerDown}
            onPointerMove={onRulerPointerMove}
          >
            {ticks.map((t) => (
              <div
                key={t}
                className="ruler-tick"
                style={{ left: `${(t / duration) * 100}%` }}
              >
                {t}s
              </div>
            ))}
            <Playhead duration={duration} />
          </div>
        </div>
        {lanes.map((lane) => (
          <div className="timeline-track" key={lane.key}>
            {lane.label}
            <Lane
              entityId={lane.entityId}
              marks={lane.marks}
              duration={duration}
              drag={drag?.entityId === lane.entityId ? drag : null}
              selected={selectedIn(lane.entityId)}
              handlers={handlers}
            />
          </div>
        ))}
        <SoundLane scene={scene} shot={shot} />
        {!anyMarks && (
          <div className="timeline-empty">
            Select the camera or an actor and press M, then click the floor to drop marks.
          </div>
        )}
        <Playhead duration={duration} />
        </div>
      </div>
    </div>
  )
}

interface LaneHandlers {
  onSelect: (entityId: string | 'camera', markId: string, shiftKey: boolean) => void
  onBeginDrag: (
    entityId: string | 'camera',
    mark: MarkBase,
    mode: 'move' | 'stretch',
    e: ReactPointerEvent<HTMLElement>
  ) => void
  onDelete: (entityId: string | 'camera', markId: string) => void
}

interface LaneProps {
  entityId: string | 'camera'
  marks: MarkBase[]
  duration: number
  /** The live drag, when it is in this lane. */
  drag: DragState | null
  selected: string | string[] | null
  handlers: React.RefObject<LaneHandlers>
}

/** Fork (speed): memoised, so an edit redraws only the lanes it touched (the store keeps the other marks' identity). */
const Lane = memo(function Lane({ entityId, marks, duration, drag, selected, handlers }: LaneProps): JSX.Element {
  // 1-based index by time order.
  const ordered = [...marks].sort((a, b) => a.time - b.time)
  const indexOf = new Map(ordered.map((m, i) => [m.id, i + 1]))
  const isSelected = new Set(typeof selected === 'string' ? [selected] : (selected ?? []))

  return (
    <div className="timeline-track-lane">
      {marks.map((mark) => {
        const isDragging = drag?.markId === mark.id
        const t = isDragging && drag ? drag.time : mark.time
        const hold = isDragging && drag ? drag.hold : mark.hold
        return (
          <div
            key={mark.id}
            className={`mark-pill${isSelected.has(mark.id) ? ' selected' : ''}`}
            style={{ left: `${(t / duration) * 100}%`, width: `max(22px, ${(hold / duration) * 100}%)` }}
            onPointerDown={(e) => handlers.current?.onBeginDrag(entityId, mark, 'move', e)}
            onClick={(e) => {
              e.stopPropagation()
              handlers.current?.onSelect(entityId, mark.id, e.shiftKey)
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              handlers.current?.onDelete(entityId, mark.id)
            }}
          >
            {indexOf.get(mark.id)}
            <span
              className="stretch"
              onPointerDown={(e) => handlers.current?.onBeginDrag(entityId, mark, 'stretch', e)}
            />
          </div>
        )
      })}
    </div>
  )
})

/** Locate a mark inside a mutable doc for a committing mutation. */
function findMarkInDoc(
  doc: { scenes: Scene[] },
  sceneId: string,
  shotId: string,
  entityId: string | 'camera',
  markId: string
): (CameraMark | ActorMark) | null {
  const scene = doc.scenes.find((s) => s.id === sceneId)
  const shot: Shot | undefined = scene?.shots.find((s) => s.id === shotId)
  if (!scene || !shot) return null
  if (entityId === 'camera') {
    return shot.camera.marks.find((m) => m.id === markId) ?? null
  }
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const track = take?.tracks.find((t) => t.entityId === entityId)
  return track?.marks.find((m) => m.id === markId) ?? null
}
