// Modified for cross-platform Windows support, the fork's HTTP MCP server, Clara, the export file-size cap and the mocap library in 2026; see MODIFICATIONS.md.
/**
 * Electron main process: window lifecycle, project folder I/O, ffmpeg
 * export orchestration. All filesystem access lives here; the renderer
 * talks through the typed IPC surface in src/preload.
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import { mkdir, readFile, writeFile, copyFile, stat, rm } from 'fs/promises'
import { join, dirname, basename, resolve } from 'path'
import { registerPresetsIpc } from './presets'
import { registerMocapIpc } from './mocap'
import { startControlServer } from './control'
import { createMcpHttpServer, resolveMcpPort, type McpHttpServer, type McpHttpStatus, type McpToolDef } from './mcp-http'
import MCP_TOOLS from '../../mcp/tools.json'
import { AttachClara } from '@2dl/clara-client'
import { createClaraController } from './clara'
import { friendlyFfmpegError, resolveFfmpeg, terminateProcessTree } from './ffmpeg'
import { sanitizeName } from '../engine/strings'
import { importSoundFile } from './sound-import'
import { atomicWrite } from './atomic-write'
import { forgetRecent, listRecent, rememberRecent } from './recent'
import { resolveConfigPath } from '../shared/config-paths'
import { buildFfmpegEncodeArgs } from './export-args'
import { createCloseGuard, type CloseGuard } from './close-guard'
import {
  assertAllowedExtension,
  CAST_EXTENSIONS,
  REFERENCE_VIDEO_EXTENSIONS,
  SCAN_EXTENSIONS,
  uniqueImportDisplayName,
  uniqueImportFilename
} from './imports'
import { mocapLibraryDir, mocapLibraryPath } from '../shared/mocap-library'
import { sanitizeCastCharacters, sanitizeCastClips, sanitizeCastProps } from '../engine/cast'
import {
  isAllowedExternalUrl,
  isNavigationAllowed,
  isPathInsideOrEqual,
  isSamePath,
  requireStringArg
} from './security'
import { ffmpegConcatEntry, normalizeProjectRelativePath } from '../shared/portable-paths'
import { DISTRIBUTION } from '../shared/distribution'
// Inlined at build time — app.getVersion() reports Electron's own version
// when launched unpackaged (e2e runs `electron out/main/index.js`).
import { version as APP_VERSION } from '../../package.json'

const isDev = !!process.env.ELECTRON_RENDERER_URL

let mainWindow: BrowserWindow | null = null
let mcpServer: McpHttpServer | null = null
let closeGuard: CloseGuard | null = null
/** Fork: the project folders picked in a dialog (or from the recent list) this session: the only ones the page may read or write. */
const openedFolders = new Set<string>()

const EXTERNAL_LINK_ALLOWLIST = new Set(['wassermanproductions.com', 'wasserman.ai'])

function assertMainSender(e: IpcMainInvokeEvent | IpcMainEvent): void {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) {
    throw new Error('Forbidden IPC sender')
  }
}

function assertOpenProject(folder: unknown): string {
  const f = requireStringArg(folder, 'folder')
  const opened = [...openedFolders].find((o) => isSamePath(f, o))
  if (!opened) throw new Error('folder is not an opened project')
  return opened
}

function assertInsideOpenProject(targetPath: unknown, name: string): string {
  const p = requireStringArg(targetPath, name)
  if (![...openedFolders].some((o) => isPathInsideOrEqual(p, o))) {
    throw new Error(`${name} escapes the open project folder`)
  }
  return resolve(p)
}

/** The HTTP MCP server's state (stopped until the control server is up). */
function getMcpStatus(): McpHttpStatus {
  return mcpServer?.status() ?? { state: 'stopped' }
}

/** Clara, docked from the titlebar button; the renderer hears every change. */
const clara = createClaraController({
  attach: AttachClara,
  getWindow: () => mainWindow,
  getMcp: getMcpStatus,
  env: process.env,
  platform: process.platform,
  isPackaged: app.isPackaged,
  onChange: (view) => mainWindow?.webContents.send('clara:state', view)
})

