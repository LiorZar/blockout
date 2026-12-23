// Fork tests (2026): 480p exportDims, export_shot defaults (H3 Max / profile-gated depth),
// control cancel wiring, busy error progress, and add_sound traversal rejection.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getProfile } from '@engine/profiles'
import { createProject } from '@engine/schema'

const storeState: Record<string, unknown> = {
  doc: null,
  sceneId: null,
  shotId: null,
  projectFolder: '/proj',
  time: 0,
  mode: 'stage',
  exportProgress: { running: false, label: '', frame: 0, totalFrames: 0, cancelRequested: false },
  scene: () => (storeState.doc as { scenes: unknown[] } | null)?.scenes[0] ?? null,
  shot: () => ((storeState.doc as { scenes: { shots: unknown[] }[] } | null)?.scenes[0]?.shots[0]) ?? null,
  setExportProgress: vi.fn((patch: Record<string, unknown>) => {
    storeState.exportProgress = { ...(storeState.exportProgress as Record<string, unknown>), ...patch }
  }),
  addSound: vi.fn((clip: unknown) => ({ id: 'snd_1', ...(clip as Record<string, unknown>) }))
}

vi.mock('../../src/renderer/store', () => ({
  useStore: Object.assign(() => undefined, { getState: () => storeState }),
  currentProjectJson: () => null,
  fightNotice: () => '',
  lastRoutineReport: () => ({ notes: [], warnings: [] }),
  lastSequenceCamera: () => null,
  refightShot: vi.fn(),
  releaseHeldBy: vi.fn(),
  routineFightStaged: () => null,
  slowFight: vi.fn(),
  slowRoutine: vi.fn(),
  solveInScene: vi.fn(),
  stageFightOffThread: vi.fn(),
  updateFightOffThread: vi.fn()
}))

vi.mock('../../src/renderer/export/scene-access', () => ({
  getSceneManager: () => ({ suspendLive: false, renderFrameAt: vi.fn(), renderTopDown: vi.fn(), computeShotDepthRange: () => [0, 10] })
}))

const mockExportShot = vi.fn(async () => ({ ok: true, packagePath: '/proj/exports/pkg' }))
const mockExportStill = vi.fn(async () => ({ ok: true, packagePath: '/proj/exports/frame.png' }))
const mockExportContact = vi.fn(async () => ({ ok: true, packagePath: '/proj/exports/sheet.png' }))
const mockExportAnimatic = vi.fn(async () => ({ ok: true, packagePath: '/proj/exports/anim.mp4' }))

vi.mock('../../src/renderer/export/exporter', async () => {
  const actual = await vi.importActual<typeof import('../../src/renderer/export/exporter')>(
    '../../src/renderer/export/exporter'
  )
  return {
    ...actual,
    exportShot: mockExportShot,
    exportStillAtPlayhead: mockExportStill,
    exportContactSheet: mockExportContact,
    exportAnimatic: mockExportAnimatic
  }
})

const { exportDims } = await import('../../src/renderer/export/exporter')
const { registerControlHandler } = await import('../../src/renderer/control/handler')

describe('exportDims 480p', () => {
  it('pins the short edge to 480 with even dimensions', () => {
    const h3 = getProfile('minimax-h3-max')
    expect(exportDims(h3, '16:9', '480p')).toEqual({ width: 854, height: 480 })
    expect(exportDims(h3, '9:16', '480p')).toEqual({ width: 480, height: 854 })
    expect(exportDims(h3, '1:1', '480p')).toEqual({ width: 480, height: 480 })
  })
})

