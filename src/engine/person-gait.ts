// Fork addition (2026): procedural gait math shared with viewport/builders.ts.
import { lowestY, type BodyShape } from './floor'
import { GAITS } from './gaits'
import { restTurn, type PersonDims } from './skeleton'
import type { AnimInput } from './mocap/inputs'
import type { RigLocals } from './mocap/fk'
import type { V3 } from './types'

type Axis = V3 & { set(x: number, y: number, z: number): void }
type Joint = { rotation: Axis }
type PersonJoints = Record<keyof RigLocals, Joint> & {
  root: Joint & { position: Axis }
  legLen: number
  baseLean: number
  shape: BodyShape
  /** Fork (collide/): the rest turn each hanging arm took this frame (skeleton.ts restTurn), kept out of the channels. */
  restL?: number
  restR?: number
}

const TAU = 2 * Math.PI
const axis = (): Axis => ({
  x: 0, y: 0, z: 0,
  set(x, y, z) {
    this.x = x
    this.y = y
    this.z = z
  }
})
const joint = (): Joint => ({ rotation: axis() })

export function proceduralPose(shape: BodyShape, input: AnimInput) {
  const j = {
    shape, legLen: shape.dims.legLen, baseLean: shape.dims.baseLean,
    root: { position: axis(), rotation: axis() },
    pelvis: joint(), torso: joint(), head: joint(), shoulderL: joint(), shoulderR: joint(),
    elbowL: joint(), elbowR: joint(), hipL: joint(), hipR: joint(), kneeL: joint(), kneeR: joint()
  }
  animatePerson(j, input)
  return { joints: { ...gaitChannels(j), ...armTurn(input.overrides) }, root: j.root, shoulderY: j.shoulderR.rotation.y }
}

function resetPersonPose(j: PersonJoints): void {
  j.root.rotation.set(0, 0, 0)
  j.root.position.set(0, 0, 0)
  j.pelvis.rotation.set(0, 0, 0)
  j.torso.rotation.set(0, 0, 0)
  j.head.rotation.set(0, 0, 0)
  j.hipL.rotation.set(0, 0, 0)
  j.hipR.rotation.set(0, 0, 0)
  j.kneeL.rotation.set(0, 0, 0)
  j.kneeR.rotation.set(0, 0, 0)
  j.shoulderL.rotation.set(0, 0, 0)
  j.shoulderR.rotation.set(0, 0, 0)
  j.elbowL.rotation.set(0, 0, 0)
  j.elbowR.rotation.set(0, 0, 0)
  j.restL = 0
  j.restR = 0
}

/**
 * Fork: a leg's walk cycle (hip and knee rotation.x, positive hip = forward).
 * Stance (0..duty): the foot plants `fwd` ahead and sweeps linearly to `back`
 * behind, the knee bending at mid-stance. Swing: the thigh comes through
 * (`peak` forward) with the knee folded, and reaches forward for the next plant.
 */
interface LegCycle {
  duty: number
  fwd: number
  back: number
  peak: number
  kneeStance: number
  kneeSwing: number
}

const WALK: LegCycle = { duty: 0.52, fwd: 0.45, back: 0.45, peak: 0.5, kneeStance: 0.1, kneeSwing: 1.0 }

// Smaller contacts reduce the change of vertical velocity at weight transfer on a drama fallback walk.
function dramaStep(phase: number) {
  const a = TAU * phase
  const bend = 0.08 + 0.68 * Math.max(0, -Math.sin(a)) ** 2
  return { hip: 0.29 * Math.cos(a) + 0.018 * Math.cos(3 * a) + bend / 2, knee: -bend }
}

function legCycle(phase: number, c: LegCycle): { hip: number; knee: number } {
  const f = ((phase % 1) + 1) % 1
  if (f < c.duty) {
    // The thigh takes up the knee bend, so the shin (and the rigid foot)
    // follows the linear sweep: heel down at the plant, toe down at push-off.
    const u = f / c.duty
    const bend = c.kneeStance * Math.sin(Math.PI * u)
    return { hip: c.fwd - (c.fwd + c.back) * u + bend, knee: -bend }
  }
  const v = (f - c.duty) / (1 - c.duty)
  const ease = v * v * (3 - 2 * v)
  const lift = Math.sin(Math.PI * v)
  return { hip: -c.back + (c.fwd + c.back) * ease + (c.peak - c.fwd) * lift * lift, knee: -c.kneeSwing * lift }
}

/**
 * Fork: jog and run. A leg plants for a contact length (a fraction of the
 * leg) while the body travels the gait's stride per cycle, so the planted
 * ankle moves back under the hip exactly as fast as the body moves forward
 * (no slide). It toes off, kicks the heel up, drives the knee high and
 * reaches for the next plant; between plants both feet are off the floor
 * and the hips ride a short arc (the feet at most `maxLift` up).
 */
