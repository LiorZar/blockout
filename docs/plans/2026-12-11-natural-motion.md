# Natural motion for drama · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Whenever Lior asks for a drama scene, Blockout stages it from the screenplay, storyboard and voices so that every person reads as a living, natural person, and the clip the video model copies looks natural.

**Architecture:** The plan adds three things.
- **Living bodies:** holds that keep moving, a body build for the bots, a glide check, and walks, turns, sits and rises that step.
- **An acting track:** a new optional field next to each performer's marks, evaluated closed-form in t, for posture, gestures, head beats, looks and touch. Each layer is shaped by an emotion preset.
- **A Drama Director:** a pure engine module. It turns a drama script into one continuous performance and writes it into each storyboard shot's take, shifted to that shot's start.

A repo skill, `stage-drama`, writes the drama script from the screenplay, storyboard and voices. It drives the director over MCP, checks the result with the new pure motion check, and lays the cameras with the existing shot words and camera moves.

**Tech Stack:** TypeScript (Blockout fork: Electron, React, three.js, zustand), Vitest, Playwright `_electron`, the Mixamo library (local only), the Colab L4 VM (`project: "blockout"`).

**Spec:** `docs/plans/2026-12-11-natural-motion-design.md`, approved by Lior on 2026-12-11. Executors read it alongside this plan.

## Global Constraints

- Code style is upstream's in every file: 2-space indent, single quotes, no semicolons. This overrides Lior's global TS style for this repo.
- `src/engine/` is pure: no DOM, three.js or Electron imports. Every engine change gets unit tests in `tests/unit/`.
- Determinism: on `state(t)`, no unseeded `Math.random()`, no `Date.now()`, and no state carried from frame to frame. Seeds are stored in the document.
- Every document mutation goes through `store.mutate(label, fn)` or a store action.
- Old documents parse and evaluate unchanged. Every new behaviour comes from new optional fields (`MarkClip.live`, `EntityTrack.acting`, `Entity.holds`, `Scene.dramas`, the bot `build` param) that only the director, or a user setting them, writes. The one exception is the glide warning.
- No Mixamo file, and nothing sampled from one, enters git or `tests/`. Fixtures are hand-built (`tests/unit/mocap-fixture.ts`, `tests/unit/mocap-clip-fixture.ts`), and tests that need the real library use `describe.skipIf(!HAS_LIBRARY)`.
- Every fork change is logged in `MODIFICATIONS.md`, with a `// Modified in this fork (2026): …` header line on each upstream file touched and a `// Fork addition (2026): …` line on new files. `LICENSE` and `NOTICE` stay intact.
- **No commits.** Lior commits. Each task ends by staging its files (`git add`) and listing them. Nothing is pushed.
- **No other lanes.** Lior judges the work himself. Never `send_to_session` the results anywhere.
- Builds, the full test suite, smoke and renders run on the Colab L4 VM (`mcp__colab__vm_*`, `project: "blockout"`, named commands `verify` / `test` / `smoke` / `e2e`). Single focused test files may run locally (`npx vitest run <file>`, a few seconds).
- Definition of done for the whole plan: `npm run typecheck && npm run lint && npm test` green and `npm run smoke` green, on the VM.
- Goal metrics (spec, Goals). The check in Task 13 enforces them:
  - stillness: no one still more than **0.5 s**;
  - look: after a **0.4 s** lag, each listener is on the speaker within **20°** for at least **70 %** of each line;
  - jumps: pelvis at most **3 cm** and hands at most **8 cm** a frame, outside gestures that are fast by design;
  - feet: a planted foot slides at most **3 cm** per contact;
  - touch: a touching hand is within **2 cm** of its target;
  - walks: **1.1–1.5 m/s**, taking at least **0.5 s** to start and to stop;
  - glide: a body that travels more than **5 cm** is stepping.
- Speed: a 3-person, 12 s performance solves in under **1 s**; a 3-minute, 40-shot scene in under **10 s**.

## Review Focus

1. **A look target behind the listener**, for example a speaker walking past. The head must not whip through 180°; it holds at the clamp (±70°) until the director's body turn catches up. Pinned in Task 7.
2. **Two people touching each other at the same time**, such as a hug or holding hands. The evaluation must not loop or depend on order, so targets are read off base poses. Pinned in Task 9.
3. **A line placed while its speaker is still walking.** The director moves the walk earlier or warns, and never silently starts the line mid-walk. Pinned in Task 12.
4. **A cut in the middle of a crossfade, a walk or a gesture.** Both shots' takes give the same pose at the cut time. Pinned in Task 12.
5. **A drama script naming a person, seat or line that doesn't exist**, or a typo in a verb. The parser returns an error naming the beat and the word, and nothing is mutated. Pinned in Task 11.

---

## File map

| File | New / changed | Responsibility |
|---|---|---|
| `src/engine/types.ts` | changed | `MarkClip.live`, `EntityTrack.acting`, `Entity.holds`, `Scene.dramas`, `ClipState.act`, and the acting and drama types |
| `src/engine/schema.ts` | changed | Validation and round-trip of the new optional fields |
| `src/engine/mocap/clip-marks.ts` | changed | Living holds in `clipStateAt` |
| `src/engine/mocap/registry.ts`, `fk.ts`, `surface.ts` | changed | The bot `build` (dims widths, proxies) |
| `src/renderer/mocap/body.ts` | changed | Bot skin inflated by `build` |
| `src/engine/drama/glide.ts` | new | Glide warnings |
| `src/engine/drama/blocking.ts` | new | Marks for walk, stop, turn, sit, rise and living hold |
| `src/engine/drama/emotions.ts` | new | The 12 presets, the tag lexicon, line phrases and stresses |
| `src/engine/drama/acting.ts` | new | `actingAt`: an acting track at t gives an `ActState` (posture, beats, look, gesture, reach) |
| `src/engine/drama/apply.ts` | new | The evaluator hook: acting onto entity states (bots through `ClipState.act`, others through joints) |
| `src/engine/mocap/act-pose.ts` | new | `actPose`: an `ActState` applied to a bot's `MocapPose` (spine, neck, head, masked gesture, reach) |
| `src/engine/mocap/reach.ts` | new | Two-bone arm IK on a `MocapPose` |
| `src/engine/drama/holds.ts` | new | Hold spans: a prop rides the hand inside a span |
| `src/engine/drama/script.ts` | new | Drama-script JSON validation and the beat grammar parser |
| `src/engine/drama/solve.ts` | new | Director solve: one performance, then a take per shot, plus a report |
| `src/engine/drama/solve-memo.ts` | new | Remembered solves, keyed by inputs |
| `src/engine/drama/check.ts` | new | The goal metrics for a shot |
| `src/engine/evaluate.ts` | changed | Hooks for `applyActing`, `applyDramaHolds` and `glides()` |
| `src/renderer/store.ts` | changed | `stageDrama` / `updateDrama` / `deleteDrama` |
| `src/renderer/control/handler.ts`, `mcp/tools.json` | changed | MCP tools `stage_drama`, `update_drama`, `get_drama`, `delete_drama`, `list_drama_verbs`, `check_motion` |
| `src/renderer/panels/DramaDirector.tsx`, `Library.tsx` | new / changed | The Drama Director panel in the Choreographer |
| `src/renderer/export/exporter.ts`, `panels/Timeline.tsx` | changed | List glide warnings |
| `tests/fixtures/drama/dialogue-test.json` | new | The original 3-person test scene script |
| `.claude/skills/stage-drama/` | new | The skill, the drama-script reference, the ebook adapter |
| `scripts/drama-from-ebook.mjs` | new | Deterministic ebook reader: lines, prose, shots and voice durations, giving a draft script |
| `AGENTS.md`, `MODIFICATIONS.md`, `BACKLOG.md` | changed | Docs |