/** Control server first (the MCP server relays through it), then HTTP MCP. */
async function startAgentServers(): Promise<void> {
  const control = await startControlServer(() => mainWindow)
  mcpServer = createMcpHttpServer({ invoke: control.invoke, version: APP_VERSION, tools: MCP_TOOLS as McpToolDef[] })
  const status = await mcpServer.start(resolveMcpPort(process.env))
  // The Clara button's tooltip says when Blockout's tools aren't available.
  mainWindow?.webContents.send('clara:state', clara.getState())
  if (status.state !== 'listening' || !status.url) {
    console.warn(`[blockout] MCP server unavailable: ${getMcpStatus().message}`)
    return
  }
  console.log(`[blockout] MCP server on ${status.url}`)
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    title: 'Blockout',
    backgroundColor: '#111113',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Fork: preload only uses electron APIs (contextBridge, ipcRenderer, webUtils), so keep sandboxing on.
      sandbox: true,
      webgl: true
    }
  })

  const win = mainWindow
  const devOrigin = isDev ? new URL(process.env.ELECTRON_RENDERER_URL!).origin : null

  // Fork: deny unexpected navigations and popup windows.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isNavigationAllowed(url, devOrigin)) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url, EXTERNAL_LINK_ALLOWLIST)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // Fork: ask the renderer if there are unsaved changes before closing (skipped in smoke runs unless opted in).
  closeGuard = createCloseGuard({
    win,
    env: process.env,
    confirmClose: async () => {
      const result = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Save', "Don't Save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        title: 'Unsaved Changes',
        message: 'Do you want to save your changes before closing?',
        detail: 'Your unsaved changes will be lost if you close without saving.'
      })
      if (result.response !== 0 && result.response !== 1) quitting = false
      return (result.response === 0 || result.response === 1 ? result.response : 2) as 0 | 1 | 2
    },
    showSaveError: async (message) => {
      quitting = false
      await dialog.showMessageBox(win, {
        type: 'error',
        buttons: ['OK'],
        title: 'Save Failed',
        message: 'Could not save the project.',
        detail: message
      })
    }
  })
  win.on('close', (e) => closeGuard?.onClose(e))

  if (isDev) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL!)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null
      closeGuard = null
    }
    if (quitting) app.quit()
  })
}

// Fork: single-instance lock so a second launch never clobbers control.json or port 17480.
// Skip when isolated config/smoke env vars are set so parallel e2e tests keep working, and for a dev run beside the installed app.
const isolatedInstance = isDev || Boolean(process.env.BLOCKOUT_CONFIG_DIR?.trim() || process.env.BLOCKOUT_SMOKE_DIR?.trim())
const hasInstanceLock = isolatedInstance || app.requestSingleInstanceLock()

if (!hasInstanceLock) {
  app.quit()
} else {
  if (!isolatedInstance) {
    app.on('second-instance', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    })
  }

  app.whenReady().then(() => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    if (process.platform === 'win32') app.setAppUserModelId(DISTRIBUTION.appId)
    createWindow()
    registerPresetsIpc(assertMainSender)
    registerMocapIpc(assertMainSender)
    void startAgentServers()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

// Fork: a quit asks about unsaved work too (the close question); it goes on once the window has gone, and Cancel calls it off.
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

// Fork: not on before-quit, which Cancel can still call off.
app.on('will-quit', () => {
  void mcpServer?.stop()
  clara.dispose()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/* --------------------------------- IPC ---------------------------------- */

ipcMain.on('app:closeCheckResult', (e, requestId: unknown, result: unknown) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) return
  if (typeof requestId === 'string') closeGuard?.handleCheckReply(requestId, result)
})

ipcMain.on('app:closeSaveResult', (e, requestId: unknown, result: unknown) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents) return
  if (typeof requestId === 'string') closeGuard?.handleSaveReply(requestId, result)
})

ipcMain.handle('clara:getState', (e) => {
  assertMainSender(e)
  return clara.getState()
})
ipcMain.handle('clara:toggle', (e, folder: unknown) => {
  assertMainSender(e)
  return clara.toggle(typeof folder === 'string' ? folder : null)
})

