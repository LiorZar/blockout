// Modified for cross-platform Windows support and the fork's Clara button, export file-size cap and mocap library in 2026; see MODIFICATIONS.md.
/**
 * Typed IPC bridge. The renderer sees exactly this surface as
 * window.blockout — nothing else from Node.
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ClaraView } from '../shared/clara-types'
import type { CastClipEntry } from '../engine/cast'
import type { MocapManifest, MocapManifestCharacter, MocapManifestProp } from '../shared/mocap-library'

export interface PlatformInfo {
  platform: 'macos' | 'windows' | 'linux'
  isMac: boolean
  primaryModifier: '⌘' | 'Ctrl'
  alternateModifier: '⌥' | 'Alt'
  showInFolderLabel: 'Reveal in Finder' | 'Show in Folder'
}

export interface BlockoutAPI {
  readonly platform: PlatformInfo
  newProjectDialog(): Promise<{ folder: string; name: string } | null>
  openProjectDialog(): Promise<string | null>
  /** Fork: the projects opened last, newest first; opening one lets the page read it (null when it is gone). */
  recentProjects(): Promise<{ folder: string; name: string; openedAt: number }[]>
  openRecentProject(folder: string): Promise<string | null>
  forgetRecentProject(folder: string): Promise<void>
  pickFile(filters: { name: string; extensions: string[] }[]): Promise<string | null>
  saveProject(folder: string, json: string): Promise<boolean>
  saveBackup(folder: string, json: string): Promise<boolean>
  loadProject(folder: string): Promise<{
    json: string | null
    backupJson: string | null
    backupNewer: boolean
    folder: string
  }>
  importAsset(folder: string, sourcePath: string): Promise<{ relativePath: string; name: string }>
  importScan(folder: string, sourcePath: string): Promise<{ relativePath: string; name: string }>
  importReference(folder: string, sourcePath: string): Promise<{ relativePath: string; name: string }>
  /** Fork (sound): copy a sound file into the project's sounds/ folder. */
  importSound(folder: string, sourcePath: string): Promise<{ relativePath: string; name: string }>
  /** Fork (project-cast): copy a character or prop GLB into the open project's cast/ folder. */
  importCastFile(
    folder: string,
    sourcePath: string,
    opts?: { fromMocap?: boolean; filename?: string }
  ): Promise<{ relativePath: string; bytes: number }>
  /** Fork (project-cast): read validated characters/props entries from an external cast manifest JSON. */
  readCastManifest(manifestPath: string): Promise<{ characters: MocapManifestCharacter[]; props: MocapManifestProp[]; clips: CastClipEntry[] }>
  /** Fork (sound): the path of a file dropped on the page (Electron 43 no longer gives File.path). */
  pathForFile(file: File): string
  readProjectFile(folder: string, relativePath: string): Promise<ArrayBuffer>
  showFolder(path: string): Promise<void>
  openExternal(url: string): Promise<boolean>
  exportBegin(
    jobId: string,
    outPath: string,
    opts: { fps: number; width: number; height: number; framesExpected: number; maxKbps?: number }
  ): Promise<boolean>
  exportFrame(jobId: string, png: ArrayBuffer): Promise<boolean>
  exportEnd(jobId: string): Promise<boolean>
  exportCancel(jobId: string): Promise<boolean>
  exportWriteFile(path: string, data: ArrayBuffer | string): Promise<boolean>
  exportConcat(outPath: string, inputPaths: string[]): Promise<{ ok: boolean; error?: string }>
  onExportClosed(cb: (jobId: string, code: number, log: string) => void): () => void
  versions(): Promise<{
    app: string
    electron: string
    node: string
    platform: NodeJS.Platform
    productName: string
  }>
  /** Stage presets: reusable staging setups saved in Blockout's platform config directory. */
  presetsList(): Promise<{ id: string; name: string; savedAt: string; entityCount: number }[]>
  presetSave(name: string, json: string): Promise<{ ok: boolean; id?: string; error?: string }>
  presetLoad(id: string): Promise<string | null>
  presetDelete(id: string): Promise<boolean>
  /** Fork: the local Mixamo library (null without one) and its files (confined to it). */
  mocapList(): Promise<MocapManifest | null>
  mocapRead(relativePath: string): Promise<ArrayBuffer>
  /** Fork: unsaved-changes close guard bridge between main and renderer. */
  onCloseCheck(cb: (requestId: string) => void): () => void
  replyCloseCheck(requestId: string, result: { dirty: boolean }): void
  onCloseSave(cb: (requestId: string) => void): () => void
  replyCloseSave(requestId: string, result: { ok: boolean; error?: string }): void
  /** Agent control server (MCP): renderer receives actions, replies with results. */
  onControlInvoke(
    cb: (id: string, action: string, params: unknown) => void
  ): () => void
  /** Fork: fired when an HTTP MCP / control caller disconnects mid-export. */
  onControlCancel(cb: (id: string, action: string) => void): () => void
  controlResult(id: string, result: { ok: boolean; data?: unknown; error?: string }): void
  /** Clara, the separately installed assistant, docked from the titlebar. */
  clara: {
    getState(): Promise<ClaraView>
    toggle(folder: string | null): Promise<ClaraView>
    onState(cb: (view: ClaraView) => void): () => void
  }
  /** Analyze a reference image/video with Claude and return a scene layout. */
  analyzeReference(filePath: string): Promise<
    | {
        ok: true
        layout: {
          entities: {
            assetId: string
            x: number
            z: number
            rotationDeg: number
            pose: 'stand' | 'sit' | 'crouch' | 'lie' | 'gesture'
            label: string
            labelColor: string
            scale: number
          }[]
          lighting: 'day' | 'goldenHour' | 'night' | 'interiorWarm' | 'interiorCool' | 'club'
          camera: { x: number; y: number; z: number; panDeg: number; tiltDeg: number; focalLength: number }
          notes: string
        }
      }
    | { ok: false; error: string }
  >
}

