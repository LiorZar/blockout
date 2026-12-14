# Floor plan editor: cameras (pass 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn every camera in the floor-plan editor into a buildable shot. Add a cameras panel (show, solo, lock, remove, hide all, remove all), a view cone with Blockout's own optics, aim, moves and shot words, and a clean PNG with no cameras.

**Architecture:** Extend the single-file template `.claude/skills/floor-plan/editor.html` in place. `make-editor.mjs` also bakes Blockout's shared move table into the page. A new Playwright script, `check-editor.mjs`, bakes a test config, opens it in headless Chromium and runs named checks through `window.__fp`. That script is the test suite for every task.

**Tech Stack:** Vanilla JS + SVG in one HTML page; Node 22 ESM scripts; Playwright (`playwright` from the repo's devDependencies, Chromium already installed).

**Spec:** `docs/plans/2026-12-14-floor-plan-cameras-design.md`. Mockup: this lane's canvas, `.maestro/canvas/1613a3b2-2077-4213-bf13-39ab289ab568/index.html`.

## Global Constraints

- Never commit. Each task ends by **staging** its files; Lior commits.
- Each file keeps its own style:
  - `editor.html` keeps its own style: 4 spaces, double quotes, semicolons, Yoda conditions, no braces around single statements, and `else` on a new line.
  - `make-editor.mjs` and `check-editor.mjs` follow `make-editor.mjs`: 2 spaces, single quotes, no semicolons.
- New files start with `Fork addition (2026): … see MODIFICATIONS.md.`
- No build step, CDN, iframe or browser dialog (`alert`, `confirm`, `prompt`). Toasts only.
- The axes convention is unchanged: metres, x east, z south, rot in degrees clockwise on the plan, 0 = north.
- JSON changes are additive and optional. Drawings saved under any existing `storageKey` must still load.
- Optics are copied from `src/engine/camera.ts`:
  - Sensors `super16 12.52×7.41`, `super35 24.89×18.66`, `fullFrame 36×24`, `imax65 52.63×23.01`.
  - Aspects `16:9`, `9:16`, `2.39:1`, `4:3`, `1:1`.
  - Lens chips `12 16 24 35 50 85 100 135`.
- Horizontal FOV is `2·atan(usedH·a / 2f)`, with `usedH = min(sensorH, sensorW / a)`. On Super 35 at 16:9: 35 mm gives 39.1°, 24 mm 54.8°, 85 mm 16.7°.
- Camera defaults:
  - For a new camera: lens 35, `super35`, `16:9`, height 1.6, tilt 0, move `static`, moveDist 1, moveDeg 30.
  - An old camera keeps its lens and gets the other defaults.
- The cone runs to the aimed item plus 1 m, or 5 m when nothing is aimed at. A tick at the item reads `"<w.toFixed(1)> m wide"`.
- localStorage keys: the plan under `KEY`, the trace image under `KEY + "-u"`, and the new view state `{ solo, camsOff }` under `KEY + "-view"`.

## Review Focus

1. **An old saved drawing:** a camera with only `lens` and `label`, stored under an existing key. It loads, keeps its lens and rot, and gains the defaults. → Task 2 check `model:old-saved-drawing`.
2. **The aimed item is deleted:** the camera keeps its last heading, `aimAt` is cleared, and the words drop the subject. Renaming the item keeps the aim, because the aim is by id. → Task 3 check `aim:target-deleted`.
3. **Duplicate labels on Load JSON:** `aimAt: "Mara"` with two Maras resolves to the one nearest `aimPoint`. → Task 8 check `export:duplicate-labels`.
4. **Remove all with a locked camera:** the locked one is kept, the toast says so, and one Undo brings all back. → Task 6 check `panel:remove-all-locked`.
5. **Bad numbers in the panel:**
   - lens 0 → 4, lens 5000 → 1200
   - height −1 → 0
   - tilt −120 → −90
   - moveDist −2 → 0
   - an empty field leaves the value unchanged

   → Task 2 check `model:clamps`. The panel uses the same `setProp` path.

---

## File map

| File | Change |
|---|---|
| `.claude/skills/floor-plan/check-editor.mjs` | **Create.** Playwright runner; the `CHECKS` array grows each task |
| `.claude/skills/floor-plan/test-config.json` | **Create.** Fixture: 8×6 room, marks Mara (−1,0) and Oskar (1,0), Table (0,−1.5), old camera `{type:"camera",label:"Camera",x:0,z:2,rot:0,lens:24}`, `storageKey "fp-check-v1"` |
| `.claude/skills/floor-plan/make-editor.mjs` | Bake `cfg.moves` and `cfg.speedWords` from `src/engine/camera-moves.json` |
| `.claude/skills/floor-plan/editor.html` | Camera model, rendering, panel, properties, export |
| `.claude/skills/floor-plan/SKILL.md` | Camera fields → Blockout cameras; clean PNG; the check script |
| `MODIFICATIONS.md` | One bullet under "2026-12-14 · Floor plan drawn by Lior" |

## `window.__fp` (grows per task; each task's Interfaces names its additions)

Existing: `S`, `exportText()`, `setTool(t)`, `fit()`.

---

### Task 1: Check runner and the baked move table

**Files:**
- Create: `.claude/skills/floor-plan/check-editor.mjs`, `.claude/skills/floor-plan/test-config.json`
- Modify: `.claude/skills/floor-plan/make-editor.mjs`, `.claude/skills/floor-plan/editor.html` (the `__fp` object near the end)

**Interfaces:**
- Produces: `node .claude/skills/floor-plan/check-editor.mjs [filter]`.
  - It runs every check whose name contains `filter` and prints `PASS <name>` or `FAIL <name>: <msg>`.
  - It exits 1 if any check fails.
  - It deletes its temp directory in `finally`.
- Each check is `{ name, seed?, fn: async (page) => void }`:
  - `seed` is an object written to localStorage by `addInitScript` before load.
  - Each check gets a new browser context.
  - The page is `file://<tmp>/editor.html`, and the runner waits for `window.__fp`.
- Helpers in the runner:
  - `eq(actual, expected, what)` compares `JSON.stringify` of both, with numbers rounded to 3 decimals.
  - `near(actual, expected, tol, what)` checks a number within `tol`.
  - Both throw on mismatch.
  - `toScreen(page, x, z)` returns client coordinates from `svg.getScreenCTM()`.
- `__fp.moves: { id, name, prompt }[]` and `__fp.speedWords: { slow, medium, fast }`, copied from `CFG`.
- `make-editor.mjs` sets `cfg.moves` (unless the config gives its own) from `src/engine/camera-moves.json` → `.moves`, plus `cfg.speedWords`.
  - The table's path is resolved from the script's own folder, `../../../src/engine/camera-moves.json`.
  - If the file is missing, it warns and bakes `[{ id: 'static', name: 'Static', prompt: 'The camera is locked off on a tripod and does not move.' }]` with `speedWords: { slow: 'slowly', medium: 'steadily', fast: 'rapidly' }`.
  - Its log line adds `, N moves`.

- [ ] **Step 1: Write the runner, the fixture and the first check**

```js
{ name: 'moves:baked', fn: async (page) => {
  eq(await page.evaluate(() => window.__fp.moves.length), 42, 'move count')
  eq(await page.evaluate(() => window.__fp.moves[0].id), 'static', 'first move')
  eq(await page.evaluate(() => window.__fp.speedWords.slow), 'slowly', 'slow word')
} }
```

- [ ] **Step 2: Run it and see it fail**
Run: `node .claude/skills/floor-plan/check-editor.mjs moves`
Expected: `FAIL moves:baked` (`__fp.moves` is undefined), exit 1.

- [ ] **Step 3: Bake the moves in `make-editor.mjs` and expose `moves` and `speedWords` on `__fp`**

- [ ] **Step 4: Run it and see it pass**
Run: `node .claude/skills/floor-plan/check-editor.mjs moves`
Expected: `PASS moves:baked`, exit 0. Also check that `node .claude/skills/floor-plan/make-editor.mjs .maestro/tlp-scene4/floorplan-config.json <tmp>.html` still prints walls, items, plates and `42 moves`.

- [ ] **Step 5: Stage** `git add .claude/skills/floor-plan/check-editor.mjs .claude/skills/floor-plan/test-config.json .claude/skills/floor-plan/make-editor.mjs .claude/skills/floor-plan/editor.html`

---

### Task 2: Camera model: defaults, optics, placement, clamps

**Files:** Modify `.claude/skills/floor-plan/editor.html`, `check-editor.mjs`

**Interfaces:**
- Produces, in `editor.html`:
  - `const SENSORS = { super16: [12.52, 7.41], super35: [24.89, 18.66], fullFrame: [36, 24], imax65: [52.63, 23.01] }`
  - `const ASPECTS = { "16:9": 16 / 9, "9:16": 9 / 16, "2.39:1": 2.39, "4:3": 4 / 3, "1:1": 1 }`
  - `const LENSES = [12, 16, 24, 35, 50, 85, 100, 135]`
  - `const CAM_COLORS = ["#f0b44c", "#5cc8d6", "#b48ae0", "#9bbf6a", "#e58aa8", "#e8833a", "#8fc3e8", "#d6cdbb"]`
  - `isCam(it): boolean`, true when `"camera" === (T[it.type] || {}).kind`.
  - `camDefaults(it): void` fills missing fields: sensor, aspect, height, tilt, move, moveDist, moveDeg, `wordsAuto` (true), and `color`.
    - The colour is the first entry of `CAM_COLORS` not used by another camera; it cycles once all are used.
  - `hfovDeg(it): number`
  - `nextCamLabel(): string` gives `"Cam A"`…`"Cam Z"`, taking the first letter unused by any camera label, then `"Cam 27"`…
- In `T.camera`, `lens` becomes 35. `makeItem` gives a camera `label: nextCamLabel()` and runs `camDefaults`.
- `camDefaults` runs on every camera in `layoutFrom()` and on the plan loaded from localStorage at init.
- Pressing `C` arms `camera` the way palette clicks do.
- `__fp`:
  - `cams()` returns `S.items.filter(isCam)`.
  - `fov(it)` is `hfovDeg`.
  - `place(type, x, z)` places like a click.
  - `select(id)` selects an item.
  - `setProp(id, key, value)` follows the same path as the panel: `pushUndo`, clamp, `changed()`.
    - Clamps: lens [4, 1200], height ≥ 0, tilt [−90, 90], moveDist ≥ 0, moveDeg [0, 360].
    - `null`, `""` or `NaN` leaves a numeric field unchanged.
- `applyProp` calls `setProp` for every item field, so the panel and `__fp` share one path.

- [ ] **Step 1: Add the checks**

```js
{ name: 'model:place-by-pointer', fn: async (page) => {
  await page.keyboard.press('c')
  const p = await toScreen(page, 2, 1)
  await page.mouse.click(p.x, p.y)
  const c = await page.evaluate(() => window.__fp.cams().find((k) => 'Cam A' === k.label))
  eq([c.lens, c.sensor, c.aspect, c.height, c.tilt, c.move, c.color], [35, 'super35', '16:9', 1.6, 0, 'static', '#5cc8d6'], 'new camera')
  near(c.x, 2, 0.05, 'x'); near(c.z, 1, 0.05, 'z')
  eq(await page.evaluate(() => window.__fp.fov(window.__fp.cams().find((k) => 'Cam A' === k.label)).toFixed(1)), '39.1', 'fov 35mm')
  await page.keyboard.press('c'); const q = await toScreen(page, 3, 1); await page.mouse.click(q.x, q.y)
  eq(await page.evaluate(() => window.__fp.cams().map((k) => k.label)), ['Camera', 'Cam A', 'Cam B'], 'labels')
} },
{ name: 'model:old-fixture-camera', fn: async (page) => {
  const c = await page.evaluate(() => window.__fp.cams()[0])
  eq([c.label, c.lens, c.sensor, c.height, c.move, c.color], ['Camera', 24, 'super35', 1.6, 'static', '#f0b44c'], 'filled')
} },
{ name: 'model:old-saved-drawing', seed: { 'fp-check-v1': JSON.stringify({ walls: [], items: [{ id: 'e1', type: 'camera', label: 'Camera', x: 0, z: 0, w: 0.5, d: 0.5, rot: 90, lens: 50 }], strokes: [], notes: [] }) }, fn: async (page) => {
  const c = await page.evaluate(() => window.__fp.cams()[0])
  eq([c.lens, c.rot, c.sensor, c.aspect], [50, 90, 'super35', '16:9'], 'kept + filled')
  near(await page.evaluate(() => window.__fp.fov(window.__fp.cams()[0])), 27.95, 0.05, 'fov 50mm')
} },
{ name: 'model:fov-aspects', fn: async (page) => {
  const f = (o) => page.evaluate((o) => window.__fp.fov(Object.assign({ type: 'camera', lens: 35, sensor: 'super35', aspect: '16:9' }, o)).toFixed(1), o)
  eq(await f({ aspect: '9:16' }), '17.1', '9:16'); eq(await f({ aspect: '2.39:1' }), '39.1', '2.39')
  eq(await f({ sensor: 'super16' }), '20.3', 'super16'); eq(await f({ lens: 24 }), '54.8', '24mm'); eq(await f({ lens: 85 }), '16.7', '85mm')
} },
{ name: 'model:clamps', fn: async (page) => {
  const set = (k, v) => page.evaluate(([k, v]) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, k, v); return window.__fp.cams()[0][k] }, [k, v])
  eq(await set('lens', 0), 4, 'lens min'); eq(await set('lens', 5000), 1200, 'lens max'); eq(await set('height', -1), 0, 'height')
  eq(await set('tilt', -120), -90, 'tilt'); eq(await set('moveDist', -2), 0, 'moveDist'); eq(await set('lens', ''), 1200, 'empty keeps')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs model`. Expected: all 5 FAIL.
- [ ] **Step 3: Implement the interfaces above in `editor.html`**
- [ ] **Step 4: Run** `node .claude/skills/floor-plan/check-editor.mjs`. Expected: 6/6 PASS.
- [ ] **Step 5: Stage** both files.

---

### Task 3: Cone, aim and frame tick

**Files:** Modify `editor.html` (`itemInner` case `"camera"`, `render`, `dragMove` case `"r"`, `delSel`), `check-editor.mjs`

**Interfaces:**
- Consumes: `isCam`, `hfovDeg`, `setProp` (Task 2).
- Produces:
  - `resolveAims(): void` runs at the start of `render()`.
    - For each camera with `aimAt`, it finds the item with that id and sets `rot = r3(((atan2(dx, −dz)·180/π) % 360 + 360) % 360)`.
    - If the item is gone, it deletes `aimAt`, and likewise `over`.
  - Dragging the rotate handle deletes `aimAt`.
- DOM:
  - Each drawn camera group carries `data-cam="<id>"`.
  - The cone path is `data-cone` with `data-len="<len.toFixed(2)>"`.
  - The frame tick is a line plus a `<text data-wide>`.
  - The camera's `fill` and cone stroke use `it.color`.

- [ ] **Step 1: Add the checks**

```js
const id = (page, label) => page.evaluate((l) => window.__fp.S.items.find((i) => l === i.label).id, label)
{ name: 'aim:follows-target', fn: async (page) => {
  const mara = await id(page, 'Mara')
  await page.evaluate((m) => window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m), mara)
  near(await page.evaluate(() => window.__fp.cams()[0].rot), 333.435, 0.01, 'aim Mara')
  await page.evaluate((m) => window.__fp.setProp(m, 'x', 1), mara)
  near(await page.evaluate(() => window.__fp.cams()[0].rot), 26.565, 0.01, 'Mara moved')
} },
{ name: 'aim:target-deleted', fn: async (page) => {
  const mara = await id(page, 'Mara')
  await page.evaluate((m) => { window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m); window.__fp.setProp(m, 'x', 1); window.__fp.select(m) }, mara)
  await page.keyboard.press('Delete')
  const c = await page.evaluate(() => window.__fp.cams()[0])
  eq(c.aimAt, undefined, 'aim cleared'); near(c.rot, 26.565, 0.01, 'heading kept')
} },
{ name: 'aim:rotate-handle-clears', fn: async (page) => {
  const mara = await id(page, 'Mara')
  await page.evaluate((m) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'aimAt', m); window.__fp.select(c.id) }, mara)
  const b = await page.locator('#selL [data-h="r"]').boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 10); await page.mouse.up()
  eq(await page.evaluate(() => window.__fp.cams()[0].aimAt), undefined, 'aim cleared')
} },
{ name: 'cone:length-and-width', fn: async (page) => {
  const c = await page.evaluate(() => window.__fp.cams()[0].id)
  eq(await page.locator(`[data-cam="${c}"] [data-cone]`).getAttribute('data-len'), '5.00', 'unaimed')
  await page.evaluate(async (m) => window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m), await id(page, 'Mara'))
  eq(await page.locator(`[data-cam="${c}"] [data-cone]`).getAttribute('data-len'), '3.24', 'aimed')
  eq(await page.locator(`[data-cam="${c}"] [data-wide]`).textContent(), '2.3 m wide', 'tick')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs aim` and `node .claude/skills/floor-plan/check-editor.mjs cone`. Expected: FAIL.
- [ ] **Step 3: Implement** `resolveAims` and the new camera drawing.
  - The cone half-width is `len·tan(hfov/2)`.
  - The tick is drawn at the aimed distance, with width `2·d·tan(hfov/2)`.
  - The existing body glyph stays, scaled as today.
- [ ] **Step 4: Run** the whole suite. Expected: all PASS.
- [ ] **Step 5: Stage.**

---

### Task 4: Moves: start pose and drawing

**Files:** Modify `editor.html`, `check-editor.mjs`

**Interfaces:**
- Consumes: `resolveAims`, `data-cam` (Task 3); `__fp.moves` (Task 1).
- Produces: `moveStart(it): { x, z, rot }`, with values put through `r3`. The camera's own `x`, `z` and `rot` are where the move **ends**. Let `fwd = (sin r, −cos r)`, `right = (cos r, sin r)` and `T` = the aimed item.

| `move` | start |
|---|---|
| `dolly-in`, `crash-in` | pos − moveDist·fwd |
| `dolly-out` | pos + moveDist·fwd |
| `truck-right`, `side-track-right` | pos − moveDist·right |
| `truck-left`, `side-track-left` | pos + moveDist·right |
| `pan-left` | rot + moveDeg |
| `pan-right`, `whip-pan` | rot − moveDeg |
| `arc-left` (needs T) | pos rotated about T by moveDeg toward the camera's right; rot faces T |
| `arc-right`, `orbit` (180°), `orbit-360` (360°) (need T) | rotated toward the camera's left |
| anything else, or an arc without T | the end pose |

- Drawing is inside the camera's `[data-cam]` group:
  - Rail moves draw a two-line rail from start to end plus a 0.38-opacity ghost body at the start: `data-move="rail"`.
  - Pan and arc moves draw a dashed arc: `data-move="arc"`.
  - Any other non-static move draws a `<text data-move="tag">` holding the move's `name`.
- `__fp.moveStart`

- [ ] **Step 1: Add the checks.** For each case, the camera starts as the fixture's old camera at (0,2), rot 0. It uses moveDist 1 and moveDeg 30 unless a value is given.

```js
const ms = (page, props) => page.evaluate((p) => { const c = window.__fp.cams()[0]; for (const k in p) window.__fp.setProp(c.id, k, p[k]); return window.__fp.moveStart(window.__fp.cams()[0]) }, props)
{ name: 'move:rails-and-pans', fn: async (page) => {
  eq(await ms(page, { move: 'dolly-in' }), { x: 0, z: 3, rot: 0 }, 'dolly-in')
  eq(await ms(page, { move: 'dolly-out' }), { x: 0, z: 1, rot: 0 }, 'dolly-out')
  eq(await ms(page, { move: 'truck-right' }), { x: -1, z: 2, rot: 0 }, 'truck-right')
  eq(await ms(page, { move: 'truck-left' }), { x: 1, z: 2, rot: 0 }, 'truck-left')
  eq(await ms(page, { move: 'pan-left' }), { x: 0, z: 2, rot: 30 }, 'pan-left')
  eq(await ms(page, { move: 'pan-right' }), { x: 0, z: 2, rot: 330 }, 'pan-right')
} },
{ name: 'move:arcs', fn: async (page) => {
  const mara = await id(page, 'Mara')
  eq(await ms(page, { x: -1, aimAt: mara, move: 'arc-left', moveDeg: 90 }), { x: 1, z: 0, rot: 270 }, 'arc-left')
  eq(await ms(page, { move: 'arc-right' }), { x: -3, z: 0, rot: 90 }, 'arc-right')
} },
{ name: 'move:drawing', fn: async (page) => {
  const c = await page.evaluate(() => window.__fp.cams()[0].id)
  await ms(page, { move: 'dolly-in' }); eq(await page.locator(`[data-cam="${c}"] [data-move="rail"]`).count(), 1, 'rail')
  await ms(page, { move: 'pan-left' }); eq(await page.locator(`[data-cam="${c}"] [data-move="arc"]`).count(), 1, 'arc')
  await ms(page, { move: 'crane-up' }); eq(await page.locator(`[data-cam="${c}"] [data-move="tag"]`).textContent(), 'Crane up', 'tag')
  await ms(page, { move: 'arc-left' }); eq(await page.locator(`[data-cam="${c}"] [data-move="tag"]`).count(), 1, 'arc without target → tag')
} },
```

Comparisons use `near` per field (tolerance 1e-3). `eq` on objects compares with `JSON.stringify`, after rounding to 3 decimals.

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs move`. Expected: FAIL.
- [ ] **Step 3: Implement** `moveStart` and the move drawing. `setProp` accepts string fields: `label`, `move`, `aimAt`, `over`, `shot`, `sensor`, `aspect`, `words`.
- [ ] **Step 4: Run** the whole suite. Expected: all PASS.
- [ ] **Step 5: Stage.**

---

### Task 5: Shot words

**Files:** Modify `editor.html`, `check-editor.mjs`

**Interfaces:**
- Consumes: `__fp.moves`, `__fp.speedWords` (Task 1); `resolveAims` (Task 3).
- Produces:
  - `const SHOT_WORDS = { EWS: "Extreme wide shot", WS: "Wide shot", FS: "Full shot", MS: "Medium shot", MCU: "Medium close-up", CU: "Close-up", ECU: "Extreme close-up" }`.
  - `heightWord(it): string`:
    - `"high angle"` if height ≥ 2.4 or tilt ≤ −15
    - else `"low angle"` if height ≤ 0.9 or tilt ≥ 10
    - else `"eye level"`
  - `shotWords(it): string` is `<size or "Shot">` + (aim ? `" on " + label` : `" of the set"`) + (over ? `" over " + label + "'s shoulder"` : "") + `", " + lens + " mm, " + heightWord + "."` + (move prompt ? `" " + prompt` with `{speed}` → `speedWords.slow` : "").
  - `resolveAims()` also sets `words = shotWords(it)` on every camera whose `wordsAuto !== false`.
  - Setting `words` through `setProp` also sets `wordsAuto = false`.
  - `rewriteWords(id)` sets `wordsAuto = true` and refreshes.
- `__fp.words(it)` and `__fp.rewrite(id)`.

- [ ] **Step 1: Add the checks**

```js
{ name: 'words:auto-and-edited', fn: async (page) => {
  const [mara, oskar] = [await id(page, 'Mara'), await id(page, 'Oskar')]
  const w = (p) => page.evaluate((p) => { const c = window.__fp.cams()[0]; for (const k in p) window.__fp.setProp(c.id, k, p[k]); return window.__fp.cams()[0].words }, p)
  eq(await w({ lens: 35, shot: 'MS', aimAt: mara, over: oskar }), "Medium shot on Mara over Oskar's shoulder, 35 mm, eye level. The camera is locked off on a tripod and does not move.", 'MS OTS static')
  eq(await w({ shot: 'WS', aimAt: '', over: '', lens: 24, height: 2.6, move: 'dolly-in' }), 'Wide shot of the set, 24 mm, high angle. The camera slowly dollies forward toward the subject on a smooth track; the subject and the background stay in place.', 'WS dolly high')
  eq(await w({ shot: '', aimAt: mara, lens: 35, height: 0.6, move: 'static' }), 'Shot on Mara, 35 mm, low angle. The camera is locked off on a tripod and does not move.', 'no size, low')
  eq(await w({ words: 'My own words' }), 'My own words', 'edited'); eq(await w({ lens: 85 }), 'My own words', 'edit sticks')
  eq(await page.evaluate(() => { window.__fp.rewrite(window.__fp.cams()[0].id); const c = window.__fp.cams()[0]; return c.words === window.__fp.words(c) && c.wordsAuto }), true, 'rewrite')
} },
```

An empty string passed to `aimAt`, `over` or `shot` deletes the field.

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs words`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole suite. Expected: all PASS.
- [ ] **Step 5: Stage.**

---

### Task 6: Cameras panel and view state

**Files:** Modify `editor.html` (HTML: wrap `#props` in a right column `#side` and put `<div id="cams">` above it; CSS; an inline `<svg>` sprite with the mockup's `i-eye`, `i-eyeoff`, `i-solo`, `i-lock`, `i-unlock`, `i-trash`, `i-plus`, `i-camera` paths), `check-editor.mjs`

**Interfaces:**
- Consumes: `isCam`, `setProp`, `place` (Task 2); `data-cam` (Task 3).
- Produces:
  - `let V = { solo: null, camsOff: false }`, loaded from and saved to `KEY + "-view"`.
  - `renderCams(): void` is called from `render()`.
  - Each row is `[data-row="<id>"]` (class `sel` when selected, `off` when hidden). It shows a chip in `color`, the label, and `"<shot> · <lens> mm · <height.toFixed(2)> m"`, followed by buttons `[data-act="hide|solo|lock|remove"]`.
  - The footer has `[data-act="add|hideAll|removeAll"]`. `hideAll` reads "Show all" while `camsOff`.
- Behaviour:
  - Clicking a row selects its camera.
  - `hide` and `lock` toggle `hidden` and `locked` through `pushUndo`.
  - `solo` toggles `V.solo` to that id, or back to null. It is not in undo.
  - `remove` deletes the camera unless it is locked, in which case it shows the toast `"Unlock it first"`.
  - `add` arms a camera.
  - `hideAll` toggles `V.camsOff`.
  - `removeAll` makes one `pushUndo`, deletes the unlocked cameras, and shows the toast `"Removed N cameras — Ctrl+Z brings them back"`, adding `" · M locked kept"` when M > 0.
- Drawing:
  - No `[data-cam]` is drawn for a hidden camera, or for any camera while `camsOff`.
  - With `V.solo` set, the other cameras draw no `[data-cone]`.
  - A locked camera:
    - draws no rotate handle;
    - can't be dragged;
    - can't be nudged with the arrow keys or turned with `R`;
    - can't be deleted with Delete or Backspace, which shows the "Unlock it first" toast instead.
  - Placing a camera while `camsOff` sets `camsOff = false`.
- `__fp`:
  - `act(name, id?)` runs a row or footer action; `act("undo")` calls `undo()`.
  - `view` is a getter returning a copy of `V`.

- [ ] **Step 1: Add the checks**

```js
const cnt = (page, sel) => page.locator(sel).count()
{ name: 'panel:rows-and-hide', fn: async (page) => {
  const c = await page.evaluate(() => window.__fp.cams()[0].id)
  eq(await cnt(page, '#cams [data-row]'), 1, 'one row')
  await page.click(`#cams [data-row="${c}"] [data-act="hide"]`)
  eq(await cnt(page, '#sceneL [data-cam]'), 0, 'hidden not drawn'); eq(await page.locator(`#cams [data-row="${c}"]`).getAttribute('class'), 'row off', 'row off')
  await page.evaluate(() => window.__fp.act('undo')); eq(await cnt(page, '#sceneL [data-cam]'), 1, 'undo shows')
} },
{ name: 'panel:solo', fn: async (page) => {
  const b = await page.evaluate(() => window.__fp.place('camera', 3, 1).id); const a = await page.evaluate(() => window.__fp.cams()[0].id)
  await page.evaluate((a) => window.__fp.act('solo', a), a)
  eq(await cnt(page, `[data-cam="${a}"] [data-cone]`), 1, 'solo cone'); eq(await cnt(page, `[data-cam="${b}"] [data-cone]`), 0, 'others no cone')
  await page.evaluate((a) => window.__fp.act('solo', a), a); eq(await page.evaluate(() => window.__fp.view.solo), null, 'solo off')
} },
{ name: 'panel:lock', fn: async (page) => {
  const c = await page.evaluate(() => { const c = window.__fp.cams()[0]; window.__fp.act('lock', c.id); window.__fp.select(c.id); return c.id })
  await page.keyboard.press('Delete'); eq(await cnt(page, `#cams [data-row="${c}"]`), 1, 'Del blocked')
  eq(await page.locator('#toast').textContent(), 'Unlock it first', 'toast')
  const p = await toScreen(page, 0, 2); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 60, p.y); await page.mouse.up()
  near(await page.evaluate(() => window.__fp.cams()[0].x), 0, 1e-6, 'drag blocked')
} },
{ name: 'panel:remove-all-locked', fn: async (page) => {
  await page.evaluate(() => { window.__fp.place('camera', 2, 1); window.__fp.place('camera', 3, 1); window.__fp.act('lock', window.__fp.cams()[0].id) })
  await page.click('#cams [data-act="removeAll"]')
  eq(await page.evaluate(() => window.__fp.cams().length), 1, 'locked kept')
  eq(await page.locator('#toast').textContent(), 'Removed 2 cameras — Ctrl+Z brings them back · 1 locked kept', 'toast')
  await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.cams().length), 3, 'one undo')
} },
{ name: 'panel:hide-all-and-place', fn: async (page) => {
  await page.click('#cams [data-act="hideAll"]'); eq(await cnt(page, '#sceneL [data-cam]'), 0, 'all off')
  await page.reload(); await page.waitForFunction(() => window.__fp); eq(await page.evaluate(() => window.__fp.view.camsOff), true, 'view kept')
  await page.keyboard.press('c'); const p = await toScreen(page, 2, 1); await page.mouse.click(p.x, p.y)
  eq(await page.evaluate(() => window.__fp.view.camsOff), false, 'placing shows cameras')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs panel`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole suite. Expected: all PASS.
- [ ] **Step 5: Stage.**

---

### Task 7: Camera properties panel

**Files:** Modify `editor.html` (`renderProps` camera branch, `applyProp`, and a click handler for `[data-set]` and `[data-act="rewrite"]`), `check-editor.mjs`

**Interfaces:**
- Consumes: `setProp` (Task 2), `rewriteWords` (Task 5), `__fp.moves` (Task 1).
- Produces: the camera branch of `renderProps`, in this order:
  - Label `[data-k="label"]`, x, z, rot
  - Shot chips `[data-set="shot:EWS"]` through `[data-set="shot:ECU"]`; clicking the active chip clears it
  - `select[data-k="aimAt"]`: `""` ("—"), then every labelled item except this camera
  - `select[data-k="over"]`: `""`, then the `"mark"` kind items
  - Lens chips `[data-set="lens:<n>"]` from `LENSES`, plus `input[data-k="lens"]`
  - `select[data-k="sensor"]` and `select[data-k="aspect"]`
  - `input[data-k="height"]` and `input[data-k="tilt"]`
  - `select[data-k="move"]`, listing every move by `name`
  - `input[data-k="moveDist"]` (rail moves) or `input[data-k="moveDeg"]` (pan or arc), shown only for those moves
  - `textarea[data-k="words"]` and `[data-act="rewrite"]`
  - `[data-k="hidden"]` and `[data-k="locked"]` checkboxes
- A `SELECT` sends its string value through `setProp`. `""` deletes the field.
- A change to `move`, `aimAt` or `over` re-renders the panel even while it has focus, so the distance or angle field appears. To do that, clear `propsEl.dataset.for` before `changed()`.

- [ ] **Step 1: Add the checks**

```js
{ name: 'props:camera-panel', fn: async (page) => {
  const [c, mara, oskar] = [await page.evaluate(() => window.__fp.cams()[0].id), await id(page, 'Mara'), await id(page, 'Oskar')]
  await page.evaluate((c) => window.__fp.select(c), c)
  await page.click('#props [data-set="shot:MS"]'); await page.click('#props [data-set="lens:50"]')
  await page.selectOption('#props select[data-k="aimAt"]', mara); await page.selectOption('#props select[data-k="over"]', oskar)
  await page.selectOption('#props select[data-k="move"]', 'dolly-in'); eq(await cnt(page, '#props input[data-k="moveDist"]'), 1, 'dist field')
  const k = await page.evaluate(() => window.__fp.cams()[0])
  eq([k.shot, k.lens, k.aimAt, k.over, k.move], ['MS', 50, mara, oskar, 'dolly-in'], 'fields set')
  await page.fill('#props textarea[data-k="words"]', 'Hand-written'); eq(await page.evaluate(() => window.__fp.cams()[0].wordsAuto), false, 'edited')
  await page.click('#props [data-act="rewrite"]'); eq(await page.evaluate(() => window.__fp.cams()[0].wordsAuto), true, 'rewrite')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs props`. Expected: FAIL.
- [ ] **Step 3: Implement.** The help line under a camera keeps today's facing sentence.
- [ ] **Step 4: Run** the whole suite. Expected: all PASS.
- [ ] **Step 5: Stage.**

---

### Task 8: Export, Load JSON and a clean PNG

**Files:** Modify `editor.html` (`exportText`, `layoutFrom`, the `dlPng` handler split, the `mOk` handler), `check-editor.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `exportText()` writes these camera fields:
    - `lens`, `sensor`, `aspect`, `height`, `tilt`, `move`, `color`, `words`
    - `moveDist` for rail moves, `moveDeg` for pan and arc moves
    - `shot` if set
    - `aimAt` as the target's **label** plus `aimPoint: [x, z]`, and likewise `over` and `overPoint`
    - `wordsAuto: false` only when the words were edited
    - `hidden` and `locked` only when true
  - It appends this sentence verbatim to `conv`: `" Cameras: x,z,rot is where the shot ends and the move's start follows from move, moveDist and moveDeg; height = lens height above the floor in m; tilt in degrees, negative looks down; lens in mm on sensor and aspect (Blockout ids); aimAt and over are labels, aimPoint and overPoint their x,z; move is a Blockout shared camera-move id; words describe the shot; hidden cameras are still part of the plan."`
  - `layoutFrom(j)` maps `aimAt` and `over` labels back to ids after all items are made. With several matches it takes the one nearest `aimPoint` or `overPoint`. With none it drops the field.
  - `pngSvg(): string` holds the serialized SVG the PNG handler draws, so the PNG uses it.
- `__fp.loadJson(text)` (same as the modal's Load) and `__fp.pngSvg`.

- [ ] **Step 1: Add the checks**

```js
{ name: 'export:camera-fields', fn: async (page) => {
  const mara = await id(page, 'Mara')
  const j = await page.evaluate((m) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'aimAt', m); window.__fp.setProp(c.id, 'shot', 'MS'); return JSON.parse(window.__fp.exportText()) }, mara)
  const c = j.items.find((i) => 'camera' === i.type)
  eq([c.aimAt, c.aimPoint, c.shot, c.sensor, c.height, c.move], ['Mara', [-1, 0], 'MS', 'super35', 1.6, 'static'], 'fields')
  eq(j.convention.includes(' Cameras: x,z,rot is where the shot ends'), true, 'convention')
} },
{ name: 'export:duplicate-labels', fn: async (page) => {
  const mara = await id(page, 'Mara')
  const r = await page.evaluate((m) => { const fp = window.__fp; fp.setProp(fp.cams()[0].id, 'aimAt', m); fp.place('person', 3, 0); fp.setProp(fp.S.items.at(-1).id, 'label', 'Mara')
    fp.loadJson(fp.exportText()); const c = fp.cams()[0]; const t = fp.S.items.find((i) => i.id === c.aimAt); return [t.x, t.z] }, mara)
  eq(r, [-1, 0], 'nearest aimPoint')
} },
{ name: 'export:old-json-loads', fn: async (page) => {
  await page.evaluate(() => window.__fp.loadJson(JSON.stringify({ walls: [], items: [{ type: 'camera', label: 'Camera', x: 0, z: 0, rot: 0, lens: 24 }] })))
  eq(await page.evaluate(() => window.__fp.cams()[0].sensor), 'super35', 'defaults')
} },
{ name: 'export:png-without-cameras', fn: async (page) => {
  await page.evaluate(() => window.__fp.place('camera', 2, 1))
  await page.evaluate(() => window.__fp.act('hide', window.__fp.cams()[0].id)); eq((await page.evaluate(() => window.__fp.pngSvg())).split('data-cam=').length - 1, 1, 'one hidden')
  await page.evaluate(() => window.__fp.act('hideAll')); eq((await page.evaluate(() => window.__fp.pngSvg())).includes('data-cam='), false, 'clean plan')
} },
```

- [ ] **Step 2: Run** `node .claude/skills/floor-plan/check-editor.mjs export`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole suite. Expected: all PASS, about 20 checks.
- [ ] **Step 5: Stage.**

---

### Task 9: Skill notes, MODIFICATIONS and the real-canvas check

**Files:** Modify `.claude/skills/floor-plan/SKILL.md` and `MODIFICATIONS.md`; create `.maestro/floorplan-demo/floorplan-config.json`.

- [ ] **Step 1: Update `SKILL.md`**
  - **Files:** add `check-editor.mjs` ("run it after any change to `editor.html`").
  - **Step 3:** also say to run `node .claude/skills/floor-plan/check-editor.mjs` first.
  - **Step 5:** add camera fields, as the convention sentence describes them.
  - **Step 6:** build each camera as a Blockout camera:
    - position `(x, height, z)`
    - pan `= −rot·π/180`, because heading 0 is −Z, as in `headingOf` in `src/engine/path.ts`
    - tilt `= tilt·π/180`, positive looks up
    - focal length = lens; `sensorId` = sensor; the shot's aspect = aspect
    - the move preset = `move`, with the start pose rules from the convention
    - hidden cameras are built too
    - `words` go into the prompt package
  - **Rules:** "Hide all, then PNG, gives a plan without cameras".
- [ ] **Step 2: Add to `MODIFICATIONS.md`**, under "2026-12-14 · Floor plan drawn by Lior", one bullet: cameras pass 1 (cameras panel, Blockout optics, aim, moves, shot words, a clean PNG) and `check-editor.mjs`. Tooling only.
- [ ] **Step 3: Demo on this lane's canvas**
  - Copy the canvas `index.html` (the mockup) to `pro-mockup.html` in the same folder.
  - Write the demo config with `storageKey: "floorplan-pro-demo-v1"`, the test fixture's layout, and tabs `[{ href: "index.html", label: "Floor plan · cameras", on: true }, { href: "pro-mockup.html", label: "Pro mockup" }]`.
  - Run `node .claude/skills/floor-plan/make-editor.mjs .maestro/floorplan-demo/floorplan-config.json .maestro/canvas/1613a3b2-2077-4213-bf13-39ab289ab568/index.html`.
- [ ] **Step 4: Real-origin check**
  - Run `agent-browser --session blockout-floorplan` on `http://7ac2655070f0a1129dc86b17.localhost:47800/c/7ac2655070f0a1129dc86b17/index.html`. In Git Bash, set `MSYS_NO_PATHCONV=1`.
  - `errors` is empty.
  - Press `c` and click the plan; one more camera appears in `#cams [data-row]`.
  - `JSON.parse(__fp.exportText())` succeeds.
  - Take a screenshot to show Lior.
  - Then run `agent-browser --session blockout-floorplan close`.
- [ ] **Step 5: Run the whole suite one last time.** Run `node .claude/skills/floor-plan/check-editor.mjs`. Expected: all PASS, exit 0.
- [ ] **Step 6: Stage** `SKILL.md` and `MODIFICATIONS.md`.

The demo config lives under `.maestro/`, so it is not staged.
