// Fork addition (2026): floor-plan editor checks for the printable sheet; see MODIFICATIONS.md.

import { cnt, eq } from './lib.mjs'

export default [
  { name: 'sheet:open-defaults', fn: async (page) => {
    await page.click('#sheetB')
    eq(await page.isVisible('#sheet'), true, 'open')
    eq(await page.$$eval('#sheet input[data-so]', (c) => c.map((x) => x.checked)), [true, true, true, false, false, false], 'defaults')
    eq(await page.getAttribute('#sheetPage svg', 'data-scale'), '50', 'scale')
    const t = (await page.$$eval('#sheetPage #sheetTitle text', (x) => x.map((e) => e.textContent))).join(' ')
    eq([t.includes('Scale 1:50'), t.includes('Floor plan check fixture'), t.includes('Drawn: Lior'), /\d{4}-\d\d-\d\d/.test(t)], [true, true, true, true], 'title block')
    eq((await page.textContent('#sheetLegend')).includes('Mara'), true, 'cast in the legend')
  } },
  { name: 'sheet:toggles', fn: async (page) => {
    await page.click('#sheetB')
    await page.uncheck('#sheet input[data-so="cast"]')
    eq(await cnt(page, '#sheetPage [data-sym="actor"]'), 0, 'no cast')
    await page.check('#sheet input[data-so="cams"]')
    eq(await cnt(page, '#sheetPage [data-sym="camera"]'), 1, 'cameras')
    eq((await page.textContent('#sheetLegend')).includes('Camera · 24 mm'), true, 'legend row')
    await page.uncheck('#sheet input[data-so="set"]')
    eq(await cnt(page, '#sheetPage .wall'), 0, 'no set')
  } },
  { name: 'sheet:paper-subtitle-close', fn: async (page) => {
    await page.click('#sheetB')
    await page.selectOption('#sheetPaper', 'A3')
    eq(await page.getAttribute('#sheetPage svg', 'viewBox'), '0 0 420 297', 'A3')
    await page.fill('#sheetSub', 'Scene 4 · armory')
    eq((await page.textContent('#sheetTitle')).includes('Scene 4 · armory'), true, 'subtitle')
    await page.keyboard.press('k')
    eq(await page.evaluate(() => window.__fp.tool), 'select', 'keys do not reach the plan')
    await page.click('#sheetClose')
    eq(await page.isVisible('#sheet'), false, 'closed')
  } },
  { name: 'sheet:png', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.sheetPng({ paper: 'A4', set: true, cast: true, dims: true })), { type: 'image/png', w: 1782, h: 1260 }, 'A4 at 6 px/mm')
  } },
  { name: 'sheet:print-css', fn: async (page) => {
    eq(await page.evaluate(() => [...document.styleSheets].some((s) => [...s.cssRules].some((r) => r.media && 'print' === r.media.mediaText && /#app/.test(r.cssText)))), true, 'print hides the app')
  } },
]
