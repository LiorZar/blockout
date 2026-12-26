// Modified for cross-platform Windows support and the fork's MCP tools (natural-motion: the drama tools' timeout; floor plan: apply_floor_plan's) in 2026; see MODIFICATIONS.md.
/**
 * Localhost-only HTTP control server. External agents (MCP clients, Codex,
 * Hermes, …) drive a running Blockout by POSTing actions here; each action
 * is forwarded to the renderer over IPC and its reply is returned as JSON.
 *
 * Discovery + auth are file-based: on startup we write a versioned descriptor
 * in Blockout's platform config directory (mode 0600) and delete it on quit. A
 * client reads that file to learn the random port and bearer token.
 */

import { app, ipcMain, type BrowserWindow } from 'electron'
import http from 'http'
import crypto from 'crypto'
import { mkdir, writeFile } from 'fs/promises'
import { readFileSync, unlinkSync } from 'fs'
import { resolveConfigDir, resolveConfigPath } from '../shared/config-paths'
import { version as APP_VERSION } from '../../package.json'
import type { InvokeFn } from './mcp-http'

interface Pending {
  resolve: (result: { ok: boolean; data?: unknown; error?: string }) => void
  timer: NodeJS.Timeout
  cleanup: () => void
}

const CONFIG_DIR = resolveConfigDir()
const DISCOVERY_FILE = resolveConfigPath('control.json')
const MAX_BODY = 10 * 1024 * 1024 // 10 MB
const CONTROL_PROTOCOL_VERSION = 1
const CONTROL_CAPABILITIES = ['health', 'rpc', 'set_reference', 'motion-handoff-v1'] as const

// Per-action timeouts: rendering/exporting legitimately take longer.
// Fork (qa-fixes): tools that cast or move bots wait up to 120 s for the Mixamo clips (renderer/control/handler.ts), then solve.
// Fork (natural-motion): a drama's staging and its motion check too. Fork (floor plan): a plan's cast may be bots.
const BOT_TOOLS = new Set(['stage_fight', 'update_fight', 'spawn_sequence', 'spawn_choreography', 'choreograph_entities', 'apply_motion', 'stage_drama', 'update_drama', 'get_drama', 'check_motion', 'apply_floor_plan', 'pack_project_cast', 'import_cast_character', 'import_custom_prop'])

export function timeoutForAction(action: string): number {
  if (action.startsWith('export_')) return 600_000
  if (action === 'screenshot') return 120_000
  if (BOT_TOOLS.has(action)) return 180_000
  return 30_000
}

/** Remove `control.json` only when it carries our own PID, so quitting an old instance never breaks a newer one. */
export function removeDiscoveryIfOwnedSync(filePath: string, pid: number): boolean {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { pid?: unknown }
    if (parsed?.pid !== pid) return false
    unlinkSync(filePath)
    return true
  } catch {
    return false
  }
}

