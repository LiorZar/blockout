# Collision avoidance: design

Date: 2026-12-17. Source: handoff `.maestro/handoffs/collision-avoidance.md` (from the "natural motion" lane, for Lior).

## Intent

Blockout poses bodies through themselves and through the set: a forearm in its own chest, hands in the head, a standing body in a chair or a wall, forearms sunk in the hips at rest. An AI video model copies what it sees, so every such frame is a defect in the product (the exported clip). For TLP Scene 4 a strict auditor outside the repo caught these and all 69 stills were fixed by hand. Lior wants the engine to catch them itself (a real, tested check) and, better, not to make them (drama staging comes out clean without hand-nudging).

## Goals

1. **A collision check in the repo**, pure engine, tested in Vitest, reported by `check_motion` (MCP), the Drama Director's check report and the staging report. Thresholds are the ones that matched Lior's judgment on Scene 4:

   | Case | Result |
   |---|---|
   | An arm part below the upper arm (elbow joint, forearm, wrist, hand, fingers, thumb) more than 1.5 cm into the chest, waist or head | fail |
   | Any arm part inside the torso core (within 10 cm of the pelvis→chest line) | fail |
   | A forearm only in the outer hip (pelvis), nowhere else | warning (`hipGraze`) |
   | Left palm more than 10 cm past the right palm along the shoulder axis | fail (`handsCrossed`) |
   | A body or prop 1 cm or more into furniture, a prop or a wall (walls tested above 5 cm, so feet on the floor don't count) | fail |
   | A seated body touching the seat it sits on | expected contact, passes |
   | A body touching another body | reported (`bodyContact`), passes |
   | A held prop touching its holder | not tested |

2. **The engine stops making them**:
   - a reach keeps the elbow, forearm, wrist and hand out of the chest, waist and head, swinging the elbow outward when the target is close to the shoulder or behind the centre line;
   - the relaxed hanging arms clear the hips;
   - the Drama Director does not leave a body in the furniture or the walls: it moves it to the nearest clear spot, or says plainly that it couldn't.

## Non-goals

- Seated reaches landing ~0.4 m low and the ungrounded kneel pose (known engine bugs, separate).
- Resolving body-to-body contact (reported only; hugs and fights touch on purpose).
- Moving what Lior placed by hand: floor plans and MCP moves warn, they don't relocate.

## Anti-goals

- Changing poses that don't collide. Every fix below leaves a clear pose bit-identical, so fights, weapons, claps, gestures and the accepted drama baseline (v5, fbc0e6b) don't drift. The one deliberate exception is a mannequin's arm while it hangs at rest (Design §4).
- Elbow pops. Where the fix kicks in, the arm moves continuously into the corrected pose; it never jumps between frames.
- A check that passes a frame the Scene 4 auditor fails, or fails one of the 69 frames Lior accepted.
- A slow `check_motion`: it stays interactive on a 10 s shot.

## Constraints

- `src/engine/` stays pure (no DOM / three / Electron), deterministic (no unseeded random, no clock, no frame-to-frame state), and every document change goes through `store.mutate`.
- Blockout's own style (2-space indent, single quotes, no semicolons); prefer new files and small hooks into upstream files; log every change in `MODIFICATIONS.md`.
- No Mixamo file, and nothing sampled from one, in git or `tests/`. Bot tests use the hand-built fixtures.
- Never commit; no worktrees. Colab VMs: my own orchestrator (`collision`) and VM, never `blockout-natural-motion-3`.

## What the code does today

- **Procedural arm IK** (`solveArmIK`, `src/engine/weapons.ts:494`; used by drama reaches on mannequins and classic people, `drama/apply.ts:37`, and the off hand of a two-handed weapon). The arm has three channels: shoulder X, shoulder Z and the elbow hinge. With no turn about the upper arm, the elbow has no freedom left: its sideways offset is `u · q.x / a` (u = upper arm, q = target from the shoulder, a = the arm's reach along the upper arm). For a target near the shoulder, a is small and the elbow overshoots inward. Worked case, 1.75 m mannequin, right hand to a point 15 cm in, 10 cm down and 30 cm in front of the shoulder: the elbow lands about 9 cm past the body's midline, inside the chest. That is the "targets closer than ~0.4 m fold the elbow into the torso" rule found on Scene 4, and N4 / S64 / S51-neg.
- **Bot arm IK** (`reachArm`, `src/engine/mocap/reach.ts`) already puts the elbow toward a pole (down, out, a little back), but never tests the body.
- **Rest stance**: a mannequin's arms hang straight down from the shoulder joint; the female forearm sits 2–5 cm inside the pelvis loft in nearly every standing frame. The bots already rest in an A-pose "just clear of the hips" (`rig.armRest`).
- **Body shape in the engine**: `floor.ts` already holds the mannequin sculpt's section tables (pelvis, torso, head, arms, legs) as a surface proxy within 5 mm of the rendered meshes, the classic people as capsules and boxes, and the bots as support points; `mocap/surface.ts` has per-bone skin hulls (`boneSkin`, `meshDepth`).
- **Set shape in the engine**: only boxes. `dramaSolids` (renderer) takes one box per mesh of an imported GLB, but a GLB written by the set builder (`meshkit.py`) has one mesh per material, so the armory shell's box is the whole room; catalog furniture in `solidsFor` is a fixed 48 cm box. The Drama Director checks routes, destinations and seats against those boxes, not a standing start.
- **`check_motion`** (`drama/check.ts`) measures stillness, looks, head speed, pops, foot slide, reach, walk and glide. Nothing about collisions.

## Approaches

**The check's geometry.**
1. Boxes per mesh (the existing `SetBox`). Cheap, already plumbed, but wrong for imported sets (room-sized boxes) and too coarse for a 1 cm threshold. Rejected.
2. **Triangles from the renderer, tested in the engine** (picked). The renderer hands the engine each set piece's triangles as plain arrays (it already reads built geometry for cameras and fights); the engine builds a bounding-volume tree and runs the same inside test as the Scene 4 auditor. Exact for any set, testable in Vitest with synthetic meshes.
3. Run the check in the renderer with three.js raycasts, as the Scene 4 runner does. Exact, but not pure, not testable in Vitest, and the Drama Director (pure) couldn't use it. Rejected.

For the bodies, the engine's own analytic shapes (picked): the sculpt's section tables give an exact inside test for chest, waist, pelvis and head without three.js. Rendered meshes would only exist in the renderer.

**The reach.**
1. **An elbow swing** (picked). Give the procedural arm the missing fourth turn (about the upper arm). When an arm pose cuts into the body, swing its elbow outward about the shoulder→hand line, starting from where the elbow already is, just far enough to clear. The hand stays exactly where it was. Starting from the pose's own elbow (not from a fixed pole) keeps the motion continuous across the frame where the fix kicks in.
2. A torso clamp that moves the target out of the body. Keeps three channels but the hand misses its target, and it can't fix an elbow that folds in while the hand is clear. Kept only as the last resort when the target itself is inside the body.
3. Re-solve from a fixed pole whenever the plain solve collides. Clean poses, but the elbow jumps on the frame the rule switches on. Rejected.

**The rest pose.**
1. A fixed A-rest for the mannequins, like the bots. Simple, but it opens every mannequin pose by ~7°: a clap's palms end 11 cm apart and saved mannequin fights miss until re-solved. Rejected.
2. **A rest turn on the resting arm only** (picked): about 6–8° out while the arm hangs (its own channels near zero), fading to nothing as the arm is posed (gone at 0.6 rad, the same fade the weapon idle uses). Claps, fights, guards and reaches are untouched; hanging and walking arms clear the hips.

**Placement.**
1. **Resolve in the Drama Director, warn everywhere else** (picked). The director already moves seats and routes for clearance; it moves a standing body to the nearest clear spot within 0.30 m and says so. Floor plans (Lior's drawing) and MCP moves only warn. In an imported room (the armory) the director's box map is fed from the room's real shape (Design §6), since one box per mesh makes the whole room solid.
2. Resolve everywhere. Would silently move what Lior drew. Rejected.
3. Warn only. Leaves the hand-nudging the handoff wants gone. Rejected.

## Design

### 1. Body volumes (`src/engine/collide/body.ts`, new; tables shared with `floor.ts`)

- Move the mannequin section tables out of `floor.ts` into `src/engine/collide/sculpt.ts` (both import them; `floor.ts` keeps its behaviour, its tests stay green). Add the waist section (`mannequin-mesh.ts` `waistMesh`) and the hand tables the arm samples need.
- `bodyVolumes(assetId, params)` → per body, cached like `bodyShape`:
  - **Mannequins** (studio and bot stand-ins): torso parts `chest`, `waist`, `pelvis`, `head` as lofts on their bones (`torso`, `torso`, `pelvis`, `head`); `insideDepth(part, localPoint)` interpolates the section at the point's height and compares with the superellipse rim at the point's angle (bulges included), giving the depth to the surface. Arm samples: rings on the elbow frame for the elbow joint, forearm, wrist, hand, fingers and thumb, each tagged with its part name; point spacing ≤ 2 cm.
  - **Classic people**: torso capsule and head ball from `classicShape`; arm samples on the forearm capsule and hand.
  - **Bots**: torso = skin hulls of `Hips`, `Spine`, `Spine1`, `Spine2`, `Head` (`boneSkin` + `skinMesh` + `meshDepth`); arm samples = skin points of the forearm and hand bones (`skinPoints`). The check covers bots with the same thresholds; the bots' only fix is the reach (§5). A frame where a library clip itself sinks an arm in is reported, not corrected.
- A test builds the real mannequin meshes (three.js runs in Node, as `floor.test.ts` already does) and checks the engine's inside test against them on random points: inside/outside agreement and depth within 5 mm. A second test compares the bot hulls with the real skinned Y Bot / X Bot mesh from the private library; it skips without the library (as the other real-library tests do) and runs on Lior's PC.
- No exemption for deliberate self-contact (hand on heart, hands on hips, folded arms): a hand resting on the surface is within 1.5 cm and passes; a preset or clip that sinks deeper is reported.

### 2. Self-collision (`src/engine/collide/self.ts`, new)

`selfCollisions(dims, volumes, frames, points)` → rows `{ kind: 'armInTorso' | 'hipGraze' | 'handsCrossed', arm, part, into, depthCm, corePoints, deepestAt }` with the thresholds of Goal 1. Works on a `FinalPose` (frames entity-local; points world), so it measures exactly what renders. Pure and cheap (only arm samples are tested, only against torso parts whose bounding box they enter).

### 3. Set collision (`src/engine/collide/set.ts`, `mesh.ts`, new; `src/renderer/collision-set.ts`, new)

- **Engine.** `TriMesh` = a Float32Array of triangles plus a bounding-volume tree (median split, built once). `insideDepth(mesh, p)`: inside when the first surface straight up faces up (the auditor's back-face test, works on open quads), depth = the nearest hit along the six axis directions (as the auditor). A `CollisionSet` = static pieces in world space + moving props in entity space (posed per frame from their `EntityState`), each with `entityId`, `name`, and a `seat` flag.
- `setCollisions(set, bodies, props, opts)`: body surface samples (the `bodyShape` proxy, densified to ≤ 3 cm spacing) and prop samples against every piece whose box they enter. Feet on the floor: a sample below 5 cm counts only where the surface above it is higher than 5 cm (under a chair, not under a floor slab or rug), which also covers the auditor's "shell above 5 cm" without knowing which piece is the shell. The seat: while a body sits (sit gait, sit clip, or a held sit mark), the piece whose surface is first under its pelvis is its seat, and contact with that one piece is `expectedContact`; everything else still fails (the seated shin in the bench shelf fails, as on the auditor). A prop and its holder are skipped. Rows `{ a, b, overlapCm, points, deepestAt, expectedContact?, bodyContact? }`; fail at ≥ 1 cm.
- **Renderer.** `collisionSet(scene, take)` reads the built geometry: catalog assets through `buildAsset` (cached per asset and params, like `cameraPieces`) and imported GLBs through the meshes `registerDramaGeometry` already walks (it keeps their triangles too). Static pieces are baked to world space; anything with marks in the take is a moving prop. A content key (asset, params, transform, source file) lets callers memoize.

### 4. Rest pose: arms off the hips (`skeleton.ts`, `person-gait.ts`, `weapons.ts`)

- `PersonDims.armRest` (radians, optional, mannequins only): the smallest outward turn of the hanging arm that keeps the forearm and hand 1 cm off the pelvis and waist lofts, solved once per body from the sculpt tables (closed form or a short bisection; about 6–8°).
- `restTurn(dims, joints, side)` = `armRest × (1 − smoothstep(0.15, 0.6, m))`, m = the largest of that arm's |shoulder X|, |shoulder Y|, |shoulder Z|, |elbow| channels. A hanging arm gets all of it, an arm posed past 0.6 rad none (bit-identical), a walk's swinging arm a smooth part of it.
- Applied wherever the arm's shoulder turn is built: `poseFrames` (shoulder Z), `animatePerson` (the renderer, after the overrides), so every FK consumer (floor contact, fights, weapons, shot words) sees the same body. `solveArmIK` returns channels whose final pose, rest turn included, puts the hand on the target: when its plain result is under 0.6 rad it corrects Z by a fixed four-step iteration (the turn changes slowly with Z, so it converges to well under 1 mm; deterministic).
- Effect: a mannequin's hanging and walking arms sit about 7° out and clear the hips; every posed arm (claps, guards, blows, reaches, held weapons) is unchanged. Classic grey-box people and the bots are unchanged.

### 5. Reach: the elbow swings out (`weapons.ts` `solveArmIK`, `mocap/reach.ts`)

- **New joint channels `shoulderLY` / `shoulderRY`**: the arm's turn about its own length (exact with the arm at the side; positive swings the elbow outward on both sides, the renderer mirrors the right, as with the Z channels). Wired in `animatePerson` (overrides), `poseFrames`, `jointLocals` (bots, so a channel plays the same on every body), `mirrorJoints` (an L/R pair) and every test that enumerates the joint channels. No motion preset uses them, so existing content is unchanged.
- **`clearArm(dims, joints, side)`** (procedural bodies, new, `src/engine/collide/clear-arm.ts`): if the arm's elbow, forearm, wrist and hand clear the chest, waist and head by 5 mm (§2's test), return the joints unchanged (bit-identical). Otherwise swing the elbow about the shoulder→hand line, from where it is, in the outward direction (the one that moves the elbow away from the torso's centre line; ties go to the body's own side): 5° steps up to 150° to find the first clear angle, then bisection to the angle where the clearance is exactly 5 mm. The elbow bend is unchanged; the new upper-arm turn is written back as shoulder X, Y, Z (through §4's rest inversion when the arm is near rest). Because the swing starts from the arm's own pose and stops at a fixed clearance, a reach that drifts into the body bends smoothly out of it, frame by frame.
- **Where it runs**: on every frame of a reach, after the weight blend in `reachJoints` (`drama/apply.ts`), so a reach coming in or going out never passes through the chest either; and on the off hand of a two-handed weapon (`weapons.ts` `applyHolds` path). `solveArmIK` itself stays as it is.
- **Target inside the body**: if no swing clears because the hand itself would be in the body (a target inside or behind the torso), `reachJoints` first moves the target out along the torso's outward normal to 2 cm off the surface and reports the shift in the staging report; the check's `reach` metric still shows the palm's miss.
- **`reachArm`** (bots): the same swing on its result (about the shoulder→palm line, against the bot's skin hulls); a clear reach is unchanged.

### 6. Placement (`drama/solve.ts`, `floor-plan.ts` / `floor-plan-store.ts`, `control/handler.ts`)

- **Drama Director**: `solveDrama` takes an optional `collision` (a `CollisionSet` and its content key for the memo). After the blocking is laid, every held position (the start, each arrival, each crouch or kneel) is posed in its gait's rest pose and tested with `setCollisions`. A standing or crouching body 1 cm or more into the set moves to the nearest clear spot within 0.30 m (2 cm rings, 16 directions, the route re-planned around the set), and the report says so: "Moved Agatha 0.12 m to clear the chair". If none is clear, a warning: "Agatha stands 2.4 cm into the chair at S12". A seated body is only tested against pieces other than its seat. The existing box clearance stays as the coarse first pass.
- **Imported rooms**: the director's boxes for imported meshes (`dramaSolids`) come from the room's real shape instead of one box per mesh. The renderer slices the `CollisionSet` at body height (0.35–1.8 m) into 5 cm floor cells (a cell is solid where the set is solid at any of four heights in that band), merges solid cells into rectangles, and hands those to the director as ordinary `SetBox`es (memoized by the set's content key). Seats, side spots and routes then work in the armory as they do on catalog sets; nothing in the director's box logic changes.
- **Floor plans** (`apply_floor_plan`) and **MCP** `add_entity` / `move_entity` / `add_actor_mark` for people: a `warnings` entry when a body would stand 1 cm or more into the set; nothing moves.

### 7. Reports (`drama/check.ts`, `control/handler.ts`, `drama-store.ts`)

- `checkMotion(scene, shot, lines, fps, opts?)`: `opts.collision` adds the set. Two new metrics:
  - `self`: worst arm depth over all frames (limit 1.5 cm, core and crossed hands fail outright), `hipGraze` frames listed as warnings;
  - `collision`: worst set overlap over all frames (limit 1 cm), expected seat contact and body contact listed but passing; `notApplicable` with no set.
- `MotionReport` gains `collisions` (the worst row per pair, with frame time and whether the camera sees it) and `selfCollisions`.
- `check_motion` (MCP) and the Drama Director's check pass `collisionSet(scene, take)`. `stage_drama` / `update_drama` reports carry the placement notes and warnings.

### 8. Tests (Vitest, `tests/unit/`)

- Fixtures (`collision-fixture.ts`): the Scene 4 cases rebuilt from scene JSON on mannequin bodies (the Vitest bodies are the mannequin stand-ins, like the runner's), with the set as synthetic box meshes at the armory's positions (bench, ladder chair, pier and crates, shell walls). No runner, no GLB.

  | Fixture | Expected |
  |---|---|
  | N1: S12, chair in its original place, both standing | `collision` fails (chair ~2.4 cm) |
  | N2: S12, chair moved | passes |
  | N3: Akila placed in the pier | fails (shell/pier, tens of cm) |
  | N4: old S60, right-hand reach to the pipe behind his hip | before the IK fix fails (`self`, forearm in chest ~7 cm); after it passes with the palm on target |
  | N5: S02 seated at the bench | passes (seat contact expected) |
  | S51-neg: hands pushed into the head | fails (`self`, head) |
  | S64 (old): Agatha's forearms in her chest | before the fix fails (8–9 cm); after it passes |

  The "before" rows run the checker on joint channels from the old solve, so the checker is tested independently of the fix.
- Unit tests: inside test vs the rendered mannequin meshes; BVH inside/depth on boxes and open quads; the seat rule (seated: own seat passes, shin in the bench fails; standing: the chair fails); feet on a floor slab pass, a foot in a chair leg fails; `clearArm` (clear pose bit-identical, folded case cleared with the palm within 1 mm, continuity: a reach target swept across the boundary in 1 mm steps never moves the elbow more than 1 cm per step, target inside the body moved out and reported); the new channels' directions (one test per side, as the other channels); `armRest` clears the hips on every mannequin height/build at the extremes, a clap and a guard bit-identical; mirror symmetry; occupancy boxes of a walled room leave the floor free; drama placement nudge and its warning; determinism (same input, same report).

### 9. Verification

- Full suite on Colab (typecheck, lint, Vitest, smoke) per AGENTS.md.
- Scene 4 regression on my own VM: the 69 hardened specs and the negatives run through a copy of the live runner on the new build. The runner's strict auditor and the new engine check both run on every frame; the result table shows both. Pass: the 69 still pass the auditor; N1/N3/N4/S51-neg/S64 fail in both; N2/N5 pass in both; the two auditors agree on every frame.
- Drama baseline: the scene 3 v5 drama re-checked on Lior's PC with the library; report every pose that changed (expected: none on the bots, whose fix only acts on colliding reaches) and every frame the new metrics fail, for Lior to judge. Nothing is tuned to make an accepted frame pass.

## Risks

- **Re-baselined tests.** Hanging and walking mannequin arms move ~7°; tests that pin those numbers (stand-in bodies in drama tests, the drama digest in `drama-living.test.ts` if it covers them) need new values. Each change is listed in the report, never silently updated.
- **Accepted content may now fail the check.** Library clips on bots, or presets on mannequins, that sink an arm more than 1.5 cm will fail `check_motion` where they passed before. That is the check doing its job; they are listed, not hidden.
- **Speed.** A 10 s shot is ~240 frames × 2–4 bodies × ~800 samples; the tree and box culling should keep `check_motion` around a second. If not: test every second frame and the frames around each beat.
- **GLB quirks.** Sets with one-sided or open geometry rely on the auditor's back-face rule, which Scene 4 validated; an unusual imported set may need a look.

## Approval (2026-12-17)

Lior approved this design. Imported rooms are in scope (§6, last point). Verification runs on Colab L4. Execution is native, in one session.

## Calls made in review (my calls, check while reading)

- The rest turn acts only on a hanging arm, so claps, guards, fights and saved scenes don't move (§4).
- The elbow swing starts from the arm's own pose and runs on every reach frame, so there are no elbow pops and in-between frames stay out of the chest (§5).
- The seat exemption covers only the piece under the seated pelvis; feet are judged by the surface above them, so no piece needs to be tagged as "shell" (§3).
- Bots get the same check; their clip poses are reported, not corrected; the bot hull is validated against the real mesh on Lior's PC (§1).
- No exemption for deliberate self-contact beyond the 1.5 cm surface allowance (§1).

## Left to the builder

The exact sign of the Y channels (fixed by the direction tests), the sample densities, the tree layout, the closed form vs bisection for `armRest`, where exactly in `solveDrama` the placement pass runs, and the wording of notes and warnings.
