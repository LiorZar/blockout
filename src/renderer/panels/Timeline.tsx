// Modified for cross-platform Windows support and the fork's fight re-solve, vehicle speed warnings and glide warnings (natural-motion) and a playhead drawn without the lanes in 2026; see MODIFICATIONS.md.
/**
 * Shoot-mode bottom timeline: transport, a scrubbable second-ruler, and one
 * lane per moving entity (camera first) with draggable mark pills. Reads and
 * writes the doc exclusively through the store; drags update local state for
 * live feedback and commit a single undoable mutate on pointer-up.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { refightShot, toastRefight, useStore } from '../store'
import { evaluatorFor } from '../evaluator-cache' // fork (speed)
import { GAITS } from '@engine/gaits'
import { shotIn } from '@engine/shots' // fork: drafts too
import type { ActorMark, CameraMark, MarkBase, Scene, Shot } from '@engine/types'
import { SoundLane, addSoundFile } from './SoundLane' // fork (sound)
import { FollowPlayhead, Playhead, TimeReadout, useShotChecks } from './playhead' // fork (speed)
import { LABELS_PX, fitWidth, maxZoom, rulerTicks } from './timeline-view' // fork (editing)
import { clampShift, markLanes, snapTime } from '@engine/marks' // fork (editing)
import { shotSounds } from '@engine/sound'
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

/** Live drag state: the marks that move (fork: every selected one, in any lane) and how far, or the one whose hold stretches. */
interface DragState {
  ids: ReadonlySet<string>
  /** Seconds added to their times. */
  dt: number
  /** Seconds added to their holds. */
  dh: number
}