const platform: PlatformInfo = {
  platform: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux',
  isMac: process.platform === 'darwin',
  primaryModifier: process.platform === 'darwin' ? '⌘' : 'Ctrl',
  alternateModifier: process.platform === 'darwin' ? '⌥' : 'Alt',
  showInFolderLabel: process.platform === 'darwin' ? 'Reveal in Finder' : 'Show in Folder'
}

const api: BlockoutAPI = {
  platform,
  newProjectDialog: () => ipcRenderer.invoke('dialog:newProject'),
  openProjectDialog: () => ipcRenderer.invoke('dialog:openProject'),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  openRecentProject: (folder) => ipcRenderer.invoke('project:openRecent', folder),
  forgetRecentProject: (folder) => ipcRenderer.invoke('project:forgetRecent', folder),
  pickFile: (filters) => ipcRenderer.invoke('dialog:pickFile', filters),
  saveProject: (folder, json) => ipcRenderer.invoke('project:save', folder, json),
  saveBackup: (folder, json) => ipcRenderer.invoke('project:saveBackup', folder, json),
  loadProject: (folder) => ipcRenderer.invoke('project:load', folder),
  importAsset: (folder, sourcePath) => ipcRenderer.invoke('project:importAsset', folder, sourcePath),
  importScan: (folder, sourcePath) => ipcRenderer.invoke('scan:import', folder, sourcePath),
  importReference: (folder, sourcePath) => ipcRenderer.invoke('project:importReference', folder, sourcePath),
  importSound: (folder, sourcePath) => ipcRenderer.invoke('project:importSound', folder, sourcePath),
  importCastFile: (folder, sourcePath, opts) => ipcRenderer.invoke('project:importCast', folder, sourcePath, opts),
  readCastManifest: (manifestPath) => ipcRenderer.invoke('cast:readManifest', manifestPath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  readProjectFile: (folder, rel) => ipcRenderer.invoke('file:readAbsolute', folder, rel),
  showFolder: (path) => ipcRenderer.invoke('shell:showFolder', path),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  exportBegin: (jobId, outPath, opts) => ipcRenderer.invoke('export:begin', jobId, outPath, opts),
  exportFrame: (jobId, png) => ipcRenderer.invoke('export:frame', jobId, png),
  exportEnd: (jobId) => ipcRenderer.invoke('export:end', jobId),
  exportCancel: (jobId) => ipcRenderer.invoke('export:cancel', jobId),
  exportWriteFile: (path, data) => ipcRenderer.invoke('export:writeFile', path, data),
  exportConcat: (outPath, inputPaths) => ipcRenderer.invoke('export:concat', outPath, inputPaths),
  onExportClosed: (cb) => {
    const listener = (_e: unknown, jobId: string, code: number, log: string) => cb(jobId, code, log)
    ipcRenderer.on('export:closed', listener)
    return () => ipcRenderer.removeListener('export:closed', listener)
  },
  presetsList: () => ipcRenderer.invoke('presets:list'),
  presetSave: (name, json) => ipcRenderer.invoke('presets:save', name, json),
  presetLoad: (id) => ipcRenderer.invoke('presets:load', id),
  presetDelete: (id) => ipcRenderer.invoke('presets:delete', id),
  mocapList: () => ipcRenderer.invoke('mocap:list'),
  mocapRead: (rel) => ipcRenderer.invoke('mocap:read', rel),
  onCloseCheck: (cb) => {
    const listener = (_e: unknown, requestId: string): void => cb(requestId)
    ipcRenderer.on('app:closeCheck', listener)
    return () => ipcRenderer.removeListener('app:closeCheck', listener)
  },
  replyCloseCheck: (requestId, result) => ipcRenderer.send('app:closeCheckResult', requestId, result),
  onCloseSave: (cb) => {
    const listener = (_e: unknown, requestId: string): void => cb(requestId)
    ipcRenderer.on('app:closeSave', listener)
    return () => ipcRenderer.removeListener('app:closeSave', listener)
  },
  replyCloseSave: (requestId, result) => ipcRenderer.send('app:closeSaveResult', requestId, result),
  onControlInvoke: (cb) => {
    const listener = (_e: unknown, id: string, action: string, params: unknown) =>
      cb(id, action, params)
    ipcRenderer.on('control:invoke', listener)
    return () => ipcRenderer.removeListener('control:invoke', listener)
  },
  onControlCancel: (cb) => {
    const listener = (_e: unknown, id: string, action: string): void => cb(id, action)
    ipcRenderer.on('control:cancel', listener)
    return () => ipcRenderer.removeListener('control:cancel', listener)
  },
  controlResult: (id, result) => ipcRenderer.send('control:result', id, result),
  clara: {
    getState: () => ipcRenderer.invoke('clara:getState'),
    toggle: (folder) => ipcRenderer.invoke('clara:toggle', folder),
    onState: (cb) => {
      const listener = (_e: unknown, view: ClaraView): void => cb(view)
      ipcRenderer.on('clara:state', listener)
      return () => ipcRenderer.removeListener('clara:state', listener)
    }
  },
  versions: () => ipcRenderer.invoke('app:versions'),
  analyzeReference: (filePath) => ipcRenderer.invoke('ai:analyzeReference', filePath)
}

contextBridge.exposeInMainWorld('blockout', api)
