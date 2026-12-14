// Fork addition (2026): floor-plan editor checks for the 3D view; see MODIFICATIONS.md.

import { eq, near } from './lib.mjs'

const info = (page) => page.evaluate(() => window.__fp.view3d.info())
const in3d = async (page) => {
  await page.evaluate(() => window.__fp.view3d.setMode('3d'))
  await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
}
const inLens = async (page) => {
  await page.evaluate(() => window.__fp.view3d.setMode('lens'))
  await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
}
const scrub = async (page, v) => {
  await page.fill('#lensScrub', String(v))
  await page.dispatchEvent('#lensScrub', 'input')
}
const lit = (page) => page.evaluate(() => {
  const c = document.getElementById('v3d'), g = c.getContext('webgl2') || c.getContext('webgl')
  const px = new Uint8Array(c.width * c.height * 4)
  g.readPixels(0, 0, c.width, c.height, g.RGBA, g.UNSIGNED_BYTE, px)
  let n = 0
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 60) ++n
  return n
})

export default [
  { name: 'view3d:switch', fn: async (page) => {
    await page.click('#modeSw [data-mode="3d"]')
    await page.waitForFunction(() => window.__fp.view3d.info().meshes > 0)
    eq([await page.isVisible('#svg'), await page.isVisible('#v3d')], [false, true], 'canvas shown')
    const i = await info(page)
    eq([i.walls, i.pieces, i.cast, i.cameras], [4, 1, 2, 1], 'counts')
    eq(await page.getAttribute('#modeSw [data-mode="3d"]', 'class'), 'on', 'button lit')
    await page.click('#modeSw [data-mode="plan"]')
    eq([await page.isVisible('#svg'), await page.isVisible('#v3d')], [true, false], 'back to plan')
  } },
  { name: 'view3d:door-gap-and-rebuild', fn: async (page) => {
    await in3d(page)
    await page.evaluate(() => window.__fp.place('door', 0, 3))
    await page.waitForTimeout(250)
    eq((await info(page)).walls, 6, 'south wall split + lintel')
    await page.evaluate(() => window.__fp.place('window', 4, 0))
    await page.waitForTimeout(250)
    eq((await info(page)).walls, 9, 'east wall split + sill + lintel')
    await page.evaluate(() => window.__fp.select(window.__fp.S.items.find((i) => 'Table' === i.label).id))
    await page.keyboard.press('Delete')
    await page.waitForTimeout(250)
    eq((await info(page)).pieces, 0, 'rebuilt')
  } },
  { name: 'view3d:saved-door-without-wall-index', seed: { 'fp-check-v1': JSON.stringify({ walls: [{ id: 'w1', x1: -4, z1: -3, x2: 4, z2: -3, t: 0.3 }, { id: 'w2', x1: 4, z1: -3, x2: 4, z2: 3, t: 0.3 }, { id: 'w3', x1: 4, z1: 3, x2: -4, z2: 3, t: 0.3 }, { id: 'w4', x1: -4, z1: 3, x2: -4, z2: -3, t: 0.3 }], items: [{ id: 'd1', type: 'door', label: 'Door', x: 0, z: 3, w: 0.9, d: 0.3, rot: 0 }], strokes: [], notes: [] }) }, fn: async (page) => {
    await in3d(page)
    eq((await info(page)).walls, 6, 'the door cuts the wall it lies on')
    eq(await page.evaluate(() => 'wall' in window.__fp.S.items[0]), false, 'the drawing itself is unchanged')
  } },
  { name: 'view3d:layers-and-hidden', fn: async (page) => {
    await in3d(page)
    await page.evaluate(() => { window.__fp.setLayer('cast', 'show', false); window.__fp.act('hide', window.__fp.cams()[0].id) })
    await page.waitForTimeout(250)
    const i = await info(page)
    eq([i.cast, i.cameras, i.walls], [0, 0, 4], 'hidden layer and camera left out')
  } },
  { name: 'view3d:pixels-orbit', fn: async (page) => {
    await in3d(page)
    await page.waitForTimeout(100)
    const n = await lit(page)
    eq(n > 1000, true, 'drew something: ' + n)
    const a = (await info(page)).pos
    const b = await page.locator('#v3d').boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 + 120, b.y + b.height / 2, { steps: 4 })
    await page.mouse.up()
    const c = (await info(page)).pos
    eq(a.join() !== c.join() && Math.abs(Math.hypot(...a) - Math.hypot(...c)) < 0.5, true, 'drag orbits ' + a + ' → ' + c)
    await page.mouse.wheel(0, 400)
    eq((await info(page)).pos[1] > c[1], true, 'wheel dollies out')
  } },
  { name: 'view3d:empty-plan', fn: async (page) => {
    await page.click('#exportB')
    await page.click('#stClear')
    await page.evaluate(() => window.__fp.view3d.setMode('3d'))
    await page.waitForTimeout(300)
    eq((await info(page)).walls, 0, 'no walls, no error')
  } },
  { name: 'view3d:mode-saved', fn: async (page) => {
    await in3d(page)
    await page.reload()
    await page.waitForFunction(() => window.__fp && window.__fp.view3d.info().meshes > 0)
    eq(await page.evaluate(() => window.__fp.view3d.mode()), '3d', 'reopens in 3D')
  } },
  { name: 'lens:camera', fn: async (page) => {
    await inLens(page)
    const i = await info(page)
    near(i.fov, 32.52, 0.05, 'vfov 24mm s35 16:9')
    eq(i.pos, [0, 1.6, 2], 'pos')
    eq(await page.textContent('#lensInfo'), 'Camera · 24 mm · Super 35 · 16:9', 'overlay')
    const r = await page.evaluate(() => { const c = document.getElementById('v3d'); return c.clientWidth / c.clientHeight })
    near(r, 16 / 9, 0.02, 'letterbox')
    const [cb, sb] = await page.evaluate(() => [document.getElementById('v3d'), document.getElementById('stage')].map((e) => { const b = e.getBoundingClientRect(); return [b.top + b.height / 2, b.left + b.width / 2] }))
    eq([Math.abs(cb[0] - sb[0]) < 2, Math.abs(cb[1] - sb[1]) < 2], [true, true], 'letterbox centred')
    eq(await lit(page) > 1000, true, 'drew the view')
  } },
  { name: 'lens:scrub', fn: async (page) => {
    await page.evaluate(() => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'move', 'dolly-in'); window.__fp.setProp(c.id, 'moveDist', 1) })
    await inLens(page)
    await scrub(page, 0)
    eq((await info(page)).pos, [0, 1.6, 3], 'start')
    await scrub(page, 50)
    eq((await info(page)).pos, [0, 1.6, 2.5], 'half way')
    await scrub(page, 100)
    eq((await info(page)).pos, [0, 1.6, 2], 'end')
  } },
  { name: 'lens:arc-and-pick', fn: async (page) => {
    const mara = await page.evaluate(() => window.__fp.S.items.find((i) => 'Mara' === i.label).id)
    await page.evaluate((m) => { const f = window.__fp; f.place('camera', -1, 2); const c = f.cams()[1]; f.setProp(c.id, 'aimAt', m); f.setProp(c.id, 'move', 'arc-left'); f.setProp(c.id, 'moveDeg', 90) }, mara)
    await inLens(page)
    eq(await page.$$eval('#lensCam option', (o) => o.map((x) => x.textContent)), ['Camera', 'Cam A'], 'camera list')
    await page.selectOption('#lensCam', { label: 'Cam A' })
    eq((await page.textContent('#lensInfo')).startsWith('Cam A'), true, 'switched')
    const end = (await info(page)).pos
    await scrub(page, 50)
    const mid = (await info(page)).pos
    near(Math.hypot(mid[0] + 1, mid[2]), Math.hypot(end[0] + 1, end[2]), 0.01, 'arc keeps its radius about Mara')
    eq(mid[0] !== end[0], true, 'arc moved round')
  } },
  { name: 'lens:no-camera', fn: async (page) => {
    await page.evaluate(() => { window.__fp.act('removeAll'); window.__fp.view3d.setMode('lens') })
    await page.waitForTimeout(300)
    eq(await page.isVisible('#lensEmpty'), true, 'empty state')
    eq(await page.textContent('#lensEmpty'), 'No camera to look through', 'text')
    await page.evaluate(() => window.__fp.view3d.setMode('3d'))
    eq(await page.isVisible('#lensEmpty'), false, 'gone in 3D')
  } },
]
