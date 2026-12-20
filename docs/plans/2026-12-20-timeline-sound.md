# Sound on the Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Lior plays a shot he hears its sound clips (voices, effects, music), in sync with the picture, and drama voices play at their lines with nothing placed by hand.

**Architecture:** The engine only carries data (`Shot.sounds`, `DramaLine.audio`) and derives what a shot plays (`shotSounds`, pure). A renderer `SoundPlayer` (Web Audio) schedules clips from the playhead, and while it plays, the SceneManager tick takes the playhead from it. Files are copied into `<project>/sounds/`, the same way reference videos go into `refs/`.

**Tech Stack:** TypeScript, React, Electron 43 (main/preload IPC), Web Audio API, Vitest (node env), Playwright e2e, MCP catalog `mcp/tools.json`.

**Spec:** `docs/plans/2026-12-19-timeline-sound-design.md`. Read it first. This plan argues from it.

## Global Constraints

- Upstream Blockout style: 2-space indent, single quotes, no semicolons. Fork comments read `// Fork (sound): …`. New files start with `// Fork addition (2026): …; see MODIFICATIONS.md.`.
- `src/engine` stays PURE and deterministic: no audio APIs, no files, no clocks. Sound never changes an exported frame, a check result or a take.
- Every doc change goes through `store.mutate` as one undo step.
- Stored paths are project-relative (`sounds/<name>`). On load, a `sounds[].path` or `lines[].audio` that `normalizeProjectRelativePath` rejects is dropped. It never drops the shot or the drama.
- Exports stay silent (non-goal v1).
- Heavy runs go on Colab (CLAUDE.md "Colab workflow"): typecheck, lint, the full vitest suite and Playwright run on an L4 seat (`vm_open` tier `l4`, project `blockout`, your own orchestrator name), kept open across re-runs. Only single small test files run on this PC.
- Commit each task on its own once its checks pass: explicit paths (`git commit -- <paths>`), never `git add -A`, never push. Message ends with the `Co-Authored-By` line from your session's attribution reminder.

## Review Focus

1. **A decode that finishes after the shot or project changed.** Nothing from the old shot may start. Test: Task 3 `ignores a decode that lands after the shot changed`.
2. **A missing or broken file.** Its bar shows broken, and every other clip still plays. Tests: Task 3 `plays the others when one file fails to decode` and Task 5 e2e `a missing file`.
3. **A suspended `AudioContext`** (play from MCP before any click). There's no error, and the picture keeps its own `dt` clock. Test: Task 4 `position is undefined while the context is suspended`.
4. **A clip that starts before the shot, or runs past its end, and the loop.** A negative `start` starts mid-file at 0, and at the loop everything restarts from 0. Tests: Task 3 schedule cases and `restarts at the loop`.
5. **Exports and checks don't change.** The same shot renders the same frame with and without sounds. Test: Task 6 e2e `sounds never change a rendered frame`.

---

### Task 1: Sound data, voice placement and loading

**Files:**
- Modify: `src/engine/types.ts` (`Shot` at ~407, `DramaLine` at ~519)
- Create: `src/engine/sound.ts`
- Modify: `src/engine/schema.ts` (per-shot sanitising, next to `sanitizeDramas` at ~273; also drafts)
- Modify: `src/engine/drama/script.ts` (`validateScript` lines loop ~246: accept `audio`; `sanitizeDramas` ~294: strip bad `audio` before validating)
- Test: `tests/unit/sound.test.ts`

