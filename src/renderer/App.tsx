// Modified for cross-platform Windows support, the fork's Clara button and narrow layout, one viewport across the modes, and panels that fold away in 2026; see MODIFICATIONS.md.
/**
 * App shell: welcome screen, titlebar with the three-mode switch, the
 * Stage/Shoot/Deliver layouts, global keyboard map, and autosave.
 */

import { useCallback, useEffect, useState } from 'react'
import { useStore, currentProjectJson } from './store'
import { saveOpenProject } from './save'
import { markLanes } from '@engine/marks'
import { STEP_KEYS, stepped } from './step'
import { ViewportPortal, ViewportSlot } from './viewport/ViewportSlot' // fork (main-thread): one Viewport across the modes
import { Library } from './panels/Library'
import { Inspector } from './panels/Inspector'
import { ProjectRail } from './panels/ProjectRail'
import { Timeline } from './panels/Timeline'
import { DeliverPanel } from './panels/DeliverPanel'
import { Toasts } from './panels/Toasts'
import { useSoundPlayer } from './sound/use-sound' // fork (sound)
import { HelpOverlay, BlockingCoach } from './panels/Help'
import { ClaraButton } from './panels/ClaraButton'
import { useNarrowLayout, useOverlayPanels, PanelToggle } from './layout/narrow'
import logoUrl from './assets/logo.png'
import { DISTRIBUTION } from '../shared/distribution'

const PLATFORM_CLASS = `platform-${window.blockout.platform.platform}`

function CreditLink({ url, children }: { url: string; children: string }): JSX.Element {
  return (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault()
        void window.blockout.openExternal(url)
      }}
      style={{ color: 'var(--accent)', textDecoration: 'none', cursor: 'pointer' }}
      onMouseEnter={(e) => (e.currentTarget.style.textDecoration = 'underline')}
      onMouseLeave={(e) => (e.currentTarget.style.textDecoration = 'none')}
    >
      {children}
    </a>
  )
}

export function Credits({ compact = false }: { compact?: boolean }): JSX.Element {
  return (
    <div
      style={{
        color: 'var(--text-faint)',
        fontSize: compact ? 10 : 12,
        textAlign: 'center',
        lineHeight: 1.6,
        padding: compact ? '10px 12px' : 0
      }}
    >
      Created by Sam Wasserman
      {compact ? <br /> : ' · '}
      <CreditLink url="https://wassermanproductions.com">wassermanproductions.com</CreditLink>
      {' · '}
      <CreditLink url="https://wasserman.ai">wasserman.ai</CreditLink>
      {!compact && (
        <>
          <br />
          Open source under Apache-2.0 — keep this credit when using or forking.
          {DISTRIBUTION.maintainerCredit && (
            <>
              <br />
              {DISTRIBUTION.maintainerCredit}
            </>
          )}
        </>
      )}
    </div>
  )
}

