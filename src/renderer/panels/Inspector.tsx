// Modified for the fork (shared label palette, shot words box, pose-slider directions, held weapons, fight re-solve, camera-move subject hint, person body picker, mocap clip motions) in 2026; see MODIFICATIONS.md.
/**
 * Context-sensitive right panel. Content is driven by store.selection and the
 * current mode: nothing selected → scene/lighting/shot; an entity, the shot
 * camera, or a single mark → their editors. Every write goes through
 * store.mutate or a store action; angles are radians in the doc and shown as
 * degrees where a filmmaker expects degrees.
 */

import { useStore, refightShot, releaseHeldBy, toastRefight, selectedEntityIds } from '../store'
import { emit } from '../bus'
import { useState } from 'react'
import { SENSORS, LENS_SET } from '@engine/camera'
import { GAITS } from '@engine/gaits'
import { RIGS } from '@engine/rigs'
import { MOTION_PRESETS, type MotionPreset } from '@engine/motions'
import { cameraMoveListing } from '@engine/camera-moves'
import { SHARED_MOVE_CATEGORIES } from '@engine/camera-move-names'
import { pickFramingSubjectIds } from '@engine/framing'
import { ACTION_PRESETS } from '@engine/action-presets'
import { ShotEvaluator } from '@engine/evaluate'
import { newId } from '@engine/ids'
import { shotIn } from '@engine/shots' // fork: drafts too
import { getSceneManager } from '../export/scene-access'
import type {
  ActorMark,
  CameraMark,
  Entity,
  GaitId,
  LightingPresetId,
  RigId,
  SensorId,
  ShotSizeId,
  AspectId,
  ProjectDoc,
  Scene,
  Shot
} from '@engine/types'
import { LABEL_SWATCHES } from '@engine/palette'
import { allWeaponSpecs, canHoldWeapons, weaponSpec } from '@engine/weapons'
import { allAssets, assetSpec } from '@engine/assets'
import { assetListed, useMocapLoaded } from '../mocap/library'
import { clipMotionPresets, motionClip, motionRun, playsClips, seatSpots } from '@engine/mocap/library-clips'
import { mocapClip, mocapClipIds } from '@engine/mocap/clip'
import { isMocapAsset } from '@engine/mocap/registry'
import { customAnimList, useCustomAnimsVersion } from '../viewport/custom-anim'
import { applyMotionSketchIn, getMotionSketchIn } from '../motion-sketch-store'
import type { MarkClip } from '@engine/types'
import { ShotLockNote, ShotPanel } from './ShotPanel'

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)
const toDeg = (rad: number): number => Math.round((rad * 180) / Math.PI)
const toRad = (deg: number): number => (deg * Math.PI) / 180

const LIGHTING: { id: LightingPresetId; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'goldenHour', label: 'Golden' },
  { id: 'night', label: 'Night' },
  { id: 'interiorWarm', label: 'Warm Int' },
  { id: 'interiorCool', label: 'Cool Int' },
  { id: 'club', label: 'Club' },
  // Physical-sky presets (real atmospheric dome, deterministic).
  { id: 'middaySky', label: 'Midday Sky' },
  { id: 'goldenHourSky', label: 'Golden Sky' },
  { id: 'blueHourSky', label: 'Blue Hour Sky' }
]

const ASPECTS: AspectId[] = ['16:9', '9:16', '2.39:1', '4:3', '1:1']
const SHOT_SIZE_BTNS: ShotSizeId[] = ['WS', 'FS', 'MS', 'MCU', 'CU']

function num(v: string): number | null {
  const n = Number(v)
  return Number.isNaN(n) ? null : n
}

/* ---------------------------------------------------------------------- */

export function Inspector(): JSX.Element {
  const selection = useStore((s) => s.selection)
  const scene = useStore((s) => s.scene())
  const shot = useStore((s) => s.shot())
  // Pinned tabs: camera controls and character animation reachable at ANY
  // time, whatever is selected.
  const [tab, setTab] = useState<'auto' | 'camera' | 'animate'>('auto')

  if (!scene || !shot) return <div />

  let body: JSX.Element
  if (tab === 'camera') {
    body = <CameraInspector scene={scene} shot={shot} />
  } else if (tab === 'animate') {
    body = <AnimateTab scene={scene} shot={shot} />
  } else if (selection === null) {
    body = <SceneInspector scene={scene} shot={shot} />
  } else if (selection.kind === 'entity') {
    body = <EntityInspector scene={scene} shot={shot} entityId={selection.entityId} />
  } else if (selection.kind === 'entities') {
    body = <MultiEntityInspector scene={scene} entityIds={selection.entityIds} />
  } else if (selection.kind === 'camera') {
    body = <CameraInspector scene={scene} shot={shot} />
  } else if (selection.kind === 'scan') {
    body = <ScanInspector scene={scene} scanId={selection.scanId} />
  } else if (selection.kind === 'marks') {
    body = (
      <MultiMarkInspector
        scene={scene}
        shot={shot}
        entityId={selection.entityId}
        markIds={selection.markIds}
      />
    )
  } else {
    body = (
      <MarkInspector
        scene={scene}
        shot={shot}
        entityId={selection.entityId}
        markId={selection.markId}
      />
    )
  }

  return (
    <div>
      <div className="panel-section" style={{ paddingBottom: 0 }}>
        <div className="seg">
          <button
            className={tab === 'auto' ? 'active' : ''}
            onClick={() => setTab('auto')}
            title="Show whatever is selected"
          >
            Selection
          </button>
          <button
            className={tab === 'camera' ? 'active' : ''}
            onClick={() => setTab('camera')}
            title="Pin the camera controls: lens, position, aim, rig, moves, tracking — always here, no matter what's selected"
          >
            🎥 Camera
          </button>
          <button
            className={tab === 'animate' ? 'active' : ''}
            onClick={() => setTab('animate')}
            title="Make the selection perform: fights, dances, sit/drink/jump, flights and drives — or restyle a whole selected group at once"
          >
            ✨ Animate
          </button>
        </div>
      </div>
      {body}
    </div>
  )
}

/* --------------------------- ✨ Animate tab ---------------------------- */

/**
 * One obvious place to make things PERFORM. Single character → the full
 * motion + action libraries. A shift-click group → restyle everyone at
 * once (swap the dance, change the chase). Nothing selected → how-to.
 */
function AnimateTab({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element {
  const selection = useStore((s) => s.selection)

  if (selection?.kind === 'entity') {
    const entity = scene.entities.find((e) => e.id === selection.entityId)
    if (!entity) return <div className="panel-section">Entity not found.</div>
    return (
      <div>
        <div className="panel-section">
          <div className="panel-title">Animating: {entity.label?.text || entity.name}</div>
          <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4 }}>
            Presets drop editable marks at the playhead — apply, press ▶, then tweak any mark.
          </p>
        </div>
        {entity.assetId.startsWith('person.') && (
          <MotionPresetsSection scene={scene} shot={shot} entity={entity} />
        )}
        <ActionPresetsSection scene={scene} shot={shot} entity={entity} />
        <MotionSketchSection scene={scene} shot={shot} focusEntityIds={[entity.id]} />
      </div>
    )
  }

  if (selection?.kind === 'entities') {
    return (
      <div>
        <GroupAnimateSection entityIds={selection.entityIds} />
        <MotionSketchSection scene={scene} shot={shot} focusEntityIds={selection.entityIds} />
      </div>
    )
  }

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">✨ Animate</div>
        <p style={{ color: 'var(--text-dim)', fontSize: 12, lineHeight: 1.6 }}>
          Select a <b>character</b> to give them a fight move, a dance, a sit-down, a drink — or a{' '}
          <b>vehicle/prop</b> for takeoffs, chases, and falls.
          <br />
          <br />
          ⇧-click <b>several performers</b> (or stage a Sequence from the Library) and this tab
          restyles the whole group at once — swap the dance style, change everyone&apos;s move.
        </p>
      </div>
      <MotionSketchSection scene={scene} shot={shot} />
    </div>
  )
}

/**
 * Fork (hybrid motion sketch): in-app JSON v1 exporter/importer so Lior can
 * copy tracks out to an editor or paste edited Motion Sketch JSON right back
 * into the shot in one undo step.
 */
function MotionSketchSection({
  scene,
  shot,
  focusEntityIds
}: {
  scene: Scene
  shot: Shot
  focusEntityIds?: string[]
}): JSX.Element {
  const toast = useStore((s) => s.toast)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [includeCamera, setIncludeCamera] = useState(false)

  const sketchApi = () => ({
    scene: () => useStore.getState().scene(),
    sceneId: scene.id,
    mutate: (label: string, fn: (doc: ProjectDoc) => void) =>
      useStore.getState().mutate(label, fn, { coalesce: false })
  })

  const onExport = (): void => {
    setError(null)
    try {
      const sketch = getMotionSketchIn(sketchApi(), shot.id, {
        ...(focusEntityIds && focusEntityIds.length > 0 ? { entityIds: focusEntityIds } : {}),
        includeCamera
      })
      const json = JSON.stringify(sketch, null, 2)
      setText(json)
      void navigator.clipboard?.writeText(json).catch(() => undefined)
      toast(
        `Copied Motion Sketch (${sketch.tracks.length} track${sketch.tracks.length === 1 ? '' : 's'}).`,
        'success'
      )
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const onApply = (): void => {
    setError(null)
    if (!text.trim()) {
      setError('Paste MotionSketchV1 JSON first (or click Export / Copy JSON).')
      return
    }
    try {
      const entityClips = new Map<string, ReadonlySet<string>>()
      for (const e of scene.entities) {
        if (!e.assetId.startsWith('custom.')) continue
        const list = customAnimList(e.id)
        if (list.length > 0) entityClips.set(e.id, new Set(list.map((c) => c.name)))
      }
      const res = applyMotionSketchIn(sketchApi(), shot.id, text, { entityClips })
      const sel = useStore.getState().selection
      if (sel?.kind === 'mark' || sel?.kind === 'marks') useStore.getState().setSelection(null)
      toast(
        `Applied Motion Sketch: ${res.tracksUpdated} track${res.tracksUpdated === 1 ? '' : 's'}, ${res.marksWritten} mark${res.marksWritten === 1 ? '' : 's'}.`,
        'success'
      )
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="panel-section">
      <div className="panel-title">Motion Sketch JSON</div>
      <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 6 }}>
        Round-trip hybrid Mixamo clips + custom keyframe poses (degrees) in one undo step.
      </p>
      <div className="field" style={{ marginBottom: 6 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 11 }}>
          <input
            type="checkbox"
            checked={includeCamera}
            onChange={(e) => setIncludeCamera(e.target.checked)}
            style={{ width: 'auto' }}
          />
          Include camera marks
        </label>
      </div>
      <div className="field-row" style={{ gap: 6, marginBottom: 6 }}>
        <button className="btn small" style={{ flex: 1 }} onClick={onExport}>
          Export / Copy JSON
        </button>
        <button className="btn small primary" style={{ flex: 1 }} onClick={onApply}>
          Apply JSON
        </button>
      </div>
      <textarea
        rows={6}
        placeholder='Click "Export / Copy JSON" or paste MotionSketchV1 JSON here…'
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{
          width: '100%',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 10.5,
          resize: 'vertical'
        }}
      />
      {error && (
        <p style={{ color: '#f87171', fontSize: 11, marginTop: 6, marginBottom: 0 }}>
          {error}
        </p>
      )}
    </div>
  )
}

