# Collision Avoidance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pure-engine collision check (arm in body, body or prop in the set) reported by `check_motion`, plus engine fixes so reaches, resting arms and drama placement stop colliding.

**Architecture:** New `src/engine/collide/` holds body volumes (analytic, from the mannequin sculpt tables; capsules; bot skin hulls), the self check, a triangle-mesh inside test with a bounding-volume tree, and the set check. The renderer hands the engine the set as triangles (`src/renderer/collision-set.ts`). Fixes: a fourth arm channel (turn about the upper arm) and an elbow swing post-pass (`clearArm`) on reaches; a rest turn on a hanging mannequin arm; a placement pass and real-shape boxes in the Drama Director; warnings in floor plans and MCP moves.

**Tech Stack:** TypeScript, Vitest, three.js (renderer only), Electron/Playwright for smoke.

**Spec:** `docs/plans/2026-12-17-collision-avoidance-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- `src/engine/` never imports DOM / three / Electron. No unseeded random, no clock, no frame-to-frame state on the `state(t)` path. Document changes only via `store.mutate` or existing store actions.
- Blockout style in every file: 2-space indent, single quotes, no semicolons. New files start with `// Fork addition (2026): <what>; see MODIFICATIONS.md.`; a changed upstream file keeps or gains its first-lines fork notice.
- No Mixamo file, and nothing sampled from one, in git or `tests/`. Real-library tests skip without the library.
- Never commit, never push, no worktrees: each task ends with `git add` of its files (staged) and Lior commits.
- Thresholds (verbatim from the spec): arm part > 1.5 cm into chest, waist or head = fail; any arm part within 10 cm of the pelvis→chest line = fail; forearm only in the pelvis = warning `hipGraze`; left palm > 10 cm past the right along the shoulder axis = fail `handsCrossed`; body or prop ≥ 1 cm into a set piece = fail; seated contact with its own seat = `expectedContact`; body-to-body = `bodyContact` (passes).
- Clear poses are bit-identical after every fix (tests compare with `toBe`, not `toBeCloseTo`), except a mannequin arm whose largest channel is under 0.6 rad (the rest turn).
- Single test files run locally (`npx vitest run <file>`); the full suite, build, smoke and every render run where Lior chose (default Colab L4, orchestrator `collision`, own VM; never `blockout-natural-motion-3`).

## Review Focus

- A reach target that sweeps across the body boundary over consecutive frames: the elbow must move smoothly (no pop). Test in Task 10.
- A sitting body at a table: its seat passes, its shins in the table shelf fail. Test in Task 5.
- An imported room whose walls are one mesh (one material): placement and routes must not treat the whole room as solid. Test in Task 12.
- A body scaled by `transform.scale` or a `height`/`build` param at the clamp extremes (0.8 / 1.2, 0.8 / 1.3): volumes, rest turn and samples follow the scale. Tests in Tasks 1 and 9.
- A held prop with `propTilt`: it is tested where it renders, and never against its holder. Test in Task 5.

---

### Task 1: Shared sculpt tables and mannequin volumes

**Files:**
- Create: `src/engine/collide/sculpt.ts`, `src/engine/collide/body.ts`
- Modify: `src/engine/floor.ts` (import the tables), `src/renderer/viewport/mannequin-mesh.ts` (import the tables it shares)
- Test: `tests/unit/collide-body.test.ts`

