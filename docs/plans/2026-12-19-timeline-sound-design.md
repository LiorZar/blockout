# Sound on the timeline — design

2026-12-19. Lior: "be able to at least hear voices and maybe some sound effects and background music during the playing of an animation … technically we just need a playable sound file event during the timeline." He handed the how to Claude ("implement it as you see fit"); a new session builds it.

## Intent

When Lior plays a shot in Blockout, he hears it: the drama's recorded voices at the moment each line is spoken, and any sound effects or music he drops on the shot. It is for judging timing while blocking. Pacing, a walk that ends before its line, or a reaction that lands on the right word are easier to judge heard than read off a span.

## Goals

- A shot holds **sound clips**: an existing audio file and the shot second it starts at. Any kind of sound: voice, effect, music.
- **Drama voices are placed automatically.** A drama line can name its voice file, and every shot that covers the line plays it at the line's moment, with nothing placed by hand. Restaging or retiming keeps it in sync, because the time is computed from the line's span, not stored per shot.
- **Playback is in sync.** Play starts every clip that should be sounding at the playhead, from the right point inside the file. Pause stops them. A seek while playing restarts them from the new time, and so does the loop at the shot's end. Changing shot or scene already stops playback (`store.ts:857`, `:863`), so it stops the sound too.
- **Quick to use.** In the Timeline, add a sound with a button (file picker) or by dropping a file on the timeline. See it as a bar on a sound lane, drag it to move it, and remove it. One mute toggle silences everything.
- **Agents can do it too.** MCP tools add, list, move and remove sound clips, and a drama script line may give its voice file.

## Non-goals (v1)

- **Sound in exports.** The clip for the video model stays silent, because whether H3 Max, LTX, Kling or Seedance use input audio is unknown. The scene animatic stays silent too. This is a likely next step, left out on purpose.
- Audio while scrubbing (dragging the playhead is silent), waveforms on the bars, fades, trims at the end of a clip, pan, effects and mixing beyond one gain per clip.
- A scene-wide track that runs across cuts. Music that should continue into the next shot is a clip per shot, with `offset` set to where the previous shot left off.
- Recording, text-to-speech, or any sound generation.

## Anti-goals

- Audio drifting from the picture during playback. A voice that lands a few frames late is worse than no voice, because it teaches the wrong timing.
- Anything in `src/engine` that touches audio APIs, files or time of day. The engine stays pure and deterministic and only carries the data.
- A sound feature that changes any exported frame, check result or take.

## Constraints

- Upstream Blockout code style (2-space indent, single quotes, no semicolons). Fork comments use `// Fork (sound): …`, and new files start with `// Fork addition (2026): …; see MODIFICATIONS.md.`. Record the change in `MODIFICATIONS.md`. Doc changes go through `store.mutate` (one undo step each).
- Files travel with the project: an imported sound is copied into the project folder and stored by its project-relative path, as the reference video already does (`project:importReference` in `src/main/index.ts:227`, loaded with `window.blockout.readProjectFile`).
- Formats: whatever Chromium's Web Audio decodes (mp3, wav, ogg, m4a/aac, flac). A file that fails to decode shows on its bar as broken. It never stops playback of the rest.
- Colab-first for heavy runs: test suites and builds run on the L4 seat (`blockout` project, see CLAUDE.md). Hearing it is Lior's check on this PC.

## Approaches considered

- **A. Clips on each shot, drama voices derived from the drama (chosen).** `Shot.sounds` holds placed clips. A drama line's voice file plays in every shot whose window covers it, at `line.start − take.performanceStart`. Shots are the unit Lior plays, the voice timing already exists, and the reference video already shows the file pattern and the clock sync.
- **B. One scene track in performance time.** Music would cross cuts naturally, but only drama shots share a scene clock (`performanceStart`). Every other shot would need a scene timeline Blockout doesn't have.
- **C. Voices only, on drama lines.** The least work, but no effects or music, and Lior asked for both.

## The design

**Data (engine types only, `src/engine/types.ts`).**

```ts
/** Fork (sound): an audio file played in a shot; editor playback only, never in exports or checks. */
export interface SoundClip {
  id: string
  /** Project-relative path (sounds/…). */
  path: string
  /** Shot seconds the clip starts at (may be negative: the clip started before the shot). */
  start: number
  /** Seconds into the file the clip starts from (default 0). */
  offset?: number
  /** 0..2, default 1. */
  gain?: number
  /** Shown on the bar; default the file name. */
  label?: string
}
// Shot:       sounds?: SoundClip[]
// DramaLine:  audio?: string   // project-relative path of the line's recorded voice
```

**Voice placement (pure, `src/engine/sound.ts`).** `shotSounds(scene, shot)` returns what a shot plays: its own `sounds`, plus a voice clip for each drama line with `audio` whose span overlaps the shot's window. The drama is the `DramaDoc` whose `shotIds` includes the shot, the window is `[performanceStart, performanceStart + duration)` of the shot's take, the clip starts at `line.start − performanceStart`, and its `id` is `voice:<dramaId>:<lineId>`. Voice clips are derived and never written to the doc. Unit-tested.

