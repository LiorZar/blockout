// Fork addition (2026): sound on the timeline through the control server; see MODIFICATIONS.md.
/**
 * add_sound / list_sounds / move_sound / remove_sound (one undo step each), play
 * starting a clip at the playhead (a stub AudioContext records start(when,
 * offset)), a missing file not stopping the rest, and sound never changing a
 * rendered frame. No real sound is needed: the headless VM has no audio device.
 */
import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync } from 'fs'
import { execFileSync } from 'child_process'
import { tmpdir } from 'os'
import { join } from 'path'

let app: ElectronApplication
let page: Page
let smokeDir: string
let tonePath: string
let port = 0
let token = ''

interface Clip {
  id: string
  path: string
  start: number
  kind?: string
  seconds?: number
  broken?: boolean
  offset?: number
}

async function rpc<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, params })
  })
  const body = (await res.json()) as { ok: boolean; data?: T; error?: string }
  if (!body.ok) throw new Error(body.error ?? `${action} failed`)
  return body.data as T
}

const listed = async (): Promise<Clip[]> => (await rpc<{ sounds: Clip[] }>('list_sounds')).sounds
const undo = (): Promise<void> => page.evaluate('window.__blockout.store.getState().undo()') as Promise<void>

test.beforeAll(async () => {
  const root = process.env.BLOCKOUT_E2E_ROOT || tmpdir()
  mkdirSync(root, { recursive: true })
  smokeDir = mkdtempSync(join(root, 'blockout-sound-'))
  const configDir = join(smokeDir, 'config')
  mkdirSync(configDir, { recursive: true })
  tonePath = join(smokeDir, 'tone.wav')
  execFileSync(process.env.BLOCKOUT_FFMPEG || 'ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', tonePath], { stdio: 'ignore' })
  app = await electron.launch({
    args: ['out/main/index.js'],
    env: { ...process.env, BLOCKOUT_SMOKE_DIR: smokeDir, BLOCKOUT_CONFIG_DIR: configDir }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  const descriptor = JSON.parse(readFileSync(join(configDir, 'control.json'), 'utf-8')) as { port: number; token: string }
  port = descriptor.port
  token = descriptor.token
})

test.afterAll(async () => {
  await app?.close()
  if (smokeDir) rmSync(smokeDir, { recursive: true, force: true })
})

test('add, list, move and remove a sound, one undo step each', async () => {
  const added = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0.25 })
  expect(added.clip.path).toMatch(/^sounds\//)
  expect(existsSync(join(smokeDir, 'Smoke.blockout', added.clip.path))).toBe(true)
  expect(await listed()).toEqual([expect.objectContaining({ id: added.clip.id, kind: 'placed', start: 0.25 })])

  await rpc('move_sound', { id: added.clip.id, start: 1.5 })
  expect((await listed())[0]!.start).toBe(1.5)

  await rpc('remove_sound', { id: added.clip.id })
  expect(await listed()).toEqual([])

  await undo()
  expect((await listed())[0]!.start).toBe(1.5)
  await undo()
  expect((await listed())[0]!.start).toBe(0.25)
  await undo()
  expect(await listed()).toEqual([])
})

test('adding the same file again reuses the copy', async () => {
  const a = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0 })
  const b = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 2 })
  expect(b.clip.path).toBe(a.clip.path)
  await undo()
  await undo()
})

test('play starts the clip at the playhead', async () => {
  const added = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0.1 })
  // Wait until the file is decoded (its length is known).
  await expect.poll(async () => (await listed())[0]?.seconds).toBeGreaterThan(0.5)
  await page.evaluate(`(() => {
    const starts = (window.__starts = [])
    const t0 = performance.now()
    window.AudioContext = class {
      constructor() { this.state = 'running'; this.destination = {}; this.outputLatency = 0 }
      get currentTime() { return (performance.now() - t0) / 1000 }
      resume() { return Promise.resolve() }
      createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} } }
      createBufferSource() {
        return { buffer: null, connect() {}, disconnect() {}, stop() {}, start(when, offset, duration) { starts.push({ when, offset, duration }) } }
      }
    }
    const s = window.__blockout.store.getState()
    s.setTime(0.5)
    s.setPlaying(true)
  })()`)
  await expect.poll(() => page.evaluate('window.__starts.length')).toBeGreaterThan(0)
  const first = (await page.evaluate('window.__starts[0]')) as { offset: number }
  expect(Math.abs(first.offset - (0.5 - 0.1))).toBeLessThan(0.05)
  await page.evaluate('window.__blockout.store.getState().setPlaying(false)')
  await rpc('remove_sound', { id: added.clip.id })
})

