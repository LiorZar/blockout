// Fork addition (2026): choose an active, role-seeded speech interval and free hand; see MODIFICATIONS.md.
import { clipPose, clipSample, mocapClip, type MocapClip } from '../mocap/clip'
import { mocapRig } from '../mocap/registry'
import { BONE_INDEX } from '../mocap/rig'
import { qconj, qrot, vsub } from '../mocap/quat'
import type { V3 } from '../types'
import { mulberry32 } from './blocking'

type Hands = { L: V3[]; R: V3[] }
const HANDS = new WeakMap<MocapClip, Hands>()

function handPaths(clip: MocapClip): Hands | undefined {
  const known = HANDS.get(clip)
  if (known) return known
  const rig = mocapRig(clip.source)
  if (!rig) return undefined
  const m = { rig, k: 1 }
  const out: Hands = { L: [], R: [] }
  const I = BONE_INDEX
  for (let f = 0; f < clip.frames; f++) {
    const pose = clipPose(m, clipSample(clip, Math.min(f / clip.fps, Math.max(0, clip.duration - 1e-8))))
    const local = qconj(pose.G[I.Spine2]!)
    out.L.push(qrot(local, vsub(pose.P[I.LeftHand]!, pose.P[I.LeftShoulder]!)))
    out.R.push(qrot(local, vsub(pose.P[I.RightHand]!, pose.P[I.RightShoulder]!)))
  }
  HANDS.set(clip, out)
  return out
}

export function speechPhase(id: string, length: number, cue: number, seed: number, hand?: 'L' | 'R', previous?: { at: number; mirror?: boolean }): { at: number; mirror?: boolean } {
  const clip = mocapClip(id)
  const paths = clip && handPaths(clip)
  if (!clip || !paths) return { at: 0 }
  const range = Math.max(0, clip.duration - length)
  const candidates: { at: number; mirror?: boolean; score: number }[] = []
  const point = (side: 'L' | 'R', t: number) => paths[side][Math.min(clip.frames - 1, Math.max(0, Math.round(t * clip.fps)))]!
  for (let i = 0; i <= Math.ceil(range * 10); i++) {
    const at = Math.min(range, i / 10)
    for (const mirror of hand ? [false, true] : [false]) {
      const sides: ('L' | 'R')[] = hand ? [mirror ? hand === 'L' ? 'R' : 'L' : hand] : ['L', 'R']
      let score = 0
      for (const side of sides) {
        const samples = Array.from({ length: 9 }, (_, j) => point(side, at + Math.min(length, Math.max(0, cue - 0.35 + j * 0.7 / 8))))
        for (const a of samples) for (const b of samples) score = Math.max(score, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
      }
      candidates.push({ at, ...(mirror ? { mirror: true } : {}), score })
    }
  }
  const peak = Math.max(...candidates.map((c) => c.score))
  const active = candidates.filter((c) => c.score >= peak * 0.85)
  const fresh = previous ? active.filter((c) => c.mirror !== previous.mirror || Math.abs(c.at - previous.at) > 0.25) : active
  const pool = fresh.length ? fresh : active
  const picked = pool[Math.floor(mulberry32(seed)() * pool.length)]!
  return { at: picked.at, ...(picked.mirror ? { mirror: true } : {}) }
}
