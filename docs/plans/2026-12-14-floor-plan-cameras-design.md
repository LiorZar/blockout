# Floor plan editor: cameras (pass 1) — design

Date: 2026-12-14. Status: waiting for Lior's approval.
Mockup of the whole pro version: this lane's canvas (`.maestro/canvas/1613a3b2-…/index.html`).

## Intent

Lior draws a set in the floor-plan editor (`.claude/skills/floor-plan/editor.html`) and hands it to Claude with **Copy for Claude**. Cameras in it today are decoration: an icon, a rough wedge and a lens number. Pass 1 turns each camera into a shot that Claude can build in Blockout without guessing. It also gives Lior quick control over cameras (show, solo, lock, remove, hide all, remove all), and a clean plan with no cameras on it.

The audience is Lior and Claude. Copy for Claude stays the main output; a printed sheet can wait.

## Goals

1. A **cameras panel** with a row per camera: show/hide, solo, lock and remove icons. Under the list: Add, Hide all / Show all, and Remove all.
2. A **view cone that matches Blockout**, worked out from sensor, lens and aspect the way Blockout's renderer does.
3. **Shot fields** on every camera: height, tilt, aim-at, shot size, over-the-shoulder, a move, and shot words.
4. **Moves drawn on the plan**: rail, arc or tag.
5. A **clean plan**: with cameras hidden, the plan and the PNG show none.
6. **JSON that stays compatible**: only new optional fields. Drawings already saved (e.g. `tlp4-floorplan-v1`) still load.

## Non-goals (later passes, see the canvas table)

Plan symbols and the new look, joined walls, the Room tool, multi-select, a layers panel, cast paths, the 180° line, sheet export, the JSON↔Blockout converter, and the 3D/lens view.

## Anti-goals

- Breaking a saved drawing, or changing the axes convention (metres, x east, z south, rot clockwise).
- Adding a build step, a CDN dependency or an iframe.
- Touching the armory lane's baked editor page.

## Approaches

| Approach | Trade-off |
|---|---|
| **Extend in place (chosen)** | Grow today's single-file template. It keeps `make-editor.mjs`, the canvas setup and saved drawings. The file grows to ~70 KB; split it before pass 2 if that hurts. |
| Restructure first (TS modules + Vitest, bundled to one page) | Easier for passes 2–3, but slower to reach Lior and adds a build step. |
| Rewrite on Konva / three.js | Brings handles and the later 3D view, but it is the largest job and throws away a working editor. |

Lior picked **Extend in place**. He also decided that the first build is **cameras only**, that "icons to remove cameras" means **both** the camera list with icons and a plan with no cameras, and that the audience is **Lior and Claude**.

## Design

**Camera fields.** These are added to `type: "camera"` items. All are optional, and their defaults fill old drawings.

