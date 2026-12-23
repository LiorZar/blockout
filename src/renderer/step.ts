// Fork addition (2026): the keys that step the playhead; see MODIFICATIONS.md.
import { onFrame, type MarkLane } from '@engine/marks'
import type { Shot } from '@engine/types'
import type { Selection } from './store'

export const STEP_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

/** Where a step key takes the playhead: a frame (a second with Shift), the previous / next mark of the selected lane or the camera, or an end. */
export function stepped(key: string, shift: boolean, time: number, shot: Shot, lanes: MarkLane[], selection: Selection): number {
  const inShot = (t: number): number => Math.min(shot.duration, Math.max(0, t))
  if (key === 'Home') return 0
  if (key === 'End') return shot.duration
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const way = key === 'ArrowLeft' ? -1 : 1
    return inShot(shift ? time + way : onFrame(time, shot.fps) + way / shot.fps)
  }
  const id = selection && 'entityId' in selection && selection.entityId !== '*' ? selection.entityId : 'camera'
  const times = (lanes.find((l) => l.id === id) ?? lanes[0])?.marks.map((m) => m.time).sort((a, b) => a - b) ?? []
  const next = key === 'ArrowDown' ? times.find((t) => t > time + 1e-3) : times.reverse().find((t) => t < time - 1e-3)
  return next === undefined ? time : inShot(next)
}