## Shared types (defined in Task 2 and Task 6, used everywhere)

```ts
// src/engine/types.ts
export interface MarkClip { /* existing */ live?: boolean }
export interface EntityTrack { entityId: string; marks: ActorMark[]; acting?: ActingTrack }
export interface Entity { /* existing */ holds?: HoldSpan[] }
export interface HoldSpan { by: string; hand: 'L' | 'R'; from: number; to: number }          // take seconds
export type EmotionId = 'neutral' | 'calm' | 'tender' | 'happy' | 'excited' | 'weary' | 'sad' | 'anxious' | 'surprised' | 'frustrated' | 'angry' | 'defiant'
export type ActMask = 'upper' | 'arms' | 'head'
export type ReachPoint = 'shoulderL' | 'shoulderR' | 'handL' | 'handR' | 'back' | 'grip'
export interface ActingTrack {
  seed: number
  posture?: { from: number; to: number; emotion: EmotionId; weight: number }[]
  gestures?: { id: string; at: number; from: number; to: number; weight: number; mask: ActMask; mirror?: boolean }[]
  beats?: { t: number; kind: 'nod' | 'shake' | 'tilt' | 'emphasis' | 'breath' | 'sigh'; count: number; speed: 'quick' | 'normal' | 'slow'; size: number }[]
  looks?: { from: number; to: number; target: { entityId: string } | { point: V3 }; lag: number; style?: 'hold' | 'avert' | 'dart' }[]
  reaches?: { from: number; to: number; hand: 'L' | 'R'; target: { entityId: string; point: ReachPoint }; in: number; out: number }[]
}
/** Euler offsets (rad, x pitch / y yaw / z roll) the acting adds at time t. */
export interface ActState {
  spine: V3; neck: V3; head: V3; shoulders: { L: number; R: number }
  gesture?: { id: string; t: number; mirror?: boolean; w: number; mask: ActMask }
  reach?: Partial<Record<'L' | 'R', { target: V3; w: number }>>            // entity-local target
}
export interface ClipState { /* existing */ act?: ActState }
export interface Scene { /* existing */ dramas?: DramaDoc[] }
```

`DramaDoc` and `DramaScript` are defined in Task 11.

---

## Phase 0 · Clips

### Task 1: Fetch the Mixamo drama clips (stop for Lior's yes on the list)

**Files:**
- Modify (local only, not in git): `%APPDATA%\blockout\mixamo\manifest.json`, `clips/*.fbx`
- Create: `.maestro/natural-motion/clips-list.md` (the list Lior sees)
- Test: `tests/unit/mocap-library.test.ts` (existing; must stay green)

**Interfaces:**
- Produces clip keys, in group `drama`, used by later tasks. A key the search can't resolve is dropped, and every later task falls back to the existing clip named in brackets:
  - idles: `idleWeight` (idle), `idleListen` (idle), `idleNervous` (idle), `idleSad` (idle), `idleFemale` (idle);
  - talking: `talk2` (talk), `talkSit` (sitChair plus talk upper), `sitListen` (sitChair), `sitIdle2` (sitChair);
  - head and gestures: `nodYes` (procedural), `shakeNo` (procedural), `shrug` (none), `acknowledge` (none);
  - turns and walks: `turn90L` (turnLeft), `turn90R` (turnRight), `turn180` (turnLeft), `walkStart` (walk), `walkStop` (walk);
  - touch and props: `reachShoulder` (IK only), `pickUpSmall` (pickUp), `putDownSmall` (pickUp), `drink` (IK only);
  - chairs: `sitToStand2` (sitToStand), `standToSit2` (standToSit).

- [ ] **Step 1:** Ask Lior to open mixamo.com signed in, in his Chrome. In that tab, resolve each key above with the site's own search (`mixamo.com/api/v1/products?query=…`). Write `.maestro/natural-motion/clips-list.md` with key, Mixamo name, id and the fallback.
- [ ] **Step 2: STOP.** Show the list on the canvas: names, count and the total in MB. Wait for Lior's yes. Download nothing before it.
- [ ] **Step 3:** Export each clip with the site's export calls (the method in Phase 0 of `docs/plans/2026-10-20-mocap-bots.md`): Y Bot, FBX, 30 fps, without skin; `inPlace` only for loops that travel. Fetch the links with curl into `%APPDATA%\blockout\mixamo\clips\`. Add manifest entries with `group: "drama"`, `loop`, `inPlace`, `fps: 30`, `character: "Y Bot"`, `mixamoId` and `bytes`.
- [ ] **Step 4: Verify:** run `npx vitest run tests/unit/mocap-library.test.ts tests/unit/mocap-clips-real.test.ts`. Expected: PASS. Then run `git status --short` and expect no file under `mixamo` listed.

## Phase 1 · Living bodies

### Task 2: Living holds and desync

**Files:**
- Modify: `src/engine/types.ts` (`MarkClip.live`), `src/engine/mocap/clip-marks.ts` (`clipStateAt`), `src/engine/schema.ts` (validation)
- Create: `src/engine/drama/blocking.ts` (only `livePhase` in this task)
- Test: `tests/unit/drama-living.test.ts`

