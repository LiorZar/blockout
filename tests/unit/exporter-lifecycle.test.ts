// Fork tests (2026): renderPassToMp4 error cleanup (Item 7), late cancel and animatic lock (Item 14).

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject } from '@engine/schema'

const storeState: Record<string, unknown> = {
  doc: null,
  sceneId: null,
  shotId: null,
  projectFolder: '/proj',
  time: 0,
  exportProgress: { running: false, label: '', frame: 0, totalFrames: 0, cancelRequested: false },
  scene: () => (storeState.doc as { scenes: unknown[] } | null)?.scenes[0] ?? null,
  shot: () => {
    const sc = (storeState.doc as { scenes: { shots: { id: string }[] }[] } | null)?.scenes[0]
    return sc?.shots.find((sh) => sh.id === storeState.shotId) ?? sc?.shots[0] ?? null
  },
  selectShot: (id: string) => {
    storeState.shotId = id
  },
  setExportProgress: vi.fn((patch: Record<string, unknown>) => {
    storeState.exportProgress = { ...(storeState.exportProgress as Record<string, unknown>), ...patch }
    runningHistory.push(Boolean((storeState.exportProgress as { running: boolean }).running))
  })
}

let runningHistory: boolean[] = []

vi.mock('../../src/renderer/store', () => ({
  useStore: Object.assign(() => undefined, { getState: () => storeState })
}))

const renderFrameAt = vi.fn()
const renderTopDown = vi.fn()
const manager = {
  suspendLive: false,
  renderFrameAt,
  renderTopDown,
  computeShotDepthRange: () => [0, 10] as [number, number]
}

vi.mock('../../src/renderer/export/scene-access', () => ({
  getSceneManager: () => manager
}))

vi.mock('../../src/renderer/mocap/library', () => ({
  mocapReady: async () => true
}))

vi.mock('../../src/renderer/viewport/look', () => ({
  applyViewLook: () => {}
}))

vi.mock('three', () => ({
  PCFSoftShadowMap: 2,
  WebGLRenderer: class {
    shadowMap = { enabled: false, type: 0 }
    setPixelRatio() {}
    getContext() {
      return { RGBA: 0, UNSIGNED_BYTE: 0, readPixels: () => {} }
    }
  }
}))

const { exportShot, exportAnimatic } = await import('../../src/renderer/export/exporter')

let activeListeners = 0
let closedHandler: ((jobId: string, code: number, log: string) => void) | null = null
let blockoutMock: Record<string, ReturnType<typeof vi.fn>>

beforeEach(() => {
  runningHistory = []
  activeListeners = 0
  closedHandler = null
  renderFrameAt.mockClear()
  renderTopDown.mockClear()
  manager.suspendLive = false
  const doc = createProject('P')
  const shot = doc.scenes[0]!.shots[0]!
  shot.duration = 0.25
  shot.fps = 4
  storeState.doc = doc
  storeState.sceneId = doc.scenes[0]!.id
  storeState.shotId = shot.id
  storeState.exportProgress = { running: false, label: '', frame: 0, totalFrames: 0, cancelRequested: false }

  ;(globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({
      width: 0,
      height: 0,
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }))
    })
  }

  blockoutMock = {
    exportBegin: vi.fn(async () => true),
    exportFrame: vi.fn(async () => true),
    exportEnd: vi.fn(async (jobId: string) => {
      setTimeout(() => closedHandler?.(jobId, 0, ''), 0)
      return true
    }),
    exportCancel: vi.fn(async () => true),
    exportWriteFile: vi.fn(async () => true),
    exportConcat: vi.fn(async () => ({ ok: true })),
    onExportClosed: vi.fn((cb: typeof closedHandler) => {
      activeListeners++
      closedHandler = cb
      return () => {
        activeListeners--
        if (closedHandler === cb) closedHandler = null
      }
    })
  }
  ;(globalThis as unknown as { window: unknown }).window = { blockout: blockoutMock }
})

describe('exporter lifecycle', () => {
  it('unsubscribes close listener when exportBegin throws without calling exportCancel', async () => {
    blockoutMock.exportBegin!.mockRejectedValueOnce(new Error('ffmpeg missing'))
    const res = await exportShot({
      profileId: 'minimax-h3-max',
      passes: { clean: true, depth: false, normal: false },
      labels: 'off'
    })
    expect(res).toEqual({ ok: false, error: 'ffmpeg missing' })
    expect(blockoutMock.exportCancel).not.toHaveBeenCalled()
    expect(activeListeners).toBe(0)
  })

  it('cancels ffmpeg and unsubscribes listener when exportFrame throws mid-stream', async () => {
    blockoutMock.exportFrame!.mockRejectedValueOnce(new Error('EPIPE'))
    const res = await exportShot({
      profileId: 'minimax-h3-max',
      passes: { clean: true, depth: false, normal: false },
      labels: 'off'
    })
    expect(res).toEqual({ ok: false, error: 'EPIPE' })
    expect(blockoutMock.exportCancel).toHaveBeenCalledTimes(1)
    expect(activeListeners).toBe(0)
  })

  it('skips top-down and metadata writes when cancelled during stills', async () => {
    blockoutMock.exportWriteFile!.mockImplementationOnce(async () => {
      ;(storeState.exportProgress as { cancelRequested: boolean }).cancelRequested = true
      return true
    })
    const res = await exportShot({
      profileId: 'minimax-h3-max',
      passes: { clean: true, depth: false, normal: false },
      labels: 'stillsOnly'
    })
    expect(res).toEqual({ ok: false, error: 'cancelled' })
    expect(renderTopDown).not.toHaveBeenCalled()
    expect(blockoutMock.exportWriteFile).toHaveBeenCalledTimes(1)
  })

  it('keeps running=true across animatic shots and records concat failures', async () => {
    const doc = storeState.doc as { scenes: { shots: Record<string, unknown>[] }[] }
    const shot2 = { ...structuredClone(doc.scenes[0]!.shots[0]!), id: 'shot_2', name: '1B' }
    doc.scenes[0]!.shots.push(shot2)
    blockoutMock.exportConcat!.mockResolvedValueOnce({ ok: false, error: 'concat boom' })

    const res = await exportAnimatic('minimax-h3-max', '480p')
    expect(res).toEqual({ ok: false, error: 'concat boom' })
    expect((storeState.exportProgress as { running: boolean; error?: string }).running).toBe(false)
    expect((storeState.exportProgress as { error?: string }).error).toBe('concat boom')
    // Only the final transition should drop running to false.
    expect(runningHistory.slice(0, -1).every((r) => r === true)).toBe(true)
    expect(runningHistory[runningHistory.length - 1]).toBe(false)
  })
})
