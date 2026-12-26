/**
 * E2E test for Cube Stand-Ins mode: toggling via HUD & MCP `set_cube_standins`,
 * verifying flat-coloured boxes with pale top-front facing edge render on the
 * same marks, and exporting a package that writes `cube_map.json`,
 * `metadata.json` (`cubeStandIns: true`, `cubeMap`), and `prompt.txt`.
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
  workDir = mkdtempSync(join(tmpdir(), 'blockout-cubes-'))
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

test('toggles Cube Stand-Ins live, exports cube_map.json + Reference Key prompt, and restores characters cleanly', async () => {
  // Stage two cast members with marks and a camera
  const a = await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mannequinFemale', label: 'Agatha', x: -1, z: 0 })
  const b = await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mannequinMale', label: 'Rock', x: 1, z: 0 })
  expect(a.ok && b.ok).toBe(true)
  const agathaId = a.data!.entityId
  const rockId = b.data!.entityId

  await rpc('set_shot', { duration: 1.0, fps: 24 })
  await rpc('add_actor_mark', { entityId: agathaId, x: -1, z: 0, time: 0, gait: 'walk' })
  await rpc('add_actor_mark', { entityId: agathaId, x: -0.5, z: -1, time: 1.0, gait: 'walk' })
  await rpc('add_camera_mark', { x: 0, y: 1.6, z: 5, time: 0, focalLength: 35 })

  // Enable Cube Stand-Ins via MCP with explicit colours
  const toggled = await rpc<{ enabled: boolean; map: { entityId: string; colour: string; hex: string }[] }>(
    'set_cube_standins',
    { enabled: true, colors: { [agathaId]: 'blue', [rockId]: 'red' } }
  )
  expect(toggled.ok, toggled.error).toBe(true)
  expect(toggled.data?.enabled).toBe(true)
  expect(toggled.data?.map.map((m) => [m.colour, m.hex])).toEqual([
    ['blue', '#1976FF'],
    ['red', '#EF303A']
  ])

  // Confirm SceneManager swapped real meshes to __cube_standin boxes with pale facing edges
  const visualCheck = await page.evaluate(
    ({ aId, bId }) => {
      const sm = (window as any).__blockout_scene
      const va = sm.visuals.get(aId)
      const vb = sm.visuals.get(bId)
      return {
        aBuiltVis: va.built.group.visible,
        bBuiltVis: vb.built.group.visible,
        aCube: Boolean(va.cubeStandInGroup && va.cubeStandInGroup.getObjectByName('cube_facing_edge')),
        bCube: Boolean(vb.cubeStandInGroup && vb.cubeStandInGroup.getObjectByName('cube_facing_edge'))
      }
    },
    { aId: agathaId, bId: rockId }
  )
  expect(visualCheck).toEqual({ aBuiltVis: false, bBuiltVis: false, aCube: true, bCube: true })

  // Export shot package and verify cube_map.json, metadata.json, and prompt.txt
  const exp = await rpc<{ packagePath: string; cubeMapPath?: string; prompt: string }>('export_shot', {
    profileId: 'minimax-h3-max',
    passes: { clean: true, depth: false, normal: false },
    resolution: '480p'
  })
  expect(exp.ok, exp.error).toBe(true)
  expect(exp.data?.cubeMapPath).toBeTruthy()
  expect(existsSync(exp.data!.cubeMapPath!)).toBe(true)

  const cubeMapJson = JSON.parse(readFileSync(exp.data!.cubeMapPath!, 'utf-8')) as {
    version: number
    facingMark: string
    characters: { name: string; colour: string; hex: string; dimensions: number[] }[]
  }
  expect(cubeMapJson.version).toBe(1)
  expect(cubeMapJson.facingMark).toContain('-Z')
  expect(cubeMapJson.characters.map((c) => [c.name, c.colour, c.hex])).toEqual([
    ['Agatha', 'blue', '#1976FF'],
    ['Rock', 'red', '#EF303A']
  ])

  const meta = JSON.parse(readFileSync(join(exp.data!.packagePath, 'metadata.json'), 'utf-8')) as {
    cubeStandIns?: boolean
    cubeMap?: unknown[]
  }
  expect(meta.cubeStandIns).toBe(true)
  expect(meta.cubeMap?.length).toBe(2)

  const promptTxt = readFileSync(join(exp.data!.packagePath, 'prompt.txt'), 'utf-8')
  expect(promptTxt).toContain('Blue (#1976FF) = Agatha')
  expect(promptTxt).toContain('Red (#EF303A) = Rock')

  // Toggle Cubes OFF via Viewport HUD button and confirm normal character visuals return
  await page.getByRole('button', { name: /CUBES/ }).click()
  const restored = await page.evaluate(
    ({ aId }) => {
      const sm = (window as any).__blockout_scene
      const va = sm.visuals.get(aId)
      return { aBuiltVis: va.built.group.visible, aCube: Boolean(va.cubeStandInGroup) }
    },
    { aId: agathaId }
  )
  expect(restored).toEqual({ aBuiltVis: true, aCube: false })
})
