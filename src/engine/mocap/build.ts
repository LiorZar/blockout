// Fork addition (2026): a mocap bot's body build (natural-motion: a bulky bot); see MODIFICATIONS.md.
/**
 * A bot's `build` (0.8..1.3, as the mannequins') widens its body across its
 * bones, never along them: every point riding the trunk, a shoulder or a
 * limb moves away from that bone's axis (its joint to the next joint down
 * the chain) by `w`, so a limb's or the torso's girth scales by w and no
 * length changes. The head, hands, feet and fingers keep their size (the
 * soles stay on the floor, the palms on their grips).
 *
 * `builtRig` applies it once to the engine's proxies (support points,
 * capsules, torso loft, skin offsets) and remembers the result per rig and
 * build; the renderer applies the same rule to the skin (`renderer/mocap/body.ts`).
 * Build 1 is the rig itself.
 *
 * PURE: no DOM / three.js / Electron.
 */

import type { V3 } from '../types'
import { BONE_INDEX, MOCAP_BONES, type MocapBone, type MocapRig } from './rig'

/** The bones a build widens, each with the joint its axis runs to. */
export const BUILD_AXIS: Readonly<Partial<Record<MocapBone, MocapBone>>> = {
  Hips: 'Spine',
  Spine: 'Spine1',
  Spine1: 'Spine2',
  Spine2: 'Neck',
  Neck: 'Head',
  LeftShoulder: 'LeftArm',
  RightShoulder: 'RightArm',
  LeftArm: 'LeftForeArm',
  RightArm: 'RightForeArm',
  LeftForeArm: 'LeftHand',
  RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg',
  RightUpLeg: 'RightLeg',
  LeftLeg: 'LeftFoot',
  RightLeg: 'RightFoot'
}

/** A build parameter clamped to the bodies' range (default 1). */
export function clampBuild(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1.3, Math.max(0.8, v)) : 1
}

/** `p` moved away from the line through a and b by w (its distance from the line scaled by w). */
export function inflatePoint(p: V3, a: V3, b: V3, w: number): V3 {
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
  const L = Math.hypot(d.x, d.y, d.z) || 1
  const u = { x: d.x / L, y: d.y / L, z: d.z / L }
  const r = { x: p.x - a.x, y: p.y - a.y, z: p.z - a.z }
  const t = r.x * u.x + r.y * u.y + r.z * u.z
  return { x: p.x + (w - 1) * (r.x - u.x * t), y: p.y + (w - 1) * (r.y - u.y * t), z: p.z + (w - 1) * (r.z - u.z * t) }
}

/** The move a build gives a point riding core bone `bone` at A-rest position `x` (entity-local, height ×1); none for a bone it doesn't widen. */
export function buildDelta(rig: MocapRig, bone: number, x: V3, w: number): V3 {
  const to = BUILD_AXIS[MOCAP_BONES[bone] as MocapBone]
  if (!to || w === 1) return { x: 0, y: 0, z: 0 }
  const q = inflatePoint(x, rig.rest[bone]!, rig.rest[BONE_INDEX[to]]!, w)
  return { x: q.x - x.x, y: q.y - x.y, z: q.z - x.z }
}

const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })

const BUILT = new WeakMap<MocapRig, Map<number, MocapRig>>()

/** A rig with its proxies widened by build w (remembered); the rig itself at w = 1. */
export function builtRig(rig: MocapRig, w: number): MocapRig {
  if (w === 1) return rig
  let byW = BUILT.get(rig)
  if (!byW) BUILT.set(rig, (byW = new Map()))
  let out = byW.get(w)
  if (out) return out
  const N = MOCAP_BONES.length
  const points = rig.points.map((pt) => {
    if (pt.sub !== undefined) return pt
    const d = buildDelta(rig, pt.bone, add(rig.rest[pt.bone]!, pt.off), w)
    return { ...pt, p: add(pt.p, d), off: add(pt.off, d) }
  })
  const capsules = rig.capsules.map((c) => (c.frame === 'pelvis' ? { ...c, a: { ...c.a, x: c.a.x * w }, b: { ...c.b, x: c.b.x * w }, r: c.r * w } : { ...c, r: c.r * w }))
  const torso = { ys: rig.torso.ys, rings: rig.torso.rings.map((ring) => ring.map(([x, z]): [number, number] => [x * w, z * w])) }
  let skin = rig.skin
  if (skin) {
    const off = Float32Array.from(skin.off)
    for (let v = 0; v < skin.n; v++) {
      const dom = skin.dom[v]!
      if (dom < 0 || dom >= N) continue
      const k = [0, 1, 2, 3].find((s) => skin!.bone[4 * v + s] === dom)
      if (k === undefined) continue
      const x = add(rig.rest[dom]!, { x: skin.off[12 * v + 3 * k]!, y: skin.off[12 * v + 3 * k + 1]!, z: skin.off[12 * v + 3 * k + 2]! })
      const d = buildDelta(rig, dom, x, w)
      for (let s = 0; s < 4; s++) {
        if (skin.bone[4 * v + s]! < 0) continue
        const o = 12 * v + 3 * s
        off[o] = off[o]! + d.x
        off[o + 1] = off[o + 1]! + d.y
        off[o + 2] = off[o + 2]! + d.z
      }
    }
    skin = { ...skin, off }
  }
  out = { ...rig, points, capsules, torso, ...(skin ? { skin } : {}) }
  byW.set(w, out)
  return out
}