**Interfaces:**
- Produces:
  - `SoundClip { id: string; path: string; start: number; offset?: number; gain?: number; label?: string }`, exported from `types.ts`, exactly as in the spec.
  - `Shot.sounds?: SoundClip[]`.
  - `DramaLine.audio?: string`.
  - `PlayedSound extends SoundClip { kind: 'placed' | 'voice'; lineId?: string; dramaId?: string }`.
  - `shotSounds(scene: Scene, shot: Shot): PlayedSound[]` in `src/engine/sound.ts`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/sound.test.ts`. Build a scene with one drama (`dramas[0].shotIds = { S1: shot.id }`), a take with `performanceStart: 10`, a shot of `duration: 4`, and lines with `audio`.
  - `places a voice at its line, in shot seconds`: line `{ id: 'L1', start: 11.5, end: 12.5, audio: 'sounds/l1.mp3' }` → `shotSounds` contains `{ id: 'voice:<dramaId>:L1', kind: 'voice', path: 'sounds/l1.mp3', start: 1.5, lineId: 'L1' }`.
  - `keeps a voice that overlaps either edge`: lines at `[9, 10.5]` → `start: -1`, and at `[13.5, 15]` → `start: 3.5`. Both are present.
  - `leaves out voices outside the window and lines without audio`: `[5, 6]`, `[14, 15]` and a line with no `audio` are absent.
  - `a shot with no drama plays only its own clips`: `shot.sounds = [{ id: 'a', path: 'sounds/a.wav', start: 0.5 }]` → `[{ ...that, kind: 'placed' }]`.
  - `a draft plays its main shot's voices`: a draft with `draftOf: shot.id`, in `scene.drafts`, gets the same voice clips.
  - `loading drops a bad path, never the shot or the drama`: through the schema's project load, `sounds[].path` `'C:/x.mp3'` and `'../x.mp3'`, and `lines[].audio` `'/abs.mp3'`, are removed. The shot, the other clips and the drama remain. `validateScript` accepts `audio: 'sounds/x.mp3'` and reports `lines[0].audio: a string` for `audio: 5`.

- [ ] **Step 2: Run them to see them fail.** `./node_modules/.bin/vitest run tests/unit/sound.test.ts` → FAIL (`shotSounds` not exported).

- [ ] **Step 3: Implement.**
  - Add the types.
  - Write `shotSounds`. The drama is the one whose `shotIds` values include `shot.draftOf ?? shot.id`. The window comes from the take with `scene.blocking` id `shot.blockingTakeId` and its `performanceStart` (no `performanceStart`: no voices). Overlap is `line.end > ps && line.start < ps + duration`.
  - In the schema load, for each shot and draft: keep only `sounds` entries with a string `id`, a path `normalizeProjectRelativePath` accepts, and a finite `start`. Drop non-finite `offset`, and drop `gain` outside 0..2.
  - In `sanitizeDramas`, delete a line's `audio` that the normaliser rejects, then validate.

- [ ] **Step 4: Run.** `./node_modules/.bin/vitest run tests/unit/sound.test.ts tests/unit/schema.test.ts` → PASS.

- [ ] **Step 5: Commit** these paths: `src/engine/types.ts src/engine/sound.ts src/engine/schema.ts src/engine/drama/script.ts tests/unit/sound.test.ts`.

### Task 2: Importing sound files

**Files:**
- Create: `src/main/sound-import.ts`
- Modify: `src/main/index.ts` (register the IPC next to `project:importReference` at ~227)
- Modify: `src/preload/index.ts` (~34 type and ~117 bridge)
- Test: `tests/unit/sound-import.test.ts`

**Interfaces:**
- Produces:
  - `importSoundFile(folder: string, sourcePath: string): Promise<{ relativePath: string; name: string }>` in `sound-import.ts`.
  - IPC `project:importSound`.
  - Preload `window.blockout.importSound(folder, sourcePath)`.
  - Preload `window.blockout.pathForFile(file: File): string`, which wraps Electron's `webUtils.getPathForFile`.
  - `SOUND_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac']`, exported from `sound-import.ts` for the picker and the drop filter.

- [ ] **Step 1: Write the failing tests.** Each test makes a temp project dir with `mkdtemp` and removes it in `afterEach`.
  - `copies into sounds/ under a sanitised, unique name`: `relativePath` matches `/^sounds\/[a-z0-9]+-hit\.wav$/` and the bytes are equal.
  - `reuses the copy of a file it already has`: importing the same file twice returns the same `relativePath`, and `sounds/` holds one file.
  - `returns a file already in the project as it is`: a source at `<folder>/sounds/x.mp3` returns `sounds/x.mp3` without copying it.
  - `refuses a file that isn't sound`: `.txt` throws `/not a sound file/`.
- [ ] **Step 2: Run** `./node_modules/.bin/vitest run tests/unit/sound-import.test.ts` → FAIL.
- [ ] **Step 3: Implement** with the same naming as `importReference` (`sanitizeName`, a base-36 time prefix). To reuse a copy, look in `sounds/` for a file with the same sanitised base name and the same size and bytes.
- [ ] **Step 4: Run** the same file → PASS.
- [ ] **Step 5: Commit** these paths: `src/main/sound-import.ts src/main/index.ts src/preload/index.ts tests/unit/sound-import.test.ts`.

