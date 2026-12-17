// Fork addition (2026): sculpted studio-mannequin bodies; see MODIFICATIONS.md.
/**
 * Body parts for the male and female studio mannequins (`buildMannequin` in
 * builders.ts): one smooth plastic body in the look of a game-engine
 * mannequin — full muscle volumes (deltoids, pecs, lats, traps flowing into a
 * thick neck, quads, calves), panel seams on the chest and abdomen, recessed
 * dark joints that only show when a limb bends, kneecaps, palm + thumb +
 * grouped fingers, feet with a heel, and a head with a jaw and a nose ridge so
 * the facing reads. No face details. Every part hangs off the rig's named
 * joint groups at `personDims` positions, so FK (engine skeleton.ts) and every
 * motion stay exact.
 *
 * Conventions as builders.ts: facing −Z, origin at the ground, meshes carry
 * `userData.origColor` for setTint. Deterministic: geometry is a pure
 * function of the dims (no randomness).
 */

import * as THREE from 'three'
import type { PersonDims } from '@engine/skeleton'
import {
  BACK_AT,
  GLUTES_AT,
  ringPoint,
  sectionAt,
  sized,
  PELVIS_M,
  PELVIS_F,
  TORSO_M,
  TORSO_F,
  HEAD_M,
  HEAD_F,
  NOSE,
  UPPER_ARM,
  DELTOID,
  FOREARM,
  WRIST,
  PALM,
  FINGERS_1,
  FINGERS_2,
  THUMB_1,
  THUMB_2,
  THIGH_M,
  THIGH_F,
  SHIN,
  FOOT,
  SEAMS_M,
  SEAMS_F,
  type Section
} from '@engine/collide/sculpt'

export interface MannequinBones {
  pelvis: THREE.Object3D
  torso: THREE.Object3D
  head: THREE.Object3D
  shoulderL: THREE.Object3D
  shoulderR: THREE.Object3D
  elbowL: THREE.Object3D
  elbowR: THREE.Object3D
  hipL: THREE.Object3D
  hipR: THREE.Object3D
  kneeL: THREE.Object3D
  kneeR: THREE.Object3D
}

const BODY = 0xc9c9ce
const JOINT = 0x55555d
const SEAM = 0x7a7a82


/**
 * Superellipse rings lofted along +Y and capped at both ends. The ring wraps
 * without a duplicate seam column, so computed normals are smooth all round.
 */
function loft(input: Section[], radial: number, n = 2, bumpSharpness = 12, backAt = BACK_AT): THREE.BufferGeometry {
  const sections = input[0]![0] <= input[input.length - 1]![0] ? input : [...input].reverse()
  const e = 2 / n
  const pos: number[] = []
  const idx: number[] = []
  for (const sec of sections) {
    for (let k = 0; k < radial; k++) pos.push(...ringPoint(sec, (k / radial) * Math.PI * 2, e, bumpSharpness, backAt))
  }
  for (let i = 0; i < sections.length - 1; i++) {
    for (let k = 0; k < radial; k++) {
      const k1 = (k + 1) % radial
      const v00 = i * radial + k
      const v10 = (i + 1) * radial + k
      idx.push(v00, v10, (i + 1) * radial + k1, v00, (i + 1) * radial + k1, i * radial + k1)
    }
  }
  const first = sections[0]!
  const last = sections[sections.length - 1]!
  const bottom = pos.length / 3
  pos.push(first[4] ?? 0, first[0], first[3] ?? 0, last[4] ?? 0, last[0], last[3] ?? 0)
  const lastRing = (sections.length - 1) * radial
  for (let k = 0; k < radial; k++) {
    const k1 = (k + 1) % radial
    idx.push(bottom, k, k1, bottom + 1, lastRing + k1, lastRing + k)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}


/**
 * A panel seam: a thin dark tube that lies on a lofted surface through the
 * given (y, angle°) points, lifted just proud of the skin.
 */
function seam(table: Section[], n: number, bumpSharpness: number, path: [y: number, deg: number][], r: number, closed = false): THREE.BufferGeometry {
  const e = 2 / n
  const pts = path.map(([y, deg]) => {
    const sec = sectionAt(table, y)
    const [x, , z] = ringPoint(sec, (deg * Math.PI) / 180, e, bumpSharpness)
    const ox = x - (sec[4] ?? 0)
    const oz = z - (sec[3] ?? 0)
    const len = Math.hypot(ox, oz) || 1
    return new THREE.Vector3(x + (ox / len) * r * 0.4, y, z + (oz / len) * r * 0.4)
  })
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal')
  return new THREE.TubeGeometry(curve, closed ? 32 : Math.max(6, path.length * 4), r, 3, closed)
}

function ellipsoid(rx: number, ry: number, rz: number, w = 12, h = 8): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz)
}