ipcMain.handle('dialog:newProject', async (e) => {
  assertMainSender(e)
  // Smoke-test hook: bypass the native dialog so CI can drive the app.
  if (process.env.BLOCKOUT_SMOKE_DIR) {
    const folder = join(process.env.BLOCKOUT_SMOKE_DIR, 'Smoke.blockout')
    await mkdir(join(folder, 'assets'), { recursive: true })
    await mkdir(join(folder, 'exports'), { recursive: true })
    openedFolders.add(resolve(folder))
    return { folder, name: 'Smoke' }
  }
  if (!mainWindow) return null
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Create Blockout Project',
    buttonLabel: 'Create',
    nameFieldLabel: 'Project name',
    defaultPath: join(app.getPath('documents'), 'Untitled.blockout')
  })
  if (result.canceled || !result.filePath) return null
  const withoutExtension = result.filePath.replace(/\.blockout$/i, '')
  const name = sanitizeName(basename(withoutExtension))
  const folder = join(dirname(withoutExtension), `${name}.blockout`)
  await mkdir(folder, { recursive: true })
  await mkdir(join(folder, 'assets'), { recursive: true })
  await mkdir(join(folder, 'exports'), { recursive: true })
  openedFolders.add(resolve(folder))
  return { folder, name }
})

ipcMain.handle('dialog:openProject', async (e) => {
  assertMainSender(e)
  if (process.env.BLOCKOUT_SMOKE_DIR) {
    const folder = join(process.env.BLOCKOUT_SMOKE_DIR, 'Smoke.blockout')
    openedFolders.add(resolve(folder))
    return folder
  }
  if (!mainWindow) return null
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Blockout Project',
    properties: ['openDirectory'],
    message: 'Choose a .blockout project folder'
  })
  if (result.canceled || result.filePaths.length === 0) return null
  openedFolders.add(resolve(result.filePaths[0]!))
  return result.filePaths[0]
})

/** Fork: the recent list; a scripted run without a config folder of its own never touches the user's. */
const RECENT_FILE = process.env.BLOCKOUT_SMOKE_DIR?.trim() && !process.env.BLOCKOUT_CONFIG_DIR?.trim() ? null : resolveConfigPath('recent.json')
const remember = (folder: string): void => {
  if (RECENT_FILE) void rememberRecent(RECENT_FILE, folder).catch((err: Error) => console.warn(`[blockout] recent projects: ${err.message}`))
}

ipcMain.handle('project:recent', async (e) => {
  assertMainSender(e)
  return RECENT_FILE ? listRecent(RECENT_FILE) : []
})

ipcMain.handle('project:openRecent', async (e, folder: unknown) => {
  assertMainSender(e)
  const wanted = requireStringArg(folder, 'folder')
  const known = RECENT_FILE ? (await listRecent(RECENT_FILE)).find((r) => isSamePath(r.folder, wanted)) : undefined
  if (!known) return null
  openedFolders.add(known.folder)
  return known.folder
})

ipcMain.handle('project:forgetRecent', async (e, folder: unknown) => {
  assertMainSender(e)
  if (RECENT_FILE) await forgetRecent(RECENT_FILE, requireStringArg(folder, 'folder'))
})

ipcMain.handle('dialog:pickFile', async (e, filters: { name: string; extensions: string[] }[]) => {
  assertMainSender(e)
  if (!mainWindow) return null
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
})

ipcMain.handle('project:save', async (e, folder: string, json: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  if (typeof json !== 'string') throw new Error('Invalid project payload')
  await mkdir(base, { recursive: true })
  // Fork: atomic sibling temp file + fsync + rename so a crash mid-save never corrupts project.json.
  await atomicWrite(join(base, 'project.json'), json)
  remember(base)
  return true
})

ipcMain.handle('project:saveBackup', async (e, folder: string, json: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  if (typeof json !== 'string') throw new Error('Invalid backup payload')
  await mkdir(join(base, '.autosave'), { recursive: true })
  await atomicWrite(join(base, '.autosave', 'project.autosave.json'), json)
  return true
})

ipcMain.handle('project:load', async (e, folder: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  const main = join(base, 'project.json')
  const backup = join(base, '.autosave', 'project.autosave.json')
  const out: {
    json: string | null
    backupJson: string | null
    backupNewer: boolean
    folder: string
  } = { json: null, backupJson: null, backupNewer: false, folder }
  let mainTime = 0
  let backupTime = 0
  try {
    out.json = await readFile(main, 'utf-8')
    mainTime = (await stat(main)).mtimeMs
  } catch {}
  try {
    out.backupJson = await readFile(backup, 'utf-8')
    backupTime = (await stat(backup)).mtimeMs
  } catch {}
  // A meaningfully-newer autosave means the app died with unsaved work.
  out.backupNewer = backupTime > mainTime + 1500 && out.backupJson !== out.json
  if (out.json || out.backupJson) remember(base)
  return out
})

