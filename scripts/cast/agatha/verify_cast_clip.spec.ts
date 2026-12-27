/**
 * Reusable Blockout Electron WebGL verification + real 720p MP4 moving-clip exporter
 * for all 4 cast characters (child Agatha, Akila, Rock, Leaf).
 *
 * Config JSON passed via CAST_PROOF_CFG env var.
 * Never mutates the repo or registered global cast manifest (uses isolated mkdtemp config).
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { tmpdir } from 'os'
import { basename, join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../../src/shared/config-paths'

interface CharCfg {
  key: string
  name: string
  body: 'male' | 'female'
  file: string
  height: number
  textured?: boolean
}

interface PropCfg {
  key: string
  name: string
  file: string
  kind: 'sword' | 'staff' | 'club' | 'knife' | 'axe' | 'shield' | 'kiteShield' | 'buckler'
  hand: 'L' | 'R'
  grip: [number, number, number]
  tip: [number, number, number]
  support?: [number, number, number]
  height?: number
  radius?: number
  mass?: number
}

interface ProofCfg {
  outDir: string
  newChar: CharCfg
  refChar?: CharCfg
  props?: PropCfg[]
  holdOnNew?: { propKey: string; hand: 'L' | 'R' }[]
  holdOnRef?: { propKey: string; hand: 'L' | 'R' }[]
  fightScript?: string
  fightWeapons?: [string | null, string | null]
  walkWithRef?: boolean
  cameraYawSign?: number
}

const CFG_PATH = process.env.CAST_PROOF_CFG || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')
const ENABLED = !!CFG_PATH && existsSync(CFG_PATH) && existsSync(join(LIBRARY, 'manifest.json'))

let cfg: ProofCfg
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

async function saveFrame(outDir: string, filename: string, t: number): Promise<void> {
  const s = await rpc('set_time', { t })
  expect(s.ok, s.error).toBe(true)
  const r = await rpc<{ path: string }>('export_frame', { resolution: '720p', labels: false })
  expect(r.ok, r.error).toBe(true)
  copyFileSync(r.data!.path, join(outDir, filename))
}

async function exportCleanMp4(outDir: string, filename: string): Promise<string> {
  const r = await rpc<{ packagePath: string; warnings?: string[] }>('export_shot', {
    profileId: 'minimax-h3-max',
    resolution: '720p',
    labels: 'off',
    passes: { clean: true, depth: false, normal: false }
  })
  expect(r.ok, r.error).toBe(true)
  const pkg = r.data!.packagePath
  const mp4Name = readdirSync(pkg).find((f) => f.endsWith('_reference.mp4') || f.endsWith('.mp4'))
  expect(mp4Name, `No .mp4 found in ${pkg} (contents: ${readdirSync(pkg).join(', ')})`).toBeTruthy()
  const cleanMp4 = join(pkg, mp4Name!)
  const dst = join(outDir, filename)
  copyFileSync(cleanMp4, dst)
  return dst
}

async function clearScene(): Promise<void> {
  const st = await rpc<{ scene: { entities: { id: string }[]; fights?: { id: string }[] } }>('get_state')
  for (const f of st.data?.scene.fights ?? []) await rpc('delete_fight', { fightId: f.id })
  const st2 = await rpc<{ scene: { entities: { id: string }[] } }>('get_state')
  for (const e of st2.data?.scene.entities ?? []) await rpc('delete_entity', { entityId: e.id })
  await rpc('clear_camera_marks')
}

test.describe.configure({ mode: 'serial' })
test.skip(!ENABLED, 'set CAST_PROOF_CFG to run cast proof')

test.beforeAll(async () => {
  cfg = JSON.parse(readFileSync(CFG_PATH, 'utf-8')) as ProofCfg
  mkdirSync(cfg.outDir, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-cast-clip-'))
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
  symlinkSync(join(LIBRARY, 'clips'), join(mixDir, 'clips'), process.platform === 'win32' ? 'junction' : 'dir')

  const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8')) as {
    version: number
    characters: Record<string, unknown>[]
    clips: Record<string, unknown>[]
    props?: Record<string, unknown>[]
  }

  const addChar = (c: CharCfg) => {
    const fn = `${c.key}.glb`
    copyFileSync(resolve(c.file), join(charsDir, fn))
    manifest.characters = manifest.characters.filter((x) => x.key !== c.key)
    manifest.characters.push({
      key: c.key,
      name: c.name,
      body: c.body,
      file: `characters/${fn}`,
      height: c.height,
      ...(c.textured !== undefined ? { textured: c.textured } : {})
    })
  }
  addChar(cfg.newChar)
  if (cfg.refChar && existsSync(cfg.refChar.file)) addChar(cfg.refChar)

  manifest.props = manifest.props ?? []
  for (const p of cfg.props ?? []) {
    if (!existsSync(p.file)) throw new Error(`Missing prop file: ${p.file}`)
    const fn = basename(p.file)
    copyFileSync(resolve(p.file), join(propsDir, fn))
    manifest.props = manifest.props.filter((x) => x.key !== p.key)
    manifest.props.push({
      key: p.key,
      name: p.name,
      file: `props/${fn}`,
      kind: p.kind,
      hand: p.hand,
      grip: p.grip,
      tip: p.tip,
      ...(p.support ? { support: p.support } : {}),
      ...(p.height ? { height: p.height } : {}),
      ...(p.radius ? { radius: p.radius } : {}),
      ...(p.mass ? { mass: p.mass } : {})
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
    if (m.text().startsWith('[mocap]') || m.type() === 'error') logs.push(m.text())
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

test('Render side-by-side stills and moving 720p MP4 clip', async () => {
  test.setTimeout(420_000)

  const hasRef = !!cfg.refChar && existsSync(cfg.refChar.file)
  const expectedChars = 2 + 1 + (hasRef ? 1 : 0)
  await expect
    .poll(
      () => {
        const text = logs.join('\n')
        const m = text.match(/\[mocap\] library: (\d+) characters, (\d+) clips, (\d+) sampled/)
        return !!m && Number(m[1]) >= expectedChars && m[2] === m[3]
      },
      { timeout: 200_000 }
    )
    .toBe(true)

  const newAsset = `person.mocap.${cfg.newChar.key}`
  const refAsset = hasRef ? `person.mocap.${cfg.refChar!.key}` : cfg.newChar.body === 'female' ? 'person.mocapFemale' : 'person.mocapMale'
  const h = cfg.newChar.height
  const hMax = Math.max(h, hasRef ? cfg.refChar!.height : h)
  const outDir = cfg.outDir

  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 32, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  // 1) Side-by-side close-up (LEFT = ref/current, RIGHT = new 3D)
  await clearScene()
  const refId = (await rpc<{ entityId: string }>('add_entity', { assetId: refAsset, x: -0.36, z: 0, rotationDeg: 180 })).data!.entityId
  const newId = (await rpc<{ entityId: string }>('add_entity', { assetId: newAsset, x: 0.36, z: 0, rotationDeg: 180 })).data!.entityId
  await rpc('add_camera_mark', { x: 0, y: h * 0.87, z: h * 1.05, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 52 })
  await saveFrame(outDir, '01-side-by-side-closeup.png', 0)

  // Tight solo close-up on new 3D face (shows full head + neck cleanly for both child and adult proportions)
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0.36, y: h * 0.85, z: h * 1.05, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 62 })
  await saveFrame(outDir, '01b-new-closeup.png', 0)

  // Full front bare-handed
  await rpc('move_entity', { entityId: refId, x: -0.58, z: 0, rotationDeg: 180 })
  await rpc('move_entity', { entityId: newId, x: 0.58, z: 0, rotationDeg: 180 })
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0, y: hMax * 0.52, z: hMax * 2.55, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 36 })
  await saveFrame(outDir, '02-side-by-side-front.png', 0)

  // Full back bare-handed
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0, y: hMax * 0.52, z: -hMax * 2.55, panDeg: 180, tiltDeg: -1, time: 0, focalLength: 36 })
  await saveFrame(outDir, '03-side-by-side-back.png', 0)

  // Raised arms armpit verification on new 3D
  await rpc('apply_motion', { entityIds: [newId], presetId: 'cheer-jump' })
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0.58, y: h * 0.78, z: h * 1.15, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 50 })
  await saveFrame(outDir, '04-armpit-raise.png', 0.65)

  // Full front WITH held props (clean re-spawn so standing neutral)
  await clearScene()
  const refP = (await rpc<{ entityId: string }>('add_entity', { assetId: refAsset, x: -0.62, z: 0, rotationDeg: 180 })).data!.entityId
  const newP = (await rpc<{ entityId: string }>('add_entity', { assetId: newAsset, x: 0.62, z: 0, rotationDeg: 180 })).data!.entityId
  for (const hp of cfg.holdOnRef ?? []) {
    expect((await rpc('hold_weapon', { entityId: refP, assetId: `prop.custom.${hp.propKey}`, hand: hp.hand })).ok).toBe(true)
  }
  for (const hp of cfg.holdOnNew ?? []) {
    expect((await rpc('hold_weapon', { entityId: newP, assetId: `prop.custom.${hp.propKey}`, hand: hp.hand })).ok).toBe(true)
  }
  await rpc('add_camera_mark', { x: 0, y: hMax * 0.52, z: hMax * 2.65, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 35 })
  await saveFrame(outDir, '02b-side-by-side-front-props.png', 0)

  // 2) MOVING CLIP A: 4s Walk with props held
  await clearScene()
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)
  const yawSide = cfg.cameraYawSign ?? 1 // +1 camera on +X (shows right arm/hand), -1 camera on -X (shows left arm/shield!)
  const wNew = (await rpc<{ entityId: string }>('add_entity', { assetId: newAsset, x: 0, z: 2.0, rotationDeg: 0 })).data!.entityId
  for (const hp of cfg.holdOnNew ?? []) {
    expect((await rpc('hold_weapon', { entityId: wNew, assetId: `prop.custom.${hp.propKey}`, hand: hp.hand })).ok).toBe(true)
  }
  expect((await rpc('add_actor_mark', { entityId: wNew, x: 0, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
  expect((await rpc('add_actor_mark', { entityId: wNew, x: 0, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)

  if (cfg.walkWithRef) {
    const refX = -yawSide * 1.05
    const wRef = (await rpc<{ entityId: string }>('add_entity', { assetId: refAsset, x: refX, z: 2.0, rotationDeg: 0 })).data!.entityId
    for (const hp of cfg.holdOnRef ?? []) {
      expect((await rpc('hold_weapon', { entityId: wRef, assetId: `prop.custom.${hp.propKey}`, hand: hp.hand })).ok).toBe(true)
    }
    expect((await rpc('add_actor_mark', { entityId: wRef, x: refX, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
    expect((await rpc('add_actor_mark', { entityId: wRef, x: refX, z: -2.0, time: 3.6, gait: 'walk' })).ok).toBe(true)
  }

  // Smooth tracking 3/4 camera on the prop hand's side (keeps full head-to-boots centered from z=+2 -> z=-2!)
  const camDistX = Math.max(2.7, hMax * 1.75)
  const camX = yawSide * camDistX
  const zLead = camDistX * Math.tan((38 * Math.PI) / 180)
  const camZ0 = 2.0 - zLead
  const camZ1 = -2.0 - zLead
  const panDeg = yawSide > 0 ? 128 : -128
  await rpc('add_camera_mark', { x: camX, y: hMax * 0.54, z: camZ0, panDeg, tiltDeg: -2, time: 0, focalLength: 35 })
  await rpc('add_camera_mark', { x: camX, y: hMax * 0.54, z: camZ1, panDeg, tiltDeg: -2, time: 3.6, focalLength: 35 })

  const walkClip = await exportCleanMp4(outDir, 'walk-clip.mp4')
  const walkSampleTimes = [0.4, 1.0, 1.6, 2.2, 2.8, 3.3]
  for (let i = 0; i < walkSampleTimes.length; i++) {
    await saveFrame(outDir, `walk_${String(i).padStart(2, '0')}.png`, walkSampleTimes[i]!)
  }

  // 3) MOVING CLIP B (for fights / shield blocks / sword moves): real Blockout Fight Director clip!
  let actionClip: string | null = null
  let fightReport: unknown = null
  if (cfg.fightScript) {
    await clearScene()
    expect((await rpc('set_shot', { duration: 5, aspect: '16:9' })).ok).toBe(true)
    const opp = cfg.newChar.body === 'female' ? 'person.mocapFemale' : 'person.mocapMale'
    const fight = await rpc<{ fightId: string; report: { beats: { impactTimes: number[]; contactErrorM: number[] }[] } }>('stage_fight', {
      assets: [newAsset, opp],
      weapons: cfg.fightWeapons ?? [null, null],
      script: cfg.fightScript,
      coverage: 'master',
      x: 0,
      z: 0
    })
    expect(fight.ok, fight.error).toBe(true)
    fightReport = fight.data!.report
    actionClip = await exportCleanMp4(outDir, 'action-clip.mp4')
    const actTimes = [0.5, 1.2, 1.8, 2.5, 3.2, 4.0]
    for (let i = 0; i < actTimes.length; i++) {
      await saveFrame(outDir, `action_${String(i).padStart(2, '0')}.png`, actTimes[i]!)
    }
  }

  // Stitch walk-clip.mp4 (+ action-clip.mp4 if present) into single move-clip.mp4
  const finalMp4 = join(outDir, 'move-clip.mp4')
  if (actionClip) {
    const listFile = join(workDir, 'concat.txt')
    writeFileSync(listFile, `file '${walkClip.replace(/'/g, "'\\''")}'\nfile '${actionClip.replace(/'/g, "'\\''")}'\n`)
    execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', finalMp4], { stdio: 'inherit' })
  } else {
    copyFileSync(walkClip, finalMp4)
  }

  writeFileSync(
    join(outDir, 'proof_report.json'),
    JSON.stringify({ charKey: cfg.newChar.key, height: h, fightReport, logs }, null, 2)
  )
})
