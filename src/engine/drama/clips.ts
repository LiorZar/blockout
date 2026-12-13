// Fork addition (2026): role-seeded drama clip selection and explicit fallbacks; see MODIFICATIONS.md.
import { mocapClip } from '../mocap/clip'
import type { EmotionId } from '../types'
import { hashId, mulberry32 } from './blocking'
import { EMOTIONS } from './emotions'

export interface DramaClipChoice {
  id?: string
  requested: string[]
  fallback: boolean
}

/** A cue's independent draw: adding another cue never shifts this one's choice. */
export function chooseDramaClip(preferred: readonly string[], fallback: readonly string[], seed: number, cue: string, previous?: string): DramaClipChoice {
  const available = preferred.filter((id) => mocapClip(id))
  const pool = available.length ? available : fallback.filter((id) => mocapClip(id)).slice(0, 1)
  const choices = pool.length > 1 ? pool.filter((id) => id !== previous) : pool
  const id = choices[Math.floor(mulberry32(seed ^ hashId(cue))() * choices.length)]
  return { id, requested: [...preferred], fallback: !available.length }
}

export function idleChoices(emotion: EmotionId, seated: boolean, listening = false): { preferred: string[]; fallback: string[] } {
  const preset = EMOTIONS[emotion].idle
  if (seated) return { preferred: [listening ? 'sitListen' : 'sitIdle2'], fallback: [listening ? 'sitIdle2' : 'sitListen', 'sitChair'] }
  const preferred = emotion === 'neutral' || emotion === 'calm' ? ['idleWeight', 'idleListen'] : preset.stand.slice(0, 1)
  return { preferred, fallback: preset.stand.filter((id) => !preferred.includes(id)) }
}