**Playback (renderer, `src/renderer/sound/`).** One `AudioContext`. A player subscribes to the store's `playing`, `time`, `shotId` and `sceneId`, and to the shot's `shotSounds` result. It decodes each path once (cache keyed by project folder and path, through `readProjectFile`). On play, or on a jump while playing, it stops everything and schedules each clip with `AudioBufferSourceNode.start(when, offsetIntoFile)`. `when` comes from the context clock: a clip that should already be sounding starts at once, from the matching point in its file, and one that starts later is scheduled ahead. On pause it stops all. It does not chase the store's per-frame `time` while playing; it treats a jump in `time` (more than ~0.1 s from the expected clock) as a seek.

**The picture follows the sound's clock.** Today the playhead advances by each frame's `dt`, capped at 0.1 s, and loops at the end (`SceneManager.ts:2324–2333`). A slow frame therefore puts the picture behind real time, and the sound would run ahead of it. While the shot has sounds and the audio context is running, the tick sets `time` from the player's position instead (`context.currentTime` since play, plus the playhead at play, wrapped at the shot's duration), so picture and sound can't drift. Without sounds, or with the context suspended, the tick is unchanged. Gain is per clip through a `GainNode`, under one master gain the mute toggle sets to 0. Browsers start an `AudioContext` suspended until a user gesture. The context is resumed on the first play press. Playback started by MCP before any click may be silent, and that is accepted.

**Import (main + preload).** `project:importSound(folder, sourcePath)` copies the file into `<project>/sounds/` with the same naming and sanitising as `importReference`, and returns `{ relativePath, name }`.

**Timeline UI (`src/renderer/panels/Timeline.tsx`).** A "Sound" lane under the entity lanes shows each clip of `shotSounds` as a bar, start to start + file length clipped to the shot, labelled. Derived voice bars are shown but locked: a different shade, not draggable, tooltip "voice of line <id>: move the line in the drama". A "+ Sound" button opens the file picker; dropping an audio file anywhere on the timeline adds it at the second it was dropped on. Dragging a placed bar moves `start`, and one undo step is committed on pointer-up, the way mark pills already work. The bar's context menu offers remove, gain (slider) and offset (seconds). A speaker toggle in the transport mutes and unmutes, kept in the store, not in the doc.

**Drafts and copies.** Shot duplication, drafts and promote copy `sounds` the way they copy `referenceVideo` (`store.ts:1631`). Exports ignore it.

**MCP (`mcp/blockout-mcp.mjs` + `src/renderer/control/handler.ts`).** `add_sound { path, start?, shotId?, gain?, offset?, label? }` imports an absolute path, adds it to the shot (default: the selected shot, at the playhead) and returns the clip. `list_sounds { shotId? }` returns `shotSounds` with each clip's kind (`placed` or `voice`) and the file's duration. `move_sound { id, start }` and `remove_sound { id }` act on placed clips only. `stage_drama` and `update_drama` accept `lines[].audio` as an absolute path, imported on staging and stored as a project path. The stage-drama skill's ebook adapter (`scripts/drama-from-ebook.mjs --audio <dir>`) writes `audio` for each line it finds a `<lineId>.mp3` for.

**Tests.**
- Unit: `shotSounds` voice placement, covering lines inside, overlapping either edge and outside the window, a shot with no drama, and no `audio`.
- Unit: the player's schedule maths as a pure function. Given clips, the playhead and file lengths, it returns `(when, offset)` per clip.
- Unit: the drama script sanitiser keeps `audio`.
- e2e: add a sound through MCP, list it, move it, remove it, with one undo step each. Play with a stub `AudioContext` that records `start(when, offset)` calls. No real sound is needed on the headless VM.

## Calls settled in review (Claude's, from the builder check)

- **Voice files start at the line's start, offset 0.** In the ebook's `voice-placement.json`, every line's `end − start` equals its mp3's length (ffprobe), and the tight-cut rule in `drama-from-ebook.mjs` sets spans from the mp3 length too.
- **Adding voices doesn't restage.** When `audio` is the only thing that changed, `update_drama` writes the paths and skips the solve. The solver changed on 12-18 and 12-19, and a re-solve would change motion Lior has already judged. `audio` may also be a path already inside the project, so `get_drama` → `update_drama` round-trips.
- **One import step for MCP and the panel.** `stage_drama`, `update_drama` and the Drama Director panel's "Import JSON…" share one async helper that copies `audio` files in. The script check never rejects an `audio` path. A path that can't be used (absolute, or outside the project) is dropped when the project is read, so `sanitizeDramas` never drops a whole drama over it.
- **Drafts.** A draft of a drama shot finds its drama through `draftOf`, so it plays the voices too.
- **Dropped files.** Electron 43 doesn't give a dropped file's path, so the preload exposes `webUtils.getPathForFile`.
- **Output latency.** The picture is held back by the context's `outputLatency`, so it matches what comes out of the speakers, not the audio clock.
- **No double copies.** Importing a file that is already in `sounds/` (same name and bytes) reuses it.

## Left to the builder

- The exact look of the lane and bars, as long as they read as sound and placed bars look different from voice bars.
- Where the decode cache lives and when it is dropped.
- The seek-detection threshold, and whether to re-sync on a timer.
- How a missing file shows, as long as it doesn't block playback of the rest.
