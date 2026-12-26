// Modified in this fork (2026): CameraMark.shot (live shot words), Scene.fights, ActorMark.lockFacing, ActorMark.posedMove, Entity.heldBy (weapons), ActorMark.clip / EntityState.clip (mocap clips), ClipState.step (bot footwork), EntityState.loopPhase (bot foot phase), MarkClip.as, MarkBase.handle (curve handles), MarkClip.live, EntityTrack.acting / holds, Entity.holds, ClipState.act, Scene.dramas and the acting and drama types (natural-motion), Scene.floorPlan (the floor-plan converter); see MODIFICATIONS.md.
/**
 * Blockout document model.
 *
 * A Project owns Scenes. A Scene owns the stage (entities), master blocking
 * takes, and Shots. A Shot owns a camera (marks + rig) and references a
 * blocking take — this is the coverage model: the action stays put, the
 * camera moves between shots.
 *
 * Everything here is plain serializable data. Time is in seconds, distance
 * in meters, angles in radians unless suffixed Deg.
 */

import type { ProjectCast } from './cast'
import type { ShotSpec } from './shot'
export type { CastCharacterEntry, CastClipEntry, CastPropEntry, CustomPropKind, ProjectCast } from './cast'

export interface V3 {
  x: number
  y: number
  z: number
}

export type EntityCategory =
  | 'people'
  | 'animals'
  | 'vehicles'
  | 'furniture'
  | 'props'
  // Fork: holdable weapons (src/engine/weapons.ts).
  | 'weapons'
  | 'environment'
  | 'primitives'
  | 'custom'

export type GaitId =
  | 'stand'
  | 'walk'
  | 'jog'
  | 'run'
  | 'sit'
  | 'lie'
  | 'crouch'
  | 'gesture'
  | 'fall'

export type LightingPresetId =
  | 'day'
  | 'goldenHour'
  | 'night'
  | 'interiorWarm'
  | 'interiorCool'
  | 'club'
  // Physical-sky presets: a real atmospheric-scattering sky dome lit from the
  // scene's sunAzimuth/sunElevation. Fully deterministic (fixed turbidity /
  // rayleigh per preset) so they render byte-identically in clean exports.
  | 'middaySky'
  | 'goldenHourSky'
  | 'blueHourSky'

export type RigId =
  | 'sticks'
  | 'dolly'
  | 'steadicam'
  | 'handheld'
  | 'crane'
  | 'drone'
  | 'carMount'

export type SensorId = 'super16' | 'super35' | 'fullFrame' | 'imax65'

export type ShotSizeId = 'EWS' | 'WS' | 'FS' | 'MS' | 'MCU' | 'CU' | 'ECU'

export type AspectId = '16:9' | '9:16' | '2.39:1' | '4:3' | '1:1'

export interface Label {
  text: string
  /** Hex color like '#e5484d'; tints the model and colors marks/labels. */
  color: string
}

export interface Transform {
  position: V3
  /** Yaw around +Y. Entities are upright; full rotation lives on marks/camera. */
  rotationY: number
  scale: number
}

export interface Entity {
  dramaOwner?: string
  id: string
  /** Catalog asset id, e.g. 'person.man', 'vehicle.suv', or 'custom.<uuid>'. */
  assetId: string
  name: string
  label?: Label
  transform: Transform
  /** Per-asset parameters (height/build sliders, color variants). */
  params?: Record<string, number | string>
  /** For custom imports: path relative to project assets/ dir. */
  sourceFile?: string
  /**
   * Marriage: when set, this entity rides the named entity — it follows the
   * parent's motion (blocking marks, gizmo drags) at a fixed local offset.
   * A married entity with its own marks ignores the marriage while tracked.
   */
  attachedTo?: string
  /** Local offset in the parent's frame (position + yaw), captured at marry time. */
  attachedLocal?: { x: number; y: number; z: number; rotY: number }
  /** Hide this entity in every export pass (still visible in the editor). */
  excludeFromExport?: boolean
  /** Fork (fx-style): draw custom model unlit (flat/self-lit, ignores scene lights and shadows). */
  unlit?: boolean
  /** Fork (fx-style): disable castShadow and receiveShadow on this entity. */
  noShadow?: boolean
  /** Fork (fx-style): brightness multiplier for unlit/glowing effects (0.1..10; implies unlit + noShadow). */
  glow?: number
  /** Fork (fx-style): additive blending for light/energy effects (implies unlit + noShadow). */
  additive?: boolean
  /** Fork (cube-standins): explicitly include (true) or exclude (false) this entity when Cube Stand-Ins mode is active. */
  cubeStandIn?: boolean
  /** Fork (cube-standins): custom colour override (palette name or "#RRGGBB") in Cube Stand-Ins mode. */
  cubeColor?: string
  /**
   * Fork (weapons): this weapon is in a person's hand and follows it through
   * every motion (src/engine/weapons.ts). Wins over marks and marriages; a
   * dangling link is dropped on load.
   */
  heldBy?: HeldBy
  /** Fork (natural-motion): spans (take seconds) when this prop is in a person's hand (src/engine/drama/holds.ts). */
  holds?: HoldSpan[]
}