**Interfaces:**
- Produces: `MarkClip.live?: boolean`. At a mark with `clip.live`, the clip time at t is `clip.at + (t − mark.time)`. This holds while holding at that mark, before the first mark when it is the first, and after the last mark when it is the last.
- Produces: `livePhase(seed: number, entityId: string, duration: number): number`, in [0, duration), from a mulberry32 seeded by `seed` xor `hash(entityId)`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/drama-living.test.ts`. Use a fixture bot and a synthetic looping clip `breathe` (2 s) from `syntheticClip`.
  - `living hold runs the clip clock`: marks `{time:0, hold:5, clip:{id:'breathe', at:0.3, live:true}}` and `{time:6, clip:{id:'breathe', at:6.3, live:true}}`. `ev.evaluate(2.4).entities[0].clip.t` equals `2.7` to 1e-9. At `t=-1` (before the first mark) it equals `-0.7`, which the loop wraps.
  - `a plain held clip mark still freezes`: the same marks without `live` give `clip.t === 0.3` at t = 2.4.
  - `desync`: `livePhase(7, 'char-a', 2)` is not equal to `livePhase(7, 'char-b', 2)`, both are in [0, 2), and the same inputs give the same value.
  - `old documents are untouched`: an existing fixture scene evaluated before and after gives byte-equal `JSON.stringify` of the states at 50 times.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-living.test.ts`. Expected: FAIL (no `live`, no `livePhase`).
- [ ] **Step 3: Implement.** In `clipStateAt`, where `p.atMark?.clip` returns `ref(...)` and `p.atMark.clip.live` is set, return `{ ...ref(c), t: c.at + (t − p.atMark.time) }`. Add `live` to `ref()`. Add `livePhase` to `src/engine/drama/blocking.ts` with the file header comment. In `schema.ts`, accept `live` as a boolean.
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS. Then run `npx vitest run tests/unit/mocap-clip-marks.test.ts tests/unit/mocap-clips.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage:** `git add src/engine/types.ts src/engine/mocap/clip-marks.ts src/engine/schema.ts src/engine/drama/blocking.ts tests/unit/drama-living.test.ts`.

### Task 3: Glide warnings

**Files:**
- Create: `src/engine/drama/glide.ts`
- Modify: `src/engine/evaluate.ts` (`ShotEvaluator.glides()`), `src/renderer/export/exporter.ts:223`, `src/renderer/panels/Timeline.tsx:315`
- Test: `tests/unit/drama-glide.test.ts`

**Interfaces:**
- Produces: `interface GlideWarning { entityId: string; entityName: string; from: number; to: number; metres: number; message: string }`.
- Produces: `glideWarnings(ev: ShotEvaluator, scene: Scene, step = 1 / 24): GlideWarning[]`, and `ShotEvaluator.glides(): GlideWarning[]`, worked out once per evaluator.
- A glide is a run of frames where a bot's root moves more than 5 cm in all, while its clip state is a non-locomotion clip at `w ≥ 0.5` with no `step` window. Locomotion means the gait loops `walk`, `walkFemale`, `jog`, `run`, `sprint`, `crouchWalk`, `crawl`, `sneak`, `drunkWalk`, `walkStart` and `walkStop`.
- Message: `"<name> glides <m> m at <from>–<to> s: give the walk a walk gait, not a clip"`.

- [ ] **Step 1: Write the failing tests.**
  - `flags the S04b pattern`: a bot with marks stand(idle) at 0, walk(idle clip) at 2.1 s, 1.7 m away. There is one warning with `metres` between 1.6 and 1.8 and `from < 0.5`.
  - `a real walk is not a glide`: the same marks without the clip on the walk mark give `[]`.
  - `footwork steps are not a glide`: a posed turn of 40° between two idle clip marks gives `[]`.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-glide.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `glideWarnings` and `ShotEvaluator.glides()`. In `exporter.ts` and the `Timeline.tsx` warning list, append each glide's `message`, keeping the existing speed warnings as they are.
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage** the four files and the test.

### Task 4: Bot build (Roland)

**Files:**
- Modify: `src/engine/mocap/registry.ts` (`mocapDims`), `src/engine/mocap/fk.ts` / `surface.ts` (proxy scaling), `src/renderer/mocap/body.ts` (`buildMocapPerson`: skin inflate)
- Test: `tests/unit/mocap-build.test.ts`, plus a render check in `tests/unit/mocap-render.test.ts`

**Interfaces:**
- Produces: the `params.build` number, clamped to 0.8–1.3, on `person.mocapMale` / `person.mocapFemale`.
- `mocapDims` multiplies `bodyW`, `shoulderX` and `hipX` by `build`. `MocapDims` gains `w: number` (the build, default 1). Lengths and `k` stay as they are.
- Proxies widen by `w` across each limb's or torso's axis, not along it: the floor support points' lateral offsets, the limb capsules' radii and the torso loft's widths.
- The skin moves each vertex along its normal by `(w − 1) × r_b`, where `r_b` is the radius of its dominant bone's capsule. This happens once, on the template clone.

- [ ] **Step 1: Write the failing tests.**
  - `build 1 and no build are bit-identical`: `personDims` and `poseEffectors` on 5 poses are deep-equal, and the floor proxy's `bodyLowY` is equal.
  - `build 1.3 widens, keeps height`: `bodyW` is ×1.3, `H` is unchanged, and the floor `bodyLowY` on a stand is within 2 mm of build 1.
  - `inflated skin grows the girth`: on the fixture skin, the chest's horizontal extent at build 1.3 divided by build 1 is between 1.2 and 1.35, and the lowest vertex of the standing pose is within 5 mm.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/mocap-build.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the dims, the proxies and the skin inflate. Update the comment at `registry.ts:93` ("build doesn't apply").
- [ ] **Step 4: Verify passing:** run `npx vitest run tests/unit/mocap-build.test.ts tests/unit/floor.test.ts tests/unit/skeleton.test.ts tests/unit/mocap-body.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage** the changed files and tests.

### Task 5: Drama blocking primitives

**Files:**
- Modify: `src/engine/drama/blocking.ts`
- Test: `tests/unit/drama-blocking.test.ts`

**Interfaces:**
- Consumes: `livePhase` (Task 2); `motionRun` (`src/engine/mocap/library-clips.ts:255`) for `'sit-down'` / `'stand-up'` and the turn clips; the existing footwork, which steps posed clip legs that turn.
- Produces, in `blocking.ts`, each returning `{ marks: ActorMark[]; end: number }` with `posedMove` / `lockFacing` set as their legs need:
  - `holdLive(at: { pos: V3; heading: number }, t0: number, t1: number, idle: string, phase: number, seat?: number)`: two `live` clip marks;
  - `walkTo(from: V3, to: V3, t0: number, o: { tempo: number })`: pace `clamp(1.3 × tempo, 1.1, 1.5)` m/s. With `T = d / (pace × (1 − e))`, the ease `e = min(0.45, 0.6 / T)` on both ends (`easeOut` / `easeIn`). The travel mark has gait `walk` and no clip;
  - `turnTo(at: V3, from: number, to: number, t0: number, o: { tempo: number; idle: string; phase: number })`: |Δ| ≤ 60° gives two posed live idle marks over `(0.4 + 0.5 × |Δ| / π) / tempo` s; |Δ| > 60° gives a `motionRun` of `turn90L` / `turn90R` / `turn180` (fallback `turnLeft` / `turnRight`) and then a live idle mark;
  - `sitOn(seat: SeatSpot, t0: number, body: Body)` and `riseFrom(seat: SeatSpot, t0: number, body: Body)`: `motionRun('sit-down' | 'stand-up', …, seats)`, ending on a `live` `sitChair` / idle mark.
