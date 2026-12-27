#!/usr/bin/env node
/**
 * Live Blockout Electron comparison proof:
 *   Current procedural Rock (rock.glb) vs New Image-to-3D Rock (rock_mixamo.glb)
 *   with standalone kite shield (rock-kite-shield.glb -> prop.custom.rock_kite).
 *
 * Env vars:
 *   ROCK_3D_MODEL      required: path to new image-to-3D rock_mixamo.glb
 *   ROCK_CURRENT_MODEL required: path to current procedural rock.glb
 *   ROCK_SHIELD_GLB    required: path to standalone rock-kite-shield.glb
 *   ROCK_SHIELD_META   optional: report.json containing shield_prop_meta
 *   ROCK_COMPARE_OUT   required: output directory for PNGs & compare-report.json
 *   BLOCKOUT_MOCAP_SRC optional: path to mixamo library (default vm-art/mocap/mixamo)
 */

import { _electron as electron } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const MODEL_3D = resolve(process.env.ROCK_3D_MODEL || '')
const MODEL_CUR = resolve(process.env.ROCK_CURRENT_MODEL || '')
const SHIELD_GLB = resolve(process.env.ROCK_SHIELD_GLB || '')
const SHIELD_META = process.env.ROCK_SHIELD_META ? resolve(process.env.ROCK_SHIELD_META) : ''
const OUT_DIR = resolve(process.env.ROCK_COMPARE_OUT || '')
const LIBRARY = resolve(process.env.BLOCKOUT_MOCAP_SRC || 'vm-art/mocap/mixamo')

for (const [k, p] of [['ROCK_3D_MODEL', MODEL_3D], ['ROCK_CURRENT_MODEL', MODEL_CUR], ['ROCK_SHIELD_GLB', SHIELD_GLB]]) {
  if (!existsSync(p)) throw new Error(`Missing ${k}: ${p}`)
}
if (!existsSync(join(LIBRARY, 'manifest.json'))) throw new Error(`Missing Mixamo library: ${LIBRARY}`)