/** Restyle a whole selected group in one click. */
function GroupAnimateSection({ entityIds }: { entityIds: string[] }): JSX.Element {
  const scene = useStore((s) => s.scene())
  const applyMotionToEntities = useStore((s) => s.applyMotionToEntities)
  const applyActionToEntities = useStore((s) => s.applyActionToEntities)
  const [motionId, setMotionId] = useState(MOTION_PRESETS[0]!.id)
  const [actionId, setActionId] = useState(ACTION_PRESETS[0]!.id)

  const people = entityIds.filter((id) =>
    scene?.entities.find((e) => e.id === id)?.assetId.startsWith('person.')
  )
  useMocapLoaded() // fork: the clips' own motions once the library loads
  const motions = [...MOTION_PRESETS, ...clipMotionPresets()]
  const motionCats = [...new Set(motions.map((p) => p.category))]
  const actionCats = [...new Set(ACTION_PRESETS.map((p) => p.category))]

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">Animate {entityIds.length} together</div>
        <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4 }}>
          Replaces each performer&apos;s choreography in place — a staged sequence is just a
          starting point. One undo step.
        </p>
      </div>
      {people.length > 0 && (
        <div className="panel-section">
          <div className="panel-title">Everyone performs ({people.length} people)</div>
          <div className="field">
            <select value={motionId} onChange={(e) => setMotionId(e.target.value)}>
              {motionCats.map((cat) => (
                <optgroup key={cat} label={cat.toUpperCase()}>
                  {motions.filter((p) => p.category === cat).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.keyframes.length === 0 ? ' (mocap bots)' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <button
            className="btn primary"
            style={{ width: '100%' }}
            onClick={() => applyMotionToEntities(people, motionId)}
          >
            Apply to all {people.length}
          </button>
        </div>
      )}
      <div className="panel-section">
        <div className="panel-title">Everyone travels ({entityIds.length})</div>
        <div className="field">
          <select value={actionId} onChange={(e) => setActionId(e.target.value)}>
            {actionCats.map((cat) => (
              <optgroup key={cat} label={cat.toUpperCase()}>
                {ACTION_PRESETS.filter((p) => p.category === cat).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button
          className="btn"
          style={{ width: '100%' }}
          onClick={() => applyActionToEntities(entityIds, actionId)}
          title="Every selected performer gets this path from its own spot and facing — a convoy of takeoffs, a synchronized chase"
        >
          Apply path to all
        </button>
      </div>
    </div>
  )
}

/* ------------------------------ helpers -------------------------------- */

function useMutate(): (label: string, fn: (doc: ProjectDoc) => void) => void {
  return useStore((s) => s.mutate)
}

function findScene(doc: ProjectDoc, sceneId: string): Scene | undefined {
  return doc.scenes.find((s) => s.id === sceneId)
}
function findShot(doc: ProjectDoc, sceneId: string, shotId: string): Shot | undefined {
  return shotIn(findScene(doc, sceneId), shotId)
}
/** Find a shot that may live in scene.shots OR scene.drafts (a draft is the current shot). */
const findShotOrDraft = findShot
function findEntity(doc: ProjectDoc, sceneId: string, entityId: string): Entity | undefined {
  return findScene(doc, sceneId)?.entities.find((e) => e.id === entityId)
}

/* =========================== A) Scene =============================== */

/** Scene-level list of imported 3D scans (Gaussian splats). */
function ScansSection({ scene }: { scene: Scene }): JSX.Element {
  const setScanVisible = useStore((s) => s.setScanVisible)
  const removeScan = useStore((s) => s.removeScan)
  const setSelection = (scanId: string): void => useStore.setState({ selection: { kind: 'scan', scanId } })

  return (
    <div className="panel-section">
      <div className="panel-title">3D scans</div>
      {(scene.scans ?? []).map((scan) => (
        <div key={scan.id} className="field-row" style={{ alignItems: 'center', gap: 6 }}>
          <button
            className="btn"
            style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}
            onClick={() => setSelection(scan.id)}
            title="Select this scan to edit its position, rotation, and scale"
          >
            🏙 {scan.name}
          </button>
          <button
            className="btn"
            onClick={() => setScanVisible(scan.id, !scan.visible)}
            title={scan.visible ? 'Hide in the editor viewport' : 'Show in the editor viewport'}
          >
            {scan.visible ? '👁' : '—'}
          </button>
          <button className="btn" onClick={() => removeScan(scan.id)} title="Remove from scene (file stays in the project)">
            ✕
          </button>
        </div>
      ))}
      <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, margin: '4px 0 0' }}>
        Editor staging only — scans never render into exports.
      </p>
    </div>
  )
}

/** Transform editor for a selected 3D scan. */
function ScanInspector({ scene, scanId }: { scene: Scene; scanId: string }): JSX.Element {
  const updateScanTransform = useStore((s) => s.updateScanTransform)
  const scan = scene.scans?.find((s) => s.id === scanId)
  if (!scan) return <div className="panel-section">Scan not found.</div>

  const num = (v: number): string => String(Math.round(v * 100) / 100)

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">🏙 {scan.name}</div>
        <div className="field-row">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <div className="field" key={axis} style={{ flex: 1 }}>
              <label>{axis.toUpperCase()} (m)</label>
              <input
                type="number"
                step={0.5}
                value={num(scan.position[axis])}
                onChange={(e) =>
                  updateScanTransform(scanId, {
                    position: { ...scan.position, [axis]: Number(e.target.value) || 0 }
                  })
                }
              />
            </div>
          ))}
        </div>
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>Rotation (°)</label>
            <input
              type="number"
              step={5}
              value={Math.round((scan.rotationY * 180) / Math.PI)}
              onChange={(e) =>
                updateScanTransform(scanId, { rotationY: ((Number(e.target.value) || 0) * Math.PI) / 180 })
              }
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Scale</label>
            <input
              type="number"
              step={0.1}
              min={0.01}
              value={num(scan.scale)}
              onChange={(e) => updateScanTransform(scanId, { scale: Math.max(0.01, Number(e.target.value) || 1) })}
            />
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, margin: '6px 0' }}>
          <input
            type="checkbox"
            checked={scan.flipped === true}
            onChange={(e) => updateScanTransform(scanId, { flipped: e.target.checked })}
          />
          Upside-down scan (flip it)
        </label>
        <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4 }}>
          Line the scan's floor up with the grid, then stage and block inside it. Many phone/.splat
          exports load upside-down — tick the flip if the world hangs from the ceiling. Scans are
          editor staging only and never render into exports.
        </p>
      </div>
    </div>
  )
}

function SceneInspector({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element {
  const mode = useStore((s) => s.mode)
  const mutate = useMutate()
  const env = scene.environment

  const setEnv = (label: string, fn: (e: Scene['environment']) => void): void => {
    mutate(label, (doc) => {
      const sc = findScene(doc, scene.id)
      if (sc) fn(sc.environment)
    })
  }

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">Scene</div>
        <div className="field">
          <label>Name</label>
          <input
            type="text"
            value={scene.name}
            onChange={(e) =>
              mutate('scene name', (doc) => {
                const sc = findScene(doc, scene.id)
                if (sc) sc.name = e.target.value
              })
            }
          />
        </div>
        {mode === 'stage' && (
          <p style={{ color: 'var(--text-faint)', fontSize: 12, lineHeight: 1.5 }}>
            Click a library item, then click the floor to place it.
          </p>
        )}
      </div>

      {(scene.scans?.length ?? 0) > 0 && <ScansSection scene={scene} />}

      <div className="panel-section">
        <div className="panel-title">Lighting</div>
        <div className="seg" style={{ marginBottom: 10 }}>
          {LIGHTING.map((l) => (
            <button
              key={l.id}
              className={env.lighting === l.id ? 'active' : ''}
              onClick={() => setEnv('lighting', (e) => (e.lighting = l.id))}
            >
              {l.label}
            </button>
          ))}
        </div>
        <div className="field">
          <label>Sun azimuth</label>
          <input
            type="range"
            min={0}
            max={Math.PI * 2}
            step={0.01}
            value={env.sunAzimuth}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) setEnv('sun azimuth', (env2) => (env2.sunAzimuth = v))
            }}
          />
        </div>
        <div className="field">
          <label>Sun elevation</label>
          <input
            type="range"
            min={0.1}
            max={1.5}
            step={0.01}
            value={env.sunElevation}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) setEnv('sun elevation', (env2) => (env2.sunElevation = v))
            }}
          />
        </div>
        <div className="field">
          <label>Fog</label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={env.fog}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) setEnv('fog', (env2) => (env2.fog = v))
            }}
          />
        </div>
      </div>

      <ShotSection scene={scene} shot={shot} />
    </div>
  )
}

