# Floor plan ⇄ Blockout converter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two control/MCP commands, `apply_floor_plan` and `get_floor_plan`, that build a Blockout scene from floor-plan JSON (v1 or v2) and read it back with an exact round trip.

**Architecture:** The logic is a pure engine module, `src/engine/floor-plan.ts`. It applies a plan to a cloned scene and reads a plan back from a scene. Ownership is recorded in `Scene.floorPlan`, which follows the Drama Director's pattern of a stored doc, stable keys and one undo step. Two params-sized assets carry the geometry: `set.wall` and `set.block`. A thin renderer store wrapper and two handler cases expose the commands.

**Tech Stack:** TypeScript, Vitest (node env, `@engine` / `@renderer` aliases), three.js builders, Electron control RPC, `mcp/tools.json`.

**Spec:** `docs/plans/2026-12-14-floor-plan-pro-design.md` (section "Into Blockout").

## Global Constraints

- Blockout code style: 2 spaces, single quotes, no semicolons, as in the surrounding files.
- **Engine purity:** `src/engine/` must not import DOM, three or Electron.
- **Determinism:** nothing on the `state(t)` path may use `Math.random()`, `Date.now()` or carried state.
- Every document change goes through `store.mutate`, and an apply is one undo step.
- **Schema change:** update `engine/types.ts`, `engine/schema.ts` (migration) and the schema round-trip test. Never break `parseProject`.
- **File notices:**
  - a changed upstream file gets `// Modified … in 2026; see MODIFICATIONS.md.` (keep the existing one if present);
  - a new file gets `// Fork addition (2026): …; see MODIFICATIONS.md.`
- Plan axes: `rotationY = −rot·π/180`, `pan = −rot·π/180`, `tilt = tilt·π/180`, `height` = the camera mark's y.
- Opening cuts:
  - door, `ddoor`, `sdoor`: 0–2.1 m;
  - arch: 0–2.4 m;
  - window: 0.9–2.1 m.
- Seat map: chair → `furniture.chair`, stool → `furniture.stool`, bench → `prop.bench`, sofa → `furniture.couch`, armchair → `furniture.armchair`. Cast → `person.man` unless the item has `asset`.
- Clamps: focal 8–400, tilt ±89.9°. Walk pace 1.4 m/s. Arc mark step ≤ 30°.
- Round trip: numbers to 0.001 (m, and degrees for rot and tilt).
- **Done means:** `typecheck`, `lint`, `test` and `build` pass, and `smoke` passes, because engine/ is touched. All of it runs on Colab L4 (`project: "blockout"`).
- Never commit; stage only.

## Review Focus

1. **A plan re-applied after Lior moved a table in Blockout:** the table's moved pose is overwritten by the plan's pose. That is the plan winning, by design. Entities the plan doesn't own are never touched. → Task 2, `re-apply reconciles`.
2. **A lens outside Blockout's range** (4 mm or 1200 mm): the shot uses 8 or 400, a warning names the camera, and `get_floor_plan` still returns the plan's lens. → Task 2, `lens clamp keeps the plan value`.
3. **An arc with no `aimAt`, or a dolly with `moveDist` 0:** the shot is static at the end pose, with a warning for the arc and none for the dolly. → Task 2, `arc without target`.
4. **A malformed plan** (a number, a string that isn't JSON, or walls that aren't an array): the command fails with a clear message and the doc is unchanged. → Task 3, `bad input changes nothing`.
5. **An opening whose `wall` index is out of range:** no cut, and the opening is kept in the doc with a warning. → Task 2, `bad wall index`.

---

### Task 1: `set.wall` and `set.block` assets

**Files:**
- Create: `src/engine/set-kit.ts`, `src/renderer/viewport/set-kit.ts`, `tests/unit/set-kit.test.ts`
- Modify:
  - `src/engine/assets.ts` (two catalog entries after `prim.stairs`);
  - `src/renderer/viewport/builders.ts` (a branch before the `env.` branch, as `OPEN_ROAD` does);
  - `src/renderer/panels/Library.tsx` (`THUMBS`: `'set.wall': '🧱'`, `'set.block': '⬛'`);
  - `src/engine/prompt-scene.ts` (`PRIMITIVE_SHAPES['set.block'] = 'block'`).

