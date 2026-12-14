// Fork addition (2026): floor-plan editor checks for cast symbols, name pills and walking marks; see MODIFICATIONS.md.

import { cnt, eq, id, toScreen } from './lib.mjs'

const pathOf = (page, m) => page.evaluate((m) => window.__fp.S.items.find((i) => i.id === m).path, m)

export default [
  { name: 'cast:config-mark-exports-as-cast', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('agatha', 1, 1))
    const a = JSON.parse(await page.evaluate(() => window.__fp.exportText())).items.find((i) => 'agatha' === i.type)
    eq([a.kind, a.color, 'h' in a], ['mark', '#5b7fa6', false], 'kind, colour, no height')
  } },
  { name: 'cast:symbol', fn: async (page) => {
    const m = await id(page, 'Mara')
    eq(await page.getAttribute(`#svg [data-id="${m}"] [data-sym="actor"] circle`, 'fill'), '#e58aa8', 'cast colour')
    eq(await page.textContent(`#svg [data-pill="${m}"]`), 'MARA', 'pill')
    const o = await id(page, 'Oskar')
    eq(await page.getAttribute(`#svg [data-id="${o}"] [data-sym="actor"] circle`, 'fill'), '#8a96a8', 'no colour falls back')
  } },
  { name: 'cast:path-tool', fn: async (page) => {
    await page.keyboard.press('k')
    for (const [x, z] of [[-1, 0], [-1, -2], [1, -2]]) {
      const p = await toScreen(page, x, z)
      await page.mouse.click(p.x, p.y)
    }
    await page.keyboard.press('Escape')
    const m = await id(page, 'Mara')
    eq(await pathOf(page, m), [{ x: -1, z: -2 }, { x: 1, z: -2 }], 'path')
    eq(await page.$$eval('#svg [data-pmark] text', (t) => t.map((x) => x.textContent)), ['2', '3'], 'numbers')
    eq(await cnt(page, `#svg path[data-route="${m}"]`), 1, 'route')
    eq(await page.evaluate((m) => [window.__fp.markFacing(m, 0), window.__fp.markFacing(m, 1)], m), [0, 90], 'faces travel')
    await page.keyboard.press('Control+z')
    eq((await pathOf(page, m)).length, 1, 'undo per mark')
  } },
  { name: 'cast:path-needs-actor-enter-ends', fn: async (page) => {
    await page.keyboard.press('k')
    let p = await toScreen(page, 2, 2)
    await page.mouse.click(p.x, p.y)
    eq(await page.textContent('#toast'), 'Click an actor first', 'toast')
    p = await toScreen(page, 1, 0)
    await page.mouse.click(p.x, p.y)
    p = await toScreen(page, 2, 1)
    await page.mouse.click(p.x, p.y)
    await page.keyboard.press('Enter')
    p = await toScreen(page, 3, 1)
    await page.mouse.click(p.x, p.y)
    eq(await pathOf(page, await id(page, 'Oskar')), [{ x: 2, z: 1 }], 'enter ended the path')
  } },
  { name: 'cast:mark-drag-delete', fn: async (page) => {
    const m = await id(page, 'Mara')
    await page.evaluate((m) => window.__fp.setProp(m, 'path', [{ x: -1, z: -2 }, { x: 1, z: -2, rot: 180 }]), m)
    eq(await page.evaluate((m) => window.__fp.markFacing(m, 1), m), 180, 'stored facing')
    const a = await toScreen(page, -1, -2), b = await toScreen(page, -2, -2)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.up()
    eq((await pathOf(page, m))[0], { x: -2, z: -2 }, 'dragged')
    eq(await page.evaluate(() => [window.__fp.sel.kind, window.__fp.sel.i]), ['pmark', 0], 'mark selected')
    await page.keyboard.press('Delete')
    eq((await pathOf(page, m)).length, 1, 'deleted')
    eq(await page.evaluate(() => window.__fp.S.items.some((i) => 'Mara' === i.label)), true, 'actor kept')
  } },
  { name: 'cast:marks-follow-copies', fn: async (page) => {
    const m = await id(page, 'Mara')
    await page.evaluate((m) => { window.__fp.setProp(m, 'path', [{ x: -1, z: -2 }]); window.__fp.select(m) }, m)
    await page.keyboard.press('ArrowRight')
    eq(await pathOf(page, m), [{ x: -1, z: -2 }], 'nudging one actor leaves its marks')
    await page.keyboard.press('Control+d')
    eq(await page.evaluate(() => window.__fp.S.items.at(-1).path), [{ x: -0.5, z: -1.5 }], 'copy carries its marks')
    await page.evaluate(() => window.__fp.setLayer('cast', 'show', false))
    eq([await cnt(page, '#svg [data-pmark]'), await cnt(page, '#svg [data-route]')], [0, 0], 'cast layer hides marks')
  } },
]
