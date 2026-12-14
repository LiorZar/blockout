// Fork addition (2026): floor-plan editor checks for dimensions, overall sizes and room areas; see MODIFICATIONS.md.

import { cnt, eq, toScreen } from './lib.mjs'

const clickAt = async (page, x, z) => {
  const p = await toScreen(page, x, z)
  await page.mouse.click(p.x, p.y)
}

export default [
  { name: 'measure:dim-tool', fn: async (page) => {
    await page.keyboard.press('m')
    await clickAt(page, -4, -3)
    const p = await toScreen(page, 1, -3)
    await page.mouse.move(p.x, p.y)
    eq(await page.textContent('#tmpL text'), '5.00 m', 'live length')
    await clickAt(page, 4, -3)
    eq(await page.evaluate(() => window.__fp.dims().map((d) => [d.x1, d.z1, d.x2, d.z2])), [[-4, -3, 4, -3]], 'kept, snapped to wall ends')
    eq(await page.textContent('#svg [data-dim] text'), '8.00', 'length')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.dims().length), 0, 'one undo')
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(400)
    await page.reload()
    await page.waitForFunction(() => window.__fp)
    eq(await page.evaluate(() => window.__fp.dims().length), 1, 'saved')
  } },
  { name: 'measure:escape-cancels', fn: async (page) => {
    await page.keyboard.press('m')
    await clickAt(page, -1, 1)
    await page.keyboard.press('Escape')
    await clickAt(page, 1, 1)
    eq(await page.evaluate(() => window.__fp.dims().length), 0, 'nothing made')
    eq(await page.evaluate(() => window.__fp.tool), 'dim', 'tool kept')
  } },
  { name: 'measure:select-drag-delete', fn: async (page) => {
    await page.keyboard.press('m')
    await clickAt(page, -2, 1)
    await clickAt(page, 2, 1)
    await page.keyboard.press('v')
    const a = await toScreen(page, 0, 1), b = await toScreen(page, 0, 1.5)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    eq(await page.evaluate(() => window.__fp.dims().map((d) => [d.z1, d.z2])), [[1.5, 1.5]], 'dragged')
    eq(await page.evaluate(() => window.__fp.sel.kind), 'dim', 'selected')
    await page.keyboard.press('Delete')
    eq(await page.evaluate(() => window.__fp.dims().length), 0, 'deleted')
  } },
  { name: 'measure:overall', fn: async (page) => {
    eq(await page.textContent('#svg [data-overall="w"] text'), '8.30', 'width')
    eq(await page.textContent('#svg [data-overall="d"] text'), '6.30', 'depth')
  } },
  { name: 'measure:rooms', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.rooms()), [{ centre: [0, 0], area: 43.89, size: [7.7, 5.7] }], 'room')
    eq(await page.textContent('#svg [data-room]'), '7.70 × 5.70 m · 43.9 m²', 'label')
    await page.evaluate(() => { window.__fp.addWall(4, -3, 6, -3, 0.3); window.__fp.addWall(0, -3, 0, 3, 0.3) })
    eq(await page.evaluate(() => window.__fp.rooms().map((r) => [r.centre, r.area, r.size]).sort()), [[[-2, 0], 21.09, [3.7, 5.7]], [[2, 0], 21.09, [3.7, 5.7]]].sort(), 'split room, stub ignored')
    await page.evaluate(() => window.__fp.setLayer('dims', 'show', false))
    eq([await cnt(page, '#svg [data-room]'), await cnt(page, '#svg [data-overall]')], [0, 0], 'dims layer hides them')
  } },
]
