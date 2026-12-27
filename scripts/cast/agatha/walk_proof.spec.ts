/**
 * Multi-frame Blockout WebGL proof for Agatha (adult Job 1 & child + moonstone staff Job 2).
 *
 * Env vars:
 *   AGATHA_MODEL_V1   optional: adult BEFORE GLB (for Blockout close-up comparison)
 *   AGATHA_MODEL      required: target character GLB to verify
 *   AGATHA_KEY        character manifest key (default: 'agatha')
 *   AGATHA_HEIGHT     character height in m (default: '1.75')
 *   AGATHA_STAFF_GLB  optional: standalone moonstone staff GLB
 *   AGATHA_STAFF_META optional: JSON file with grip/support/tip/height/radius/mass
 *   AGATHA_OUT        required: output folder for PNGs + report.json
 *   BLOCKOUT_MOCAP_SRC optional: path to mixamo library (default: resolveConfigPath('mixamo'))
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../../src/shared/config-paths'

const MODEL = process.env.AGATHA_MODEL || ''
const MODEL_V1 = process.env.AGATHA_MODEL_V1 || ''
const CHAR_KEY = process.env.AGATHA_KEY || 'agatha'
const CHAR_HEIGHT = Number(process.env.AGATHA_HEIGHT || '1.75')
const STAFF_GLB = process.env.AGATHA_STAFF_GLB || ''
const STAFF_META_PATH = process.env.AGATHA_STAFF_META || ''
const OUT_DIR = process.env.AGATHA_OUT || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')

const ENABLED = !!MODEL && existsSync(MODEL) && !!OUT_DIR && existsSync(join(LIBRARY, 'manifest.json'))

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

async function saveFrame(filename: string, t: number): Promise<void> {
  const s = await rpc('set_time', { t })
  expect(s.ok, s.error).toBe(true)
  const r = await rpc<{ path: string }>('export_frame', { resolution: '720p', labels: false })
  expect(r.ok, r.error).toBe(true)
  copyFileSync(r.data!.path, join(OUT_DIR, filename))
}

test.describe.configure({ mode: 'serial' })
test.skip(!ENABLED, 'set AGATHA_MODEL and AGATHA_OUT to run walk proof')

test.beforeAll(async () => {
  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-agatha-walk-'))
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

  const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')) as {
    version: number
    characters: Record<string, unknown>[]
    clips: Record<string, unknown>[]
    props?: Record<string, unknown>[]
  }

  copyFileSync(resolve(MODEL), join(charsDir, `${CHAR_KEY}.glb`))
  manifest.characters.push({
    key: CHAR_KEY,
    name: `Agatha (${CHAR_KEY})`,
    body: 'female',
    file: `characters/${CHAR_KEY}.glb`,
    height: CHAR_HEIGHT,
    textured: true
  })

  if (MODEL_V1 && existsSync(MODEL_V1)) {
    copyFileSync(resolve(MODEL_V1), join(charsDir, `${CHAR_KEY}_v1.glb`))
    manifest.characters.push({
      key: `${CHAR_KEY}_v1`,
      name: `Agatha V1`,
      body: 'female',
      file: `characters/${CHAR_KEY}_v1.glb`,
      height: CHAR_HEIGHT,
      textured: true
    })
  }

  if (STAFF_GLB && existsSync(STAFF_GLB)) {
    copyFileSync(resolve(STAFF_GLB), join(propsDir, 'moonstone-staff.glb'))
    const sm = STAFF_META_PATH && existsSync(STAFF_META_PATH)
      ? JSON.parse(readFileSync(STAFF_META_PATH, 'utf-8'))
      : { grip: [0, 0.751, 0], support: [0, 0.529, 0], tip: [0, 1.035, 0], height: 1.035, radius: 0.055, mass: 1.1 }
    manifest.props = manifest.props ?? []
    manifest.props.push({
      key: 'moonstone_staff',
      name: "Agatha's Moonstone Staff",
      file: 'props/moonstone-staff.glb',
      kind: 'staff',
      hand: 'R',
      grip: sm.grip,
      support: sm.support,
      tip: sm.tip,
      height: sm.height,
      radius: sm.radius,
      mass: sm.mass
    })
  }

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

test('Blockout close-ups & multi-frame walk verification', async () => {
  test.setTimeout(240_000)

  const expectedChars = 2 + 1 + (MODEL_V1 && existsSync(MODEL_V1) ? 1 : 0)
  await expect
    .poll(
      () => {
        const text = logs.join('\n')
        const m = text.match(new RegExp(`\\[mocap\\] library: ${expectedChars} characters, (\\d+) clips, (\\d+) sampled`))
        return !!m && m[1] === m[2]
      },
      { timeout: 180_000 }
    )
    .toBe(true)

  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 30, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  const heroAsset = `person.mocap.${CHAR_KEY}`
  const hasStaff = !!STAFF_GLB && existsSync(STAFF_GLB)
  const hasV1 = !!MODEL_V1 && existsSync(MODEL_V1)

  // 1. If V1 provided, render side-by-side BEFORE (left) vs AFTER (right) Blockout close-up of face & full body
  if (hasV1) {
    const v1 = (await rpc<{ entityId: string }>('add_entity', { assetId: `person.mocap.${CHAR_KEY}_v1`, x: -0.22, z: 0, rotationDeg: 180 })).data!.entityId
    const v2 = (await rpc<{ entityId: string }>('add_entity', { assetId: heroAsset, x: 0.22, z: 0, rotationDeg: 180 })).data!.entityId
    // Face + collarbone close-up in Blockout WebGL (both heads fully inside frame!)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.865, z: 1.55, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 52 })).ok).toBe(true)
    await saveFrame('blockout_compare_closeup.png', 0)

    // Full front BEFORE vs AFTER (head to boots)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.52, z: 3.9, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 38 })).ok).toBe(true)
    await saveFrame('blockout_compare_front.png', 0)

    // Full back BEFORE vs AFTER (head to boots)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.52, z: -3.9, panDeg: 180, tiltDeg: -1, time: 0, focalLength: 38 })).ok).toBe(true)
    await saveFrame('blockout_compare_back.png', 0)

    // Raised-arm armpit verification in real Blockout WebGL (BEFORE v1 left vs AFTER v2 right)
    expect((await rpc('move_entity', { entityId: v1, x: -0.42, z: 0, rotationDeg: 180 })).ok).toBe(true)
    expect((await rpc('move_entity', { entityId: v2, x: 0.42, z: 0, rotationDeg: 180 })).ok).toBe(true)
    // 1) 'wave' clip raises RIGHT arm high (matches Scene 5 shots 5.09 & 5.39 right-armpit lift!)
    expect((await rpc('apply_motion', { entityIds: [v1, v2], presetId: 'wave' })).ok).toBe(true)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.78, z: 1.85, panDeg: 0, tiltDeg: -2, time: 0, focalLength: 48 })).ok).toBe(true)
    await saveFrame('blockout_armpit_wave_compare.png', 0.85)
    // Tight close-up on cleaned AFTER right armpit + face during wave
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0.42, y: CHAR_HEIGHT * 0.80, z: 1.15, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 58 })).ok).toBe(true)
    await saveFrame('blockout_armpit_wave_after.png', 0.85)

    // 2) 'cheer-jump' clip raises BOTH arms high (tests BOTH right & left armpits!)
    expect((await rpc('apply_motion', { entityIds: [v1, v2], presetId: 'cheer-jump' })).ok).toBe(true)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.80, z: 2.05, panDeg: 0, tiltDeg: -2, time: 0, focalLength: 45 })).ok).toBe(true)
    await saveFrame('blockout_armpit_cheer_compare.png', 0.65)

    expect((await rpc('delete_entity', { entityId: v1 })).ok).toBe(true)
    expect((await rpc('delete_entity', { entityId: v2 })).ok).toBe(true)
  }

  // 2. Hero standing close-up + full standing (with staff if child Agatha) + grey mannequin scale ref
  const hero = (await rpc<{ entityId: string }>('add_entity', { assetId: heroAsset, x: 0.0, z: 0, rotationDeg: 180 })).data!.entityId
  if (hasStaff) {
    const holdRes = await rpc('hold_weapon', { entityId: hero, assetId: 'prop.custom.moonstone_staff', hand: 'R' })
    expect(holdRes.ok, holdRes.error).toBe(true)
  }

  // Solo face close-up in Blockout WebGL
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.87, z: CHAR_HEIGHT * 0.72, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 75 })).ok).toBe(true)
  await saveFrame('blockout_head_closeup.png', 0)

  // Solo full front (showing staff if attached)
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: CHAR_HEIGHT * 0.52, z: CHAR_HEIGHT * 2.15, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 45 })).ok).toBe(true)
  await saveFrame('blockout_stand_front.png', 0)

  // 3. Multi-frame walk sequence across full stride (6 frames from t=0.4s to t=2.4s)
  const refManq = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocapFemale', x: -0.95, z: 0, rotationDeg: 180 })).data!.entityId
  expect((await rpc('add_actor_mark', { entityId: hero, x: 0.45, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: hero, x: 0.45, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: refManq, x: -0.85, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: refManq, x: -0.85, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)

  // 3/4 side-front tracking camera framing full head-to-toe stride across the whole walk!
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 4.1, y: CHAR_HEIGHT * 0.62, z: -3.2, panDeg: 128, tiltDeg: -3, time: 0, focalLength: 32 })).ok).toBe(true)
  const times = [0.6, 1.0, 1.4, 1.8, 2.2, 2.6]
  for (let i = 0; i < times.length; i++) {
    await saveFrame(`blockout_walk_${String(i).padStart(2, '0')}.png`, times[i]!)
  }

  writeFileSync(
    join(OUT_DIR, 'walk_report.json'),
    JSON.stringify({ charKey: CHAR_KEY, height: CHAR_HEIGHT, hasStaff, walkTimes: times, logs }, null, 2)
  )
})