export async function startControlServer(getWindow: () => BrowserWindow | null): Promise<{ invoke: InvokeFn; close(): Promise<void> }> {
  const token = crypto.randomBytes(24).toString('hex')
  const pending = new Map<string, Pending>()
  const watchedWindows = new WeakSet<BrowserWindow>()

  function failAllPending(reason: string): void {
    for (const [id, p] of pending) {
      pending.delete(id)
      clearTimeout(p.timer)
      p.cleanup()
      p.resolve({ ok: false, error: reason })
    }
  }

  function watchWindow(win: BrowserWindow): void {
    if (watchedWindows.has(win)) return
    watchedWindows.add(win)
    // Fork: reject pending calls immediately on window close or renderer crash instead of waiting for timeout.
    win.on('closed', () => failAllPending('Blockout window closed'))
    win.webContents.on('render-process-gone', () => failAllPending('Blockout renderer crashed'))
  }

  // Registered ONCE — a per-request listener would leak and double-resolve.
  ipcMain.on('control:result', (e, id: string, result: { ok: boolean; data?: unknown; error?: string }) => {
    const win = getWindow()
    if (win && !win.isDestroyed() && e.sender !== win.webContents) return
    const p = pending.get(id)
    if (!p) return
    clearTimeout(p.timer)
    p.cleanup()
    pending.delete(id)
    p.resolve(result)
  })

  function invoke(
    action: string,
    params: unknown,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    const win = getWindow()
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
      return Promise.resolve({ ok: false, error: 'Blockout window not open' })
    }
    if (signal?.aborted) {
      return Promise.resolve({ ok: false, error: 'cancelled' })
    }
    watchWindow(win)
    const id = crypto.randomUUID()
    return new Promise((resolve) => {
      const onAbort = (): void => {
        const p = pending.get(id)
        if (!p) return
        pending.delete(id)
        clearTimeout(p.timer)
        p.cleanup()
        // Fork: tell the renderer to cancel an in-flight export when its caller disconnects.
        if (action.startsWith('export_') && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('control:cancel', id, action)
        }
        resolve({ ok: false, error: 'cancelled' })
      }
      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort)
      }
      const timer = setTimeout(() => {
        const p = pending.get(id)
        if (!p) return
        pending.delete(id)
        p.cleanup()
        resolve({ ok: false, error: 'timeout — is the app busy?' })
      }, timeoutForAction(action))
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(id, { resolve, timer, cleanup })
      win.webContents.send('control:invoke', id, action, params ?? {})
    })
  }

  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown): void => {
      if (res.writableEnded || res.destroyed) return
      const json = JSON.stringify(body)
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(json)
    }

    if (req.method === 'GET' && req.url === '/health') {
      send(200, {
        ok: true,
        protocolVersion: CONTROL_PROTOCOL_VERSION,
        app: 'blockout',
        appVersion: APP_VERSION,
        capabilities: CONTROL_CAPABILITIES
      })
      return
    }

    if (req.method === 'POST' && req.url === '/rpc') {
      const auth = req.headers['authorization']
      if (auth !== `Bearer ${token}`) {
        send(401, { ok: false, error: 'unauthorized' })
        return
      }
      // Fork: buffer raw bytes before UTF-8 decode so multi-byte characters split across chunks stay intact.
      const chunks: Buffer[] = []
      let byteLength = 0
      let aborted = false
      const abortController = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) abortController.abort()
      })
      req.on('data', (chunk: Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        byteLength += buf.length
        if (byteLength > MAX_BODY) {
          aborted = true
          send(413, { ok: false, error: 'request body too large' })
          req.destroy()
          return
        }
        chunks.push(buf)
      })
      req.on('end', () => {
        if (aborted) return
        const body = Buffer.concat(chunks).toString('utf8')
        let parsed: { action?: unknown; params?: unknown }
        try {
          parsed = JSON.parse(body || '{}')
        } catch {
          send(400, { ok: false, error: 'invalid JSON body' })
          return
        }
        if (typeof parsed.action !== 'string') {
          send(400, { ok: false, error: 'missing "action"' })
          return
        }
        const win = getWindow()
        if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
          send(503, { ok: false, error: 'Blockout window not open' })
          return
        }
        void invoke(parsed.action, parsed.params, abortController.signal).then((result) => {
          if (result.error === 'timeout — is the app busy?') {
            send(504, result)
          } else {
            send(200, result)
          }
        })
      })
      return
    }

    send(404, { ok: false, error: 'not found' })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0

  await mkdir(CONFIG_DIR, { recursive: true })
  await writeFile(
    DISCOVERY_FILE,
    JSON.stringify({
      protocolVersion: CONTROL_PROTOCOL_VERSION,
      app: 'blockout',
      appVersion: APP_VERSION,
      port,
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      capabilities: CONTROL_CAPABILITIES
    }),
    { mode: 0o600 }
  )

  const onWillQuit = (): void => {
    removeDiscoveryIfOwnedSync(DISCOVERY_FILE, process.pid)
  }
  app.on('will-quit', onWillQuit)

  const close = (): Promise<void> =>
    new Promise((resolve) => {
      failAllPending('Blockout control server stopped')
      removeDiscoveryIfOwnedSync(DISCOVERY_FILE, process.pid)
      app.removeListener('will-quit', onWillQuit)
      server.close(() => resolve())
      server.closeAllConnections?.()
    })

  console.log(`[blockout] control server on 127.0.0.1:${port}`)
  return { invoke, close }
}