/** Fork (natural-motion): a prop in a hand from `from` to `to` (seconds). */
export interface HoldSpan {
  source?: V3
  destination?: V3
  beat?: number
  by: string
  hand: 'L' | 'R'
  from: number
  to: number
}

/** Fork (weapons): who holds a weapon, and in which hand. */
export interface HeldBy {
  entityId: string
  hand: 'L' | 'R'
}

/** Shared mark fields. A mark = a position an entity/camera hits at a time. */
export interface MarkBase {
  id: string
  /** Arrival time in seconds from shot start. */
  time: number
  /** Seconds to remain at the mark after arrival. */
  hold: number
  /** 0..1 fraction of travel eased at departure / arrival. */
  easeIn: number
  easeOut: number
  position: V3
  /**
   * Optional waypoints shaping the path from the PREVIOUS mark to this one
   * (catmull-rom through prev → via… → this).
   */
  via?: V3[]
  /**
   * Fork (Lior's test): this mark's curve handle, from the mark to its
   * outgoing Bezier control point (the incoming one mirrors it, so the path
   * stays smooth through the mark). Unset, the legs meet the mark as before.
   */
  handle?: V3
}

export interface ActorMark extends MarkBase {
  /** Gait adopted when travelling TOWARD this mark. */
  gait: GaitId
  /** If set, face this heading (yaw) on arrival; otherwise keep travel heading. */
  arriveHeading?: number
  /**
   * Per-joint pose offsets (radians) held AT this mark and interpolated
   * while travelling between marks — keyframed limb choreography for
   * fight/dance blocking. Keys match the renderer's joint override names
   * (shoulderLX, elbowR, torsoX, headY, …). Missing keys read as 0.
   */
  joints?: Record<string, number>
  /**
   * Boarding: on arriving at this mark, attach to the named entity for the
   * rest of the shot — walk to the bus door, then ride the bus. The offset
   * is captured from this mark's position relative to the vehicle at that
   * moment. Marks after a boarding mark are ignored while attached.
   */
  attachTo?: string
  /**
   * Fork (fight director): while travelling toward this mark, face the blend
   * of the previous mark's and this mark's arriveHeading instead of turning to
   * the travel direction, and keep this mark's own gait (a 'stand' mark
   * slides in pose instead of walking). Lets a fighter back off facing the
   * opponent and keeps the posed rig exact at impact frames.
   */
  lockFacing?: boolean
  /**
   * Fork (motion playback): a motion keyframe. On a leg between two of them
   * the performer keeps its facing and this mark's gait, as with lockFacing,
   * and the body's lowest point travels straight between the keyframes so a
   * body folding onto the floor never dips through it. Travel legs into or
   * out of a motion behave as upstream.
   */
  posedMove?: boolean
  /**
   * Fork (mocap clips): a mocap bot plays library clip `id` here, at clip
   * time `at` (s), mirrored left / right on request. Between two marks on
   * the same clip the clip time runs linearly; `joints` add on top as an
   * overlay; the mark's y is the floor under the clip (src/engine/mocap/clip.ts).
   * Other bodies ignore it.
   */
  clip?: MarkClip
  /** Drama-only start/stop takes on this arrival's walking leg. */
  walkClips?: { start?: string; stop?: string }
}

/** Fork (mocap clips): a library clip at a clip time. */
export interface MarkClip {
  id: string
  at: number
  mirror?: boolean
  /** Fork (mocap-backlog): the seat prop's top under a chair sit, metres over the mark's floor in the body's own size (src/engine/mocap/seat.ts). */
  seat?: number
  /** Fork (set-routines): the motion preset this run plays when the clip isn't its own (a bot's tackle dives on the trip clip), for the prompt. */
  as?: string
  /**
   * Fork (natural-motion): a living hold. Wherever this mark's clip shows (held
   * at the mark, before the first mark, after the last, blending in or out) its
   * clock keeps running, `at + (t − mark.time)`, instead of freezing at `at`; a
   * run of one clip from a living mark starts from that running time.
   */
  live?: boolean
  /** Drama idles keep their body clock while reducing captured neck/head motion. */
  headWeight?: number
}