/** Fork (editing): a drag snaps to anything this near (px); Alt turns it off for that drag. */
const SNAP_PX = 7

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
  const selectMarks = useStore((s) => s.selectMarks)
  const toggleMarkSelected = useStore((s) => s.toggleMarkSelected)
  const mutate = useStore((s) => s.mutate)

  const [drag, setDrag] = useState<DragState | null>(null)
  const [panelHeight, setPanelHeight] = useState(240)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  // Fork (editing): zoom 1 fits the shot; the body's width decides how far in it goes.
  const [zoom, setZoom] = useState(1)
  const [bodyWidth, setBodyWidth] = useState(1000)
  const [snap, setSnap] = useState(true)
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  /** The time to keep under a point of the body (px from its left) through a zoom. */
  const anchor = useRef<{ time: number; px: number } | null>(null)
  /** A mark drag has just ended. */
  const dragged = useRef(false)
  const hasShot = !!scene && !!shot
  const shotLength = shot?.duration ?? 1
  const furthest = maxZoom(shotLength, shot?.fps ?? 24, bodyWidth)

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const sized = new ResizeObserver(() => setBodyWidth(body.clientWidth))
    sized.observe(body)
    return () => sized.disconnect()
  }, [hasShot])
  useEffect(() => setZoom(1), [shot?.id])

  /** Zoom by a factor round a point of the body (the middle by default). */
  const zoomBy = (factor: number, px?: number): void => {
    const body = bodyRef.current
    if (!body) return
    const at = px ?? LABELS_PX + fitWidth(body.clientWidth) / 2
    const width = fitWidth(body.clientWidth) * zoom
    anchor.current = { time: ((at + body.scrollLeft - LABELS_PX) / width) * shotLength, px: at }
    setZoom(Math.min(furthest, Math.max(1, zoom * factor)))
  }
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body || !anchor.current) return
    body.scrollLeft = LABELS_PX + (anchor.current.time / shotLength) * fitWidth(body.clientWidth) * zoom - anchor.current.px
    anchor.current = null
  }, [zoom, shotLength])
  // Ctrl + wheel over the timeline zooms it (React's own wheel listener can't stop the page's zoom).
  const zoomRef = useRef(zoomBy)
  zoomRef.current = zoomBy
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomRef.current(Math.exp(-e.deltaY * 0.002), e.clientX - body.getBoundingClientRect().left)
    }
    body.addEventListener('wheel', onWheel, { passive: false })
    return () => body.removeEventListener('wheel', onWheel)
  }, [hasShot])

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
      const sh = shotIn(sc, shot.id)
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
      const sh = shotIn(doc.scenes.find((s) => s.id === scene.id), shot.id)
      if (sh) sh.fps = fps
      // Fork: staged fights move their impacts onto the new frame grid.
      const sc = doc.scenes.find((s) => s.id === scene.id)
      if (sc && sh) fights = refightShot(sc, sh)
    })
    toastRefight(fights)
  }

  /* ------------------------------- ruler --------------------------------- */
  const ticks = rulerTicks(duration, shot.fps, fitWidth(bodyWidth) * zoom)
  /** Fork (editing): what a time snaps to besides the frames: the shot's ends, where the playhead stood, marks and their holds' ends, sounds. */
  const snapTargets = (moving: ReadonlySet<string>, head?: number): number[] => [
    0,
    duration,
    ...(head === undefined ? [] : [head]),
    ...markLanes(scene, shot.id).flatMap((lane) => lane.marks.filter((m) => !moving.has(m.id)).flatMap((m) => (m.hold > 0 ? [m.time, m.time + m.hold] : [m.time]))),
    ...shotSounds(scene, shot).map((c) => c.start)
  ]
  const snapped = (time: number, targets: number[], width: number, free: boolean): number =>
    clamp(free || !snap ? time : snapTime(time, targets, (SNAP_PX / width) * duration, shot.fps), 0, duration)

  const scrubTo = (e: ReactPointerEvent<HTMLElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = clamp(e.clientX - rect.left, 0, rect.width)
    setPlaying(false)
    setTime(snapped((x / rect.width) * duration, snapTargets(new Set()), rect.width, e.altKey))
  }

  const onRulerPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    scrubTo(e)
  }
  const onRulerPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTo(e)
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
    // Fork (editing): dragging one of several selected marks moves them all. Shift-click multi-selection is handled
    // on click (toggleMarkSelected); don't collapse it to a single mark here on pointer-down.
    const sel = useStore.getState().selection
    const group = mode === 'move' && sel?.kind === 'marks' && sel.markIds.includes(mark.id) ? sel.markIds : [mark.id]
    if (!e.shiftKey && group.length === 1) setSelection({ kind: 'mark', entityId, markId: mark.id })

    const ids = new Set(group)
    const moving = markLanes(scene, shot.id).flatMap((lane) => lane.marks.filter((m) => ids.has(m.id)))
    const targets = snapTargets(ids, useStore.getState().time)
    let state: DragState = { ids, dt: 0, dh: 0 }

    const onMove = (ev: PointerEvent): void => {
      const by = ((ev.clientX - startX) / w) * duration
      if (Math.abs(ev.clientX - startX) < 2 && state.dt === 0 && state.dh === 0) return // a click, not a drag
      if (mode === 'move') {
        const dt = clampShift(moving, snapped(mark.time + by, targets, w, ev.altKey) - mark.time, duration)
        state = { ids, dt, dh: 0 }
        setTime(clamp(mark.time + dt, 0, duration))
      } else {
        const end = snapped(mark.time + mark.hold + by, targets, w, ev.altKey)
        state = { ids, dt: 0, dh: Math.max(0, end - mark.time) - mark.hold }
      }
      setDrag(state)
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', stop)
      setDrag(null)
    }
    const onUp = (): void => {
      stop()
      // The click that ends a drag selects nothing: a moved group stays selected.
      dragged.current = state.dt !== 0 || state.dh !== 0
      setTimeout(() => (dragged.current = false), 0)
      if (state.dt !== 0) useStore.getState().moveMarks(group, state.dt)
      if (state.dh !== 0)
        mutate('stretch mark', (doc) => {
          const m = findMarkInDoc(doc, scene.id, shot.id, entityId, mark.id)
          if (m) m.hold = clamp(mark.hold + state.dh, 0, duration - m.time)
        })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', stop)
  }

  /** Fork (editing): a drag from an empty spot of the lanes selects every mark its box touches (Shift adds); a click there clears the selection. */
  const onLanesPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.mark-pill, .sound-bar, .sound-menu, .timeline-track-label, .timeline-ruler-row')) return
    const content = e.currentTarget
    const start = { x: e.clientX, y: e.clientY }
    const selected = useStore.getState().selection
    const kept = e.shiftKey ? (selected?.kind === 'mark' ? [selected.markId] : selected?.kind === 'marks' ? selected.markIds : []) : []
    let moved = false
    const onMove = (ev: PointerEvent): void => {
      moved ||= Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4
      if (!moved) return
      const box = { left: Math.min(start.x, ev.clientX), right: Math.max(start.x, ev.clientX), top: Math.min(start.y, ev.clientY), bottom: Math.max(start.y, ev.clientY) }
      const frame = content.getBoundingClientRect()
      setBand({ x: box.left - frame.left, y: box.top - frame.top, w: box.right - box.left, h: box.bottom - box.top })
      const hit: string[] = []
      for (const lane of content.querySelectorAll<HTMLElement>('.timeline-track[data-lane]')) {
        const row = lane.getBoundingClientRect()
        if (row.bottom < box.top || row.top > box.bottom) continue
        const width = row.width - LABELS_PX - 24
        for (const m of markLanes(scene, shot.id).find((l) => l.id === lane.dataset.lane)?.marks ?? []) {
          const x = row.left + LABELS_PX + (m.time / duration) * width
          if (x <= box.right && x + Math.max(22, (m.hold / duration) * width) >= box.left) hit.push(m.id)
        }
      }
      selectMarks([...new Set([...kept, ...hit])])
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', stop)
      setBand(null)
    }
    const onUp = (): void => {
      stop()
      if (!moved && !e.shiftKey) setSelection(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', stop)
  }

  const deleteMark = (entityId: string | 'camera', markId: string): void => {
    mutate('delete mark', (doc) => {
      const sc = doc.scenes.find((s) => s.id === scene.id)
      const sh = shotIn(sc, shot.id)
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
      if (dragged.current) return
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
        {/* Fork (editing) */}
        <button className={`btn small${snap ? ' active' : ''}`} onClick={() => setSnap(!snap)} title="Snap drags to frames, marks, sounds and the playhead (hold Alt to turn it off for one drag)">
          Snap
        </button>
        <div className="timeline-zoom" title="Zoom the timeline: Ctrl + wheel">
          <button className="btn small" disabled={zoom <= 1} onClick={() => zoomBy(1 / 1.6)}>
            −
          </button>
          <button className="btn small" disabled={zoom <= 1} onClick={() => setZoom(1)}>
            Fit
          </button>
          <button className="btn small" disabled={zoom >= furthest} onClick={() => zoomBy(1.6)}>
            +
          </button>
        </div>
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
              onClick={() => {
                setSelection({ kind: 'mark', entityId: w.entityId, markId: w.toMarkId })
                // Fork (editing): and go there.
                const mark = lanes.find((l) => l.entityId === w.entityId)?.marks.find((m) => m.id === w.toMarkId)
                if (mark) setTime(clamp(mark.time, 0, duration))
              }}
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
            <span key={`glide-${g.entityId}-${g.from}`} className="warning-chip" style={{ cursor: 'pointer' }} onClick={() => (setSelection({ kind: 'entity', entityId: g.entityId }), setTime(clamp(g.from, 0, duration)))}>
              ⚠ {g.message}
            </span>
          ))}
        </div>
      </div>

      {/* Fork: the ruler, the lanes and the playhead share one scrolled box, so a time is the same x in all three. */}
      <div className="timeline-body" ref={bodyRef}>
        <div
          className="timeline-content"
          style={zoom > 1 ? { width: LABELS_PX + 24 + fitWidth(bodyWidth) * zoom } : undefined}
          onPointerDown={onLanesPointerDown}
        >
        <div className="timeline-ruler-row">
          <div className="timeline-corner" />
          <div
            className="timeline-ruler"
            onPointerDown={onRulerPointerDown}
            onPointerMove={onRulerPointerMove}
          >
            {ticks.map(({ t, label }) => (
              <div
                key={t}
                className="ruler-tick"
                style={{ left: `${(t / duration) * 100}%` }}
              >
                {label}
              </div>
            ))}
            <Playhead duration={duration} />
          </div>
        </div>
        {lanes.map((lane) => (
          <div className="timeline-track" key={lane.key} data-lane={lane.entityId}>
            {lane.label}
            <Lane
              entityId={lane.entityId}
              marks={lane.marks}
              duration={duration}
              drag={drag && lane.marks.some((m) => drag.ids.has(m.id)) ? drag : null}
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
        {zoom > 1 && <FollowPlayhead body={bodyRef} duration={duration} />}
        {band && <div className="timeline-band" style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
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
  /** The live drag, when it moves marks of this lane. */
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
        const dragged = drag?.ids.has(mark.id) ? drag : null
        const t = mark.time + (dragged?.dt ?? 0)
        const hold = mark.hold + (dragged?.dh ?? 0)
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
  const shot: Shot | undefined = shotIn(scene, shotId)
  if (!scene || !shot) return null
  if (entityId === 'camera') {
    return shot.camera.marks.find((m) => m.id === markId) ?? null
  }
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const track = take?.tracks.find((t) => t.entityId === entityId)
  return track?.marks.find((m) => m.id === markId) ?? null
}
