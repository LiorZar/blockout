// Fork addition (2026): world-space support samples after the plant lock and gait blend.
import { footProgress } from '../mocap/footwork'
import { GAITS } from '../gaits'
import { gaitClipId } from '../mocap/gait-clips'
import { plantSample } from '../mocap/plant-lock'
import type { FinalPose } from '../mocap/final-pose'
import type { PersonDims } from '../skeleton'
import type { EntityState } from '../types'

export type Support = { part: 'toe' | 'heel'; x: number; z: number }
export type Feet = Partial<Record<'L' | 'R', Support>>

export function supports(st: EntityState, pose: FinalPose, dims: PersonDims, scale: number, assetId: string): Feet {
  const feet: Feet = {}
  // A chair supports the seated body while its feet gather for a rise.
  if (st.clip?.seat !== undefined && (pose.points.pelvis.y - st.position.y) / scale < st.clip.seat + 0.3) return feet
  const m = dims.mocap
  const at = { ...st.position, heading: st.heading }
  const sample = m && pose.pose && plantSample(m, pose.pose, { x: 0, z: 0, heading: at.heading }, 0)
  for (const side of ['L', 'R'] as const) {
    const step = st.clip?.step
    if (step && footProgress(step.s, step.n, step.lead === (side === 'L' ? 0 : 1) ? 0 : 1).lift >= 0) continue
    if (GAITS[st.gait].travels && st.speed > 0.05 && (!st.clip || (st.clip.w ?? 1) < 1)) {
      const raw = st.distanceTravelled / (GAITS[st.gait].strideLength * scale)
      const phase = gaitClipId(assetId, st.gait, st.speed) ? st.loopPhase ?? raw : raw
      const u = (phase + (side === 'R' ? 0.5 : 0)) % 1
      if (u < 0.05 || u > 0.45) continue
    }
    const p = sample?.[side]
    if (!p) {
      const tip = pose.points[side === 'L' ? 'footL' : 'footR']
      if (tip.y - st.position.y <= 0.035 * scale) feet[side] = { ...tip, part: 'toe' }
      continue
    }
    const down = Math.min(p.ankleUp, p.toeUp)
    if (down > 0.012 * m!.k || st.position.y > 0.08) continue
    const heel = p.ankleUp < p.toeUp - 0.003
    const v = heel ? p.ankle : p.toe
    feet[side] = { part: heel ? 'heel' : 'toe', x: at.x + scale * v.x, z: at.z + scale * v.z }
  }
  return feet
}

export function stanceDrift(samples: (Support | undefined)[], fps: number) {
  let worst = 0
  let index = 0
  let contacts = 0
  let frames = 0
  for (let i = 0; i < samples.length;) {
    const first = samples[i]
    if (!first) {
      i++
      continue
    }
    let j = i + 1
    while (samples[j]?.part === first.part) j++
    // A toe brushing the ground for a frame is not a stance.
    if (j - i >= Math.max(2, Math.ceil(0.08 * fps))) {
      contacts++
      frames += j - i
      for (let f = i + 1; f < j; f++) {
        const point = samples[f]!
        const drift = Math.hypot(point.x - first.x, point.z - first.z)
        if (drift > worst) {
          worst = drift
          index = f
        }
      }
    }
    i = j
  }
  return { worst, index, contacts, frames }
}
