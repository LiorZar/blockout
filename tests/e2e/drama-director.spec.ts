// Fork addition (2026): e2e for the Drama Director panel (natural-motion): import a drama script, stage it, read the report; see MODIFICATIONS.md.
/**
 * Launch the built app, open the Choreographer's Drama routine, import the
 * test scene's drama script (it carries its set), stage it, and read the shot
 * rail and the report. With `BLOCKOUT_E2E_MIXAMO` naming a local Mixamo
 * library folder (never in git), the bots are real and every motion goal must
 * pass; without it the bots stand in as mannequins and the report only has to
 * list every metric. A typo in the beat box is an error naming the word.
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import net from 'net'

let app: ElectronApplication
let page: Page
let dir = ''
const LIBRARY = process.env.BLOCKOUT_E2E_MIXAMO
const FIXTURE = resolve(__dirname, '../fixtures/drama/dialogue-test.json')

async function freePort(): Promise<number> {
  const srv = net.createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const p = (srv.address() as net.AddressInfo).port
  await new Promise<void>((r) => srv.close(() => r()))
  return p
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'blockout drama-'))
  const configDir = join(dir, 'config')
  mkdirSync(configDir, { recursive: true })
  if (LIBRARY && existsSync(LIBRARY)) cpSync(LIBRARY, join(configDir, 'mixamo'), { recursive: true })
  const env = { ...process.env, BLOCKOUT_SMOKE_DIR: dir, BLOCKOUT_CONFIG_DIR: configDir, BLOCKOUT_MCP_PORT: String(await freePort()) } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['out/main/index.js'], env })
  page = await app.firstWindow()
  // The library says so when it has loaded (as mocap-bots.spec.ts reads it).
  const logs: string[] = []
  page.on('console', (m) => {
    if (m.text().startsWith('[mocap]')) logs.push(m.text())
  })
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 30_000 })
  if (LIBRARY) await expect.poll(() => logs.join('\n'), { timeout: 120_000 }).toMatch(/\[mocap\] library: 2 characters, \d+ clips/)
})

test.afterAll(async () => {
  await app?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test('stages the test scene from its drama script', async () => {
  test.setTimeout(240_000)
  await page.getByTestId('choreo-routine').or(page.locator('.panel-section', { hasText: 'Choreographer' }).locator('select').first()).first().selectOption('drama')
  await page.getByTestId('drama-import').setInputFiles(FIXTURE)
  await expect(page.getByTestId('drama-cast')).toContainText('Father')
  await page.getByTestId('drama-stage').click()
  const report = page.getByTestId('drama-report')
  await expect(report).toBeVisible({ timeout: 180_000 })
  const script = JSON.parse(readFileSync(FIXTURE, 'utf-8')) as { shots: { id: string }[] }
  for (const s of script.shots) await expect(page.locator('.rail-shot .rail-label', { hasText: new RegExp(`^${s.id}$`) })).toHaveCount(1)
  const metrics = report.locator('.drama-metric')
  // The notes appear before the sliced motion check has completed.
  await expect(metrics).toHaveCount(10 * script.shots.length, { timeout: 180_000 })
  for (const id of ['look', 'head', 'jumps', 'stillness', 'footSlide', 'reach', 'walk', 'glide', 'self', 'collision'])
    await expect(metrics.filter({ hasText: new RegExp('^' + id + ' ') })).toHaveCount(script.shots.length)
  await expect(report.locator('.drama-metric.unavailable')).toHaveCount(0)
  if (LIBRARY) await expect(report.locator('.drama-metric.fail')).toHaveCount(0)
})

test('a typo in the beat box names the word', async () => {
  const box = page.getByTestId('drama-beats')
  await box.fill('Agtha nod')
  await expect(page.getByTestId('drama-errors')).toContainText('unknown person "Agtha"')
  await expect(page.getByTestId('drama-stage')).toBeDisabled()
})
