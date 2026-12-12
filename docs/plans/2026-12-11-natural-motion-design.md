# Natural motion for drama · design

Date: 2026-12-11 · Lane: natural motion · Status: design, waiting on Lior's approval

## Why

On 2026-12-11 Lior ran run H22. He gave Higgsfield MAGI-2 a 25 s Blockout clip of his scene 3 (S01–S04c), the outfit sheets, the room plate and a style key, with no start picture. His verdict:
- Video-to-video from a Blockout clip works best. It is the way forward for his TV episodes.
- The weak part was the blockout itself: the characters' movement did not look natural.

The model copies the clip's motion, so stiff blocking comes back stiff. He wants a global Blockout fix. Whenever he asks for a drama scene, everybody should move and act naturally. Drama comes first: dialogue, sitting, standing, listening, reacting, touching. Action comes second.

## Lior's decisions (2026-12-11)

- **Approach:** Blockout learns to act. Emotion presets come from the screenplay's line tags. A drama director stages the whole scene once, as one continuous performance, and each storyboard shot is a camera window into it. A skill on top reads the screenplay, the storyboard and the voices. We don't train our own model.
- **Inputs:** when a scene reaches blockout, it has the voices, the screenplay and the storyboard.
- **Roland:** becomes a mocap man, kept bulky by a new body build for mocap bodies.
- **Mixamo:** fetch about 30 more drama clips, which reverses the 24 Oct "no new clips" ruling. The clip list goes to Lior before any download.
- **Acting size:** natural. Listeners breathe, look and nod; speakers gesture on some phrases.
- **Scope:** a global Blockout fix. Scene 3 is not re-staged for the ebook. Lior tests in Blockout himself and judges the results himself. Nothing goes to other lanes. Renders run on the Colab VM.

## Diagnosis (measured)

The harness in `.maestro/natural-motion/diag/` poses the real bodies frame by frame, with the real Mixamo library at 24 fps, the way SceneManager poses them. The canvas has the full table, the clips and stick figures.

| # | Problem | Measured on scene 3 | Cause |
|---|---|---|---|
| 1 | Frozen bodies | Roland 0.0 cm chest and head motion in every seated shot. Anwn 0.01 cm chest rise. Agatha 0 motion for 2 s as her first line starts. | Anwn's chair idle was authored at 0–15 % speed and Agatha's idle at 25 %. A mark's hold stops the clip clock. The mannequin has no idle. |
| 2 | Gliding | Agatha slides 1.7 m in S04b and 0.8 m in S15 without a step. | Walk marks carry the `idle` clip, and the clip wins over the walk loop. |
| 3 | Pops | Hand 28 cm in one frame (heading snap at a mark). Foot slides 32 cm then jumps 13 cm (walk to idle). Roland's hips +44 cm in one frame (sit straight to walk, no rise). | Mark transitions |
| 4 | Machine walks | 2.18 m/s from frame 0; brakes to 0 in 0.55 s; no start or stop step. | Two eased marks |
| 5 | Nobody looks at the speaker | Listeners 43–128° off for whole lines | No look-at |
| 6 | Talking without moving | The speaker's hands move 2.6–9 cm/s and the head 3.5°/s during a line | No gesture layer |
| 7 | Robotic keyed moves | Every joint shares one speed curve, then locks | `lerpJoints` with one ease |
| 8 | Hands miss | Cup 12–15 cm, bread 24–47 cm, shoulder 15 cm off | No reach or contact |
| 9 | Two kinds of people | A keyframed mannequin next to mocap women | Bots have no build |
| 10 | Unused library | `talk`, `think`, `point`, `sitToStand`, `standToSit`, `turnLeft` and `turnRight` were never used | Nothing stages dialogue |

## Goals

