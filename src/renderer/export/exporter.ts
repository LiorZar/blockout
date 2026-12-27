// Modified for cross-platform Windows support, the fork's per-profile file-size cap, local-time export stamps, waiting for the mocap library, the viewport's look and its prompt's fight solves off the main thread, vehicle speed warnings in words, glide warnings (natural-motion) in 2026; see MODIFICATIONS.md.
/**
 * The Deliver pipeline. Exports are deterministic: the timeline is stepped
 * at exactly the shot's fps and every frame is rendered from the same
 * ShotEvaluator state used in playback, then piped as PNG to ffmpeg in the
 * main process. Output never depends on playback performance.
 */

import * as THREE from 'three'
import { ASPECT_RATIOS } from '@engine/camera'
import { exportFrameCount } from '@engine/export-frames'
import { shotWindow } from '@engine/drama/shot-window'
import { buildCubeMap, buildCubeMapDocument, type CubeStandInEntry } from '@engine/cube-standins'
import { generatePrompt } from '@engine/prompt'
import { getProfile, BUILTIN_PROFILES, type GeneratorProfile } from '@engine/profiles'
import { encoderMaxKbps } from '@engine/profile-limits'
import { ShotEvaluator } from '@engine/evaluate'
import type { ProjectDoc, Scene, Shot } from '@engine/types'
import { useStore } from '../store'
import { getSceneManager, type SceneManager } from './scene-access'
import type { RenderPass } from '../viewport/SceneManager'
import { applyViewLook } from '../viewport/look'
import { buildComfyWorkflow } from './comfy'
import { exportStamp } from './stamp'
import { formatMissingCastError, missingCast, type MissingCastItem } from '@engine/cast'
import { mocapReady } from '../mocap/library'
import { offThread } from '../fight-offthread'

/** Missing cast items that should block export (cube stand-ins only block on broken bundled cast/*.fbx clips). */
export function blockingMissingCast(scene: Scene, doc: ProjectDoc | undefined, useCubes: boolean): MissingCastItem[] {
  const items = missingCast(scene, doc)
  if (!useCubes) return items
  return items.filter((m) => m.kind === 'clip' && Boolean(m.expectedFile))
}

/** 'auto' = the profile's native size; 480p/720p/1080p pin the SHORT edge. */
export type ExportResolution = 'auto' | '480p' | '720p' | '1080p'

export interface ExportOptions {
  profileId: string
  passes: { clean: boolean; depth: boolean; normal: boolean }
  labels: 'on' | 'stillsOnly' | 'off'
  resolution?: ExportResolution
  /** Allow exporting even if custom cast characters/props are missing (default false: fail loudly). */
  allowFallback?: boolean
  /** Fork (cube-standins): override scene.cubeStandIns for this export. */
  cubeStandIns?: boolean
}

export interface ExportResult {
  ok: boolean
  packagePath?: string
  cubeMapPath?: string
  error?: string
}

import { sanitizeName as sanitize } from '@engine/strings'

function evenDim(n: number): number {
  const r = Math.round(n)
  return r % 2 === 0 ? r : r + 1
}

export function exportDims(
  profile: GeneratorProfile,
  aspect: keyof typeof ASPECT_RATIOS,
  resolution: ExportResolution = 'auto'
): {
  width: number
  height: number
} {
  const ratio = ASPECT_RATIOS[aspect]
  if (resolution !== 'auto') {
    // Pin the short edge (480p → 854×480, 720p → 1280×720, 1080p → 1920×1080 at 16:9).
    const short = resolution === '480p' ? 480 : resolution === '720p' ? 720 : 1080
    if (ratio >= 1) return { width: evenDim(short * ratio), height: short }
    return { width: short, height: evenDim(short / ratio) }
  }
  if (ratio >= 1) {
    const width = evenDim(profile.exportWidth)
    return { width, height: evenDim(width / ratio) }
  }
  // Portrait: cap the LONG edge at exportWidth.
  const height = evenDim(profile.exportWidth)
  return { width: evenDim(height * ratio), height }
}

