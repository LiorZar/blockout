/**
 * Side-by-side real Blockout comparison:
 *   LEFT  = current procedural Blender Leaf (cast-mannequins/leaf/leaf.glb)
 *   RIGHT = new image-to-3D + MIA v2 Leaf  (cast-mannequins/leaf-3d/leaf.glb, textured: true)
 * Both use the standalone held prop `leaf-buckler.glb` (`prop.custom.leaf_buckler`, hand: 'R').
 *
 * Registers ONLY in an isolated temporary mkdtemp config dir (never touches repo files).
 * Exports clean 720p frames into BLOCKOUT_COMPARE_OUT:
 *   - compare-closeup.png     : head & shoulders close-up side-by-side
 *   - compare-fullbody.png    : full-body standing side-by-side (both holding buckler)
 *   - compare-back.png        : rear 3/4 full-body side-by-side (braid, pauldrons, straps, boots)
 *   - compare-walk.png        : synchronized walk mid-stride front-right 3/4 (both holding buckler)
 *   - compare-walk-front.png  : synchronized walk mid-stride straight-on (equal camera distance)
 *   - leaf3d-block-side.png   : Fight Director sword slash -> shield block with leaf-3d + buckler (master)
 *   - leaf3d-block-front.png  : Fight Director sword slash -> shield block from attacker's side (boss + chin check)
 *   - leaf3d-far.png          : Scene 5 arena distance wide check (current Leaf | leaf-3d | grey mannequin)
 *   - compare-report.json     : mocap load logs, depth pass check, fight contact error & warnings
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../../src/shared/config-paths'

const LEAF_CURRENT = process.env.BLOCKOUT_LEAF_CURRENT || ''
const LEAF_3D = process.env.BLOCKOUT_LEAF_3D || ''
const BUCKLER = process.env.BLOCKOUT_LEAF_BUCKLER || ''
const OUT_DIR = process.env.BLOCKOUT_COMPARE_OUT || ''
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
  expect(existsSync(LEAF_CURRENT), `missing ${LEAF_CURRENT}`).toBe(true)
  expect(existsSync(LEAF_3D), `missing ${LEAF_3D}`).toBe(true)
  expect(existsSync(BUCKLER), `missing ${BUCKLER}`).toBe(true)
  expect(existsSync(join(LIBRARY, 'manifest.json')), `missing ${join(LIBRARY, 'manifest.json')}`).toBe(true)

  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-leaf3d-cmp-'))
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

  copyFileSync(resolve(LEAF_CURRENT), join(charsDir, 'leaf-current.glb'))
  copyFileSync(resolve(LEAF_3D), join(charsDir, 'leaf-3d.glb'))
  copyFileSync(resolve(BUCKLER), join(propsDir, 'leaf-buckler.glb'))

  const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')) as {
    version: number
    characters: Record<string, unknown>[]
    clips: Record<string, unknown>[]
    props?: Record<string, unknown>[]
  }

  manifest.characters.push(
    {
      key: 'leaf_current',
      name: 'Leaf (Current)',
      body: 'male',
      file: 'characters/leaf-current.glb',
      height: 1.65
    },
    {
      key: 'leaf_3d',
      name: 'Leaf (Image-to-3D)',
      body: 'male',
      file: 'characters/leaf-3d.glb',
      height: 1.65,
      textured: true
    }
  )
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

test('Compare current procedural Leaf vs image-to-3D leaf-3d in Blockout (closeup, fullbody, back, walk, block)', async () => {
  test.setTimeout(360_000)

  await expect
    .poll(
      () => {
        const text = logs.join('\n')
        const m = text.match(/\[mocap\] library: (\d+) characters, (\d+) clips, (\d+) sampled/)
        return !!m && Number(m[1]) >= 4 && m[2] === m[3]
      },
      { timeout: 240_000 }
    )
    .toBe(true)

  const peopleRes = await rpc<{ id: string }[]>('list_assets', { category: 'people' })
  expect((peopleRes.data ?? []).some((a) => a.id === 'person.mocap.leaf_current')).toBe(true)
  expect((peopleRes.data ?? []).some((a) => a.id === 'person.mocap.leaf_3d')).toBe(true)

  const weapRes = await rpc<{ weapons: { assetId: string }[] }>('list_weapons')
  expect((weapRes.data?.weapons ?? []).some((w) => w.assetId === 'prop.custom.leaf_buckler')).toBe(true)

  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  const report: Record<string, unknown> = {
    mocapLogs: logs.filter((l) => l.includes('leaf') || l.includes('Leaf') || l.includes('library:'))
  }

  // 1) Side-by-side head & shoulders close-up (LEFT = current procedural Leaf, RIGHT = new leaf-3d)
  await clearScene()
  await rpc('add_entity', { assetId: 'person.mocap.leaf_current', x: -0.32, z: 0, rotationDeg: 180 })
  await rpc('add_entity', { assetId: 'person.mocap.leaf_3d', x: 0.32, z: 0, rotationDeg: 180 })
  await rpc('add_camera_mark', { x: 0, y: 1.38, z: 1.85, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 55 })
  await saveCleanFrame('compare-closeup.png', 0)

  // 2) Side-by-side full-body standing (both holding standalone leaf-buckler.glb in hand 'R')
  await clearScene()
  const curId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf_current', x: -0.62, z: 0, rotationDeg: 180 })).data!.entityId
  const newId = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf_3d', x: 0.62, z: 0, rotationDeg: 180 })).data!.entityId
  expect((await rpc('hold_weapon', { entityId: curId, assetId: 'prop.custom.leaf_buckler', hand: 'R' })).ok).toBe(true)
  expect((await rpc('hold_weapon', { entityId: newId, assetId: 'prop.custom.leaf_buckler', hand: 'R' })).ok).toBe(true)
  await rpc('add_camera_mark', { x: 0, y: 0.88, z: 3.95, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 38 })
  await saveCleanFrame('compare-fullbody.png', 0)

  // 3) Side-by-side rear 3/4 view (braid behind left ear, pauldrons, straps, boots)
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 2.05, y: 0.96, z: -3.55, panDeg: 150, tiltDeg: -2, time: 0, focalLength: 38 })
  await saveCleanFrame('compare-back.png', 0)

  // 4) Synchronized walk mid-stride side-by-side (both walking z=+2 -> -2, both holding buckler in hand 'R')
  // Walking toward -Z, camera ahead at -Z has +X on screen-LEFT and -X on screen-RIGHT,
  // so place current procedural Leaf at +0.65 (LEFT) and new leaf-3d at -0.65 (RIGHT) to match closeup/fullbody.
  await clearScene()
  await rpc('set_shot', { duration: 4, aspect: '16:9' })
  const wCur = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf_current', x: 0.65, z: 2.0, rotationDeg: 0 })).data!.entityId
  const wNew = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.leaf_3d', x: -0.65, z: 2.0, rotationDeg: 0 })).data!.entityId
  expect((await rpc('hold_weapon', { entityId: wCur, assetId: 'prop.custom.leaf_buckler', hand: 'R' })).ok).toBe(true)
  expect((await rpc('hold_weapon', { entityId: wNew, assetId: 'prop.custom.leaf_buckler', hand: 'R' })).ok).toBe(true)
  for (const [id, x] of [
    [wCur, 0.65],
    [wNew, -0.65]
  ] as const) {
    expect((await rpc('add_actor_mark', { entityId: id, x, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
    expect((await rpc('add_actor_mark', { entityId: id, x, z: -2.0, time: 3.5, gait: 'walk' })).ok).toBe(true)
  }
  // Front-right 3/4 view (walking toward -Z -> anatomical right/buckler side is +X, faces + bucklers face camera)
  await rpc('add_camera_mark', { x: 2.35, y: 1.0, z: -3.05, panDeg: 145, tiltDeg: -2, time: 0, focalLength: 35 })
  await saveCleanFrame('compare-walk.png', 1.35)

  // Straight-ahead equal-distance walk view (LEFT in frame = current Leaf, RIGHT in frame = new leaf-3d)
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0, y: 0.94, z: -3.35, panDeg: 180, tiltDeg: -1, time: 0, focalLength: 36 })
  await saveCleanFrame('compare-walk-front.png', 1.35)

  // 5) Far-away Scene 5 arena distance check (current Leaf | leaf-3d | grey mannequin)
  await clearScene()
  await rpc('add_entity', { assetId: 'person.mocap.leaf_current', x: -1.4, z: 0, rotationDeg: 180 })
  await rpc('add_entity', { assetId: 'person.mocap.leaf_3d', x: 0, z: 0, rotationDeg: 180 })
  await rpc('add_entity', { assetId: 'person.mocapMale', x: 1.4, z: 0, rotationDeg: 180 })
  await rpc('add_camera_mark', { x: 0, y: 4.5, z: 18.0, panDeg: 0, tiltDeg: -11, time: 0, focalLength: 24 })
  await saveCleanFrame('leaf3d-far.png', 0)

  // 6) Fight Director shield block check with leaf-3d + standalone leaf-buckler.glb
  await clearScene()
  await rpc('set_shot', { duration: 6, aspect: '16:9' })
  const fightSword = await rpc<{
    fightId: string
    report: {
      beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string; warnings?: string[] }[]
      warnings?: string[]
    }
  }>('stage_fight', {
    assets: ['person.mocap.leaf_3d', 'person.mocapMale'],
    weapons: ['prop.custom.leaf_buckler', 'prop.sword'],
    script: 'B sword slash to body -> block',
    coverage: 'master',
    x: 0,
    z: 0
  })
  expect(fightSword.ok, fightSword.error).toBe(true)
  const beatSw = fightSword.data!.report.beats[0]
  const tSw = beatSw?.impactTimes?.[0] ?? 1.0
  await saveCleanFrame('leaf3d-block-side.png', tSw)

  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 1.55, y: 2.15, z: 1.85, panDeg: 40, tiltDeg: -26, time: 0, focalLength: 38 })
  await saveCleanFrame('leaf3d-block-front.png', tSw)

  // Verify depth pass sanity on leaf-3d
  const depthPx = await page.evaluate(
    (t) =>
      (window as unknown as { __blockout: { renderRawForTest(t: number, w: number, h: number, d: boolean, pass: string): number[] } }).__blockout.renderRawForTest(
        t,
        320,
        180,
        false,
        'depth'
      ),
    tSw
  )
  let nonZero = 0
  for (let i = 0; i < depthPx.length; i += 4) if (depthPx[i]! > 10) nonZero++
  expect(nonZero).toBeGreaterThan(2000)

  report.swordBlock = {
    impactT: tSw,
    plays: beatSw?.plays ?? null,
    contactErrorM: beatSw?.contactErrorM ?? [],
    warnings: [...(beatSw?.warnings ?? []), ...(fightSword.data!.report.warnings ?? [])]
  }
  report.depthNonZeroPx = nonZero

  writeFileSync(join(OUT_DIR, 'compare-report.json'), JSON.stringify(report, null, 2))
})