- Whenever Lior asks for a drama scene, a skill stages it from the screenplay, the storyboard and the voices, with no hand-placing of marks.
- Everyone on screen reads as a living person on every frame. They breathe, their weight shifts, their looks follow the conversation, they gesture while talking, their feet step and their hands land.
- The body agrees with the voice. The line tags set each speaker's emotion (`[quietly, weary]`, `[defiant]`, `[surprised] … [frustrated]`), and a word in capitals gets a beat.
- Continuity holds across cuts by construction, because every shot is a window into one performance (Lior's notes 9 and 11 on scene 3).
- Measured targets on the test scene:
  - nobody is still for more than 0.5 s;
  - after a 0.4 s lag, each listener is on the speaker within 20° for at least 70 % of each line;
  - no one-frame jumps: pelvis at most 3 cm and hands at most 8 cm a frame, outside gestures that are fast by design;
  - a planted foot slides at most 3 cm per contact;
  - a touching hand is within 2 cm of its target;
  - walks run at 1.1–1.5 m/s and take at least 0.5 s to start and to stop;
  - no glide: a body that travels more than 5 cm is stepping.

## Non-goals

- Faces, lips, eyes and blinks. The bots have no faces, and MAGI-2 takes the lips from the audio.
- Beautiful acting. The clip is a motion reference; grey-box rules hold.
- Fights and chases. They keep their solvers this round; the shared fixes (living holds, bot build, turns) apply to them only where a mark asks for it.
- Our own motion model, and AI text-to-motion or video-to-motion. Both are possible later add-ons for verbs the clips lack.
- Re-staging any ebook scene.

## Anti-goals

- Anything non-deterministic on `state(t)`, and any state carried from frame to frame.
- Mixamo files, or anything sampled from them, in git or `tests/`.
- Changed behaviour in existing documents. Every new behaviour comes from new optional fields the director writes. The one exception is the glide, which becomes a warning.
- A slow director. A 3-person, 12 s performance stages in under 1 s, and a 3-minute, 40-shot scene in under 10 s, off the main thread when needed.

## Constraints

- The hard rules in `AGENTS.md`: engine purity, determinism, `store.mutate`, and no editor chrome in exports.
- The fork's rules:
  - follow upstream code style (2 spaces, single quotes, no semicolons);
  - stay mergeable: new files and small hooks;
  - log every change in `MODIFICATIONS.md`;
  - keep `LICENSE` and `NOTICE`;
  - never register the MCP globally.
- Definition of done: `npm run typecheck && npm run lint && npm test`, plus `npm run smoke` for engine, export and SceneManager changes.
- Builds, tests and renders run on the Colab L4 VM (`project: "blockout"`). Local renders are for check stills only.

## Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| A | Blockout acts: layered bodies, emotion presets and a drama director, with a skill on top | The most engine work. It is deterministic, quick to stage and editable, and it reuses the library, the fight director's pattern and the existing IK | **Picked by Lior** |
| B | A skill only, over today's tools | Quick to write, but Blockout can't express the motion. H22's blockout was already an agent keying joints | Not enough alone |
| C | Our own motion model | Needs thousands of minutes of acted mocap, GPU training and months, and Blockout would still have to fit it to the chairs, the shoulders and the set | No |
| D | AI text-to-motion or video-to-motion on Colab | A wide vocabulary, but weak contacts, chairs and planted feet, and a generation for every beat | A later add-on |

## Design

### Overview

```
screenplay + storyboard + voices
  → skill (stage-drama): writes a drama script (cast, lines with emotions and times, beats, shots)
  → Drama Director (engine, pure): one performance over the scene's time
       blocking marks (walks, turns, sits, rises, holds)  +  an acting track per performer
  → each storyboard shot's take = the performance, shifted to the shot's start
  → evaluator: base clip → feet → posture → gesture → look → touch, all closed-form in t
  → check (engine, pure): the goal metrics, per shot
  → skill: fixes what fails, lays cameras with frame_shot / apply_camera_move, exports
```

### 1 · Living bodies (the base layer)

- **Living holds.** `MarkClip.live?: true` is new, and the director writes it. While the body holds at that mark, and on until the next mark, a looping clip's clock keeps running (`at + (t − mark.time)`, wrapped by the clip's length) instead of freezing. Marks without `live` keep their frozen holds.
- **Desync.** Two performers never breathe in step. The director gives each one a clip start phase, seeded from the drama's seed and the entity id and written into the marks' `at`.
- **Idles by posture and emotion.** Standing idles cover breathing, weight shifts, listening, nervous and sad. Seated idles cover the chair idle, seated listening and seated talking. The emotion preset picks one, and a long hold changes idle every 6–12 s (seeded) with a crossfade.
- **Bot build (Roland).** Mocap bodies take the `build` param, 0.8–1.3, as the mannequins do.
  - The skin inflates along its normals, weighted by the bone each vertex rides. This happens once, on the template clone in `renderer/mocap/body.ts`.
  - The engine's proxies scale the same way: the floor support points, the limb capsules, the torso loft, and `bodyW` / `shoulderX` / `hipX` in `mocapDims`. Floor contact, overlap and IK stay right.
  - Without `build`, the bots are bit-identical to today.
