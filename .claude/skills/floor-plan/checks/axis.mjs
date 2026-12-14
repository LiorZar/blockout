// Fork addition (2026): floor-plan editor checks for the 180° line; see MODIFICATIONS.md.

import { cnt, eq, id, toScreen } from './lib.mjs'

const drawAxis = async (page, from = [-1, 0], to = [1, 0]) => {
  await page.keyboard.press('x')
  const a = await toScreen(page, from[0], from[1]), b = await toScreen(page, to[0], to[1])
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 4 })
  await page.mouse.up()
}
const crossing = async (page) => JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.filter((i) => i.crossesLine).map((i) => i.label)

export default [
  { name: 'axis:between-actors', fn: async (page) => {
    await drawAxis(page)
    const ax = await page.evaluate(() => window.__fp.axis())
    eq([ax.a, ax.b, ax.side], [await id(page, 'Mara'), await id(page, 'Oskar'), 1], 'bound, safe side from Camera')
    await page.evaluate(() => window.__fp.setProp(window.__fp.S.items.find((i) => 'Oskar' === i.label).id, 'z', 1))
    eq(await page.evaluate(() => [window.__fp.axis().x2, window.__fp.axis().z2]), [1, 1], 'follows Oskar')
    eq(await cnt(page, '#svg [data-axis]'), 1, 'drawn')
  } },
  { name: 'axis:free-points-replace-undo', fn: async (page) => {
    await drawAxis(page, [-3, 2], [3, 2])
    eq(await page.evaluate(() => { const a = window.__fp.axis(); return [a.x1, a.z1, a.x2, a.z2, a.a, a.b] }), [-3, 2, 3, 2, undefined, undefined], 'free ends')
    await drawAxis(page)
    eq(await page.evaluate(() => window.__fp.axis().z1), 0, 'replaced')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.axis().z1), 2, 'undo restores the old line')
  } },
  { name: 'axis:crossing', fn: async (page) => {
    await drawAxis(page)
    await page.evaluate(() => window.__fp.place('camera', 0, -2))
    eq(await cnt(page, '#svg [data-cross]'), 1, 'badge')
    eq(await cnt(page, '#cams .cross'), 1, 'row tag')
    eq(await crossing(page), ['Cam A'], 'exported')
    await page.evaluate(() => window.__fp.select('axis'))
    await page.click('#props [data-act="flip-side"]')
    eq(await crossing(page), ['Camera'], 'flipped')
  } },
  { name: 'axis:select-delete', fn: async (page) => {
    await drawAxis(page)
    await page.keyboard.press('v')
    const p = await toScreen(page, -2.5, 0)
    await page.mouse.click(p.x, p.y)
    eq(await page.evaluate(() => window.__fp.sel && window.__fp.sel.kind), 'axis', 'click selects the line')
    await page.keyboard.press('Delete')
    eq([await page.evaluate(() => window.__fp.axis()), await cnt(page, '#svg [data-axis]')], [null, 0], 'deleted')
  } },
]