/**
 * Fork (mocap clips): a mocap bot's clip pose at t — clip `id` at clip time
 * `t`, crossfaded from `from` (absent: the gait and joints pose) by `w`
 * (default 1, all clip).
 */
export interface ClipState {
  id: string
  t: number
  mirror?: boolean
  w?: number
  from?: { id: string; t: number; mirror?: boolean; seat?: number; headWeight?: number }
  headWeight?: number
  /** Generated drama travel fades distinguish departure from arrival. */
  travelBlend?: 'in' | 'out'
  /** Fork (mocap-backlog): the seat top the clip sits on (`MarkClip.seat`). */
  seat?: number
  /** Fork (qa-fixes): the feet step over root travel the clip doesn't make (src/engine/mocap/footwork.ts). */
  step?: ClipStep
  /** Fork (natural-motion): the acting layered on the clip pose at t (src/engine/drama/acting.ts, mocap/act-pose.ts). */
  act?: ActState
}

export interface WalkClip {
  id: string
  t: number
  w: number
  /** Clip time and relative path distance where this take meets the loop. */
  joinT: number
  joinDistance: number
  joinLoopDistance?: number
}

/**
 * Fork (qa-fixes): a window of root travel and turn past a bot's clips, as
 * the pose at t sees it (src/engine/mocap/clip-marks.ts `clipStateAt`).
 */
export interface ClipStep {
  /** The travel done so far and in all over the window, in the body's frame at t (body metres; −z forward). */
  e: { x: number; z: number }
  E: { x: number; z: number }
  /** The turn done so far and in all (rad). */
  a: number
  A: number
  /** Progress through the window (0..1), the steps each foot takes, and the foot stepping first (0 left, 1 right). */
  s: number
  n: number
  lead: 0 | 1
}

export interface CameraMark extends MarkBase {
  /** Orientation at this mark. */
  pan: number
  tilt: number
  roll: number
  focalLength: number
  /** Focus distance in meters; undefined = deep focus. */
  focusDistance?: number
  /**
   * Shot words (fork): when set, this mark's pose is re-solved from the
   * subjects' live positions every frame (src/engine/shot-track.ts); the
   * stored position/pan/tilt/roll/focalLength are the fallback.
   */
  shot?: ShotSpec
}

export interface EntityTrack {
  entityId: string
  marks: ActorMark[]
  /** Fork (natural-motion): a performer's acting over its marks (src/engine/drama/acting.ts); the Drama Director writes it. */
  acting?: ActingTrack
  /** Fork (natural-motion): a prop's hold spans in this take (they win over `Entity.holds`); the Drama Director writes them. */
  holds?: HoldSpan[]
}

/** Fork (natural-motion): the emotion presets (src/engine/drama/emotions.ts). */
export type EmotionId = 'neutral' | 'calm' | 'tender' | 'happy' | 'excited' | 'weary' | 'sad' | 'anxious' | 'surprised' | 'frustrated' | 'angry' | 'defiant'

/** Fork (natural-motion): the part of the body a gesture clip plays on. */
export type ActMask = 'upper' | 'arms' | 'head'

/** Fork (natural-motion): where on a person (or a prop) a hand reaches. */
export type ReachPoint = 'shoulderL' | 'shoulderR' | 'handL' | 'handR' | 'back' | 'grip' | 'mouth'

/**
 * Fork (natural-motion): layers of acting over a performer's base pose, each
 * a closed-form function of take time (seconds): posture from emotion spans,
 * gesture clips on part of the body, head beats, looks and reaches.
 */
