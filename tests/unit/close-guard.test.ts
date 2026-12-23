// Fork tests (2026): main-process unsaved-changes close guard.

import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createCloseGuard, isCloseGuardEnabled, type CloseGuardWindow } from '../../src/main/close-guard'

function fakeWindow(opts: { destroyed?: boolean; crashed?: boolean } = {}) {
  const winEmitter = new EventEmitter()
  const wcEmitter = new EventEmitter()
  let destroyed = opts.destroyed ?? false
  let crashed = opts.crashed ?? false
  const close = vi.fn(() => {
    destroyed = true
    winEmitter.emit('closed')
  })
  const sent: { channel: string; requestId: string }[] = []
  const win: CloseGuardWindow = {
    isDestroyed: () => destroyed,
    close,
    once: (e, fn) => winEmitter.once(e, fn),
    removeListener: (e, fn) => winEmitter.removeListener(e, fn),
    webContents: {
      isDestroyed: () => destroyed,
      isCrashed: () => crashed,
      once: (e, fn) => wcEmitter.once(e, fn),
      removeListener: (e, fn) => wcEmitter.removeListener(e, fn),
      send: (channel, requestId) => {
        sent.push({ channel, requestId })
      }
    }
  }
  return {
    win,
    close,
    sent,
    crash: () => {
      crashed = true
      wcEmitter.emit('render-process-gone')
    }
  }
}

const flush = () => new Promise((r) => setTimeout(r, 15))

describe('isCloseGuardEnabled', () => {
  it('enables normally and skips under smoke env unless opted in', () => {
    expect(isCloseGuardEnabled({})).toBe(true)
    expect(isCloseGuardEnabled({ BLOCKOUT_SMOKE_DIR: '/tmp/smoke' })).toBe(false)
    expect(isCloseGuardEnabled({ BLOCKOUT_SMOKE_DIR: '/tmp/smoke', BLOCKOUT_CLOSE_GUARD: '1' })).toBe(true)
  })
})

describe('createCloseGuard', () => {
  it('does not block close when renderer is crashed or destroyed', () => {
    for (const opts of [{ destroyed: true }, { crashed: true }]) {
      const { win, sent } = fakeWindow(opts)
      const guard = createCloseGuard({
        win,
        env: {},
        confirmClose: async () => 2,
        showSaveError: async () => {}
      })
      const preventDefault = vi.fn()
      guard.onClose({ preventDefault })
      expect(preventDefault).not.toHaveBeenCalled()
      expect(sent).toEqual([])
    }
  })

  it('closes immediately when BLOCKOUT_SMOKE_DIR is set without opt-in', () => {
    const { win, sent } = fakeWindow()
    const guard = createCloseGuard({
      win,
      env: { BLOCKOUT_SMOKE_DIR: '/tmp/smoke' },
      confirmClose: async () => 2,
      showSaveError: async () => {}
    })
    const preventDefault = vi.fn()
    guard.onClose({ preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('closes without prompting when renderer reports clean', async () => {
    const clean = fakeWindow()
    const confirmClose = vi.fn(async () => 2 as const)
    const g1 = createCloseGuard({ win: clean.win, env: {}, confirmClose, showSaveError: async () => {} })
    const e1 = { preventDefault: vi.fn() }
    g1.onClose(e1)
    expect(e1.preventDefault).toHaveBeenCalledTimes(1)
    g1.handleCheckReply(clean.sent[0]!.requestId, { dirty: false })
    await flush()
    expect(confirmClose).not.toHaveBeenCalled()
    expect(clean.close).toHaveBeenCalledTimes(1)
  })

  it('asks when a page that is still there does not answer in time', async () => {
    const hung = fakeWindow()
    const confirmClose = vi.fn(async () => 2 as const)
    const guard = createCloseGuard({ win: hung.win, env: {}, checkTimeoutMs: 10, confirmClose, showSaveError: async () => {} })
    guard.onClose({ preventDefault: vi.fn() })
    await new Promise((r) => setTimeout(r, 45))
    expect(confirmClose).toHaveBeenCalledTimes(1)
    expect(hung.close).not.toHaveBeenCalled()
  })

  it('a save that never answers keeps the window open and says so', async () => {
    const { win, close, sent } = fakeWindow()
    const showSaveError = vi.fn(async () => {})
    const guard = createCloseGuard({ win, env: {}, saveTimeoutMs: 10, confirmClose: async () => 0, showSaveError })
    guard.onClose({ preventDefault: vi.fn() })
    guard.handleCheckReply(sent[0]!.requestId, { dirty: true })
    await new Promise((r) => setTimeout(r, 45))
    expect(sent.map((m) => m.channel)).toEqual(['app:closeCheck', 'app:closeSave'])
    expect(showSaveError).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('closes immediately if renderer crashes while waiting for check reply', async () => {
    const fw = fakeWindow()
    const guard = createCloseGuard({
      win: fw.win,
      env: {},
      confirmClose: async () => 2,
      showSaveError: async () => {},
      checkTimeoutMs: 5_000
    })
    guard.onClose({ preventDefault: vi.fn() })
    fw.crash()
    await flush()
    expect(fw.close).toHaveBeenCalledTimes(1)
  })

  it('handles Save, Don\'t Save, Cancel, and failed Save', async () => {
    // Cancel keeps open.
    const c = fakeWindow()
    const gc = createCloseGuard({ win: c.win, env: {}, confirmClose: async () => 2, showSaveError: async () => {} })
    gc.onClose({ preventDefault: vi.fn() })
    gc.handleCheckReply(c.sent[0]!.requestId, { dirty: true })
    await flush()
    expect(c.close).not.toHaveBeenCalled()

    // Don't Save closes without asking renderer to save.
    const d = fakeWindow()
    const gd = createCloseGuard({ win: d.win, env: {}, confirmClose: async () => 1, showSaveError: async () => {} })
    gd.onClose({ preventDefault: vi.fn() })
    gd.handleCheckReply(d.sent[0]!.requestId, { dirty: true })
    await flush()
    expect(d.sent).toHaveLength(1)
    expect(d.close).toHaveBeenCalledTimes(1)

    // Save success closes.
    const s = fakeWindow()
    const gs = createCloseGuard({ win: s.win, env: {}, confirmClose: async () => 0, showSaveError: async () => {} })
    gs.onClose({ preventDefault: vi.fn() })
    gs.handleCheckReply(s.sent[0]!.requestId, { dirty: true })
    await flush()
    expect(s.sent[1]?.channel).toBe('app:closeSave')
    gs.handleSaveReply(s.sent[1]!.requestId, { ok: true })
    await flush()
    expect(s.close).toHaveBeenCalledTimes(1)

    // Save failure shows error and stays open.
    const f = fakeWindow()
    const showSaveError = vi.fn(async () => {})
    const gf = createCloseGuard({ win: f.win, env: {}, confirmClose: async () => 0, showSaveError })
    gf.onClose({ preventDefault: vi.fn() })
    gf.handleCheckReply(f.sent[0]!.requestId, { dirty: true })
    await flush()
    gf.handleSaveReply(f.sent[1]!.requestId, { ok: false, error: 'disk full' })
    await flush()
    expect(showSaveError).toHaveBeenCalledWith('disk full')
    expect(f.close).not.toHaveBeenCalled()
  })
})
