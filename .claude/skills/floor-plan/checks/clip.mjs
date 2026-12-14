// Fork addition (2026): floor-plan editor checks for copy, cut and paste between plans; see MODIFICATIONS.md.

import { eq } from './lib.mjs'

const fire = (page, type, text) => page.evaluate(([type, text]) => {
  const dt = new DataTransfer()
  if (text) dt.setData('text/plain', text)
  document.dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true }))
  return dt.getData('text/plain')
}, [type, text])
const selTable = (page) => page.evaluate(() => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))

export default [
  { name: 'clip:copy-format', fn: async (page) => {
    await selTable(page)
    const j = JSON.parse(await fire(page, 'copy'))
    eq([j.floorplanClip, j.items.length, j.items[0].type, j.walls, j.notes, j.strokes, j.dims], [2, 1, 'table', [], [], [], []], 'clip')
    eq(await page.evaluate(() => JSON.parse(window.__fp.copy()).items[0].label), 'Table', 'api copy')
  } },
  { name: 'clip:paste-offset-undo', fn: async (page) => {
    await selTable(page)
    const t = await fire(page, 'copy')
    await fire(page, 'paste', t)
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'table' === i.type).map((i) => [i.x, i.z])), [[0, -1.5], [0.5, -1]], 'offset copy')
    eq(await page.evaluate(() => window.__fp.sel.id === window.__fp.S.items.at(-1).id), true, 'paste selected')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'table' === i.type).length), 1, 'one undo')
  } },
  { name: 'clip:cut', fn: async (page) => {
    await selTable(page)
    const t = await fire(page, 'cut')
    eq(JSON.parse(t).items[0].label, 'Table', 'cut text')
    eq(await page.evaluate(() => window.__fp.S.items.some((i) => 'table' === i.type)), false, 'removed')
    await fire(page, 'paste', t)
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'table' === i.type).map((i) => [i.x, i.z])), [[0, -1.5]], 'pasted in place')
  } },
  { name: 'clip:remap-camera', fn: async (page) => {
    const clip = JSON.stringify({ floorplanClip: 2, walls: [], items: [{ id: 'p1', type: 'person', label: 'Ivo', x: 2, z: 1, w: 0.5, d: 0.5, rot: 0 }, { id: 'c1', type: 'camera', label: 'Camera', x: 3, z: 2, w: 0.5, d: 0.5, rot: 0, lens: 35, aimAt: 'p1', over: 'gone' }], notes: [], strokes: [], dims: [] })
    await fire(page, 'paste', clip)
    const r = await page.evaluate(() => { const c = window.__fp.cams().at(-1), p = window.__fp.S.items.find((i) => 'Ivo' === i.label); return [c.label, c.aimAt === p.id, c.over, p.x, p.z, p.id !== 'p1', window.__fp.sel.ids.length] })
    eq(r, ['Cam A', true, undefined, 2, 1, true, 2], 'new label, aim remapped, unknown over dropped, coords kept')
  } },
  { name: 'clip:ignore-foreign', fn: async (page) => {
    const n = await page.evaluate(() => window.__fp.S.items.length)
    await fire(page, 'paste', 'hello')
    await fire(page, 'paste', '{"walls":[]}')
    eq(await page.evaluate(() => window.__fp.S.items.length), n, 'unchanged')
    eq(await page.evaluate(() => window.__fp.paste('nope')), false, 'api false')
  } },
]