### Task 3: The sound player

**Files:**
- Create: `src/renderer/sound/schedule.ts` (pure)
- Create: `src/renderer/sound/player.ts`
- Modify: `src/renderer/store.ts` (`muted: boolean`, `setMuted(muted: boolean): void`; UI state, not in the doc)
- Modify: `src/renderer/App.tsx` (create the player once and dispose it on unmount; resume the context on the first play press, which goes through `setPlaying(true)`)
- Test: `tests/unit/sound-player.test.ts`

**Interfaces:**
- Consumes: `shotSounds`, `PlayedSound` (Task 1). `window.blockout.readProjectFile`.
- Produces:
  - `scheduleFrom(clips: PlayedSound[], playhead: number, lengths: Map<string, number>, shotDuration: number): { id: string; delay: number; offset: number; duration: number }[]` in `schedule.ts`. `delay` is seconds from now, `offset` is seconds into the file, and `duration` is how long it sounds before the shot ends. The file position is `clip.offset ?? 0`. A clip that has ended, or one that starts at or after `shotDuration`, is left out.
  - `class SoundPlayer { constructor(deps: { context: () => AudioContextLike; read: (path: string) => Promise<ArrayBuffer> }); sync(state: { shotKey: string; clips: PlayedSound[]; playing: boolean; time: number; duration: number; muted: boolean }): void; position(): number | undefined; dispose(): void; broken(): Set<string> }`.
  - `AudioContextLike` is the slice of `AudioContext` it uses (`currentTime`, `state`, `outputLatency`, `resume`, `decodeAudioData`, `createBufferSource`, `createGain`, `destination`), so the tests can fake it.
  - `getSoundPlayer(): SoundPlayer | undefined`, the module singleton App creates.

- [ ] **Step 1: Write the failing tests.** Use a fake context with a settable `currentTime` that records `start(when, offset, duration)` and `stop()`.
  - `scheduleFrom`:
    - A clip at `start: 2` with the playhead at 0.5 gives `delay 1.5, offset 0`.
    - A clip at `start: -1` with the playhead at 0 gives `delay 0, offset 1`.
    - A clip at `start: 0, offset: 3` with the playhead at 1 gives `offset 4`.
    - A clip that ended before the playhead is absent.
    - `duration` is cut to the shot end: a 10 s file at `start: 1` with `shotDuration: 4` and the playhead at 0 gives `duration 3`.
  - `starts every clip from the playhead on play`: on `sync({ playing: true, time: 0.5, … })`, each source's `start` is called with `when = currentTime + delay` and the `offset` from `scheduleFrom`.
  - `stops everything on pause`: every source's `stop` is called.
  - `restarts on a seek, not on the frame-by-frame advance`: `time` that follows the context clock within 0.1 s schedules nothing new. A jump of 1 s stops all sources and schedules again.
  - `restarts at the loop`: `time` going from 3.9 back to 0 restarts from 0.
  - `mutes through the master gain`: `muted: true` sets the master gain to 0 and starts or stops nothing.
  - `plays the others when one file fails to decode`: a rejected `decodeAudioData` for one path still starts the others, and `broken()` holds that path.
  - `ignores a decode that lands after the shot changed`: a decode that resolves after `sync` moved to another `shotKey` starts nothing.