ipcMain.handle('project:importAsset', async (e, folder: string, sourcePath: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  const src = requireStringArg(sourcePath, 'sourcePath')
  const assetsDir = join(base, 'assets')
  await mkdir(assetsDir, { recursive: true })
  const name = uniqueImportFilename(src)
  const dest = join(assetsDir, name)
  await copyFile(src, dest)
  return { relativePath: `assets/${name}`, name: uniqueImportDisplayName(src) }
})

// Copy an external Gaussian-splat / photogrammetry scan into the open
// project's scans/ folder. The scan stays with the project so it can be
// served over the relative-path bridge and travels with the .blockout folder.
ipcMain.handle('scan:import', async (e, folder: string, sourcePath: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  const src = requireStringArg(sourcePath, 'sourcePath')
  // Fork: validate scan format and sanitize filename before copying into scans/.
  assertAllowedExtension(src, SCAN_EXTENSIONS, 'scan')
  const scansDir = join(base, 'scans')
  await mkdir(scansDir, { recursive: true })
  const name = uniqueImportFilename(src)
  const dest = join(scansDir, name)
  await copyFile(src, dest)
  // Posix-style so the stored doc stays portable across macOS/Windows.
  return { relativePath: `scans/${name}`, name: uniqueImportDisplayName(src) }
})

// Copy an external reference clip into the open project's refs/ folder. Used by
// the set_reference control action (Motion Previs Studio handoff) so a solved
// reference video lives alongside the project and can be served relative-path.
ipcMain.handle('project:importReference', async (e, folder: string, sourcePath: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  const src = requireStringArg(sourcePath, 'sourcePath')
  // Fork: validate video extension before copying into refs/.
  assertAllowedExtension(src, REFERENCE_VIDEO_EXTENSIONS, 'reference video')
  const refsDir = join(base, 'refs')
  await mkdir(refsDir, { recursive: true })
  const name = uniqueImportFilename(src)
  const dest = join(refsDir, name)
  await copyFile(src, dest)
  return { relativePath: `refs/${name}`, name: uniqueImportDisplayName(src) }
})

// Fork (sound): copy a sound file into the project's sounds/ folder (reusing an identical copy).
ipcMain.handle('project:importSound', (e, folder: string, sourcePath: string) => {
  assertMainSender(e)
  const base = assertOpenProject(folder)
  const src = requireStringArg(sourcePath, 'sourcePath')
  return importSoundFile(base, src)
})

// Fork (project-cast): copy a character or held-prop model into the open project's cast/ folder.
ipcMain.handle(
  'project:importCast',
  async (
    e,
    folder: string,
    sourcePath: string,
    opts?: { fromMocap?: boolean; filename?: string }
  ) => {
    assertMainSender(e)
    const base = assertOpenProject(folder)
    const rawSrc = requireStringArg(sourcePath, 'sourcePath')
    const srcFull = opts?.fromMocap
      ? mocapLibraryPath(mocapLibraryDir(), rawSrc)
      : resolve(rawSrc)
    if (!srcFull) throw new Error('sourcePath escapes the mocap library')
    assertAllowedExtension(srcFull, CAST_EXTENSIONS, 'cast model')
    const preferred = typeof opts?.filename === 'string' && opts.filename.trim() ? basename(opts.filename.trim()) : basename(srcFull)
    const safeName = sanitizeName(preferred)
    if (!safeName || safeName === '.' || safeName === '..') throw new Error('invalid target cast filename')
    assertAllowedExtension(safeName, CAST_EXTENSIONS, 'cast model')
    const castDir = join(base, 'cast')
    await mkdir(castDir, { recursive: true })
    const dest = join(castDir, safeName)
    if (!isPathInsideOrEqual(dest, castDir)) throw new Error('target cast path escapes cast/')
    if (!isSamePath(srcFull, dest)) await copyFile(srcFull, dest)
    const info = await stat(dest)
    return { relativePath: `cast/${safeName}`, bytes: info.size }
  }
)

