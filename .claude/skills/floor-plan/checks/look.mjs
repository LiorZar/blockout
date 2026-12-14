// Fork addition (2026): floor-plan editor checks for the shell: tool rail, hint, status, scale bar, menus; see MODIFICATIONS.md.

import { eq } from './lib.mjs'

export default [
  { name: 'look:rail', fn: async (page) => {
    eq(await page.$$eval('#rail button[data-tool]', (b) => b.map((x) => x.dataset.tool)), ['select', 'pan', 'wall', 'room', 'door', 'window', 'camera', 'actor', 'path', 'axis', 'dim', 'pen', 'text', 'trace'], 'order')
    eq(await page.getAttribute('#rail button[data-tool="room"]', 'title'), 'Room · B', 'tooltip')
    await page.click('#rail button[data-tool="door"]')
    eq(await page.evaluate(() => window.__fp.armed), 'door', 'door button arms a door')
    eq(await page.getAttribute('#rail button[data-tool="door"]', 'class'), 'on', 'door button lit')
  } },
  { name: 'look:keys', fn: async (page) => {
    for (const [k, t] of [['w', 'wall'], ['b', 'room'], ['h', 'pan'], ['k', 'path'], ['x', 'axis'], ['m', 'dim'], ['v', 'select']]) {
      await page.keyboard.press(k)
      eq(await page.evaluate(() => window.__fp.tool), t, k)
    }
    await page.keyboard.press('d')
    eq(await page.evaluate(() => window.__fp.armed), 'door', 'd arms door')
    await page.keyboard.press('Escape')
    await page.keyboard.press('a')
    eq(await page.evaluate(() => window.__fp.armed), 'person', 'a arms actor')
    await page.keyboard.press('Escape')
    await page.keyboard.press('/')
    eq(await page.evaluate(() => document.activeElement.id), 'libSearch', '/ focuses search')
  } },
  { name: 'look:hint', fn: async (page) => {
    eq(await page.textContent('#hint'), 'Select · click a piece · drag empty space to box-select', 'idle hint')
    await page.evaluate(() => window.__fp.select(window.__fp.cams()[0].id))
    eq(await page.textContent('#hint'), 'Camera · drag to move · round handle aims · C adds a camera', 'camera hint')
    await page.keyboard.press('Escape')
    await page.keyboard.press('b')
    eq((await page.textContent('#hint')).startsWith('Room · drag from corner to corner'), true, 'room hint')
    eq(await page.isVisible('#wallT'), true, 'thickness field in the hint')
    await page.keyboard.press('p')
    eq([await page.isVisible('#wallT'), await page.isVisible('#penC')], [false, true], 'pen colour in the hint')
  } },
  { name: 'look:status', fn: async (page) => {
    const s = await page.textContent('#status')
    eq(s.includes('snap 5 cm · zoom'), true, 'snap: ' + s)
    eq(s.includes('1 camera · 2 cast · 1 piece'), true, 'counts: ' + s)
    eq(s.includes('saved in this browser'), true, 'saved')
  } },
  { name: 'look:scalebar', fn: async (page) => {
    const s = await page.evaluate(() => window.__fp.scaleBar())
    eq([1, 2, 5, 10, 20, 50].includes(s.m), true, 'round length ' + s.m)
    eq(80 <= s.px && s.px <= 160, true, 'px ' + s.px)
    eq(await page.textContent('#scalebar'), s.m + ' m', 'label')
  } },
  { name: 'look:export-menu', fn: async (page) => {
    eq(await page.isVisible('#dlJson'), false, 'closed')
    await page.click('#exportB')
    eq(await page.isVisible('#dlJson'), true, 'open')
    await page.mouse.click(700, 500)
    eq(await page.isVisible('#dlJson'), false, 'closes on outside click')
  } },
]
