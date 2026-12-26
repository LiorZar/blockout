/**
 * Agatha custom textured Mixamo avatar proof (runs on GPU VM when
 * BLOCKOUT_AGATHA_MODEL is set; skipped in ordinary test runs).
 *
 * Stages standard grey Mixamo mannequins next to the new textured Agatha
 * (`person.mocap.agatha`) in Blockout, runs an existing Mixamo walk gait and
 * a Fight Director bout, and exports clean frames + a far-away frame + a
 * depth check into BLOCKOUT_AGATHA_OUT.
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../src/shared/config-paths'

const MODEL = process.env.BLOCKOUT_AGATHA_MODEL || ''
const BLENDER_MODEL = process.env.BLOCKOUT_AGATHA_BLENDER || ''
const OUT_DIR = process.env.BLOCKOUT_AGATHA_OUT || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')
const HAS_MODEL = !!MODEL && existsSync(MODEL)
const HAS_BLENDER = !!BLENDER_MODEL && existsSync(BLENDER_MODEL)
const ENABLED = (HAS_MODEL || HAS_BLENDER) && !!OUT_DIR && existsSync(join(LIBRARY, 'manifest.json'))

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

test.describe.configure({ mode: 'serial' })
test.skip(!ENABLED, 'set BLOCKOUT_AGATHA_MODEL and BLOCKOUT_AGATHA_OUT to run the Agatha proof')

test.beforeAll(async () => {
  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-agatha-'))
  const configDir = join(workDir, 'config')
  const mixDir = join(configDir, 'mixamo')
  const charsDir = join(mixDir, 'characters')
  mkdirSync(charsDir, { recursive: true })

  // Mirror base Mixamo bots + clips without mutating the source library.
  const srcChars = join(LIBRARY, 'characters')
  for (const f of ['y-bot.fbx', 'x-bot.fbx']) {
    if (existsSync(join(srcChars, f))) symlinkSync(join(srcChars, f), join(charsDir, f))
  }
  symlinkSync(join(LIBRARY, 'clips'), join(mixDir, 'clips'), 'junction')
  const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')) as {
    version: number
    characters: Record<string, unknown>[]
    clips: Record<string, unknown>[]
  }
  if (HAS_MODEL) {
    const modelExt = MODEL.toLowerCase().endsWith('.fbx') ? '.fbx' : '.glb'
    const agathaFile = `characters/agatha${modelExt}`
    copyFileSync(resolve(MODEL), join(mixDir, agathaFile))
    manifest.characters.push({
      key: 'agatha',
      name: 'Agatha (Image-to-3D)',
      body: 'female',
      file: agathaFile,
      height: 1.75,
      textured: true
    })
  }
  if (HAS_BLENDER) {
    const blenderExt = BLENDER_MODEL.toLowerCase().endsWith('.fbx') ? '.fbx' : '.glb'
    const blenderFile = `characters/agatha_blender${blenderExt}`
    copyFileSync(resolve(BLENDER_MODEL), join(mixDir, blenderFile))
    // Omit `textured` on purpose to verify custom Blender flat-color GLBs keep their materials by default.
    manifest.characters.push({
      key: 'agatha_blender',
      name: 'Agatha (Blender)',
      body: 'female',
      file: blenderFile,
      height: 1.75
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
  // Save once into BLOCKOUT_SMOKE_DIR so projectFolder is set for export_frame.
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

test('Agatha loads into Blockout and renders stand, walk, fight, far-away and depth frames', async () => {
  test.setTimeout(360_000)

  const expectedChars = 2 + (HAS_MODEL ? 1 : 0) + (HAS_BLENDER ? 1 : 0)

  // Wait for all characters + all clips to finish loading.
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
  if (HAS_MODEL) expect(logs.join('\n')).toMatch(/\[mocap\] Agatha \(Image-to-3D\) as person\.mocap\.agatha: \d+ bones/)
  if (HAS_BLENDER) expect(logs.join('\n')).toMatch(/\[mocap\] Agatha \(Blender\) as person\.mocap\.agatha_blender: \d+ bones/)

  const people = await rpc<{ id: string; name: string }[]>('list_assets', { category: 'people' })
  if (HAS_MODEL) expect(people.data!.some((a) => a.id === 'person.mocap.agatha')).toBe(true)
  if (HAS_BLENDER) expect(people.data!.some((a) => a.id === 'person.mocap.agatha_blender')).toBe(true)

  // Bright outdoor daylight (similar to Scene 5 sunlit arena).
  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  const threeWay = HAS_MODEL && HAS_BLENDER
  // 1) Side-by-side standing comparison (2-way or 3-way: Grey | Blender | Image-to-3D).
  const manq = (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocapFemale', x: threeWay ? -0.95 : -0.55, z: 0, rotationDeg: 180 })).data!.entityId
  expect((await rpc('set_entity_style', { entityId: manq, heightScale: 1.75 / 1.7 })).ok).toBe(true)
  const blenderAg = HAS_BLENDER
    ? (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.agatha_blender', x: threeWay ? 0 : 0.55, z: 0, rotationDeg: 180, label: 'Agatha Blender' })).data!.entityId
    : null
  const agatha = HAS_MODEL
    ? (await rpc<{ entityId: string }>('add_entity', { assetId: 'person.mocap.agatha', x: threeWay ? 0.95 : 0.55, z: 0, rotationDeg: 180, label: 'Agatha 3D' })).data!.entityId
    : null

  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: 0.96, z: threeWay ? 4.9 : 4.6, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 35 })).ok).toBe(true)
  await saveCleanFrame('01-compare-front.png', 0)

  // 2) Rear three-quarter comparison (braid, back of vest, boots).
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: threeWay ? 2.45 : 2.3, y: 1.05, z: threeWay ? -4.24 : -3.98, panDeg: 150, tiltDeg: -2, time: 0, focalLength: 35 })).ok).toBe(true)
  await saveCleanFrame('02-compare-back-3q.png', 0)

  // 3) Synchronized walk stride (all playing Mixamo walkFemale).
  const walkers: [string, number][] = [[manq, threeWay ? -1.0 : -0.65]]
  if (blenderAg) walkers.push([blenderAg, threeWay ? 0 : 0.65])
  if (agatha) walkers.push([agatha, threeWay ? 1.0 : 0.65])
  for (const [id, x] of walkers) {
    expect((await rpc('add_actor_mark', { entityId: id, x, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
    expect((await rpc('add_actor_mark', { entityId: id, x, z: -2.0, time: 3.5, gait: 'walk' })).ok).toBe(true)
  }
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: threeWay ? 3.8 : 3.32, y: threeWay ? 1.2 : 1.15, z: threeWay ? -3.3 : -2.86, panDeg: 135, tiltDeg: -3, time: 0, focalLength: threeWay ? 34 : 35 })).ok).toBe(true)
  await saveCleanFrame('03-walk-stride.png', 1.35)

  // 4) Far-away wide shot (~21m, 24mm lens, elevated like Scene 5 arena sweep).
  for (const [id] of walkers) expect((await rpc('delete_entity', { entityId: id })).ok).toBe(true)
  const farIds: string[] = []
  if (threeWay) {
    for (const [assetId, x] of [
      ['person.mocapFemale', -2.4],
      ['person.mocap.agatha_blender', -0.8],
      ['person.mocap.agatha', 0.8],
      ['person.mocapMale', 2.4]
    ] as const) {
      farIds.push((await rpc<{ entityId: string }>('add_entity', { assetId, x, z: 0, rotationDeg: 180 })).data!.entityId)
    }
  } else {
    const hero = HAS_BLENDER ? 'person.mocap.agatha_blender' : 'person.mocap.agatha'
    for (const [assetId, x] of [
      ['person.mocapFemale', -1.8],
      [hero, 0],
      ['person.mocapMale', 1.8]
    ] as const) {
      farIds.push((await rpc<{ entityId: string }>('add_entity', { assetId, x, z: 0, rotationDeg: 180 })).data!.entityId)
    }
  }
  expect((await rpc('clear_camera_marks')).ok).toBe(true)
  expect((await rpc('add_camera_mark', { x: 0, y: 5.2, z: 21.0, panDeg: 0, tiltDeg: -12, time: 0, focalLength: 24 })).ok).toBe(true)
  await saveCleanFrame('06-far-away.png', 0)
  for (const id of farIds) expect((await rpc('delete_entity', { entityId: id })).ok).toBe(true)

  // 5) Real Fight Director bout(s): Agatha vs grey male Mixamo mannequin.
  expect((await rpc('set_shot', { duration: 7 })).ok).toBe(true)
  const runFight = async (assetId: string, strikeFile: string, kickFile: string) => {
    const fight = await rpc<{ fightId: string; report: { beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string }[] } }>('stage_fight', {
      assets: [assetId, 'person.mocapMale'],
      script: 'A jab cross to head -> block, hit\nB hook to body -> parry\nA front kick to body -> hit power 0.9',
      coverage: 'master',
      x: 0,
      z: 0
    })
    expect(fight.ok, fight.error).toBe(true)
    const beats = fight.data!.report.beats
    const strikeT = beats[0]?.impactTimes?.[1] ?? beats[0]?.impactTimes?.[0] ?? 1.2
    const kickT = beats[2]?.impactTimes?.[0] ?? 4.2
    await saveCleanFrame(strikeFile, strikeT)
    await saveCleanFrame(kickFile, kickT)
    return { fightId: fight.data!.fightId, beats, strikeT, kickT }
  }

  let blenderFight: Awaited<ReturnType<typeof runFight>> | null = null
  let modelFight: Awaited<ReturnType<typeof runFight>> | null = null
  if (HAS_BLENDER) {
    blenderFight = await runFight('person.mocap.agatha_blender', '04-blender-fight-strike.png', '05-blender-fight-kick.png')
    if (HAS_MODEL) {
      expect((await rpc('delete_fight', { fightId: blenderFight.fightId })).ok).toBe(true)
      const st = await rpc<{ scene: { entities: { id: string }[] } }>('get_state')
      for (const e of st.data!.scene.entities) expect((await rpc('delete_entity', { entityId: e.id })).ok).toBe(true)
    }
  }
  if (HAS_MODEL) {
    modelFight = await runFight('person.mocap.agatha', '04-fight-strike.png', '05-fight-kick.png')
  }

  const checkT = (modelFight ?? blenderFight)!.kickT
  // 6) Verify depth pass sanity.
  const depthPx = await page.evaluate(
    (t) =>
      (window as unknown as { __blockout: { renderRawForTest(t: number, w: number, h: number, d: boolean, pass: string): number[] } }).__blockout.renderRawForTest(
        t,
        320,
        180,
        false,
        'depth'
      ),
    checkT
  )
  let nonZero = 0
  for (let i = 0; i < depthPx.length; i += 4) if (depthPx[i]! > 10) nonZero++
  expect(nonZero).toBeGreaterThan(2000)

  // Write summary metadata for the caller.
  writeFileSync(
    join(OUT_DIR, 'report.json'),
    JSON.stringify(
      {
        model: HAS_MODEL ? basename(MODEL) : null,
        blenderModel: HAS_BLENDER ? basename(BLENDER_MODEL) : null,
        mocapLogs: logs.filter((l) => l.includes('agatha') || l.includes('library:')),
        blenderFightBeats: blenderFight?.beats ?? null,
        fightBeats: modelFight?.beats ?? null,
        depthNonZeroPx: nonZero
      },
      null,
      2
    )
  )
})
