// Fork addition (2026): the rest turn that keeps a hanging mannequin arm off its hips (collide/); see MODIFICATIONS.md.
import { poseFrames, type PersonDims } from '../skeleton'
import { volumesOf } from './body'

/** How far (m) the hanging forearm and hand stay off the pelvis and waist. */
export const REST_CLEAR = 0.01

const CACHE = new Map<string, number>()

/** Deepest (m) the forearm and hand of an arm turned out by `turn` reach into the pelvis and waist grown by REST_CLEAR. */
function hipDepth(d: PersonDims, turn: number): number {
  const vol = volumesOf(d)
  const frames = poseFrames(d, { shoulderLZ: turn, shoulderRZ: turn })
  let worst = 0
  for (const a of vol.armAt(frames)) {
    if (a.part === 'elbowJoint') continue
    worst = Math.max(worst, vol.depth('pelvis', a.p, frames, undefined, REST_CLEAR), vol.depth('waist', a.p, frames, undefined, REST_CLEAR))
  }
  return worst
}

/**
 * The smallest outward turn (rad) of a mannequin's hanging arm that keeps its
 * forearm and hand REST_CLEAR off the pelvis and waist (bisection, to 1e-7;
 * cached per sculpt, build and height). `d` is the body without its rest turn.
 */
export function armRestOf(d: PersonDims): number {
  const sc = d.sculpt!
  const key = `${sc.female}|${sc.build}|${d.H}`
  let r = CACHE.get(key)
  if (r === undefined) {
    let lo = 0
    let hi = 0.5
    if (hipDepth(d, lo) === 0) hi = 0
    while (hi - lo > 1e-7) {
      const mid = (lo + hi) / 2
      if (hipDepth(d, mid) > 0) lo = mid
      else hi = mid
    }
    r = hi
    CACHE.set(key, r)
  }
  return r
}