- [ ] **Step 2: Run** `./node_modules/.bin/vitest run tests/unit/sound-player.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - The player calls `deps.context()` only on the first `sync` with `playing: true`, never at startup. The e2e stub (Task 6) relies on this.
  - `sync` compares with the last state. Playing, a new `shotKey`, or a jump of more than 0.1 s from `position()` means stop all and schedule. Paused means stop all.
  - Decode each path once (cache keyed by `folder + path`, dropped when the project folder changes).
  - Each clip goes through its own `GainNode` (`gain ?? 1`) into one master gain.
  - App subscribes to the store and calls `sync` with `shotKey = sceneId + ':' + shotId`, `clips = shotSounds(scene, shot)`, and the shot's `duration`.
- [ ] **Step 4: Run** the same file → PASS.
- [ ] **Step 5: Commit** these paths: `src/renderer/sound/schedule.ts src/renderer/sound/player.ts src/renderer/store.ts src/renderer/App.tsx tests/unit/sound-player.test.ts`.

### Task 4: The picture follows the sound's clock

**Files:**
- Modify: `src/renderer/sound/player.ts` (`position()`)
- Modify: `src/renderer/viewport/SceneManager.ts:2330-2334`
- Test: `tests/unit/sound-player.test.ts` (add cases)

**Interfaces:**
- Consumes: `getSoundPlayer()` (Task 3).
- Produces: `SoundPlayer.position()`. While playing a shot with at least one clip and the context `running`, it returns `(time at play) + (currentTime − context time at play) − outputLatency`, wrapped at the shot duration. Otherwise it returns `undefined`.

- [ ] **Step 1: Write the failing tests.**
  - `position follows the context clock, behind by the output latency`: with `outputLatency: 0.02`, play at time 1, then advance `currentTime` 0.5 → `position()` is `1.48` (±1e-9).
  - `position wraps at the shot end`: `duration 4`, play at 3.8, advance 0.5 → `≈ 0.28` with latency 0.02.
  - `position is undefined while the context is suspended`: with `state: 'suspended'` → `undefined`.
  - `position is undefined with no clips or paused`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** In the tick, `const heard = s.playing && this.shot ? getSoundPlayer()?.position() : undefined`. When `heard` is defined, use it in place of `s.time + dt`. Keep the existing loop rule. Nothing else in the tick changes.
- [ ] **Step 4: Run** `./node_modules/.bin/vitest run tests/unit/sound-player.test.ts` → PASS.
- [ ] **Step 5: Commit** these paths: `src/renderer/sound/player.ts src/renderer/viewport/SceneManager.ts tests/unit/sound-player.test.ts`.

### Task 5: Sound lane in the Timeline, and store actions

**Files:**
- Modify: `src/renderer/store.ts`. Add the actions. Draft clone (~1595) and promote (~1631) copy `sounds` with `structuredClone`, as `referenceVideo` is copied.
- Create: `src/renderer/panels/SoundLane.tsx`
- Modify: `src/renderer/panels/Timeline.tsx` (mount the lane under the entity lanes; a "+ Sound" button and a mute toggle in the transport next to ▶ at ~271; drop files onto the timeline)
- Modify: the stylesheet the Timeline uses (lane and bar classes)
- Test: `tests/unit/sound-store.test.ts`

**Interfaces:**
- Consumes: `importSound`, `pathForFile`, `SOUND_EXTENSIONS` (Task 2). `shotSounds` (Task 1). `getSoundPlayer().broken()` (Task 3).
- Produces these store actions, each one `mutate` step. Labels: `'add sound'`, `'move sound'`, `'edit sound'`, `'remove sound'`.
  - `addSound(input: { shotId: string; path: string; start: number; label?: string; gain?: number; offset?: number }): SoundClip`, which gives the clip id `newId('sound')`.
  - `updateSound(shotId: string, id: string, patch: Partial<Pick<SoundClip, 'start' | 'gain' | 'offset' | 'label'>>): void`.
  - `removeSound(shotId: string, id: string): void`.
  - Each throws `/no sound "<id>"/` for an unknown id, and `/a voice/` for a `voice:` id.

- [ ] **Step 1: Write the failing tests** with the `useStore.setState({ doc, … })` setup from `tests/unit/drama-store.test.ts`.
  - `adds, moves, edits and removes a clip, one undo step each`: after each action, `undo()` restores the doc exactly (`toEqual` the structured clone taken before it).
  - `refuses to move a voice`: `updateSound(shotId, 'voice:d:L1', { start: 1 })` throws `/a voice/`.
  - `a draft keeps its clips, and promoting it carries them`: make a draft, add a clip to it, promote it → the main shot's `sounds` equals the draft's.
  - `clamps gain to 0..2`.
- [ ] **Step 2: Run** `./node_modules/.bin/vitest run tests/unit/sound-store.test.ts` → FAIL.
- [ ] **Step 3: Implement the actions, then the lane.**
  - Each bar spans `start` to `start + file length` (from the player's decoded buffer; until then a 1 s stub), clipped to the shot and labelled with `label ?? file name`.
  - Voice bars use a different shade, are not draggable, and have the tooltip `voice of line <lineId>: move the line in the drama`.
  - Broken bars get a broken style and the tooltip `can't play <path>`.
  - Dragging a placed bar follows the mark-pill pattern already in `Timeline.tsx`: local state while dragging, one `updateSound` on pointer-up.
  - Right-click opens a small menu: Remove, Gain (slider 0..2), Offset (seconds).
  - "+ Sound" opens `pickFile([{ name: 'Sound', extensions: SOUND_EXTENSIONS }])` and adds the file at the playhead.
  - Dropping files adds each sound file at the second under the cursor and ignores other files.
  - The speaker toggle flips `muted`.
