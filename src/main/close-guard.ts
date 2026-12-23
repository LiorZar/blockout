// Fork addition (2026): unsaved-changes close guard for the main window; see MODIFICATIONS.md.

import { randomUUID } from 'crypto'

export interface CloseCheckResult {
  dirty: boolean
}

export interface CloseSaveResult {
  ok: boolean
  error?: string
}

export interface CloseGuardWindow {
  isDestroyed(): boolean
  close(): void
  webContents: {
    isDestroyed(): boolean
    isCrashed(): boolean
    send(channel: string, requestId: string): void
    once(event: 'render-process-gone', listener: () => void): unknown
    removeListener(event: 'render-process-gone', listener: () => void): unknown
  }
  once(event: 'closed', listener: () => void): unknown
  removeListener(event: 'closed', listener: () => void): unknown
}

export interface CloseGuardDeps {
  win: CloseGuardWindow
  env: NodeJS.ProcessEnv
  confirmClose(): Promise<0 | 1 | 2> // 0 = Save, 1 = Don't Save, 2 = Cancel
  showSaveError(message: string): Promise<void>
  checkTimeoutMs?: number
  saveTimeoutMs?: number
}

export interface CloseGuard {
  onClose(event: { preventDefault(): void }): void
  handleCheckReply(requestId: string, result: unknown): void
  handleSaveReply(requestId: string, result: unknown): void
}

const DEFAULT_CHECK_TIMEOUT_MS = 2_000
const DEFAULT_SAVE_TIMEOUT_MS = 30_000

/** Skip the close prompt under smoke runs unless a test explicitly opts in. */
export function isCloseGuardEnabled(env: NodeJS.ProcessEnv): boolean {
  if (!env.BLOCKOUT_SMOKE_DIR?.trim()) return true
  return env.BLOCKOUT_CLOSE_GUARD === '1'
}

export function createCloseGuard(deps: CloseGuardDeps): CloseGuard {
  const { win, env } = deps
  const checkTimeoutMs = deps.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS
  const saveTimeoutMs = deps.saveTimeoutMs ?? DEFAULT_SAVE_TIMEOUT_MS
  let allowClose = false
  let checking = false

  const pendingCheck = new Map<string, (result: CloseCheckResult | null) => void>()
  const pendingSave = new Map<string, (result: CloseSaveResult | null) => void>()

  function rendererUnavailable(): boolean {
    return win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()
  }

  function requestRenderer<T>(
    channel: string,
    map: Map<string, (value: T | null) => void>,
    timeoutMs: number
  ): Promise<T | null> {
    if (rendererUnavailable()) return Promise.resolve(null)
    const id = randomUUID()
    return new Promise((resolve) => {
      let settled = false
      const done = (value: T | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        map.delete(id)
        win.removeListener('closed', onGone)
        win.webContents.removeListener('render-process-gone', onGone)
        resolve(value)
      }
      const onGone = (): void => done(null)
      const timer = setTimeout(() => done(null), timeoutMs)
      map.set(id, done)
      win.once('closed', onGone)
      win.webContents.once('render-process-gone', onGone)
      try {
        win.webContents.send(channel, id)
      } catch {
        done(null)
      }
    })
  }

  function finishClose(): void {
    allowClose = true
    if (!win.isDestroyed()) win.close()
  }

  async function runGuard(): Promise<void> {
    try {
      const check = await requestRenderer('app:closeCheck', pendingCheck, checkTimeoutMs)
      // No answer from a page that is still there is a busy one, not a clean one: ask.
      if (rendererUnavailable() || (check && !check.dirty)) {
        finishClose()
        return
      }
      const choice = await deps.confirmClose()
      if (choice === 2) return
      if (choice === 1) {
        finishClose()
        return
      }
      const saved = await requestRenderer('app:closeSave', pendingSave, saveTimeoutMs)
      if (saved?.ok || rendererUnavailable()) {
        finishClose()
        return
      }
      // Not saved, or no answer in time: the window stays, with the work in it.
      await deps.showSaveError(saved?.error ?? 'Saving took too long. The project is still open; try again.')
    } finally {
      checking = false
    }
  }

  return {
    onClose(event) {
      if (allowClose || !isCloseGuardEnabled(env) || rendererUnavailable()) return
      event.preventDefault()
      if (checking) return
      checking = true
      void runGuard()
    },

    handleCheckReply(requestId, result) {
      const done = pendingCheck.get(requestId)
      if (!done) return
      const dirty =
        typeof result === 'object' && result !== null && (result as { dirty?: unknown }).dirty === true
      done({ dirty })
    },

    handleSaveReply(requestId, result) {
      const done = pendingSave.get(requestId)
      if (!done) return
      const obj = typeof result === 'object' && result !== null ? (result as { ok?: unknown; error?: unknown }) : {}
      done({
        ok: obj.ok === true,
        ...(typeof obj.error === 'string' ? { error: obj.error } : {})
      })
    }
  }
}
