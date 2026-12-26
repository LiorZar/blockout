/**
 * Blockout animation & line-up check for the TLP cast mannequins + custom held props
 * (runs on a Colab/fleet GPU/macOS seat when BLOCKOUT_CAST_DIR and BLOCKOUT_CAST_OUT are set;
 * skipped in ordinary test runs).
 *
 * Loads all 7 human cast GLBs (approved 3D Agatha + Akila [sheathed & empty-scabbard] +
 * bare-handed Rock, Leaf, Practice Soldiers 1–3) plus their 4 standalone custom held-prop
 * GLBs (`prop.custom.akila_sword`, `prop.custom.leaf_buckler`, `prop.custom.rock_kite`,
 * `prop.custom.wooden_sword`), then renders:
 *   - 00-lineup.png: all 7 standing together at true height with their real held props
 *   - 01-lineup-far.png: elevated 22m wide shot of the line-up
 *   - <id>-walk.png: Mixamo walk gait with real held prop attached (sheathed for Akila)
 *   - <id>-fight.png: Fight Director beat with real custom held prop (never stock sword)
 *   - report.json: per-character load status, custom props, fight contact errors, warnings
 */

import { _electron as electron, test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import net from 'net'
import { resolveConfigPath } from '../../src/shared/config-paths'

const CAST_DIR = process.env.BLOCKOUT_CAST_DIR || ''
const OUT_DIR = process.env.BLOCKOUT_CAST_OUT || ''
const LIBRARY = process.env.BLOCKOUT_MOCAP_SRC || resolveConfigPath('mixamo')
const ENABLED = !!CAST_DIR && existsSync(CAST_DIR) && !!OUT_DIR && existsSync(join(LIBRARY, 'manifest.json'))

interface CastSpec {
  id: string
  file: string
  key: string
  name: string
  body: 'male' | 'female'
  height: number
  textured?: boolean
  /** Custom held prop attached in standing line-up & walk checks. */
  holdProp?: { assetId: string; hand: 'L' | 'R' }
  /** Also capture a dedicated close-up standing frame (<id>-stand.png). */
  checkStand?: boolean
  /** Run individual walk + fight checks (Agatha was already checked & approved separately; still in line-up). */
  checkMotion: boolean
  /** Optional alternate character assetId used for the fight (e.g. Akila empty-scabbard variant). */
  fightAssetId?: string
  /** Fight Director script (A = character, B = grey Mixamo male mannequin). */
  fightScript?: string
  /** Custom Blockout held weapons [A, B] for stage_fight. */
  fightWeapons?: [string | null, string | null]
  /** Which beat index to photograph (default 0). */
  beatIndex?: number
  /** Which impact index within that beat (default 0). */
  impactIndex?: number
}

interface ExtraCharSpec {
  file: string
  key: string
  name: string
  body: 'male' | 'female'
  height: number
  textured?: boolean
}

interface PropSpec {
  file: string
  key: string
  name: string
  kind: 'sword' | 'staff' | 'club' | 'knife' | 'axe' | 'shield' | 'kiteShield' | 'buckler'
  hand: 'L' | 'R'
  grip: [number, number, number]
  tip: [number, number, number]
  height: number
  radius?: number
  mass: number
}

const CAST: CastSpec[] = [
  {
    id: 'leaf',
    file: 'leaf.glb',
    key: 'leaf',
    name: 'Leaf',
    body: 'male',
    height: 1.65,
    holdProp: { assetId: 'prop.custom.leaf_buckler', hand: 'R' },
    checkStand: true,
    checkMotion: true,
    fightScript: 'B cross to body -> block',
    fightWeapons: ['prop.custom.leaf_buckler', null]
  },
  {
    id: 'akila',
    file: 'akila.glb',
    key: 'akila',
    name: 'Akila',
    body: 'male',
    height: 1.70,
    checkMotion: true,
    fightAssetId: 'person.mocap.akila_empty',
    fightScript: 'A sword slash to body -> block',
    fightWeapons: ['prop.custom.akila_sword', null]
  },
  {
    id: 'agatha',
    file: 'agatha_mixamo.glb',
    key: 'agatha',
    name: 'Agatha',
    body: 'female',
    height: 1.75,
    textured: true,
    checkMotion: false
  },
  {
    id: 'rock',
    file: 'rock.glb',
    key: 'rock',
    name: 'Rock',
    body: 'male',
    height: 2.00,
    holdProp: { assetId: 'prop.custom.rock_kite', hand: 'L' },
    checkStand: true,
    checkMotion: true,
    fightScript: 'B cross to body -> block',
    fightWeapons: ['prop.custom.rock_kite', null]
  },
  {
    id: 'practice-soldier-1',
    file: 'practice-soldier-1.glb',
    key: 'soldier1',
    name: 'Soldier 1',
    body: 'male',
    height: 1.75,
    holdProp: { assetId: 'prop.custom.wooden_sword', hand: 'R' },
    checkMotion: true,
    fightScript: 'A sword slash to body -> block',
    fightWeapons: ['prop.custom.wooden_sword', null]
  },
  {
    id: 'practice-soldier-2',
    file: 'practice-soldier-2.glb',
    key: 'soldier2',
    name: 'Soldier 2',
    body: 'male',
    height: 1.82,
    holdProp: { assetId: 'prop.custom.wooden_sword', hand: 'R' },
    checkMotion: true,
    fightScript: 'A sword slash to body -> block',
    fightWeapons: ['prop.custom.wooden_sword', null]
  },
  {
    id: 'practice-soldier-3',
    file: 'practice-soldier-3.glb',
    key: 'soldier3',
    name: 'Soldier 3',
    body: 'male',
    height: 1.83,
    holdProp: { assetId: 'prop.custom.wooden_sword', hand: 'R' },
    checkMotion: true,
    fightScript: 'A sword slash to body -> block',
    fightWeapons: ['prop.custom.wooden_sword', null]
  }
]

const EXTRA_CHARACTERS: ExtraCharSpec[] = [
  {
    file: 'akila-empty-scabbard.glb',
    key: 'akila_empty',
    name: 'Akila (empty scabbard)',
    body: 'male',
    height: 1.70
  }
]

const PROPS: PropSpec[] = [
  {
    file: 'akila-sword.glb',
    key: 'akila_sword',
    name: "Akila's Sword",
    kind: 'sword',
    hand: 'R',
    grip: [0, 0.148, 0],
    tip: [0, 1.06, 0],
    height: 1.06,
    mass: 1.3
  },
  {
    file: 'leaf-buckler.glb',
    key: 'leaf_buckler',
    name: "Leaf's Buckler",
    kind: 'buckler',
    hand: 'R',
    grip: [0, 0.212, 0.056],
    tip: [0, 0.212, -0.0475],
    height: 0.424,
    radius: 0.212,
    mass: 1.5
  },
  {
    file: 'rock-kite-shield.glb',
    key: 'rock_kite',
    name: "Rock's Kite Shield",
    kind: 'kiteShield',
    hand: 'L',
    grip: [0, 0.94, 0.068],
    tip: [0, 1.0, -0.062],
    height: 1.6,
    radius: 0.315,
    mass: 4.5
  },
  {
    file: 'wooden-sword.glb',
    key: 'wooden_sword',
    name: 'Wooden Practice Sword',
    kind: 'sword',
    hand: 'R',
    grip: [0, 0.11, 0],
    tip: [0, 0.96, 0],
    height: 0.96,
    mass: 1.0
  }
]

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

test.describe.configure({ mode: 'serial' })
test.skip(!ENABLED, 'set BLOCKOUT_CAST_DIR and BLOCKOUT_CAST_OUT to run the cast check')

test.beforeAll(async () => {
  mkdirSync(OUT_DIR, { recursive: true })
  workDir = mkdtempSync(join(tmpdir(), 'blockout-cast-check-'))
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
  manifest.props = manifest.props ?? []

  for (const c of [...CAST, ...EXTRA_CHARACTERS]) {
    const src = resolve(join(CAST_DIR, c.file))
    if (!existsSync(src)) continue
    const rel = `characters/${c.key}.glb`
    copyFileSync(src, join(mixDir, rel))
    manifest.characters.push({
      key: c.key,
      name: c.name,
      body: c.body,
      file: rel,
      height: c.height,
      ...(c.textured ? { textured: true } : {})
    })
  }

  for (const p of PROPS) {
    const src = resolve(join(CAST_DIR, p.file))
    if (!existsSync(src)) continue
    const rel = `props/${p.file}`
    copyFileSync(src, join(mixDir, rel))
    manifest.props.push({
      key: p.key,
      name: p.name,
      file: rel,
      kind: p.kind,
      hand: p.hand,
      grip: p.grip,
      tip: p.tip,
      height: p.height,
      ...(p.radius !== undefined ? { radius: p.radius } : {}),
      mass: p.mass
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

test('Loads all 7 cast mannequins + 4 custom held props and renders line-up, far shot, walks, and fights', async () => {
  test.setTimeout(600_000)

  // Wait until mocap library finishes loading all characters, props & clips.
  await expect
    .poll(
      () => logs.some((l) => /\[mocap\] library: \d+ characters, \d+ clips, \d+ sampled/.test(l)),
      { timeout: 300_000 }
    )
    .toBe(true)

  const peopleRes = await rpc<{ id: string; name: string }[]>('list_assets', { category: 'people' })
  const listed = new Set((peopleRes.data ?? []).map((a) => a.id))
  const weaponsRes = await rpc<{ weapons: { assetId: string; name: string; kind: string }[] }>('list_weapons')
  const customWeapons = (weaponsRes.data?.weapons ?? []).filter((w) => w.assetId.startsWith('prop.custom.'))

  expect((await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })).ok).toBe(true)
  expect((await rpc('set_shot', { duration: 4, aspect: '16:9' })).ok).toBe(true)

  const report: Record<string, unknown> = {
    mocapLogs: logs,
    customWeapons,
    characters: {} as Record<string, unknown>
  }
  const charReport = report.characters as Record<string, Record<string, unknown>>

  // 1) Full 7-character standing line-up at true heights with real custom held props.
  const loadedCast = CAST.filter((c) => listed.has(`person.mocap.${c.key}`))
  const spacing = 1.15
  const startX = -((loadedCast.length - 1) * spacing) / 2
  for (let i = 0; i < loadedCast.length; i++) {
    const c = loadedCast[i]!
    const assetId = `person.mocap.${c.key}`
    const added = await rpc<{ entityId: string }>('add_entity', {
      assetId,
      x: startX + i * spacing,
      z: 0,
      rotationDeg: 180
    })
    let lineupHoldOk: boolean | undefined
    let lineupHoldError: string | undefined
    if (added.ok && added.data && c.holdProp) {
      const held = await rpc('hold_weapon', {
        entityId: added.data.entityId,
        assetId: c.holdProp.assetId,
        hand: c.holdProp.hand
      })
      lineupHoldOk = held.ok
      if (!held.ok) lineupHoldError = held.error
    }
    charReport[c.id] = {
      assetId,
      height: c.height,
      loaded: true,
      lineupOk: added.ok,
      ...(added.error ? { lineupError: added.error } : {}),
      ...(c.holdProp ? { lineupHoldProp: c.holdProp.assetId, lineupHoldOk, ...(lineupHoldError ? { lineupHoldError } : {}) } : {})
    }
  }
  for (const c of CAST) {
    if (!listed.has(`person.mocap.${c.key}`)) {
      const warn = logs.find((l) => l.includes(c.name) || l.includes(c.key))
      charReport[c.id] = {
        assetId: `person.mocap.${c.key}`,
        height: c.height,
        loaded: false,
        error: warn ?? 'Failed to load into mocap registry'
      }
    }
  }

  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0, y: 1.05, z: 9.2, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 27 })
  await saveCleanFrame('00-lineup.png', 0)

  // 2) Far-away elevated arena shot of the full line-up.
  await rpc('clear_camera_marks')
  await rpc('add_camera_mark', { x: 0, y: 5.5, z: 22.0, panDeg: 0, tiltDeg: -12, time: 0, focalLength: 24 })
  await saveCleanFrame('01-lineup-far.png', 0)

  // 3) Individual walk + fight checks for each non-Agatha cast member.
  for (const c of CAST) {
    if (!c.checkMotion) continue
    const assetId = `person.mocap.${c.key}`
    const rec = charReport[c.id]!
    if (!rec.loaded) continue

    // 3a-0) Dedicated close-up stand frame (for custom shield low-carry inspection).
    if (c.checkStand) {
      try {
        await clearScene()
        await rpc('set_shot', { duration: 4, aspect: '16:9' })
        const ent = (await rpc<{ entityId: string }>('add_entity', { assetId, x: 0, z: 0, rotationDeg: 0 })).data!.entityId
        if (c.holdProp) {
          const held = await rpc('hold_weapon', {
            entityId: ent,
            assetId: c.holdProp.assetId,
            hand: c.holdProp.hand
          })
          expect(held.ok, held.error).toBe(true)
        }
        const scaleDist = c.height >= 1.95 ? 1.35 : 1.08
        const camSide = c.holdProp?.hand === 'L' ? -1 : 1
        await rpc('add_camera_mark', {
          x: camSide * 2.7 * scaleDist,
          y: 1.02 * (c.height >= 1.95 ? 1.1 : 1.0),
          z: -3.7 * scaleDist,
          panDeg: camSide < 0 ? -143 : 143,
          tiltDeg: -3,
          time: 0,
          focalLength: 35
        })
        await saveCleanFrame(`${c.id}-stand.png`, 0)
        rec.standOk = true
      } catch (e) {
        rec.standOk = false
        rec.standError = e instanceof Error ? e.message : String(e)
      }
    }

    // 3a) Walk stride (front 3/4 view on the shield/weapon side, mid-stride) with custom held prop attached.
    try {
      await clearScene()
      await rpc('set_shot', { duration: 4, aspect: '16:9' })
      const ent = (await rpc<{ entityId: string }>('add_entity', { assetId, x: 0, z: 2.0, rotationDeg: 0 })).data!.entityId
      if (c.holdProp) {
        const held = await rpc('hold_weapon', {
          entityId: ent,
          assetId: c.holdProp.assetId,
          hand: c.holdProp.hand
        })
        expect(held.ok, held.error).toBe(true)
        rec.walkHoldProp = c.holdProp.assetId
      }
      expect((await rpc('add_actor_mark', { entityId: ent, x: 0, z: 2.0, time: 0, gait: 'walk' })).ok).toBe(true)
      expect((await rpc('add_actor_mark', { entityId: ent, x: 0, z: -2.0, time: 3.5, gait: 'walk' })).ok).toBe(true)
      const scaleDist = c.height >= 1.95 ? 1.35 : c.checkStand ? 1.08 : 1.0
      const camSide = c.holdProp?.hand === 'L' ? -1 : 1
      await rpc('add_camera_mark', {
        x: camSide * (c.checkStand ? 2.7 : 3.55) * scaleDist,
        y: 1.02 * (c.height >= 1.95 ? 1.1 : 1.0),
        z: 0.46 - (c.checkStand ? 3.7 : 3.55) * scaleDist,
        panDeg: camSide < 0 ? -143 : c.checkStand ? 143 : 135,
        tiltDeg: -3,
        time: 0,
        focalLength: 35
      })
      await saveCleanFrame(`${c.id}-walk.png`, 1.35)
      rec.walkOk = true
    } catch (e) {
      rec.walkOk = false
      rec.walkError = e instanceof Error ? e.message : String(e)
    }

    // 3b) Fight move with custom held weapon or shield (and empty scabbard for Akila).
    try {
      await clearScene()
      await rpc('set_shot', { duration: 6, aspect: '16:9' })
      const fighterA = c.fightAssetId && listed.has(c.fightAssetId) ? c.fightAssetId : assetId
      const fight = await rpc<{
        fightId: string
        report: {
          beats: { impactTimes: number[]; contactErrorM: number[]; plays?: string; warnings?: string[] }[]
          warnings?: string[]
        }
      }>('stage_fight', {
        assets: [fighterA, 'person.mocapMale'],
        script: c.fightScript ?? 'A jab cross to head -> block, hit',
        ...(c.fightWeapons ? { weapons: c.fightWeapons } : {}),
        coverage: 'master',
        x: 0,
        z: 0
      })
      if (!fight.ok || !fight.data) throw new Error(fight.error ?? 'stage_fight failed')
      const beat = fight.data.report.beats[c.beatIndex ?? 0]
      const impactT = beat?.impactTimes?.[c.impactIndex ?? 0] ?? 1.2
      await saveCleanFrame(`${c.id}-fight.png`, impactT)
      rec.fightOk = true
      rec.fightAssetId = fighterA
      rec.fightScript = c.fightScript
      rec.fightWeapons = c.fightWeapons ?? null
      rec.fightPlays = beat?.plays ?? null
      rec.fightImpactT = impactT
      rec.fightContactErrorM = beat?.contactErrorM ?? []
      rec.fightWarnings = [...(beat?.warnings ?? []), ...(fight.data.report.warnings ?? [])]
    } catch (e) {
      rec.fightOk = false
      rec.fightError = e instanceof Error ? e.message : String(e)
    }
  }

  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2))
  expect(customWeapons.length).toBe(PROPS.length)
  expect(existsSync(join(OUT_DIR, '00-lineup.png'))).toBe(true)
})