- [ ] **Step 4: Run** `./node_modules/.bin/vitest run tests/unit/sound-store.test.ts` → PASS.
- [ ] **Step 5: Commit** these paths: `src/renderer/store.ts src/renderer/panels/SoundLane.tsx src/renderer/panels/Timeline.tsx <stylesheet> tests/unit/sound-store.test.ts`.

### Task 6: MCP tools and the end-to-end test

**Files:**
- Modify: `mcp/tools.json`, `mcp/README.md`
- Modify: `src/renderer/control/handler.ts` (cases next to `set_reference` at ~1449)
- Modify: `tests/unit/mcp-catalog.test.ts` (`it('has the sound tools', …)`, and add `list_sounds` to `READ_ONLY` and `remove_sound` to `DESTRUCTIVE`)
- Create: `tests/e2e/sound.spec.ts`, following `tests/e2e/set-reference.spec.ts` (launch the built app, temp project, MCP bridge calls)

**Interfaces:**
- Consumes: the store actions (Task 5), `importSound` (Task 2), `shotSounds` (Task 1), the player (Task 3).
- Produces these tools, all with `additionalProperties: false`:
  - `add_sound { path: string (absolute or project-relative), start?: number (default the playhead), shotId?: string (default the selected shot), gain?: number, offset?: number, label?: string }`. Returns the clip.
  - `list_sounds { shotId?: string }`. Returns `{ sounds: (PlayedSound & { seconds?: number })[] }`, where `seconds` is the file length when it is decoded.
  - `move_sound { id: string, start: number, shotId?: string }`.
  - `remove_sound { id: string, shotId?: string }`.

- [ ] **Step 1: Write the failing tests.**
  - The catalog test `has the sound tools`.
  - In `sound.spec.ts`, generate a 1 s tone with the bundled ffmpeg (as `set-reference.spec.ts` makes its clip), then:
    - `add_sound` → `list_sounds` shows it `kind: 'placed'` and the file exists under `<project>/sounds/`. `move_sound` → `start` changed. `remove_sound` → gone. Each is undone by one `__blockout.store.getState().undo()`.
    - `play starts the clip at the playhead`: before playing, replace `window.AudioContext` with a stub that records `start(when, offset)`. `setTime(0.5)`, play, and expect a `start` with `offset ≈ 0.5 − clip.start` (±0.05).
    - `a missing file`: add two clips, delete one file from disk, play → the other still starts, and the lane shows one bar with the broken class.
    - `sounds never change a rendered frame`: `renderRawForTest(1, 64, 36)` returns the same bytes before and after `add_sound`.
- [ ] **Step 2: Run** the catalog test locally → FAIL. The e2e spec runs on Colab after the build.
- [ ] **Step 3: Implement** the tools in `tools.json` (titles, descriptions, `list_sounds` `readOnlyHint`, `remove_sound` `destructiveHint`) and the handler cases. A relative `path` must already exist in the project. An absolute one is imported with `importSound`.
- [ ] **Step 4: Run.** Locally: `./node_modules/.bin/vitest run tests/unit/mcp-catalog.test.ts` → PASS. On the L4: `npm run build && ./node_modules/.bin/playwright test tests/e2e/sound.spec.ts` → all pass.
- [ ] **Step 5: Commit** these paths: `mcp/tools.json mcp/README.md src/renderer/control/handler.ts tests/unit/mcp-catalog.test.ts tests/e2e/sound.spec.ts`.

### Task 7: Drama voices: import, audio-only update, ebook adapter