| Field | Meaning | Default |
|---|---|---|
| `label` | name; a new camera gets the next letter: "Cam A", "Cam B"… | next letter |
| `color` | row chip and cone colour, from a fixed list | by letter |
| `lens` | mm (today's field) | 35 for new cameras; old ones keep theirs |
| `sensor` | Blockout id: `super16`, `super35`, `fullFrame`, `imax65` | `super35` |
| `aspect` | Blockout id: `16:9`, `2.39:1`, `4:3`, `1:1`, `9:16` | `16:9` |
| `height` | lens height above the floor, m (replaces generic `h` for cameras) | 1.6 |
| `tilt` | degrees, negative looks down | 0 |
| `aimAt` | id of an item it aims at; `rot` then follows that item | none |
| `shot` | Blockout shot size: EWS, WS, FS, MS, MCU, CU, ECU | none |
| `over` | id of the actor it looks over (OTS) | none |
| `move` | a shared camera-move id from `src/engine/camera-moves.json` | `static` |
| `moveDist` / `moveDeg` | how far, for rail moves (m) and pan/arc moves (°) | 1 m / 30° |
| `words`, `wordsAuto` | shot words; auto-written until Lior edits them | auto |
| `hidden`, `locked` | per camera | false |

**Cone.** Horizontal FOV = `2·atan(usedH·a / 2f)`, where `usedH = min(sensorH, sensorW / a)` and `a` is the aspect ratio. This matches the render that `verticalFov` in `src/engine/camera.ts` gives; on Super 35, 35 mm comes out at 39.1°. The cone runs to the aimed item plus 1 m, or 5 m when nothing is aimed at. Where it crosses the aimed item, a tick shows the frame width there ("2.3 m wide").

**Aim.** With `aimAt` set, the camera turns to follow the item every render, including after that item moves. Dragging the round rotate handle clears `aimAt`.

**Cameras panel.** It sits at the top of the right panel and is always visible; the selection's properties and the help go below it. Each row shows a chip, the name and "MS · 35 mm · 1.60 m", then eye, solo, lock and trash icons. Clicking a row selects that camera.
- **Solo** is a view setting: only that camera draws its cone; the others draw a body only.
- **Hide all / Show all** is a view setting for the whole camera layer. It is kept per plan in this browser, it is not part of the JSON, and it leaves each camera's own `hidden` flag alone.
- **Remove all** is one undo step, followed by a toast: "Removed 3 cameras — Ctrl+Z brings them back". There are no browser dialogs.
- A **locked** camera can't be dragged, rotated or deleted. Its trash icon shows a toast: "Unlock it first".
- A **hidden** camera is neither drawn nor put in the PNG. It is still exported with `hidden: true`, and Claude still builds it.

**Moves on the plan.**
- `dolly-in` / `dolly-out` / `crash-in`: a rail along the heading, with a ghost of the camera at the start.
- `truck-*` / `side-track-*`: a rail sideways.
- `pan-*`: an arc of `moveDeg`.
- `arc-*` / `orbit`: an arc around the aimed item.
- Any other move: a small tag under the camera, such as "crane up".

The move list comes from the shared table. `make-editor.mjs` bakes it in from `src/engine/camera-moves.json` (id, name, prompt), so the editor stays in step with Blockout.

**Shot words.** They are built from the shot size name, the subject (from `aimAt`), the over-shoulder actor, the lens, a height word and the shared move's prompt text. The height word is low angle, eye level or high angle, worked out from height and tilt. An example: "Medium shot on Mara over Oskar's shoulder, 35 mm, eye level. The camera is locked off on a tripod and does not move." Editing the text sets `wordsAuto: false`, and **Rewrite** turns auto back on.

**Properties panel (camera).** It has:
- Name
- Shot chips
- Aim at (a list of labelled items)
- Over shoulder of (a list of the plan's marks)
- Lens chips, from the editor's own list (12…135) plus a number field
- Sensor
- Aspect
- Height
- Tilt
- Move, with its distance or angle
- Shot words, with a Rewrite button
- Hidden and Locked

**Keys.** `C` arms a camera to place.

**Export.** Copy for Claude, JSON and PNG keep their format, and cameras just carry the new fields. `aimAt` and `over` are exported as the target's label, so Claude can read them. The `convention` string gets one sentence for cameras: height, tilt sign, sensor/aspect ids, aimAt/over as labels, and move as a shared move id. The PNG draws what is visible, so Hide all followed by PNG gives a clean plan.

**Skill notes.**
- `SKILL.md` steps 5 and 6 say how to build a Blockout camera from these fields: sensor, lens, position y = height, pan from rot, tilt, and the move preset id.
- `SKILL.md` also notes Hide all for a clean PNG.
- `MODIFICATIONS.md` gets one line.

## Check

Run in `agent-browser --session blockout-floorplan` on the canvas origin.
1. Place a camera with a synthetic pointer event. It gets "Cam A", lens 35, and a 39.1° cone. Read this through `window.__fp`.
2. Set aim on a mark and move the mark. The camera's `rot` follows.
3. Run hide, solo, lock, Remove all and Undo. The counts are right after each step.
4. Hide all, then build the PNG's SVG. It has no camera nodes.
5. `exportText()` parses, and the cameras carry the new fields.
6. The armory config's `layout` and an old saved drawing still load.

Close the session afterwards.

## Left to the builder

Pixel layout and spacing, the camera colour list, the height-word thresholds, and the default cone length when nothing is aimed at.