- All headings use the convention 0 = −Z, counter-clockwise positive.

- [ ] **Step 1: Write the failing tests.** Evaluate each through `ShotEvaluator` on a fixture bot at 24 fps.
  - `walk paces drama`: a 3 m `walkTo` has peak speed in [1.1, 1.5]; time from 0 to 90 % of peak is ≥ 0.5 s, and so is the stop; `glides()` is `[]`.
  - `small turn steps`: a 45° `turnTo` has heading continuous (no frame step over 6°) and `clip.step` set during the turn.
  - `large turn plays a turn clip`: a 150° turn has `clip.id` in `['turn180', 'turnLeft', 'turnRight']` during the turn.
  - `rise has no hips pop`: on `riseFrom` over a 0.48 m seat, the pelvis y changes by at most 3 cm per frame and ends standing.
  - `holds breathe`: on `holdLive` over 4 s, `clip.t` changes every frame.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-blocking.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the four primitives.
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

## Phase 2 · Acting layers

### Task 6: Acting track, posture, head beats, and the evaluator hook

**Files:**
- Modify: `src/engine/types.ts` (the shared types above), `src/engine/schema.ts`, `src/engine/evaluate.ts` (call `applyActing` after `applyHolds` at lines 336 and 345), `src/engine/mocap/clip.ts` (`mocapClipPose` ends with `actPose` when `st.act`)
- Create: `src/engine/drama/acting.ts`, `src/engine/drama/apply.ts`, `src/engine/mocap/act-pose.ts`
- Test: `tests/unit/drama-acting.test.ts`

**Interfaces:**
- Produces: `actingAt(track: ActingTrack, t: number, ctx: ActingCtx): ActState | undefined`, where `ActingCtx = { self: EntityState; dims: PersonDims; base: Map<string, { state: EntityState; dims: PersonDims }> }`. `base` holds the states before acting.
- Produces: `applyActing(scene: Scene, take: BlockingTake, states: EntityState[], t: number): void`.
  - A bot with a clip gets `st.clip = { ...st.clip, act }`.
  - Any other body gets its `st.joints` added through `actJoints(act)`: spine into `torsoX`/`torsoY`/`torsoZ`, neck plus head into `headX`/`headY`/`headZ`, shoulders into `shoulderLZ`/`shoulderRZ`.
- Produces: `actPose(m: MocapDims, pose: MocapPose, act: ActState): MocapPose`, applied as local rotation multipliers:
  - spine split 50/50 over `Spine1` and `Spine2`;
  - `Neck`, `Head`;
  - shoulders on `LeftShoulder` / `RightShoulder`;
  - then rechained (`chain(m, G, hips, XG)`). The legs and hips are untouched.
- Posture: `postureAt(track, t)` blends the spans' preset offsets (from Task 10's `EMOTIONS[e].posture`; until Task 10, a stub map with `neutral` only) over 0.5 s at span edges, times `weight`.
- Head beats: `beatAt(beat, t)` gives `{ x, y, z }`:
  - a nod is a pitch oscillation of `count` cycles, with period quick 0.28 s, normal 0.4 s or slow 0.6 s;
  - amplitude is `size × 0.18` rad;
  - an anticipation of 15 % of the amplitude, the other way, comes 0.1 s before, and the motion settles with a damped tail of 0.25 s;
  - a shake is the same in yaw;
  - a tilt is a roll held for one period;
  - an emphasis is a single nod at `size × 0.12`;
  - a breath is a spine pitch of −0.05 rad plus shoulders +0.04 over 0.8 s; a sigh reverses it.

- [ ] **Step 1: Write the failing tests.**
  - `no acting, no change`: a take without `acting` evaluates byte-equal to before, as in Task 2's check.
  - `two quick nods`: a beat `{ t: 1, kind: 'nod', count: 2, speed: 'quick', size: 1 }`. Head pitch has exactly 2 maxima over 0.1 rad between 1.0 and 1.7 s, and is within 0.01 rad of 0 by t = 2.0.
  - `posture changes, feet stay`: posture `sad` at weight 1 against `neutral`. Head world y drops at least 3 cm, and both feet's world positions move at most 1 mm.
  - `procedural body gets joints`: a mannequin with a nod gets `joints.headX` nonzero at the nod's peak.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-acting.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types, `actingAt` (posture and beats only), `applyActing`, `actJoints`, `actPose` (spine, neck, head, shoulders), the evaluator hook and the `mocapClipPose` hook. In `schema.ts`, validate `acting` (arrays of the shapes above; drop malformed entries with an issue).