interface RunCycle {
  contact: number // planted length, × legLen
  hipH: number // hip height over the planted ankle, × legLen
  drive: number // thigh forward at the knee drive (rad)
  fold: number // knee bend at the heel kick (rad)
  lift: number // hip rise over the flight (m)
  maxLift: number // feet at most this far off the floor (m)
  lean: number // torso forward (rad)
  arm: number // shoulder swing (rad)
  elbow: number // elbow bend (rad)
}

const RUN_CYCLES: Record<'jog' | 'run', RunCycle> = {
  jog: { contact: 0.75, hipH: 0.91, drive: 0.85, fold: 1.5, lift: 0.035, maxLift: 0.04, lean: 0.08, arm: 0.55, elbow: 1.2 },
  run: { contact: 0.86, hipH: 0.895, drive: 1.25, fold: 2.0, lift: 0.05, maxLift: 0.065, lean: 0.18, arm: 0.75, elbow: 1.5 }
}

const smooth = (u: number): number => u * u * (3 - 2 * u)
const mix = (a: number, b: number, u: number): number => a + (b - a) * u

/** Hip and knee rotation.x that put the ankle `fwd` ahead of and `down` below the hip (knee bent forward). */
function legReach(d: PersonDims, fwd: number, down: number): { hip: number; knee: number } {
  const U = d.upperLegLen
  const L = d.lowerLegLen
  const r = Math.min(Math.hypot(fwd, down), (U + L) * 0.999)
  const acos = (c: number): number => Math.acos(Math.min(1, Math.max(-1, c)))
  return { hip: Math.atan2(fwd, down) + acos((U * U + r * r - L * L) / (2 * U * r)), knee: acos((U * U + L * L - r * r) / (2 * U * L)) - Math.PI }
}

function runLeg(phase: number, c: RunCycle, d: PersonDims, duty: number): { hip: number; knee: number } {
  const f = ((phase % 1) + 1) % 1
  const C = c.contact * d.legLen
  const down = c.hipH * d.legLen
  if (f < duty) return legReach(d, C * (0.5 - f / duty), down)
  const v = (f - duty) / (1 - duty)
  const off = legReach(d, -C / 2, down)
  const on = legReach(d, C / 2, down)
  return {
    hip: v < 0.7 ? mix(off.hip, c.drive, smooth(v / 0.7)) : mix(c.drive, on.hip, smooth((v - 0.7) / 0.3)),
    knee: v < 0.4 ? mix(off.knee, -c.fold, smooth(v / 0.4)) : mix(-c.fold, on.knee, smooth((v - 0.4) / 0.6))
  }
}

/** Fork (collide/): the override's arm turns (the gesture gait's own turn travels as `shoulderY`). */
function armTurn(ov: AnimInput['overrides']): Record<string, number> {
  const out: Record<string, number> = {}
  if (ov?.shoulderLY !== undefined) out.shoulderLY = ov.shoulderLY
  if (ov?.shoulderRY !== undefined) out.shoulderRY = ov.shoulderRY
  return out
}

/** Fork: the gait pose's lowest point over the root (engine floor.ts proxy, before the manual joint offsets). */
function gaitChannels(j: PersonJoints) {
  return {
    rootX: -j.pelvis.rotation.x,
    rootY: j.pelvis.rotation.y,
    rootZ: -j.pelvis.rotation.z,
    torsoX: j.baseLean - j.torso.rotation.x,
    torsoY: j.torso.rotation.y,
    torsoZ: -j.torso.rotation.z,
    headX: -j.head.rotation.x,
    headY: j.head.rotation.y,
    headZ: -j.head.rotation.z,
    shoulderLX: -j.shoulderL.rotation.x,
    shoulderRX: -j.shoulderR.rotation.x,
    shoulderLZ: -j.shoulderL.rotation.z - (j.restL ?? 0),
    shoulderRZ: j.shoulderR.rotation.z - (j.restR ?? 0),
    elbowL: j.elbowL.rotation.x,
    elbowR: j.elbowR.rotation.x,
    hipLX: -j.hipL.rotation.x,
    hipRX: -j.hipR.rotation.x,
    hipLZ: -j.hipL.rotation.z,
    hipRZ: j.hipR.rotation.z,
    kneeL: -j.kneeL.rotation.x,
    kneeR: -j.kneeR.rotation.x
  }
}

function gaitLowest(j: PersonJoints): number {
  return lowestY(j.shape, gaitChannels(j), j.root.rotation.x)
}

/** Fork: set the root height so the gait pose's lowest point rests on the floor. */
function groundOnFloor(j: PersonJoints): void {
  j.root.position.y = -gaitLowest(j)
}

