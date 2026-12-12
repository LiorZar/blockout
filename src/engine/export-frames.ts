// Fork addition (2026): the MP4 export grid, shared by diagnostics and playback windows.
import type { Shot } from './types'

export function exportFrameCount(shot: Pick<Shot, 'duration' | 'fps'>): number {
  return Math.max(1, Math.round(shot.duration * shot.fps))
}
