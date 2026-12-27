#!/usr/bin/env node
'use strict'
/**
 * Render clean stills and/or MP4 shot exports from any Blockout project with
 * custom Mixamo cast GLBs and custom held-prop GLBs overlaid into an isolated
 * BLOCKOUT_CONFIG_DIR.
 *
 * Works identically on Colab Linux (T4/L4), M6 macOS, and Windows (including
 * verifying a packaged Blockout.exe via --electron). Never mutates the source
 * project folder (copies project.json + symlinks assets/ into a temp folder).
 * On macOS (M6), set:
 *   BLOCKOUT_FFMPEG="$(command -v ffmpeg)" BLOCKOUT_FFPROBE="$(command -v ffprobe)" CFFIXED_USER_HOME="$HOME"
 *
 * Usage:
 *   node scripts/render-scene-with-cast.cjs \
 *     --project /path/to/Project.blockout \
 *     --mocap-src /path/to/mixamo \
 *     --cast-dir /path/to/cast-glbs \
 *     --out /path/to/out-dir \
 *     [--shots beat-1:s5-1:4.0,beat-3:s5-11:1.5] \
 *     [--videos beat-4:s5-wide:wide.mp4,beat-4:s5-side:side.mp4] \
 *     [--manifest scripts/cast-manifest.json] \
 *     [--resolution 720p] \
 *     [--profile minimax-h3-max] \
 *     [--labels off] \
 *     [--electron /path/to/Blockout.exe]
 */

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { _electron: electron } = require('@playwright/test')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (!k.startsWith('--')) continue
    const key = k.slice(2)
    const val = argv[i + 1]
    if (!val || val.startsWith('--')) out[key] = 'true'
    else {
      out[key] = val
      i++
    }
  }
  return out
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}

function linkDir(target, dest) {
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  fs.symlinkSync(path.resolve(target), dest, type)
}

function linkOrCopyFile(src, dest) {
  try {
    fs.symlinkSync(path.resolve(src), dest)
  } catch {
    fs.copyFileSync(src, dest)
  }
}

