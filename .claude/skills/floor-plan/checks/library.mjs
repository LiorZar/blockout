// Fork addition (2026): floor-plan editor checks for the piece library, cast list and plan symbols; see MODIFICATIONS.md.

import { eq, id, near, toScreen } from './lib.mjs'

export default [
  { name: 'library:count', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.library().length), 45, '44 pieces + Bracelet box')
    eq(await page.getAttribute('#libSearch', 'placeholder'), 'Search 45 pieces…', 'placeholder')
    eq(await page.locator('#lib .chips button').first().textContent(), 'This plan', 'plan chip first')
  } },
  { name: 'library:search', fn: async (page) => {
    await page.fill('#libSearch', 'chair')
    eq(await page.locator('#lib .tiles button:visible').allTextContents(), ['Table + 4 chairs', 'Chair', 'Armchair'], 'matches')
  } },
  { name: 'library:category', fn: async (page) => {
    await page.click('#lib .chips button[data-cat="Outdoor"]')
    eq(await page.locator('#lib .tiles button:visible').allTextContents(), ['Vehicle', 'Cart', 'Tree', 'Rock'], 'outdoor')
    await page.click('#lib .chips button[data-cat="Outdoor"]')
    eq(await page.locator('#lib .tiles button:visible').count(), 45, 'second click shows all again')
  } },
  { name: 'library:arm-and-place', fn: async (page) => {
    await page.click('#lib .tiles button[data-type="bed"]')
    eq(await page.evaluate(() => window.__fp.armed), 'bed', 'armed')
    const p = await toScreen(page, 2, 1)
    await page.mouse.click(p.x, p.y)
    const b = await page.evaluate(() => window.__fp.S.items.find((i) => 'bed' === i.type))
    eq([b.w, b.d, b.h], [1.4, 2, 0.5], 'size')
    near(b.x, 2, 0.05, 'x')
  } },
  { name: 'library:cast', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.castList().map((c) => c.name)), ['Mara', 'Guard', 'Agatha'], 'cast list')
    eq(await page.evaluate(() => window.__fp.S.items.find((i) => 'Mara' === i.label).color), '#e58aa8', 'colour on load')
    await page.click('#castList button[data-cast="Mara"]')
    eq(await page.evaluate(() => window.__fp.sel.id), await id(page, 'Mara'), 'selects existing')
    await page.click('#castList button[data-cast="Guard"]')
    const p = await toScreen(page, 3, -1)
    await page.mouse.click(p.x, p.y)
    const g = await page.evaluate(() => window.__fp.S.items.find((i) => 'Guard' === i.label))
    eq([g.type, g.color], ['person', '#9bbf6a'], 'placed guard')
  } },
  { name: 'library:config-types', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.library().filter((p) => 'This plan' === p.cat).map((p) => p.label)), ['Bracelet box'], 'plan pieces')
    eq(await page.locator('#lib .tiles button[data-type="agatha"]').count(), 0, 'cast marks are not pieces')
  } },
  { name: 'library:symbols', fn: async (page) => {
    const bad = await page.evaluate(() => window.__fp.library().filter((p) => !/data-sym="/.test(window.__fp.symbol(p.type))).map((p) => p.type))
    eq(bad, [], 'every piece has a symbol')
    eq(await page.evaluate(() => /data-sym="door"/.test(window.__fp.symbol('door'))), true, 'door symbol')
    const t = await id(page, 'Table')
    eq(await page.locator(`#svg [data-id="${t}"] [data-sym="table"]`).count(), 1, 'plan draws the symbol')
  } },
]
