/**
 * Blockout real-app verification for bare-handed Leaf + standalone leaf-buckler.glb.
 *
 * Runs Electron Blockout with Leaf registered as `person.mocap.leaf` and his
 * standalone buckler registered as `prop.custom.leaf_buckler` (hand: 'R'), and
 * exports clean 720p frames verifying:
 *   - blockout-stand.png: standing idle with held buckler (not edge-on)
 *   - blockout-walk.png: mid-stride walk with held buckler
 *   - blockout-block-side.png: Fight Director sword-slash -> shield block (master view)
 *   - blockout-block-front.png: same shield block from attacker's side (verifies boss faces attacker & chin clearance)
 *   - blockout-block-cross.png: Fight Director B cross to body -> shield block
 *   - blockout-report.json: logs, contact errors, plays, warnings
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../../src/shared/config-paths'

const LEAF_DIR = process.env.BLOCKOUT_LEAF_DIR || ''
const OUT_DIR = process.env.BLOCKOUT_LEAF_OUT || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')

let app: ElectronApplication
let page: Page
let port: number
let token: string
let workDir: string
const logs: string[] = []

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

async function saveCleanFrame(filename: string, t: number): Promise<void> {
  const setRes = await rpc('set_time', { t })
  expect(setRes.ok, setRes.error).toBe(true)
  const res = await rpc<{ path: string }>('export_frame', { resolution: '720p', labels: false })
  expect(res.ok, res.error).toBe(true)
  copyFileSync(res.data!.path, join(OUT_DIR, filename))
}

async function clearScene(): Promise<void> {
  const st = await rpc<{ scene: { entities: { id: string }[]; fights: { id: string }[] } }>('get_state')
  for (const f of st.data?.scene.fights ?? []) await rpc('delete_fight', { fightId: f.id })
  const st2 = await rpc<{ scene: { entities: { id: string }[] } }>('get_state')
  for (const e of st2.data?.scene.entities ?? []) await rpc('delete_entity', { entityId: e.id })
  await rpc('clear_camera_marks')
}

test.beforeAll(async () => {
  expect(existsSync(join(LEAF_DIR, 'leaf.glb')), `missing ${join(LEAF_DIR, 'leaf.glb')}`).toBe(true)
  expect(existsSync(join(LEAF_DIR, 'leaf-buckler.glb')), `missing ${join(LEAF_DIR, 'leaf-buckler.glb')}`).toBe(true)
  expect(existsSync(join(LIBRARY, 'manifest.json')), `missing ${join(LIBRARY, 'manifest.json')}`).toBe(true)

  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-leaf-verify-'))
  const configDir = join(workDir, 'config')
  const mixDir = join(configDir, 'mixamo')
  const charsDir = join(mixDir, 'characters')
  const propsDir = join(mixDir, 'props')
  mkdirSync(charsDir, { recursive: true })
  mkdirSync(propsDir, { recursive: true })

  const srcChars = join(LIBRARY, 'characters')
  for (const f of ['y-bot.fbx', 'x-bot.fbx']) {
    if (existsSync(join(srcChars, f))) symlinkSync(join(srcChars, f), join(charsDir, f))
  }
  symlinkSync(join(LIBRARY, 'clips'), join(mixDir, 'clips'), 'junction')

  copyFileSync(resolve(join(LEAF_DIR, 'leaf.glb')), join(charsDir, 'leaf.glb'))
  copyFileSync(resolve(join(LEAF_DIR, 'leaf-buckler.glb')), join(propsDir, 'leaf-buckler.glb'))

  const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')) as {
    version: number
    characters: Record<string, unknown>[]
    clips: Record<string, unknown>[]
    props?: Record<string, unknown>[]
  }

  manifest.characters.push({
    key: 'leaf',
    name: 'Leaf',
    body: 'male',
    file: 'characters/leaf.glb',
    height: 1.65
  })
  manifest.props = [
    ...(manifest.props ?? []),
    {
      key: 'leaf_buckler',
      name: "Leaf's Buckler",
      file: 'props/leaf-buckler.glb',
      kind: 'buckler',
      hand: 'R',
      grip: [0.0, 0.212, 0.056],
      tip: [0.0, 0.212, -0.0475],
      height: 0.424,
      radius: 0.212,
      mass: 1.5
    }
  ]
  writeFileSync(join(mixDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

  const env = {
    ...process.env,
    BLOCKOUT_SMOKE_DIR: workDir,
    BLOCKOUT_CONFIG_DIR: configDir,
    BLOCKOUT_MCP_PORT: String(await freePort())
  } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE

  app = await electron.launch({ args: ['out/main/index.js'], env })
  page = await app.firstWindow()
  page.on('console', (m) => {
    if (m.text().startsWith('[mocap]')) logs.push(m.text())
  })
  await page.waitForLoadState('domcontentloaded')
  await page.getByRole('button', { name: 'New Project' }).click()
  await expect(page.locator('.mode-switch')).toBeVisible({ timeout: 45_000 })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => existsSync(join(workDir, 'Smoke.blockout', 'project.json')), { timeout: 15_000 }).toBe(true)
  const discoveryFile = resolveConfigPath('control.json', { env })
  await expect.poll(() => existsSync(discoveryFile)).toBe(true)
  ;({ port, token } = JSON.parse(readFileSync(discoveryFile, 'utf-8')) as { port: number; token: string })
})

test.afterAll(async () => {
  await app?.close()
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('Verify bare-handed Leaf + standalone leaf-buckler.glb in stand, walk, and shield block', async () => {
  test.setTimeout(300_000)

  await expect
    .poll(() => logs.some((l) => /\[mocap\] library: \d+ characters, \d+ clips, \d+ sampled/.test(l)), { timeout: 240_000 })
    .toBe(true)

  const peopleRes = await rpc<{ id: string }[]>('list_assets', { category: 'people' })
  expect((peopleRes.data ?? []).some((a) => a.id === 'person.mocap.leaf')).toBe(true)

  const weapRes = await rpc<{ weapons: { assetId: string }[] }>('list_weapons')
  expect((weapRes.data?.weapons ?? []).some((w) => w.assetId === 'prop.custom.leaf_buckler')).toBe(true)

  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  const report: Record<string, unknown> = { mocapLogs: logs }

  // 1) Standing idle holding standalone leaf-buckler in right hand (full body hair-to-boots!)
  await clearScene()
  const leafId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf', x: 0, z: 0, rotationDeg: 180 })).data!.entityId
  const hold1 = await rpc('hold_weapon', { entityId: leafId, assetId: 'prop.custom.leaf_buckler', hand: 'R' })
  expect(hold1.ok, hold1.error).toBe(true)
  await rpc('add_camera_mark', { x: 0.75, y: 0.95, z: 3.7, panDeg: 11, tiltDeg: -2, time: 0, focalLength: 36 })
  await saveCleanFrame('blockout-stand.png', 0)

  // 2) Walk mid-stride holding standalone leaf-buckler in right hand (front-left 3/4 so face & buckler both read!)
  await clearScene()
  await rpc('set_shot', { duration: 4, aspect: '16:9' })
  const walkId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf', x: 0, z: 2.0, rotationDeg: 0 })).data!.entityId
  const hold2 = await rpc('hold_weapon', { entityId: walkId, assetId: 'prop.custom.leaf_buckler', hand: 'R' })
  expect(hold2.ok, hold2.error).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: walkId, x: 0, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: walkId, x: 0, z: -2.0, time: 3.5, gait: 'walk' })).ok).toBe(true)
  // Leaf walks from z=+2 toward z=-2 (facing -Z); at t=1.35s he is around z=+0.46.
  // Place camera ahead-and-to-his-left (negative X, negative Z) so both his face & right-hand buckler face the lens!
  await rpc('add_camera_mark', { x: -2.15, y: 0.98, z: -2.75, panDeg: -146, tiltDeg: -2, time: 0, focalLength: 35 })
  await saveCleanFrame('blockout-walk.png', 1.35)

  // 3) Shield block vs sword slash (side master + elevated attacker-side close-up showing buckler boss!)
  await clearScene()
  await rpc('set_shot', { duration: 6, aspect: '16:9' })
  const fightSword = await rpc<{
    fightId: string
    report: {
      beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string; warnings?: string[] }[]
      warnings?: string[]
    }
  }>('stage_fight', {
    assets: ['person.mocap.leaf', 'person.mocapMale'],
    weapons: ['prop.custom.leaf_buckler', 'prop.sword'],
    script: 'B sword slash to body -> block',
    coverage: 'master',
    x: 0,
    z: 0
  })
  expect(fightSword.ok, fightSword.error).toBe(true)
  const beatSw = fightSword.data!.report.beats[0]
  const tSw = beatSw?.impactTimes?.[0] ?? 1.0
  await saveCleanFrame('blockout-block-side.png', tSw)

  // Elevated attacker-side 3/4 view looking directly at the outer aquamarine boss meeting the sword blade!
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 1.55, y: 2.15, z: 1.85, panDeg: 40, tiltDeg: -26, time: 0, focalLength: 38 })
  await saveCleanFrame('blockout-block-front.png', tSw)
  report.swordBlock = {
    impactT: tSw,
    plays: beatSw?.plays ?? null,
    contactErrorM: beatSw?.contactErrorM ?? [],
    warnings: [...(beatSw?.warnings ?? []), ...(fightSword.data!.report.warnings ?? [])]
  }

  // 4) Shield block vs unarmed cross (same script as original cast-check, now with prop.custom.leaf_buckler!)
  await clearScene()
  await rpc('set_shot', { duration: 6, aspect: '16:9' })
  const fightCross = await rpc<{
    fightId: string
    report: {
      beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string; warnings?: string[] }[]
      warnings?: string[]
    }
  }>('stage_fight', {
    assets: ['person.mocap.leaf', 'person.mocapMale'],
    weapons: ['prop.custom.leaf_buckler', null],
    script: 'B cross to body -> block',
    coverage: 'master',
    x: 0,
    z: 0
  })
  expect(fightCross.ok, fightCross.error).toBe(true)
  const beatCr = fightCross.data!.report.beats[0]
  const tCr = beatCr?.impactTimes?.[0] ?? 1.0
  await saveCleanFrame('blockout-block-cross.png', tCr)
  report.crossBlock = {
    impactT: tCr,
    plays: beatCr?.plays ?? null,
    contactErrorM: beatCr?.contactErrorM ?? [],
    warnings: [...(beatCr?.warnings ?? []), ...(fightCross.data!.report.warnings ?? [])]
  }

  writeFileSync(join(OUT_DIR, 'blockout-report.json'), JSON.stringify(report, null, 2))
})
