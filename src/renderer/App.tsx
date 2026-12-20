// Modified for cross-platform Windows support, the fork's Clara button and narrow layout, one viewport across the modes, and panels that fold away in 2026; see MODIFICATIONS.md.
/**
 * App shell: welcome screen, titlebar with the three-mode switch, the
 * Stage/Shoot/Deliver layouts, global keyboard map, and autosave.
 */

import { useCallback, useEffect } from 'react'
import { useStore, currentProjectJson } from './store'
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

function Welcome(): JSX.Element {
  const newProject = useStore((s) => s.newProject)
  const loadFromJson = useStore((s) => s.loadFromJson)
  const toast = useStore((s) => s.toast)

  const onNew = useCallback(async () => {
    const project = await window.blockout.newProjectDialog()
    if (!project) return
    const { folder, name } = project
    newProject(folder, name)
    const json = currentProjectJson()
    if (json) await window.blockout.saveProject(folder, json)
  }, [newProject])

  const onOpen = useCallback(async () => {
    const folder = await window.blockout.openProjectDialog()
    if (!folder) return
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
      const json = currentProjectJson()
      if (json) void window.blockout.saveBackup(folder, json)
    }, 60_000)
    return () => clearInterval(interval)
  }, [hasDoc, folder])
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
      if (meta && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        s.undo()
      } else if (meta && (e.key === 'Z' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault()
        s.redo()
      } else if (meta && e.key === 's') {
        e.preventDefault()
        const json = currentProjectJson()
        if (json && s.projectFolder) {
          void window.blockout.saveProject(s.projectFolder, json).then(() => s.markSaved())
        }
      } else if (e.key === ' ') {
        e.preventDefault()
        s.setPlaying(!s.playing)
      } else if (e.key === 'm' || e.key === 'M') {
        if (s.mode === 'shoot' && s.selection) s.setDroppingMarks(!s.droppingMarks)
      } else if (e.key === 'c' || e.key === 'C') {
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
  const markSaved = useStore((s) => s.markSaved)
  const folder = useStore((s) => s.projectFolder)
  const narrow = useNarrowLayout()
  const panels = useOverlayPanels(narrow)
  const appClass = `app ${PLATFORM_CLASS}${narrow ? ' narrow' : ''}`
  // Fork (Lior's test): every panel folds away from a titlebar toggle, at any width.
  const sidePanels = mode !== 'deliver'
  const mainClass = `main${narrow ? '' : `${panels.left ? '' : ' no-left'}${panels.right ? '' : ' no-right'}`}`

  useAutosave()
  useKeyboard()
  useSoundPlayer()

  const onSave = useCallback(async () => {
    const json = currentProjectJson()
    if (json && folder) {
      await window.blockout.saveProject(folder, json)
      markSaved()
    }
  }, [folder, markSaved])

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
