#!/usr/bin/env node
/**
 * Live Blockout Electron verification for bare-handed rock.glb + standalone
 * rock-kite-shield.glb (prop.custom.rock_kite).
 *
 * Runs inside the Blockout repo (after `npm run build`), using a temporary
 * BLOCKOUT_CONFIG_DIR that combines the Mixamo library (`vm-art/mocap/mixamo`)
 * with Rock's GLB + standalone kite shield prop GLB, renders:
 *   - blockout-rock-walk.png         (t=1.35s, front 3/4 walk holding shield)
 *   - blockout-rock-walk-2.png       (t=2.05s, opposite stride holding shield)
 *   - blockout-rock-block.png        (B cross to body -> block, master impact)
 *   - blockout-rock-block-close.png  (same block impact, close front-3/4 view)
 *   - blockout-rock-sword-block.png  (B sword slash to body -> block, impact)
 *   - blockout-check-report.json     (logs, weapon/fight solver reports)
 */

import { _electron as electron } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROCK_DIR = resolve(process.env.ROCK_OUT_DIR || join(process.env.COLAB_SEAT_DIR || '', 'content/rock-out'))
const OUT_DIR = resolve(process.env.ROCK_CHECK_OUT || join(process.env.COLAB_SEAT_DIR || '', 'content/rock-blockout-check'))
const LIBRARY = resolve(process.env.BLOCKOUT_MOCAP_SRC || 'vm-art/mocap/mixamo')

if (!existsSync(join(ROCK_DIR, 'rock.glb'))) throw new Error(`Missing ${join(ROCK_DIR, 'rock.glb')}`)
if (!existsSync(join(ROCK_DIR, 'rock-kite-shield.glb'))) throw new Error(`Missing ${join(ROCK_DIR, 'rock-kite-shield.glb')}`)
if (!existsSync(join(ROCK_DIR, 'report.json'))) throw new Error(`Missing ${join(ROCK_DIR, 'report.json')}`)
if (!existsSync(join(LIBRARY, 'manifest.json'))) throw new Error(`Missing ${join(LIBRARY, 'manifest.json')}`)

const buildReport = JSON.parse(readFileSync(join(ROCK_DIR, 'report.json'), 'utf-8'))
const shMeta = buildReport.shield_prop_meta
if (!shMeta?.grip || !shMeta?.tip) throw new Error('Missing shield_prop_meta in report.json')

async function freePort() {
  const srv = net.createServer()
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const p = srv.address().port
  await new Promise((r) => srv.close(r))
  return p
}

