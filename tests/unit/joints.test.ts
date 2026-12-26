// Fork addition (2026): unit tests for canonical 25-channel joint registry & deg/rad helpers; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import {
  HAND_JOINT_CHANNELS,
  JOINT_CHANNELS,
  LIMB_JOINT_CHANNELS,
  ROOT_JOINT_CHANNELS,
  isHandChannel,
  isJointChannel,
  isRootChannel,
  jointsFromDeg,
  jointsToDeg,
  resolveJointsParam,
  validateJoints
} from '@engine/joints'

describe('canonical joint channel registry', () => {
  it('lists all 25 legal channels with no duplicates', () => {
    expect(ROOT_JOINT_CHANNELS).toEqual(['rootX', 'rootY', 'rootZ'])
    expect(HAND_JOINT_CHANNELS).toEqual(['handL', 'handR'])
    expect(LIMB_JOINT_CHANNELS.length).toBe(20)
    expect(JOINT_CHANNELS.length).toBe(25)
    expect(new Set(JOINT_CHANNELS).size).toBe(25)
    for (const ch of JOINT_CHANNELS) expect(isJointChannel(ch)).toBe(true)
    expect(isJointChannel('spine9')).toBe(false)
    expect(isRootChannel('rootX')).toBe(true)
    expect(isRootChannel('torsoX')).toBe(false)
    expect(isHandChannel('handL')).toBe(true)
    expect(isHandChannel('elbowL')).toBe(false)
  })

  it('round-trips degrees and radians while keeping handL/handR in 0..1', () => {
    const degIn = { rootX: 120, shoulderLY: -45, elbowR: 90, handL: 0.75, handR: 1 }
    const rad = jointsFromDeg(degIn)!
    expect(rad.rootX).toBeCloseTo((120 * Math.PI) / 180, 6)
    expect(rad.shoulderLY).toBeCloseTo((-45 * Math.PI) / 180, 6)
    expect(rad.elbowR).toBeCloseTo(Math.PI / 2, 6)
    expect(rad.handL).toBe(0.75)
    expect(rad.handR).toBe(1)

    const degOut = jointsToDeg(rad)
    expect(degOut).toEqual(degIn)
  })

  it('rejects unknown channels, non-finite values, and out-of-range hand curl', () => {
    expect(() => validateJoints({ wristL: 10 }, { degrees: true })).toThrow(/unknown joint channel "wristL"/)
    expect(() => validateJoints({ elbowL: Number.NaN })).toThrow(/finite number/)
    expect(() => validateJoints({ elbowL: Number.POSITIVE_INFINITY })).toThrow(/finite number/)
    expect(() => validateJoints({ handL: 1.5 }, { degrees: true })).toThrow(/between 0 and 1/)
    expect(() => validateJoints({ handR: -0.2 })).toThrow(/between 0 and 1/)
    expect(() => validateJoints(null)).toThrow(/must be an object/)
    expect(() => validateJoints([])).toThrow(/must be an object/)
  })

  it('resolveJointsParam enforces mutual exclusivity and clears on null or empty object', () => {
    expect(resolveJointsParam(undefined, undefined)).toBeUndefined()
    expect(resolveJointsParam(null, undefined)).toBeNull()
    expect(resolveJointsParam(undefined, null)).toBeNull()
    expect(resolveJointsParam({}, undefined)).toBeNull()
    expect(resolveJointsParam(undefined, {})).toBeNull()
    expect(() => resolveJointsParam({ elbowL: 1 }, { elbowL: 57 })).toThrow(/not both/)
    expect(resolveJointsParam(undefined, { rootZ: 90, handR: 0.5 })).toEqual({
      rootZ: Math.PI / 2,
      handR: 0.5
    })
  })
})
