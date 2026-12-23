// Fork addition (2026): finding a scene's shot or draft; see MODIFICATIONS.md.
import type { Scene, Shot } from './types'

/** A scene's shot by id, its drafts included: a draft is opened, edited and exported like any shot. */
export function shotIn(scene: Scene | null | undefined, shotId: string | null | undefined): Shot | undefined {
  return scene?.shots.find((s) => s.id === shotId) ?? scene?.drafts?.find((s) => s.id === shotId)
}