export interface ActingTrack {
  seed: number
  posture?: { from: number; to: number; emotion: EmotionId; weight: number; lean?: number }[]
  gestures?: { id: string; at: number; from: number; to: number; weight: number; mask: ActMask; rate?: number; relative?: boolean; keepHead?: boolean; mirror?: boolean; automatic?: boolean; hand?: 'L' | 'R' }[]
  beats?: { t: number; kind: 'nod' | 'shake' | 'tilt' | 'emphasis' | 'breath' | 'sigh'; count: number; speed: 'quick' | 'normal' | 'slow'; size: number; inhale?: number; exhale?: number }[]
  /** `twist` (rad): yaw past the ±70° clamp the chest may add, all on the spine (a seated body turning in its chair). */
  looks?: { from: number; to: number; target: { entityId: string } | { point: V3 }; lag: number; priority?: number; line?: string; style?: 'hold' | 'avert' | 'dart'; twist?: number }[]
  reaches?: { from: number; to: number; hand: 'L' | 'R'; target: { entityId: string; point: ReachPoint }; in: number; out: number; grip?: V3; sip?: boolean }[]
  /**
   * Fork (collide/): a bot's arm swung out of its own body, as the motion check settled it: `angles[k]` (rad, about
   * the shoulder→palm line) at `from + k * step` s, linear between; none outside a run (each starts and ends at 0).
   */
  swings?: { hand: 'L' | 'R'; from: number; step: number; angles: number[] }[]
  /** Fork (collide/): a table's top in front of a seated bot (world: its top and bottom heights, its area as a convex polygon in x, z); the forearms rest on it. */
  rests?: { from: number; to: number; top: number; bottom: number; area: { x: number; z: number }[] }[]
  /** Fork (collide/): the way each arm goes out of the table per stretch it is in it (`over` onto the top; `flip`, round its near edge from `over` to the other way), as the motion check planned (collide/table-rest.ts `restWays`). */
  restWays?: { hand: 'L' | 'R'; from: number; to: number; over: boolean; flip?: true }[]
}

/**
 * Fork (natural-motion): what the acting adds at time t. Euler offsets
 * (rad) in the joint channels' signs: x pitch (positive forward / down, as
 * torsoX and headX), y yaw (positive counter-clockwise, as torsoY and headY),
 * z roll (positive to the right, as torsoZ and headZ); shoulders raise
 * (positive up).
 */
export interface ActState {
  lean?: number
  grip?: Partial<Record<'L' | 'R', number>>
  gaze?: { yaw: number; pitch: number; weight: number }
  spine: V3
  neck: V3
  head: V3
  shoulders: { L: number; R: number }
  gesture?: { id: string; t: number; mirror?: boolean; w: number; mask: ActMask; relative?: boolean; keepHead?: boolean; hand?: 'L' | 'R' }
  layers?: NonNullable<ActState['gesture']>[]
  /** The reaching hands' targets, entity-local (metres, the body's own frame), their weights, and the elbow's (ahead, `we`). */
  reach?: Partial<Record<'L' | 'R', { target: V3; w: number; we?: number }>>
  /** Fork (collide/): the arms' settled swings (rad) at t, after the rest of the acting. */
  swing?: Partial<Record<'L' | 'R', number>>
  /** Fork (collide/): the table top the forearms rest on, entity-local (collide/table-rest.ts). */
  rest?: { top: number; bottom: number; area: { x: number; z: number }[]; over?: Partial<Record<'L' | 'R', boolean>>; round?: Partial<Record<'L' | 'R', number>> }
}

/**
 * A blocking take: the choreography of every moving entity. Scene owns takes;
 * shots reference one, so coverage shares blocking. A shot that needs a
 * variant forks the take.
 */
export interface BlockingTake {
  performanceStart?: number
  dramaEntities?: string[]
  id: string
  name: string
  tracks: EntityTrack[]
}

export interface ShotCamera {
  sensorId: SensorId
  rig: RigId
  /** 0..1, scales rig noise (handheld shake amount, steadicam drift). */
  rigIntensity: number
  /** Seed for rig noise — stored so exports are reproducible. */
  seed: number
  /** Entity to parent the camera to (carMount rig). */
  mountEntityId?: string
  /**
   * Aim lock: keep the camera pointed at this entity no matter how the
   * position moves (marks, recorded flights, presets). Pan/tilt from marks
   * are ignored while set; roll and lens still apply. Focus follows the
   * subject when no mark sets a focusDistance.
   */
  trackEntityId?: string
  /**
   * Fork (shared-camera-moves): the move last applied, an id of the table
   * shared with Ebook Studio (camera-move-names.ts); the prompt's camera line
   * names it first. Cleared when the camera's marks are added, deleted or
   * replaced; retiming a mark keeps it. Undefined in older files.
   */
  move?: string
  marks: CameraMark[]
}

export interface ReferenceVideo {
  /** Path relative to project folder. */
  path: string
  opacity: number
  mode: 'ghost' | 'pip'
  /** Seconds added to shot time when sampling the video. */
  timeOffset: number
}