function ShotSection({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element {
  const mutate = useMutate()
  const setTime = useStore((s) => s.setTime)

  return (
    <div className="panel-section">
      <div className="panel-title">Shot</div>
      <div className="field">
        <label>Duration (s)</label>
        <input
          type="number"
          min={0.5}
          max={60}
          step={0.5}
          value={shot.duration}
          onChange={(e) => {
            const v = num(e.target.value)
            if (v === null) return
            const next = clamp(v, 0.5, 60)
            let fights: ReturnType<typeof refightShot> = []
            mutate('shot duration', (doc) => {
              const sh = findShot(doc, scene.id, shot.id)
              if (!sh) return
              // Duration only — never clamp marks: the blocking take is
              // shared across shots (coverage model) and out-of-range marks
              // are harmless to the evaluator.
              sh.duration = next
              // Fork: staged fights follow the new end.
              const sc = doc.scenes.find((s) => s.id === scene.id)
              if (sc) fights = refightShot(sc, sh)
            })
            toastRefight(fights)
            if (useStore.getState().time > next) setTime(next)
          }}
        />
      </div>
      <div className="field">
        <label>Aspect</label>
        <div className="seg">
          {ASPECTS.map((a) => (
            <button
              key={a}
              className={shot.aspect === a ? 'active' : ''}
              onClick={() =>
                mutate('shot aspect', (doc) => {
                  const sh = findShot(doc, scene.id, shot.id)
                  if (sh) sh.aspect = a
                })
              }
            >
              {a}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>Notes</label>
        <textarea
          rows={3}
          value={shot.notes ?? ''}
          onChange={(e) =>
            mutate('shot notes', (doc) => {
              const sh = findShot(doc, scene.id, shot.id)
              if (sh) sh.notes = e.target.value
            })
          }
        />
      </div>
    </div>
  )
}

/* =========================== B) Entity ============================= */

function EntityInspector({
  scene,
  shot,
  entityId
}: {
  scene: Scene
  shot: Shot
  entityId: string
}): JSX.Element {
  const mode = useStore((s) => s.mode)
  const mutate = useMutate()
  const setSelection = useStore((s) => s.setSelection)
  const setDroppingMarks = useStore((s) => s.setDroppingMarks)
  useMocapLoaded() // fork: the Body list gains the mocap bots when the library loads

  const entity = scene.entities.find((e) => e.id === entityId)
  if (!entity) return <div className="panel-section">Entity not found.</div>

  const isPerson = entity.assetId.startsWith('person.')

  const editEntity = (label: string, fn: (e: Entity) => void): void => {
    mutate(label, (doc) => {
      const en = findEntity(doc, scene.id, entityId)
      if (en) fn(en)
    })
  }

  const heightParam = typeof entity.params?.height === 'number' ? entity.params.height : 1
  const buildParam = typeof entity.params?.build === 'number' ? entity.params.build : 1

  // Marks for this entity in the current take.
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const track = take?.tracks.find((t) => t.entityId === entityId)
  const marks = [...(track?.marks ?? [])].sort((a, b) => a.time - b.time)

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">Entity</div>
        <div className="field">
          <label>Name</label>
          <input
            type="text"
            value={entity.name}
            onChange={(e) => editEntity('entity name', (en) => (en.name = e.target.value))}
          />
        </div>
        {isPerson && (
          <div className="field">
            <label>Body</label>
            <select
              value={entity.assetId}
              title="The body this person renders and moves with: classic, studio mannequin, or a Mixamo mocap bot (when the library is installed). Marks and poses stay."
              onChange={(e) => editEntity('body', (en) => (en.assetId = e.target.value))}
            >
              {allAssets().filter((a) => a.category === 'people' && (assetListed(a.id) || a.id === entity.assetId)).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>X</label>
            <input
              type="number"
              step={0.1}
              value={entity.transform.position.x}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editEntity('move entity', (en) => (en.transform.position.x = v))
              }}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Y</label>
            <input
              type="number"
              step={0.1}
              value={entity.transform.position.y}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editEntity('move entity', (en) => (en.transform.position.y = v))
              }}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Z</label>
            <input
              type="number"
              step={0.1}
              value={entity.transform.position.z}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editEntity('move entity', (en) => (en.transform.position.z = v))
              }}
            />
          </div>
        </div>
        <div className="field">
          <label>Rotation°</label>
          <input
            type="number"
            step={1}
            value={toDeg(entity.transform.rotationY)}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) editEntity('rotate entity', (en) => (en.transform.rotationY = toRad(v)))
            }}
          />
        </div>
        <div className="field">
          <label>Scale ({entity.transform.scale.toFixed(2)})</label>
          <input
            type="range"
            min={0.3}
            max={3}
            step={0.01}
            value={entity.transform.scale}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) editEntity('scale entity', (en) => (en.transform.scale = v))
            }}
          />
        </div>
        {isPerson && (
          <>
            <div className="field">
              <label>Height ({heightParam.toFixed(2)})</label>
              <input
                type="range"
                min={0.8}
                max={1.2}
                step={0.01}
                value={heightParam}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null)
                    editEntity('entity height', (en) => {
                      en.params = { ...en.params, height: v }
                    })
                }}
              />
            </div>
            <div className="field">
              <label>Build ({buildParam.toFixed(2)})</label>
              <input
                type="range"
                min={0.8}
                max={1.3}
                step={0.01}
                value={buildParam}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null)
                    editEntity('entity build', (en) => {
                      en.params = { ...en.params, build: v }
                    })
                }}
              />
            </div>
          </>
        )}
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={entity.excludeFromExport === true}
              onChange={(e) => {
                const hide = e.target.checked
                editEntity('hide in exports', (en) => {
                  if (hide) en.excludeFromExport = true
                  else delete en.excludeFromExport
                })
              }}
              style={{ width: 'auto', marginRight: 6 }}
            />
            Hide in exports
          </label>
        </div>
        {entity.assetId.startsWith('custom.') && (
          <>
            <div className="field">
              <label>
                <input
                  type="checkbox"
                  checked={entity.unlit === true || entity.additive === true || (typeof entity.glow === 'number' && entity.glow > 0)}
                  onChange={(e) => {
                    const on = e.target.checked
                    editEntity('effect unlit', (en) => {
                      if (on) en.unlit = true
                      else {
                        delete en.unlit
                        delete en.glow
                        delete en.additive
                      }
                    })
                  }}
                  style={{ width: 'auto', marginRight: 6 }}
                />
                Unlit / glowing effect (no shadow)
              </label>
            </div>
            <div className="field">
              <label>
                <input
                  type="checkbox"
                  checked={entity.noShadow === true || entity.unlit === true || entity.additive === true || (typeof entity.glow === 'number' && entity.glow > 0)}
                  disabled={entity.unlit === true || entity.additive === true || (typeof entity.glow === 'number' && entity.glow > 0)}
                  onChange={(e) => {
                    const on = e.target.checked
                    editEntity('effect no shadow', (en) => {
                      if (on) en.noShadow = true
                      else delete en.noShadow
                    })
                  }}
                  style={{ width: 'auto', marginRight: 6 }}
                />
                No shadow
              </label>
            </div>
            <div className="field">
              <label>
                <input
                  type="checkbox"
                  checked={entity.additive === true}
                  onChange={(e) => {
                    const on = e.target.checked
                    editEntity('effect additive', (en) => {
                      if (on) en.additive = true
                      else delete en.additive
                    })
                  }}
                  style={{ width: 'auto', marginRight: 6 }}
                />
                Additive glow
              </label>
            </div>
            {(entity.unlit === true || entity.additive === true || (typeof entity.glow === 'number' && entity.glow > 0)) && (
              <div className="field">
                <label>Glow ({(entity.glow ?? 1).toFixed(1)}×)</label>
                <input
                  type="range"
                  min={0.5}
                  max={4.0}
                  step={0.1}
                  value={entity.glow ?? 1}
                  onChange={(e) => {
                    const v = num(e.target.value)
                    if (v !== null)
                      editEntity('effect glow', (en) => {
                        en.glow = v
                      })
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>

      {isPerson && <PoseSection entity={entity} editEntity={editEntity} />}
      {entity.assetId.startsWith('custom.') && <CustomAnimSection entity={entity} editEntity={editEntity} />}

      {!entity.heldBy && (
        <div className="panel-section">
          <div className="panel-title">Cube stand-in (video guide)</div>
          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={
                  entity.cubeStandIn !== undefined
                    ? entity.cubeStandIn
                    : entity.assetId.startsWith('person.') || entity.assetId.startsWith('animal.')
                }
                onChange={(e) => {
                  const on = e.target.checked
                  editEntity('cube stand-in', (en) => {
                    en.cubeStandIn = on
                  })
                }}
                style={{ width: 'auto' }}
              />
              Show as coloured cube in Cubes mode
            </label>
          </div>
          <div className="field-row" style={{ alignItems: 'center', gap: 6 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Cube colour (optional hex)</label>
              <input
                type="text"
                placeholder="Auto palette (e.g. #1976FF)"
                value={entity.cubeColor ?? ''}
                onChange={(e) => {
                  const v = e.target.value.trim()
                  editEntity('cube color', (en) => {
                    if (v) en.cubeColor = v
                    else delete en.cubeColor
                  })
                }}
              />
            </div>
            {entity.cubeColor && (
              <button
                className="btn small"
                style={{ marginTop: 14 }}
                onClick={() =>
                  editEntity('clear cube color', (en) => {
                    delete en.cubeColor
                  })
                }
              >
                Auto
              </button>
            )}
          </div>
        </div>
      )}

      {weaponSpec(entity.assetId) && <HeldBySection scene={scene} entity={entity} />}
      {canHoldWeapons(entity.assetId) && <ArmSection scene={scene} entity={entity} />}

      {!entity.heldBy && <MarriageSection scene={scene} entity={entity} />}


      <div className="panel-section">
        <div className="panel-title">Label</div>
        <div className="field-row" style={{ marginBottom: 8 }}>
          <input
            type="text"
            placeholder="Label text"
            value={entity.label?.text ?? ''}
            onChange={(e) => {
              const text = e.target.value
              editEntity('entity label', (en) => {
                if (text.trim() === '') {
                  delete en.label
                } else {
                  en.label = { text, color: en.label?.color ?? '#f5a524' }
                }
              })
            }}
          />
          <input
            type="color"
            value={entity.label?.color ?? '#f5a524'}
            onChange={(e) => {
              const color = e.target.value
              editEntity('label color', (en) => {
                en.label = { text: en.label?.text ?? '', color }
              })
            }}
          />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {LABEL_SWATCHES.map((c) => (
            <button
              key={c}
              className="swatch"
              style={{ background: c }}
              onClick={() =>
                editEntity('label color', (en) => {
                  en.label = { text: en.label?.text ?? '', color: c }
                })
              }
            />
          ))}
        </div>
      </div>

      {mode === 'shoot' && (
        <div className="panel-section">
          <div className="panel-title">Blocking</div>
          <button
            className="btn"
            style={{ width: '100%', marginBottom: 8 }}
            onClick={() => setDroppingMarks(true)}
          >
            Drop marks (M)
          </button>
          {marks.map((m, i) => (
            <div
              key={m.id}
              className="mark-row"
              onClick={() => setSelection({ kind: 'mark', entityId, markId: m.id })}
            >
              Mark {i + 1} — {m.time.toFixed(1)}s — {(m as ActorMark).gait}
            </div>
          ))}
        </div>
      )}

      {mode === 'shoot' && entity.assetId.startsWith('person.') && (
        <MotionPresetsSection scene={scene} shot={shot} entity={entity} />
      )}

      {mode === 'shoot' && <ActionPresetsSection scene={scene} shot={shot} entity={entity} />}

      <div className="panel-section">
        <div className="panel-title">Danger zone</div>
        <button
          className="btn danger"
          style={{ width: '100%' }}
          onClick={() => {
            mutate('delete entity', (doc) => {
              const sc = findScene(doc, scene.id)
              if (!sc) return
              releaseHeldBy(sc, shot.id, useStore.getState().time, new Set([entityId]))
              sc.entities = sc.entities.filter((e) => e.id !== entityId)
              for (const take2 of sc.blocking) {
                take2.tracks = take2.tracks.filter((t) => t.entityId !== entityId)
              }
              // Unmount any camera parented to the deleted entity — its
              // local-frame marks would otherwise re-base to world space.
              for (const sh of [...sc.shots, ...(sc.drafts ?? [])]) {
                if (sh.camera.mountEntityId === entityId) delete sh.camera.mountEntityId
              }
            })
            setSelection(null)
          }}
        >
          Delete entity
        </button>
      </div>
    </div>
  )
}

/* ------------------------- motion presets ------------------------------ */

const MOTION_CATEGORIES: { key: MotionPreset['category']; label: string }[] = [
  { key: 'fight', label: 'Fight' },
  { key: 'dance', label: 'Dance' },
  { key: 'gesture', label: 'Gesture' },
  { key: 'everyday', label: 'Everyday' },
  { key: 'sport', label: 'Sport' },
  { key: 'stunt', label: 'Stunt' }
]

/**
 * Mixamo-style motion library: applying a preset lays down pose keyframes
 * as marks starting at the playhead — punch, dance, dodge without hand-
 * animating every joint. Marks stay editable afterwards.
 */
function MotionPresetsSection({
  scene,
  shot,
  entity
}: {
  scene: Scene
  shot: Shot
  entity: Entity
}): JSX.Element {
  const mutate = useMutate()
  const toast = useStore((s) => s.toast)
  const [category, setCategory] = useState<MotionPreset['category']>('fight')
  useMocapLoaded() // fork: clip motions once the library loads
  const body = { assetId: entity.assetId, params: entity.params, scale: entity.transform.scale }

  const apply = (preset: MotionPreset): void => {
    const time = useStore.getState().time // fork (speed): read when used; the panel doesn't re-render as the shot plays
    // Where the character stands at the playhead — the motion plays from
    // there. Keyframe `move` offsets (jump height, crawl distance, stair
    // climb) are applied along the character's heading.
    const state = new ShotEvaluator(scene, shot).evaluate(time)
    const es = state.entities.find((e) => e.entityId === entity.id)
    const pos = es
      ? { x: es.position.x, y: es.position.y, z: es.position.z }
      : { ...entity.transform.position }
    const heading = es?.heading ?? entity.transform.rotationY
    const fwd = { x: -Math.sin(heading), z: -Math.cos(heading) }
    let added = 0
    // Fork: a Mocap bot plays the motion's library clip as one run from the playhead (mocap/library-clips.ts).
    const spec = motionClip(preset.id, body)
    if (spec) {
      const clip = mocapClip(spec.clip)!
      const end = Math.min(shot.duration, time + (clip.loop ? preset.duration : clip.duration))
      if (end <= time + 1e-6) return toast('No room before the end of the shot — move the playhead earlier.', 'info')
      mutate(`motion: ${preset.name}`, (doc) => {
        const sh = findShot(doc, scene.id, shot.id)
        const take = findScene(doc, scene.id)?.blocking.find((b) => b.id === sh?.blockingTakeId)
        if (!take) return
        let track = take.tracks.find((t) => t.entityId === entity.id)
        if (!track) {
          track = { entityId: entity.id, marks: [] }
          take.tracks.push(track)
        }
        // A sit-down sits on a seat prop under the bot (where it is at the playhead), else on the floor.
        const seats = seatSpots(scene.entities, (id) => state.entities.find((e) => e.entityId === id)?.position)
        for (const m of motionRun(preset.id, body, pos, heading, time, end, false, seats) ?? []) track.marks.push({ id: newId('mark'), ...m, position: { ...m.position }, clip: { ...m.clip } })
      })
      return toast(`${preset.name} (mocap) from ${time.toFixed(1)}s. Press ▶ to watch.`, 'success')
    }
    mutate(`motion: ${preset.name}`, (doc) => {
      const sc = findScene(doc, scene.id)
      const sh = findShot(doc, scene.id, shot.id)
      const take = sc?.blocking.find((b) => b.id === sh?.blockingTakeId)
      if (!sc || !sh || !take) return
      let track = take.tracks.find((t) => t.entityId === entity.id)
      if (!track) {
        track = { entityId: entity.id, marks: [] }
        take.tracks.push(track)
      }
      for (const kf of preset.keyframes) {
        const t = time + kf.t
        if (t > sh.duration + 1e-6) break
        const forward = kf.move?.forward ?? 0
        const up = kf.move?.up ?? 0
        track.marks.push({
          id: newId('mark'),
          time: t,
          hold: 0,
          easeIn: 0,
          easeOut: 0,
          position: {
            x: pos.x + fwd.x * forward,
            y: Math.max(0, pos.y + up),
            z: pos.z + fwd.z * forward
          },
          gait: 'stand',
          joints: { ...kf.joints }
        })
        added++
      }
    })
    if (added > 0) {
      toast(
        `${preset.name} from ${time.toFixed(1)}s (${added} poses${added < preset.keyframes.length ? ' — extend the shot for the rest' : ''}). Press ▶ to watch.`,
        'success'
      )
    } else {
      toast('No room before the end of the shot — move the playhead earlier.', 'info')
    }
  }

  const bot = playsClips(body)
  const items = [...MOTION_PRESETS, ...(bot ? clipMotionPresets() : [])].filter((p) => p.category === category)
  return (
    <div className="panel-section">
      <div className="panel-title">Motion presets</div>
      <div className="seg" style={{ marginBottom: 8 }}>
        {MOTION_CATEGORIES.map((c) => (
          <button
            key={c.key}
            className={category === c.key ? 'active' : ''}
            onClick={() => setCategory(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {items.map((p) => (
        <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
          <span style={{ flex: 1, fontSize: 12 }}>
            {p.name}
            <span style={{ opacity: 0.55 }}> · {p.duration.toFixed(1)}s</span>
            {bot && motionClip(p.id, body) && <span style={{ opacity: 0.55 }} title="Plays the Mixamo mocap clip on this body"> · mocap</span>}
          </span>
          <button
            className="btn small"
            onClick={() => apply(p)}
            title={`Insert the ${p.name} move at the playhead as editable pose marks`}
          >
            Apply
          </button>
        </div>
      ))}
    </div>
  )
}

/* --------------------------- action presets ---------------------------- */

/**
 * Motion-path presets for anything that flies, drives, falls, or gets
 * thrown: plane takeoffs and landings, helicopter orbits, bird swoops, car
 * chases, collapsing debris. Applying one lays a full flight/drive path of
 * marks (with altitude) from the entity's pose at the playhead.
 */
function ActionPresetsSection({
  scene,
  shot,
  entity
}: {
  scene: Scene
  shot: Shot
  entity: Entity
}): JSX.Element {
  const mutate = useMutate()
  const toast = useStore((s) => s.toast)
  const [presetId, setPresetId] = useState(ACTION_PRESETS[0]!.id)
  const preset = ACTION_PRESETS.find((p) => p.id === presetId)
  const categories = [...new Set(ACTION_PRESETS.map((p) => p.category))]

  const apply = (): void => {
    if (!preset) return
    const time = useStore.getState().time
    const remaining = shot.duration - time
    if (remaining < 1) {
      toast('Not enough shot left after the playhead — move it earlier.', 'info')
      return
    }
    // Pose at the playhead: the path starts where the entity IS.
    const state = new ShotEvaluator(scene, shot).evaluate(time)
    const es = state.entities.find((e) => e.entityId === entity.id)
    const start = es
      ? { x: es.position.x, y: es.position.y, z: es.position.z, heading: es.heading }
      : {
          x: entity.transform.position.x,
          y: entity.transform.position.y,
          z: entity.transform.position.z,
          heading: entity.transform.rotationY
        }
    const specs = preset.generate({ start, duration: remaining })
    mutate(`action: ${preset.name}`, (doc) => {
      const sc = findScene(doc, scene.id)
      const sh = findShot(doc, scene.id, shot.id)
      const take = sc?.blocking.find((b) => b.id === sh?.blockingTakeId)
      if (!sc || !take) return
      let track = take.tracks.find((t) => t.entityId === entity.id)
      if (!track) {
        track = { entityId: entity.id, marks: [] }
        take.tracks.push(track)
      }
      // The action owns the timeline from the playhead on — clear the way.
      track.marks = track.marks.filter((m) => m.time < time - 1e-6)
      for (const spec of specs) {
        track.marks.push({
          id: newId('mark'),
          time: time + spec.time,
          hold: spec.hold,
          easeIn: spec.easeIn,
          easeOut: spec.easeOut,
          position: { ...spec.position },
          gait: spec.gait
        })
      }
    })
    toast(`${preset.name} from ${time.toFixed(1)}s — ▶ to watch. Every mark stays editable.`, 'success')
  }

  return (
    <div className="panel-section">
      <div className="panel-title">Action presets</div>
      <div className="field">
        <label>Flight, drive & stunt paths — starts at the playhead</label>
        <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
          {categories.map((cat) => (
            <optgroup key={cat} label={cat.toUpperCase()}>
              {ACTION_PRESETS.filter((p) => p.category === cat).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {preset && (
        <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
          {preset.description}
        </p>
      )}
      <button className="btn primary" style={{ width: '100%' }} onClick={apply}>
        Apply action
      </button>
    </div>
  )
}

/* ---------------------------- marriage --------------------------------- */

function MarriageSection({ scene, entity }: { scene: Scene; entity: Entity }): JSX.Element {
  const unmarryEntities = useStore((s) => s.unmarryEntities)
  const marryEntities = useStore((s) => s.marryEntities)

  const parent = entity.attachedTo
    ? scene.entities.find((e) => e.id === entity.attachedTo)
    : undefined
  const parentName = parent ? parent.label?.text || parent.name : entity.attachedTo

  return (
    <div className="panel-section">
      <div className="panel-title">Marriage</div>
      {entity.attachedTo ? (
        <>
          <p style={{ color: 'var(--text-dim)', fontSize: 12, marginBottom: 4 }}>
            Married to {parentName}
          </p>
          <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
            Follows it everywhere. Drag this entity to adjust its riding offset.
          </p>
          <button
            className="btn"
            style={{ width: '100%' }}
            onClick={() => unmarryEntities([entity.id])}
          >
            Unmarry
          </button>
        </>
      ) : (
        <div className="field">
          <label>Marry to…</label>
          <select
            value=""
            onChange={(e) => {
              const id = e.target.value
              if (id) marryEntities([entity.id], id)
            }}
          >
            <option value="">— choose an anchor —</option>
            {scene.entities
              .filter((e) => e.id !== entity.id)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label?.text || e.name}
                </option>
              ))}
          </select>
        </div>
      )}
    </div>
  )
}

/* ------------------------- held weapons (fork) ------------------------- */

const HAND_WORDS = { L: 'left hand', R: 'right hand' } as const

/** On a weapon: who holds it, in which hand, and Drop. */
function HeldBySection({ scene, entity }: { scene: Scene; entity: Entity }): JSX.Element {
  const holdWeapon = useStore((s) => s.holdWeapon)
  const dropWeapon = useStore((s) => s.dropWeapon)
  const people = scene.entities.filter((e) => canHoldWeapons(e.assetId))
  const held = entity.heldBy
  const hand = held?.hand ?? weaponSpec(entity.assetId)?.defaultHand ?? 'R'

  return (
    <div className="panel-section">
      <div className="panel-title">Held by</div>
      <div className="field">
        <select
          value={held?.entityId ?? ''}
          onChange={(e) => {
            const id = e.target.value
            if (id) holdWeapon(entity.id, id, held ? hand : undefined)
            else dropWeapon(entity.id)
          }}
        >
          <option value="">— nobody (set down) —</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label?.text || p.name}
            </option>
          ))}
        </select>
      </div>
      {held && (
        <>
          <div className="field">
            <label>Hold in</label>
            <div className="seg">
              {(['L', 'R'] as const).map((h) => (
                <button
                  key={h}
                  className={hand === h ? 'active' : ''}
                  onClick={() => hand !== h && holdWeapon(entity.id, held.entityId, h)}
                >
                  {h === 'L' ? 'Left' : 'Right'}
                </button>
              ))}
            </div>
          </div>
          <button className="btn" style={{ width: '100%' }} onClick={() => dropWeapon(entity.id)}>
            Drop
          </button>
        </>
      )}
    </div>
  )
}

/** On a person: the weapons in their hands, and "Arm with…" a new one. */
function ArmSection({ scene, entity }: { scene: Scene; entity: Entity }): JSX.Element {
  const spawnHeldWeapon = useStore((s) => s.spawnHeldWeapon)
  const dropWeapon = useStore((s) => s.dropWeapon)
  const setSelection = useStore((s) => s.setSelection)
  const [hand, setHand] = useState<'auto' | 'L' | 'R'>('auto')
  const held = scene.entities.filter((e) => e.heldBy?.entityId === entity.id)

  return (
    <div className="panel-section">
      <div className="panel-title">Weapons</div>
      {held.map((w) => (
        <div key={w.id} className="field-row" style={{ marginBottom: 6, alignItems: 'center' }}>
          <span
            style={{ flex: 1, cursor: 'pointer', fontSize: 12 }}
            onClick={() => setSelection({ kind: 'entity', entityId: w.id })}
          >
            {w.label?.text || w.name} — {HAND_WORDS[w.heldBy!.hand]}
          </span>
          <button className="btn" onClick={() => dropWeapon(w.id)}>
            Drop
          </button>
        </div>
      ))}
      <div className="field">
        <label>Arm with…</label>
        <select
          value=""
          onChange={(e) => {
            const id = e.target.value
            if (id) spawnHeldWeapon(id, entity.id, hand === 'auto' ? undefined : hand)
          }}
        >
          <option value="">— choose a weapon —</option>
          {allWeaponSpecs().map((w) => (
            <option key={w.assetId} value={w.assetId}>
              {assetSpec(w.assetId).name}
            </option>
          ))}
        </select>
      </div>
      <div className="seg">
        {(['auto', 'L', 'R'] as const).map((h) => (
          <button key={h} className={hand === h ? 'active' : ''} onClick={() => setHand(h)}>
            {h === 'auto' ? 'Usual hand' : h === 'L' ? 'Left' : 'Right'}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ===================== B2) Multi-entity selection ==================== */

function MultiEntityInspector({
  scene,
  entityIds
}: {
  scene: Scene
  entityIds: string[]
}): JSX.Element {
  const mutate = useMutate()
  const setSelection = useStore((s) => s.setSelection)
  const marryEntities = useStore((s) => s.marryEntities)
  const unmarryEntities = useStore((s) => s.unmarryEntities)

  const entities = entityIds
    .map((id) => scene.entities.find((e) => e.id === id))
    .filter((e): e is Entity => e != null)

  const anchor = entities[entities.length - 1]
  const anchorName = anchor ? anchor.label?.text || anchor.name : '—'
  const anyMarried = entities.some((e) => e.attachedTo)

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">{entities.length} selected</div>
        {entities.map((e) => (
          <div key={e.id} style={{ color: 'var(--text-dim)', fontSize: 11, padding: '2px 0' }}>
            {e.label?.text || e.name}
          </div>
        ))}
      </div>

      {entities.length >= 2 && (
        <div className="panel-section">
          <div className="panel-title">Marry</div>
          <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
            The LAST selected is the anchor — the others will follow it.
          </p>
          <button
            className="btn primary"
            style={{ width: '100%', marginBottom: anyMarried ? 8 : 0 }}
            onClick={() => marryEntities(entityIds.slice(0, -1), entityIds[entityIds.length - 1]!)}
          >
            Marry to {anchorName}
          </button>
          {anyMarried && (
            <button
              className="btn"
              style={{ width: '100%' }}
              onClick={() => unmarryEntities(entityIds)}
            >
              Unmarry selected
            </button>
          )}
        </div>
      )}

      <div className="panel-section">
        <div className="panel-title">Danger zone</div>
        <button
          className="btn danger"
          style={{ width: '100%' }}
          onClick={() => {
            const idSet = new Set(entityIds)
            mutate('delete entities', (doc) => {
              const sc = findScene(doc, scene.id)
              if (!sc) return
              releaseHeldBy(sc, useStore.getState().shotId, useStore.getState().time, idSet)
              sc.entities = sc.entities.filter((e) => !idSet.has(e.id))
              // Clean blocking tracks for the removed entities.
              for (const take of sc.blocking) {
                take.tracks = take.tracks.filter((t) => !idSet.has(t.entityId))
              }
              // Widow any attachedTo pointers into the removed set.
              for (const e of sc.entities) {
                if (e.attachedTo && idSet.has(e.attachedTo)) {
                  delete e.attachedTo
                  delete e.attachedLocal
                }
              }
              // Clear camera mounts across both shots and drafts.
              const clearMounts = (shots: Shot[] | undefined): void => {
                for (const sh of shots ?? []) {
                  if (sh.camera.mountEntityId && idSet.has(sh.camera.mountEntityId)) {
                    delete sh.camera.mountEntityId
                  }
                  for (const b of sh.cameraBank ?? []) {
                    if (b.camera.mountEntityId && idSet.has(b.camera.mountEntityId)) {
                      delete b.camera.mountEntityId
                    }
                  }
                }
              }
              clearMounts(sc.shots)
              clearMounts(sc.drafts)
            })
            setSelection(null)
          }}
        >
          Delete {entities.length} entities
        </button>
      </div>
    </div>
  )
}

/* ===================== D2) Multi-mark selection ===================== */

function MultiMarkInspector({
  scene,
  shot,
  entityId,
  markIds
}: {
  scene: Scene
  shot: Shot
  entityId: string | 'camera'
  markIds: string[]
}): JSX.Element {
  const mutate = useMutate()
  const [offset, setOffset] = useState(0)

  const isCamera = entityId === 'camera'
  const allLanes = entityId === '*' // "select all marks" spans every lane
  const idSet = new Set(markIds)

  /** Every mark array this selection can touch (camera and/or tracks). */
  const eachTargetList = (
    doc: ProjectDoc,
    fn: (marks: { id: string; time: number }[]) => void
  ): void => {
    const sh = findShotOrDraft(doc, scene.id, shot.id)
    if (!sh) return
    if (allLanes || isCamera) fn(sh.camera.marks)
    if (allLanes || !isCamera) {
      const sc = findScene(doc, scene.id)
      const tk = sc?.blocking.find((b) => b.id === sh.blockingTakeId)
      for (const tr of tk?.tracks ?? []) {
        if (allLanes || tr.entityId === entityId) fn(tr.marks)
      }
    }
  }

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">{markIds.length} marks selected</div>
      </div>

      <div className="panel-section">
        <div className="panel-title">Shift times</div>
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>Offset (s)</label>
            <input
              type="number"
              step={0.1}
              value={offset}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) setOffset(v)
              }}
            />
          </div>
          <button
            className="btn"
            style={{ alignSelf: 'flex-end' }}
            onClick={() => {
              mutate('shift marks', (doc) => {
                eachTargetList(doc, (marks) => {
                  for (const m of marks) {
                    if (idSet.has(m.id)) m.time = Math.max(0, m.time + offset)
                  }
                })
              })
            }}
          >
            Apply
          </button>
        </div>
      </div>

      <div className="panel-section">
        <button
          className="btn danger"
          style={{ width: '100%' }}
          onClick={() => useStore.getState().deleteSelectedMarks()}
        >
          Delete {markIds.length} marks
        </button>
      </div>
    </div>
  )
}

/* ------------------------ camera pose fields ------------------------ */

/**
 * Direct numeric control of the camera: position, aim, and lens of the
 * ACTIVE camera mark (the one at/before the playhead) — always available
 * from the pinned 🎥 Camera tab, no viewport clicking required.
 */
function CameraPoseSection({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element {
  const mutate = useMutate()

  const ordered = [...shot.camera.marks].sort((a, b) => a.time - b.time)
  // Fork (speed): re-renders when the playhead reaches another mark, not every frame.
  const active: CameraMark | undefined = ordered[useStore((s) => Math.max(0, ordered.filter((m) => m.time <= s.time + 1e-6).length - 1))]

  const editActive = (label: string, fn: (m: CameraMark) => void): void => {
    if (!active) return
    const id = active.id
    mutate(label, (doc) => {
      const sh = findShotOrDraft(doc, scene.id, shot.id)
      const m = sh?.camera.marks.find((x) => x.id === id)
      if (m) fn(m)
    })
  }

  if (!active) {
    return (
      <div className="panel-section">
        <div className="panel-title">Position &amp; aim</div>
        <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
          No camera marks yet — drop one and these fields control it directly.
        </p>
        <button
          className="btn"
          style={{ width: '100%' }}
          onClick={() => emit('dropCameraMarkAtView', {})}
        >
          + Drop camera mark at current view
        </button>
      </div>
    )
  }

  const numField = (
    label: string,
    value: number,
    step: number,
    apply: (m: CameraMark, v: number) => void,
    unit?: string
  ): JSX.Element => (
    <div className="field" style={{ flex: 1 }}>
      <label>
        {label}
        {unit ? ` (${unit})` : ''}
      </label>
      <input
        type="number"
        step={step}
        value={Number(value.toFixed(2))}
        onChange={(e) => {
          const v = num(e.target.value)
          if (v !== null) editActive(`camera ${label.toLowerCase()}`, (m) => apply(m, v))
        }}
      />
    </div>
  )

  const markIndex = ordered.findIndex((m) => m.id === active!.id) + 1
  return (
    <div className="panel-section">
      <div className="panel-title">
        Position &amp; aim — mark {markIndex}/{ordered.length}
      </div>
      {active.shot ? (
        <ShotLockNote scene={scene} mark={active} />
      ) : (
        <>
          <div className="field-row">
            {numField('X', active.position.x, 0.1, (m, v) => (m.position.x = v))}
            {numField('Height', active.position.y, 0.1, (m, v) => (m.position.y = Math.max(0, v)))}
            {numField('Z', active.position.z, 0.1, (m, v) => (m.position.z = v))}
          </div>
          <div className="field-row">
            {numField('Pan', toDeg(active.pan), 1, (m, v) => (m.pan = toRad(v)), '°')}
            {numField('Tilt', toDeg(active.tilt), 1, (m, v) => (m.tilt = toRad(clamp(v, -89, 89))), '°')}
            {numField('Roll', toDeg(active.roll), 1, (m, v) => (m.roll = toRad(clamp(v, -180, 180))), '°')}
          </div>
        </>
      )}
      <div className="field-row">
        {numField('Lens', active.focalLength, 1, (m, v) => (m.focalLength = clamp(v, 8, 300)), 'mm')}
        {numField('At time', active.time, 0.1, (m, v) => (m.time = clamp(v, 0, shot.duration)), 's')}
      </div>
      <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4 }}>
        Edits the mark at/before the playhead — scrub the timeline to reach a different mark.
      </p>
    </div>
  )
}

/* ----------------------- camera move presets ------------------------ */

/**
 * Fork (shared-camera-moves): every move of the table shared with Ebook
 * Studio, grouped and named as there, with Blockout's variants; the same rows
 * as list_camera_moves.
 */
const CAMERA_MOVES = cameraMoveListing()

/**
 * Classic camera moves as one-click starting points: pick one, it lays down
 * a full set of marks built around your subject (riding along if the subject
 * moves), then every mark stays editable. Track-style moves also switch on
 * the aim lock.
 */
function CameraMovesSection({ scene }: { scene: Scene }): JSX.Element {
  const [presetId, setPresetId] = useState('dolly-in')
  const selection = useStore((s) => s.selection)
  const moves = CAMERA_MOVES
  const preset = moves.find((p) => p.id === presetId)
  const categories = SHARED_MOVE_CATEGORIES.filter((c) => moves.some((p) => p.category === c.id))
  // Fork: the same pick as SceneManager.applyCameraMove (a selected set kit is skipped while there is cast).
  const hintId = pickFramingSubjectIds(scene.entities, selectedEntityIds(selection), 1)[0]
  const subjectHint = scene.entities.find((e) => e.id === hintId)

  return (
    <div className="panel-section">
      <div className="panel-title">Camera moves</div>
      <div className="field">
        <label>
          {moves.length} moves — built around{' '}
          {subjectHint ? subjectHint.label?.text || subjectHint.name : 'your subject'}
        </label>
        <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
          {categories.map((cat) => (
            <optgroup key={cat.id} label={cat.name.toUpperCase()}>
              {moves.filter((p) => p.category === cat.id).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {preset && (
        <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
          {preset.description}
          {preset.track ? ' Aim-locks onto the subject.' : ''}
          {preset.blockout === 'rig' ? ' Sets the handheld rig and keeps the marks.' : ''}
          {preset.blockout === 'prompt' ? ' Made by the video model from the prompt: the marks stay, the move is named.' : ''}
        </p>
      )}
      <button
        className="btn primary"
        style={{ width: '100%' }}
        onClick={() => getSceneManager()?.applyCameraMove(presetId)}
        title="Replaces this camera's marks with the move (one undo step). Select an entity first to build the move around it; otherwise the first character is used."
      >
        Apply move
      </button>
    </div>
  )
}

/* =========================== C) Camera ============================= */

function CameraInspector({ scene, shot }: { scene: Scene; shot: Shot }): JSX.Element {
  const mutate = useMutate()
  const setSelection = useStore((s) => s.setSelection)
  const switchCamera = useStore((s) => s.switchCamera)
  const addCameraToShot = useStore((s) => s.addCameraToShot)
  const clearCameraMarks = useStore((s) => s.clearCameraMarks)

  const cam = shot.camera
  const orderedMarks = [...cam.marks].sort((a, b) => a.time - b.time)
  const lastMark = orderedMarks[orderedMarks.length - 1]
  const currentFocal = lastMark?.focalLength ?? 35
  const rigSpec = RIGS[cam.rig]
  const activeCamName = shot.cameraName ?? 'A'

  // A camera edit may target the current shot even when it is a draft.
  const editCam = (label: string, fn: (c: Shot['camera']) => void): void => {
    mutate(label, (doc) => {
      const sh = findShotOrDraft(doc, scene.id, shot.id)
      if (sh) fn(sh.camera)
    })
  }

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">Cameras (A/B/C)</div>
        <div className="seg">
          <button
            className="active"
            onClick={() => switchCamera(activeCamName)}
          >
            {activeCamName}
          </button>
          {(shot.cameraBank ?? []).map((b) => (
            <button key={b.name} onClick={() => switchCamera(b.name)}>
              {b.name}
            </button>
          ))}
          <button onClick={() => addCameraToShot()} title="Add a camera">
            +
          </button>
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-title">Camera</div>
        <div className="field">
          <label>Sensor</label>
          <select
            value={cam.sensorId}
            onChange={(e) => {
              const id = e.target.value as SensorId
              editCam('sensor', (c) => (c.sensorId = id))
            }}
          >
            {Object.values(SENSORS).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Lens</label>
          <div className="seg">
            {LENS_SET.map((fl) => (
              <button
                key={fl}
                className={currentFocal === fl ? 'active' : ''}
                onClick={() => emit('setLens', { focalLength: fl })}
              >
                {fl}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>Auto-frame subject</label>
          <div className="seg">
            {SHOT_SIZE_BTNS.map((sz) => (
              <button key={sz} onClick={() => emit('frameSubject', { size: sz })}>
                {sz}
              </button>
            ))}
          </div>
        </div>
      </div>

      <CameraPoseSection scene={scene} shot={shot} />

      <ShotPanel scene={scene} shot={shot} />

      <div className="panel-section">
        <div className="panel-title">Track subject</div>
        <div className="field">
          <label>Keep the camera aimed at…</label>
          <select
            value={cam.trackEntityId ?? ''}
            onChange={(e) =>
              editCam('track subject', (c) => {
                if (e.target.value) c.trackEntityId = e.target.value
                else delete c.trackEntityId
              })
            }
            title="Aim lock: no matter how the camera position moves — marks, a recorded flight, a preset — it stays pointed at this subject. Drone tracking a plane, operator following an actor."
          >
            <option value="">— aim by marks (off) —</option>
            {scene.entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label?.text || e.name}
              </option>
            ))}
          </select>
        </div>
        {cam.trackEntityId && (
          <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4 }}>
            Tracking on: move the camera any way you like — drop marks, record a flight, apply a
            move preset — the lens stays glued to the subject. Focus follows it too when a mark
            sets a focus distance.
          </p>
        )}
      </div>

      <CameraMovesSection scene={scene} />

      <div className="panel-section">
        <div className="panel-title">Rig</div>
        <div className="seg" style={{ marginBottom: 10 }}>
          {(Object.keys(RIGS) as RigId[]).map((id) => (
            <button
              key={id}
              className={cam.rig === id ? 'active' : ''}
              onClick={() => editCam('rig', (c) => (c.rig = id))}
            >
              {RIGS[id].name}
            </button>
          ))}
        </div>
        <p style={{ color: 'var(--text-faint)', fontSize: 11, marginBottom: 10 }}>
          {rigSpec.description}
        </p>
        {(cam.rig === 'handheld' || cam.rig === 'steadicam') && (
          <div className="field">
            <label>Intensity ({cam.rigIntensity.toFixed(2)})</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={cam.rigIntensity}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editCam('rig intensity', (c) => (c.rigIntensity = v))
              }}
            />
          </div>
        )}
        {cam.rig === 'carMount' && (
          <div className="field">
            <label>Mount to</label>
            <select
              value={cam.mountEntityId ?? ''}
              onChange={(e) => {
                const id = e.target.value || undefined
                editCam('mount entity', (c) => (c.mountEntityId = id))
              }}
            >
              <option value="">— none —</option>
              {scene.entities.map((en) => (
                <option key={en.id} value={en.id}>
                  {en.label?.text || en.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="panel-section">
        <div className="panel-title">Marks</div>
        <button
          className="btn primary"
          style={{ width: '100%', marginBottom: 8 }}
          onClick={() => emit('dropCameraMarkAtView', {})}
        >
          Drop camera mark at view (or M)
        </button>
        {orderedMarks.map((m, i) => (
          <div
            key={m.id}
            className="mark-row"
            onClick={() => setSelection({ kind: 'mark', entityId: 'camera', markId: m.id })}
          >
            Mark {i + 1} — {m.time.toFixed(1)}s — {m.focalLength}mm
          </div>
        ))}
        {orderedMarks.length > 0 && (
          <button
            className="btn danger"
            style={{ width: '100%', marginTop: 8 }}
            onClick={() => clearCameraMarks()}
          >
            Clear camera move (delete all marks)
          </button>
        )}
      </div>
    </div>
  )
}

/* =========================== D) Mark =============================== */

function MarkInspector({
  scene,
  shot,
  entityId,
  markId
}: {
  scene: Scene
  shot: Shot
  entityId: string | 'camera'
  markId: string
}): JSX.Element {
  const mutate = useMutate()
  const setSelection = useStore((s) => s.setSelection)

  const isCamera = entityId === 'camera'
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId)
  const track = isCamera ? null : take?.tracks.find((t) => t.entityId === entityId)
  const list: (CameraMark | ActorMark)[] = isCamera ? shot.camera.marks : (track?.marks ?? [])
  const ordered = [...list].sort((a, b) => a.time - b.time)
  const mark = list.find((m) => m.id === markId)

  if (!mark) return <div className="panel-section">Mark not found.</div>

  const index = ordered.findIndex((m) => m.id === markId) + 1
  const actorMark = isCamera ? null : (mark as ActorMark)
  const actorEntity = isCamera ? null : (scene.entities.find((e) => e.id === entityId) ?? null)
  const cameraMark = isCamera ? (mark as CameraMark) : null
  const duration = shot.duration

  const editMark = (label: string, fn: (m: CameraMark | ActorMark) => void): void => {
    mutate(label, (doc) => {
      const sh = findShot(doc, scene.id, shot.id)
      if (!sh) return
      let target: (CameraMark | ActorMark) | undefined
      if (isCamera) {
        target = sh.camera.marks.find((m) => m.id === markId)
      } else {
        const sc = findScene(doc, scene.id)
        const tk = sc?.blocking.find((b) => b.id === sh.blockingTakeId)
        target = tk?.tracks.find((t) => t.entityId === entityId)?.marks.find((m) => m.id === markId)
      }
      if (target) fn(target)
    })
  }

  return (
    <div>
      <div className="panel-section">
        <div className="panel-title">Mark {index}</div>
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>Arrive (s)</label>
            <input
              type="number"
              min={0}
              max={duration}
              step={0.1}
              value={mark.time}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editMark('mark time', (m) => (m.time = clamp(v, 0, duration)))
              }}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Hold (s)</label>
            <input
              type="number"
              min={0}
              max={duration}
              step={0.1}
              value={mark.hold}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editMark('mark hold', (m) => (m.hold = clamp(v, 0, duration)))
              }}
            />
          </div>
        </div>
        <div className="field">
          <label>Ease out ({mark.easeOut.toFixed(2)})</label>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.01}
            value={mark.easeOut}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) editMark('ease out', (m) => (m.easeOut = v))
            }}
          />
        </div>
        <div className="field">
          <label>Ease in ({mark.easeIn.toFixed(2)})</label>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.01}
            value={mark.easeIn}
            onChange={(e) => {
              const v = num(e.target.value)
              if (v !== null) editMark('ease in', (m) => (m.easeIn = v))
            }}
          />
        </div>
      </div>

      {actorMark && (
        <div className="panel-section">
          <div className="panel-title">Gait</div>
          <div className="seg gait-grid">
            {(Object.keys(GAITS) as GaitId[]).map((g) => (
              <button
                key={g}
                className={actorMark.gait === g ? 'active' : ''}
                onClick={() => editMark('gait', (m) => ((m as ActorMark).gait = g))}
              >
                {g}
              </button>
            ))}
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>Altitude (m) — 0 is the ground; raise to fly, lower for pits</label>
            <input
              type="number"
              min={-20}
              max={200}
              step={0.1}
              value={actorMark.position.y}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editMark('mark altitude', (m) => (m.position.y = clamp(v, -20, 200)))
              }}
            />
          </div>
          <div className="field" style={{ marginTop: 8 }}>
            <label>
              <input
                type="checkbox"
                checked={actorMark.arriveHeading !== undefined}
                onChange={(e) => {
                  const on = e.target.checked
                  editMark('mark heading', (m) => {
                    const am = m as ActorMark
                    if (on) am.arriveHeading = actorEntity?.transform.rotationY ?? 0
                    else delete am.arriveHeading
                  })
                }}
                style={{ width: 'auto', marginRight: 6 }}
              />
              Override heading (°)
            </label>
            {actorMark.arriveHeading !== undefined && (
              <input
                type="number"
                min={-360}
                max={360}
                step={5}
                value={toDeg(actorMark.arriveHeading)}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null) editMark('mark heading', (m) => ((m as ActorMark).arriveHeading = toRad(v)))
                }}
              />
            )}
          </div>
          <div className="field-row" style={{ gap: 10, marginTop: 6 }}>
            <label
              style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
              title="Interpolate heading between marks instead of turning toward travel direction, and preserve this mark's gait"
            >
              <input
                type="checkbox"
                checked={actorMark.lockFacing === true}
                onChange={(e) => {
                  const on = e.target.checked
                  editMark('lock facing', (m) => {
                    const am = m as ActorMark
                    if (on) am.lockFacing = true
                    else delete am.lockFacing
                  })
                }}
                style={{ width: 'auto' }}
              />
              Lock facing
            </label>
            <label
              style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
              title="Keep lowest body point on the floor line between consecutive posed marks; turn off for airborne arcs"
            >
              <input
                type="checkbox"
                checked={actorMark.posedMove === true}
                onChange={(e) => {
                  const on = e.target.checked
                  editMark('posed move', (m) => {
                    const am = m as ActorMark
                    if (on) am.posedMove = true
                    else delete am.posedMove
                  })
                }}
                style={{ width: 'auto' }}
              />
              Posed move
            </label>
          </div>
        </div>
      )}

      {actorMark && (
        <MarkClipSection mark={actorMark} entity={actorEntity} editMark={editMark} />
      )}

      {actorMark && (
        <div className="panel-section">
          <div className="panel-title">Board on arrival</div>
          <div className="field">
            <label>After reaching this mark, ride…</label>
            <select
              value={actorMark.attachTo ?? ''}
              onChange={(e) =>
                editMark('board target', (m) => {
                  (m as ActorMark).attachTo = e.target.value || undefined
                })
              }
              title="Boarding: walk to this mark, then attach to a vehicle/prop and move with it — step onto a bus and ride away"
            >
              <option value="">— stay on foot —</option>
              {scene.entities
                .filter((e) => e.id !== entityId)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
      )}

      {actorMark && <MarkPoseSection mark={actorMark} entity={actorEntity} editMark={editMark} />}

      {cameraMark && (
        <div className="panel-section">
          <div className="panel-title">Optics</div>
          <div className="field">
            <label>Focal length (mm)</label>
            <input
              type="number"
              min={8}
              max={300}
              step={1}
              value={cameraMark.focalLength}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null)
                  editMark('focal length', (m) => ((m as CameraMark).focalLength = clamp(v, 8, 300)))
              }}
            />
          </div>
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={cameraMark.focusDistance === undefined}
                onChange={(e) => {
                  const deep = e.target.checked
                  editMark('focus mode', (m) => {
                    (m as CameraMark).focusDistance = deep ? undefined : 3
                  })
                }}
                style={{ width: 'auto', marginRight: 6 }}
              />
              ∞ deep focus
            </label>
          </div>
          {cameraMark.focusDistance !== undefined && (
            <div className="field">
              <label>Focus distance (m)</label>
              <input
                type="number"
                min={0.3}
                max={100}
                step={0.1}
                value={cameraMark.focusDistance}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null)
                    editMark('focus distance', (m) => ((m as CameraMark).focusDistance = clamp(v, 0.3, 100)))
                }}
              />
            </div>
          )}
        </div>
      )}

      <div className="panel-section">
        <div className="panel-title">Position</div>
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>X</label>
            <input
              type="number"
              step={0.1}
              value={mark.position.x}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editMark('mark X', (m) => (m.position.x = v))
              }}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Z</label>
            <input
              type="number"
              step={0.1}
              value={mark.position.z}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) editMark('mark Z', (m) => (m.position.z = v))
              }}
            />
          </div>
        </div>
      </div>

      <div className="panel-section">
        <button
          className="btn danger"
          style={{ width: '100%' }}
          onClick={() => {
            mutate('delete mark', (doc) => {
              const sh = findShot(doc, scene.id, shot.id)
              if (!sh) return
              if (isCamera) {
                sh.camera.marks = sh.camera.marks.filter((m) => m.id !== markId)
                delete sh.camera.move // fork (shared-camera-moves): the path is no longer the move's
              } else {
                const sc = findScene(doc, scene.id)
                const tk = sc?.blocking.find((b) => b.id === sh.blockingTakeId)
                const tr = tk?.tracks.find((t) => t.entityId === entityId)
                if (tr) tr.marks = tr.marks.filter((m) => m.id !== markId)
              }
            })
            setSelection(null)
          }}
        >
          Delete mark
        </button>
      </div>
    </div>
  )
}

