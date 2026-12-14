// Fork addition (2026): floor-plan editor checks for multi-selection, align, groups and lock; see MODIFICATIONS.md.

import { eq, id, near, toScreen } from './lib.mjs'

const ids3 = (page) => Promise.all(['Mara', 'Oskar', 'Table'].map((l) => id(page, l)))
const items = (page, ids) => page.evaluate((ids) => ids.map((k) => window.__fp.S.items.find((x) => x.id === k)), ids)

export default [
  { name: 'select:box', fn: async (page) => {
    const a = await toScreen(page, -3, -2.5), b = await toScreen(page, 2, 1)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    eq(await page.evaluate(() => window.__fp.sel.ids.slice().sort()), (await ids3(page)).sort(), 'three inside')
    const c = await toScreen(page, 3, 2.5)
    await page.mouse.click(c.x, c.y)
    eq(await page.evaluate(() => window.__fp.sel), null, 'click on empty clears')
  } },
  { name: 'select:shift', fn: async (page) => {
    const m = await toScreen(page, -1, 0), o = await toScreen(page, 1, 0)
    await page.mouse.click(m.x, m.y)
    await page.keyboard.down('Shift')
    await page.mouse.click(o.x, o.y)
    eq(await page.evaluate(() => window.__fp.sel.ids.length), 2, 'added')
    await page.mouse.click(o.x, o.y)
    await page.keyboard.up('Shift')
    eq(await page.evaluate(() => window.__fp.sel.kind), 'item', 'toggled off')
  } },
  { name: 'select:drag-moves-all', fn: async (page) => {
    const [m, o] = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
    const a = await toScreen(page, -1, 0), b = await toScreen(page, -1, 1)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    eq((await items(page, [m, o])).map((i) => [i.x, i.z]), [[-1, 1], [1, 1]], 'both moved')
    await page.keyboard.press('Control+z')
    eq((await items(page, [m, o])).map((i) => i.z), [0, 0], 'one undo')
  } },
  { name: 'select:move-rotate-delete', fn: async (page) => {
    const [m, o] = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
    await page.keyboard.press('r')
    eq((await items(page, [m, o])).map((i) => [i.x, i.z, i.rot]), [[0, -1, 90], [0, 1, 90]], 'rotated about centre')
    await page.keyboard.press('ArrowRight')
    eq((await items(page, [m, o])).map((i) => i.x), [0.05, 0.05], 'nudged together')
    await page.keyboard.press('Delete')
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'person' === i.type).length), 0, 'deleted')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'person' === i.type).length), 2, 'one undo')
  } },
  { name: 'select:duplicate-all', fn: async (page) => {
    const [m, o] = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
    await page.keyboard.press('Control+d')
    eq(await page.evaluate(() => window.__fp.S.items.filter((i) => 'person' === i.type).map((i) => [i.x, i.z])), [[-1, 0], [1, 0], [-0.5, 0.5], [1.5, 0.5]], 'copies offset')
    eq(await page.evaluate(() => window.__fp.sel.ids.length), 2, 'copies selected')
  } },
  { name: 'select:align-space', fn: async (page) => {
    const ids = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), ids)
    await page.evaluate(() => window.__fp.align('align-t'))
    eq((await items(page, ids)).map((i) => Math.round((i.z - i.d / 2) * 1000) / 1000), [-1.9, -1.9, -1.9], 'tops equal')
    await page.evaluate((t) => window.__fp.setProp(t, 'x', 0.6), ids[2])
    await page.evaluate((ids) => window.__fp.selectIds(ids), ids)
    await page.evaluate(() => window.__fp.space('space-x'))
    const xs = (await items(page, ids)).map((i) => i.x).sort((a, b) => a - b)
    eq(xs, [-1, 0, 1], 'even spacing')
    await page.keyboard.press('Control+z')
    near((await items(page, ids))[2].x, 0.6, 0.001, 'one undo')
  } },
  { name: 'select:group', fn: async (page) => {
    const [m, o] = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
    await page.keyboard.press('Control+g')
    eq((await items(page, [m, o])).map((i) => !!i.group && i.group), (await items(page, [m, m])).map((i) => i.group), 'same group id')
    await page.keyboard.press('Escape')
    const p = await toScreen(page, -1, 0)
    await page.mouse.click(p.x, p.y)
    eq(await page.evaluate(() => window.__fp.sel.ids.length), 2, 'click selects group')
    await page.keyboard.press('Escape')
    await page.keyboard.down('Alt')
    await page.mouse.click(p.x, p.y)
    await page.keyboard.up('Alt')
    eq(await page.evaluate(() => window.__fp.sel.kind), 'item', 'alt selects one')
    await page.evaluate((ids) => window.__fp.selectIds(ids), [m, o])
    await page.keyboard.press('Control+Shift+g')
    eq((await items(page, [m, o])).map((i) => i.group), [undefined, undefined], 'ungrouped')
  } },
  { name: 'select:lock-any', fn: async (page) => {
    const t = await id(page, 'Table')
    await page.evaluate((t) => window.__fp.select(t), t)
    await page.keyboard.press('l')
    eq((await items(page, [t]))[0].locked, true, 'locked')
    await page.keyboard.press('ArrowRight')
    eq((await items(page, [t]))[0].x, 0, 'not nudged')
    eq(await page.textContent('#toast'), 'Unlock it first', 'toast')
    await page.keyboard.press('Delete')
    eq((await items(page, [t])).length, 1, 'not deleted')
  } },
  { name: 'select:ctrl-a', fn: async (page) => {
    await page.keyboard.press('Control+a')
    eq(await page.evaluate(() => window.__fp.sel.ids.length), 8, '4 walls + 4 items')
  } },
  { name: 'select:toolbar', fn: async (page) => {
    await page.evaluate(() => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))
    eq(await page.$$eval('#selbar [data-sb]', (b) => b.map((x) => x.dataset.sb)), ['rotate', 'dup', 'lock', 'del'], 'single')
    await page.evaluate(() => window.__fp.select(window.__fp.cams()[0].id))
    eq(await page.$$eval('#selbar [data-sb]', (b) => b.map((x) => x.dataset.sb)), ['rotate', 'dup', 'hide', 'lock', 'del'], 'camera')
    const ids = await ids3(page)
    await page.evaluate((ids) => window.__fp.selectIds(ids), ids)
    eq(await page.$$eval('#selbar [data-sb]', (b) => b.map((x) => x.dataset.sb)), ['rotate', 'dup', 'lock', 'del', 'align-l', 'align-c', 'align-r', 'align-t', 'align-m', 'align-b', 'space-x', 'space-z', 'group'], 'multi')
    eq(await page.textContent('#hint'), '3 selected · drag to move · Ctrl+G groups', 'multi hint')
    await page.click('#selbar [data-sb="del"]')
    eq(await page.evaluate(() => window.__fp.S.items.length), 1, 'toolbar delete')
  } },
]