/** Fork (sound): an audio file played in a shot; editor playback only, never in exports or checks. */
export interface SoundClip {
  id: string
  /** Project-relative path (sounds/…). */
  path: string
  /** Shot seconds the clip starts at (may be negative: the clip started before the shot). */
  start: number
  /** Seconds into the file the clip starts from (default 0). */
  offset?: number
  /** 0..2, default 1. */
  gain?: number
  /** Shown on the bar; default the file name. */
  label?: string
}

export interface Shot {
  id: string
  /** Film-style name, e.g. '1A'. */
  name: string
  duration: number
  fps: number
  aspect: AspectId
  blockingTakeId: string
  /** The ACTIVE camera (playback + export always use this one). */
  camera: ShotCamera
  /** Name of the active camera: 'A', 'B', 'C'… (default 'A'). */
  cameraName?: string
  /** Inactive cameras — switch via the camera inspector (Cam A/B/C chips). */
  cameraBank?: { name: string; camera: ShotCamera }[]
  notes?: string
  referenceVideo?: ReferenceVideo
  /** Fork (sound): the sound clips placed on this shot (voices of a drama's lines are derived, engine/sound.ts). */
  sounds?: SoundClip[]
  /** Set on shots living in scene.drafts: the main shot this is a version of. */
  draftOf?: string
}

export interface SceneEnvironment {
  lighting: LightingPresetId
  /** Sun/key direction. */
  sunAzimuth: number
  sunElevation: number
  /** 0..1 atmosphere density. */
  fog: number
}

/**
 * A Gaussian-splat / photogrammetry scan of a real location, imported as a
 * blocking environment. Scan a place with a phone (Polycam/Luma/Scaniverse)
 * or any video-to-3D tool and block the action inside it. Editor-only: scans
 * are a staging aid and are hidden in every export pass so the deterministic
 * motion-reference package stays grey-box and byte-reproducible (they are
 * listed in metadata.json for the downstream generator's context).
 */
export interface ScanRef {
  id: string
  name: string
  /** Project-relative path, always 'scans/<file>' (.ply/.splat/.spz/.ksplat). */
  file: string
  /** World position of the scan's origin. */
  position: V3
  /** Yaw around +Y (radians). */
  rotationY: number
  /** Uniform scale. */
  scale: number
  /** Hidden in the editor viewport when false (still never exported). */
  visible: boolean
  /**
   * Pitch the scan 180° — many .splat exports (antimatter15-format tools)
   * are Y-down and load upside-down; this rights them without re-processing.
   */
  flipped?: boolean
  /**
   * Reserved for a future holdout/matte pass — when true the scan would be
   * treated as an occluder rather than visible geometry. Parsed and preserved
   * but not yet acted on.
   */
  holdout?: boolean
}

/** Fight director (fork; src/engine/fight/): how one blow of a beat ends. */
export type FightOutcome = 'hit' | 'block' | 'parry' | 'slip' | 'duck' | 'miss' | 'ko'

/** One scripted blow: `<who> <move> [to head|body|legs] [-> outcome, …] [power p] [at t s]`. */
export interface FightBeat {
  /** Index into FightDoc.fighterIds. */
  attacker: 0 | 1
  /** Motion id of the strike. */
  move: string
  target: 'head' | 'body' | 'legs'
  /** One per impact; shorter lists pad with 'block' for earlier impacts. */
  outcomes: FightOutcome[]
  /** 0.2..1, default 0.7. */
  power: number
  /** Explicit start time (s). */
  at?: number
}

/** A scripted two-fighter fight, solved into ordinary actor marks. */
export interface FightDoc {
  id: string
  name: string
  fighterIds: [string, string]
  beats: FightBeat[]
  /** Default 0.4. */
  startT: number
  origin: { x: number; z: number; heading: number }
  /** Default 0.35 s between a beat's recovery and the next step-in. */
  beatGap: number
  /** Default 1.5, range 1..3. */
  exaggeration: number
  coverage?: 'master' | 'punch-in' | 'over-shoulder' | 'follow'
}

/** Fork (natural-motion): a drama's performer (src/engine/drama/script.ts). Missing entities are spawned as mocap bots. */
export interface DramaCast {
  roleId?: string
  presence?: { from: number; to: number }[]
  who: string
  entityId?: string
  assetId: string
  build?: number
  height?: number
  start: { x: number; z: number; heading: number }
  posture: 'stand' | 'sit'
  /** The seat (a seat prop's label) a seated performer starts on. */
  seat?: string
}

