// Fork addition (2026): the timeline's zoom and ruler arithmetic; see MODIFICATIONS.md.

/** The label column and the room after the last mark (styles.css). */
export const LABELS_PX = 140
export const TAIL_PX = 24
/** Zoomed all the way in, a frame is this wide: a mark can be put on any one. */
const FRAME_PX = 14
/** Ruler labels need this much room each. */
const LABEL_ROOM = 28
/** Frames are labelled once a second is this wide. */
const FRAMES_FROM = 240

/** The lanes' width at zoom 1 in a body this wide. */
export const fitWidth = (bodyWidth: number): number => Math.max(100, bodyWidth - LABELS_PX - TAIL_PX)

export function maxZoom(duration: number, fps: number, bodyWidth: number): number {
  return Math.max(1, (duration * fps * FRAME_PX) / fitWidth(bodyWidth))
}

/** The ruler's marks: whole seconds, or frames between them once there is room; fewer when there isn't. */
export function rulerTicks(duration: number, fps: number, laneWidth: number): { t: number; label: string }[] {
  const perFrame = laneWidth / (duration * fps)
  const inSecond = fps * perFrame < FRAMES_FROM ? [] : [1, 5, 6, 12, 15].filter((f) => f < fps && fps % f === 0)
  const frames = [...inSecond, ...[1, 2, 5, 10, 15, 30, 60, 120, 300].map((s) => s * fps)].find((f) => f * perFrame >= LABEL_ROOM) ?? 600 * fps
  const out: { t: number; label: string }[] = []
  for (let f = 0; f <= duration * fps + 1e-6; f += frames) out.push({ t: f / fps, label: f % fps === 0 ? `${f / fps}s` : `+${f % fps}f` })
  return out
}