- **Glide check.** `ShotEvaluator.warnings()` reports any leg where a bot's root travels more than 5 cm while its pose source isn't a locomotion loop or a stepping footwork window, for example "Agatha glides 1.7 m at 2.1–4.1 s". The director never writes one.

### 2 · Feet

- **Drama pace.** The director walks at 1.2–1.4 m/s (an emotion scales it 0.8–1.25×), takes at least 0.6 s to start and to stop, and holds a leg it can't fit in time to the gait envelope. It warns rather than racing.
- **Stop steps.** The existing chase-feet plant lock and footwork carry the feet through the walk-to-idle blend. The director's stop mark carries the idle clip at a phase where the loop's planted foot is down, so the blend lands on that foot (`loop-phase.ts`).
- **Turns.** A heading change of more than 20° while standing is a turn on the spot.
  - Up to 60°, the footwork window steps it (`ClipStep` with turn).
  - Beyond 60°, it plays `turnLeft` / `turnRight` or the fetched 90° and 180° turns.
  - It takes 0.4–0.9 s, scaled by the angle and the emotion, and never snaps.
  - A walk leaving at an angle turns first, then walks.
- **Sit and rise.** These are the `standToSit` / `sitToStand` clips over the seat prop. The seat logic (`MarkClip.seat`, `seatLift`) exists for sit-downs, and the rise reuses it in reverse. A rise ends standing before any walk begins.

### 3 · The acting track (layers on top of the body)

`EntityTrack.acting?: ActingTrack` is a new optional field. It sits next to the marks in a take, and the director writes it. Every layer is a closed-form function of take time t, its data and the other performers' evaluated base poses. Nothing accumulates. The evaluator adds the layers as joint overlays on the bot's clip pose (the overlay path that `clipPose(m, s, joints)` already has), in this order:

1. **Posture**, from emotion spans (`{ from, to, emotion, weight }`, blended 0.5 s at changes). Each preset gives spine, neck, head and shoulder offsets: sad drops the head and shoulders, angry brings the chest up and the head forward, defiant lifts the chin, tender leans in.
2. **Gesture**, from clip spans (`{ id, at, from, to, weight, mask }`). A second clip plays on part of the body: `upper` (Spine1 up and the arms), `arms` or `head`. It is blended per bone in local rotations over the base pose, with fade-in and fade-out. Seated talking is the chair idle plus the talking clip's upper body.
3. **Head beats**, from events (`{ t, kind: nod | shake | tilt | emphasis, count, speed, size }`). These are procedural head and neck curves with anticipation, overshoot and settle. "Two quick nods" means `count: 2`, `speed: quick`.
4. **Look**, from target spans (`{ from, to, target: entityId | point, lag }`). The head, neck and chest turn toward the target's head as evaluated at t, spread 50 / 30 / 20 %, clamped to ±70° yaw and ±35° pitch. A change blends over 0.3–0.5 s, starting at `lag`. Seeded glance-aways come in long listens (an anxious preset darts, an ashamed one looks down). If a target needs more turn than the clamp, the director turns the body instead (see Feet).
5. **Touch**, from reach spans (`{ from, to, hand, target: { entityId, point }, in, out }`). The arm reaches with closed-form two-bone IK (the bot path that held weapons already use for a two-hander's off hand) onto a surface point of the target: a shoulder, a hand, the top of the back, or a prop's grip. It follows the target while held, and reaches in and out over `in` / `out` with a slight elbow lead. Targets are read from the base poses, so two people touching each other never form a loop.

Procedural bodies (the mannequins, the classic people) take posture, head beats, look and touch through their joint channels and `solveArmIK`. Gestures and living idles need clips, so the director casts mocap bots unless told otherwise.

Props in hand: `Entity.holds?: HoldSpan[]` (`{ by, hand, from, to }`) is new. During a span the prop rides the hand (`applyHolds`, extended from `heldBy`). Outside a span it is where its marks put it. The director writes "take", "sip", "eat" and "put down" as a reach in, a hold span and the prop's rest marks. The existing static `heldBy` stays as it is.

### 4 · Emotions

- Twelve presets in `src/engine/drama/emotions.ts` (pure data, tunable): neutral, calm, tender, happy, excited, weary, sad, anxious, surprised, frustrated, angry, defiant. Firm maps to defiant at low weight, and knowing maps to calm.
- Each preset sets six things:
  - posture offsets;
  - tempo (walk speed and gesture speed);
  - idle choice (standing and seated);
  - gaze style (hold, avert, dart, and glance-away rate);
  - preferred distance (anger closes in, hurt steps back, tender closes the gap and touches);
  - the reactions it plays while listening (nod, shake, flinch, sigh, look away).
- **Natural size** (Lior's choice):
  - Listeners react on about 1 in 3 lines that concern them, and at line ends.
  - Speakers gesture on lines of 1.5 s or more, on about half the phrases (the line text split at punctuation, timed across the voice span by character count), at weight 0.4–0.6.
  - A word in capitals ("FIND", "NOT", "WILL") gets a head or hand emphasis at its estimated time.
- **From tags:**
  - The engine has a small lexicon (weary, defiant, firm, calm, surprised, frustrated, quietly, angry, sad and so on) for typed scripts.
  - The skill writes explicit emotion ids, so any tag works.
  - A tag in the middle of a line switches the emotion at the tag's position in the line.
  - Breath tags (`[inhales]`, `[sighs]`) become chest and shoulder events.
  - A person's emotion lasts until their next tag or beat.

### 5 · The Drama Director

- **Where it stages:** into a Blockout scene that already holds the set, its props and its seat props. In Lior's six-step workflow these are steps 2–3: set, cast. The director replaces step 5, the animation, and the skill's cameras replace step 4. Spots in beats are a seat or prop by label, a person, a doorway kit's opening, or `x, z`.

- **Document:** `Scene.dramas?: DramaDoc[]` holds `{ id, name, seed, cast, lines, beats, shots, scene time }`. The solved output lives in the shot takes, as fights' does. The director re-solves whenever the doc changes, memoized by its inputs (the `fight/solve-memo.ts` pattern), and in the fight worker if the target times need it.
- **Cast:** `{ who, entityId?, assetId, build?, height?, start: position, heading, posture }`. Missing entities are spawned as mocap bots.
- **Lines:** `{ id, who, to?, text, start, end, emotion?[] }` in scene seconds. The text keeps its tags and capitals. If no placement exists, the skill places the lines with Lior's tight-cut rule from his scene 3 notes: 0.3 s before a shot's first word, 0.5 s after its last, 1.5 s for a silent shot, each line as long as its voice file. In that case the storyboard's durations are only a guide.
- **Beats**, one per script line, in a strict grammar the skill writes and Lior can read:
  ```
  <who> <verb> [object] [at <t> | after <line> | on <line> | with <line>] [quick | slow] [while walking]
  verbs: walk to <spot|who> · stop · turn to <who|spot> · face <who> · sit [on <seat>] · rise · stand beside <who> [left|right] [touching | not touching]
         hand on <who>'s shoulder [for <s>] · take <prop> · sip · eat · put down <prop> [on <prop>] · nod [×n] · shake head · shrug
         point at <who|spot> · look at <who|spot> · look away · listen · react <emotion> · say <line> [to <who>]
  ```
- **Shots:** `{ id, start, duration, size?, angle?, movement?, subjects?, action? }` in scene seconds, from the storyboard.
- **Automatic rules:**
  - Listeners look at the speaker; the speaker looks at whoever the line is to.
  - Nobody holds still (living holds everywhere).
  - A line can't start while its speaker walks, unless the beat says "while walking" (Lior's scene 3 note 1). The director finishes the walk 0.3 s before the line, or warns.
  - A touch comes after the line it follows, not during it.
  - A beat that sets one person beside another keeps a 0.15 m gap when "not touching".
- **Solve:**
  1. Build the blocking: spots, walks, turns, sits and rises as ordinary marks, with living clip marks at every hold.
  2. Evaluate it.
  3. Build each performer's acting track against the evaluated positions.
  4. Write one take per shot, which is the performance shifted by −`shot.start`. Every mark is kept from the last one before `start − 2 s` to the first one after `end + 2 s`, so marks before 0 or after the shot's duration are normal, and the state at a cut equals the performance's.
  5. Return a report: what it did, its warnings (reach out of range, turn past the clamp, walk too fast, a line while walking) and the check's metrics.
- **Edits:** the marks it writes are ordinary marks. A re-solve rewrites them, as a fight's re-solve does, and the panel says so.
- **UI:** a Drama Director in the Choreographer, laid out like the Fight Director: the cast, a lines table, the beat script box, Stage and Re-stage, the report.
- **MCP:** `stage_drama` (a drama script in, `{ dramaId, shots, report }` out), `update_drama`, `get_drama`, `delete_drama`, `list_drama_verbs`, `check_motion` (the check below, for any shot). They are added to `mcp/tools.json` and `handler.ts`.

### 6 · The check

`src/engine/drama/check.ts` is pure. It evaluates a shot and computes the goal metrics from the engine's FK (`poseEffectors`, clip poses): stillness, look error per line, one-frame jumps, foot slide per contact, reach error, walk speeds and ramps, and glides. It returns a per-shot report with pass or fail per metric. The skill and `check_motion` use it, and so does a real-library test.

### 7 · The skill: `stage-drama`

- It lives in this repo at `.claude/skills/stage-drama/` (my call: sessions in the Blockout project load it. Making it global is Lior's call later). It drives the running app through Blockout's MCP. An agent runs it whenever Lior asks for a drama scene.
- Steps:
  1. Read the inputs.
  2. Write the drama script.
  3. Show it to Lior on the canvas: cast, beats and emotions, one screen.
  4. `stage_drama`.
  5. Lay each shot's camera from the storyboard's size, angle and movement with `frame_shot` / `apply_camera_move` (the 42 shared move ids).
  6. `check_motion`; fix and re-stage until it passes or only explained warnings are left.
  7. Export on the Colab VM.
- **Input adapters:** a generic drama-script JSON (documented in the skill), and the 2DL ebook layout:
  - screenplay and storyboard: `TLP/storyboard/scenes/<scene>.json` (`scene.text` lines and prose, `scene.breakdown.shots`);
  - voices: the line mp3s, with their placement from the shot spans.
- The adapter is checked by a dry run on scene 3's files, read-only, producing a drama script and no render.

### 8 · Mixamo clips

- About 30 clips:
  - standing and female idles with weight shift; listening idles; nervous, sad and impatient idles;
  - talking variants, standing and seated; seated idle variants; seated listening;
  - head nod yes, head shake no, shrug, acknowledging gestures;
  - turns of 90° left and right and of 180°; start walking and stop walking;
  - reaching and touching a shoulder; picking up and putting down a small object; drinking;
  - chair sit-to-stand and stand-to-sit variants.
- Names are resolved with Mixamo's own search in Lior's signed-in Chrome, and the list goes to Lior before anything downloads. They are fetched by the site's export calls plus curl (Phase 0 of `2026-10-20-mocap-bots.md`) into `%APPDATA%\blockout\mixamo\`, with `manifest.json` entries (group `drama`). Nothing goes into git.

## Verification

- Unit tests (Vitest, hand-built fixture skeletons only) for:
  - living holds and desync;
  - the glide warning;
  - bot build (proxies scale; no build is bit-identical);
  - turns;
  - the masked gesture blend;
  - every acting layer (look clamps and lag, head beats, reach within 2 cm on the fixture, hold spans);
  - emotion presets and tag parsing;
  - the beat parser;
  - the director solve (continuity at cuts: the state at a cut is equal in both takes);
  - the check.
- A real-library test, `tests/unit/drama-motion-real.test.ts`, skipped without the library: the test scene passes every goal metric on both bots.
- The test scene is an original three-person dialogue at a table with chairs. It carries the beats from Lior's scene 3 notes:
  - stop, then speak;
  - a hand on a shoulder after a line;
  - rising from a chair;
  - turning to face someone;
  - standing beside someone without touching;
  - two quick nods;
  - a sip and a bite.
  It is staged by the skill and rendered on the Colab L4 VM. Lior gets today's staging and the new one side by side on the canvas, with the before-and-after metrics, plus a double export for byte determinism. Then he tests in Blockout himself.
- `npm run typecheck && npm run lint && npm test` and `npm run smoke` on the VM.

## Left to the builder

- The exact clip per idle and per verb after the fetch, and preset values inside the ranges above, tuned by the check.
- The Drama Director panel's layout, following the Fight Director's.
- How the solve splits between the main thread and the worker, inside the speed targets.
- Small schema details, such as field names, as long as old documents parse and evaluate unchanged.
