#!/usr/bin/env node
// Fork addition (2026): builds the floor-plan skill's editor page from a config; see MODIFICATIONS.md.
/**
 * node .claude/skills/floor-plan/make-editor.mjs <config.json> <out.html>
 *
 * Writes editor.html with the config baked in. The config needs `title` and
 * `storageKey` (unique per plan: the drawing is kept in the browser under it).
 * Optional: `fileStem`, `layout` (the starting plan, in the editor's own
 * export format), `room` ([width, depth] for "Empty room"), `plates`
 * ([{ label, src }], images beside the page), `tabs` ([{ href, label, on }]),
 * `help` (one line of HTML for this plan), `types` (extra pieces, listed
 * under "This plan"; `kind: "mark"` types join the cast), `cast`
 * ([{ name, color }]), `moves` and `speedWords` (default: Blockout's shared
 * camera-move table, src/engine/camera-moves.json).
 *
 * The page's script is the files in src/, joined in PARTS order into one
 * inline script; three.js is inlined as text for the 3D and Lens views.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [cfgPath, outPath] = process.argv.slice(2)
if (!cfgPath || !outPath) {
  console.error('usage: node make-editor.mjs <config.json> <out.html>')
  process.exit(2)
}
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
for (const key of ['title', 'storageKey']) {
  if (!cfg[key]) {
    console.error(`config is missing "${key}"`)
    process.exit(2)
  }
}
const here = dirname(fileURLToPath(import.meta.url))
const movesPath = join(here, '../../../src/engine/camera-moves.json')
let table = null
if (!cfg.moves || !cfg.speedWords) {
  try {
    table = JSON.parse(readFileSync(movesPath, 'utf8'))
  } catch (err) {
    console.warn(`no camera-move table at ${movesPath} (${err.message}); baking Static only`)
  }
}
if (!cfg.moves) cfg.moves = table ? table.moves.map(({ id, name, prompt }) => ({ id, name, prompt })) : [{ id: 'static', name: 'Static', prompt: 'The camera is locked off on a tripod and does not move.' }]
if (!cfg.speedWords) cfg.speedWords = table ? table.speedWords : { slow: 'slowly', medium: 'steadily', fast: 'rapidly' }
const tpl = readFileSync(join(here, 'editor.html'), 'utf8')
for (const slot of ['/*FP_CONFIG*/', '/*FP_JS*/', '/*FP_THREE*/']) {
  if (!tpl.includes(slot)) {
    console.error(`editor.html has no ${slot} slot`)
    process.exit(1)
  }
}
const PARTS = ['core', 'model', 'symbols', 'draw', 'panels', 'input', 'sheet', 'view3d', 'api']
const js = PARTS.map((p) => readFileSync(join(here, 'src', p + '.js'), 'utf8')).join('\n')
const three = readFileSync(join(here, '../../../node_modules/three/build/three.module.min.js'), 'utf8')
if (/<\/script/i.test(three)) throw new Error('three.module.min.js contains </script')
const json = JSON.stringify(cfg).replace(/</g, '\\u003c')
writeFileSync(outPath, tpl.replace('/*FP_CONFIG*/', () => json).replace('/*FP_THREE*/', () => three).replace('/*FP_JS*/', () => js))
const layout = cfg.layout || {}
console.log(`wrote ${outPath}: ${(layout.walls || []).length} walls, ${(layout.items || []).length} items, ${(cfg.plates || []).length} plates, ${cfg.moves.length} moves, ${PARTS.length} parts`)