**Interfaces:**
- Produces, in `@engine/set-kit`:
  - `SET_WALL = 'set.wall'`, `SET_BLOCK = 'set.block'`.
  - `interface WallCut {at: number; w: number; bottom: number; top: number}` and `interface WallBox {x0: number; x1: number; y0: number; y1: number}`.
  - `parseCuts(s: string | number | undefined): WallCut[]` and `formatCuts(c: WallCut[]): string`. The format is `"at,w,bottom,top;…"`, numbers to 3 dp, `""` for none.
  - `wallPieces(length: number, height: number, cuts: WallCut[]): WallBox[]`. Along local x from −L/2 to L/2, it returns:
    - full-height segments between gaps, in x order;
    - then for each gap a lintel `y0 = top … height` when top < height;
    - and a sill `0 … bottom` when bottom > 0.

    Gaps are clamped to the wall, and zero-width pieces are dropped.
  - `wallParams(p): {length, thickness, height, cuts}` and `blockParams(p): {w, d, h, shape: 'box' | 'cylinder'}`, with defaults 1/0.3/3/"" and 1/1/0.75/'box'.
- Catalog:
  - `A('set.wall', 'Set wall', 'environment', 3, 1, 0, 'static', 'a wall')`;
  - `A('set.block', 'Set block', 'primitives', 0.75, 0.5, 0, 'static', 'a block')`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/set-kit.test.ts`:

```ts
expect(wallPieces(4, 3, [])).toEqual([{ x0: -2, x1: 2, y0: 0, y1: 3 }])
expect(wallPieces(4, 3, [{ at: 0, w: 1, bottom: 0, top: 2.1 }])).toEqual([
  { x0: -2, x1: -0.5, y0: 0, y1: 3 }, { x0: 0.5, x1: 2, y0: 0, y1: 3 }, { x0: -0.5, x1: 0.5, y0: 2.1, y1: 3 }])
expect(wallPieces(4, 3, [{ at: 1, w: 1, bottom: 0.9, top: 2.1 }])).toEqual([
  { x0: -2, x1: 0.5, y0: 0, y1: 3 }, { x0: 1.5, x1: 2, y0: 0, y1: 3 },
  { x0: 0.5, x1: 1.5, y0: 2.1, y1: 3 }, { x0: 0.5, x1: 1.5, y0: 0, y1: 0.9 }])
