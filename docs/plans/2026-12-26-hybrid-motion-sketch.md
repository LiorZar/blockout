# Hybrid Mixamo + Custom Pose / Motion Sketch Plan

**Date:** 2026-12-26  
**Requested via:** `3D code research` (`ebook` lane `gemini-1798284695028-74d3a4e0`) on behalf of Lior  
**Goal:** Enable hybrid Mixamo clip + custom keyframed pose/trajectory authoring in Blockout for both LLM agents (MCP) and Lior (Inspector UI + Floor-Plan-style interactive Pose & Motion Editor JSON round-trip), without breaking existing fights, dramas, or motion tests.

---

## 1. Codebase Audit (What Already Exists vs. Actual Gaps)

Verified directly against `src/engine/`, `src/renderer/`, `mcp/tools.json`, and `BACKLOG.md`:

| Area | Already in Blockout | Actual Gap |
|---|---|---|
| **Engine rig & evaluator** (`skeleton.ts`, `mocap/fk.ts`, `mocap/clip.ts`, `evaluate.ts`) | All **25** joint channels work on procedural, mannequin, AND Mixamo bot rigs (both standalone keyframe rig and overlaid on `ActorMark.clip` via `clipPose`): `rootX/Y/Z`, `torsoX/Y/Z`, `headX/Y/Z`, `shoulderL/R X/Y/Z`, `elbowL/R`, `hipL/R X/Z`, `kneeL/R`, `handL/R`. `ActorMark` already has `position.y`, `arriveHeading`, `joints`, `lockFacing`, `posedMove`, `clip` (`id, at, mirror, live, seat, as, headWeight`), `via`, `handle`, `hold`, `easeIn`, `easeOut`. | None in core kinematics. **Two evaluator behaviors to know & document:** (1) `lerpJoints` (`evaluate.ts:69`) interpolates `rootX/Y/Z` on the shortest arc (`lerpAngle`), so flips/rolls `> 180°` need intermediate keyframes `≤ 120°` apart (e.g., `0° → 120° → 240° → 360°`) unless an opt-in continuous mode is added; (2) `posedMove: true` on both ends of a leg linearly interpolates the body's lowest point (`posedMoveY`) — airborne parabolic arcs with `via`/`handle` should use `lockFacing: true` with `posedMove: false`. |
| **MCP mark tools** (`handler.ts`, `mcp/tools.json`) | `add_actor_mark` already reads `y`, `handle`, `via` in `handler.ts:843-847`; `list_marks` already returns `y`, `handle`, `via`, `clip`. | `add_actor_mark` schema omits `y` and 5 of 9 `GAITS`, doesn't return `markId`, and neither `add_actor_mark` nor `update_mark` accepts `joints`, `arriveHeadingDeg`, `lockFacing`, `posedMove`, `clip` (or `hold`/`easeIn`/`easeOut` on add). `list_marks` drops `joints`, `arriveHeadingDeg`, `lockFacing`, `posedMove`. No MCP tool lists loaded Mixamo clip IDs & durations (`list_mocap_clips`). |
| **Motion Sketch round-trip** | Twin pattern exists in `src/engine/floor-plan.ts` + `src/renderer/floor-plan-store.ts` (`get_floor_plan` / `apply_floor_plan`). | No `src/engine/motion-sketch.ts`, `src/renderer/motion-sketch-store.ts`, `get_motion_sketch`, or `apply_motion_sketch`. |
| **Inspector UI** (`panels/Inspector.tsx`) | `MarkInspector` already exposes `Altitude (m)` (`actorMark.position.y`, line 1966) and 18 joint sliders in `MarkPoseSection`. | Missing sliders for `rootX/Y/Z` (±180°), `shoulderLY/RY` (±120°), `handL/R` (0–100% fist on mocap bots), plus controls for `arriveHeading`, `lockFacing`, `posedMove`, and `clip` (`id`, `at`, `mirror`, `live`, clear). |

**Backlog check (`BACKLOG.md`):** No conflicting backlog item. Relates cleanly to the existing open item *"Push-ups, cartwheel, crawl… need a root pitch channel (Partly done: root pitch/yaw/roll is in FK, rig, and floor.ts)"* and *"AI text-to-motion for verbs the clips lack"*.

**Why plan first, build after cast commit:** The working tree currently has **20 uncommitted files** for Lior's custom cast mannequins + low shield-carry work (overlapping `src/renderer/control/handler.ts`, `src/renderer/panels/Inspector.tsx`, and `MODIFICATIONS.md`). Implementing this right after the cast work is approved/committed keeps git history cleanly one-feature-per-commit.