/* ------------------------------- pose ----------------------------------- */

const POSES: { id: GaitId; label: string }[] = [
  { id: 'stand', label: 'Stand' },
  { id: 'sit', label: 'Sit' },
  { id: 'crouch', label: 'Crouch' },
  { id: 'lie', label: 'Lie' },
  { id: 'gesture', label: 'Talk' },
  { id: 'fall', label: 'Fallen' }
]

// Fork: labels say which way positive goes; `sign: -1` flips the slider for
// channels where the motions.ts convention raises forward with a NEGATIVE
// value, so dragging right always means forward / out / bend / right.
const ROOT_JOINTS: { key: string; label: string; range: number; sign?: -1 }[] = [
  { key: 'rootX', label: 'Body flip forward', range: 180 },
  { key: 'rootY', label: 'Body spin left', range: 180 },
  { key: 'rootZ', label: 'Body roll right', range: 180 }
]

const JOINTS: { key: string; label: string; range: number; sign?: -1 }[] = [
  { key: 'shoulderLX', label: 'L arm forward', range: 180, sign: -1 },
  { key: 'shoulderRX', label: 'R arm forward', range: 180, sign: -1 },
  { key: 'shoulderLY', label: 'L arm twist', range: 120 },
  { key: 'shoulderRY', label: 'R arm twist', range: 120 },
  { key: 'shoulderLZ', label: 'L arm out', range: 150 },
  { key: 'shoulderRZ', label: 'R arm out', range: 150 },
  { key: 'elbowL', label: 'L elbow bend', range: 150 },
  { key: 'elbowR', label: 'R elbow bend', range: 150 },
  { key: 'hipLX', label: 'L leg forward', range: 120, sign: -1 },
  { key: 'hipRX', label: 'R leg forward', range: 120, sign: -1 },
  { key: 'hipLZ', label: 'L leg out', range: 90 },
  { key: 'hipRZ', label: 'R leg out', range: 90 },
  { key: 'kneeL', label: 'L knee bend', range: 150 },
  { key: 'kneeR', label: 'R knee bend', range: 150 },
  { key: 'torsoX', label: 'Torso lean forward', range: 60 },
  { key: 'torsoY', label: 'Torso twist left', range: 80 },
  { key: 'torsoZ', label: 'Torso tilt right', range: 50 },
  { key: 'headY', label: 'Head turn left', range: 80 },
  { key: 'headX', label: 'Head nod down', range: 45 },
  { key: 'headZ', label: 'Head tilt right', range: 45 }
]