expect(wallPieces(4, 3, [{ at: 1.8, w: 1, bottom: 0, top: 2.1 }])[0]).toEqual({ x0: -2, x1: 1.3, y0: 0, y1: 3 }) // clamped at the end
expect(formatCuts(parseCuts('0,1,0,2.1;1.2,0.8,0.9,2.1'))).toBe('0,1,0,2.1;1.2,0.8,0.9,2.1')
expect(parseCuts(undefined)).toEqual([])
expect(assetSpec('set.wall').category).toBe('environment'); expect(assetSpec('set.block').category).toBe('primitives')
```

- [ ] **Step 2: Run on Colab.** All app tests run on the L4 VM (Lior's choice): `vm_sync`, then `vm_run` with command `cd /content/Blockout && npx vitest run tests/unit/set-kit.test.ts`. Expected: FAIL, "Cannot find module '@engine/set-kit'".
- [ ] **Step 3: Implement.**
  - `src/engine/set-kit.ts` as in Interfaces, plus the catalog entries.
  - `src/renderer/viewport/set-kit.ts`:
    - `setWallGroup(params)` builds one `BoxGeometry` per `WallBox`, `x1−x0 × y1−y0 × thickness`, centred at `((x0+x1)/2, (y0+y1)/2, 0)`, in the grey set material that `prim.wall` uses.
    - `setBlockGroup(params)` builds a box, or a cylinder of radius `w/2` scaled to `d/w` on z, with its base at y 0.
  - `builders.ts`:
    ```
    if (assetId === SET_WALL) { const g = setWallGroup(params); return { group: g, height: wallParams(params).height, setTint: makeSetTint(g) } }
    ```
    and the same for `SET_BLOCK` with `h`.
- [ ] **Step 4: Run on Colab** with the same command. Expected: PASS.
- [ ] **Step 5: Stage** with `git add` on the files above.

### Task 2: Engine converter

**Files:**
- Create:
  - `src/engine/floor-plan.ts`;
  - `tests/unit/floor-plan.test.ts`;
  - `tests/fixtures/floorplan-armory-v1.json`, a copy of `.maestro/tlp-scene4/floorplan-lior-v3.json` (Lior's real v1 plan with 20 items).
- Modify:
  - `src/engine/types.ts`: add `FloorPlanDoc` and `Scene.floorPlan?`;
  - `src/engine/schema.ts`: in `migrateProject`, delete `scene.floorPlan` unless it is an object with an object `plan`, an object `ids` and an object `shotIds`;
  - `tests/unit/schema.test.ts`: the round-trip test also carries a `floorPlan`.

**Interfaces:**
- Consumes: `@engine/set-kit` (Task 1). `createEntity`, `createShot`, `createActorMark` and `createCameraMark` from `@engine/schema`. `SENSORS` and `ASPECT_RATIOS` from `@engine/camera`.
- Produces:
  - `types.ts`: `interface FloorPlanDoc {plan: Record<string, unknown>; ids: Record<string, string>; shotIds: Record<string, string>}` and `Scene.floorPlan?: FloorPlanDoc`.
  - `floor-plan.ts`:
    - `type PlanV2 = Record<string, unknown> & {version: 2; walls: PlanWall[]; items: PlanItem[]; wallHeight: number}`. Write out `PlanWall` and `PlanItem` with the spec's JSON v2 fields.
    - `normalizePlan(input: unknown): PlanV2`. It accepts an object or JSON text, and throws `Error('plan must be a floor-plan JSON object or text')` for anything else. It sets `version: 2` and `wallHeight` (default 3) and rounds every number to 0.001. Unknown fields are kept.
    - `applyFloorPlan(scene: Scene, input: unknown): {scene: Scene; result: ApplyResult}`. It returns a reconciled `structuredClone`, and the input scene is never mutated.
    - `interface ApplyResult {entities: number; walls: number; cast: number; shots: number; warnings: string[]}`.
    - `getFloorPlan(scene: Scene): PlanV2`.
    - `planKey(item, all): string` gives `type:label#n`; walls use `wall#i`.
    - `PLAN_ID = (sceneId, key) => sceneId + '-fp-' + encodeURIComponent(key)`.
- Rules are the spec's "Into Blockout" section:
  - Camera move start poses use SKILL.md step 6's `moveStart` table, ported to TS as `planMoveStart(cam, items)`.
  - The end mark is at `shot.duration`.
  - Cast marks go into `scene.blocking[0]`.
  - `trackEntityId` is set only for an aimed cast member that has a path.
  - `shot.notes = words`.
  - Warnings, as exact strings:
    - `Unknown type "<type>" built as a block.` — only for a type with no `w`/`d`; otherwise silent.
    - `<label>: lens <n> mm clamped to <m> mm.`
    - `<label>: tilt clamped to ±89.9°.`
    - `<label>: <move> needs Aim at; built static.`
    - `<label>: wall index <i> out of range; no cut.`

