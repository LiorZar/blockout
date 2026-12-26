// Modified for cross-platform Windows support in 2026, and in this fork (scene.fights and heldBy migration, malformed mark clips dropped, natural-motion acting sanitized, a malformed floor-plan doc dropped); see MODIFICATIONS.md.
/**
 * Document creation, validation, and git-friendly serialization.
 * Projects are folders; this module owns the JSON shape. Serialization is
 * pretty-printed with stable key order so diffs stay reviewable.
 */

import { newId } from './ids'
import type {
  ActorMark,
  BlockingTake,
  CameraMark,
  Entity,
  FightDoc,
  GaitId,
  ProjectDoc,
  Scene,
  ScanRef,
  Shot,
  V3
} from './types'
import { normalizeProjectRelativePath } from '../shared/portable-paths'
import { sanitizeProjectCast } from './cast'
import { sanitizeHolds } from './weapons'
import { sanitizeClipMarks } from './mocap/clip-marks'
import { sanitizeActing } from './drama/acting'
import { sanitizeDramaHolds } from './drama/holds'
import { sanitizeDramas } from './drama/script'
import { sanitizeSounds } from './sound'

export const SCHEMA_VERSION = 1 as const

export function createProject(name: string): ProjectDoc {
  const doc: ProjectDoc = {
    version: SCHEMA_VERSION,
    id: newId('proj'),
    name,
    settings: { defaultProfileId: 'minimax-h3-max' }, // Fork: the model built for this job
    scenes: []
  }
  doc.scenes.push(createScene(1))
  return doc
}

export function createScene(number: number): Scene {
  const take: BlockingTake = { id: newId('take'), name: 'Master', tracks: [] }
  const scene: Scene = {
    id: newId('scene'),
    name: `Scene ${number}`,
    number,
    environment: { lighting: 'day', sunAzimuth: 0.8, sunElevation: 0.9, fog: 0 },
    entities: [],
    blocking: [take],
    shots: [],
    scans: [],
    fights: []
  }
  scene.shots.push(createShot(scene, `${number}A`))
  return scene
}

export function createShot(scene: Scene, name: string): Shot {
  return {
    id: newId('shot'),
    name,
    duration: 5,
    fps: 24,
    aspect: '16:9',
    blockingTakeId: scene.blocking[0]!.id,
    camera: {
      sensorId: 'super35',
      rig: 'sticks',
      rigIntensity: 0.5,
      seed: Math.floor(Math.random() * 1e9),
      marks: []
    }
  }
}

export function createScan(name: string, file: string, position: V3): ScanRef {
  return {
    id: newId('scan'),
    name,
    file,
    position,
    rotationY: 0,
    scale: 1,
    visible: true
  }
}

export function createEntity(assetId: string, name: string, position: V3): Entity {
  return {
    id: newId('ent'),
    assetId,
    name,
    transform: { position, rotationY: 0, scale: 1 }
  }
}

export function createActorMark(position: V3, time: number, gait: GaitId = 'walk'): ActorMark {
  return { id: newId('mark'), time, hold: 0, easeIn: 0.25, easeOut: 0.25, position, gait }
}

export function createCameraMark(
  position: V3,
  time: number,
  pan: number,
  tilt: number,
  focalLength: number
): CameraMark {
  return {
    id: newId('cmark'),
    time,
    hold: 0,
    easeIn: 0.3,
    easeOut: 0.3,
    position,
    pan,
    tilt,
    roll: 0,
    focalLength
  }
}

/* ------------------------------ validation ------------------------------ */

export interface ValidationIssue {
  path: string
  message: string
}

