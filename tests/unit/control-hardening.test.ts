// Fork tests (2026): control server UTF-8 chunking, byte limit, crash/close rejection, and disconnect cancellation.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import catalog from '../../mcp/tools.json'
import { createMcpHttpServer, type McpToolDef } from '../../src/main/mcp-http'

const cfgDir = mkdtempSync(join(tmpdir(), 'blockout-ctrl-test-'))
process.env.BLOCKOUT_CONFIG_DIR = cfgDir

const appEmitter = new EventEmitter()
const ipcEmitter = new EventEmitter()

vi.mock('electron', () => ({
  app: {
    on: (e: string, fn: (...args: unknown[]) => void) => appEmitter.on(e, fn),
    removeListener: (e: string, fn: (...args: unknown[]) => void) => appEmitter.removeListener(e, fn)
  },
  ipcMain: {
    on: (e: string, fn: (...args: unknown[]) => void) => ipcEmitter.on(e, fn)
  }
}))

const { startControlServer } = await import('../../src/main/control')

function fakeWin() {
  const winEmitter = new EventEmitter()
  const wcEmitter = new EventEmitter()
  const sent: { channel: string; args: unknown[] }[] = []
  let destroyed = false
  const win = {
    isDestroyed: () => destroyed,
    on: (e: string, fn: (...args: unknown[]) => void) => winEmitter.on(e, fn),
    webContents: {
      isDestroyed: () => destroyed,
      send: (channel: string, ...args: unknown[]) => sent.push({ channel, args }),
      on: (e: string, fn: (...args: unknown[]) => void) => wcEmitter.on(e, fn)
    }
  }
  return {
    win,
    sent,
    emitClosed: () => {
      destroyed = true
      winEmitter.emit('closed')
    },
    emitCrash: () => {
      wcEmitter.emit('render-process-gone')
    }
  }
}

let activeClose: (() => Promise<void>) | null = null
afterEach(async () => {
  await activeClose?.()
  activeClose = null
  ipcEmitter.removeAllListeners()
  appEmitter.removeAllListeners()
})

process.on('exit', () => {
  rmSync(cfgDir, { recursive: true, force: true })
})

describe('startControlServer hardening', () => {
  it('decodes multi-byte UTF-8 split across TCP chunks', async () => {
    const fw = fakeWin()
    const ctrl = await startControlServer(() => fw.win as never)
    activeClose = ctrl.close
    const { port, token } = JSON.parse(readFileSync(join(cfgDir, 'control.json'), 'utf-8')) as {
      port: number
      token: string
    }

    const payload = Buffer.from(JSON.stringify({ action: 'add_entity', params: { label: '追跡-café' } }), 'utf-8')
    const splitAt = payload.indexOf(Buffer.from('追')) + 1 // split inside a 3-byte UTF-8 char

    const resPromise = new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/rpc',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'Content-Length': String(payload.length)
          }
        },
        (res) => {
          let body = ''
          res.setEncoding('utf-8')
          res.on('data', (c: string) => (body += c))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        }
      )
      req.on('error', reject)
      req.write(payload.subarray(0, splitAt))
      setTimeout(() => req.end(payload.subarray(splitAt)), 10)
    })

    await new Promise((r) => setTimeout(r, 30))
    const call = fw.sent.find((s) => s.channel === 'control:invoke')!
    expect((call.args[2] as { label: string }).label).toBe('追跡-café')
    ipcEmitter.emit('control:result', { sender: fw.win.webContents }, call.args[0], { ok: true, data: { got: true } })

    const res = await resPromise
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true, data: { got: true } })
  })

  it('rejects pending calls immediately on window close and renderer crash', async () => {
    const fw = fakeWin()
    const ctrl = await startControlServer(() => fw.win as never)
    activeClose = ctrl.close

    const p1 = ctrl.invoke('get_state', {})
    fw.emitCrash()
    expect(await p1).toEqual({ ok: false, error: 'Blockout renderer crashed' })

    const p2 = ctrl.invoke('get_state', {})
    fw.emitClosed()
    expect(await p2).toEqual({ ok: false, error: 'Blockout window closed' })
  })

  it('sends control:cancel when AbortSignal aborts an in-flight export', async () => {
    const fw = fakeWin()
    const ctrl = await startControlServer(() => fw.win as never)
    activeClose = ctrl.close

    const ac = new AbortController()
    const p = ctrl.invoke('export_shot', {}, ac.signal)
    const invokeMsg = fw.sent[0]!
    expect(invokeMsg.channel).toBe('control:invoke')
    ac.abort()
    expect(await p).toEqual({ ok: false, error: 'cancelled' })
    const cancelMsg = fw.sent.find((s) => s.channel === 'control:cancel')
    expect(cancelMsg?.args).toEqual([invokeMsg.args[0], 'export_shot'])
  })
})

describe('mcp-http disconnect cancellation', () => {
  it('aborts invoke signal when HTTP client closes before response ends', async () => {
    let seenSignal: AbortSignal | undefined
    const aborted = new Promise<void>((resolve) => {
      const server = createMcpHttpServer({
        invoke: async (_action, _params, signal) => {
          seenSignal = signal
          return new Promise((res) => {
            signal?.addEventListener('abort', () => {
              resolve()
              res({ ok: false, error: 'cancelled' })
            })
          })
        },
        version: '1.0.0',
        tools: catalog as McpToolDef[]
      })
      void server.start(0).then(async (status) => {
        activeClose = () => server.stop()
        const req = http.request({
          host: '127.0.0.1',
          port: status.port!,
          method: 'POST',
          path: '/mcp',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
        })
        req.on('error', () => {})
        req.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'export_shot', arguments: {} }
          })
        )
        req.end()
        await new Promise((r) => setTimeout(r, 40))
        req.destroy()
      })
    })
    await aborted
    expect(seenSignal?.aborted).toBe(true)
    const client = new Client({ name: 'noop', version: '0' })
    expect(StreamableHTTPClientTransport).toBeDefined()
    void client
  })
})