let exportCanvas: HTMLCanvasElement | null = null
let exportRenderer: THREE.WebGLRenderer | null = null

function getExportRenderer(): { canvas: HTMLCanvasElement; renderer: THREE.WebGLRenderer } {
  if (!exportCanvas || !exportRenderer) {
    exportCanvas = document.createElement('canvas')
    exportRenderer = new THREE.WebGLRenderer({
      canvas: exportCanvas,
      antialias: true,
      preserveDrawingBuffer: true
    })
    exportRenderer.shadowMap.enabled = true
    exportRenderer.shadowMap.type = THREE.PCFSoftShadowMap
    exportRenderer.setPixelRatio(1)
    // Fork (export-look): the viewport's tone mapping and exposure, so a clip exports as the editor shows it.
    applyViewLook(exportRenderer)
  }
  return { canvas: exportCanvas, renderer: exportRenderer }
}

/**
 * Fork (qa-export B11): export names are stamped to the second, so two exports
 * in one second would share a name; a repeat in this session gets -2, -3…
 * instead of overwriting the first.
 */
const writtenPaths = new Set<string>()
function freshPath(base: string, ext = ''): string {
  let out = `${base}${ext}`
  for (let n = 2; writtenPaths.has(out); n++) out = `${base}-${n}${ext}`
  writtenPaths.add(out)
  return out
}

async function canvasPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('PNG encode failed')
  return blob.arrayBuffer()
}

/** Wait for an ffmpeg job to close; returns a cancel handle so callers never leak IPC listeners on error. */
function waitForClose(jobId: string): { promise: Promise<{ code: number; log: string }>; cancel: () => void } {
  let off: () => void = () => {}
  const promise = new Promise<{ code: number; log: string }>((resolve) => {
    off = window.blockout.onExportClosed((id, code, log) => {
      if (id === jobId) {
        off()
        resolve({ code, log })
      }
    })
  })
  return { promise, cancel: () => off() }
}

