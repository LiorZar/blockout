// Fork addition (2026): what a shot plays, derived from its sound clips and its drama's voices; see MODIFICATIONS.md.
import type { Scene, Shot, SoundClip } from './types'

export interface PlayedSound extends SoundClip {
  kind: 'placed' | 'voice'
  lineId?: string
  dramaId?: string
}

/** Fork (sound): the sounds a shot plays: its own clips, then a voice for each drama line with audio inside its window. */
export function shotSounds(scene: Scene, shot: Shot): PlayedSound[] {
  const out: PlayedSound[] = (shot.sounds ?? []).map((c) => ({ ...c, kind: 'placed' as const }))
  const mainId = shot.draftOf ?? shot.id
  const drama = (scene.dramas ?? []).find((d) => Object.values(d.shotIds).includes(mainId))
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  if (!drama || !take || typeof take.performanceStart !== 'number') return out
  const ps = take.performanceStart
  for (const line of drama.lines) {
    if (typeof line.audio !== 'string' || line.audio === '') continue
    if (!(line.end > ps && line.start < ps + shot.duration)) continue
    out.push({
      id: `voice:${drama.id}:${line.id}`,
      kind: 'voice',
      path: line.audio,
      start: line.start - ps,
      label: line.id,
      lineId: line.id,
      dramaId: drama.id
    })
  }
  return out
}

/** Fork (sound): the clips of a loaded shot that can be trusted; the rest are dropped, never the shot. */
export function sanitizeSounds(shot: { sounds?: unknown }, normalize: (path: string) => string | null): void {
  if (shot.sounds === undefined) return
  if (!Array.isArray(shot.sounds)) {
    delete shot.sounds
    return
  }
  const kept: SoundClip[] = []
  for (const raw of shot.sounds as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue
    const c = raw as Record<string, unknown>
    if (typeof c.id !== 'string' || typeof c.path !== 'string') continue
    const path = normalize(c.path)
    if (path === null || typeof c.start !== 'number' || !Number.isFinite(c.start)) continue
    const clip: SoundClip = { id: c.id, path, start: c.start }
    if (typeof c.offset === 'number' && Number.isFinite(c.offset)) clip.offset = c.offset
    if (typeof c.gain === 'number' && c.gain >= 0 && c.gain <= 2) clip.gain = c.gain
    if (typeof c.label === 'string') clip.label = c.label
    kept.push(clip)
  }
  shot.sounds = kept
}