function part(geo: THREE.BufferGeometry, color: number, name: string): THREE.Mesh {
  // A low plastic sheen; the label tint lerps `color` like on every person.
  const m = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color, specular: 0x2c2c2c, shininess: 36 }))
  m.name = name
  m.castShadow = true
  m.receiveShadow = true
  m.userData.origColor = color
  return m
}


/** Add the sculpted body to the rig's joint groups. `build` is the clamped build multiplier. */
export function dressMannequin(bones: MannequinBones, dims: PersonDims, female: boolean, build: number): void {
  const { s, torsoLen, headR, upperArmLen, lowerArmLen, upperLegLen, lowerLegLen } = dims
  const W = s * build
  const limb = female ? 0.86 : 1
  const add = (parent: THREE.Object3D, mesh: THREE.Mesh, x = 0, y = 0, z = 0): THREE.Mesh => {
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }

  // Pelvis; the torso; a dark core under the waist seam that shows only when
  // the torso bends; the panel seams.
  add(bones.pelvis, part(loft(sized(female ? PELVIS_F : PELVIS_M, (y) => y * s, W), 24, 2.4, 12, GLUTES_AT), BODY, 'pelvisMesh'))
  const waist = (female ? 0.112 : 0.13) * 0.97
  add(
    bones.torso,
    part(loft(sized([[-0.03, waist, waist * 0.66], [0.04, waist * 0.97, waist * 0.66], [0.1, waist, waist * 0.68]], (y) => y * s, W), 16, 2.4), JOINT, 'waistMesh')
  )
  const torsoN = 2.3
  const torsoSharp = female ? 14 : 8
  const torsoTable = sized(female ? TORSO_F : TORSO_M, (y) => y * torsoLen, W)
  add(bones.torso, part(loft(torsoTable, 32, torsoN, torsoSharp), BODY, 'chestMesh'))
  const seamR = 0.0032 * s
  const ringY = 0.064 * torsoLen
  add(bones.torso, part(seam(torsoTable, torsoN, torsoSharp, [0, 90, 180, 270].map((d): [number, number] => [ringY, d]), seamR, true), SEAM, 'seamWaist'))
  ;(female ? SEAMS_F : SEAMS_M).forEach((path, i) => {
    const p = path.map(([y, d]): [number, number] => [y * torsoLen, d])
    add(bones.torso, part(seam(torsoTable, torsoN, torsoSharp, p, seamR), SEAM, `seam${i}`))
  })

  // Neck and head; the head centre is the rig's head point. The neck flares
  // into the traps at its base.
  const hc = headR + 0.06 * s
  const neckW = female ? 0.8 : 1
  add(
    bones.head,
    part(
      loft(sized([[-0.04, 0.074, 0.066, 0.01], [0.01, 0.068, 0.062, 0.008], [0.06, 0.063, 0.058, 0.006], [0.11, 0.056, 0.052, 0.004]], (y) => y * s, W * neckW), 16),
      BODY,
      'neck'
    )
  )
  add(bones.head, part(loft(sized(female ? HEAD_F : HEAD_M, (y) => hc + y * headR, headR), 22, 2.15), BODY, 'headMesh'))
  add(bones.head, part(loft(sized(NOSE, (y) => hc + y * headR, headR), 8), BODY, 'nose'))

  // Arms: a full deltoid cap over a recessed shoulder joint, biceps, elbow
  // and wrist breaks, forearm, hand.
  for (const side of [-1, 1] as const) {
    const L = side < 0 ? 'L' : 'R'
    const shoulder = side < 0 ? bones.shoulderL : bones.shoulderR
    const elbow = side < 0 ? bones.elbowL : bones.elbowR
    const lw = W * limb
    add(shoulder, part(ellipsoid(0.042 * lw, 0.042 * lw, 0.042 * lw, 10, 6), JOINT, `shoulderJoint${L}`), 0, -0.02 * s, 0)
    const delt = sized(DELTOID, (y) => y * s, lw * (female ? 0.94 : 1)).map(([y, a, b, cz, cx]): Section => [y, a, b, cz, (cx ?? 0) * side])
    // No cast shadow: its rim would print a stair-stepped shadow-map edge on the arm.
    add(shoulder, part(loft(delt, 16), BODY, `deltoid${L}`)).castShadow = false
    add(shoulder, part(loft(sized(UPPER_ARM, (y) => y * upperArmLen, lw), 16), BODY, `upperArm${L}`))
    add(elbow, part(ellipsoid(0.034 * lw, 0.034 * lw, 0.034 * lw, 10, 6), JOINT, `elbowJoint${L}`))
    add(elbow, part(loft(sized(FOREARM, (y) => y * lowerArmLen, lw), 16), BODY, `forearm${L}`))
    const yw = -WRIST * lowerArmLen
    add(elbow, part(ellipsoid(0.019 * lw, 0.016 * s, 0.024 * lw, 10, 6), JOINT, `wrist${L}`), 0, yw - 0.004 * s, 0)
    const hw = W * (female ? 0.9 : 1)
    const hl = s * (female ? 0.93 : 1)
    add(elbow, part(loft(sized(PALM, (y) => yw + y * hl, hw), 12, 2.6), BODY, `hand${L}`))
    // Fingers curl toward the palm, which faces the body's midline at rest.
    const medial = -side
    const f1 = new THREE.Group()
    f1.position.set(0, yw - 0.092 * hl, 0)
    f1.rotation.z = medial * 0.75
    elbow.add(f1)
    add(f1, part(loft(sized(FINGERS_1, (y) => y * hl, hw), 12, 2.4), BODY, `fingers${L}`))
    const f2 = new THREE.Group()
    f2.position.set(0, -0.046 * hl, 0)
    f2.rotation.z = medial * 0.9
    f1.add(f2)
    add(f2, part(loft(sized(FINGERS_2, (y) => y * hl, hw), 12, 2.4), BODY, `fingertips${L}`))
    // Thumb along the front edge of the hand, pointing down and forward.
    const t1 = new THREE.Group()
    t1.position.set(medial * 0.006 * hw, yw - 0.022 * hl, -0.03 * hw)
    t1.rotation.set(0.55, 0, medial * 0.35)
    elbow.add(t1)
    add(t1, part(loft(sized(THUMB_1, (y) => y * hl, hw), 8), BODY, `thumb${L}`))
    const t2 = new THREE.Group()
    t2.position.set(0, -0.04 * hl, 0)
    t2.rotation.z = medial * 0.4
    t1.add(t2)
    add(t2, part(loft(sized(THUMB_2, (y) => y * hl, hw), 8), BODY, `thumbTip${L}`))
  }

  // Legs: recessed hip joint, quads flowing out of the pelvis, knee break +
  // kneecap, shin with calf, foot.
  for (const side of [-1, 1] as const) {
    const L = side < 0 ? 'L' : 'R'
    const hip = side < 0 ? bones.hipL : bones.hipR
    const knee = side < 0 ? bones.kneeL : bones.kneeR
    add(hip, part(ellipsoid(0.056 * W, 0.056 * W, 0.056 * W, 10, 6), JOINT, `hipJoint${L}`))
    const top: Section[] = [
      [0.06 * s, (female ? 0.06 : 0.056) * W, (female ? 0.06 : 0.056) * W],
      [0.02 * s, (female ? 0.096 : 0.094) * W, (female ? 0.096 : 0.098) * W]
    ]
    const thigh = sized(female ? THIGH_F : THIGH_M, (y) => y * upperLegLen, W).map(
      ([y, a, b, cz, cx]): Section => [y, a, b, cz, (cx ?? 0) * side]
    )
    add(hip, part(loft([...top, ...thigh], 16), BODY, `thigh${L}`))
    const kw = W * (female ? 0.9 : 1)
    add(knee, part(ellipsoid(0.042 * kw, 0.042 * kw, 0.042 * kw, 10, 6), JOINT, `kneeJoint${L}`))
    add(knee, part(ellipsoid(0.04 * kw, 0.05 * kw, 0.024 * kw, 10, 8), BODY, `kneecap${L}`), 0, 0.008 * s, -0.04 * kw)
    const shin: Section[] = [
      [-0.008 * s, 0.05 * kw, 0.05 * kw],
      ...sized(SHIN, (y) => y * lowerLegLen, kw),
      [-lowerLegLen + 0.085 * s, 0.03 * kw, 0.032 * kw],
      [-lowerLegLen + 0.07 * s, 0.028 * kw, 0.03 * kw]
    ]
    add(knee, part(loft(shin, 16), BODY, `shin${L}`))
    const footGeo = loft(
      FOOT.map(([y, a, b, cz = 0]): Section => [y * s, a * kw, b * s, cz * s]),
      14,
      2.6
    )
      .rotateX(-Math.PI / 2)
      .translate(0, -lowerLegLen, 0)
    add(knee, part(footGeo, BODY, `foot${L}`))
  }
}