export function animatePerson(j: PersonJoints, input: AnimInput): void {
  resetPersonPose(j)
  const t = input.time
  const p = input.phase
  const swing = Math.sin(p * TAU)
  j.torso.rotation.x = j.baseLean

  switch (input.gait) {
    case 'stand':
    case 'gesture': {
      // Neutral with tiny breathing bob.
      j.root.position.y = Math.sin(t * 1.5) * 0.005
      if (input.gait === 'gesture') {
        // Fork fix: a talking gesture, not a hail (the hand used to rise over
        // the head). The upper arm a little forward and turned in, the
        // forearm forward with the hand in front of the chest, beating gently;
        // a stoop (baseLean) raises the arm as much, so the hand stays up.
        j.shoulderR.rotation.set(0.35 - j.baseLean + Math.sin(t * 2.2 + 0.6) * 0.03, 0.45 + Math.sin(t * 1.3) * 0.08, 0.12)
        j.elbowR.rotation.x = 1.7 + Math.sin(t * 2.2) * 0.09
      }
      break
    }
    case 'walk': {
      // Fork: stance + swing cycle. The leg moving back is the stance leg,
      // nearly straight; the swinging leg bends its knee to clear the floor.
      const l = input.acting || input.drama ? dramaStep(p) : legCycle(p, WALK)
      const r = input.acting || input.drama ? dramaStep(p + 0.5) : legCycle(p + 0.5, WALK)
      j.hipL.rotation.x = l.hip
      j.hipR.rotation.x = r.hip
      j.kneeL.rotation.x = l.knee
      j.kneeR.rotation.x = r.knee
      // Opposite arms counter-swing.
      j.shoulderL.rotation.x = -l.hip * 0.8
      j.shoulderR.rotation.x = -r.hip * 0.8
      // Fork fix: elbows flex forward (positive), torso pitches forward
      // (negative); both used to play mirrored.
      j.elbowL.rotation.x = 0.3
      j.elbowR.rotation.x = 0.3
      groundOnFloor(j) // fork: the lowest foot stays on the floor
      break
    }
    case 'jog':
    case 'run': {
      // Fork: planted stance, knee drive, a short flight (RunCycle).
      const c = RUN_CYCLES[input.gait]
      const d = j.shape.dims
      const duty = Math.min(0.45, Math.max(0.1, (c.contact * d.legLen) / GAITS[input.gait].strideLength))
      const legsAt = (q: number): void => {
        const l = runLeg(q, c, d, duty)
        const r = runLeg(q + 0.5, c, d, duty)
        j.hipL.rotation.x = l.hip
        j.kneeL.rotation.x = l.knee
        j.hipR.rotation.x = r.hip
        j.kneeR.rotation.x = r.knee
      }
      // Bent arms swing against the legs: an arm is furthest back as its leg drives.
      const drive = duty + 0.7 * (1 - duty)
      j.shoulderL.rotation.x = -c.arm * Math.cos(TAU * (p - drive))
      j.shoulderR.rotation.x = -c.arm * Math.cos(TAU * (p + 0.5 - drive))
      j.elbowL.rotation.x = c.elbow
      j.elbowR.rotation.x = c.elbow
      j.torso.rotation.x = j.baseLean - c.lean
      const f = ((p % 0.5) + 0.5) % 0.5
      const lowAt = (q: number): number => {
        legsAt(q)
        return gaitLowest(j)
      }
      if (f < duty || input.speed <= 0) {
        j.root.position.y = -lowAt(p) // planted (a held run mark stands)
        break
      }
      // Flight: the hips arc from push-off to the next plant.
      const v = (f - duty) / (0.5 - duty)
      const y0 = -lowAt(p - f + duty)
      const y1 = -lowAt(p - f + 0.5)
      const low = lowAt(p)
      const y = mix(y0, y1, v) + 4 * c.lift * v * (1 - v)
      j.root.position.y = Math.min(-low + c.maxLift, Math.max(-low, y))
      break
    }
    case 'crouch': {
      j.hipL.rotation.x = 0.9
      j.hipR.rotation.x = 0.9
      j.kneeL.rotation.x = -1.4
      j.kneeR.rotation.x = -1.4
      j.torso.rotation.x = j.baseLean - 0.3 // fork fix: forward over the knees
      if (input.speed > 0) {
        const legAngle = swing * 0.25
        j.hipL.rotation.x += legAngle
        j.hipR.rotation.x -= legAngle
      }
      // Fork fix: on the balls of the feet (a fixed drop sank the toes).
      groundOnFloor(j)
      break
    }
    case 'sit': {
      // Thighs horizontal and forward, lower legs vertical (fork fix: the
      // thighs used to point backward). Fork fix: the hips sit at shin
      // height, so the soles rest on the floor on every body (a fixed 0.45 m
      // seat floated the classic feet and sank the mannequins').
      j.hipL.rotation.x = Math.PI / 2
      j.hipR.rotation.x = Math.PI / 2
      j.kneeL.rotation.x = -Math.PI / 2
      j.kneeR.rotation.x = -Math.PI / 2
      j.torso.rotation.x = j.baseLean
      groundOnFloor(j)
      break
    }
    case 'lie': {
      // Tip the whole body flat. Fork fix: no stoop (it tipped the elderly
      // torso into the floor), and the lowest point rests on the floor.
      j.root.rotation.x = -Math.PI / 2
      j.root.position.z = j.legLen * 0.5
      j.torso.rotation.x = 0
      groundOnFloor(j)
      break
    }
    case 'fall': {
      // Fallen backward, arms up.
      j.root.rotation.x = 1.4
      j.root.position.z = -j.legLen * 0.3
      j.torso.rotation.x = 0
      j.shoulderL.rotation.x = -2.2
      j.shoulderR.rotation.x = -2.2
      j.hipL.rotation.x = 0.3
      j.hipR.rotation.x = -0.2
      groundOnFloor(j)
      break
    }
  }

  // Manual pose offsets on top of the gait (fight/dance blocking). Signs
  // follow the motions.ts conventions on a body facing −Z (fork fix: the
  // X and abduction channels used to play mirrored — blows went backward,
  // "out" went inward). skeleton.ts poseEffectors mirrors this block.
  const ov = input.overrides
  if (ov) {
    // Fork: the gait pose's lowest point before the offsets (for the final grounding below).
    const ownPose = input.gait !== 'stand' && input.gait !== 'gesture'
    const before = ownPose ? gaitLowest(j) : 0
    j.shoulderL.rotation.x -= ov.shoulderLX ?? 0
    j.shoulderR.rotation.x -= ov.shoulderRX ?? 0
    j.shoulderL.rotation.z -= ov.shoulderLZ ?? 0
    j.shoulderR.rotation.z += ov.shoulderRZ ?? 0
    // Fork (collide/): the arm's turn about its own length, positive outward on both sides.
    j.shoulderL.rotation.y += ov.shoulderLY ?? 0
    j.shoulderR.rotation.y -= ov.shoulderRY ?? 0
    j.elbowL.rotation.x += ov.elbowL ?? 0
    j.elbowR.rotation.x += ov.elbowR ?? 0
    j.hipL.rotation.x -= ov.hipLX ?? 0
    j.hipR.rotation.x -= ov.hipRX ?? 0
    // Leg abduction (out to the side); mirrored on the right like the arms so
    // positive reads as "outward" on both legs.
    j.hipL.rotation.z -= ov.hipLZ ?? 0
    j.hipR.rotation.z += ov.hipRZ ?? 0
    j.kneeL.rotation.x -= ov.kneeL ?? 0
    j.kneeR.rotation.x -= ov.kneeR ?? 0
    j.torso.rotation.x -= ov.torsoX ?? 0
    j.torso.rotation.y += ov.torsoY ?? 0
    // Lateral lean/tilt (positive = right); sign matches the arm-mirror frame.
    j.torso.rotation.z -= ov.torsoZ ?? 0
    j.head.rotation.x -= ov.headX ?? 0
    j.head.rotation.y += ov.headY ?? 0
    j.head.rotation.z -= ov.headZ ?? 0
    // Fork: the root channels turn the whole body about the pelvis joint
    // (skeleton.ts poseFrames): pitch (+ forward), yaw, roll (+ right).
    j.pelvis.rotation.set(-(ov.rootX ?? 0), ov.rootY ?? 0, -(ov.rootZ ?? 0))
    // Fork: ground the final pose. The evaluator rests the stand pose plus
    // these joints on the floor (floor.ts, fight and motion marks), so the
    // gait plus the joints rests where that pose rests: a walk under a
    // fighter's guard keeps its feet down (it floated by the guard's knee bend).
    if (ownPose) j.root.position.y += before - gaitLowest(j) + lowestY(j.shape, ov) - lowestY(j.shape, undefined)
  }
  // Fork (collide/): a mannequin's hanging arm turns out off its hips, fading as
  // the arm is posed (skeleton.ts restTurn; poseFrames adds the same turn).
  if (j.shape.dims.armRest) {
    const arm = (s: Joint, e: Joint, side: 'L' | 'R'): Record<string, number> => ({
      [`shoulder${side}X`]: s.rotation.x, [`shoulder${side}Y`]: s.rotation.y, [`shoulder${side}Z`]: s.rotation.z, [`elbow${side}`]: e.rotation.x
    })
    j.restL = restTurn(j.shape.dims, arm(j.shoulderL, j.elbowL, 'L'), 'L')
    j.restR = restTurn(j.shape.dims, arm(j.shoulderR, j.elbowR, 'R'), 'R')
    j.shoulderL.rotation.z -= j.restL
    j.shoulderR.rotation.z += j.restR
  }
}