**Interfaces:**
- Produces:
  - `sculpt.ts`: the section tables, one copy each, used by both engine and renderer: `PELVIS_M/F`, `TORSO_M/F`, `WAIST_M/F` (from `dressMannequin`'s waist, `[y, a, b]` in s), `HEAD_M/F`, `DELTOID`, `UPPER_ARM`, `FOREARM`, `PALM`, `FINGERS_1/2`, `THUMB_1/2`, `THIGH_M/F`, `SHIN`, `FOOT`, `WRIST = 0.75`, the loft exponents and bulge angles (`BUMP_AT`, `BACK_AT`, `GLUTES_AT`).
  - `body.ts`:
    ```ts
    export type TorsoPart = 'chest' | 'waist' | 'pelvis' | 'head'
    export type ArmPart = 'elbowJoint' | 'forearm' | 'wrist' | 'hand' | 'fingers' | 'thumb'
    export interface ArmSample { side: 'L' | 'R'; part: ArmPart; bone: ProxyBone; p: V3 } // bone-local
    export interface BodyVolumes {
      kind: 'mannequin' | 'classic' | 'bot'
      arm: ArmSample[]
      /** Depth (m) of an entity-local point inside a torso part of the posed body; 0 when outside. */
      depth(part: TorsoPart, p: V3, frames: PoseFrames, pose?: MocapPose): number
    }
    export function bodyVolumes(assetId: string, params?: Record<string, number | string>): BodyVolumes // cached like bodyShape
    ```
    Mannequin depth: point into the part's bone frame (chest, waist → `torso`; pelvis → `pelvis`; head → `head`), interpolate the section (a, b, cz, cx, bump, back) at its height, compare with the superellipse rim (exponent and bulges as `mannequin-mesh.ts` lofts them) at its angle; depth = (rim radius − point radius) along that ray, clamped ≥ 0; 0 above/below the table's end sections. Arm samples: rings on the elbow frame (≤ 2 cm spacing) for each `ArmPart`, positioned and scaled exactly as `dressMannequin` places those meshes (`lw`, `hw`, `hl`, the finger and thumb groups' offsets and turns).

- [ ] **Step 1: Write the failing tests** in `tests/unit/collide-body.test.ts`:
  - `mannequin volumes match the rendered meshes`: for `person.mannequinMale` and `person.mannequinFemale` at params `{}`, `{ height: 0.8, build: 1.3 }`, `{ height: 1.2, build: 0.8 }`, build the real body with `buildMannequin` (as `floor.test.ts` does), pose both at the stand gait, and for 2,000 seeded points (mulberry32 seed 7) around each torso part: inside/outside by the engine agrees with a three.js raycast parity test on the part's mesh (`chestMesh`, `waistMesh`, `pelvisMesh`, `headMesh`) for ≥ 99 % of points, and wherever both say inside, |engine depth − mesh distance| ≤ 0.005.
  - `arm samples sit on the rendered arm parts`: every `ArmSample` of each part is within 0.004 m of that part's mesh surface.
  - `floor contact is unchanged`: `bodyLowY` for both mannequins at the stand gait and at `{ kneeL: 1.6, hipLX: -1.6 }` equals the values before the move (record them in the test from `main`'s code before the refactor).
- [ ] **Step 2: Run** `npx vitest run tests/unit/collide-body.test.ts`. Expected: FAIL (`bodyVolumes` not defined).
- [ ] **Step 3: Implement** `sculpt.ts` (move, don't duplicate: `floor.ts` and `mannequin-mesh.ts` import from it) and the mannequin branch of `bodyVolumes`.
- [ ] **Step 4: Run** the test file plus `tests/unit/floor.test.ts` and `tests/unit/skeleton.test.ts`. Expected: all PASS.
- [ ] **Step 5: Stage** `git add src/engine/collide/sculpt.ts src/engine/collide/body.ts src/engine/floor.ts src/renderer/viewport/mannequin-mesh.ts tests/unit/collide-body.test.ts`

### Task 2: Classic and bot volumes

**Files:**
- Modify: `src/engine/collide/body.ts`
- Test: `tests/unit/collide-body.test.ts`, `tests/unit/collide-bot-real.test.ts` (library-gated)

**Interfaces:**
- Consumes: Task 1's `BodyVolumes`.
- Produces: `bodyVolumes` for classic people (torso capsule from the two `torso` balls of `classicShape`, head ball; chest = upper half of the capsule, waist = lower half, pelvis = the pelvis box; arm samples on the forearm capsule and a hand ball) and bots (`kind: 'bot'`; depth from `skinMesh(boneSkin(m, pose, bones))` + `meshDepth`: chest = `Spine1`+`Spine2`, waist = `Spine`, pelvis = `Hips`, head = `Head`; arm samples = `skinPoints` of the forearm and hand bones, tagged `forearm` / `hand`).

- [ ] **Step 1: Write the failing tests**: `classic arm at the side touches nothing, elbow folded across the chest is inside` (person.man, `{ shoulderRZ: -1.2, elbowR: 2.2 }` gives chest depth > 0.03); `bot volumes on the fixture skeleton` (with `tests/unit/mocap-three-fixture.ts`'s skinned fixture registered: a forearm point moved into the spine hull reads depth > 0, one 5 cm outside reads 0). `collide-bot-real.test.ts`: with the private library loaded (skip otherwise, as `mocap-clips-real` does), for Y Bot and X Bot at the idle clip's first frame, the hull depth agrees with a raycast on the real skinned mesh within 0.01 m on 1,000 seeded points near the torso.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement** the two branches.
- [ ] **Step 4: Run** both files. Expected: PASS (the real-library file reports skipped on Colab without the library; it runs on Lior's PC in Task 14).
- [ ] **Step 5: Stage** the files.

### Task 3: Self-collision check

**Files:**
- Create: `src/engine/collide/self.ts`
- Test: `tests/unit/collide-self.test.ts`

**Interfaces:**
- Consumes: `bodyVolumes`, `FinalPose` (`src/engine/mocap/final-pose.ts`).
- Produces:
  ```ts
  export const SELF_LIMITS = { depth: 0.015, core: 0.1, crossed: 0.1, minPoints: 3 }
  export interface SelfRow { kind: 'armInTorso' | 'hipGraze' | 'handsCrossed'; arm?: 'L' | 'R'; part?: ArmPart; into?: TorsoPart; depthCm: number; points?: number; corePoints?: number; deepestAt?: V3 }
  export function selfCollisions(vol: BodyVolumes, pose: FinalPose): { fails: SelfRow[]; warnings: SelfRow[] }
  /** The arm's smallest clearance (m) to chest, waist and head (negative = depth); used by clearArm. */
  export function armClearance(vol: BodyVolumes, frames: PoseFrames, side: 'L' | 'R', pose?: MocapPose): number
  ```
  Rules as the auditor (`.maestro/tlp-scene4/tools/live.spec.ts` section 5): per arm, points deeper than `depth` counted per torso part; a fail when ≥ `minPoints` points are deeper than `depth` in chest/waist/head, or any arm point is inside a torso part and within `core` of the pelvis→chest segment; pelvis-only hits are a `hipGraze` warning; `handsCrossed` when `(handL − handR) · shoulderAxis > crossed` (axis from `shoulderL` to `shoulderR`, horizontal). `deepestAt` in world (through `FinalPose.world`, Task 6 adds it; until then entity-local).

- [ ] **Step 1: Write the failing tests**: `rest arms are clear` (both mannequins, stand gait: no fails); `female rest forearm grazes the hip` (person.mannequinFemale, no joints: a `hipGraze` warning and no fail; this flips in Task 9); `folded reach fails` (person.mannequinMale, joints = `solveArmIK(dims, {}, 'R', target)` for target 0.15 in, 0.10 down, 0.30 forward of the right shoulder: an `armInTorso` fail into `chest` with depthCm > 3); `hands in the head fail` (both hands' IK to points 3 cm inside the head centre: fail into `head`); `crossed hands fail` (L hand IK to a point 15 cm right of the R hand: `handsCrossed`).
- [ ] **Step 2: Run** `npx vitest run tests/unit/collide-self.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `self.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Stage** the files.

### Task 4: Triangle mesh and inside test

**Files:**
- Create: `src/engine/collide/mesh.ts`
- Test: `tests/unit/collide-mesh.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TriMesh { tris: Float32Array; min: V3; max: V3 } // plus the tree, internal
  export function triMesh(tris: Float32Array): TriMesh // 9 floats per triangle, world or entity-local
  /** 0 outside; inside when the first surface straight up faces up; then the nearest hit along ±x, ±y, ±z. */
  export function insideDepth(m: TriMesh, p: V3): number
  /** Height of the first surface straight above / below p, or null. */
  export function surfaceAbove(m: TriMesh, p: V3): number | null
  export function surfaceBelow(m: TriMesh, p: V3): number | null
  export function boxTris(min: V3, max: V3, open?: 'top' | 'bottom'): Float32Array // test and fixture helper
  ```
  Tree: median split on the longest axis, leaves ≤ 8 triangles, built once in `triMesh`; ray test Möller–Trumbore, double-sided.

- [ ] **Step 1: Write the failing tests**: closed box: centre depth = half the smallest side, a point 1 mm outside = 0; open-top box (quads, the set builder's style): a point inside reads inside; two touching boxes in one mesh: a point in either is inside, the shared face is not a false hit; 50,000 seeded random triangles: `insideDepth` equals a brute-force scan on 1,000 points (`toBe`); `surfaceAbove` under a table top returns the top's underside height.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `mesh.ts`.
- [ ] **Step 4: Run.** Expected: PASS, the 50k test under 2 s.
- [ ] **Step 5: Stage.**

### Task 5: The set check

**Files:**
- Create: `src/engine/collide/set.ts`
- Test: `tests/unit/collide-set.test.ts`

**Interfaces:**
- Consumes: `TriMesh`, `bodyShape` (`floor.ts`), `FinalPose`, `SEAT_ASSETS` not needed (the seat rule is geometric).
- Produces:
  ```ts
  export interface SetPiece { entityId: string; name: string; mesh: TriMesh; moving?: true } // moving: entity-local, posed from its EntityState
  export interface CollisionSet { key: string; pieces: SetPiece[] }
  export interface SetRow { a: string; b: string; overlapCm: number; points: number; deepestAt: V3; expectedContact?: true; bodyContact?: true }
  export const SET_LIMIT = 0.01
  export function bodySamples(assetId: string, params: Record<string, number | string> | undefined, pose: FinalPose, scale: number): V3[] // world, ≤ 3 cm spacing
  export function setCollisions(set: CollisionSet, scene: Scene, states: EntityState[], poses: Map<string, FinalPose>, take: BlockingTake | undefined): SetRow[]
  ```
  Rules: every person on stage and every moving piece (a prop with marks or a hold) is tested against every other piece whose box its samples enter. Feet: a sample below 0.05 m counts only where `surfaceAbove` of that piece is > 0.05. Seat: a body sits when its state's gait is `sit`, its clip is a sit clip, or its track's held mark has gait `sit`; its seat is the piece with the highest `surfaceBelow` under its pelvis point; rows against that piece get `expectedContact`. Holder and held prop skip each other. Body vs body: samples of a inside a torso part of b (`bodyVolumes(b).depth`) give `bodyContact`. A moving piece is posed as `SceneManager` poses its root: `rotation.set(propTilt ?? 0, heading, 0, 'YXZ')`, position, `transform.scale`. Rows keep the deepest point and count; one row per (a, b).

- [ ] **Step 1: Write the failing tests** (boxes from `boxTris`): standing mannequin 2.4 cm into a chair box → one row, overlapCm ≈ 2.4 (±0.3), no `expectedContact`; same body moved 10 cm away → none; seated body (sit gait) on the chair → `expectedContact`; seated body whose shins are 2.3 cm into a bench-shelf box → a failing row with the bench; feet on a floor slab (box y −0.1..0) → none; a foot 2 cm into a chair-leg box at y 0..0.45 → a row; a held prop overlapping its holder's hand → none; the same prop with `propTilt` 0.5 inside a shelf box → a row; two mannequins 10 cm apart chest to chest → `bodyContact`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `set.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 6: `check_motion` metrics and the Scene 4 fixtures

**Files:**
- Modify: `src/engine/drama/check.ts`, `src/engine/mocap/final-pose.ts` (add `world`)
- Create: `tests/unit/collision-fixture.ts`, `tests/unit/fixtures/scene4-collisions.json`
- Test: `tests/unit/collide-check.test.ts`
- Tool (not in git): `.maestro/collision/make-fixtures.py`

**Interfaces:**
- Consumes: Tasks 3 and 5.
- Produces:
  - `FinalPose.world: (local: V3) => V3`: the exact entity-local → world transform `finalSampler` applies to `points`.
  - `checkMotion(scene, shot, lines, fps = shot.fps, opts: { collision?: CollisionSet } = {})` and `checkMotionSteps` with the same `opts`.
  - `MotionMetric['id']` adds `'self' | 'collision'`. `self`: worst arm depth (limit 0.015; core and crossed rows count as failing whatever the depth), `notApplicable` with no people. `collision`: worst `overlapCm / 100` over rows without `expectedContact` / `bodyContact` (limit 0.01), `notApplicable` without `opts.collision`.
  - `MotionReport.selfCollisions?: (SelfRow & { entityId: string; t: number })[]` (worst row per entity, arm and kind), `MotionReport.collisionWarnings?: …` (hipGraze, same shape), `MotionReport.collisions?: (SetRow & { t: number })[]` (worst per pair).
  - Fixture helpers: `scene4Case(id: 'N1' | 'N2' | 'N3' | 'N4' | 'N5' | 'S51neg' | 'S64'): { scene: Scene; shot: Shot }` and `armorySet(): CollisionSet` (bench, ladder chair, pier and crates, four shell walls with a floor slab, as `boxTris` boxes at the armory's v7 positions, from `.maestro/tlp-scene4/build_armory_set.py`).

- [ ] **Step 1: Build the fixture data.** Write `.maestro/collision/make-fixtures.py`: import `live.py`'s `frame()` (run from `.maestro/tlp-scene4`) for `stage3-live/negatives/{N1..N5,S51-neg}.json` and `D:/Git/ebook/.maestro/scene4-floorplan/shots-live/S64-spec.json` (read only), and write the cast marks, acting tracks, holds and prop positions per case into `tests/unit/fixtures/scene4-collisions.json` (no camera, no art). Bodies are `person.mocapMale` / `person.mocapFemale` with the project's height/build params (they are the mannequin stand-ins in Vitest).
- [ ] **Step 2: Write the failing tests** in `collide-check.test.ts` with `checkMotion(scene, shot, [], 24, { collision: armorySet() })` at the case's t:
  - N1: `collision` fails, a row `char-akila`/`set-chair`… (whichever body touches) with overlapCm between 1.5 and 3.5.
  - N2: `collision` and `self` pass.
  - N3: `collision` fails, overlapCm > 20, b is the pier or a wall.
  - N5: `collision` passes with an `expectedContact` row for the chair.
  - S51neg: `self` fails into `head`.
  - N4 and S64: `self` fails (forearm into chest, > 5 cm). Mark these two `// flips in Task 10`.
  - Without `opts.collision`, `collision` is `notApplicable` and `pass` is unaffected by it.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement** the metrics in `check.ts` (sample both checks on every export frame already evaluated there) and `FinalPose.world`.
- [ ] **Step 5: Run** `collide-check.test.ts` and every `tests/unit/drama-*.test.ts`. Expected: new tests PASS; list every drama test that now fails because `self` fails on a stand-in pose (expected: hip grazes are warnings, so none). Fix none of them by loosening a limit; report them.
- [ ] **Step 6: Stage.**

### Task 7: The set from the renderer, wired into the reports

**Files:**
- Create: `src/renderer/collision-set.ts`
- Modify: `src/renderer/drama-geometry.ts` (keep triangles), `src/renderer/control/handler.ts` (`check_motion`), `src/renderer/drama-store.ts` (`dramaMetrics`, `dramaMetricsAsync`), `mcp/tools.json` (`check_motion` description names the new metrics)
- Test: `tests/unit/collision-set.test.ts`

**Interfaces:**
- Consumes: `CollisionSet`, `triMesh`.
- Produces: `collisionSet(scene: Scene, take: BlockingTake | undefined): CollisionSet` — catalog assets via `buildAsset` (cached per asset and params, as `cameraPieces`), imported GLBs via `customTriangles(entity)` (new export of `drama-geometry.ts`, filled by `registerDramaGeometry`); people, animals, weapons and `excludeFromExport` entities left out; entities with marks in the take or a hold become `moving` pieces (entity-local); everything else baked to world. `key` = a hash of the pieces' asset ids, params, source files and transforms.

- [ ] **Step 1: Write the failing test**: a scene with a catalog chair and a table: `collisionSet` has two static pieces, a point inside the chair's seat reads inside via `insideDepth`, the key is stable across calls and changes when the chair moves; a chair with a mark in the take is `moving`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** and pass `{ collision: collisionSet(scene, take) }` from `check_motion` and both drama check paths.
- [ ] **Step 4: Run** the test, `tests/unit/mcp-catalog.test.ts` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 8: Arm turn channels `shoulderLY` / `shoulderRY`

**Files:**
- Modify: `src/engine/person-gait.ts` (overrides, `gaitChannels`), `src/engine/skeleton.ts` (`poseFrames`), `src/engine/mocap/fk.ts` (`jointLocals`), `src/engine/choreography.ts` (`LR_PAIRS`), `src/engine/motions.ts` (header: sign convention), tests that enumerate joint channels (`grep -rln "hipLZ" tests/unit`)
- Test: `tests/unit/skeleton.test.ts`

**Interfaces:**
- Produces: channels `shoulderLY`, `shoulderRY`: the arm's turn about its own length; POSITIVE turns it outward on both sides (with the arm at the side and the elbow bent 90°, the hand swings away from the body); the right side is mirrored like the Z channels. Mirroring swaps the pair without negation. `gaitChannels` emits only the override's Y (the gesture gait's own turn keeps travelling as `shoulderY`), so every existing pose is unchanged.

- [ ] **Step 1: Write the failing tests** in `skeleton.test.ts`: `shoulderLY turns the left arm outward` and the same for R (elbow 1.57, Y +0.5 moves the hand outward in x by > 0.1 m); the existing FK-vs-renderer cross-check extended with random Y values (1e-6); `mirrorJoints` swaps the pair; a pose without Y is `toBe`-identical to before.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in all five places.
- [ ] **Step 4: Run** `skeleton.test.ts`, `gaits.test.ts`, `choreography*.test.ts`, `mocap-body.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 9: Rest turn on a hanging mannequin arm

**Files:**
- Modify: `src/engine/skeleton.ts` (`PersonDims.armRest`, `restTurn`, `poseFrames`), `src/engine/person-gait.ts` (`animatePerson`, `gaitChannels`), `src/engine/weapons.ts` (`solveArmIK` inversion)
- Test: `tests/unit/arm-rest.test.ts`

**Interfaces:**
- Produces: `PersonDims.armRest?: number` (mannequins and their stand-ins only); `export function restTurn(dims: PersonDims, joints: Record<string, number> | undefined, side: 'L' | 'R'): number` = `armRest × (1 − smoothstep(0.15, 0.6, m))`, m = max |shoulderX|, |shoulderY|, |shoulderZ|, |elbow| of that side. Channels never contain the rest turn: `poseFrames` and `animatePerson` add it to the shoulder's Z; `gaitChannels` reads Z without it. `solveArmIK`'s result, when its m < 0.6, has Z corrected by four fixed-point steps so the final hand (rest included) is on the target.

- [ ] **Step 1: Write the failing tests**: `armRest clears the hips` (both mannequins at height 0.8/1.2 × build 0.8/1.3, stand gait: `selfCollisions` has no fail and no `hipGraze`, and the forearm/hand clearance to the pelvis and waist is ≥ 0.009 m); `armRest is the smallest such turn` (5 % less gives clearance < 0.01); `posed arms are unchanged` (the `clap` keyframes, a guard `{ shoulderRX: -0.9, elbowR: 1.8 }` and a reach: `poseFrames` and the renderer's bones `toBe` before); `walk arms clear the hips` over one cycle; `solveArmIK lands with the rest turn` (a target 5 cm in front of the hanging hand: palm within 0.001 m); `classic people and bots unchanged`. Flip Task 3's `female rest forearm grazes the hip` to expect no warning.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `arm-rest.test.ts`, `collide-self.test.ts`, `skeleton.test.ts`, `floor.test.ts`, `gaits.test.ts`, `weapons*.test.ts`. Expected: PASS. Then run the whole unit suite on the chosen runner (Colab: `vm_run` `test`) and list every other test whose pinned numbers moved; update each with a one-line comment naming this change, and list them for the report.
- [ ] **Step 5: Stage.**

### Task 10: The elbow swing (`clearArm`) on reaches and off-hand grips

**Files:**
- Create: `src/engine/collide/clear-arm.ts`
- Modify: `src/engine/drama/apply.ts` (`reachJoints`), `src/engine/weapons.ts` (off-hand grip, around line 883), `src/engine/drama/solve.ts` or `apply.ts` (report the target shift)
- Test: `tests/unit/clear-arm.test.ts`, `tests/unit/collide-check.test.ts`

**Interfaces:**
- Consumes: `armClearance` (Task 3), the Y channels (Task 8), `restTurn` (Task 9).
- Produces:
  ```ts
  export const ARM_MARGIN = 0.005
  /** The arm's joints with the elbow swung outward about the shoulder→hand line until it clears the body by ARM_MARGIN; unchanged (same object) when already clear. */
  export function clearArm(dims: PersonDims, joints: Record<string, number>, side: 'L' | 'R'): Record<string, number>
  /** A reach target moved out of the body to 0.02 m off the torso surface, or the same target. */
  export function targetOutOfBody(dims: PersonDims, joints: Record<string, number>, target: V3): { target: V3; shift: number }
  ```
  Swing: direction = the sign whose first 5° step increases the elbow's distance from the torso's pelvis→chest line (tie → the arm's own side); 5° steps to 150° for the first angle with clearance ≥ `ARM_MARGIN`, then 20 bisection steps to clearance = `ARM_MARGIN`; elbow channel unchanged; the new upper-arm rotation written back as X, Y, Z (Euler XYZ, as `poseFrames` builds it, through Task 9's inversion). No clear angle: return the best (largest clearance) angle.
  `reachJoints`: per side, `targetOutOfBody` on the target before `solveArmIK`; after the weight blend, `clearArm` on the blended joints. The shift (> 0.005 m) goes to the drama report's `did` as "<who>'s <hand> reach moved 0.04 m out of the body at 3.20 s".

- [ ] **Step 1: Write the failing tests** in `clear-arm.test.ts`: clear pose → same object (`toBe`); Task 3's folded reach → clearance ≥ 0.005 after, palm moved < 0.001 m; continuity: a target swept from 0.45 m to 0.20 m forward of the shoulder in 1 mm steps → the elbow moves < 0.01 m between steps and every step clears; a target 3 cm inside the chest → moved out, shift ≈ 0.05, then clear; mirror symmetry (L result = mirrored R result within 1e-9); determinism (two calls `toEqual`).
  In `collide-check.test.ts`, flip N4 and S64 to expect `self` to pass with each reach's palm within 0.02 m of its grip (the `reach` metric), and add `N4/S64 before the fix still fail` built from `solveArmIK` joints without `clearArm` (checker independent of the fix).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `clear-arm.ts` and the two call sites.
- [ ] **Step 4: Run** `clear-arm.test.ts`, `collide-check.test.ts`, `drama-*.test.ts`, `weapons*.test.ts`. Expected: PASS; any drama or weapon test whose numbers moved is a colliding pose that got fixed: list it.
- [ ] **Step 5: Stage.**

### Task 11: The swing on bot reaches

**Files:**
- Modify: `src/engine/mocap/reach.ts`, `src/engine/collide/clear-arm.ts` (`clearBotArm`)
- Test: `tests/unit/clear-arm.test.ts`

**Interfaces:**
- Produces: `clearBotArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R'): MocapPose` — same rule on the bot (swing the upper arm and forearm about the shoulder→palm line, bot skin hulls via `bodyVolumes(...).depth`), same object when clear. `reachArmReport` applies it to its result.

- [ ] **Step 1: Write the failing tests** on the hand-built fixture bot: a reach whose plain result puts the forearm in the spine hull clears with the palm within 0.001 m; a clear reach returns the same pose object; continuity as Task 10.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `clear-arm.test.ts` and `mocap-*.test.ts`, `drama-*.test.ts`. Expected: PASS; `drama-living.test.ts`'s digest unchanged (the fixture bots' reaches there are clear) or the change listed.
- [ ] **Step 5: Stage.**

### Task 12: Drama placement and real-shape boxes

**Files:**
- Create: `src/engine/collide/occupancy.ts`
- Modify: `src/engine/drama/solve.ts` (`DramaSolveOpts.collision`, the placement pass), `src/engine/drama/solve-memo.ts` (key uses `collision.key`), `src/renderer/drama-geometry.ts` (`dramaSolids` from occupancy for imported meshes), `src/renderer/drama-store.ts` (pass `collisionSet`)
- Test: `tests/unit/drama-placement.test.ts`, `tests/unit/collide-occupancy.test.ts`

**Interfaces:**
- Produces:
  - `occupancyBoxes(set: CollisionSet, opts?: { cell?: number; y0?: number; y1?: number }): SetBox[]` — defaults cell 0.05, band 0.35–1.8, solid where `insideDepth > 0` at any of four heights in the band at the cell centre; greedy row-merge into rectangles; `entityId` / `name` from the piece.
  - `DramaSolveOpts.collision?: CollisionSet`. After blocking: for each held position (start, arrivals, crouch/kneel holds) pose the body in that gait's rest pose and run `setCollisions` on it; standing or crouching with a failing row → search rings 0.02 m apart out to 0.30 m, 16 directions from the body's back, for the first clear spot whose route (existing `route`) is clear; move it; `report.did` "Moved <who> 0.12 m to clear <piece>"; none → `report.warnings` "<who> stands 2.4 cm into <piece> at <shot>". Seated: rows against its seat are expected (Task 5's rule).

- [ ] **Step 1: Write the failing tests**: occupancy of a 6×4 m walled room built as ONE mesh: the boxes cover the walls only, a point in the middle of the floor is free; `drama-placement`: a cast member whose start is 2.4 cm into a chair box is moved ≤ 0.30 m with the `did` note and passes the set check; one boxed in on all sides gets the warning and is not moved; a seated cast member is not moved; the solve memo key changes when the set changes.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both files and `drama-*.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 13: Warnings for floor plans and MCP moves

**Files:**
- Modify: `src/engine/floor-plan.ts` or `src/renderer/floor-plan-store.ts` (where `applyFloorPlan`'s result is finished with the scene's set), `src/renderer/control/handler.ts` (`add_entity`, `move_entity`, `add_actor_mark` for people)
- Create: `src/engine/collide/placement.ts`
- Test: `tests/unit/collide-placement.test.ts`

**Interfaces:**
- Produces: `bodyInSet(set: CollisionSet, entity: Entity, at: { position: V3; heading: number; gait: GaitId }): SetRow[]` (the gait's rest pose, Task 5 rules). Floor plans append to `warnings`: "<label> stands 2.4 cm into <piece>"; the MCP tools add `warning` with the same text. Nothing is moved.

- [ ] **Step 1: Write the failing tests**: `bodyInSet` for a body inside a wall box → one row; a clear spot → none; a floor plan whose cast mark is in a wall → the warning text in `result.warnings`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and `tests/unit/floor-plan*.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 14: Docs, full verification, Scene 4 regression, report

**Files:**
- Modify: `MODIFICATIONS.md` (one entry per subsystem: check, volumes, Y channels, rest turn, elbow swing, placement, warnings), `AGENTS.md` (a "Collision check and avoidance" bullet under Key subsystems; the joint list gains the Y channels), `mcp/tools.json` (already in Task 7)
- Tools (not in git): `.maestro/collision/` (a copy of `live.spec.ts` that also runs `checkMotion` with `collisionSet` per frame and writes both verdicts)

- [ ] **Step 1: Full suite** on the chosen runner: `npm run typecheck && npm run lint && npm test`, then `npm run smoke`. Expected: all green; record the counts.
- [ ] **Step 2: Scene 4 regression** on my own VM (orchestrator `collision`): sync, `build`, start the copied runner with `TLP4_VM` pointing at my VM, run the 69 specs in `stage3-live/specs-hardened/` and the negatives. Expected: all 69 pass the auditor; N1, N3, S51-neg fail and N2, N5 pass in both auditors; old N4 and S64 now pass (the swing fixed them) with palms within 2 cm; the two auditors agree on every frame (list any disagreement). Pull results back and put a table and the changed stills on the canvas.
- [ ] **Step 3: Bot checks on Lior's PC** (the private library is here): `npx vitest run tests/unit/collide-bot-real.test.ts`, and `check_motion` on the scene 3 v5 drama in the app; list every frame the new metrics fail.
- [ ] **Step 4: Report** to session `56cb313e-4580-487f-a0aa-32f97071bd9f` with `send_to_session`: the approved design, changed files, the commands and their output, and what is left open. Ask Lior whether to close the VM.