/** Fork (natural-motion): a spoken line, its voice span in scene seconds; the text keeps its tags and capitals. */
export interface DramaLine {
  still?: boolean
  id: string
  who: string
  to?: string
  text: string
  start: number
  end: number
  emotion?: { t: number; emotion: EmotionId }[]
  /** Fork (sound): project-relative path of the line's recorded voice, played from the line's start. */
  audio?: string
}

/** Fork (natural-motion): a storyboard shot: a camera window into the performance (scene seconds). */
export interface DramaShot {
  cameraFromShotId?: string
  id: string
  start: number
  duration: number
  size?: string
  angle?: string
  movement?: string
  subjects?: string[]
  action?: string
}

/** Fork (natural-motion): a set piece a drama script brings (placed when the scene has nothing by that label). */
export interface DramaSetPiece {
  assetId: string
  label: string
  x: number
  z: number
  y?: number
  rotationDeg?: number
  scale?: number
}

/** Fork (natural-motion): what the Drama Director stages: cast, lines, beats (the beat grammar) and shots, and optionally its set. */
export interface DramaScript {
  name: string
  seed: number
  set?: DramaSetPiece[]
  cast: DramaCast[]
  lines: DramaLine[]
  beats: string
  shots: DramaShot[]
}

/** Fork (natural-motion): a staged drama: its script and the Blockout shot each storyboard shot became. */
export interface DramaDoc extends DramaScript {
  bindings?: Record<string, string>
  setIds?: Record<string, string>
  takeIds?: Record<string, string>
  id: string
  shotIds: Record<string, string>
}

/**
 * Fork (floor plan): a plan drawn in the floor-plan editor, as applied to a
 * scene. `plan` is the normalized JSON v2 plan; `ids` and `shotIds` map each
 * plan key (`type:label#n`, walls `wall#i`) to the entity or shot it built.
 */
export interface FloorPlanDoc {
  plan: Record<string, unknown>
  ids: Record<string, string>
  shotIds: Record<string, string>
}

export interface Scene {
  id: string
  name: string
  number: number
  environment: SceneEnvironment
  entities: Entity[]
  /** Imported Gaussian-splat / photogrammetry environments (editor-only). */
  scans?: ScanRef[]
  /** Scripted fights (fork; the Fight Director). Their solved marks live in the blocking takes. */
  fights?: FightDoc[]
  /** Fork (natural-motion): staged dramas (the Drama Director). Their solved marks and acting live in their shots' takes. */
  dramas?: DramaDoc[]
  /** Fork (floor plan): the floor plan applied to this scene, and the entities and shots it owns (engine/floor-plan.ts). */
  floorPlan?: FloorPlanDoc
  /** Fork (cube-standins): render cast figures as flat-coloured body-sized boxes with a facing edge for video-model guides. */
  cubeStandIns?: boolean
  blocking: BlockingTake[]
  shots: Shot[]
  /**
   * Draft versions of shots (experiments — "1A v1", "1A v2"). Full Shot
   * objects with draftOf pointing at the main shot; playable and exportable
   * like any shot, listed separately in the rail, promotable back.
   */
  drafts?: Shot[]
}

export interface ProjectDoc {
  /** Schema version for forward migration. */
  version: 1
  id: string
  name: string
  settings: {
    defaultProfileId: string
  }
  /** Fork (project-cast): custom rigged characters and held props bundled under cast/. */
  cast?: ProjectCast
  scenes: Scene[]
}

/** Result of evaluating one entity at time t. */
export interface EntityState {
  acting?: ActState
  dramaMotion?: true
  walkClip?: WalkClip
  propTilt?: number
  entityId: string
  position: V3
  /** Travel heading (yaw). */
  heading: number
  gait: GaitId
  /** Meters travelled since shot start — drives gait cycle phase. */
  distanceTravelled: number
  /** Current speed m/s (0 when holding). */
  speed: number
  /** Interpolated per-joint pose offsets from the marks (radians). */
  joints?: Record<string, number>
  /** Fork (mocap clips): the clip a mocap bot plays now (joints add on top). */
  clip?: ClipState
  /** Fork (set-routines): a mocap bot's foot phase (cycles) its gait loops play at (mocap/loop-phase.ts). */
  loopPhase?: number
}

/** Result of evaluating the camera at time t (rig noise already applied). */
export interface CameraState {
  position: V3
  pan: number
  tilt: number
  roll: number
  focalLength: number
  focusDistance?: number
  /** Vertical FOV in radians for the shot's sensor + aspect. */
  vfov: number
}

export interface ShotState {
  time: number
  camera: CameraState
  entities: EntityState[]
}