- [ ] **Step 4: Verify passing:** run the same command, plus `npx vitest run tests/unit/mocap-clips.test.ts tests/unit/schema.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 7: Look layer

**Files:**
- Modify: `src/engine/drama/acting.ts`
- Test: `tests/unit/drama-look.test.ts`

**Interfaces:**
- Produces: `lookAt(ctx: ActingCtx, target: V3, w: number): { spine: V3; neck: V3; head: V3 }`.
  - The yaw and pitch from the head toward `target` in the body frame are clamped to ±70° yaw and ±35° pitch.
  - They are spread 20 % on the spine, 30 % on the neck and 50 % on the head.
- An entity target is that person's head, from `poseEffectors` on its base state.
- Span blending: at a span's `from + lag`, the look blends from the previous look's angles to the new one over 0.3 s (smoothstep). With `style: 'dart'` it is 0.2 s. A span ending with no next span blends back to 0 over 0.4 s.
- Glance-aways during a span longer than 3 s: seeded by `track.seed` and the span index, every 3–6 s. Each one is 0.6–1.0 s at 25–40° yaw away from the target's side; with `style: 'avert'` the offset is 20° down instead.

- [ ] **Step 1: Write the failing tests.**
  - `listener finds the speaker`: two bots 1.5 m apart, B with a look span on A from 0 to 4 with `lag: 0.4`. From 0.8 to 4.0, B's head-forward yaw error to A's head is under 20° for at least 70 % of frames, the gaze-break windows included.
  - `clamp`: a target directly behind gives head yaw at most 70° and a spread spine + neck + head total of at most 70°. The yaw never steps more than 8° in a frame.
  - `deterministic`: two evaluations at 200 random times give identical states.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-look.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 8: Gesture layer (masked clip on the upper body)

**Files:**
- Modify: `src/engine/drama/acting.ts` (gesture spans), `src/engine/mocap/act-pose.ts` (masked blend)
- Test: `tests/unit/drama-gesture.test.ts`

**Interfaces:**
- Gesture span at t: `w = weight × fade`, where the fade is a 0.3 s smoothstep at each end. Clip time is `at + (t − from)`. The result is `ActState.gesture`.
- Masks, by the bones they touch:
  - `upper`: `Spine1`, `Spine2`, `Neck`, `Head` and both arms from the shoulder down, fingers included;
  - `arms`: shoulder down only;
  - `head`: `Neck` and `Head`.
- Blend: for each mask bone, `local = slerp(baseLocal, gestureLocal, w)`, with `gestureLocal` from `clipPose(m, clipSample(gestureClip, t, mirror))`. Then the posture, look and beat rotations multiply on top, and the result is rechained.

- [ ] **Step 1: Write the failing tests.** Use a synthetic `wave` clip that raises the right arm.
  - `upper mask moves the arm, not the legs`: on a `sitChair` base, the right hand rises at least 20 cm at `w = 1`, and the feet and hips move at most 1 mm.
  - `fades`: hand height is continuous; no frame-to-frame jump over 8 cm at 24 fps with `weight: 1`.
  - `head mask`: only the neck and head locals differ from the base.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-gesture.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 9: Touch: reach and hold spans

**Files:**
- Create: `src/engine/mocap/reach.ts`, `src/engine/drama/holds.ts`
- Modify: `src/engine/drama/acting.ts` (reach spans), `src/engine/mocap/act-pose.ts` (apply reach last), `src/engine/drama/apply.ts` (procedural bodies use `solveArmIK`), `src/engine/evaluate.ts` (call `applyDramaHolds` after `applyActing`), `src/engine/types.ts` (`Entity.holds`), `src/engine/schema.ts`
- Test: `tests/unit/drama-touch.test.ts`

**Interfaces:**
- Produces: `reachArm(m: MocapDims, pose: MocapPose, side: 'L' | 'R', target: V3, w: number): MocapPose`.
  - Closed-form two-bone IK on `LeftArm`/`LeftForeArm` (or the right side), keeping the hand's local rotation.
  - The elbow's pole points down and out.
  - The palm point (`m.rig.palm[side]`) lands on `target`, blended by `w`.
  - A target out of reach straightens toward it and reports the shortfall.
- Produces: `reachPoint(state: EntityState, dims: PersonDims, point: ReachPoint): V3`, in world space, off the base pose. A shoulder is the surface point 4 cm above the shoulder joint. `back` is the chest frame offset 0.12 m backward. `grip` is the prop's grip (for a prop entity: its position plus 3 cm up).
- Reach span: `w` ramps up over `in` (smoothstep) and down over `out`. The elbow leads by 0.06 s: its blend is ahead of the hand's.
- Produces: `applyDramaHolds(entities: Entity[], states: EntityState[], t: number): void`. Inside a `holds` span, the prop's state is the holder's palm point plus the prop's grip offset, with its rotation following the hand. Outside, the prop's own marks place it.

- [ ] **Step 1: Write the failing tests.**
  - `hand on a seated shoulder`: A stands 0.35 m behind seated B, with a reach to `B.shoulderR` from 1 to 4 (`in` 0.5, `out` 0.5). From 1.5 to 3.5, palm-to-target is under 2 cm on every frame.
  - `follows a moving target`: B sways (`sitChair` live). The palm error is still under 2 cm.
  - `mutual touch has no loop`: A reaches B's hand and B reaches A's hand at the same time. Both are under 2 cm, and the result is the same with the entity order swapped.
  - `cup rides the hand`: a cup with `holds: [{ by: A, hand: 'R', from: 1, to: 3 }]` is within 1 cm of A's right palm at t = 2. At t = 4 it is at its own mark.
  - `out of reach is reported`: a target 1.5 m away gives a shortfall over 0, and the arm stays continuous.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-touch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command, plus `npx vitest run tests/unit/weapons.test.ts tests/unit/mocap-fights-weapons.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

## Phase 3 · Emotions

### Task 10: Emotion presets, tags, phrases and stresses

**Files:**
- Create: `src/engine/drama/emotions.ts`
- Modify: `src/engine/drama/acting.ts` (posture uses `EMOTIONS`)
- Test: `tests/unit/drama-emotions.test.ts`