const HAND_JOINTS: { key: 'handL' | 'handR'; label: string }[] = [
  { key: 'handL', label: 'L hand fist' },
  { key: 'handR', label: 'R hand fist' }
]

const DEG = 180 / Math.PI

function CustomAnimSection({
  entity,
  editEntity
}: {
  entity: Entity
  editEntity: (label: string, fn: (e: Entity) => void) => void
}): JSX.Element | null {
  useCustomAnimsVersion()
  const clips = customAnimList(entity.id)
  if (clips.length === 0) return null
  const current = typeof entity.params?.anim === 'string' ? entity.params.anim : ''
  const loop = entity.params?.animLoop !== 0
  const rate = typeof entity.params?.animRate === 'number' ? entity.params.animRate : 1
  const offset = typeof entity.params?.animOffset === 'number' ? entity.params.animOffset : 0

  return (
    <div className="panel-section">
      <div className="panel-title">Embedded Animation (glTF)</div>
      <div className="field">
        <label>Default clip (overridden by mark clips)</label>
        <select
          value={current}
          onChange={(e) => {
            const v = e.target.value
            editEntity('custom anim', (en) => {
              en.params = { ...(en.params ?? {}) }
              if (!v) delete en.params.anim
              else en.params.anim = v
            })
          }}
        >
          <option value="">— rest pose —</option>
          {clips.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name} ({c.duration.toFixed(2)}s)
            </option>
          ))}
        </select>
      </div>
      {current && (
        <>
          <div className="field" style={{ marginTop: 6 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={loop}
                onChange={(e) => {
                  const on = e.target.checked
                  editEntity('custom anim loop', (en) => {
                    en.params = { ...(en.params ?? {}), animLoop: on ? 1 : 0 }
                  })
                }}
                style={{ width: 'auto' }}
              />
              Loop clip
            </label>
          </div>
          <div className="field-row" style={{ marginTop: 6 }}>
            <div className="field" style={{ flex: 1 }}>
              <label>Speed (×)</label>
              <input
                type="number"
                min={-10}
                max={10}
                step={0.1}
                value={rate}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null) {
                    editEntity('custom anim speed', (en) => {
                      en.params = { ...(en.params ?? {}), animRate: clamp(v, -10, 10) }
                    })
                  }
                }}
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>Offset (s)</label>
              <input
                type="number"
                step={0.05}
                value={offset}
                onChange={(e) => {
                  const v = num(e.target.value)
                  if (v !== null) {
                    editEntity('custom anim offset', (en) => {
                      en.params = { ...(en.params ?? {}), animOffset: v }
                    })
                  }
                }}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function MarkClipSection({
  mark,
  entity,
  editMark
}: {
  mark: ActorMark
  entity: Entity | null
  editMark: (label: string, fn: (m: CameraMark | ActorMark) => void) => void
}): JSX.Element | null {
  useMocapLoaded()
  useCustomAnimsVersion()
  const isCustom = Boolean(entity?.assetId.startsWith('custom.'))
  const isBot = Boolean(entity && isMocapAsset(entity.assetId))
  const embedded = isCustom && entity ? customAnimList(entity.id) : []
  if (!isBot && embedded.length === 0 && !mark.clip) return null

  const clipOptions = isCustom
    ? embedded.map((c) => ({ id: c.name, label: `${c.name} (${c.duration.toFixed(2)}s)` }))
    : mocapClipIds()
        .sort()
        .map((id) => {
          const c = mocapClip(id)
          return { id, label: c ? `${id} (${c.duration.toFixed(2)}s)` : id }
        })
  const currentId = mark.clip?.id ?? ''
  const options =
    currentId && !clipOptions.some((o) => o.id === currentId)
      ? [{ id: currentId, label: currentId }, ...clipOptions]
      : clipOptions

  return (
    <div className="panel-section">
      <div className="panel-title">{isCustom ? 'Embedded glTF clip' : 'Mixamo clip'}</div>
      <div className="field">
        <label>{isCustom ? 'Embedded animation clip at this mark' : 'Clip (joint sliders below overlay on top)'}</label>
        <select
          value={currentId}
          onChange={(e) => {
            const id = e.target.value
            editMark('mark clip', (m) => {
              const am = m as ActorMark
              if (!id) delete am.clip
              else am.clip = { ...(am.clip ?? { at: 0 }), id }
            })
          }}
        >
          <option value="">{isCustom ? '— default / rest pose —' : '— none (keyframe rig) —'}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      {mark.clip && (
        <>
          <div className="field" style={{ marginTop: 6 }}>
            <label>Clip time (s)</label>
            <input
              type="number"
              min={0}
              step={0.05}
              value={mark.clip.at}
              onChange={(e) => {
                const v = num(e.target.value)
                if (v !== null) {
                  editMark('clip time', (m) => {
                    const am = m as ActorMark
                    if (am.clip) am.clip = { ...am.clip, at: Math.max(0, v) }
                  })
                }
              }}
            />
          </div>
          <div className="field-row" style={{ gap: 10, marginTop: 6 }}>
            <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={mark.clip.mirror === true}
                onChange={(e) => {
                  const on = e.target.checked
                  editMark('clip mirror', (m) => {
                    const am = m as ActorMark
                    if (!am.clip) return
                    const next = { ...am.clip }
                    if (on) next.mirror = true
                    else delete next.mirror
                    am.clip = next
                  })
                }}
                style={{ width: 'auto' }}
              />
              Mirror L/R
            </label>
            <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={mark.clip.live === true}
                onChange={(e) => {
                  const on = e.target.checked
                  editMark('clip live', (m) => {
                    const am = m as ActorMark
                    if (!am.clip) return
                    const next = { ...am.clip }
                    if (on) next.live = true
                    else delete next.live
                    am.clip = next
                  })
                }}
                style={{ width: 'auto' }}
              />
              Live clock
            </label>
          </div>
          <button
            className="btn small"
            style={{ width: '100%', marginTop: 8 }}
            onClick={() =>
              editMark('clear clip', (m) => {
                delete (m as ActorMark).clip
              })
            }
          >
            Clear clip
          </button>
        </>
      )}
    </div>
  )
}

function PoseSection({
  entity,
  editEntity
}: {
  entity: Entity
  editEntity: (label: string, fn: (e: Entity) => void) => void
}): JSX.Element {
  const pose = typeof entity.params?.pose === 'string' ? entity.params.pose : 'stand'
  const hasOverrides = Object.keys(entity.params ?? {}).some(
    (k) => k.startsWith('joint_') && entity.params![k] !== 0
  )
  const showHands =
    isMocapAsset(entity.assetId) ||
    typeof entity.params?.joint_handL === 'number' ||
    typeof entity.params?.joint_handR === 'number'

  const renderJointSlider = (j: { key: string; label: string; range: number; sign?: -1 }) => {
    const raw = entity.params?.[`joint_${j.key}`]
    const rad = typeof raw === 'number' ? raw : 0
    const deg = Math.round(rad * DEG * (j.sign ?? 1))
    return (
      <div className="field" key={j.key} style={{ marginBottom: 6 }}>
        <label>
          {j.label} ({deg}°)
        </label>
        <input
          type="range"
          min={-j.range}
          max={j.range}
          step={1}
          value={deg}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isNaN(v)) return
            editEntity('pose joint', (en) => {
              en.params = { ...en.params, [`joint_${j.key}`]: (v * (j.sign ?? 1)) / DEG }
            })
          }}
        />
      </div>
    )
  }

  return (
    <div className="panel-section">
      <div className="panel-title">Pose</div>
      <div className="seg gait-grid" style={{ marginBottom: 10 }}>
        {POSES.map((p) => (
          <button
            key={p.id}
            className={pose === p.id ? 'active' : ''}
            onClick={() =>
              editEntity('entity pose', (en) => {
                en.params = { ...en.params, pose: p.id }
              })
            }
          >
            {p.label}
          </button>
        ))}
      </div>
      <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
        The pose applies while the actor has no marks; marks override it with their own gait.
      </p>
      <details open={hasOverrides}>
        <summary
          style={{ cursor: 'pointer', fontSize: 11, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 8 }}
        >
          Pose root &amp; limbs (fight / dance blocking)
        </summary>
        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', marginBottom: 4 }}>
          Whole-body root
        </div>
        {ROOT_JOINTS.map(renderJointSlider)}
        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', margin: '8px 0 4px' }}>
          Limbs &amp; torso
        </div>
        {JOINTS.map(renderJointSlider)}
        {showHands && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', margin: '8px 0 4px' }}>
              Hands (mocap bots)
            </div>
            {HAND_JOINTS.map((h) => {
              const raw = entity.params?.[`joint_${h.key}`]
              const pct = Math.round(clamp(typeof raw === 'number' ? raw : 0, 0, 1) * 100)
              return (
                <div className="field" key={h.key} style={{ marginBottom: 6 }}>
                  <label>
                    {h.label} ({pct}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={pct}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isNaN(v)) return
                      editEntity('pose hand', (en) => {
                        en.params = { ...en.params, [`joint_${h.key}`]: clamp(v / 100, 0, 1) }
                      })
                    }}
                  />
                </div>
              )
            })}
          </>
        )}
        <button
          className="btn small"
          style={{ width: '100%', marginTop: 4 }}
          onClick={() =>
            editEntity('reset pose', (en) => {
              if (!en.params) return
              for (const k of Object.keys(en.params)) {
                if (k.startsWith('joint_')) delete en.params[k]
              }
            })
          }
        >
          Reset limbs
        </button>
      </details>
    </div>
  )
}

