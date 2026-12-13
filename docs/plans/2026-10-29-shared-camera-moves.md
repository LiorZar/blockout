# Shared camera moves — Blockout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Blockout uses the same 42 camera-move ids and names as Ebook Studio. `apply_camera_move` accepts every one of them, the missing basic moves get presets, and the exported prompt names the move.

**Architecture:**
- A byte-identical copy of Ebook's `camera-moves.json` lives in `src/engine/`, with a pure loader beside it.
- Each `CameraMovePreset` gains `move`, the shared id it is or is a variant of. Presets that *are* a shared move take its id, and their old ids stay as aliases.
- The shot camera remembers the last applied `move`, and `cameraLines()` names it first.

**Tech Stack:** TypeScript (engine pure), Vitest (`tests/unit/`), React renderer, MCP `mcp/tools.json`.

**Spec:** `D:\Git\ebook\docs\plans\2026-10-29-shared-camera-moves-design.md`. The table there is the source; the JSON is a copy of `D:\Git\ebook\desktop\src\shared\camera\camera-moves.json`.

## Global Constraints

- Follow `AGENTS.md`:
  - `src/engine/` stays pure: no DOM, three or Electron.
  - Everything is deterministic: no `Math.random` or `Date.now`.
  - Store changes go through `store.mutate`.
  - Record fork changes in `MODIFICATIONS.md`.
- Match this repo's style (2 spaces, single quotes, no semicolons), not Ebook's.
- Never edit `camera-moves.json` here. Change it in Ebook, then copy it over. Ebook's contract test compares the two files byte for byte (CRLF normalized).
- Old preset ids keep working as aliases: `slow-push-in`, `vertigo-dolly-zoom`, `orbit-180`, `orbit-90-left`, `orbit-90-right`, `crane-up-reveal`, `crane-down-intro`, `snap-zoom-punch`, `crash-zoom-out`, `flyover`, `drone-rise-pullback`, `drone-orbit-high`, `top-down-descend`, `push-in-dutch-roll`, `lead-the-subject`, `follow-behind`, `slow-tilt-reveal`.
- Definition of done: `npm run typecheck && npm run lint && npm test` green. Also `npm run smoke` when engine/export changed.
- Do not commit: stage the files and leave the commit to Lior.

## Review Focus

1. **An MCP client or Clara sending an old preset id** (`slow-push-in`) gets the same marks as before, and the shot's `move` is `dolly-in` (Task 2).
2. **A `prompt` move** (`macro-zoom`) on a shot with existing marks keeps those marks, records the move and returns a note saying the video model makes it from the prompt. It never fails silently (Task 4).
3. **Hand-editing after a preset:** `add_camera_mark`, `delete_marks` and `clear_camera_marks` clear `move`, so the prompt never names a move the path no longer makes. Retiming with `update_mark` keeps it (Task 4).
4. **An old project file without `camera.move`** loads unchanged, and its prompt is unchanged (Task 4).
5. **New presets on a moving vehicle** (`truck-left` on a car) ride the subject the same way existing presets do through `subjectAt(t)` and `reach()`, and stay ≥ 0.2 m above ground (Task 3).

---

### Task 1: The shared table in the engine

**Files:**
- Create: `src/engine/camera-moves.json`, copied byte for byte from Ebook.
- Create: `src/engine/camera-move-names.ts`
- Test: `tests/unit/camera-move-names.test.ts`

**Interfaces:**
- Produces:
  - `type SharedMoveId = string`
  - `interface SharedMove { id: string; name: string; category: string; blockout: 'preset' | 'rig' | 'prompt'; prompt: string; speedable: boolean }`
  - `SHARED_MOVES: readonly SharedMove[]`, `SHARED_MOVE_CATEGORIES: readonly { id: string; name: string }[]`
  - `sharedMove(id: string): SharedMove | undefined`
  - `sharedMoveSentence(id: string): string`, with `{speed} ` removed. Blockout has no speed field.