/** Fork: the projects opened last, one click away. */
function RecentProjects({ onOpen }: { onOpen: (folder: string) => Promise<void> }): JSX.Element | null {
  const [recent, setRecent] = useState<{ folder: string; name: string; openedAt: number }[]>([])
  const refresh = useCallback(() => void window.blockout.recentProjects().then(setRecent, () => setRecent([])), [])
  useEffect(refresh, [refresh])
  if (recent.length === 0) return null
  const open = async (folder: string): Promise<void> => {
    const opened = await window.blockout.openRecentProject(folder)
    if (opened) return onOpen(opened)
    useStore.getState().toast('That project is no longer there.', 'error')
    refresh()
  }
  return (
    <div className="recent-projects">
      <div className="panel-title">Recent projects</div>
      {recent.map((r) => (
        <div key={r.folder} className="recent-project">
          <button onClick={() => void open(r.folder)} title={r.folder}>
            <span className="recent-name">{r.name}</span>
            <span className="recent-where">{r.folder.replace(/[\\/][^\\/]+$/, '')}</span>
            <span className="recent-when">{new Date(r.openedAt).toLocaleDateString()}</span>
          </button>
          <button className="recent-forget" title="Take it off this list (the project stays on disk)" onClick={() => void window.blockout.forgetRecentProject(r.folder).then(refresh)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}

function Welcome(): JSX.Element {
  const newProject = useStore((s) => s.newProject)
  const loadFromJson = useStore((s) => s.loadFromJson)
  const toast = useStore((s) => s.toast)

  const onNew = useCallback(async () => {
    const project = await window.blockout.newProjectDialog()
    if (!project) return
    const { folder, name } = project
    newProject(folder, name)
    await saveOpenProject()
  }, [newProject])

  const openFolder = useCallback(async (folder: string) => {
    const { json, backupJson, backupNewer } = await window.blockout.loadProject(folder)
    if (!json && !backupJson) {
      toast('No project.json found in that folder.', 'error')
      return
    }
    // A meaningfully-newer autosave means the app died with unsaved work —
    // restore it (undo history is fresh either way; ⌘S makes it permanent).
    if (backupNewer && backupJson && loadFromJson(folder, backupJson)) {
      toast('Restored unsaved work from the autosave backup — Save to keep it.', 'success')
      return
    }
    if (json && loadFromJson(folder, json)) return
    if (backupJson && loadFromJson(folder, backupJson)) {
      toast('Recovered from autosave backup.', 'success')
    }
  }, [loadFromJson, toast])
  const onOpen = useCallback(async () => {
    const folder = await window.blockout.openProjectDialog()
    if (folder) await openFolder(folder)
  }, [openFolder])

  return (
    <div className="welcome">
      <img
        src={logoUrl}
        alt="Blockout"
        style={{ width: 260, height: 260, objectFit: 'contain', borderRadius: 16, marginBottom: -8 }}
      />
      <p>
        Stage a scene, choreograph camera and character blocking with marks, and export
        motion-reference packages for AI video generators.
      </p>
      <div className="actions">
        <button className="btn primary" onClick={onNew}>
          New Project
        </button>
        <button className="btn" onClick={onOpen}>
          Open Project…
        </button>
        <button className="btn" onClick={() => useStore.getState().setHelpOpen(true)}>
          ? Tutorial
        </button>
      </div>
      <RecentProjects onOpen={openFolder} />
      <Credits />
    </div>
  )
}

function useAutosave(): void {
  // Depend on WHETHER a doc is open, not on the doc object — every mutation
  // replaces the doc, and re-arming a 60s timer on each edit means autosave
  // never fires for anyone actively working (the exact crash window it
  // exists to cover). The tick reads the latest doc from the store.
  const hasDoc = useStore((s) => s.doc !== null)
  const folder = useStore((s) => s.projectFolder)

  useEffect(() => {
    if (!hasDoc || !folder) return
    const interval = setInterval(() => {
      // Fork: a saved project needs no backup (and a newer one would offer to restore it).
      const json = useStore.getState().dirty ? currentProjectJson() : null
      if (json) void window.blockout.saveBackup(folder, json).catch((e: Error) => console.warn(`[autosave] ${e.message}`))
    }, 60_000)
    return () => clearInterval(interval)
  }, [hasDoc, folder])
}

/** Fork: main asks before the window closes with unsaved work (main/close-guard.ts). */
function useCloseQuestion(): void {
  useEffect(() => {
    const offCheck = window.blockout.onCloseCheck((id) => window.blockout.replyCloseCheck(id, { dirty: !!useStore.getState().doc && useStore.getState().dirty }))
    const offSave = window.blockout.onCloseSave((id) => void saveOpenProject().then((r) => window.blockout.replyCloseSave(id, r)))
    return () => {
      offCheck()
      offSave()
    }
  }, [])
}

function useKeyboard(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      if (!s.doc) return
      const inField =
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.activeElement instanceof HTMLSelectElement
      if (inField) return

      const meta = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase() // Fork: Caps Lock turned undo into redo and dropped save
      if (meta && key === 'z' && !e.shiftKey) {
        e.preventDefault()
        s.undo()
      } else if (meta && key === 'z') {
        e.preventDefault()
        s.redo()
      } else if (meta && key === 's') {
        e.preventDefault()
        void saveOpenProject()
      } else if (meta && key === 'c' && s.copySelectedMarks()) {
        e.preventDefault()
      } else if (meta && key === 'v' && s.mode === 'shoot') {
        e.preventDefault()
        s.pasteCopiedMarks()
      } else if (STEP_KEYS.has(e.key) && !meta && !e.altKey && s.shot()) {
        // Fork (editing): step the playhead: a frame, a second with Shift, to a mark, to an end.
        e.preventDefault()
        s.setPlaying(false)
        s.setTime(stepped(e.key, e.shiftKey, s.time, s.shot()!, markLanes(s.scene(), s.shotId), s.selection))
      } else if (e.key === ' ') {
        e.preventDefault()
        s.setPlaying(!s.playing)
      } else if (e.key === 'm' || e.key === 'M') {
        if (s.mode === 'shoot' && s.selection) s.setDroppingMarks(!s.droppingMarks)
      } else if (!meta && key === 'c') {
        // Toggle everywhere except Deliver (which is always the shot view) —
        // being stuck in look-through with no exit was a real trap.
        if (s.mode !== 'deliver') s.setLookThrough(!s.lookThrough)
      } else if (e.key === '?') {
        s.setHelpOpen(!s.helpOpen)
      } else if (e.key === 'Escape') {
        if (s.helpOpen) {
          s.setHelpOpen(false)
          return
        }
        s.setPlacingAsset(null)
        s.setPlacingSequence(null)
        s.setPlacingChoreography(null)
        s.setDroppingMarks(false)
        s.setSelection(null)
      } else if (e.key >= '1' && e.key <= '9') {
        // Jump to camera mark N.
        const shot = s.shot()
        const idx = Number(e.key) - 1
        const mark = shot ? [...shot.camera.marks].sort((a, b) => a.time - b.time)[idx] : undefined
        if (mark) s.setTime(mark.time)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function App(): JSX.Element {
  const doc = useStore((s) => s.doc)
  const mode = useStore((s) => s.mode)
  const setMode = useStore((s) => s.setMode)
  const dirty = useStore((s) => s.dirty)
  const narrow = useNarrowLayout()
  const panels = useOverlayPanels(narrow)
  const appClass = `app ${PLATFORM_CLASS}${narrow ? ' narrow' : ''}`
  // Fork (Lior's test): every panel folds away from a titlebar toggle, at any width.
  const sidePanels = mode !== 'deliver'
  const mainClass = `main${narrow ? '' : `${panels.left ? '' : ' no-left'}${panels.right ? '' : ' no-right'}`}`

  useAutosave()
  useKeyboard()
  useCloseQuestion()
  useSoundPlayer()

  const onSave = useCallback(() => void saveOpenProject(), [])

  if (!doc) {
    return (
      <div className={appClass}>
        <div className="titlebar">
          <span className="app-name">BLOCKOUT</span>
        </div>
        <Welcome />
        <Toasts />
        <HelpOverlay />
      </div>
    )
  }

  return (
    <div className={appClass}>
      <div className="titlebar">
        {sidePanels && <PanelToggle side="left" panels={panels} />}
        <span className="app-name">BLOCKOUT</span>
        <span className="doc-name" style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          {doc.name}
          {dirty ? ' •' : ''}
        </span>
        <div className="mode-switch">
          <button className={mode === 'stage' ? 'active' : ''} onClick={() => setMode('stage')}>
            STAGE
          </button>
          <button className={mode === 'shoot' ? 'active' : ''} onClick={() => setMode('shoot')}>
            SHOOT
          </button>
          <button className={mode === 'deliver' ? 'active' : ''} onClick={() => setMode('deliver')}>
            DELIVER
          </button>
        </div>
        <button className="btn small" onClick={onSave}>
          Save
        </button>
        <button
          className="btn small"
          title="Help: quick start, how-do-I answers, shortcuts (?)"
          onClick={() => useStore.getState().setHelpOpen(true)}
        >
          {narrow ? '?' : '? Help'}
        </button>
        <ClaraButton />
        {mode === 'shoot' && <PanelToggle side="timeline" panels={panels} />}
        <PanelToggle side={sidePanels ? 'right' : 'deliver'} panels={panels} />
      </div>

      {mode === 'deliver' ? (
        <div className={`deliver-layout${panels.deliver ? '' : ' no-panel'}`}>
          <div className="deliver-preview">
            <ViewportSlot />
          </div>
          <DeliverPanel />
        </div>
      ) : (
        <div className={mainClass}>
          <div className={`panel${panels.left ? ' open' : ' collapsed'}`}>
            <ProjectRail />
            {mode === 'stage' && <Library />}
            <Credits compact />
          </div>
          <div className="center-column">
            <div className="viewport-wrap">
              <ViewportSlot />
            </div>
            {mode === 'shoot' && (
              <div className={`timeline-slot${panels.timeline ? '' : ' collapsed'}`}>
                <Timeline />
              </div>
            )}
          </div>
          <div className={`panel right${panels.right ? ' open' : ' collapsed'}`}>
            <Inspector />
          </div>
        </div>
      )}
      <ViewportPortal />
      <Toasts />
      <HelpOverlay />
      <BlockingCoach />
    </div>
  )
}