interface CopiedMarkPose {
  joints?: Record<string, number>
  clip?: MarkClip
  arriveHeading?: number
  lockFacing?: boolean
  posedMove?: boolean
}

let copiedMarkPose: CopiedMarkPose | null = null

/**
 * Pose at a mark: joint offsets held at this mark and interpolated between
 * marks by the evaluator — keyframed limb choreography (fights, dances, flips),
 * or overlaid on top of `mark.clip` for hybrid Mixamo + custom authoring.
 */
function MarkPoseSection({
  mark,
  entity,
  editMark
}: {
  mark: ActorMark
  entity: Entity | null
  editMark: (label: string, fn: (m: CameraMark | ActorMark) => void) => void
}): JSX.Element {
  const toast = useStore((s) => s.toast)
  const [, bumpPaste] = useState(0)
  const hasPose = Object.values(mark.joints ?? {}).some((v) => v !== 0)
  const showHands =
    (entity ? isMocapAsset(entity.assetId) : false) ||
    mark.joints?.handL !== undefined ||
    mark.joints?.handR !== undefined

  const onCopyPose = (): void => {
    copiedMarkPose = {
      ...(mark.joints ? { joints: { ...mark.joints } } : {}),
      ...(mark.clip ? { clip: { ...mark.clip } } : {}),
      ...(mark.arriveHeading !== undefined ? { arriveHeading: mark.arriveHeading } : {}),
      ...(mark.lockFacing ? { lockFacing: true } : {}),
      ...(mark.posedMove ? { posedMove: true } : {})
    }
    bumpPaste((n) => n + 1)
    toast('Copied pose from mark.', 'info')
  }

  const onPastePose = (): void => {
    if (!copiedMarkPose) return
    const src = copiedMarkPose
    editMark('paste mark pose', (m) => {
      const am = m as ActorMark
      if (src.joints && Object.keys(src.joints).length > 0) am.joints = { ...src.joints }
      else delete am.joints
      if (src.clip) am.clip = { ...src.clip }
      else delete am.clip
      if (src.arriveHeading !== undefined) am.arriveHeading = src.arriveHeading
      else delete am.arriveHeading
      if (src.lockFacing) am.lockFacing = true
      else delete am.lockFacing
      if (src.posedMove) am.posedMove = true
      else delete am.posedMove
    })
    toast('Pasted pose onto mark.', 'success')
  }

  const renderJointSlider = (j: { key: string; label: string; range: number; sign?: -1 }) => {
    const rad = mark.joints?.[j.key] ?? 0
    const deg = Math.round(rad * DEG * (j.sign ?? 1))
    return (
      <div className="field" key={j.key} style={{ marginBottom: 6 }}>
        <label>
          {j.label} ({deg}°)
        </label>
        <input
          type="range"
          min={-j.range}
          max={j.range}
          step={1}
          value={deg}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isNaN(v)) return
            editMark('mark pose', (m) => {
              const am = m as ActorMark
              am.joints = { ...am.joints, [j.key]: (v * (j.sign ?? 1)) / DEG }
            })
          }}
        />
      </div>
    )
  }

  return (
    <div className="panel-section">
      <div className="panel-title">Pose at this mark</div>
      <div className="field-row" style={{ gap: 6, marginBottom: 8 }}>
        <button className="btn small" style={{ flex: 1 }} onClick={onCopyPose}>
          Copy pose
        </button>
        <button className="btn small" style={{ flex: 1 }} disabled={!copiedMarkPose} onClick={onPastePose}>
          Paste pose
        </button>
      </div>
      <p style={{ color: 'var(--text-faint)', fontSize: 11, lineHeight: 1.4, marginBottom: 8 }}>
        Limbs blend from the previous mark's pose to this one while travelling — or overlay on top
        of the selected Mixamo clip.
      </p>
      <details open={hasPose}>
        <summary
          style={{ cursor: 'pointer', fontSize: 11, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 8 }}
        >
          Joint keyframes
        </summary>
        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', marginBottom: 4 }}>
          Whole-body root (flip / spin / roll)
        </div>
        {ROOT_JOINTS.map(renderJointSlider)}
        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', margin: '8px 0 4px' }}>
          Limbs &amp; torso
        </div>
        {JOINTS.map(renderJointSlider)}
        {showHands && (
          <>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', margin: '8px 0 4px' }}>
              Hands (mocap bots)
            </div>
            {HAND_JOINTS.map((h) => {
              const raw = mark.joints?.[h.key] ?? 0
              const pct = Math.round(clamp(raw, 0, 1) * 100)
              return (
                <div className="field" key={h.key} style={{ marginBottom: 6 }}>
                  <label>
                    {h.label} ({pct}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={pct}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isNaN(v)) return
                      editMark('mark hand', (m) => {
                        const am = m as ActorMark
                        am.joints = { ...am.joints, [h.key]: clamp(v / 100, 0, 1) }
                      })
                    }}
                  />
                </div>
              )
            })}
          </>
        )}
        <button
          className="btn small"
          style={{ width: '100%', marginTop: 4 }}
          onClick={() =>
            editMark('reset mark pose', (m) => {
              delete (m as ActorMark).joints
            })
          }
        >
          Reset pose at this mark
        </button>
      </details>
    </div>
  )
}