---

## 2. Cleanest Implementation Plan (3 Steps)

### Step 1 — Canonical Joint Validation + MCP Parity (`src/engine/joints.ts`, `src/renderer/control/handler.ts`, `mcp/tools.json`)

1. **Pure channel spec (`src/engine/joints.ts`, ~45 lines, PURE):**
   - Single source of truth for all 25 legal channels (`rootX/Y/Z`, `torsoX/Y/Z`, `headX/Y/Z`, `shoulderLX/Y/Z`, `shoulderRX/Y/Z`, `elbowL/R`, `hipLX/Z`, `hipRX/Z`, `kneeL/R`, `handL/R`), angle vs unit-scalar (`handL/R` in `0..1`), and shared `validateJoints()` / `jointsToDeg()` / `jointsFromDeg()` helpers (reused by MCP, Motion Sketch, and Inspector).
2. **New read-only MCP tool `list_mocap_clips`:**
   - Returns `{ ready, clips: [{ id, duration, fps, loop, inPlace }] }` from `mocapClips()` + `mocapClip(id)` so agents and the canvas editor know exact valid clip IDs and `at` bounds.
3. **Extend `add_actor_mark`, `update_mark`, and `list_marks`:**
   - `add_actor_mark`: expose `y` and all 9 `GAITS` in `mcp/tools.json`; accept `hold`, `easeIn`, `easeOut`, `arriveHeadingDeg`, `lockFacing`, `posedMove`, `joints` (radians, or `jointsDeg` — see Open Decision 1 below), and `clip` (`{ id, at, mirror?, live?, seat?, headWeight? }`). Validate every joint key & clip ID (`waitForMocap()` if `clip` is given on a bot); return `{ added: true, markId, ...(warning ? { warning } : {}) }`.
   - `update_mark`: accept `arriveHeadingDeg` (`null` clears), `lockFacing`, `posedMove`, `joints` / `jointsDeg` (`null` or `{}` clears; non-empty replaces the mark's joint map — or merges if `jointsPatch` is desired), and `clip` (`null` clears). Reject actor-only fields on camera lane with clear errors.
   - `list_marks` (`markSummary`): include `arriveHeadingDeg`, `lockFacing`, `posedMove`, and `joints` (when non-empty) alongside existing `clip`/`handle`/`via`.

### Step 2 — Motion Sketch Round-Trip (`src/engine/motion-sketch.ts`, `src/renderer/motion-sketch-store.ts`, `handler.ts`, `mcp/tools.json`)

Follow the exact `floor-plan.ts` + `floor-plan-store.ts` architecture:

1. **Pure converter (`src/engine/motion-sketch.ts`, PURE):**
   - **`MotionSketchV1` schema:**
     ```json
     {
       "version": 1,
       "shotId": "shot_...",
       "takeId": "take_...",
       "fps": 24,
       "duration": 6.0,
       "window": { "from": 0, "to": 6.0 },
       "clips": [{ "id": "swordSlash", "duration": 1.33, "loop": false, "inPlace": false }],
       "tracks": [
         {
           "entityId": "ent_agatha",
           "name": "Agatha",
           "assetId": "person.mocap.agatha",
           "height": 1.75,
           "held": [{ "assetId": "prop.staff", "hand": "R" }],
           "marks": [
             {
               "id": "mk_...",
               "time": 1.2,
               "hold": 0,
               "easeIn": 0.2,
               "easeOut": 0.2,
               "x": 0.0,
               "y": 1.8,
               "z": -1.0,
               "gait": "stand",
               "arriveHeadingDeg": 0,
               "lockFacing": true,
               "posedMove": false,
               "jointsDeg": { "rootX": 180, "kneeL": 70, "kneeR": 70 },
               "clip": null,
               "via": [{ "x": 0, "y": 2.4, "z": -0.5 }],
               "handle": null
             }
           ]
         }
       ],
       "camera": []
     }
     ```
   - `getMotionSketch(scene, shot, opts?: { from?, to?, entityIds?, includeCamera? })`: extracts clean JSON rounded to `0.001 m` / `0.01°` / `0.001 s`, including the loaded `clips` catalog (read-only metadata for the editor dropdown) and `held` weapons (read-only context).
   - `applyMotionSketch(scene, shotId, input)`: validates `version === 1`, every `entityId`, finite numbers, `GAITS`, joint channels, and clip refs on a deep clone **before** mutating anything.
   - **Non-clobbering merge semantics:**
     - Only updates tracks whose `entityId` is listed in `sketch.tracks`.
     - If `sketch.window` (`{ from, to }`) is provided, keeps existing marks strictly outside `[from, to]` and replaces only marks inside `[from, to]` (preserving mark IDs when present and sorting by `time`).
     - Preserves `track.acting`, `track.holds`, `Entity.holds`, `Scene.fights`, `Scene.dramas`, and `shot.camera.marks` (unless `sketch.camera` is explicitly provided).
     - Returns `{ tracksUpdated, marksWritten, cameraUpdated, warnings }`.
2. **Renderer store wrapper (`src/renderer/motion-sketch-store.ts`):**
   - Calls `applyMotionSketch`, checks `placementWarning` on modified endpoints (same as `floor-plan-store.ts`), and commits in **one** `api.mutate('agent: apply motion sketch', ...)` undo step.
3. **MCP tools (`get_motion_sketch`, `apply_motion_sketch`):**
   - Wired in `handler.ts` and `mcp/tools.json`; `apply_motion_sketch` awaits `waitForMocap()` when any mark references a `clip`.

### Step 3 — Inspector UI Parity (`src/renderer/panels/Inspector.tsx`)

1. **Whole-body root + twist + hand sliders:**
   - Extend `JOINTS` in `MarkPoseSection` (and entity `PoseSection`) grouped cleanly into:
     - **Root (whole-body flip / spin / roll):** `rootX` (`±180°`), `rootY` (`±180°`), `rootZ` (`±180°`)
     - **Limbs & torso:** existing 18 channels + `shoulderLY` (`±120°`), `shoulderRY` (`±120°`)
     - **Hands (mocap bots):** `handL` / `handR` (`0–100%` fist)
2. **Facing & motion mode controls in `MarkInspector`:**
   - `Heading (°)` optional override (`arriveHeading`, with Enable/Clear toggle)
   - `Lock facing` (`lockFacing`) and `Posed move` (`posedMove`) checkboxes with concise tooltips explaining floor-line vs raw-Y arc behavior.
3. **Mixamo clip selector/overlay in `MarkInspector` (for mocap bots when library loaded):**
   - Clip dropdown populated from `mocapClips()`, `Clip time (s)` input (`at`), `Mirror L/R` checkbox (`mirror`), `Live clock` checkbox (`live`), and `Clear clip` button — allowing Lior to overlay any joint slider directly onto a Mixamo clip live in the viewport.
4. **Position section polish:**
   - Keep `Altitude (m)` or show `X / Y / Z` together in the Position row (allowing negative `y` down to `-20 m` for sunken terrain/pits if desired).

---

## 3. Verification Plan

1. **Unit tests (`tests/unit/motion-sketch.test.ts` + `tests/unit/joints.test.ts`):**
   - Exact round-trip `getMotionSketch` → `applyMotionSketch` → `getMotionSketch` across hybrid marks (Mixamo clip + joint overlay, airborne `y` + `rootX` flip + `via`/`handle`, `lockFacing`/`posedMove`).
   - Windowed partial apply leaves marks outside `[from, to]`, untouched entities, `acting`, `holds`, `fights`, and `camera` byte-identical.
   - Invalid channel / bad clip / non-finite value throws before mutating state.
2. **MCP & UI e2e (`tests/e2e/motion-sketch.spec.ts` on free Colab/M6 seat):**
   - Stage a hybrid Mixamo run → custom airborne flip (`rootX` keyframes + `position.y`) → Mixamo landing via `add_actor_mark` / `update_mark` and via `get_motion_sketch` / `apply_motion_sketch`; verify live render, undo in 1 step, and Inspector slider edits.
3. **Definition of done:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run smoke` green on Colab/M6 seat; `MODIFICATIONS.md` updated.

---

## 4. Confirmed Decisions (Lior, 2026-12-26)

1. **Joint angle units:** **Degrees** (`jointsDeg` in `MotionSketchV1`, with `handL`/`handR` in `0..1`, plus both `jointsDeg` and `joints` radians accepted on MCP `add_actor_mark` / `update_mark`).
2. **>180° flips/spins:** Keep existing shortest-arc `lerpAngle` in `evaluate.ts` and author `> 180°` flips/rolls with intermediate keyframes `≤ 120°` apart (no `continuousRoot` flag).
3. **Timing / Gate:** **Implemented (2026-12-26)** right after committing `2591f33` (custom cast, project-bundled cast, glowing FX).