test('a missing file shows broken and the others still play', async () => {
  const good = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0 })
  // A clip whose file isn't in the project (it was deleted or never copied).
  await page.evaluate(`window.__blockout.store.getState().addSound({ shotId: window.__blockout.store.getState().shotId, path: 'sounds/gone.wav', start: 0.2 })`)
  await expect.poll(async () => (await listed()).filter((c) => c.broken).length).toBe(1)
  await page.evaluate('window.__starts.length = 0')
  await page.evaluate(`(() => {
    const s = window.__blockout.store.getState()
    s.setTime(0.3)
    s.setPlaying(true)
  })()`)
  await expect.poll(() => page.evaluate('window.__starts.length')).toBe(1)
  await page.evaluate('window.__blockout.store.getState().setPlaying(false)')
  // The Timeline (and its sound lane) lives in Shoot mode.
  await page.evaluate("window.__blockout.store.getState().setMode('shoot')")
  await expect(page.locator('.sound-bar.broken')).toHaveCount(1)
  await expect(page.locator('.sound-bar:not(.broken)')).toHaveCount(1)
  await rpc('remove_sound', { id: good.clip.id })
})

test('a typed offset is kept when the menu closes without a blur', async () => {
  const added = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0 })
  await page.evaluate("window.__blockout.store.getState().setMode('shoot')")
  const bar = page.locator(`.sound-bar[data-sound-id="${added.clip.id}"]`)
  await bar.click({ button: 'right' })
  const input = page.locator('.sound-menu input[type="number"]')
  await input.fill('0.4')
  // Click somewhere else: the menu unmounts under the focused input.
  await page.mouse.click(5, 5)
  await expect(page.locator('.sound-menu')).toHaveCount(0)
  await expect.poll(async () => (await listed()).find((c) => c.id === added.clip.id)?.offset).toBeCloseTo(0.4, 5)
  await rpc('remove_sound', { id: added.clip.id })
})

test('Enter commits a typed offset', async () => {
  const added = await rpc<{ clip: Clip }>('add_sound', { path: tonePath, start: 0 })
  await page.locator(`.sound-bar[data-sound-id="${added.clip.id}"]`).click({ button: 'right' })
  const input = page.locator('.sound-menu input[type="number"]')
  await input.fill('0.3')
  await input.press('Enter')
  await expect.poll(async () => (await listed()).find((c) => c.id === added.clip.id)?.offset).toBeCloseTo(0.3, 5)
  await page.mouse.click(5, 5)
  await rpc('remove_sound', { id: added.clip.id })
})

test('dropping a file that is not a sound leaves the editor in place', async () => {
  const before = await page.evaluate('location.href')
  const result = await page.evaluate(`(() => {
    const data = new DataTransfer()
    data.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    const drop = new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
    document.querySelector('.timeline').dispatchEvent(drop)
    return drop.defaultPrevented
  })()`)
  expect(result).toBe(true)
  expect(await page.evaluate('location.href')).toBe(before)
  await expect(page.locator('.timeline')).toBeVisible()
  await expect(page.locator('.toasts', { hasText: 'not a sound file: notes.txt' })).toBeVisible()
})

test('sounds never change a rendered frame', async () => {
  const frame = 'Array.from(window.__blockout.renderRawForTest(1, 64, 36))'
  await page.evaluate(`window.__before = ${frame}`)
  await rpc('add_sound', { path: tonePath, start: 0 })
  const differing = await page.evaluate(`${frame}.filter((v, k) => v !== window.__before[k]).length`)
  expect(differing).toBe(0)
})
