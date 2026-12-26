/**
 * E2E test for hybrid Mixamo + custom keyframe authoring, MotionSketchV1
 * round-trip (`get_motion_sketch` / `apply_motion_sketch`), single-step undo,
 * and Inspector UI parity (`rootX` flip slider, Lock facing, Posed move,
 * Override heading, negative altitude).
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../src/shared/config-paths'

let app: ElectronApplication
let page: Page
let port: number
let token: string
let workDir: string

async function freePort(): Promise<number> {
  const srv = net.createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const p = (srv.address() as net.AddressInfo).port
  await new Promise<void>((r) => srv.close(() => r()))
  return p
}

type Rpc<T> = { ok: boolean; data?: T; error?: string }

async function rpc<T>(action: string, params: Record<string, unknown> = {}): Promise<Rpc<T>> {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, params })
  })
  expect(res.status).toBe(200)
  return (await res.json()) as Rpc<T>
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'blockout-motion-sketch-'))
  const configDir = join(workDir, 'config')
  mkdirSync(configDir, { recursive: true })
  const env = {
    ...process.env,
    BLOCKOUT_SMOKE_DIR: workDir,
    BLOCKOUT_CONFIG_DIR: configDir,
    BLOCKOUT_MCP_PORT: String(await freePort())
  } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['out/main/index.js'], env })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  const discoveryFile = resolveConfigPath('control.json', { env })
  await expect.poll(() => existsSync(discoveryFile)).toBe(true)
  ;({ port, token } = JSON.parse(readFileSync(discoveryFile, 'utf-8')) as { port: number; token: string })
})

test.afterAll(async () => {
  await app?.close()
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('hybrid airborne flip via add_actor_mark, update_mark, get/apply_motion_sketch, undo and Inspector UI', async () => {
  // Spawn a mannequin performer
  const spawned = await rpc<{ entityId: string }>('add_entity', {
    assetId: 'person.mannequinFemale',
    name: 'Agatha',
    x: 0,
    z: 0
  })
  expect(spawned.ok, spawned.error).toBe(true)
  const agathaId = spawned.data!.entityId

  // Stage an airborne front-flip via add_actor_mark with jointsDeg, y, arriveHeadingDeg, lockFacing
  const m0 = await rpc<{ added: boolean; markId: string }>('add_actor_mark', {
    entityId: agathaId,
    x: 0,
    y: 0,
    z: 0,
    time: 0,
    gait: 'stand',
    arriveHeadingDeg: 0,
    lockFacing: true
  })
  expect(m0.ok, m0.error).toBe(true)
  expect(typeof m0.data?.markId).toBe('string')

  const m1 = await rpc<{ added: boolean; markId: string }>('add_actor_mark', {
    entityId: agathaId,
    x: 0,
    y: 1.8,
    z: -1.0,
    time: 1.0,
    gait: 'stand',
    arriveHeadingDeg: 0,
    lockFacing: true,
    jointsDeg: { rootX: 120, kneeL: 70, kneeR: 70, shoulderLY: 30 }
  })
  expect(m1.ok, m1.error).toBe(true)
  const apexMarkId = m1.data!.markId

  // Update apex mark via update_mark and inspect list_marks
  const upd = await rpc<{ id: string; jointsDeg?: Record<string, number> }>('update_mark', {
    lane: agathaId,
    markId: apexMarkId,
    jointsDeg: { rootX: 180, kneeL: 75, kneeR: 75, shoulderLY: 45 }
  })
  expect(upd.ok, upd.error).toBe(true)
  expect(upd.data?.jointsDeg?.rootX).toBe(180)

  // Export Motion Sketch v1, edit window, apply in one undo step, verify evaluator & render
  const sketchRes = await rpc<{
    version: number
    tracks: { entityId: string; marks: Record<string, unknown>[] }[]
  }>('get_motion_sketch', { entityIds: [agathaId] })
  expect(sketchRes.ok, sketchRes.error).toBe(true)
  expect(sketchRes.data!.version).toBe(1)

  const edited = structuredClone(sketchRes.data!)
  edited.tracks[0]!.marks.push({
    time: 2.0,
    x: 0,
    y: 0,
    z: -2.0,
    gait: 'stand',
    arriveHeadingDeg: 0,
    lockFacing: true,
    posedMove: true,
    jointsDeg: { rootX: 0 }
  })

  const applied = await rpc<{ tracksUpdated: number; marksWritten: number }>('apply_motion_sketch', {
    sketch: edited
  })
  expect(applied.ok, applied.error).toBe(true)
  expect(applied.data).toMatchObject({ tracksUpdated: 1, marksWritten: 3 })

  // Verify live viewport evaluates apex airborne height & rootX flip
  await rpc('set_time', { t: 1.0 })
  const apexState = await page.evaluate((id: string) => {
    const sm = (window as any).__blockout_scene
    const st = sm.evaluator.evaluate(1.0).entities.find((e: any) => e.entityId === id)
    return { y: st.position.y, rootX: st.joints?.rootX }
  }, agathaId)
  expect(apexState.y).toBeCloseTo(1.8, 2)
  expect(apexState.rootX).toBeCloseTo(Math.PI, 2)

  // Verify both shot and read-only topDown screenshots render cleanly without changing camera marks
  const camMarksBefore = (await rpc<unknown[]>('list_marks', { lane: 'camera' })).data!
  const shotPng = await rpc<{ imageBase64: string; view: string }>('screenshot', {})
  expect(shotPng.ok, shotPng.error).toBe(true)
  expect(shotPng.data?.view).toBe('shot')
  expect((shotPng.data?.imageBase64.length ?? 0)).toBeGreaterThan(1000)

  const topPng = await rpc<{ imageBase64: string; view: string }>('screenshot', { view: 'topDown' })
  expect(topPng.ok, topPng.error).toBe(true)
  expect(topPng.data?.view).toBe('topDown')
  expect((topPng.data?.imageBase64.length ?? 0)).toBeGreaterThan(1000)
  expect((await rpc<unknown[]>('list_marks', { lane: 'camera' })).data!).toEqual(camMarksBefore)

  // Select the apex mark in the store and verify new Inspector controls render & work
  await page.evaluate(
    ({ eid, mid }) => {
      ;(window as any).__blockout.store.getState().setSelection({ kind: 'mark', entityId: eid, markId: mid })
    },
    { eid: agathaId, mid: apexMarkId }
  )
  await expect(page.getByText('Lock facing')).toBeVisible()
  await expect(page.getByText('Posed move')).toBeVisible()
  await expect(page.getByText('Override heading (°)')).toBeVisible()
  await expect(page.getByText(/Body flip forward \(180°\)/)).toBeVisible()
  await expect(page.getByText(/L arm twist \(45°\)/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy pose' })).toBeVisible()

  // Copy pose from apex mark and paste onto start mark
  await page.getByRole('button', { name: 'Copy pose' }).click()
  const startMarkId = m0.data!.markId
  await page.evaluate(
    ({ eid, mid }) => {
      ;(window as any).__blockout.store.getState().setSelection({ kind: 'mark', entityId: eid, markId: mid })
    },
    { eid: agathaId, mid: startMarkId }
  )
  await page.getByRole('button', { name: 'Paste pose' }).click()
  const afterPaste = (await rpc<{ id: string; jointsDeg?: Record<string, number> }[]>('list_marks', { lane: agathaId })).data!
  expect(afterPaste.find((m) => m.id === startMarkId)?.jointsDeg?.rootX).toBe(180)
  // Undo paste so subsequent assertions stay clean
  await page.evaluate(() => (window as any).__blockout.store.getState().undo())

  // Re-select apex mark for Posed move toggle check
  await page.evaluate(
    ({ eid, mid }) => {
      ;(window as any).__blockout.store.getState().setSelection({ kind: 'mark', entityId: eid, markId: mid })
    },
    { eid: agathaId, mid: apexMarkId }
  )

  // Toggle Posed move checkbox in Inspector and confirm document updates
  const posedCheckbox = page.locator('label', { hasText: 'Posed move' }).locator('input[type="checkbox"]')
  await posedCheckbox.check()
  const afterToggle = (await rpc<{ id: string; posedMove?: boolean }[]>('list_marks', { lane: agathaId })).data!
  expect(afterToggle.find((m) => m.id === apexMarkId)?.posedMove).toBe(true)

  // Undo the toggle + undo the apply_motion_sketch in 2 steps
  await page.evaluate(() => {
    const st = (window as any).__blockout.store.getState()
    st.undo() // undo posedMove toggle
    st.undo() // undo apply_motion_sketch
  })
  const afterUndo = (await rpc<{ id: string }[]>('list_marks', { lane: agathaId })).data!
  expect(afterUndo.length).toBe(2)

  // Verify Animate tab's in-app Motion Sketch JSON exporter/applier works end-to-end
  await page.getByRole('button', { name: 'Animate' }).click()
  await expect(page.getByText('Motion Sketch JSON')).toBeVisible()
  await page.getByRole('button', { name: 'Export / Copy JSON' }).click()
  const area = page.locator('textarea')
  await expect(area).toHaveValue(/"version": 1/)
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await expect(page.getByText(/Applied Motion Sketch:/)).toBeVisible()
})
