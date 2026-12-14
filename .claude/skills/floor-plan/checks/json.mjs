// Fork addition (2026): floor-plan editor checks for the v2 JSON export and loading; see MODIFICATIONS.md.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { eq, id } from './lib.mjs'

const here = dirname(dirname(fileURLToPath(import.meta.url)))

/** Bakes test-config.json with `edit` applied to its layout, opens it in `page` and returns the export. */
async function baked(page, edit) {
  const tmp = mkdtempSync(join(tmpdir(), 'fp-bake-'))
  try {
    const cfg = JSON.parse(readFileSync(join(here, 'test-config.json'), 'utf8'))
    edit(cfg.layout)
    writeFileSync(join(tmp, 'c.json'), JSON.stringify(cfg))
    execFileSync(process.execPath, [join(here, 'make-editor.mjs'), join(tmp, 'c.json'), join(tmp, 'e.html')], { stdio: 'pipe' })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(pathToFileURL(join(tmp, 'e.html')).href)
    await page.waitForFunction(() => window.__fp, null, { timeout: 3000 }).catch(() => {})
    eq(errors, [], 'no page error')
    return await j(page)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const j = (page) => page.evaluate(() => JSON.parse(window.__fp.exportText()))

export default [
  { name: 'json:baked-openings', fn: async (page) => {
    const o = await baked(page, (l) => {
      l.items.push({ type: 'door', label: 'Door', x: 0, z: 3, w: 0.9, d: 0.3, rot: 0, wall: 2 })
      l.items.push({ type: 'window', label: 'Window', x: 4, z: 1, w: 1.2, d: 0.3, rot: 90 })
    })
    eq(o.items.find((i) => 'Door' === i.label).wall, 2, 'v2 door seated')
    eq(o.items.find((i) => 'Window' === i.label).wall, 1, 'v1 window seated')
  } },
  { name: 'json:v2-shape', fn: async (page) => {
    const o = await j(page)
    eq(Object.keys(o).slice(0, 4), ['floorplan', 'version', 'wallHeight', 'convention'], 'head')
    eq([o.version, o.wallHeight], [2, 3], 'v2')
    eq(o.convention.includes('v2: walls meet at shared ends'), true, 'convention')
    eq(o.rooms, [{ centre: [0, 0], area: 43.89, size: [7.7, 5.7] }], 'rooms')
    eq(o.items.find((i) => 'Table' === i.label).h, 0.75, 'h always')
    eq(Object.keys(o), ['floorplan', 'version', 'wallHeight', 'convention', 'walls', 'items', 'rooms', 'notes', 'strokes'], 'key order, no empty dims or axis')
    eq(['person', 'camera'].map((t) => 'h' in o.items.find((i) => t === i.type)), [false, false], 'cast and cameras carry no h')
  } },
  { name: 'json:refs', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('door', 0, 3))
    const [m, o] = await Promise.all([id(page, 'Mara'), id(page, 'Oskar')])
    await page.evaluate((ids) => { window.__fp.selectIds(ids); window.__fp.group(); window.__fp.setProp(ids[0], 'path', [{ x: -1, z: -2, rot: 45 }]) }, [m, o])
    const x = await j(page)
    eq(x.items.find((i) => 'door' === i.type).wall, 2, 'wall index')
    eq(x.items.filter((i) => 'g1' === i.group).length, 2, 'group')
    eq(x.items.find((i) => 'Mara' === i.label).path, [[-1, -2, 45]], 'path')
    eq(x.items.find((i) => 'Mara' === i.label).color, '#e58aa8', 'cast colour')
  } },
  { name: 'json:round-and-asset', fn: async (page) => {
    await page.evaluate(() => { window.__fp.place('barrel', 2, 2); window.__fp.setProp(window.__fp.S.items.at(-1).id, 'asset', 'prop.barrel') })
    const b = (await j(page)).items.find((i) => 'barrel' === i.type)
    eq([b.shape, b.h, b.asset], ['round', 0.8, 'prop.barrel'], 'barrel')
  } },
  { name: 'json:roundtrip', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('door', 0, 3))
    const [m, o] = await Promise.all([id(page, 'Mara'), id(page, 'Oskar')])
    await page.evaluate((ids) => {
      const f = window.__fp
      f.selectIds(ids); f.group(); f.setProp(ids[0], 'path', [{ x: -1, z: -2 }, { x: 1, z: -2, rot: 90 }])
      f.S.axis = { x1: -1, z1: 0, x2: 1, z2: 0, a: ids[0], b: ids[1], side: 1 }
      f.S.dims.push({ id: 'd1', x1: -4, z1: -3, x2: 4, z2: -3 })
      f.place('camera', 0, -2); f.S.walls[0].locked = true
    }, [m, o])
    const a = await page.evaluate(() => window.__fp.exportText())
    await page.evaluate((t) => window.__fp.loadJson(t), a)
    eq(await page.evaluate(() => window.__fp.exportText()), a, 'identical text')
    eq(await page.evaluate(() => { const f = window.__fp, ax = f.axis(); return [ax.a, ax.b].map((i) => f.S.items.find((x) => x.id === i).label) }), ['Mara', 'Oskar'], 'axis bound by label')
    eq(await page.evaluate(() => { const f = window.__fp, d = f.S.items.find((i) => 'door' === i.type); return f.S.walls.findIndex((w) => w.id === d.wall) }), 2, 'door seated on its wall')
  } },
  { name: 'json:old-saved-drawing', seed: { 'fp-check-v1': JSON.stringify({ walls: [{ id: 'w1', x1: 0, z1: 0, x2: 2, z2: 0, t: 0.3 }], items: [{ id: 'e1', type: 'table', label: 'T', x: 1, z: 1, w: 1.2, d: 0.8, rot: 0 }], strokes: [], notes: [] }) }, fn: async (page) => {
    const o = await j(page)
    eq([o.walls.length, o.items.length, o.dims, o.axis], [1, 1, undefined, undefined], 'loads, no empty v2 arrays')
  } },
  { name: 'json:v1-file-loads', fn: async (page) => {
    await page.evaluate(() => window.__fp.loadJson(JSON.stringify({ floorplan: 'old', walls: [{ x1: 0, z1: 0, x2: 4, z2: 0, t: 0.2 }], items: [{ type: 'person', label: 'Mara', x: 1, z: 1, rot: 0 }, { type: 'pillar', label: 'P', x: 2, z: 2, w: 0.5, d: 0.5, rot: 0, shape: 'round' }], notes: [], strokes: [] })))
    const o = await j(page)
    eq([o.walls.length, o.items[0].color, o.items[1].shape, o.items[1].h], [1, '#e58aa8', 'round', 0.75], 'v1 loads, unknown round piece kept')
  } },
  { name: 'json:v1-openings-seat', fn: async (page) => {
    await page.evaluate(() => window.__fp.loadJson(JSON.stringify({ walls: [{ x1: -3, z1: 2, x2: 3, z2: 2, t: 0.3 }], items: [{ type: 'door', label: 'Door', x: 1.02, z: 2.04, w: 1.1, d: 0.32, rot: 180 }, { type: 'window', label: 'Free', x: 0, z: 0, w: 1.3, d: 0.32, rot: 0 }] })))
    const r = await page.evaluate(() => window.__fp.S.items.map((i) => [i.label, !!i.wall, i.x, i.z, i.rot]))
    eq(r, [['Door', true, 1.02, 2, 180], ['Free', false, 0, 0, 0]], 'a v1 door on a wall is seated; a free one is not')
  } },
]