export function validateProject(doc: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const err = (path: string, message: string) => issues.push({ path, message })
  if (typeof doc !== 'object' || doc === null) {
    err('$', 'project is not an object')
    return issues
  }
  const p = doc as Record<string, unknown>
  if (p.version !== 1) err('version', `unsupported schema version ${String(p.version)}`)
  if (typeof p.name !== 'string') err('name', 'missing project name')
  if (p.cast !== undefined) {
    if (typeof p.cast !== 'object' || p.cast === null || Array.isArray(p.cast)) {
      err('cast', 'cast must be an object')
    } else {
      const castObj = p.cast as Record<string, unknown>
      for (const listKey of ['characters', 'props', 'clips'] as const) {
        const list = castObj[listKey]
        if (!Array.isArray(list)) continue
        list.forEach((entry: unknown, idx: number) => {
          if (typeof entry !== 'object' || entry === null) return
          const file = (entry as Record<string, unknown>).file
          if (file !== undefined && (typeof file !== 'string' || normalizeProjectRelativePath(file) === null)) {
            err(`cast.${listKey}[${idx}].file`, 'must be a relative path inside the project')
          }
        })
      }
    }
  }
  if (!Array.isArray(p.scenes)) {
    err('scenes', 'missing scenes array')
    return issues
  }
  p.scenes.forEach((s: unknown, i: number) => {
    if (typeof s !== 'object' || s === null) return err(`scenes[${i}]`, 'scene is not an object')
    const scene = s as Record<string, unknown>
    if (typeof scene.id !== 'string') err(`scenes[${i}].id`, 'missing id')
    if (!Array.isArray(scene.entities)) err(`scenes[${i}].entities`, 'missing entities')
    else {
      ;(scene.entities as unknown[]).forEach((entity: unknown, j: number) => {
        if (typeof entity !== 'object' || entity === null) return
        const sourceFile = (entity as Record<string, unknown>).sourceFile
        if (sourceFile !== undefined &&
          (typeof sourceFile !== 'string' || normalizeProjectRelativePath(sourceFile) === null)) {
          err(`scenes[${i}].entities[${j}].sourceFile`, 'must be a relative path inside the project')
        }
      })
    }
    if (!Array.isArray(scene.blocking) || (scene.blocking as unknown[]).length === 0)
      err(`scenes[${i}].blocking`, 'scene needs at least one blocking take')
    if (!Array.isArray(scene.shots)) err(`scenes[${i}].shots`, 'missing shots')
    else {
      const takeIds = new Set(
        (Array.isArray(scene.blocking) ? (scene.blocking as { id?: unknown }[]) : [])
          .map((b) => b.id)
          .filter((x): x is string => typeof x === 'string')
      )
      ;(scene.shots as unknown[]).forEach((sh: unknown, j: number) => {
        if (typeof sh !== 'object' || sh === null) return err(`scenes[${i}].shots[${j}]`, 'not an object')
        const shot = sh as Record<string, unknown>
        if (typeof shot.duration !== 'number' || shot.duration <= 0)
          err(`scenes[${i}].shots[${j}].duration`, 'duration must be > 0')
        if (typeof shot.blockingTakeId !== 'string' || !takeIds.has(shot.blockingTakeId))
          err(`scenes[${i}].shots[${j}].blockingTakeId`, 'references a missing blocking take')
        const camera = shot.camera as Record<string, unknown> | undefined
        if (!camera || !Array.isArray(camera.marks)) err(`scenes[${i}].shots[${j}].camera`, 'missing camera')
        const reference = shot.referenceVideo as Record<string, unknown> | undefined
        if (reference &&
          (typeof reference.path !== 'string' || normalizeProjectRelativePath(reference.path) === null)) {
          err(`scenes[${i}].shots[${j}].referenceVideo.path`, 'must be a relative path inside the project')
        }
      })
    }
    if (Array.isArray(scene.drafts)) {
      ;(scene.drafts as unknown[]).forEach((draft: unknown, j: number) => {
        if (typeof draft !== 'object' || draft === null) return
        const reference = (draft as Record<string, unknown>).referenceVideo as
          | Record<string, unknown>
          | undefined
        if (reference &&
          (typeof reference.path !== 'string' || normalizeProjectRelativePath(reference.path) === null)) {
          err(`scenes[${i}].drafts[${j}].referenceVideo.path`, 'must be a relative path inside the project')
        }
      })
    }
  })
  return issues
}

function requirePortableProjectPath(value: string, location: string): string {
  const normalized = normalizeProjectRelativePath(value)
  if (!normalized) throw new Error(`${location}: must be a relative path inside the project`)
  return normalized
}

function normalizeProjectPaths(doc: ProjectDoc): ProjectDoc {
  if (doc.cast) {
    for (const [i, c] of (doc.cast.characters ?? []).entries()) {
      c.file = requirePortableProjectPath(c.file, `cast.characters[${i}].file`)
    }
    for (const [i, p] of (doc.cast.props ?? []).entries()) {
      p.file = requirePortableProjectPath(p.file, `cast.props[${i}].file`)
    }
    for (const [i, cl] of (doc.cast.clips ?? []).entries()) {
      cl.file = requirePortableProjectPath(cl.file, `cast.clips[${i}].file`)
    }
  }
  for (const [sceneIndex, scene] of doc.scenes.entries()) {
    for (const [entityIndex, entity] of scene.entities.entries()) {
      if (entity.sourceFile !== undefined) {
        entity.sourceFile = requirePortableProjectPath(
          entity.sourceFile,
          `scenes[${sceneIndex}].entities[${entityIndex}].sourceFile`
        )
      }
    }
    for (const [shotIndex, shot] of [...scene.shots, ...(scene.drafts ?? [])].entries()) {
      if (shot.referenceVideo) {
        shot.referenceVideo.path = requirePortableProjectPath(
          shot.referenceVideo.path,
          `scenes[${sceneIndex}].shotsOrDrafts[${shotIndex}].referenceVideo.path`
        )
      }
    }
  }
  return doc
}

/* ---------------------------- serialization ----------------------------- */