describe('control handler upgrades', () => {
  let invokeCb: ((id: string, action: string, params: unknown) => void) | null = null
  let cancelCb: ((id: string, action: string) => void) | null = null
  let results: { id: string; result: { ok: boolean; data?: unknown; error?: string } }[] = []
  let importSoundMock: ReturnType<typeof vi.fn>
  let readProjectFileMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    invokeCb = null
    cancelCb = null
    results = []
    mockExportShot.mockClear()
    importSoundMock = vi.fn(async (_f: string, p: string) => ({ relativePath: `sounds/${p.split(/[\\/]/).pop()}`, name: 'sfx' }))
    readProjectFileMock = vi.fn(async () => new ArrayBuffer(4))
    const doc = createProject('P')
    delete (doc.settings as { defaultProfileId?: string }).defaultProfileId
    storeState.doc = doc
    storeState.sceneId = doc.scenes[0]!.id
    storeState.shotId = doc.scenes[0]!.shots[0]!.id
    storeState.exportProgress = { running: false, label: '', frame: 0, totalFrames: 0, cancelRequested: false }
    ;(globalThis as unknown as { window: unknown }).window = {
      blockout: {
        onControlInvoke: (cb: typeof invokeCb) => {
          invokeCb = cb
          return () => {}
        },
        onControlCancel: (cb: typeof cancelCb) => {
          cancelCb = cb
          return () => {}
        },
        controlResult: (id: string, result: { ok: boolean; data?: unknown; error?: string }) => {
          results.push({ id, result })
        },
        importSound: importSoundMock,
        readProjectFile: readProjectFileMock
      }
    }
  })

  const waitForResult = async (id: string) => {
    for (let i = 0; i < 50; i++) {
      const hit = results.find((r) => r.id === id)
      if (hit) return hit.result
      await new Promise((r) => setTimeout(r, 5))
    }
    throw new Error(`No result for ${id}`)
  }

  it('defaults export_shot to H3 Max with depth off, and keeps depth on for depthVideo profiles', async () => {
    const off = registerControlHandler()
    try {
      invokeCb!('1', 'export_shot', { resolution: '480p' })
      const r1 = await waitForResult('1')
      expect(r1.ok).toBe(true)
      expect(Object.keys(r1.data as object).sort()).toEqual(['packagePath', 'prompt', 'relativePath', 'warnings'])
      expect(mockExportShot).toHaveBeenLastCalledWith({
        profileId: 'minimax-h3-max',
        passes: { clean: true, depth: false, normal: false },
        labels: 'stillsOnly',
        resolution: '480p'
      })

      invokeCb!('2', 'export_shot', { profileId: 'ltx-2.3' })
      const r2 = await waitForResult('2')
      expect(r2.ok).toBe(true)
      expect(mockExportShot).toHaveBeenLastCalledWith({
        profileId: 'ltx-2.3',
        passes: { clean: true, depth: true, normal: false },
        labels: 'stillsOnly',
        resolution: 'auto'
      })
    } finally {
      off()
    }
  })

  it('respects an existing project saved defaultProfileId', async () => {
    ;(storeState.doc as { settings: { defaultProfileId?: string } }).settings.defaultProfileId = 'seedance-2'
    const off = registerControlHandler()
    try {
      invokeCb!('p1', 'export_shot', {})
      expect((await waitForResult('p1')).ok).toBe(true)
      expect(mockExportShot).toHaveBeenLastCalledWith(expect.objectContaining({ profileId: 'seedance-2' }))
    } finally {
      off()
    }
  })

  it('cancels the active export on control:cancel and names progress in busy refusals', async () => {
    let finishExport: (() => void) | undefined
    mockExportShot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          storeState.exportProgress = {
            running: true,
            label: 'Rendering reference pass…',
            frame: 12,
            totalFrames: 120,
            cancelRequested: false
          }
          finishExport = () => resolve({ ok: true, packagePath: '/proj/exports/pkg' })
        })
    )
    const off = registerControlHandler()
    try {
      invokeCb!('exp-1', 'export_shot', {})
      await new Promise((r) => setTimeout(r, 10))
      invokeCb!('edit-1', 'set_shot', { duration: 10 })
      const busy = await waitForResult('edit-1')
      expect(busy.ok).toBe(false)
      expect(busy.error).toContain('export_shot')
      expect(busy.error).toContain('12/120 frames')

      cancelCb!('exp-1', 'export_shot')
      expect((storeState.exportProgress as { cancelRequested: boolean }).cancelRequested).toBe(true)
      finishExport?.()
      await waitForResult('exp-1')
    } finally {
      off()
    }
  })

  it('rejects relative traversal in add_sound while allowing absolute imports', async () => {
    const off = registerControlHandler()
    try {
      invokeCb!('s1', 'add_sound', { path: '../other.wav' })
      const bad = await waitForResult('s1')
      expect(bad.ok).toBe(false)
      expect(bad.error).toMatch(/outside the project folder/)
      expect(importSoundMock).not.toHaveBeenCalled()

      invokeCb!('s2', 'add_sound', { path: '/tmp/hit.wav' })
      const ok = await waitForResult('s2')
      expect(ok.ok).toBe(true)
      expect(importSoundMock).toHaveBeenCalledWith('/proj', '/tmp/hit.wav')
    } finally {
      off()
    }
  })
})