- [ ] **Step 1: Write the failing test.** `SHARED_MOVES` has 42 entries; `sharedMove('dolly-in')?.name === 'Dolly in'`; `sharedMoveSentence('dolly-in')` contains no `{speed}` and no double space; `sharedMove('slow-push-in')` is undefined.
- [ ] **Step 2: Run it to see it fail.** Run `npx vitest run tests/unit/camera-move-names.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the loader.** `resolveJsonModule` is already on.
- [ ] **Step 4: Run the test.** Same command. Expected: PASS.
- [ ] **Step 5: Stage the files.**

### Task 2: Presets take the shared ids and names

**Files:**
- Modify: `src/engine/camera-moves.ts`:
  - L62 `CameraMoveCategory`: replace it with the shared category ids.
  - L71 `CameraMovePreset`: add `move: string`.
  - Every preset's `id`, `name`, `category` and `move`.
  - L1472 registry: add `PRESET_ALIASES` and `findPreset(id)`.
- Modify: `src/renderer/camera-move.ts`, `src/renderer/viewport/SceneManager.ts:1814`, `src/renderer/control/handler.ts:996`: resolve through `findPreset`.
- Modify: `mcp/tools.json:1228-1260`: the descriptions and examples use the shared ids, and `list_camera_moves` returns `move` and `blockout`.
- Modify: `src/renderer/panels/Inspector.tsx`: the move menu groups by the shared categories and shows the shared names.
- Test: `tests/unit/camera-moves.test.ts`, `tests/unit/camera-clear-moves.test.ts` (rename the ids they use).

**Interfaces:**
- Consumes: `SHARED_MOVES`, `sharedMove` (Task 1).
- Produces:
  - `findPreset(id: string): CameraMovePreset | undefined`, which tries the preset id, then the alias, then the shared id's default preset.
  - `PRESET_ALIASES: Readonly<Record<string, string>>`.

Renames (old → shared id; name and category from the table):
- `slow-push-in` → `dolly-in`
- `vertigo-dolly-zoom` → `dolly-zoom`
- `orbit-180` → `orbit`
- `orbit-90-left` → `arc-left`
- `orbit-90-right` → `arc-right`
- `crane-up-reveal` → `crane-up`
- `crane-down-intro` → `crane-down`
- `snap-zoom-punch` → `snap-zoom`
- `crash-zoom-out` → `snap-zoom-out`
- `flyover` → `drone-flyover`
- `drone-rise-pullback` → `drone-reveal`
- `drone-orbit-high` → `drone-orbit`
- `top-down-descend` → `top-down`
- `push-in-dutch-roll` → `dutch-roll`
- `lead-the-subject` → `lead`
- `follow-behind` → `follow`
- `slow-tilt-reveal` → `tilt-up`
- `crash-in`, `orbit-360`, `pedestal-up`, `whip-pan`, `side-track-left` and `side-track-right` keep their ids.

Variants keep their ids and set `move`:
- `pull-back-reveal` → `dolly-out`
- `creep-in-low` → `dolly-in`
- `arc-and-push`, `orbit-45-low`, `orbit-45-high` → `arc-left` or `arc-right`, by the sign of their sweep
- `boom-over`, `spiral-out-ascend` → `crane-up`
- `spiral-in-descend` → `crane-down`
- `pedestal-up-slow` → `pedestal-up`
- `overhead-track-follow` → `top-down`
- `drone-strafe-reveal` → `drone-reveal`
- `lead-follow-front`, `low-lead-tilt-up` → `lead`
- `side-dolly-past` → `side-track-right`
- `static-pan-across` → `pan-right`
- `dutch-orbit` → `dutch-roll`

- [ ] **Step 1: Write the failing tests.**
  - Every preset's `move` is a `SHARED_MOVES` id.
  - Every shared move with `blockout: 'preset'` resolves through `findPreset(id)` to a preset whose `id === move`. The ones Task 3 adds are listed as `it.todo` until then.
  - `findPreset('slow-push-in')?.id === 'dolly-in'`.
  - The marks generated by `findPreset('slow-push-in')` deep-equal the marks the old `slowPushIn` made on the same context. Snapshot one context before renaming.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -- camera-moves`. Expected: FAIL.