- [ ] **Step 1: Write the failing tests** in `tests/unit/floor-plan.test.ts`. Fixture `A` is inline:
  - the 4-wall 8 × 6 loop of `.claude/skills/floor-plan/test-config.json`, t 0.3;
  - a door `{type: 'door', x: 0, z: 3, w: 1.1, d: 0.3, rot: 0, wall: 2}`;
  - a window on wall 0;
  - a table (h 0.75) and a chair;
  - Mara `{type: 'person', color: '#e58aa8', path: [[-1, -2], [1, -2, 90]]}`;
  - three cameras:
    - "Cam A": static, aimAt Mara, lens 50;
    - "Cam B": dolly-in, moveDist 1.2;
    - "Cam C": arc-left, moveDeg 45, aimAt Mara;
  - a note, a dim and an axis.

  ```ts
  it('round trip is exact', () => { const s = createProject('T').scenes[0]!; expect(getFloorPlan(applyFloorPlan(s, A).scene)).toEqual(normalizePlan(A)) })
  it('armory v1 round trip', () => { /* same with tests/fixtures/floorplan-armory-v1.json */ })
  it('walls are set.wall with cuts', () => { const w = byKey('wall#2'); expect(w.assetId).toBe('set.wall'); expect(w.params).toEqual({ length: 8, thickness: 0.3, height: 3, cuts: '0,1.1,0,2.1' }); expect(w.transform.position).toEqual({ x: 0, y: 0, z: 3 }) })
  it('seats and blocks', () => { expect(byLabel('Chair').assetId).toBe('furniture.chair'); expect(byLabel('Table').params).toEqual({ w: 1.2, d: 0.8, h: 0.75, shape: 'box', type: 'table' }) })
  it('cast path becomes timed marks', () => { const m = track('Mara').marks; expect(m.map((k) => k.time)).toEqual([0, 2 / 1.4, 2 / 1.4 + 2 / 1.4].map(r3)); expect(m[2]!.arriveHeading).toBeCloseTo(-Math.PI / 2) })
  it('one shot per camera', () => { const sh = shots(); expect(sh.map((x) => x.cameraName)).toEqual(['Cam A', 'Cam B', 'Cam C']); expect(sh[1]!.camera.marks.map((k) => k.position.z)).toEqual([camB.z + 1.2, camB.z]); expect(sh[2]!.camera.marks.length).toBe(3); expect(sh[2]!.camera.trackEntityId).toBe(byLabel('Mara').id) })
  it('lens clamp keeps the plan value', () => { /* lens 1200 → mark focal 400, warning 'Cam A: lens 1200 mm clamped to 400 mm.', round trip lens 1200 */ })
  it('arc without target', () => { /* arc-left, no aimAt → 1 mark, warning 'Cam C: arc-left needs Aim at; built static.' */ })
  it('bad wall index', () => { /* door wall: 9 → no cut, warning, door kept in getFloorPlan */ })
  it('re-apply reconciles', () => { /* apply A; push a non-owned prop.crate; move Table; apply A without Table plus a crate item → Table entity gone, crate item entity added, Mara id unchanged, Cam A shot id unchanged, non-owned crate untouched */ })
  it('reads a scene with no plan', () => { /* person.man labelled Ana (color #5cc8d6) with marks, prop.crate, shot with one mark → items [{type:'person', label:'Ana', color:'#5cc8d6', path:[…]}, {type:'other', asset:'prop.crate', …}, {type:'camera', …}] */ })
  ```

  Add to `schema.test.ts`: a scene with `floorPlan: {plan: {version: 2}, ids: {}, shotIds: {}}` survives serialize → parse, and `floorPlan: 5` is dropped by `parseProject`.
- [ ] **Step 2: Run on Colab** `cd /content/Blockout && npx vitest run tests/unit/floor-plan.test.ts tests/unit/schema.test.ts`. Expected: FAIL, missing module and missing migration.
- [ ] **Step 3: Implement** `src/engine/floor-plan.ts`, the `types.ts` field and the migration in `schema.ts`.
  - Read-back rules:
    - `rot = norm360(-rotationY * 180 / π)`, rounded to 0.001 (a −0 becomes 0);
    - wall ends = centre ± (length/2)·(cos a, sin a) with `a = −rotationY`;
    - camera end pose = the last mark;
    - focal or tilt equal to the clamped stored value → the stored value.
- [ ] **Step 4: Run on Colab**, the same two files. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 3: Commands, store wrapper and docs

