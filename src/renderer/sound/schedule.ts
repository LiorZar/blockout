// Fork addition (2026): when and from where each sound clip starts for a given playhead (pure); see MODIFICATIONS.md.
import type { SoundClip } from '@engine/types'

export interface ScheduledClip {
  id: string
  /** Seconds from now until the clip sounds (0: already sounding). */
  delay: number
  /** Seconds into the file to start from. */
  offset: number
  /** Seconds it sounds before the file or the shot ends. */
  duration: number
}

/**
 * The clips that sound from `playhead` (shot seconds) on, each as a delay from now, an offset into its file and a
 * duration cut to the file's end and the shot's. A clip whose length isn't known yet counts as long as the shot.
 * A clip that has ended, or one that starts at or after the shot's end, is left out.
 */
export function scheduleFrom(
  clips: readonly SoundClip[],
  playhead: number,
  lengths: ReadonlyMap<string, number>,
  shotDuration: number
): ScheduledClip[] {
  const out: ScheduledClip[] = []
  for (const clip of clips) {
    if (clip.start >= shotDuration) continue
    const base = Math.max(0, clip.offset ?? 0)
    const length = lengths.get(clip.path) ?? Number.POSITIVE_INFINITY
    const late = Math.max(0, playhead - clip.start)
    const offset = base + late
    const fileLeft = length - offset
    const shotLeft = shotDuration - Math.max(playhead, clip.start)
    const duration = Math.min(fileLeft, shotLeft)
    if (!(duration > 0)) continue
    out.push({ id: clip.id, delay: Math.max(0, clip.start - playhead), offset, duration })
  }
  return out
}
