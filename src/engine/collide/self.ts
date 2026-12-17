// Fork addition (2026): the self-collision check (an arm in its own torso or head); see MODIFICATIONS.md.
/**
 * Arms in their own body, as the Scene 4 auditor judged them
 * (`.maestro/tlp-scene4/tools/live.spec.ts`, section 5): an arm part below
 * the upper arm (elbow joint, forearm, wrist, hand, fingers, thumb) deeper
 * than 1.5 cm in the chest, waist or head fails, and so does any arm part
 * deeper than 1.5 cm inside the torso core (within 10 cm of the pelvis → chest
 * line; the auditor failed the core at any depth, but a slim waist's front lies
 * inside it, and a hand resting there passes, spec §1); a forearm only grazing the
 * pelvis is a warning (`hipGraze`); a left palm more than 10 cm past the
 * right along the shoulder axis fails (`handsCrossed`).
 *
 * PURE: no DOM / three.js / Electron. Deterministic.
 */

import { TORSO_PARTS, type ArmPart, type BodyVolumes, type TorsoPart } from './body'
import type { MocapPose } from '../mocap/fk'
import type { Effector, PoseFrames } from '../skeleton'
import type { V3 } from '../types'

export const SELF_LIMITS = { depth: 0.015, core: 0.1, crossed: 0.1, minPoints: 3 }

export interface SelfRow {
  kind: 'armInTorso' | 'hipGraze' | 'handsCrossed'
  arm?: 'L' | 'R'
  part?: ArmPart
  into?: TorsoPart
  /** The deepest point's depth (cm); for `handsCrossed`, how far past (cm). */
  depthCm: number
  points?: number
  corePoints?: number
  /** The deepest point (cm) per torso part it went into (deeper than 1.5 cm). */
  hits?: Partial<Record<TorsoPart, number>>
  deepestAt?: V3
}

/** A posed body: its frames, its effectors in the frames' space, a bot's pose, and how to place a point in the world. */
export interface SelfInput {
  frames: PoseFrames
  local: Record<Effector, V3>
  pose?: MocapPose
  world?: (local: V3) => V3
  /** The entity's scale (depths are measured on the unscaled body). */
  scale?: number
}

function segDist(p: V3, a: V3, b: V3): number {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
  const len2 = Math.max(1e-12, ab.x * ab.x + ab.y * ab.y + ab.z * ab.z)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / len2))
  return Math.hypot(p.x - a.x - ab.x * t, p.y - a.y - ab.y * t, p.z - a.z - ab.z * t)
}

const round1 = (v: number): number => Math.round(v * 10) / 10

/** The arms of a posed body in its own torso and head. */
export function selfCollisions(vol: BodyVolumes, input: SelfInput): { fails: SelfRow[]; warnings: SelfRow[] } {
  const { frames, local, pose } = input
  const scale = input.scale ?? 1
  const fails: SelfRow[] = []
  const warnings: SelfRow[] = []
  const arm = vol.armAt(frames, pose)
  for (const side of ['L', 'R'] as const) {
    let worst = 0
    let n = 0
    let core = 0
    let part: ArmPart | undefined
    let into: TorsoPart | undefined
    let at: V3 | undefined
    const hits: Partial<Record<TorsoPart, number>> = {}
    for (const a of arm) {
      if (a.side !== side) continue
      for (const t of TORSO_PARTS) {
        const d = vol.depth(t, a.p, frames, pose) * scale
        // Within the 1.5 cm surface allowance a point passes, also where the waist front lies inside the core (spec §1).
        if (d <= SELF_LIMITS.depth) continue
        if (segDist(a.p, local.pelvis, local.chest) * scale < SELF_LIMITS.core) core++
        n++
        hits[t] = Math.max(hits[t] ?? 0, round1(d * 100))
        if (d > worst) {
          worst = d
          part = a.part
          into = t
          at = a.p
        }
      }
    }
    if (n < SELF_LIMITS.minPoints && !core) continue
    const row: SelfRow = { kind: 'armInTorso', arm: side, part, into, depthCm: round1(worst * 100), points: n, corePoints: core, hits, deepestAt: at && (input.world ? input.world(at) : at) }
    if (core || Object.keys(hits).some((t) => t !== 'pelvis')) fails.push(row)
    else warnings.push({ ...row, kind: 'hipGraze' })
  }
  const rx = local.shoulderR.x - local.shoulderL.x
  const rz = local.shoulderR.z - local.shoulderL.z
  const len = Math.hypot(rx, rz)
  if (len > 1e-9) {
    const cross = (((local.handL.x - local.handR.x) * rx + (local.handL.z - local.handR.z) * rz) / len) * scale
    if (cross > SELF_LIMITS.crossed) fails.push({ kind: 'handsCrossed', depthCm: round1(cross * 100) })
  }
  return { fails, warnings }
}

/** How deep (m) an arm's elbow joint, forearm, wrist and hand reach into the chest, waist and head grown by `margin`; 0 when clear by it. */
export function armIntrusion(vol: BodyVolumes, frames: PoseFrames, side: 'L' | 'R', pose?: MocapPose, margin = 0): number {
  let worst = 0
  for (const a of vol.armAt(frames, pose)) {
    if (a.side !== side) continue
    for (const t of TORSO_PARTS) if (t !== 'pelvis') worst = Math.max(worst, vol.depth(t, a.p, frames, pose, margin))
  }
  return worst
}