async function waitFor(fn, timeoutMs, label) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`)
}

async function rpc(port, token, action, params = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, params })
  })
  if (res.status !== 200) throw new Error(`RPC ${action} HTTP ${res.status}`)
  return await res.json()
}

function buildConfigDir(workDir, mocapSrc, castDir, castManifestPath) {
  const configDir = path.join(workDir, 'config')
  fs.mkdirSync(configDir, { recursive: true })
  if (!mocapSrc && !castDir) {
    return { configDir, manifest: { characters: [], clips: [], props: [] }, hasGlobalLibrary: false }
  }
  const mixDir = path.join(configDir, 'mixamo')
  const charsDir = path.join(mixDir, 'characters')
  const propsDir = path.join(mixDir, 'props')
  fs.mkdirSync(charsDir, { recursive: true })
  fs.mkdirSync(propsDir, { recursive: true })

  const baseManifest = mocapSrc
    ? JSON.parse(fs.readFileSync(path.join(mocapSrc, 'manifest.json'), 'utf8'))
    : { characters: [], clips: [], props: [] }
  const manifest = {
    ...baseManifest,
    characters: [...(baseManifest.characters || [])],
    clips: [...(baseManifest.clips || [])],
    props: [...(baseManifest.props || [])]
  }

  if (mocapSrc) {
    for (const c of manifest.characters) {
      const src = path.join(mocapSrc, c.file)
      const dst = path.join(mixDir, c.file)
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        linkOrCopyFile(src, dst)
      }
    }
    const srcClips = path.join(mocapSrc, 'clips')
    if (fs.existsSync(srcClips)) linkDir(srcClips, path.join(mixDir, 'clips'))

    for (const p of manifest.props) {
      const src = path.join(mocapSrc, p.file)
      const dst = path.join(mixDir, p.file)
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        linkOrCopyFile(src, dst)
      }
    }
  }

  if (castDir && fs.existsSync(castDir)) {
    const spec = JSON.parse(fs.readFileSync(castManifestPath, 'utf8'))
    const haveChar = new Set(manifest.characters.map((c) => c.key))
    for (const c of spec.characters || []) {
      const src = path.join(castDir, c.file)
      if (!fs.existsSync(src) || haveChar.has(c.key)) continue
      const rel = `characters/${c.file}`
      linkOrCopyFile(src, path.join(mixDir, rel))
      manifest.characters.push({ ...c, file: rel })
      haveChar.add(c.key)
    }
    const haveProp = new Set(manifest.props.map((p) => p.key))
    for (const p of spec.props || []) {
      const src = path.join(castDir, p.file)
      if (!fs.existsSync(src) || haveProp.has(p.key)) continue
      const rel = `props/${p.file}`
      linkOrCopyFile(src, path.join(mixDir, rel))
      manifest.props.push({ ...p, file: rel })
      haveProp.add(p.key)
    }
  }

  fs.writeFileSync(path.join(mixDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  return { configDir, manifest, hasGlobalLibrary: Boolean(mocapSrc) }
}

function stageProjectCopy(workDir, projectDir) {
  const dst = path.join(workDir, 'Smoke.blockout')
  fs.mkdirSync(dst, { recursive: true })
  fs.copyFileSync(path.join(projectDir, 'project.json'), path.join(dst, 'project.json'))
  for (const sub of ['assets', 'cast', 'sounds']) {
    const src = path.join(projectDir, sub)
    if (fs.existsSync(src)) linkDir(src, path.join(dst, sub))
  }
  return dst
}

async function selectAndVerifySceneShot(disc, page, projectDoc, listedPeople, listedWeapons, sceneId, shotId) {
  const scDoc = projectDoc.scenes.find((s) => s.id === sceneId)
  if (!scDoc) throw new Error(`Scene not found: ${sceneId}`)

  const selSc = await rpc(disc.port, disc.token, 'select_scene', { sceneId })
  if (!selSc.ok) throw new Error(`select_scene ${sceneId}: ${selSc.error}`)
  const selSh = await rpc(disc.port, disc.token, 'select_shot', { shotId })
  if (!selSh.ok) throw new Error(`select_shot ${shotId}: ${selSh.error}`)

  // Wait for all custom.*.glb meshes in this scene to finish loading.
  const expectedCustom = scDoc.entities.filter((e) => e.assetId.startsWith('custom.') && e.sourceFile).length
  if (expectedCustom > 0) {
    await waitFor(
      () =>
        page.evaluate((exp) => {
          const m = window.__blockout_scene
          if (!m) return false
          const loaded = Array.from(m.visuals.values()).filter((v) => v.entity.assetId.startsWith('custom.') && v.customLoaded).length
          return loaded >= exp
        }, expectedCustom),
      120_000,
      `${sceneId} custom GLBs (${expectedCustom})`
    )
  }

  // Check every person.mocap.* and prop.custom.* in this scene is registered (no grey fallback!) and heldBy survived.
  const st = await rpc(disc.port, disc.token, 'get_state')
  const ents = st.data?.scene?.entities || []
  const missingPeople = [...new Set(ents.filter((e) => e.assetId.startsWith('person.mocap.') && !listedPeople.has(e.assetId)).map((e) => e.assetId))]
  const missingProps = [...new Set(ents.filter((e) => e.assetId.startsWith('prop.custom.') && !listedWeapons.has(e.assetId)).map((e) => e.assetId))]
  const expectedHolds = scDoc.entities.filter((e) => e.heldBy).length
  const liveHolds = (await rpc(disc.port, disc.token, 'list_weapons')).data?.held?.length || 0

  return { expectedCustom, missingPeople, missingProps, expectedHolds, liveHolds }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const projectDir = path.resolve(args.project || '')
  const mocapSrc = args['mocap-src'] ? path.resolve(args['mocap-src']) : ''
  const castDir = args['cast-dir'] ? path.resolve(args['cast-dir']) : ''
  const outDir = path.resolve(args.out || '')
  const castManifestPath = path.resolve(args.manifest || path.join(__dirname, 'cast-manifest.json'))
  const resolution = args.resolution || '720p'
  const profileId = args.profile || 'minimax-h3-max'
  const labels = args.labels || 'off'
  const cubeStandIns = args['cube-standins'] === 'true'
  const shotsArg = (args.shots || '').split(',').map((s) => s.trim()).filter(Boolean)
  const videosArg = (args.videos || '').split(',').map((s) => s.trim()).filter(Boolean)

  if (!projectDir || !fs.existsSync(path.join(projectDir, 'project.json'))) {
    throw new Error(`Missing --project directory with project.json: ${projectDir}`)
  }
  if (mocapSrc && !fs.existsSync(path.join(mocapSrc, 'manifest.json'))) {
    throw new Error(`Missing --mocap-src manifest.json: ${mocapSrc}`)
  }
  if (!outDir) throw new Error('Missing --out directory')
  if (shotsArg.length === 0 && videosArg.length === 0) {
    throw new Error('Missing --shots and/or --videos (e.g. --shots beat-1:s5-1:4.0 --videos beat-4:s5-wide:wide.mp4)')
  }

  fs.mkdirSync(outDir, { recursive: true })
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blockout-scene-render-'))
  let app
  try {
    const { configDir, manifest, hasGlobalLibrary } = buildConfigDir(workDir, mocapSrc, castDir, castManifestPath)
    stageProjectCopy(workDir, projectDir)
    const port = await freePort()

    const env = {
      ...process.env,
      BLOCKOUT_SMOKE_DIR: workDir,
      BLOCKOUT_CONFIG_DIR: configDir,
      BLOCKOUT_MCP_PORT: String(port)
    }
    delete env.ELECTRON_RUN_AS_NODE

    const userDataDir = path.join(workDir, 'userdata')
    const launchOpts = args.electron
      ? { executablePath: path.resolve(args.electron), args: [`--user-data-dir=${userDataDir}`], env, timeout: 120_000 }
      : { args: [path.resolve(process.cwd(), 'out/main/index.js'), `--user-data-dir=${userDataDir}`], env, timeout: 120_000 }

    console.log(`[render] launching ${args.electron ? path.basename(args.electron) : 'out/main/index.js'} on port ${port}`)
    console.log(`[render] manifest: ${manifest.characters.length} characters, ${(manifest.props || []).length} props, ${manifest.clips.length} clips`)

    app = await electron.launch(launchOpts)
    const page = await app.firstWindow()
    const mocapLogs = []
    const errors = []
    page.on('console', (m) => {
      const txt = m.text()
      if (txt.startsWith('[mocap]')) {
        mocapLogs.push(txt)
        console.log(txt)
      } else if (m.type() === 'error') {
        errors.push(txt)
      }
    })
    page.on('pageerror', (e) => errors.push(String(e)))

    await page.waitForLoadState('domcontentloaded')
    await page.getByRole('button', { name: /Open Project/i }).first().click({ timeout: 60_000 })

    const discoveryFile = path.join(configDir, 'control.json')
    await waitFor(() => fs.existsSync(discoveryFile), 60_000, 'control.json discovery file')
    const disc = JSON.parse(fs.readFileSync(discoveryFile, 'utf8'))

    if (hasGlobalLibrary) {
      await waitFor(
        () => mocapLogs.some((l) => /\[mocap\] library: \d+ characters, \d+ clips, \d+ sampled/.test(l)),
        300_000,
        'mocap library load'
      )
    }

    // Wait for document to finish loading into store and for both global Mixamo + project-bundled cast to settle.
    const initState = await waitFor(async () => {
      const st = await rpc(disc.port, disc.token, 'get_state')
      return st.ok && st.data?.scene && st.data?.mocap?.ready ? st.data : null
    }, 120_000, 'project document + cast ready in store')

    const peopleRes = await rpc(disc.port, disc.token, 'list_assets', { category: 'people' })
    const listedPeople = new Set((peopleRes.data || []).map((a) => a.id))
    const weaponsRes = await rpc(disc.port, disc.token, 'list_weapons')
    const listedWeapons = new Set((weaponsRes.data?.weapons || []).map((w) => w.assetId))

    const gpu = await page.evaluate(() => {
      const m = window.__blockout_scene
      if (!m) return 'unknown'
      const gl = m.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'no-debug-ext'
    })
    console.log(`[render] WebGL renderer: ${gpu}`)

    const projectDoc = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'))
    const shotResults = []
    const videoResults = []

    for (let idx = 0; idx < shotsArg.length; idx++) {
      const parts = shotsArg[idx].split(':')
      const sceneId = parts[0]
      const shotId = parts[1]
      const t = Number(parts[2] ?? 0)
      const check = await selectAndVerifySceneShot(disc, page, projectDoc, listedPeople, listedWeapons, sceneId, shotId)

      const setT = await rpc(disc.port, disc.token, 'set_time', { t })
      if (!setT.ok) throw new Error(`set_time ${t}: ${setT.error}`)

      const exp = await rpc(disc.port, disc.token, 'export_frame', {
        resolution,
        labels: labels === 'on',
        ...(cubeStandIns ? { cubeStandIns: true } : {})
      })
      if (!exp.ok || !exp.data?.path) throw new Error(`export_frame ${sceneId}:${shotId}@${t}: ${exp.error}`)

      const outName = `${String(idx + 1).padStart(2, '0')}-${sceneId}-${shotId}-t${t.toFixed(2).replace('.', '_')}.png`
      fs.copyFileSync(exp.data.path, path.join(outDir, outName))
      if (exp.data.cubeMapPath && fs.existsSync(exp.data.cubeMapPath)) {
        fs.copyFileSync(exp.data.cubeMapPath, path.join(outDir, outName.replace(/\.png$/i, '_cube_map.json')))
      }
      const rec = {
        file: outName,
        sceneId,
        shotId,
        t,
        ...check
      }
      shotResults.push(rec)
      console.log(`[render] saved ${outName} (holds ${check.liveHolds}/${check.expectedHolds}, missingPeople=${check.missingPeople.length}, missingProps=${check.missingProps.length})`)
    }

    for (let idx = 0; idx < videosArg.length; idx++) {
      const parts = videosArg[idx].split(':')
      const sceneId = parts[0]
      const shotId = parts[1]
      const outName = parts[2] || `${String(idx + 1).padStart(2, '0')}-${sceneId}-${shotId}.mp4`
      const check = await selectAndVerifySceneShot(disc, page, projectDoc, listedPeople, listedWeapons, sceneId, shotId)

      console.log(`[render] exporting video ${sceneId}:${shotId} -> ${outName} (${resolution}, profile=${profileId}, labels=${labels}${cubeStandIns ? ', cubes=on' : ''})`)
      const exp = await page.evaluate(
        async (opts) => window.__blockout.exportShot(opts),
        {
          profileId,
          passes: { clean: true, depth: false, normal: false },
          labels,
          resolution,
          ...(cubeStandIns ? { cubeStandIns: true } : {})
        }
      )
      if (!exp || !exp.ok || !exp.packagePath) {
        throw new Error(`exportShot ${sceneId}:${shotId} failed: ${exp?.error || 'unknown error'}`)
      }

      const files = fs.readdirSync(exp.packagePath)
      const refMp4 = files.find((f) => f.endsWith('_reference.mp4'))
      if (!refMp4) throw new Error(`No *_reference.mp4 found in ${exp.packagePath} (found: ${files.join(', ')})`)
      const dstPath = path.join(outDir, outName)
      fs.copyFileSync(path.join(exp.packagePath, refMp4), dstPath)
      const cmFile = path.join(exp.packagePath, 'cube_map.json')
      if (fs.existsSync(cmFile)) {
        fs.copyFileSync(cmFile, dstPath.replace(/\.mp4$/i, '_cube_map.json'))
      }
      const bytes = fs.statSync(dstPath).size
      const rec = {
        file: outName,
        sceneId,
        shotId,
        bytes,
        ...check
      }
      videoResults.push(rec)
      console.log(`[render] saved ${outName} (${(bytes / 1024 / 1024).toFixed(2)} MB, holds ${check.liveHolds}/${check.expectedHolds}, missingPeople=${check.missingPeople.length}, missingProps=${check.missingProps.length})`)
    }

    const report = {
      project: path.basename(projectDir),
      executable: args.electron ? path.basename(args.electron) : 'out/main/index.js',
      platform: process.platform,
      gpu,
      resolution,
      profileId,
      initialScene: initState.scene.id,
      customPeopleRegistered: [...listedPeople].filter((id) => id.startsWith('person.mocap.')).sort(),
      customPropsRegistered: [...listedWeapons].filter((id) => id.startsWith('prop.custom.')).sort(),
      mocapLogs,
      shots: shotResults,
      videos: videoResults,
      errors
    }
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`[render] DONE: ${shotResults.length} stills, ${videoResults.length} videos written to ${outDir}`)

    const anyMissing = [...shotResults, ...videoResults].some(
      (r) => r.missingPeople.length > 0 || r.missingProps.length > 0 || r.liveHolds < r.expectedHolds
    )
    if (anyMissing) {
      throw new Error('Verification failed: missing custom characters/props or dropped heldBy — see report.json')
    }
  } finally {
    if (app) await app.close().catch(() => {})
    fs.rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
