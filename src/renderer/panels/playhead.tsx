// Fork addition (2026): the parts of the timeline that follow the playhead; see MODIFICATIONS.md.
/**
 * Only these re-render as the shot plays: the timeline's lanes hold a pill per
 * mark (a thousand and more in a busy scene), so nothing that draws them may
 * read the store's `time`.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ShotEvaluator, SpeedWarning } from '@engine/evaluate'
import type { GlideWarning } from '@engine/drama/glide'
import { useStore } from '../store'
import { LABELS_PX, TAIL_PX } from './timeline-view'

export function Playhead({ duration }: { duration: number }): JSX.Element {
  const time = useStore((s) => s.time)
  // A transform on its own layer: moving `left` would lay out and paint every mark of the timeline again each frame.
  return (
    <div className="playhead-lanes">
      <div className="playhead" style={{ transform: `translateX(${(Math.min(Math.max(time, 0), duration) / duration) * 100}%)` }} />
    </div>
  )
}

/** Fork (editing): zoomed in, the timeline turns the page when the playhead leaves the view (a drag on the ruler scrolls by itself). */
export function FollowPlayhead({ body, duration }: { body: RefObject<HTMLDivElement | null>; duration: number }): null {
  const time = useStore((s) => s.time)
  // Only a playhead that moved is followed: zooming in somewhere else stays there.
  const seen = useRef(time)
  useEffect(() => {
    const el = body.current
    if (!el || seen.current === time) return
    seen.current = time
    const lane = el.scrollWidth - LABELS_PX - TAIL_PX
    const x = LABELS_PX + (time / duration) * lane
    const left = el.scrollLeft + LABELS_PX
    const right = el.scrollLeft + el.clientWidth - TAIL_PX
    if (x < left || x > right) el.scrollLeft = x - LABELS_PX - (x < left && !useStore.getState().playing ? el.clientWidth / 2 : 40)
  }, [time, duration, body])
  return null
}

export function TimeReadout({ duration }: { duration: number }): JSX.Element {
  const time = useStore((s) => s.time)
  return (
    <span className="timeline-time">
      t={time.toFixed(1)}s / {duration.toFixed(1)}s
    </span>
  )
}

export interface ShotChecks {
  crossings: { fromMark: number; toMark: number }[]
  warnings: SpeedWarning[]
  glides: GlideWarning[]
}

const NO_CHECKS: ShotChecks = { crossings: [], warnings: [], glides: [] }
/** An edit is on the screen first; its checks follow once the edits pause this long. */
const CHECK_AFTER_MS = 200

/** The timeline's warnings for a shot. They take a tenth of a second and more on a busy one, so an edit never waits for them. */
export function useShotChecks(evaluator: ShotEvaluator | null): ShotChecks {
  const [checks, setChecks] = useState<{ of: ShotEvaluator; checks: ShotChecks } | null>(null)
  useEffect(() => {
    if (!evaluator || checks?.of === evaluator) return
    const timer = window.setTimeout(() => {
      setChecks({ of: evaluator, checks: { crossings: evaluator.lineCrossings(), warnings: evaluator.warnings(), glides: evaluator.glides() } })
    }, CHECK_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [evaluator, checks])
  // Another shot's warnings are never shown; this shot's stay up while an edit is checked.
  return evaluator && checks && checks.of.shot.id === evaluator.shot.id ? checks.checks : NO_CHECKS
}