// Fork (project-cast): read a cast manifest JSON file (characters/props/clips metadata only).
ipcMain.handle('cast:readManifest', async (e, manifestPath: string) => {
  assertMainSender(e)
  const full = resolve(requireStringArg(manifestPath, 'manifestPath'))
  const parsed = JSON.parse(await readFile(full, 'utf-8')) as { characters?: unknown; props?: unknown; clips?: unknown }
  return {
    characters: sanitizeCastCharacters(parsed?.characters),
    props: sanitizeCastProps(parsed?.props),
    clips: sanitizeCastClips(parsed?.clips)
  }
})

ipcMain.handle('file:readAbsolute', async (e, folder: string, relativePath: string) => {
  assertMainSender(e)
  // Only serve files inside the open project folder (resolve + separator check
  // so "/a/b" can't leak "/a/bad" and "../" can't escape).
  const base = assertOpenProject(folder)
  const portablePath = normalizeProjectRelativePath(requireStringArg(relativePath, 'relativePath'))
  if (!portablePath) throw new Error('path must be relative to the project folder')
  const full = resolve(base, ...portablePath.split('/'))
  if (!isPathInsideOrEqual(full, base)) throw new Error('path escapes project folder')
  const data = await readFile(full)
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
})

ipcMain.handle('shell:showFolder', async (e, path: string) => {
  assertMainSender(e)
  const safePath = assertInsideOpenProject(path, 'path')
  shell.showItemInFolder(safePath)
})

ipcMain.handle('shell:openExternal', async (e, url: string) => {
  assertMainSender(e)
  if (typeof url !== 'string' || !isAllowedExternalUrl(url, EXTERNAL_LINK_ALLOWLIST)) return false
  await shell.openExternal(url)
  return true
})

/* ------------------------------ export jobs ----------------------------- */

interface ExportJob {
  ffmpeg: ChildProcess
  /** Attached immediately after spawn so cancellation can await the real close event. */
  closed: Promise<void>
  outPath: string
  framesExpected: number
  framesReceived: number
  /** Set when ffmpeg dies or its stdin errors — writes must stop failing loudly, not crash. */
  dead: boolean
  deadReason: string
}

const jobs = new Map<string, ExportJob>()

ipcMain.handle(
  'export:begin',
  async (
    e,
    jobId: string,
    outPath: string,
    opts: { fps: number; width: number; height: number; framesExpected: number; maxKbps?: number }
  ) => {
    assertMainSender(e)
    const id = requireStringArg(jobId, 'jobId')
    const safeOut = assertInsideOpenProject(outPath, 'outPath')
    const ffmpegPath = await resolveFfmpeg()
    await mkdir(dirname(safeOut), { recursive: true })
    // Raw RGBA in: byte-deterministic (no per-frame PNG encode) and fast.
    // Fork: BT.709 matrix and VUI tags on every libx264 output (export-args.ts).
    const args = buildFfmpegEncodeArgs(safeOut, opts)
    let child: ChildProcess
    try {
      child = spawn(ffmpegPath, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
    } catch (err) {
      throw new Error(friendlyFfmpegError(err))
    }
    let finished = false
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
    let stderrTail = ''
    child.stderr?.on('data', (d: Buffer) => {
      stderrTail = (stderrTail + d.toString()).slice(-4000)
    })
    const job: ExportJob = {
      ffmpeg: child,
      closed,
      outPath: safeOut,
      framesExpected: opts.framesExpected,
      framesReceived: 0,
      dead: false,
      deadReason: ''
    }
    jobs.set(id, job)
    const finish = (code: number, message?: string): void => {
      if (finished) return
      finished = true
      job.dead = true
      job.deadReason = job.deadReason || message || `ffmpeg exited ${code}`
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('export:closed', id, code, stderrTail || job.deadReason)
      }
      jobs.delete(id)
    }
    // If ffmpeg exits or its pipe breaks mid-stream (disk full, encoder
    // error, missing binary), later writes would raise unhandled EPIPE and
    // take down the main process — absorb it and mark the job dead instead.
    child.stdin?.on('error', (err) => {
      job.dead = true
      job.deadReason = `encoder pipe error: ${String(err)}`
    })
    child.on('close', (code) => finish(code ?? -1))
    child.on('error', (err) => {
      const reason = friendlyFfmpegError(err)
      job.dead = true
      job.deadReason = reason
      finish(-1, reason)
    })
    return true
  }
)

