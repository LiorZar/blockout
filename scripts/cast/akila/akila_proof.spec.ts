/**
 * Blockout WebGL side-by-side comparison proof for Image-to-3D Akila (`akila-3d`)
 * vs current Blender Akila (`akila`) and Image-to-3D Agatha (`agatha-3d`).
 *
 * Uses an isolated temp BLOCKOUT_CONFIG_DIR — replaces nothing and registers nothing
 * over the current `akila` key.
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../../src/shared/config-paths'

const MODEL_3D = process.env.AKILA_3D_MODEL || ''
const MODEL_CUR = process.env.AKILA_CURRENT_MODEL || ''
const MODEL_AGATHA = process.env.AGATHA_3D_MODEL || ''
const SWORD_GLB = process.env.AKILA_SWORD_GLB || ''
const PIPE_GLB = process.env.AKILA_PIPE_GLB || ''
const PROPS_META_PATH = process.env.AKILA_PROPS_META || ''
const OUT_DIR = process.env.AKILA_OUT || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')

const ENABLED = !!MODEL_3D && existsSync(MODEL_3D) && !!OUT_DIR && existsSync(join(LIBRARY, 'manifest.json'))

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

async function clearSceneEntities(): Promise<void> {
  const st = await rpc<{ scene: { entities: { id: string }[] } }>('get_state')
  for (const e of st.data!.scene.entities) {
    await rpc('delete_entity', { entityId: e.id })
  }
}

test.describe.configure({ mode: 'serial' })
test.skip(!ENABLED, 'set AKILA_3D_MODEL and AKILA_OUT to run Akila 3D proof')

test.beforeAll(async () => {
  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-akila3d-'))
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

  copyFileSync(resolve(MODEL_3D), join(charsDir, 'akila_3d.glb'))
  manifest.characters.push({
    key: 'akila_3d',
    name: 'Akila (Image-to-3D)',
    body: 'male',
    file: 'characters/akila_3d.glb',
    height: 1.70,
    textured: true
  })

  if (MODEL_CUR && existsSync(MODEL_CUR)) {
    copyFileSync(resolve(MODEL_CUR), join(charsDir, 'akila_current.glb'))
    manifest.characters.push({
      key: 'akila_current',
      name: 'Akila (Current Blender)',
      body: 'male',
      file: 'characters/akila_current.glb',
      height: 1.70
    })
  }

  if (MODEL_AGATHA && existsSync(MODEL_AGATHA)) {
    copyFileSync(resolve(MODEL_AGATHA), join(charsDir, 'agatha_3d.glb'))
    manifest.characters.push({
      key: 'agatha_3d',
      name: 'Agatha (Image-to-3D)',
      body: 'female',
      file: 'characters/agatha_3d.glb',
      height: 1.75,
      textured: true
    })
  }

  const pmeta = PROPS_META_PATH && existsSync(PROPS_META_PATH)
    ? JSON.parse(readFileSync(PROPS_META_PATH, 'utf-8'))
    : {}
  manifest.props = manifest.props ?? []

  if (SWORD_GLB && existsSync(SWORD_GLB)) {
    copyFileSync(resolve(SWORD_GLB), join(propsDir, 'akila-sword.glb'))
    const sm = pmeta.sword ?? { grip: [0, 0.148, 0], tip: [0, 1.06, 0], height: 1.06, radius: 0.107, mass: 1.35 }
    manifest.props.push({
      key: 'akila_sword',
      name: "Akila's Sword",
      file: 'props/akila-sword.glb',
      kind: 'sword',
      hand: 'R',
      grip: sm.grip,
      tip: sm.tip,
      height: sm.height,
      radius: sm.radius,
      mass: sm.mass
    })
  }

  if (PIPE_GLB && existsSync(PIPE_GLB)) {
    copyFileSync(resolve(PIPE_GLB), join(propsDir, 'akila-pipe.glb'))
    const pm = pmeta.pipe ?? { grip: [0, 0.062, 0], tip: [0, 0.13, 0], height: 0.13, radius: 0.032, mass: 0.08 }
    manifest.props.push({
      key: 'akila_pipe',
      name: "Akila's Pipe",
      file: 'props/akila-pipe.glb',
      kind: 'club',
      hand: 'L',
      grip: pm.grip,
      tip: pm.tip,
      height: pm.height,
      radius: pm.radius,
      mass: pm.mass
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

test('Akila 3D side-by-side comparison renders: close-up, full-body, Scene 5 style, walk, and sword fight', async () => {
  test.setTimeout(360_000)

  const hasCur = !!MODEL_CUR && existsSync(MODEL_CUR)
  const hasAgatha = !!MODEL_AGATHA && existsSync(MODEL_AGATHA)
  const hasSword = !!SWORD_GLB && existsSync(SWORD_GLB)
  const hasPipe = !!PIPE_GLB && existsSync(PIPE_GLB)
  const expectedChars = 2 + 1 + (hasCur ? 1 : 0) + (hasAgatha ? 1 : 0)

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

  expect(logs.join('\n')).toMatch(/\[mocap\] Akila \(Image-to-3D\) as person\.mocap\.akila_3d: \d+ bones/)

  // Bright Scene 5 sunlit arena daylight
  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 32, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  // 1) Side-by-side close-up & full-body: Current Blender Akila (left) vs New Image-to-3D Akila (right)
  const curId = hasCur
    ? (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_current', x: -0.34, z: 0, rotationDeg: 180 })).data!.entityId
    : null
  const newId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_3d', x: hasCur ? 0.34 : 0, z: 0, rotationDeg: 180 })).data!.entityId

  // Close-up head + upper chest
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: 1.46, z: 1.65, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 52 })).ok).toBe(true)
  await saveFrame('01-compare-closeup.png', 0)

  // Solo tight face close-up of Akila 3D
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: hasCur ? 0.34 : 0, y: 1.50, z: 1.15, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 75 })).ok).toBe(true)
  await saveFrame('01b-akila3d-closeup-solo.png', 0)

  // Re-stage wider apart for full-body front & back 3/4
  await clearSceneEntities()
  if (hasCur) await rpc('add_entity', { assetId: 'person.mocap.akila_current', x: -0.55, z: 0, rotationDeg: 180 })
  const fullNewId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_3d', x: hasCur ? 0.55 : 0, z: 0, rotationDeg: 180 })).data!.entityId

  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: 0.92, z: 4.5, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 36 })).ok).toBe(true)
  await saveFrame('02-compare-front.png', 0)

  // Rear 3/4 full-body comparison
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 2.25, y: 1.02, z: -3.9, panDeg: 150, tiltDeg: -2, time: 0, focalLength: 36 })).ok).toBe(true)
  await saveFrame('04-compare-back-3q.png', 0)

  // With separate held props attached to Akila 3D (sword in R, pipe in L)
  if (hasSword) {
    const hs = await rpc('hold_weapon', { entityId: fullNewId, assetId: 'prop.custom.akila_sword', hand: 'R' })
    expect(hs.ok, hs.error).toBe(true)
  }
  if (hasPipe) {
    const hp = await rpc('hold_weapon', { entityId: fullNewId, assetId: 'prop.custom.akila_pipe', hand: 'L' })
    expect(hp.ok, hp.error).toBe(true)
  }
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: 0.92, z: 4.5, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 36 })).ok).toBe(true)
  await saveFrame('03-compare-front-props.png', 0)

  // 2) Scene 5 3-way style lineup: Current Akila | Akila 3D (with sword) | Agatha 3D
  await clearSceneEntities()
  if (hasAgatha) {
    if (hasCur) await rpc('add_entity', { assetId: 'person.mocap.akila_current', x: -0.95, z: 0, rotationDeg: 180 })
    const ak3 = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_3d', x: 0.0, z: 0, rotationDeg: 180 })).data!.entityId
    if (hasSword) await rpc('hold_weapon', { entityId: ak3, assetId: 'prop.custom.akila_sword', hand: 'R' })
    await rpc('add_entity', { assetId: 'person.mocap.agatha_3d', x: 0.95, z: 0, rotationDeg: 180 })

    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: 0.94, z: 4.9, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 35 })).ok).toBe(true)
    await saveFrame('05a-scene5-style-full.png', 0)

    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0.48, y: 1.48, z: 1.95, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 50 })).ok).toBe(true)
    await saveFrame('05b-scene5-akila3d-agatha3d-closeup.png', 0)

    // Far-away Scene 5 wide shot (~21 m, 24 mm lens)
    expect((await rpc('clear_camera_marks')).ok).toBe(true)
    expect((await rpc('add_camera_mark', { x: 0, y: 5.2, z: 21.0, panDeg: 0, tiltDeg: -12, time: 0, focalLength: 24 })).ok).toBe(true)
    await saveFrame('06-far-away.png', 0)
    await clearSceneEntities()
  }

  // 3) Synchronized multi-frame walk: Current Blender Akila (left) vs New Image-to-3D Akila (right)
  const wCur = hasCur
    ? (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_current', x: -0.60, z: 2.0, rotationDeg: 180 })).data!.entityId
    : null
  const wNew = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.akila_3d', x: 0.60, z: 2.0, rotationDeg: 180 })).data!.entityId

  if (wCur) {
    expect((await rpc('add_actor_mark', { entityId: wCur, x: -0.60, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
    expect((await rpc('add_actor_mark', { entityId: wCur, x: -0.60, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)
  }
  expect((await rpc('add_actor_mark', { entityId: wNew, x: 0.60, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: wNew, x: 0.60, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)

  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 3.85, y: 1.12, z: -3.15, panDeg: 130, tiltDeg: -3, time: 0, focalLength: 33 })).ok).toBe(true)
  const walkTimes = [0.6, 1.0, 1.4, 1.8, 2.2, 2.6]
  for (let i = 0; i < walkTimes.length; i++) {
    await saveFrame(`walk_${String(i).padStart(2, '0')}.png`, walkTimes[i]!)
  }

  // Walk stride with held sword on Akila 3D
  if (hasSword) {
    expect((await rpc('hold_weapon', { entityId: wNew, assetId: 'prop.custom.akila_sword', hand: 'R' })).ok).toBe(true)
    await saveFrame('walk_sword_stride.png', 1.4)
  }

  // 4) Fight Director check: Akila 3D with standalone akila-sword.glb vs grey Mixamo male
  await clearSceneEntities()
  expect((await rpc('set_shot', { duration: 6 })).ok).toBe(true)
  const fight = await rpc<{ fightId: string; report: { beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string }[] } }>('stage_fight', {
    assets: ['person.mocap.akila_3d', 'person.mocapMale'],
    weapons: hasSword ? ['prop.custom.akila_sword', null] : [null, null],
    script: 'A slash to body -> block\nB hook to head -> parry\nA slash to head -> hit',
    coverage: 'master',
    x: 0,
    z: 0
  })
  expect(fight.ok, fight.error).toBe(true)
  const beats = fight.data!.report.beats
  const impactT = beats[0]?.impactTimes?.[0] ?? 1.2
  const impactT2 = beats[2]?.impactTimes?.[0] ?? 4.0
  await saveFrame('07a-fight-sword-block.png', impactT)
  await saveFrame('07b-fight-sword-hit.png', impactT2)

  // 5) Depth pass sanity check
  const depthPx = await page.evaluate(
    (t) =>
      (window as unknown as { __blockout: { renderRawForTest(t: number, w: number, h: number, d: boolean, pass: string): number[] } }).__blockout.renderRawForTest(
        t,
        320,
        180,
        false,
        'depth'
      ),
    impactT
  )
  let nonZero = 0
  for (let i = 0; i < depthPx.length; i += 4) if (depthPx[i]! > 10) nonZero++
  expect(nonZero).toBeGreaterThan(2000)

  writeFileSync(
    join(OUT_DIR, 'report.json'),
    JSON.stringify(
      {
        model3d: basename(MODEL_3D),
        modelCurrent: hasCur ? basename(MODEL_CUR) : null,
        hasAgatha,
        hasSword,
        hasPipe,
        walkTimes,
        mocapLogs: logs.filter((l) => l.includes('akila') || l.includes('agatha') || l.includes('library:')),
        fightBeats: beats,
        depthNonZeroPx: nonZero
      },
      null,
      2
    )
  )
})
