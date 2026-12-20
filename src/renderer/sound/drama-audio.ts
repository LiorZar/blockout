// Fork addition (2026): a drama line's recorded voice, imported into the project and kept without restaging; see MODIFICATIONS.md.
import type { DramaDoc, DramaScript } from '@engine/types'
import { normalizeProjectRelativePath } from '../../shared/portable-paths'

type ImportSound = (folder: string, path: string) => Promise<{ relativePath: string }>

export const NO_FOLDER_WARNING = 'voices not added: save the project first, then update the drama'

export interface DramaAudioImport {
  script: DramaScript
  warning?: string
}

const ABSOLUTE = /^([A-Za-z]:|[\\/])/

/**
 * A copy of the script with every absolute `audio` path imported into the project's sounds/ folder and replaced by
 * its project path; a path already inside the project stays as it is. Shared by stage_drama, update_drama and the
 * Drama Director's Import JSON.
 */
export async function importDramaAudio(script: DramaScript, folder: string | null | undefined, importSound: ImportSound): Promise<DramaAudioImport> {
  const wanted = script.lines.filter((l) => typeof l.audio === 'string' && l.audio !== '')
  if (wanted.length === 0) return { script }
  if (!folder) {
    // An unsaved project has no folder to copy into: stage the script without its voices and say so.
    const lines = script.lines.map((l) => {
      const rest = { ...l }
      delete rest.audio
      return rest
    })
    return { script: { ...script, lines }, warning: NO_FOLDER_WARNING }
  }
  const lines = []
  for (const line of script.lines) {
    if (typeof line.audio !== 'string' || line.audio === '') {
      const rest = { ...line }
      delete rest.audio
      lines.push(rest)
      continue
    }
    if (ABSOLUTE.test(line.audio)) lines.push({ ...line, audio: (await importSound(folder, line.audio)).relativePath })
    else {
      const path = normalizeProjectRelativePath(line.audio)
      if (path === null) throw new Error(`lines "${line.id}": audio "${line.audio}" is outside the project folder.`)
      lines.push({ ...line, audio: path })
    }
  }
  return { script: { ...script, lines } }
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v
  )
}

/** True when `next` differs from the staged drama only in its lines' `audio`: the takes stay as they are. */
export function audioOnlyChange(old: DramaDoc, next: DramaScript): boolean {
  const strip = (s: DramaScript): string => {
    const { name, seed, set, cast, lines, beats, shots } = s
    return canonical({ name, seed, set, cast, beats, shots, lines: lines.map(({ audio: _audio, ...l }) => l) })
  }
  const before = old.lines.map((l) => l.audio ?? '').join('\n')
  const after = next.lines.map((l) => l.audio ?? '').join('\n')
  return before !== after && strip(old) === strip(next)
}