**Files:**
- Create: `src/renderer/floor-plan-store.ts`, `tests/unit/floor-plan-rpc.test.ts`
- Modify:
  - `src/renderer/control/handler.ts`: two `case`s at 4-space indent, plus `apply_floor_plan` in `involvesBots`;
  - `mcp/tools.json`;
  - `AGENTS.md` (fork tool table);
  - `mcp/README.md` (tool table);
  - `MODIFICATIONS.md`.

**Interfaces:**
- Consumes: `applyFloorPlan` and `getFloorPlan` from Task 2. `DramaStoreApi` (`{scene(), sceneId, mutate}`) from `@renderer/drama-store`.
- Produces:
  - `applyFloorPlanIn(api: DramaStoreApi, input: unknown): ApplyResult`. It throws `'No active scene.'` without a scene. It runs one `api.mutate('agent: apply floor plan', doc => replace the active scene by the converter's scene)`.
  - `getFloorPlanIn(api): PlanV2`.
- tools.json:
  - `apply_floor_plan`, title "Build the set from a floor plan". `plan` has `{"type": ["object", "string"], "description": "The floor-plan JSON (v1 or v2) from the floor-plan editor's Copy for Claude, as an object or text."}`. `required: ["plan"]`, `additionalProperties: false`. `annotations: {"destructiveHint": true}`.
  - `get_floor_plan`, title "Read the set as a floor plan", no params, `annotations: {"readOnlyHint": true}`.

- [ ] **Step 1: Write the failing tests** in `floor-plan-rpc.test.ts`, using the `registerControlHandler` stub pattern from `tests/unit/fight-offthread.test.ts:249-278`:

```ts
const r = await rpc('apply_floor_plan', { plan: JSON.stringify(A) })
expect(r.ok).toBe(true); expect(r.data).toMatchObject({ walls: 4, cast: 1, shots: 3 })
expect((await rpc('get_floor_plan', {})).data).toEqual(normalizePlan(A))
useStore.getState().undo(); expect(useStore.getState().doc).toEqual(before)          // one undo step
const bad = await rpc('apply_floor_plan', { plan: 5 })
expect(bad).toEqual({ ok: false, error: 'plan must be a floor-plan JSON object or text' }); expect(useStore.getState().doc).toEqual(before)
```

  `tests/unit/mcp-catalog.test.ts` must keep passing, since cases and catalog must match.
- [ ] **Step 2: Run on Colab** `cd /content/Blockout && npx vitest run tests/unit/floor-plan-rpc.test.ts tests/unit/mcp-catalog.test.ts`. Expected: FAIL, unknown action.
- [ ] **Step 3: Implement** the store wrapper, the cases (`requireDoc()`, then the store functions with `{scene: () => s.scene(), sceneId: s.sceneId, mutate: s.mutate}`), the catalog entries and the docs rows.
  - The MODIFICATIONS.md bullet goes under "2026-12-14 · Floor plan drawn by Lior" and names the new and changed files.
- [ ] **Step 4: Run on Colab**, the same two files. Expected: PASS.
- [ ] **Step 5: Stage.**

### Task 4: Full verify on Colab L4

**Files:** none new.

- [ ] **Step 1:** Use the L4 VM opened before Task 1, or open one:

  ```
  vm_list {project: "blockout", orchestrator: "floorplan-pro"}
  vm_open {project: "blockout", orchestrator: "floorplan-pro", machine: "LIOR-PC", tier: "l4", idleMinutes: 120}
  ```

  Then `vm_sync` and run its bash line from `D:\Git\Blockout` in the background.
- [ ] **Step 2:** Run `vm_run` with name `verify`, then with name `smoke`. Watch each line in the background.
  - Expected: `verify` exits 0 (typecheck, lint, all tests, build), and `smoke` exits 0.
  - If a heavy unrelated test times out under contention, re-run that file alone and note it.
- [ ] **Step 3:** Fix and re-sync until both are green. Report the job ids and the last lines.
- [ ] **Step 4:** Ask Lior before `vm_close`.
