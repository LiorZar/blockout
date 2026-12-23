// Fork addition (2026): one way to save the open project, for the button, the shortcut, the close question and the MCP; see MODIFICATIONS.md.
import { currentProjectJson, useStore } from './store'

export interface SaveResult {
  ok: boolean
  error?: string
}

/** Save the open project. A failure is shown and leaves it unsaved; an edit made while it was being written stays unsaved. */
export async function saveOpenProject(): Promise<SaveResult> {
  const { doc, projectFolder } = useStore.getState()
  const json = currentProjectJson()
  if (!doc || !json) return { ok: false, error: 'No project is open.' }
  if (!projectFolder) return { ok: false, error: 'This project has no folder.' }
  try {
    await window.blockout.saveProject(projectFolder, json)
    useStore.getState().markSaved(doc)
    return { ok: true }
  } catch (e) {
    const error = `Not saved: ${e instanceof Error ? e.message : String(e)}`
    useStore.getState().toast(error, 'error')
    return { ok: false, error }
  }
}
