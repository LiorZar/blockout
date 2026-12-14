// Fork addition (2026): floor-plan editor checks for joined walls, opening cuts and the Room tool; see MODIFICATIONS.md.

import { cnt, eq, toScreen } from './lib.mjs'

const drag = async (page, a, b) => {
  const p = await toScreen(page, a[0], a[1]), q = await toScreen(page, b[0], b[1])
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(q.x, q.y, { steps: 4 })
  await page.mouse.up()
}

export default [
  { name: 'walls:joined-runs', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.runs().map((r) => [r.ids.length, r.closed])), [[4, true]], 'one closed run')
    eq((await page.getAttribute('#wallsL path[data-run]', 'd')).trim().endsWith('Z'), true, 'closed path')
    eq(await cnt(page, '#wallsL rect[data-node]'), 0, 'no node squares on corners')
  } },
  { name: 'walls:t-node', fn: async (page) => {
    await page.evaluate(() => window.__fp.addWall(4, -3, 6, -3, 0.3))
    eq(await page.evaluate(() => window.__fp.runs().length), 2, 'two runs')
    eq(await cnt(page, '#wallsL rect[data-node]'), 1, 'node square')
  } },
  { name: 'walls:opening-snaps-and-cuts', fn: async (page) => {
    const d = await page.evaluate(() => { const it = window.__fp.place('door', 0.1, 2.85); return window.__fp.S.items.find((i) => i.id === it.id) })
    eq([d.x, d.z, d.d, d.rot % 180, !!d.wall, d.at], [0.1, 3, 0.3, 0, true, 3.9], 'on the south wall')
    eq(await cnt(page, '#wallCut rect'), 1, 'one cut')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.S.items.some((i) => 'door' === i.type)), false, 'one undo')
  } },
  { name: 'walls:opening-free-away-from-walls', fn: async (page) => {
    const d = await page.evaluate(() => window.__fp.place('window', 0, 1))
    eq([d.z, d.d, d.wall], [1, 0.32, undefined], 'stays free')
  } },
  { name: 'walls:opening-follows', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('door', 0, 3))
    await drag(page, [2, 3], [2, 3.5])
    eq(await page.evaluate(() => window.__fp.S.items.find((i) => 'door' === i.type).z), 3.5, 'door followed')
    eq(await page.evaluate(() => window.__fp.walls().filter((w) => 3.5 === w.z1 || 3.5 === w.z2).length), 3, 'neighbours stretched')
    eq(await page.evaluate(() => window.__fp.runs().map((r) => r.closed)), [true], 'still one closed loop')
  } },
  { name: 'walls:end-drag-moves-node', fn: async (page) => {
    const w = await page.evaluate(() => window.__fp.walls()[0].id)
    await page.evaluate((w) => window.__fp.selectWall(w), w)
    await drag(page, [-4, -3], [-5, -4])
    eq(await page.evaluate(() => window.__fp.walls().filter((v) => (-5 === v.x1 && -4 === v.z1) || (-5 === v.x2 && -4 === v.z2)).length), 2, 'both walls at the corner moved')
  } },
  { name: 'walls:locked-wall-keeps-its-corners', fn: async (page) => {
    const [n, e] = await page.evaluate(() => window.__fp.walls().slice(0, 2).map((w) => w.id))
    await page.evaluate((n) => { window.__fp.walls().find((w) => n === w.id).locked = true }, n)
    await page.evaluate((e) => window.__fp.selectWall(e), e)
    await drag(page, [4, 0], [5, 0])
    await page.keyboard.press('ArrowRight')
    await page.evaluate((e) => window.__fp.selectWall(e), e)
    await drag(page, [5.05, -3], [5.05, -4])
    const [nw, ew] = await page.evaluate((ids) => ids.map((id) => window.__fp.walls().find((w) => id === w.id)), [n, e])
    eq([nw.x1, nw.z1, nw.x2, nw.z2], [-4, -3, 4, -3], 'locked wall untouched')
    eq(ew.x1 > 4.9, true, 'the unlocked wall moved')
  } },
  { name: 'walls:delete-frees-openings', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('door', 0, 3))
    await page.evaluate(() => window.__fp.selectWall(window.__fp.walls()[2].id))
    await page.keyboard.press('Delete')
    eq(await page.evaluate(() => { const d = window.__fp.S.items.find((i) => 'door' === i.type); return [d.z, d.wall] }), [3, undefined], 'door stays, unattached')
  } },
  { name: 'walls:room-tool', fn: async (page) => {
    await page.keyboard.press('b')
    await drag(page, [-2, -1], [1, 1])
    eq(await page.evaluate(() => window.__fp.walls().length), 8, 'four new walls')
    eq(await page.evaluate(() => window.__fp.runs().filter((r) => r.closed).length), 2, 'closed loop')
    await page.keyboard.press('Control+z')
    eq(await page.evaluate(() => window.__fp.walls().length), 4, 'one undo')
    const p = await toScreen(page, 2, 1)
    await page.mouse.click(p.x, p.y)
    eq(await page.evaluate(() => window.__fp.walls().length), 4, 'a click makes nothing')
  } },
]