async function renderPassToMp4(
  manager: SceneManager,
  outPath: string,
  pass: 'clean' | 'depth' | 'normal',
  shot: Shot,
  width: number,
  height: number,
  showLabels: boolean,
  progress: (frame: number) => void,
  isCancelled: () => boolean,
  maxKbps?: number
): Promise<{ ok: boolean; error?: string }> {
  const { canvas, renderer } = getExportRenderer()
  canvas.width = width
  canvas.height = height
  const totalFrames = exportFrameCount(shot)
  const jobId = `job-${Date.now()}-${pass}`
  // Subscribe before spawning so an immediate ENOENT/encoder failure cannot
  // race past the renderer and leave the export waiting forever.
  const closed = waitForClose(jobId)
  let began = false
  try {
    await window.blockout.exportBegin(jobId, outPath, {
      fps: shot.fps,
      width,
      height,
      framesExpected: totalFrames,
      // Fork: the profile's file-size cap as a bitrate ceiling (profile-limits.ts).
      ...(maxKbps ? { maxKbps } : {})
    })
    began = true
    const gl = renderer.getContext()
    const pixels = new Uint8Array(width * height * 4)
    // Depth normalization range is fixed across the whole shot so the
    // gradient doesn't pump as subjects approach the camera.
    const depthRange = pass === 'depth' ? manager.computeShotDepthRange(shot.duration) : undefined
    for (let i = 0; i < totalFrames; i++) {
      if (isCancelled()) {
        await window.blockout.exportCancel(jobId)
        return { ok: false, error: 'cancelled' }
      }
      const t = i / shot.fps
      manager.renderFrameAt(renderer, t, width, height, pass, { showLabels, depthRange })
      // Raw RGBA straight from the framebuffer — deterministic bytes, no
      // canvas PNG encode in the hot loop. ffmpeg vflips (GL is bottom-up).
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      await window.blockout.exportFrame(jobId, pixels.slice().buffer)
      progress(i + 1)
      // Yield so the progress UI paints.
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    await window.blockout.exportEnd(jobId)
    const { code, log } = await closed.promise
    if (code !== 0) return { ok: false, error: `ffmpeg exited ${code}: ${log.slice(-500)}` }
    return { ok: true }
  } catch (err) {
    // Fork: always kill ffmpeg and release IPC close listener if begin/frame throws mid-stream.
    if (began) {
      await window.blockout.exportCancel(jobId).catch(() => {})
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    closed.cancel()
  }
}

function buildMetadata(
  scene: Scene,
  shot: Shot,
  profile: GeneratorProfile,
  cubeOpts?: { cubeStandIns?: boolean; cubeMap?: CubeStandInEntry[] }
): string {
  const evaluator = new ShotEvaluator(scene, shot)
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const window = shotWindow(evaluator)
  const useCubes = cubeOpts?.cubeStandIns ?? Boolean(scene.cubeStandIns)
  const meta = {
    generator: { app: 'Blockout', schema: 1 },
    profile: { id: profile.id, name: profile.name },
    ...(useCubes ? { cubeStandIns: true, cubeMap: cubeOpts?.cubeMap ?? buildCubeMap(scene) } : {}),
    shot: {
      name: shot.name,
      duration: shot.duration,
      fps: shot.fps,
      aspect: shot.aspect,
      sensor: shot.camera.sensorId,
      rig: shot.camera.rig,
      rigIntensity: shot.camera.rigIntensity,
      seed: shot.camera.seed
    },
    cameraMarks: [...shot.camera.marks]
      .sort((a, b) => a.time - b.time)
      .map((m, i) => ({
        index: i + 1,
        time: m.time,
        hold: m.hold,
        position: m.position,
        panDeg: (m.pan * 180) / Math.PI,
        tiltDeg: (m.tilt * 180) / Math.PI,
        focalLength: m.focalLength,
        focusDistance: m.focusDistance ?? null
      })),
    subjects: (window?.tracks ?? take?.tracks ?? []).map((track) => {
      const entity = scene.entities.find((e) => e.id === track.entityId)
      return {
        name: entity?.label?.text || entity?.name || track.entityId,
        asset: entity?.assetId,
        labelColor: entity?.label?.color ?? null,
        acting: track.acting,
        holds: track.holds,
        marks: [...track.marks]
          .sort((a, b) => a.time - b.time)
          .map((m, i) => ({
            index: i + 1,
            time: m.time,
            hold: m.hold,
            position: m.position,
            gait: m.gait
          }))
      }
    }),
    warnings: [
      ...evaluator.warnings().map((w) => ({
        subject: w.entityName,
        issue: w.verdict.kind,
        impliedSpeedMs: Math.round(w.verdict.impliedSpeed * 10) / 10,
        suggestion: w.verdict.suggestion,
        ...(w.message ? { message: w.message } : {}) // fork (street-kit): a vehicle's or a follow camera's warning in words
      })),
      // Fork (natural-motion): a bot's root travelling under a clip that doesn't step it.
      ...evaluator.glides().map((g) => ({ subject: g.entityName, issue: 'glide', metres: Math.round(g.metres * 100) / 100, from: g.from, to: g.to, message: g.message }))
    ]
  }
  return JSON.stringify(meta, null, 2) + '\n'
}

/**
 * Test hook: render one clean frame at time t and return the PNG bytes.
 * The smoke test calls this twice and asserts byte-identical output — the
 * cheap, strong check that state(t) rendering is deterministic.
 */
export async function renderStillPngForTest(t: number, width = 320, height = 180): Promise<ArrayBuffer> {
  await mocapReady() // fork: mocap bots and project-bundled cast render as themselves, never as placeholders
  const manager = getSceneManager()
  if (!manager) throw new Error('no scene manager')
  const { canvas, renderer } = getExportRenderer()
  canvas.width = width
  canvas.height = height
  manager.renderFrameAt(renderer, t, width, height, 'clean', { showLabels: true })
  return canvasPng(canvas)
}

/** Read-only top-down blocking diagram PNG at playhead time `t` (never modifies camera marks). */
export async function renderTopDownPngForTest(t: number, width = 960, height = 960): Promise<ArrayBuffer> {
  await mocapReady()
  const manager = getSceneManager()
  if (!manager) throw new Error('no scene manager')
  const { canvas, renderer } = getExportRenderer()
  canvas.width = width
  canvas.height = height
  manager.renderTopDown(renderer, width, height, t)
  return canvasPng(canvas)
}

/** Raw-pixel variant for the determinism diagnostic (fork: any pass, e.g. the depth pass of a skinned bot). */
export function renderRawForTest(t: number, width = 320, height = 180, doubleRender = false, pass: RenderPass = 'clean'): number[] {
  const manager = getSceneManager()
  if (!manager) throw new Error('no scene manager')
  const { canvas, renderer } = getExportRenderer()
  canvas.width = width
  canvas.height = height
  manager.renderFrameAt(renderer, t, width, height, pass, { showLabels: true })
  if (doubleRender) manager.renderFrameAt(renderer, t, width, height, pass, { showLabels: true })
  const gl = renderer.getContext()
  const px = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px)
  return Array.from(px)
}

export async function exportShot(opts: ExportOptions): Promise<ExportResult> {
  return exportShotInternal(opts, false)
}

async function exportShotInternal(opts: ExportOptions, keepLock: boolean): Promise<ExportResult> {
  await mocapReady() // fork: mocap bots and project-bundled cast render as themselves, never as placeholders
  const s = useStore.getState()
  const doc = s.doc
  const scene = s.scene()
  const shot = s.shot()
  const folder = s.projectFolder
  const manager = getSceneManager()
  if (!doc || !scene || !shot || !folder || !manager) {
    const missing = !doc
      ? 'no project open'
      : !scene || !shot
        ? 'no shot selected'
        : !folder
          ? 'project has no folder'
          : 'viewport not ready'
    return { ok: false, error: `Cannot export: ${missing}.` }
  }
  const useCubes = opts.cubeStandIns ?? Boolean(scene.cubeStandIns)
  if (!opts.allowFallback) {
    const missing = blockingMissingCast(scene, doc, useCubes)
    if (missing.length > 0) {
      const error = formatMissingCastError(missing)
      s.setExportProgress({ running: keepLock, error })
      return { ok: false, error }
    }
  }
  const currentProgress = useStore.getState().exportProgress
  if (!keepLock && currentProgress.running) {
    const progress = currentProgress.totalFrames > 0
      ? ` (${currentProgress.frame}/${currentProgress.totalFrames} frames)`
      : ''
    return { ok: false, error: `An export is already running: ${currentProgress.label || 'export'}${progress}.` }
  }
  const profile = getProfile(opts.profileId)
  const { width, height } = exportDims(profile, shot.aspect, opts.resolution ?? 'auto')

  const stamp = exportStamp()
  const pkg = freshPath(`${folder}/exports/${sanitize(scene.name)}/Shot-${sanitize(shot.name)}/export-${stamp}`)

  const passes: ('clean' | 'depth' | 'normal')[] = []
  if (opts.passes.clean) passes.push('clean')
  if (opts.passes.depth) passes.push('depth')
  if (opts.passes.normal) passes.push('normal')
  const totalFrames = exportFrameCount(shot) * passes.length

  s.setExportProgress({
    running: true,
    label: `Exporting ${shot.name}…`,
    frame: 0,
    totalFrames,
    cancelRequested: keepLock ? useStore.getState().exportProgress.cancelRequested : false,
    error: undefined
  })
  const isCancelled = (): boolean => useStore.getState().exportProgress.cancelRequested

  manager.suspendLive = true
  manager.setCubeModeOverride?.(opts.cubeStandIns ?? null)
  try {
    const cubeMap = useCubes ? (manager.cubeMap?.() ?? buildCubeMap(scene)) : undefined
    let done = 0
    for (const pass of passes) {
      const suffix = pass === 'clean' ? 'reference' : pass
      const result = await renderPassToMp4(
        manager,
        `${pkg}/${sanitize(shot.name)}_${suffix}.mp4`,
        pass,
        shot,
        width,
        height,
        opts.labels === 'on',
        (f) => {
          s.setExportProgress({ frame: done + f, label: `Rendering ${suffix} pass…` })
        },
        isCancelled,
        encoderMaxKbps(profile, shot.duration)
      )
      if (!result.ok) {
        s.setExportProgress({ running: keepLock, error: result.error })
        return { ok: false, error: result.error }
      }
      done += exportFrameCount(shot)
    }

    // --- Stills: every camera mark + first/last frame
    s.setExportProgress({ label: 'Rendering stills…' })
    const { canvas, renderer } = getExportRenderer()
    canvas.width = width
    canvas.height = height
    const stillLabels = opts.labels !== 'off'
    const stillTimes: { name: string; t: number }[] = [
      { name: 'first', t: 0 },
      { name: 'last', t: Math.max(0, shot.duration - 1 / shot.fps) },
      ...[...shot.camera.marks]
        .sort((a, b) => a.time - b.time)
        .map((m, i) => ({ name: `mark-${i + 1}`, t: m.time }))
    ]
    for (const { name, t } of stillTimes) {
      if (isCancelled()) {
        s.setExportProgress({ running: keepLock, lastPackagePath: undefined, error: 'cancelled' })
        return { ok: false, error: 'cancelled' }
      }
      manager.renderFrameAt(renderer, t, width, height, 'clean', { showLabels: stillLabels })
      const png = await canvasPng(canvas)
      await window.blockout.exportWriteFile(
        `${pkg}/stills/${sanitize(shot.name)}_${name}.png`,
        png
      )
    }

    if (isCancelled()) {
      s.setExportProgress({ running: keepLock, lastPackagePath: undefined, error: 'cancelled' })
      return { ok: false, error: 'cancelled' }
    }

    // --- Top-down blocking diagram
    manager.renderTopDown(renderer, 1600, 1600)
    await window.blockout.exportWriteFile(
      `${pkg}/stills/${sanitize(shot.name)}_topdown.png`,
      await canvasPng(canvas)
    )

    if (isCancelled()) {
      s.setExportProgress({ running: keepLock, lastPackagePath: undefined, error: 'cancelled' })
      return { ok: false, error: 'cancelled' }
    }

    // --- Prompt, metadata, ComfyUI workflow
    // Fork (fight-speed): the prompt's fights solve in the fight worker (a bot fight takes seconds).
    const promptOpts = useCubes ? { cubeStandIns: true, cubeMap } : { cubeStandIns: false }
    const prompt = await offThread(() => generatePrompt(scene, shot, profile, promptOpts))
    await window.blockout.exportWriteFile(`${pkg}/prompt.txt`, prompt + '\n')
    await window.blockout.exportWriteFile(`${pkg}/metadata.json`, buildMetadata(scene, shot, profile, promptOpts))
    let cubeMapPath: string | undefined
    if (useCubes && cubeMap) {
      cubeMapPath = `${pkg}/cube_map.json`
      await window.blockout.exportWriteFile(
        cubeMapPath,
        JSON.stringify(buildCubeMapDocument(scene, shot, cubeMap), null, 2) + '\n'
      )
    }
    // Fork (export-look): a previs profile feeds the clip itself to a hosted model, so no ComfyUI workflow.
    if (profile.promptStyle !== 'previs' && (profile.refModes.includes('depthVideo') || profile.id.startsWith('wan') || profile.id.startsWith('ltx'))) {
      const workflow = buildComfyWorkflow(profile, shot, `${sanitize(shot.name)}_depth.mp4`, prompt)
      await window.blockout.exportWriteFile(`${pkg}/comfyui-workflow.json`, workflow)
    }
    await window.blockout.exportWriteFile(
      `${pkg}/README.txt`,
      [
        `Blockout export — ${scene.name} / Shot ${shot.name}`,
        ``,
        `Target: ${profile.name} (${profile.vendor})`,
        profile.attachHint,
        ``,
        `Files:`,
        `  *_reference.mp4   clean motion reference`,
        opts.passes.depth ? `  *_depth.mp4       depth pass (structure conditioning)` : null,
        opts.passes.normal ? `  *_normal.mp4      normal pass` : null,
        `  stills/           frame at every camera mark + first/last + top-down blocking diagram`,
        `  prompt.txt        copy-paste prompt tailored to ${profile.name}`,
        `  metadata.json     machine-readable marks/lenses/timings`,
        cubeMapPath ? `  cube_map.json     colour-to-character key for cube stand-ins (video-model guide)` : null,
        ``
      ]
        .filter((l): l is string => l !== null)
        .join('\n')
    )

    const cancelled = isCancelled()
    s.setExportProgress({
      running: keepLock,
      lastPackagePath: cancelled ? undefined : pkg,
      error: cancelled ? 'cancelled' : undefined
    })
    if (cancelled) return { ok: false, error: 'cancelled' }
    return { ok: true, packagePath: pkg, ...(cubeMapPath ? { cubeMapPath } : {}) }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    s.setExportProgress({ running: keepLock, error })
    return { ok: false, error }
  } finally {
    manager.setCubeModeOverride?.(null)
    manager.suspendLive = false
  }
}

/**
 * Export ONE frame — the playhead — as a full-quality still PNG. For pulling
 * specific reference frames (a key pose, the moment of impact) without
 * rendering the whole shot.
 */
export async function exportStillAtPlayhead(
  profileId: string,
  resolution: ExportResolution = 'auto',
  showLabels = true,
  allowFallback = false,
  cubeStandIns?: boolean
): Promise<ExportResult> {
  await mocapReady() // fork: mocap bots and project-bundled cast render as themselves, never as placeholders
  const s = useStore.getState()
  const doc = s.doc
  const scene = s.scene()
  const shot = s.shot()
  const folder = s.projectFolder
  const manager = getSceneManager()
  if (!scene || !shot || !folder || !manager) {
    return { ok: false, error: 'Open a project and select a shot first.' }
  }
  const useCubes = cubeStandIns ?? Boolean(scene.cubeStandIns)
  if (!allowFallback) {
    const missing = blockingMissingCast(scene, doc ?? undefined, useCubes)
    if (missing.length > 0) {
      const error = formatMissingCastError(missing)
      s.setExportProgress({ error })
      return { ok: false, error }
    }
  }
  const t = s.time
  const { width, height } = exportDims(getProfile(profileId), shot.aspect, resolution)
  const { canvas, renderer } = getExportRenderer()
  canvas.width = width
  canvas.height = height
  manager.suspendLive = true
  manager.setCubeModeOverride?.(cubeStandIns ?? null)
  try {
    manager.renderFrameAt(renderer, t, width, height, 'clean', { showLabels })
    const png = await canvasPng(canvas)
    const stamp = exportStamp()
    const out = freshPath(`${folder}/exports/${sanitize(scene.name)}/Shot-${sanitize(shot.name)}/frames/${sanitize(shot.name)}_${t.toFixed(2)}s_${stamp}`, '.png')
    await window.blockout.exportWriteFile(out, png)
    let cubeMapPath: string | undefined
    if (useCubes) {
      const cubeMap = manager.cubeMap?.() ?? buildCubeMap(scene)
      cubeMapPath = out.replace(/\.png$/i, '_cube_map.json')
      await window.blockout.exportWriteFile(
        cubeMapPath,
        JSON.stringify(buildCubeMapDocument(scene, shot, cubeMap), null, 2) + '\n'
      )
    }
    s.setExportProgress({ lastPackagePath: out })
    return { ok: true, packagePath: out, ...(cubeMapPath ? { cubeMapPath } : {}) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  } finally {
    manager.setCubeModeOverride?.(null)
    manager.suspendLive = false
  }
}

/** Export every shot in the scene in order and stitch an animatic. */
export async function exportAnimatic(
  profileId: string,
  resolution: ExportResolution = 'auto',
  allowFallback = false,
  cubeStandIns?: boolean
): Promise<ExportResult> {
  await mocapReady()
  const s = useStore.getState()
  const doc = s.doc
  const scene = s.scene()
  const folder = s.projectFolder
  if (!scene || !folder) return { ok: false, error: 'No scene.' }
  const useCubes = cubeStandIns ?? Boolean(scene.cubeStandIns)
  if (!allowFallback) {
    const missing = blockingMissingCast(scene, doc ?? undefined, useCubes)
    if (missing.length > 0) {
      const error = formatMissingCastError(missing)
      s.setExportProgress({ error })
      return { ok: false, error }
    }
  }
  if (s.exportProgress.running) {
    const progress = s.exportProgress.totalFrames > 0
      ? ` (${s.exportProgress.frame}/${s.exportProgress.totalFrames} frames)`
      : ''
    return { ok: false, error: `An export is already running: ${s.exportProgress.label || 'export'}${progress}.` }
  }
  // Stream-copy concat requires uniform codec parameters — mixed aspects or
  // frame rates would produce a file most players choke on.
  const formats = new Set(scene.shots.map((sh) => `${sh.aspect}@${sh.fps}`))
  if (formats.size > 1) {
    return {
      ok: false,
      error: `Shots mix formats (${[...formats].join(', ')}) — set every shot in the scene to the same aspect and fps before exporting an animatic.`
    }
  }
  const originalShot = s.shotId

  // Fork: keep one outer running lock across all shot switches and the final concat.
  s.setExportProgress({
    running: true,
    label: 'Exporting animatic…',
    frame: 0,
    totalFrames: scene.shots.length,
    cancelRequested: false,
    error: undefined
  })
  const isCancelled = (): boolean => useStore.getState().exportProgress.cancelRequested

  try {
    const clips: string[] = []
    for (const shot of scene.shots) {
      if (isCancelled()) {
        s.setExportProgress({ running: false, error: 'cancelled' })
        return { ok: false, error: 'cancelled' }
      }
      s.selectShot(shot.id)
      // Give the SceneManager a tick to rebuild for the new shot.
      await new Promise((r) => setTimeout(r, 50))
      if (isCancelled()) {
        s.setExportProgress({ running: false, error: 'cancelled' })
        return { ok: false, error: 'cancelled' }
      }
      const res = await exportShotInternal(
        {
          profileId,
          passes: { clean: true, depth: false, normal: false },
          labels: 'off',
          resolution,
          allowFallback,
          ...(cubeStandIns !== undefined ? { cubeStandIns } : {})
        },
        true
      )
      if (!res.ok || !res.packagePath) {
        const error = res.error ?? 'shot export failed'
        s.setExportProgress({ running: false, error })
        return { ok: false, error }
      }
      clips.push(`${res.packagePath}/${sanitize(shot.name)}_reference.mp4`)
    }

    // Fork: timestamped like export_shot, so a re-export never overwrites the last animatic.
    const stamp = exportStamp()
    const out = freshPath(`${folder}/exports/${sanitize(scene.name)}/animatic-${stamp}`, '.mp4')
    s.setExportProgress({ label: 'Stitching animatic…' })
    const concat = await window.blockout.exportConcat(out, clips)
    if (!concat.ok) {
      s.setExportProgress({ running: false, error: concat.error })
      return { ok: false, error: concat.error }
    }
    let cubeMapPath: string | undefined
    if (useCubes && scene.shots[0]) {
      const manager = getSceneManager()
      const cubeMap = manager?.cubeMap?.() ?? buildCubeMap(scene)
      cubeMapPath = out.replace(/\.mp4$/i, '_cube_map.json')
      await window.blockout.exportWriteFile(
        cubeMapPath,
        JSON.stringify(buildCubeMapDocument(scene, scene.shots[0], cubeMap), null, 2) + '\n'
      )
    }
    s.setExportProgress({ running: false, lastPackagePath: out, error: undefined })
    return { ok: true, packagePath: out, ...(cubeMapPath ? { cubeMapPath } : {}) }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    s.setExportProgress({ running: false, error })
    return { ok: false, error }
  } finally {
    if (originalShot) s.selectShot(originalShot)
    if (useStore.getState().exportProgress.running) {
      s.setExportProgress({ running: false })
    }
  }
}

/** Contact sheet: first frame of every shot in a grid PNG. */
export async function exportContactSheet(allowFallback = false, cubeStandIns?: boolean): Promise<ExportResult> {
  await mocapReady() // fork: mocap bots and project-bundled cast render as themselves, never as placeholders
  const s = useStore.getState()
  const doc = s.doc
  const scene = s.scene()
  const folder = s.projectFolder
  const manager = getSceneManager()
  if (!scene || !folder || !manager) return { ok: false, error: 'No scene.' }
  const useCubes = cubeStandIns ?? Boolean(scene.cubeStandIns)
  if (!allowFallback) {
    const missing = blockingMissingCast(scene, doc ?? undefined, useCubes)
    if (missing.length > 0) {
      const error = formatMissingCastError(missing)
      s.setExportProgress({ error })
      return { ok: false, error }
    }
  }
  const originalShot = s.shotId

  const cell = { w: 640, h: 360 }
  const cols = Math.min(3, Math.max(1, scene.shots.length))
  const rows = Math.ceil(scene.shots.length / cols)
  const pad = 24
  const captionH = 44
  const sheet = document.createElement('canvas')
  sheet.width = cols * cell.w + (cols + 1) * pad
  sheet.height = rows * (cell.h + captionH) + (rows + 1) * pad + 60
  const ctx = sheet.getContext('2d')!
  ctx.fillStyle = '#111113'
  ctx.fillRect(0, 0, sheet.width, sheet.height)
  ctx.fillStyle = '#ececf1'
  ctx.font = 'bold 28px -apple-system, sans-serif'
  ctx.fillText(`${scene.name} — contact sheet`, pad, 42)

  const { canvas, renderer } = getExportRenderer()
  canvas.width = cell.w
  canvas.height = cell.h

  for (let i = 0; i < scene.shots.length; i++) {
    const shot = scene.shots[i]!
    s.selectShot(shot.id)
    await new Promise((r) => setTimeout(r, 50))
    // Render at the shot's own aspect, contain-fit into the cell — a 9:16
    // shot must show its real framing, not a 16:9 crop of it.
    const ratio = ASPECT_RATIOS[shot.aspect]
    let tw = cell.w
    let th = Math.round(cell.w / ratio)
    if (th > cell.h) {
      th = cell.h
      tw = Math.round(cell.h * ratio)
    }
    canvas.width = tw
    canvas.height = th
    manager.renderFrameAt(renderer, 0, tw, th, 'clean', { showLabels: true })
    const col = i % cols
    const row = Math.floor(i / cols)
    const cellX = pad + col * (cell.w + pad)
    const cellY = 60 + pad + row * (cell.h + captionH + pad)
    ctx.drawImage(canvas, cellX + Math.floor((cell.w - tw) / 2), cellY + Math.floor((cell.h - th) / 2))
    ctx.fillStyle = '#9b9ba6'
    ctx.font = '600 16px -apple-system, sans-serif'
    const lens = [...shot.camera.marks].sort((a, b) => a.time - b.time)[0]?.focalLength ?? 35
    ctx.fillText(
      `${shot.name} · ${Math.round(lens)}mm · ${shot.duration.toFixed(1)}s · ${shot.aspect}`,
      cellX,
      cellY + cell.h + 26
    )
  }
  if (originalShot) s.selectShot(originalShot)
  await new Promise((r) => setTimeout(r, 50))

  const blob = await new Promise<Blob | null>((r) => sheet.toBlob(r, 'image/png'))
  if (!blob) return { ok: false, error: 'PNG encode failed' }
  // Fork: timestamped like export_shot, so a re-export never overwrites the last sheet.
  const stamp = exportStamp()
  const out = freshPath(`${folder}/exports/${sanitize(scene.name)}/contact-sheet-${stamp}`, '.png')
  await window.blockout.exportWriteFile(out, await blob.arrayBuffer())
  return { ok: true, packagePath: out }
}

export { BUILTIN_PROFILES }
export type { ProjectDoc }