/** Recursively sort object keys so serialization is byte-stable. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = stable(v)
    }
    return out
  }
  return value
}

export function serializeProject(doc: ProjectDoc): string {
  const copy = JSON.parse(JSON.stringify(doc)) as ProjectDoc
  return JSON.stringify(stable(normalizeProjectPaths(copy)), null, 2) + '\n'
}

/**
 * Forward-migrate a validated document in place. Additive fields introduced
 * after v1 (like scene.scans) are normalized here so the rest of the app can
 * rely on their shape without version-gating. Never throws — an unrecognized
 * value is replaced with its safe default rather than rejected.
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function isFloorPlanDoc(v: unknown): boolean {
  return isObj(v) && isObj(v.plan) && isObj(v.ids) && isObj(v.shotIds)
}

function migrateProject(doc: ProjectDoc): ProjectDoc {
  // Fork (project-cast): sanitize optional bundled cast entries (drop malformed, keep undefined when empty).
  const cast = sanitizeProjectCast((doc as { cast?: unknown }).cast, normalizeProjectRelativePath)
  if (cast) doc.cast = cast
  else delete doc.cast
  for (const scene of doc.scenes) {
    // Fork (cube-standins): sanitize optional scene cube-stand-ins mode toggle.
    if (scene.cubeStandIns !== true) delete scene.cubeStandIns
    // Fork (fx-style & cube-standins): sanitize optional custom effect and cube-stand-in flags on entities.
    for (const entity of scene.entities) {
      if (entity.unlit !== true) delete entity.unlit
      if (entity.noShadow !== true) delete entity.noShadow
      if (entity.additive !== true) delete entity.additive
      if (typeof entity.glow === 'number' && Number.isFinite(entity.glow) && entity.glow > 0) {
        entity.glow = Math.min(10, Math.max(0.1, entity.glow))
      } else {
        delete entity.glow
      }
      if (typeof entity.cubeStandIn !== 'boolean') delete entity.cubeStandIn
      if (typeof entity.cubeColor !== 'string' || !entity.cubeColor.trim()) delete entity.cubeColor
    }
    // Fork: held weapons — drop dangling or impossible heldBy links.
    sanitizeHolds(scene.entities)
    // Fork: mocap clip marks — a malformed optional `clip` is dropped.
    sanitizeClipMarks(scene)
    // Fork (natural-motion): acting tracks — malformed entries are dropped.
    sanitizeActing(scene)
    if (Array.isArray(scene.blocking)) for (const take of scene.blocking)
      if (take && typeof take === 'object' && !Number.isFinite(take.performanceStart)) delete take.performanceStart
    sanitizeDramaHolds(scene)
    sanitizeDramas(scene)
    // Fork (sound): placed sound clips — a bad one is dropped, never its shot.
    for (const shot of [...(Array.isArray(scene.shots) ? scene.shots : []), ...(Array.isArray(scene.drafts) ? scene.drafts : [])])
      if (shot && typeof shot === 'object') sanitizeSounds(shot, normalizeProjectRelativePath)
    // Fork (floor plan): the applied plan's doc — malformed → dropped (engine/floor-plan.ts).
    if (!isFloorPlanDoc((scene as { floorPlan?: unknown }).floorPlan)) delete scene.floorPlan
    // Fork: scripted fights (src/engine/fight/) — missing or malformed → [].
    const fights = (scene as { fights?: unknown }).fights
    scene.fights = Array.isArray(fights)
      ? fights.filter((f): f is FightDoc => typeof f === 'object' && f !== null && !Array.isArray(f))
      : []
    const raw = (scene as { scans?: unknown }).scans
    if (!Array.isArray(raw)) {
      scene.scans = []
      continue
    }
    // Keep only well-formed scan refs; fill missing transform fields.
    scene.scans = raw
      .filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null)
      .map((s): ScanRef => {
        const pos = (s.position ?? {}) as Partial<V3>
        // Normalize to a portable project-relative path (Windows docs may
        // carry backslashes); a scan that can't normalize is dropped below.
        const file = typeof s.file === 'string' ? (normalizeProjectRelativePath(s.file) ?? '') : ''
        return {
          id: typeof s.id === 'string' ? s.id : newId('scan'),
          name: typeof s.name === 'string' ? s.name : 'Scan',
          file,
          position: {
            x: typeof pos.x === 'number' ? pos.x : 0,
            y: typeof pos.y === 'number' ? pos.y : 0,
            z: typeof pos.z === 'number' ? pos.z : 0
          },
          rotationY: typeof s.rotationY === 'number' ? s.rotationY : 0,
          ...(s.flipped === true ? { flipped: true } : {}),
          scale: typeof s.scale === 'number' && s.scale > 0 ? s.scale : 1,
          visible: s.visible !== false,
          ...(s.holdout === true ? { holdout: true } : {})
        }
      })
      .filter((s) => s.file !== '')
  }
  return doc
}

export function parseProject(json: string): { doc: ProjectDoc | null; issues: ValidationIssue[] } {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch (e) {
    return { doc: null, issues: [{ path: '$', message: `invalid JSON: ${(e as Error).message}` }] }
  }
  const issues = validateProject(raw)
  if (issues.length > 0) return { doc: null, issues }
  // Order matters only by convention: migrate fills additive fields (scans),
  // then path normalization enforces portable project-relative paths.
  return { doc: normalizeProjectPaths(migrateProject(raw as ProjectDoc)), issues: [] }
}
