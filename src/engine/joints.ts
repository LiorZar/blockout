// Fork addition (2026): canonical joint-channel registry, validation and deg/rad helpers; see MODIFICATIONS.md.
/**
 * Single source of truth for the 25 legal person joint channels across
 * procedural mannequins, studio mannequins, and Mixamo mocap bots (both
 * standalone keyframe poses and additive overlays on `ActorMark.clip`).
 *
 * Units:
 * - Angular channels (23): radians in the document (`ActorMark.joints`),
 *   degrees in `MotionSketchV1` / `jointsDeg`.
 * - Hand curl channels (`handL`, `handR`): unit scalar `0..1` (0 = relaxed,
 *   1 = closed fist) in BOTH radians and degrees payloads.
 *
 * PURE: no DOM / three.js / Electron.
 */

export const ROOT_JOINT_CHANNELS = ['rootX', 'rootY', 'rootZ'] as const

export const LIMB_JOINT_CHANNELS = [
  'torsoX',
  'torsoY',
  'torsoZ',
  'headX',
  'headY',
  'headZ',
  'shoulderLX',
  'shoulderLY',
  'shoulderLZ',
  'shoulderRX',
  'shoulderRY',
  'shoulderRZ',
  'elbowL',
  'elbowR',
  'hipLX',
  'hipLZ',
  'hipRX',
  'hipRZ',
  'kneeL',
  'kneeR'
] as const

export const HAND_JOINT_CHANNELS = ['handL', 'handR'] as const

export const JOINT_CHANNELS = [
  ...ROOT_JOINT_CHANNELS,
  ...LIMB_JOINT_CHANNELS,
  ...HAND_JOINT_CHANNELS
] as const

export type JointChannel = (typeof JOINT_CHANNELS)[number]

const CHANNEL_SET: ReadonlySet<string> = new Set(JOINT_CHANNELS)
const ROOT_SET: ReadonlySet<string> = new Set(ROOT_JOINT_CHANNELS)
const HAND_SET: ReadonlySet<string> = new Set(HAND_JOINT_CHANNELS)

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

const cleanZero = (n: number): number => (Object.is(n, -0) || n === 0 ? 0 : n)
const round2 = (n: number): number => cleanZero(Math.round(n * 100) / 100)
const round3 = (n: number): number => cleanZero(Math.round(n * 1000) / 1000)

export function isJointChannel(key: string): key is JointChannel {
  return CHANNEL_SET.has(key)
}

export function isRootChannel(key: string): boolean {
  return ROOT_SET.has(key)
}

export function isHandChannel(key: string): boolean {
  return HAND_SET.has(key)
}

/**
 * Validate a plain object of joint overrides and return a clean radian map
 * (with `handL`/`handR` kept in `0..1`). Throws a descriptive error on unknown
 * keys, non-finite numbers, or out-of-range hand curl values.
 */
export function validateJoints(
  input: unknown,
  opts?: { degrees?: boolean; label?: string }
): Record<string, number> {
  const label = opts?.label ?? (opts?.degrees ? 'jointsDeg' : 'joints')
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`${label} must be an object mapping joint channel names to finite numbers.`)
  }
  const out: Record<string, number> = {}
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!CHANNEL_SET.has(key)) {
      throw new Error(
        `${label}: unknown joint channel "${key}". Valid channels: ${JOINT_CHANNELS.join(', ')}.`
      )
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new Error(`${label}.${key} must be a finite number.`)
    }
    if (HAND_SET.has(key)) {
      if (raw < -1e-6 || raw > 1 + 1e-6) {
        throw new Error(`${label}.${key} must be between 0 and 1 (got ${raw}).`)
      }
      out[key] = cleanZero(Math.min(1, Math.max(0, raw)))
    } else {
      out[key] = cleanZero(opts?.degrees ? raw * DEG_TO_RAD : raw)
    }
  }
  return out
}

/** Convert an internal radian joint map to rounded degrees (keeping `handL`/`handR` in `0..1`). */
export function jointsToDeg(joints: Record<string, number> | undefined): Record<string, number> | undefined {
  if (!joints) return undefined
  const entries = Object.entries(joints)
  if (entries.length === 0) return undefined
  const out: Record<string, number> = {}
  for (const [key, val] of entries) {
    if (!Number.isFinite(val)) continue
    out[key] = HAND_SET.has(key) ? round3(val) : round2(val * RAD_TO_DEG)
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Convert a degree joint map to internal radians (keeping `handL`/`handR` in `0..1`). */
export function jointsFromDeg(
  jointsDeg: Record<string, number> | undefined,
  label = 'jointsDeg'
): Record<string, number> | undefined {
  if (!jointsDeg) return undefined
  const out = validateJoints(jointsDeg, { degrees: true, label })
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Resolve mutually-exclusive `joints` (radians) vs `jointsDeg` (degrees) MCP
 * inputs: returns `undefined` when omitted, `null` when explicitly cleared
 * (`null` or `{}`), or a validated non-empty radian map.
 */
export function resolveJointsParam(
  jointsRad: unknown,
  jointsDeg: unknown,
  label = 'joints'
): Record<string, number> | null | undefined {
  if (jointsRad !== undefined && jointsDeg !== undefined) {
    throw new Error(`${label}: pass either joints (radians) or jointsDeg (degrees), not both.`)
  }
  if (jointsRad === undefined && jointsDeg === undefined) return undefined
  const raw = jointsDeg !== undefined ? jointsDeg : jointsRad
  if (raw === null) return null
  const validated = validateJoints(raw, {
    degrees: jointsDeg !== undefined,
    label: jointsDeg !== undefined ? `${label}Deg` : label
  })
  return Object.keys(validated).length > 0 ? validated : null
}