- [ ] **Step 3: Implement the renames, `move`, `PRESET_ALIASES`, `findPreset` and the callers. Update the descriptions in tools.json.**
- [ ] **Step 4: Run the gate.** Run `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5: Stage the files. Add a MODIFICATIONS.md line.**

### Task 3: Presets for the missing moves

**Files:**
- Modify: `src/engine/camera-moves.ts`: new presets, registered in table order inside their category.
- Test: `tests/unit/camera-moves.test.ts`

Each new preset is pure, generated with `times()` and `build()` like the existing ones, and uses `reach()` for vehicle scaling. "Track" means `track: true`.

| id | path | track |
|---|---|---|
| `static` | one mark at the current camera, held for the whole shot | no |
| `pan-left` / `pan-right` | camera fixed; pan ±40° across the shot, starting aimed at the subject | no |
| `tilt-down` | camera fixed; tilt from the subject's eyes to its feet | no |
| `dolly-out` | straight back along the camera→subject line from the current distance to 2.5× it, height unchanged (no rise, unlike `pull-back-reveal`) | yes |
| `truck-left` / `truck-right` | slide 4 m sideways, perpendicular to the camera's start heading, heading unchanged; the subject is not followed | no |
| `pedestal-down` | straight down 1.2 m (never below 0.2 m), tilt held level | yes |
| `zoom-in` / `zoom-out` | camera fixed; focal length eased 35→85 mm / 85→35 mm over the whole shot | no |
| `fpv-dive` | start 15 m up and 15 m back; dive along a curve to 1 m above and 2 m in front of the subject; roll ±0.25 rad banking; focal 16 mm | yes |
| `pov-walk` | eye height 1.6 m, start 6 m in front of the subject, walk to 1.5 m; vertical bob 0.03 m at 2 Hz and roll sway 0.01 rad, both deterministic sines; focal 24 mm | yes |

- [ ] **Step 1: Write the failing tests, one per preset.**
  - The start and end positions or angles match the table to 1e-6.
  - Every mark has y ≥ 0.2.
  - Two runs give identical output.
  - `truck-left` on a moving-vehicle context keeps its 4 m slide relative to its start and doesn't follow.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -- camera-moves`. Expected: FAIL.
- [ ] **Step 3: Implement the presets. Turn Task 2's `it.todo`s into real tests.**
- [ ] **Step 4: Run the gate, plus `npm run smoke` (engine changed).** Expected: PASS.
- [ ] **Step 5: Stage the files.**

### Task 4: The camera remembers its move and the prompt names it

**Files:**
- Modify: `src/engine/types.ts` (the shot camera, beside `rig` / `mountEntityId`): `move?: string`.
- Modify: `src/renderer/viewport/SceneManager.ts:1814` (`applyCameraMove`) and the `add_camera_mark`, `delete_marks` and `clear_camera_marks` handlers in `src/renderer/control/handler.ts`.
- Modify: `src/engine/prompt-scene.ts:772` (`cameraLines`).
- Modify: `mcp/tools.json`: `apply_camera_move` description.
- Test: `tests/unit/prompt-scene.test.ts`, `tests/unit/camera-clear-store.test.ts`.

**Interfaces:**
- Consumes: `findPreset`, `sharedMove`, `sharedMoveSentence`.
- Produces:
  - `shot.camera.move?: string`, the shared id. Set by `apply_camera_move` in one `store.mutate` with the marks. Cleared by `add_camera_mark`, `delete_marks` and `clear_camera_marks`, but not by `update_mark`.
  - `apply_camera_move` handles `blockout: 'rig'` (`handheld`) by setting the rig to `handheld` with intensity 0.5 and keeping the marks.
  - It handles `blockout: 'prompt'` like this:
    - `rack-focus` sets `focusDistance` on the first and last marks, subject → 3× the subject distance.
    - `focus-reveal` sets 0.3 m → the subject distance.
    - `macro-zoom`, `cosmic-zoom`, `reveal-from-behind` and `fly-through` set only `move`.
    - Each returns the note `<Name> is made by the video model from the prompt; Blockout records it but stages no path.`

- [ ] **Step 1: Write the failing tests.**
  - After applying `dolly-in`, `cameraLines` starts with `Camera move: Dolly in. The camera dollies forward toward the subject on a smooth track; the subject and the background stay in place.` The measured-motion words follow as before.
  - After `add_camera_mark`, the line has no `Camera move:`.
  - A project with no `move` gives exactly the old line (compare against the current output for a fixture).
  - `macro-zoom` keeps the existing marks and returns the note.
  - `handheld` sets the rig.
- [ ] **Step 2: Run them to see them fail.** Run `npm test -- prompt-scene camera-clear-store`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate, plus `npm run smoke`.** Expected: PASS.
- [ ] **Step 5: Stage the files. Add a MODIFICATIONS.md line.**

## Phase 2 (separate plan, not now)

- `reveal-from-behind`: add a grey foreground wall between the camera and the subject, then slide past it.
- `fly-through`: add a grey window frame on the path and push through its opening.
- Each becomes `blockout: 'preset'`, which bumps the table to version 2. Change it in Ebook first, then copy it here.
- Depth-of-field rendering for the focus moves.