**Interfaces:**
- Produces: `EMOTIONS: Record<EmotionId, EmotionPreset>`. The type is `EmotionPreset = { posture: { spine: V3; neck: V3; head: V3; shoulders: number }; tempo: number; gestureRate: number; gestureWeight: [number, number]; idle: { stand: string[]; sit: string[] }; gaze: { style: 'hold' | 'avert' | 'dart'; glanceEvery: [number, number] }; distance: number; reactions: ('nod' | 'shake' | 'tilt' | 'sigh' | 'flinch' | 'lookAway')[] }`. Values:
  - tempo: neutral 1, angry 1.25, sad 0.8;
  - `gestureRate` and `gestureWeight` are for natural size, with weights between 0.4 and 0.6 (Lior's ruling);
  - idle lists name Task 1's keys first and the fallbacks last;
  - distance: angry −0.2 m, sad +0.2 m, tender −0.3 m.
- Produces: `tagEmotion(tag: string): EmotionId | 'breath' | 'sigh' | null`. The lexicon:
  - weary/tired → weary; defiant → defiant; firm → defiant;
  - calm/knowing/gentle → calm; quietly → calm; surprised/shocked → surprised;
  - frustrated/annoyed → frustrated; angry/furious → angry; sad/hurt → sad;
  - anxious/nervous → anxious; happy/delighted → happy; excited → excited; tender/loving → tender;
  - inhales → breath; sighs → sigh; anything else → null.
  - A tag with commas takes its first recognized word.
- Produces: `lineShape(text: string, start: number, end: number): { emotions: { t: number; emotion: EmotionId }[]; breaths: { t: number; kind: 'breath' | 'sigh' }[]; phrases: { from: number; to: number }[]; stresses: number[] }`. Character-count timing runs over the text with its tags removed. Phrases split at `, . … ? ! —`. A stress is a word of 2 or more letters all in capitals.

- [ ] **Step 1: Write the failing tests.**
  - `scene tags map`: `tagEmotion('quietly, weary') === 'calm'` (first recognized word); `tagEmotion('defiant') === 'defiant'`; `tagEmotion('calm, knowing') === 'calm'`; `tagEmotion('inhales') === 'breath'`.
  - `mid-line switch`: `lineShape('[surprised] You too? What? [frustrated] How do you KNOW this?', 0, 3.2)` gives emotions `[{t:0,'surprised'},{t≈1.0±0.3,'frustrated'}]` and one stress near 2.6 ± 0.4.
  - `phrases`: `lineShape("Father, I'm leaving tomorrow... and I'm going to FIND her.", 0, 5.92)` has 3 phrases and 1 stress.
  - `presets complete`: every `EmotionId` has a preset, and every tempo is within [0.8, 1.25].
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-emotions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

## Phase 4 · The Drama Director

### Task 11: Drama documents and the beat parser

**Files:**
- Create: `src/engine/drama/script.ts`
- Modify: `src/engine/types.ts` (`Scene.dramas`, `DramaDoc`), `src/engine/schema.ts` (migration: `dramas` absent stays absent)
- Test: `tests/unit/drama-script.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface DramaCast { who: string; entityId?: string; assetId: string; build?: number; height?: number; start: { x: number; z: number; heading: number }; posture: 'stand' | 'sit'; seat?: string }
  export interface DramaLine { id: string; who: string; to?: string; text: string; start: number; end: number; emotion?: { t: number; emotion: EmotionId }[] }
  export interface DramaShot { id: string; start: number; duration: number; size?: string; angle?: string; movement?: string; subjects?: string[]; action?: string }
  export interface DramaScript { name: string; seed: number; cast: DramaCast[]; lines: DramaLine[]; beats: string; shots: DramaShot[] }
  export interface DramaDoc extends DramaScript { id: string; shotIds: Record<string, string> }   // DramaShot.id -> Blockout shot id
  export type DramaVerb = 'walk to' | 'stop' | 'turn to' | 'face' | 'sit' | 'rise' | 'stand beside' | 'hand on shoulder' | 'take' | 'sip' | 'eat' | 'put down' | 'nod' | 'shake head' | 'shrug' | 'point at' | 'look at' | 'look away' | 'listen' | 'react' | 'say'
  export interface DramaBeat { who: string; verb: DramaVerb; object?: string; side?: 'left' | 'right'; touching?: boolean; count?: number; forS?: number; anchor: { at: number } | { after: string } | { on: string } | { with: string } | null; speed?: 'quick' | 'slow'; whileWalking?: boolean; emotion?: EmotionId; line: number }
  export function parseBeats(text: string, script: DramaScript, spots: string[]): { beats: DramaBeat[]; errors: { line: number; message: string }[] }
  export function validateScript(raw: unknown): { script: DramaScript | null; errors: string[] }
  export const DRAMA_VERBS: { verb: DramaVerb; grammar: string; example: string }[]
  ```
- Grammar (spec §5), one beat per line, `#` for comments. `<who>` is a cast `who`. `<line>` is a line id. `<spot>` is a seat or prop label, a cast `who`, `door`, or `x, z`. `nod ×2` also accepts `x2` and `twice`. Errors read `line N: unknown person "Agtha" (cast: Agatha, Roland, Anwn)`.

- [ ] **Step 1: Write the failing tests.**
  - `parses Lior's beats`: `Agatha walk to Roland\nAgatha stop\nAgatha say L1 to Roland\nAgatha hand on Anwn's shoulder after L5\nRoland rise from chair at 1.2\nAgatha stand beside Anwn left not touching\nAgatha nod x2 quick`. This gives 7 beats with the right verbs, anchors, `count: 2`, `speed: 'quick'` and `touching: false`.
  - `typo is an error, not a guess`: `Agtha nod` gives errors `[{ line: 1, message: /unknown person "Agtha"/ }]` and `beats: []` for that line.
  - `unknown line id`: `Roland look at Agatha on L99` gives an error naming `L99`.
  - `schema round trip`: a scene with `dramas` survives `serialize` and `parseProject` deep-equal. A scene without it has no `dramas` key.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-script.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command, plus `npx vitest run tests/unit/schema.test.ts`. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 12: The director's solve

**Files:**
- Create: `src/engine/drama/solve.ts`, `src/engine/drama/solve-memo.ts`
- Test: `tests/unit/drama-solve.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 5 and 6–11.
- Produces:
  ```ts
  export interface DramaReport { warnings: { beat?: number; line?: string; message: string }[]; did: string[] }
  export interface DramaSolution { tracks: Map<string, { marks: ActorMark[]; acting: ActingTrack }>; holds: Map<string, HoldSpan[]>; shotTakes: Map<string, BlockingTake>; spawn: DramaCast[]; report: DramaReport }
  export interface DramaSolveOpts { acting?: boolean; living?: boolean }   // both default true; false only for Task 19's "before" render
  export function solveDrama(doc: DramaDoc, scene: Scene, fps: number, opts?: DramaSolveOpts): DramaSolution
  export function sliceTake(tracks: DramaSolution['tracks'], start: number, duration: number, id: string): BlockingTake
  ```
- The solve, in performance seconds (0 = the scene's start):
  1. Each cast member starts at `start` in `posture`, holding live (`holdLive`), with the idle from their current emotion preset and `livePhase(seed, who)`. A hold longer than a seeded 6–12 s is split into idle segments, each picking the next idle from the preset's list, with 0.5 s crossfading posed legs between them. `living: false` writes frozen clip marks; `acting: false` writes no acting tracks.
  2. Beats are applied in anchor order: `at`, `after Ln` (the line's end + 0.3 s), `on Ln` / `with Ln` (the line's start), or none (after the previous beat of the same person).
  3. Movement beats use the blocking primitives. `walk to <who>` stops 0.7 m from them, and `stand beside` stops 0.45 m to the side (0.15 m gap when "not touching", 0.3 m center offset when touching).
  4. A body turn is added whenever a look would pass the 70° clamp for more than 1 s.
  5. Automatic rules:
     - Every line: listeners get a look span on the speaker (`lag` 0.25–0.4 s, seeded), and the speaker on `to` (else the nearest listener).
     - The speaker's gestures go on phrases of 1.5 s or more, picked with probability `gestureRate` (seeded); the clip comes from the preset (`talk`, or `talkSit` when seated); weight is in `gestureWeight`.
     - Stresses become `emphasis` beats.
     - Each listener gets a reaction from their preset on 1 in 3 lines where they are `to`, or at the line's end (seeded).
     - Breath and sigh tags become beats.
  6. The line-while-walking rule: if a `say` falls inside the speaker's walk and the beat lacks `whileWalking`, the walk is moved to end 0.3 s before the line when the previous beat allows it. Otherwise the solve warns `"L1 starts while Agatha walks (3.9–4.7 s)"`.
  7. A `hand on … shoulder` anchored `after Ln` starts at the line's end + 0.3 s. `take` / `sip` / `eat` / `put down` write a reach, a hold span and the prop's rest marks.
  8. Each shot is written by `sliceTake(tracks, shot.start, shot.duration, id)`: marks shifted by −start. It keeps every mark from the last one at or before `start − 2` to the first one at or after `start + duration + 2`. The acting spans are shifted the same way, and spans that end before −2 or start after `duration + 2` are dropped.
- Memo: `dramaSolveKey(doc, scene, fps)` covers the doc, the cast entities' asset and params, the seat props, `mocapVersion()` and `mocapClipVersion()`, plus `knownDramaSolve` / `rememberDramaSolve` (as in `fight/solve-memo.ts`, keeping 16).

- [ ] **Step 1: Write the failing tests.** Use fixture bots and a three-person fixture script with 4 lines and 3 shots.
  - `continuity at cuts`: for each pair of adjacent shots, evaluating shot k at its end and shot k+1 at 0 gives positions, headings, clip id and clip t within 1e-6 for every cast member. This holds even where the cut falls mid-walk and mid-gesture.
  - `line while walking is fixed`: the beats `Agatha walk to Roland at 0\nAgatha say L1` with L1 starting at 2.0 s over a 4 m walk move the walk so its arrival is at most 1.7 s, or produce a warning naming L1. It is never silent.
  - `touch after the line`: `Agatha hand on Anwn's shoulder after L5` puts the reach's `from` at or after L5's end + 0.3.
  - `not touching keeps a gap`: after `stand beside Anwn left not touching`, Agatha's body capsule clears Anwn's by at least 0.1 m.
  - `listeners look`: every line has a look span for every other cast member, targeting the speaker.
  - `deterministic and memoized`: two solves are deep-equal, and the second is served by the memo.
  - `fast`: the fixture solve takes under 300 ms (fixture bots).
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-solve.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 13: The motion check

**Files:**
- Create: `src/engine/drama/check.ts`
- Test: `tests/unit/drama-check.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MotionMetric { id: 'stillness' | 'look' | 'jumps' | 'footSlide' | 'reach' | 'walk' | 'glide'; pass: boolean; worst: number; limit: number; where?: { entityId: string; t: number }; note: string }
  export interface MotionReport { shotId: string; metrics: MotionMetric[]; pass: boolean }
  export function checkMotion(scene: Scene, shot: Shot, lines: { who: string; to?: string; start: number; end: number }[], fps = 24): MotionReport
  ```
- Each metric uses the limits in Global Constraints. Positions come from `poseEffectors` and the clip pose (bots: toe bases as feet, a contact being a toe within 3 cm of the floor). Look uses the head-forward of the pose's head frame. Jumps exclude frames inside gesture spans faster than 1.5 m/s by design.

- [ ] **Step 1: Write the failing tests.**
  - `catches H22's faults`: a fixture shot built like S04b (an idle clip on the walk mark, an idle at 0.25×, no look) fails `glide`, `stillness` and `look`.
  - `passes the director`: Task 12's fixture solve passes every metric on every shot.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-check.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 14: Store actions and MCP tools

**Files:**
- Modify: `src/renderer/store.ts`, `src/renderer/control/handler.ts`, `mcp/tools.json`
- Test: `tests/unit/drama-store.test.ts`; `tests/unit/mcp-catalog.test.ts` (existing; must pass)

**Interfaces:**
- Produces, in the store:
  - `stageDrama(input: { script: DramaScript; opts?: DramaSolveOpts }): { dramaId: string; shots: { id: string; dramaShot: string }[]; report: DramaReport & { metrics: MotionReport[] } }`. The `metrics` are `checkMotion` on each written shot after the mutate. In one `mutate('stage drama', …)` it:
    1. spawns missing cast as mocap bots (`build` / `height` params, labelled, coloured);
    2. creates or reuses one shot per `DramaShot`, named by its id, with duration, 24 fps and a take each;
    3. writes each shot's take from `shotTakes`;
    4. sets `holds` on the props;
    5. appends a `DramaDoc` to `scene.dramas`.
  - `updateDrama(dramaId: string, script: DramaScript)`: re-solves and rewrites that drama's shot takes in one mutate.
  - `deleteDrama(dramaId: string)`: forgets the doc and leaves the marks as they are.
- MCP tools:
  - `stage_drama { script }` → `{ dramaId, shots, report }`;
  - `update_drama { dramaId, script }`;
  - `get_drama { dramaId }` → the script and report (read-only);
  - `delete_drama { dramaId }`;
  - `list_drama_verbs` → `DRAMA_VERBS` (read-only);
  - `check_motion { shotId?, dramaId? }` → `MotionReport[]` (read-only). With `dramaId`, the lines come from the doc; without one, the looks are skipped.
  - Each takes `additionalProperties: false`, and every error names the bad field.
- Off-thread: if `stage_drama` on the real-library test scene (Task 16) runs a main-thread task over 200 ms, route it through the fight worker's pattern as `stageDramaOffThread`. The solve memo is the key, and the worker registry already replays the bots and clips.

- [ ] **Step 1: Write the failing tests.**
  - `stage then undo`: `stageDrama` adds the shots, the dramas and the tracks. One `undo()` restores the document deep-equal.
  - `update rewrites only its shots`: another shot's take is unchanged.
  - `bad script mutates nothing`: a script with an unknown person throws `/unknown person/` and the document is unchanged.
  - `mcp-catalog` stays green with the 6 new tools in `tools.json` and `handler.ts`.
- [ ] **Step 2: Verify failing:** run `npx vitest run tests/unit/drama-store.test.ts tests/unit/mcp-catalog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** run the same command. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 15: The Drama Director panel

**Files:**
- Create: `src/renderer/panels/DramaDirector.tsx`
- Modify: `src/renderer/panels/Library.tsx` (a "Drama" routine in the Choreographer, kept across remounts like the Fight Director)
- Test: `tests/e2e/drama-director.spec.ts`

**Interfaces:**
- Consumes: the store actions from Task 14, `DRAMA_VERBS`, `parseBeats` for live errors, and `checkMotion`.
- The panel shows:
  - the cast list: who, body, build;
  - a lines table: id, who, to, text, start and end;
  - the beat box, with parse errors listed under it by line;
  - Import JSON (a drama script file), Stage / Re-stage, and the report (warnings and per-shot metric pass or fail);
  - a note: "Re-stage rewrites this drama's marks."

- [ ] **Step 1: Write the failing e2e** in `tests/e2e/drama-director.spec.ts`. With `BLOCKOUT_SMOKE_DIR` and `BLOCKOUT_MCP_PORT` free, open Library → Choreographer → Drama, import `tests/fixtures/drama/dialogue-test.json`, click Stage. Expect the shot rail to show the fixture's shot ids and the report to show `pass` for every metric. Type `Agtha nod` in the beat box and expect the error text `unknown person "Agtha"`.
- [ ] **Step 2: Verify failing:** on the VM, run `vm_run` with `command: "npm run build && ./node_modules/.bin/playwright test tests/e2e/drama-director.spec.ts"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify passing:** the same `vm_run`. Expected: PASS.
- [ ] **Step 5: Stage.**

## Phase 5 · Skill, test scene, docs, render

### Task 16: The test scene and the real-library check

**Files:**
- Create: `tests/fixtures/drama/dialogue-test.json`, `tests/unit/drama-motion-real.test.ts`

**Interfaces:**
- The fixture is an original script, not scene 3. A father seated at the head of a table eats. A mother seated beside him drinks tea. Their son enters by the door, walks to the table, stops, then speaks. There are 6 tagged lines. The beats are:
  - a hand on the mother's shoulder after the son's second line;
  - the father rising from his chair to step toward the son;
  - the son turning to face his father;
  - the son standing beside his mother, not touching;
  - two quick nods;
  - a sip of tea and a bite of bread.
  The set uses only existing library assets (a table, chairs, a cup, bread, a door kit). It has 5 shots in 24 s.
- `drama-motion-real.test.ts`, skipped without the library, stages the fixture through `solveDrama` on both bots and asserts `checkMotion(...).pass === true` for every shot, with each metric's `worst` printed.

- [ ] **Step 1: Write the fixture and the test.**
- [ ] **Step 2:** Run `npx vitest run tests/unit/drama-motion-real.test.ts`, locally (real library). Expected before tuning: some metrics fail. Record the failures.
- [ ] **Step 3: Tune** the preset values and the blocking constants inside the spec's ranges until every metric passes. Do not loosen a limit.
- [ ] **Step 4: Verify:** run the same command. Expected: PASS, with every shot's `pass: true`.
- [ ] **Step 5: Stage.**

### Task 17: The `stage-drama` skill and the ebook adapter

**Files:**
- Create: `.claude/skills/stage-drama/SKILL.md`, `.claude/skills/stage-drama/drama-script.md` (the JSON format and the beat grammar), `.claude/skills/stage-drama/ebook-adapter.md`, `scripts/drama-from-ebook.mjs`
- Test: a dry run of `node scripts/drama-from-ebook.mjs`

**Interfaces:**
- `scripts/drama-from-ebook.mjs <ebookRoot> <sceneId> [--placement <json>] [--audio <dir>] > draft.json` is deterministic. It reads `TLP/storyboard/scenes/<sceneId>.json` and gives a `DramaScript` draft:
  - cast from the speakers and shot characters;
  - `lines` from `scene.text` `kind: 'line'`, with the text and tags kept;
  - `shots` from `scene.breakdown.shots` (size, angle, movement, action);
  - `beats` empty, and the prose as `# prose:` comments in order;
  - line times from `--placement` if given. Otherwise Lior's tight-cut rule: 0.3 s before a shot's first word, 0.5 s after its last, 1.5 s for a silent shot, each line as long as its mp3 (ffprobe), with the storyboard durations only as a guide.
- `SKILL.md` steps, as spec §7 lists them:
  1. Run the adapter.
  2. Write the beats and the emotion overrides from the prose and the storyboard actions.
  3. Show the script on the canvas: cast, beats and emotions on one screen.
  4. `stage_drama`.
  5. Lay the cameras per shot: `frame_shot` from size, angle and subjects; `apply_camera_move` from `movement` when it isn't `static`.
  6. `check_motion`; fix and re-stage until it passes or only explained warnings are left.
  7. Export on the Colab VM.
  It also says:
  - never send results to other lanes;
  - ask before any paid generation;
  - the input files are read-only.

- [ ] **Step 1: Write the adapter and the skill files.**
- [ ] **Step 2: Verify the dry run** (read-only on the ebook): `node scripts/drama-from-ebook.mjs D:/Git/ebook scene-5 --placement D:/Git/ebook/.maestro/work/scene-shots-blockout/voice-placement.json > %TEMP%/scene5-draft.json`. Expected: 28 lines, 40 shots, cast `agatha` / `king-roland` / `queen-anwn`, and `validateScript` returns no errors. Write nothing under `D:/Git/ebook`, and delete the temp file afterwards.
- [ ] **Step 3: Stage** the skill and the script.

### Task 18: Docs

**Files:**
- Modify: `AGENTS.md` (a "Drama Director and acting layers" subsystem paragraph, and the MCP table rows), `MODIFICATIONS.md` (one entry per touched file, as is the fork's practice), `BACKLOG.md`.
  - Mark DONE: "Mocap crouch is a derived pose" (only if Task 1 fetched a crouch idle with hands down; otherwise leave it).
  - Add follow-ups: AI text-to-motion for verbs without clips; drama layers on fights; the skill made global (Lior's call).

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Verify:** `npx vitest run tests/unit/mcp-catalog.test.ts`. Expected: PASS (the AGENTS table doesn't drive it, but the tool names must match `tools.json`).
- [ ] **Step 3: Stage.**

### Task 19: Full gate and render on Colab, then show Lior

**Files:** none new. The outputs go to `.maestro/natural-motion/render/` (git-ignored).

- [ ] **Step 1:** `vm_list` (project `blockout`, this orchestrator). Open an `l4` if none is open, `vm_sync` (run its line from `D:\Git\Blockout`), then `vm_run` `verify`, `test` and `smoke`, each watched in the background. Expected: typecheck, lint, all unit tests and smoke green. Fix and re-sync on any failure.
- [ ] **Step 2:** Run on the VM a Playwright script that stages `tests/fixtures/drama/dialogue-test.json` twice in the built app.
  - **Before:** the director with acting off and frozen holds (the solve option `{ acting: false, living: false }`, test-only), which stands in for today's authoring.
  - **After:** the full director.
  Export every shot with the `minimax-h3-max` profile at 1080p, clean pass, and double-export one shot for the byte-determinism check. Expected: the double export is byte-equal.
- [ ] **Step 3:** Pull the MP4s and stills to `.maestro/natural-motion/render/`: `colab ssh --force -s <vm> -- "true"` first, then a tar stream. Build a side-by-side (ffmpeg `hstack`, labelled "before | after") and a metrics table from `check_motion` for both.
- [ ] **Step 4: STOP.** Put the side-by-side, the H22 clip for reference, and the before / after metrics on the canvas. Tell Lior in two lines. Ask once whether to close the VM (`vm_close`). Leave the Blockout app open.

---

## Self-review notes

- **Spec coverage:**
  - §1 living bodies: Tasks 2, 3 and 4 (with desync and idle change in Tasks 2 and 12).
  - §2 feet: Task 5.
  - §3 acting layers: Tasks 6–9.
  - §4 emotions: Task 10.
  - §5 director: Tasks 11, 12, 14 and 15.
  - §6 check: Task 13.
  - §7 skill: Task 17.
  - §8 clips: Task 1.
  - Verification: Tasks 16 and 19.
  - Docs: Task 18.
- **Idle changes during long holds** (spec §1, every 6–12 s, seeded) are part of Task 12's solve, step 1: the live hold is split into idle segments with crossfading posed legs.
- **The procedural bodies' layers** (spec §3) are Task 6's `actJoints` and Task 9's `solveArmIK` path.
