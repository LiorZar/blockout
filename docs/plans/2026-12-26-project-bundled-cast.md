# Proposal: Project-Bundled Cast Characters & Held Props

**Date:** 2026-12-26  
**Status:** Implemented  
**Goal:** Let every `.blockout` project carry its own custom rigged characters (`person.mocap.<key>`) and custom held props (`prop.custom.<key>`) so opening or rendering a scene on any PC, Mac, or Colab VM **never** falls back to grey mannequins or placeholder boxes.

---

## 1. Why Grey Fallbacks Happen Today

- Custom characters (`person.mocap.agatha`, `person.mocap.rock`, …) and custom held props (`prop.custom.wooden_sword`, `prop.custom.rock_kite`, …) currently resolve **only** from machine-local `<config dir>/mixamo/manifest.json` (`%APPDATA%\Blockout\mixamo\` on Windows, `~/.config/blockout/mixamo/` on macOS/Linux).
- Opening a `.blockout` project on a fresh machine or a Colab seat that only has the base Mixamo clips (`y-bot.fbx`, `x-bot.fbx`, `clips/*.fbx`) causes:
  1. `mocapStandIn()` to silently downgrade every `person.mocap.<key>` into a grey studio mannequin.
  2. `buildAsset()` to silently downgrade every `prop.custom.<key>` into a 1.7 m grey placeholder box.
- In contrast, static set meshes and props (`assets/pg-ground.glb`, `assets/hawk.glb`) already travel inside `<Project>.blockout/assets/` via `Entity.sourceFile` and `window.blockout.readProjectFile(projectFolder, rel)` — so they never fall back to grey on any machine.

---

## 2. Proposed Architecture

### A. On-Disk Project Layout (Reusing Existing Project-Folder Model)

```
TLP Ep1 Sc5.blockout/
  project.json
  assets/               # existing static set & prop GLBs
  sounds/               # existing audio clips
  cast/                 # NEW: project-bundled rigged characters & held props
    agatha.glb
    akila.glb
    rock.glb
    leaf.glb
    practice-soldier-1.glb
    practice-soldier-2.glb
    practice-soldier-3.glb
    wooden-sword.glb
    rock-kite-shield.glb
    leaf-buckler.glb
```

*(Full 7-character + 4-prop cast is ~11.4 MB — smaller than Scene 5's existing `assets/` folder. Proprietary Mixamo FBX motion clips `clips/*.fbx` and Y Bot / X Bot stay in the machine/VM Mixamo library and are never copied into projects or git.)*

### B. Schema Addition (`ProjectDoc.cast`, Optional & Backward-Compatible)

Reuse the existing `MocapManifestCharacter` and `MocapManifestProp` definitions from `src/shared/mocap-library.ts`:

```ts
export interface ProjectCast {
  /** Project-relative paths under cast/ (e.g. "cast/agatha.glb"). */
  characters?: MocapManifestCharacter[]
  /** Project-relative paths under cast/ (e.g. "cast/wooden-sword.glb"). */
  props?: MocapManifestProp[]
}
```

Added as optional `cast?: ProjectCast` on `ProjectDoc` (`src/engine/types.ts` + validated/migrated safely in `src/engine/schema.ts`, defaulting to `undefined` for older projects).

### C. Scoped Loading & Precedence (`src/renderer/mocap/library.ts` + `store.ts`)

Split registered custom bodies & props into two scopes (`global` from `<config dir>/mixamo/manifest.json` vs `project` from `doc.cast`):

1. **Global library load (once at app startup):** Loads `y-bot.fbx`, `x-bot.fbx`, all `clips/*.fbx`, and any machine-local custom entries into `scope: 'global'`.
2. **Project cast load (whenever a project opens or switches):**
   - Calls `clearProjectCast()` — drops only `scope: 'project'` templates, engine rigs, custom weapons, and fight-worker entries (all 125 sampled clips stay cached in memory!).
   - Reads each `doc.cast.characters` and `doc.cast.props` file via existing `window.blockout.readProjectFile(projectFolder, entry.file)` IPC (already path-jailed to `projectFolder`, works identically on Windows, macOS, and Colab Linux).
   - Registers them with `scope: 'project'`, relays them to `fight-worker.ts`, and triggers `onMocapLoaded` (`SceneManager.swapMocapVisuals()`).
3. **Precedence:** Project `doc.cast` wins over same-key machine-local `manifest.json` entries. Machine-local entries still act as fallback for legacy projects without `doc.cast`.
   - Two different projects can safely define different outfits or versions of `person.mocap.agatha` without clobbering each other globally.

### D. Hard Anti-Grey-Fallback Guard (Fail Loudly, Never Export Grey)

1. **Await both loaders:** `exportShot`, `exportStillAtPlayhead`, `exportAnimatic`, `add_entity`, `hold_weapon`, and `stage_fight` wait on `Promise.all([mocapReady(), projectCastReady()])`.
2. **Missing-cast detector (`missingCast(scene)`):** Pure check listing every `person.mocap.<key>` not present in `mocapRig()` and every `prop.custom.<key>` not present in `weaponSpec()`.
3. **Editor UI:** Shows a non-blocking red/amber banner in the viewport (*"Missing cast models: person.mocap.agatha — open Pack Cast or check cast/"*) and includes `missingCast` in `get_state` and `check_motion`.
4. **Exports (default strict):** `exportShot`, `exportStillAtPlayhead`, and `exportAnimatic` **refuse to export** if `missingCast(scene).length > 0` (throwing an error naming the missing asset IDs and expected `cast/<file>` path), unless explicitly overridden with `allowFallback: true`.
   - Result: It becomes structurally impossible for a Colab render or local export to silently produce grey mannequins.

### E. Authoring & Migration Workflow

1. **Import directly into project (`import_cast_character` / `import_custom_prop` MCP + Library buttons):** Copies the chosen `.glb` into `<Project>.blockout/cast/`, appends metadata to `doc.cast`, registers live, and commits in one undo step (matching `import_model` → `assets/` and `add_sound` → `sounds/`).
2. **One-click migration (`pack_project_cast` MCP + File menu):** Scans all `person.mocap.*` and `prop.custom.*` referenced by the open project, copies their GLBs from `<config dir>/mixamo/` (or a provided source folder) into `<Project>.blockout/cast/`, writes `doc.cast`, and saves. Re-running updates bundled GLBs when a cast lane ships a revised model (e.g., `cast agatha`'s upgraded face).

---

## 3. Impact on Workflows & Implementation Scope

- **Colab / M6 renders:** Runners no longer need `--cast-dir` or temp `manifest.json` overlays — syncing `Project.blockout/` + `art: { mocap: ["mixamo"] }` (base clips only) is sufficient, and missing cast fails fast with a clear error instead of wasting GPU time rendering grey figures.
- **Installed Blockout (Lior's PC / Mac):** Opening `TLP Ep1 Sc5.blockout` works immediately with zero `%APPDATA%\Blockout\mixamo\manifest.json` edits.
- **Estimated implementation footprint:** ~350 LOC across `src/engine/types.ts`, `schema.ts`, `mocap/registry.ts`, `weapons.ts`, `src/renderer/mocap/library.ts`, `store.ts`, `fight-worker.ts`, `export/exporter.ts`, `control/handler.ts`, plus unit & Playwright round-trip tests. Zero breaking changes to existing `.blockout` files.