ipcMain.handle('export:frame', async (e, jobId: string, frame: ArrayBuffer) => {
  assertMainSender(e)
  const id = requireStringArg(jobId, 'jobId')
  const job = jobs.get(id)
  if (!job) throw new Error(`no export job ${id}`)
  if (job.dead) throw new Error(job.deadReason || 'encoder terminated')
  job.framesReceived++
  const buf = Buffer.from(frame)
  const stdin = job.ffmpeg.stdin!
  if (!stdin.write(buf)) {
    // Wait for drain, but never hang if the pipe dies while parked.
    await new Promise<void>((resolve) => {
      const done = (): void => {
        stdin.removeListener('drain', done)
        stdin.removeListener('error', done)
        stdin.removeListener('close', done)
        resolve()
      }
      stdin.once('drain', done)
      stdin.once('error', done)
      stdin.once('close', done)
    })
    if (job.dead) throw new Error(job.deadReason || 'encoder terminated')
  }
  return true
})

ipcMain.handle('export:end', async (e, jobId: string) => {
  assertMainSender(e)
  const job = jobs.get(requireStringArg(jobId, 'jobId'))
  if (!job) return false
  job.ffmpeg.stdin?.end()
  return true
})

ipcMain.handle('export:cancel', async (e, jobId: string) => {
  assertMainSender(e)
  const job = jobs.get(requireStringArg(jobId, 'jobId'))
  if (!job) return false
  job.dead = true
  job.deadReason = 'cancelled'
  await terminateProcessTree(job.ffmpeg)
  await job.closed
  await rm(job.outPath, { force: true })
  return true
})

ipcMain.handle('export:writeFile', async (e, path: string, data: ArrayBuffer | string) => {
  assertMainSender(e)
  const safePath = assertInsideOpenProject(path, 'path')
  await mkdir(dirname(safePath), { recursive: true })
  if (typeof data === 'string') await writeFile(safePath, data, 'utf-8')
  else await writeFile(safePath, Buffer.from(data))
  return true
})

ipcMain.handle(
  'export:concat',
  async (e, outPath: string, inputPaths: string[]) => {
    assertMainSender(e)
    const safeOut = assertInsideOpenProject(outPath, 'outPath')
    if (!Array.isArray(inputPaths)) throw new Error('inputPaths must be an array')
    const safeInputs = inputPaths.map((p, i) => assertInsideOpenProject(p, `inputPaths[${i}]`))
    const ffmpegPath = await resolveFfmpeg()
    await mkdir(dirname(safeOut), { recursive: true })
    const listPath = join(dirname(safeOut), `.concat-${randomUUID().slice(0, 8)}.txt`)
    const listBody = safeInputs.map(ffmpegConcatEntry).join('\n')
    await writeFile(listPath, listBody, 'utf-8')
    // Stream copy (-c copy) preserves BT.709 VUI tags from the encoded shot MP4s.
    const result = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      let child: ChildProcess
      try {
        child = spawn(ffmpegPath, [
          '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', safeOut
        ], { windowsHide: true })
      } catch (err) {
        resolve({ ok: false, error: friendlyFfmpegError(err) })
        return
      }
      let err = ''
      child.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)))
      child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: err }))
      child.on('error', (e2) => resolve({ ok: false, error: friendlyFfmpegError(e2) }))
    })
    try {
      await rm(listPath)
    } catch {}
    return result
  }
)

/* ---------------------------- AI reference ------------------------------ */

ipcMain.handle('ai:analyzeReference', async (e, filePath: string) => {
  assertMainSender(e)
  const src = requireStringArg(filePath, 'filePath')
  const { analyzeReference } = await import('./analyze')
  return analyzeReference(src)
})

/* Smoke-test hook: allows Playwright to drive export without dialogs. */
ipcMain.handle('app:versions', (e) => {
  assertMainSender(e)
  return {
    app: APP_VERSION,
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
    productName: app.getName()
  }
})