const shMeta = SHIELD_META && existsSync(SHIELD_META)
  ? JSON.parse(readFileSync(SHIELD_META, 'utf-8')).shield_prop_meta
  : { grip: [0, 0.94, 0.068], tip: [0, 1.0, -0.062], height: 1.6, radius: 0.315 }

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
  const workDir = mkdtempSync(join(tmpdir(), 'blockout-rock3d-cmp-'))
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

    copyFileSync(MODEL_CUR, join(charsDir, 'rock_cur.glb'))
    copyFileSync(MODEL_3D, join(charsDir, 'rock_3d.glb'))
    copyFileSync(SHIELD_GLB, join(propsDir, 'rock-kite-shield.glb'))

    const manifest = JSON.parse(readFileSync(join(LIBRARY, 'manifest.json'), 'utf-8'))
    manifest.characters = (manifest.characters || []).filter((c) => c.key !== 'rock_cur' && c.key !== 'rock_3d')
    manifest.characters.push(
      {
        key: 'rock_cur',
        name: 'Rock (Current Blender)',
        body: 'male',
        file: 'characters/rock_cur.glb',
        height: 2.0
      },
      {
        key: 'rock_3d',
        name: 'Rock (Image-to-3D)',
        body: 'male',
        file: 'characters/rock_3d.glb',
        height: 2.0,
        textured: true
      }
    )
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

    console.log('[cmp] launching Electron...', { configDir, mcpPort })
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

    async function saveFrame(filename, t) {
      const s = await rpc('set_time', { t })
      if (!s.ok) throw new Error(`set_time(${t}): ${s.error}`)
      const r = await rpc('export_frame', { resolution: '720p', labels: false })
      if (!r.ok) throw new Error(`export_frame(${filename}): ${r.error}`)
      copyFileSync(r.data.path, join(OUT_DIR, filename))
      console.log('[cmp] wrote', filename)
    }

    async function clearScene() {
      const st = await rpc('get_state')
      for (const f of st.data?.scene?.fights ?? []) await rpc('delete_fight', { fightId: f.id })
      const st2 = await rpc('get_state')
      for (const e of st2.data?.scene?.entities ?? []) await rpc('delete_entity', { entityId: e.id })
      await rpc('clear_camera_marks')
    }

    await waitUntil(
      () => logs.some((l) => /\[mocap\] library: 4 characters, \d+ clips, \d+ sampled/.test(l)),
      240_000,
      'mocap library load'
    )

    await rpc('set_lighting', { preset: 'middaySky', sunAzimuthDeg: 35, sunElevationDeg: 45 })
    await rpc('set_shot', { duration: 4, aspect: '16:9' })

    // 1. Side-by-side CLOSE-UP & FULL-BODY BARE (LEFT = Current Blender, RIGHT = New Image-to-3D)
    await clearScene()
    const cur1 = (await rpc('add_entity', { assetId: 'person.mocap.rock_cur', x: -0.45, z: 0, rotationDeg: 180 })).data.entityId
    const r3d1 = (await rpc('add_entity', { assetId: 'person.mocap.rock_3d', x: 0.45, z: 0, rotationDeg: 180 })).data.entityId

    // Face & upper-torso close-up side-by-side
    await rpc('add_camera_mark', { x: 0, y: 1.72, z: 1.95, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 50 })
    await saveFrame('01-compare-closeup.png', 0)

    // Solo Image-to-3D head close-up
    await rpc('clear_camera_marks')
    await rpc('add_camera_mark', { x: 0.45, y: 1.76, z: 1.28, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 75 })
    await saveFrame('01b-rock3d-closeup.png', 0)

    // Full-body front bare-handed side-by-side
    await rpc('clear_camera_marks')
    await rpc('add_camera_mark', { x: 0, y: 1.04, z: 4.9, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 36 })
    await saveFrame('02-compare-front-bare.png', 0)

    // Full-body back bare-handed side-by-side
    await rpc('clear_camera_marks')
    await rpc('add_camera_mark', { x: 0, y: 1.04, z: -4.9, panDeg: 180, tiltDeg: -1, time: 0, focalLength: 36 })
    await saveFrame('03-compare-back.png', 0)

    // Full-body front WITH standalone kite shield held in Left hand by both!
    await rpc('hold_weapon', { entityId: cur1, assetId: 'prop.custom.rock_kite', hand: 'L' })
    await rpc('hold_weapon', { entityId: r3d1, assetId: 'prop.custom.rock_kite', hand: 'L' })
    await rpc('clear_camera_marks')
    await rpc('add_camera_mark', { x: 0, y: 1.04, z: 5.1, panDeg: 0, tiltDeg: -1, time: 0, focalLength: 35 })
    await saveFrame('02b-compare-front-shield.png', 0)

    // 2. Side-by-side SYNCHRONIZED WALK WITH STANDALONE SHIELD (LEFT = Current, RIGHT = Image-to-3D)
    await clearScene()
    await rpc('set_shot', { duration: 4, aspect: '16:9' })
    const wCur = (await rpc('add_entity', { assetId: 'person.mocap.rock_cur', x: -0.75, z: 2.0, rotationDeg: 0 })).data.entityId
    const w3d = (await rpc('add_entity', { assetId: 'person.mocap.rock_3d', x: 0.75, z: 2.0, rotationDeg: 0 })).data.entityId
    await rpc('hold_weapon', { entityId: wCur, assetId: 'prop.custom.rock_kite', hand: 'L' })
    await rpc('hold_weapon', { entityId: w3d, assetId: 'prop.custom.rock_kite', hand: 'L' })
    for (const [id, x] of [[wCur, -0.75], [w3d, 0.75]]) {
      await rpc('add_actor_mark', { entityId: id, x, z: 2.0, time: 0, gait: 'walk' })
      await rpc('add_actor_mark', { entityId: id, x, z: -2.0, time: 3.5, gait: 'walk' })
    }
    await rpc('add_camera_mark', { x: 4.55, y: 1.25, z: -3.55, panDeg: 132, tiltDeg: -2, time: 0, focalLength: 32 })
    const walkTimes = [1.0, 1.35, 1.75, 2.1]
    for (let i = 0; i < walkTimes.length; i++) {
      await saveFrame(`04-compare-walk-${String(i + 1).padStart(2, '0')}.png`, walkTimes[i])
    }

    // 3. Far-away wide shot (~22m, elevated like Scene 5 arena sweep: Current | Image-to-3D | Grey Y-Bot)
    await clearScene()
    await rpc('set_shot', { duration: 4, aspect: '16:9' })
    const fCur = (await rpc('add_entity', { assetId: 'person.mocap.rock_cur', x: -1.6, z: 0, rotationDeg: 180 })).data.entityId
    const f3d = (await rpc('add_entity', { assetId: 'person.mocap.rock_3d', x: 0.0, z: 0, rotationDeg: 180 })).data.entityId
    await rpc('add_entity', { assetId: 'person.mocapMale', x: 1.6, z: 0, rotationDeg: 180 })
    await rpc('hold_weapon', { entityId: fCur, assetId: 'prop.custom.rock_kite', hand: 'L' })
    await rpc('hold_weapon', { entityId: f3d, assetId: 'prop.custom.rock_kite', hand: 'L' })
    await rpc('add_camera_mark', { x: 0, y: 5.5, z: 22.0, panDeg: 0, tiltDeg: -12, time: 0, focalLength: 24 })
    await saveFrame('07-compare-far.png', 0)

    // 4. Fight Director: Rock Image-to-3D + standalone kite shield blocking punch & sword
    await clearScene()
    await rpc('set_shot', { duration: 6, aspect: '16:9' })
    const fight1 = await rpc('stage_fight', {
      assets: ['person.mocap.rock_3d', 'person.mocapMale'],
      weapons: ['prop.custom.rock_kite', null],
      script: 'B cross to body -> block',
      coverage: 'master',
      x: 0,
      z: 0
    })
    if (!fight1.ok) throw new Error(`stage_fight (cross) failed: ${fight1.error}`)
    const impact1 = fight1.data.report.beats[0]?.impactTimes?.[0] ?? 1.0
    await saveFrame('05-rock3d-punch-block.png', impact1)

    await clearScene()
    await rpc('set_shot', { duration: 6, aspect: '16:9' })
    const fight2 = await rpc('stage_fight', {
      assets: ['person.mocap.rock_3d', 'person.mocapMale'],
      weapons: ['prop.custom.rock_kite', 'prop.sword'],
      script: 'B sword slash to body -> block',
      coverage: 'master',
      x: 0,
      z: 0
    })
    if (!fight2.ok) throw new Error(`stage_fight (sword) failed: ${fight2.error}`)
    const impact2 = fight2.data.report.beats[0]?.impactTimes?.[0] ?? 1.0
    await saveFrame('06-rock3d-sword-block.png', impact2)

    // Depth pass sanity check
    const depthPx = await page.evaluate(
      (t) => window.__blockout.renderRawForTest(t, 320, 180, false, 'depth'),
      impact2
    )
    let depthNonZeroPx = 0
    for (let i = 0; i < depthPx.length; i += 4) if (depthPx[i] > 10) depthNonZeroPx++

    writeFileSync(
      join(OUT_DIR, 'compare-report.json'),
      JSON.stringify(
        {
          mocapLogs: logs,
          walkTimes,
          fightPunchBlock: { impactT: impact1, beats: fight1.data.report.beats, warnings: fight1.data.report.warnings },
          fightSwordBlock: { impactT: impact2, beats: fight2.data.report.beats, warnings: fight2.data.report.warnings },
          depthNonZeroPx
        },
        null,
        2
      )
    )
    console.log('[cmp] ALL comparison renders complete, depthNonZeroPx=', depthNonZeroPx)
  } finally {
    if (app) await app.close().catch(() => {})
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((e) => {
  console.error('[cmp] FAILED:', e)
  process.exit(1)
})