**Files:**
- Create: `src/renderer/sound/drama-audio.ts`
- Modify: `src/renderer/control/handler.ts` (`stage_drama` ~967 and `update_drama` call it first)
- Modify: `src/renderer/panels/DramaDirector.tsx` ("Import JSON…" `onFile` calls it before staging)
- Modify: `src/renderer/drama-store.ts` (`updateDramaIn` at 115: audio-only shortcut)
- Modify: `scripts/drama-from-ebook.mjs` (write `audio` when `<audioDir>/<lineId>.mp3` exists; it already ffprobes those files at ~50–60)
- Modify: `mcp/tools.json` (describe `lines[].audio` in `stage_drama` and `update_drama`), `.claude/skills/stage-drama/drama-script.md` (the `audio` field)
- Test: `tests/unit/drama-audio.test.ts`, `tests/unit/drama-ebook.test.ts` (add a case)

**Interfaces:**
- Consumes: `importSound` (Task 2).
- Produces:
  - `importDramaAudio(script: DramaScript, folder: string, importSound: (folder: string, path: string) => Promise<{ relativePath: string }>): Promise<DramaScript>`. It returns a copy with every absolute `audio` replaced by its project path and project paths left as they are. With no folder it throws `/save the project first/` when any line has `audio`.
  - `audioOnlyChange(old: DramaDoc, next: DramaScript): boolean`. It is true when the two differ only in `lines[].audio`.

- [ ] **Step 1: Write the failing tests.**
  - `imports absolute voice paths and keeps project ones`: a stub `importSound` maps `C:/v/L1.mp3` → `sounds/l1.mp3`. The result has `audio: 'sounds/l1.mp3'` for L1, and L2's `sounds/l2.mp3` is unchanged.
  - `audioOnlyChange` is true when only `audio` is added, changed or removed, and false when any `start`, `end`, `text`, beat or cast field changed.
  - `update_drama with only new voices keeps the takes`: stage a drama in the store, then `updateDrama` with the same script plus `audio` on a line. The scene's `blocking` is `toEqual` to before, the drama's line has `audio`, and it is one undo step labelled `'drama voices'`.
  - ebook: `writes the voice file for each line it finds`: with an audio dir holding `<lineId>.mp3` for one line, that line has `audio` set to the absolute mp3 path and the others have none.
- [ ] **Step 2: Run** `./node_modules/.bin/vitest run tests/unit/drama-audio.test.ts tests/unit/drama-ebook.test.ts` → FAIL.
- [ ] **Step 3: Implement.** In `updateDramaIn`, before `stage(...)`: `if (audioOnlyChange(old, input))`, write only the lines' `audio` in one `mutate('drama voices', …)`, and return the old result shape with `metrics: []`.
- [ ] **Step 4: Run** the same files → PASS.
- [ ] **Step 5: Commit** these paths: `src/renderer/sound/drama-audio.ts src/renderer/control/handler.ts src/renderer/panels/DramaDirector.tsx src/renderer/drama-store.ts scripts/drama-from-ebook.mjs mcp/tools.json .claude/skills/stage-drama/drama-script.md tests/unit/drama-audio.test.ts tests/unit/drama-ebook.test.ts`.

### Task 8: Docs and the full gate

**Files:**
- Modify: `MODIFICATIONS.md` (new section `## 2026-12-20 · Sound on the timeline`, in the style of the sections above it)
- Modify: `AGENTS.md` (one bullet in the repo map; add the sound tools to the MCP list if it lists tools)

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Full gate on the L4.** Run `npm run typecheck`, `npm run lint`, `npx vitest run`, then `npm run build` and `./node_modules/.bin/playwright test`.
  - Expected: typecheck 0, lint 0, and no failures beyond the known ones: contention timeouts that pass when their file runs alone, `drama-touch` #01 at about 5.1 s, and the 4 e2e that fail on HEAD (`curve-handles` knob, `drama-director` 180 s, `interaction` camera gizmo, `navigation` modifier mid-drag).
  - Re-run any other failure alone before you report it.
- [ ] **Step 3: Commit** `MODIFICATIONS.md AGENTS.md`.
- [ ] **Step 4: Report back** to the reviewing session, with the commits, the gate output and anything left undone.
