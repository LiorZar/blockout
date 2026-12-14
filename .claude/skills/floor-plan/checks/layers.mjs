// Fork addition (2026): floor-plan editor checks for the layers panel; see MODIFICATIONS.md.

import { cnt, eq, id, toScreen } from './lib.mjs'

export default [
  { name: 'layers:rows', fn: async (page) => {
    eq(await page.$$eval('#layers [data-layer]', (r) => r.map((x) => x.dataset.layer)), ['walls', 'furniture', 'cast', 'cameras', 'dims', 'notes', 'trace'], 'rows')
    eq(await page.$$eval('#layers [data-layer="cast"] [data-la]', (b) => b.map((x) => x.dataset.la)), ['show', 'lock'], 'buttons')
  } },
  { name: 'layers:hide', fn: async (page) => {
    const t = await id(page, 'Table')
    await page.evaluate((t) => window.__fp.select(t), t)
    await page.click('#layers [data-layer="furniture"] [data-la="show"]')
    eq(await cnt(page, `#svg [data-id="${t}"]`), 0, 'not drawn')
    eq(await page.evaluate(() => window.__fp.sel), null, 'selection dropped')
    eq(JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.some((i) => 'Table' === i.label), true, 'still exported')
    await page.reload()
    await page.waitForFunction(() => window.__fp)
    eq(await page.evaluate(() => window.__fp.layers().furniture.show), false, 'persisted')
    eq(await cnt(page, `#svg [data-id="${t}"]`), 0, 'still hidden after reload')
  } },
  { name: 'layers:hide-walls', fn: async (page) => {
    await page.evaluate(() => window.__fp.setLayer('walls', 'show', false))
    eq([await cnt(page, '#wallsL path[data-run]'), await cnt(page, '#svg [data-kind="wall"]')], [0, 0], 'no wall drawn or hittable')
  } },
  { name: 'layers:lock-excludes', fn: async (page) => {
    await page.click('#layers [data-layer="cast"] [data-la="lock"]')
    const m = await toScreen(page, -1, 0)
    await page.mouse.click(m.x, m.y)
    eq(await page.evaluate(() => window.__fp.sel), null, 'click passes through')
    eq(await cnt(page, `#svg [data-id="${await id(page, 'Mara')}"]`), 1, 'still drawn')
    await page.keyboard.press('Control+a')
    const ids = await page.evaluate(() => window.__fp.sel.ids || [window.__fp.sel.id])
    eq(ids.includes(await id(page, 'Mara')), false, 'ctrl+a skips locked')
    const a = await toScreen(page, -3, -2.5), b = await toScreen(page, 2, 1)
    await page.keyboard.press('Escape')
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    eq(await page.evaluate(() => window.__fp.sel.kind), 'item', 'box select skips locked cast')
  } },
]