async function waitUntil(fn, timeoutMs, label) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(join(tmpdir(), 'blockout-rock-verify-'))
  let app = null
  const logs = []
  try {
    const configDir = join(workDir, 'config')
    const mixDir = join(configDir, 'mixamo')
    const charsDir = join(mixDir, 'characters')
    const propsDir = join(mixDir, 'props')
    mkdirSync(charsDir, { recursive: true })
    mkdirSync(propsDir, { recursive: true })

    for (const f of ['y-bot.fbx', 'x-bot.fbx']) {
      const src = join(LIBRARY, 'characters', f)
      if (existsSync(src)) symlinkSync(src, join(charsDir, f))
    }
    symlinkSync(join(LIBRARY, 'clips'), join(mixDir, 'clips'), process.platform === 'win32' ? 'junction' : 'dir')

    copyFileSync(join(ROCK_DIR, 'rock.glb'), join(charsDir, 'rock.glb'))
    copyFileSync(join(ROCK_DIR, 'rock-kite-shield.glb'), join(propsDir, 'rock-kite-shield.glb'))

    const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8'))
    manifest.characters = (manifest.characters || []).filter((c) => c.key !== 'rock')
    manifest.characters.push({
      key: 'rock',
      name: 'Rock',
      body: 'male',
      file: 'characters/rock.glb',
      height: 2.0
    })
    manifest.props = [
      {
        key: 'rock_kite',
        name: "Rock's Kite Shield",
        file: 'props/rock-kite-shield.glb',
        kind: 'kiteShield',
        hand: 'L',
        grip: shMeta.grip,
        tip: shMeta.tip,
        height: shMeta.height,
        radius: shMeta.radius,
        mass: 4.5
      }
    ]
    writeFileSync(join(mixDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

    const mcpPort = await freePort()
    const env = {
      ...process.env,
      BLOCKOUT_SMOKE_DIR: workDir,
      BLOCKOUT_CONFIG_DIR: configDir,
      BLOCKOUT_MCP_PORT: String(mcpPort)
    }
    delete env.ELECTRON_RUN_AS_NODE

    console.log('[verify] launching Electron...', { configDir, mcpPort })
    app = await electron.launch({ args: ['out/main/index.js'], env })
    const page = await app.firstWindow()
    page.on('console', (m) => {
      const txt = m.text()
      if (txt.startsWith('[mocap]') || m.type() === 'error') {
        logs.push(txt)
        console.log('[electron]', txt)
      }
    })
    await page.waitForLoadState('domcontentloaded')
    await page.getByRole('button', { name: 'New Project' }).click()
    await page.locator('.mode-switch').waitFor({ state: 'visible', timeout: 60_000 })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await waitUntil(() => existsSync(join(workDir, 'Smoke.blockout', 'project.json')), 20_000, 'project save')

    const discoveryFile = join(configDir, 'control.json')
    await waitUntil(() => existsSync(discoveryFile), 20_000, 'control.json')
    const { port, token } = JSON.parse(readFileSync(discoveryFile, 'utf-8'))

    async function rpc(action, params = {}) {
      const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, params })
      })
      if (res.status !== 200) throw new Error(`RPC ${action} HTTP ${res.status}`)
      return await res.json()
    }

    async function saveCleanFrame(filename, t) {
      const s = await rpc('set_time', { t })
      if (!s.ok) throw new Error(`set_time(${t}): ${s.error}`)
      const r = await rpc('export_frame', { resolution: '720p', labels: false })
      if (!r.ok) throw new Error(`export_frame(${filename}): ${r.error}`)
      copyFileSync(r.data.path, join(OUT_DIR, filename))
      console.log('[verify] wrote', filename)
    }

    async function clearScene() {
      const st = await rpc('get_state')
      for (const f of st.data?.scene?.fights ?? []) await rpc('delete_fight', { fightId: f.id })
      const st2 = await rpc('get_state')
      for (const e of st2.data?.scene?.entities ?? []) await rpc('delete_entity', { entityId: e.id })
      await rpc('clear_camera_marks')
    }

    await waitUntil(
      () => logs.some((l) => /\[mocap\] library: \d+ characters, \d+ clips, \d+ sampled/.test(l)),
      240_000,
      'mocap library load'
    )

    const people = await rpc('list_assets', { category: 'people' })
    const weapons = await rpc('list_weapons')
    const hasRock = (people.data || []).some((a) => a.id === 'person.mocap.rock')
    const hasShield = (weapons.data?.weapons || []).some((w) => w.assetId === 'prop.custom.rock_kite')
    if (!hasRock) throw new Error('person.mocap.rock not registered')
    if (!hasShield) throw new Error('prop.custom.rock_kite not registered')

    await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })

    // 1. Walk with standalone kite shield held in Left hand
    await clearScene()
    await rpc('set_shot', { duration: 4, aspect: '16:9' })
    const rockEnt = (await rpc('add_entity', { assetId: 'person.mocap.rock', x: 0, z: 2.0, rotationDeg: 0 })).data.entityId
    const holdRes = await rpc('hold_weapon', { entityId: rockEnt, assetId: 'prop.custom.rock_kite', hand: 'L' })
    if (!holdRes.ok) throw new Error(`hold_weapon failed: ${holdRes.error}`)
    const m0 = await rpc('add_actor_mark', { entityId: rockEnt, x: 0, z: 2.0, time: 0, gait: 'walk' })
    const m1 = await rpc('add_actor_mark', { entityId: rockEnt, x: 0, z: -2.0, time: 3.5, gait: 'walk' })
    if (!m0.ok || !m1.ok) throw new Error('add_actor_mark failed')

    const scaleDist = 1.15
    await rpc('add_camera_mark', {
      x: 3.55 * scaleDist,
      y: 1.12 * scaleDist,
      z: 0.46 - 3.55 * scaleDist,
      panDeg: 135,
      tiltDeg: -2,
      time: 0,
      focalLength: 35
    })
    await saveCleanFrame('blockout-rock-walk.png', 1.35)
    await saveCleanFrame('blockout-rock-walk-2.png', 2.05)

    // 2. Fight Director: B cross to body -> block (Rock holds prop.custom.rock_kite)
    await clearScene()
    await rpc('set_shot', { duration: 6, aspect: '16:9' })
    const fight1 = await rpc('stage_fight', {
      assets: ['person.mocap.rock', 'person.mocapMale'],
      weapons: ['prop.custom.rock_kite', null],
      script: 'B cross to body -> block',
      coverage: 'master',
      x: 0,
      z: 0
    })
    if (!fight1.ok) throw new Error(`stage_fight (cross) failed: ${fight1.error}`)
    const impact1 = fight1.data.report.beats[0]?.impactTimes?.[0] ?? 1.0
    await saveCleanFrame('blockout-rock-block.png', impact1)

    // Close front-3/4 view on Rock blocking at impact1
    await rpc('clear_camera_marks')
    await rpc('add_camera_mark', { x: 1.8, y: 1.25, z: 3.1, panDeg: 28, tiltDeg: -4, time: 0, focalLength: 42 })
    await saveCleanFrame('blockout-rock-block-close.png', impact1)

    // 3. Fight Director: B sword slash to body -> block (Rock holds kite shield vs sword)
    await clearScene()
    await rpc('set_shot', { duration: 6, aspect: '16:9' })
    const fight2 = await rpc('stage_fight', {
      assets: ['person.mocap.rock', 'person.mocapMale'],
      weapons: ['prop.custom.rock_kite', 'prop.sword'],
      script: 'B sword slash to body -> block',
      coverage: 'master',
      x: 0,
      z: 0
    })
    if (!fight2.ok) throw new Error(`stage_fight (sword) failed: ${fight2.error}`)
    const impact2 = fight2.data.report.beats[0]?.impactTimes?.[0] ?? 1.0
    await saveCleanFrame('blockout-rock-sword-block.png', impact2)

    const outReport = {
      shieldPropMeta: shMeta,
      mocapLogs: logs,
      walkHold: holdRes.data,
      fightCrossBlock: {
        impactT: impact1,
        beats: fight1.data.report.beats,
        warnings: fight1.data.report.warnings
      },
      fightSwordBlock: {
        impactT: impact2,
        beats: fight2.data.report.beats,
        warnings: fight2.data.report.warnings
      }
    }
    writeFileSync(join(OUT_DIR, 'blockout-check-report.json'), JSON.stringify(outReport, null, 2))
    console.log('[verify] ALL Blockout walk & shield-block checks complete.')
  } finally {
    if (app) await app.close().catch(() => {})
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((e) => {
  console.error('[verify] FAILED:', e)
  process.exit(1)
})
