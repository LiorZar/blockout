// Fork addition (2026): floor-plan editor checks for the cameras pass and the editor basics; see MODIFICATIONS.md.

import { cnt, eq, id, ms, near, toScreen } from './lib.mjs'

export default [
  { name: 'moves:baked', fn: async (page) => {
    eq(await page.evaluate(() => window.__fp.moves.length), 42, 'move count')
    eq(await page.evaluate(() => window.__fp.moves[0].id), 'static', 'first move')
    eq(await page.evaluate(() => window.__fp.speedWords.slow), 'slowly', 'slow word')
  } },
  { name: 'model:place-by-pointer', fn: async (page) => {
    await page.keyboard.press('c')
    const p = await toScreen(page, 2, 1)
    await page.mouse.click(p.x, p.y)
    const c = await page.evaluate(() => window.__fp.cams().find((k) => 'Cam A' === k.label))
    eq([c.lens, c.sensor, c.aspect, c.height, c.tilt, c.move, c.color], [35, 'super35', '16:9', 1.6, 0, 'static', '#5cc8d6'], 'new camera')
    near(c.x, 2, 0.05, 'x'); near(c.z, 1, 0.05, 'z')
    eq(await page.evaluate(() => window.__fp.fov(window.__fp.cams().find((k) => 'Cam A' === k.label)).toFixed(1)), '39.1', 'fov 35mm')
    await page.keyboard.press('c'); const q = await toScreen(page, 3, 1); await page.mouse.click(q.x, q.y)
    eq(await page.evaluate(() => window.__fp.cams().map((k) => k.label)), ['Camera', 'Cam A', 'Cam B'], 'labels')
  } },
  { name: 'model:old-fixture-camera', fn: async (page) => {
    const c = await page.evaluate(() => window.__fp.cams()[0])
    eq([c.label, c.lens, c.sensor, c.height, c.move, c.color], ['Camera', 24, 'super35', 1.6, 'static', '#f0b44c'], 'filled')
  } },
  { name: 'model:old-saved-drawing', seed: { 'fp-check-v1': JSON.stringify({ walls: [], items: [{ id: 'e1', type: 'camera', label: 'Camera', x: 0, z: 0, w: 0.5, d: 0.5, rot: 90, lens: 50 }], strokes: [], notes: [] }) }, fn: async (page) => {
    const c = await page.evaluate(() => window.__fp.cams()[0])
    eq([c.lens, c.rot, c.sensor, c.aspect], [50, 90, 'super35', '16:9'], 'kept + filled')
    near(await page.evaluate(() => window.__fp.fov(window.__fp.cams()[0])), 27.95, 0.05, 'fov 50mm')
  } },
  { name: 'model:fov-aspects', fn: async (page) => {
    const f = (o) => page.evaluate((o) => window.__fp.fov(Object.assign({ type: 'camera', lens: 35, sensor: 'super35', aspect: '16:9' }, o)).toFixed(1), o)
    eq(await f({ aspect: '9:16' }), '17.1', '9:16'); eq(await f({ aspect: '2.39:1' }), '39.1', '2.39')
    eq(await f({ sensor: 'super16' }), '20.3', 'super16'); eq(await f({ lens: 24 }), '54.8', '24mm'); eq(await f({ lens: 85 }), '16.7', '85mm')
  } },
  { name: 'model:clamps', fn: async (page) => {
    const set = (k, v) => page.evaluate(([k, v]) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, k, v); return window.__fp.cams()[0][k] }, [k, v])
    eq(await set('lens', 0), 4, 'lens min'); eq(await set('lens', 5000), 1200, 'lens max'); eq(await set('height', -1), 0, 'height')
    eq(await set('tilt', -120), -90, 'tilt'); eq(await set('moveDist', -2), 0, 'moveDist'); eq(await set('lens', ''), 1200, 'empty keeps')
  } },
  { name: 'aim:follows-target', fn: async (page) => {
    const mara = await id(page, 'Mara')
    await page.evaluate((m) => window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m), mara)
    near(await page.evaluate(() => window.__fp.cams()[0].rot), 333.435, 0.01, 'aim Mara')
    await page.evaluate((m) => window.__fp.setProp(m, 'x', 1), mara)
    near(await page.evaluate(() => window.__fp.cams()[0].rot), 26.565, 0.01, 'Mara moved')
  } },
  { name: 'aim:target-deleted', fn: async (page) => {
    const mara = await id(page, 'Mara')
    await page.evaluate((m) => { window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m); window.__fp.setProp(m, 'x', 1); window.__fp.select(m) }, mara)
    await page.keyboard.press('Delete')
    const c = await page.evaluate(() => window.__fp.cams()[0])
    eq(c.aimAt, undefined, 'aim cleared'); near(c.rot, 26.565, 0.01, 'heading kept')
  } },
  { name: 'aim:rotate-handle-clears', fn: async (page) => {
    const mara = await id(page, 'Mara')
    await page.evaluate((m) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'aimAt', m); window.__fp.select(c.id) }, mara)
    const b = await page.locator('#selL [data-h="r"]').boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 10); await page.mouse.up()
    eq(await page.evaluate(() => window.__fp.cams()[0].aimAt), undefined, 'aim cleared')
  } },
  { name: 'cone:length-and-width', fn: async (page) => {
    const c = await page.evaluate(() => window.__fp.cams()[0].id)
    eq(await page.locator(`[data-cam="${c}"] [data-cone]`).getAttribute('data-len'), '5.00', 'unaimed')
    await page.evaluate(async (m) => window.__fp.setProp(window.__fp.cams()[0].id, 'aimAt', m), await id(page, 'Mara'))
    eq(await page.locator(`[data-cam="${c}"] [data-cone]`).getAttribute('data-len'), '3.24', 'aimed')
    eq(await page.locator(`[data-cam="${c}"] [data-wide]`).textContent(), '2.3 m wide', 'tick')
  } },
  { name: 'move:rails-and-pans', fn: async (page) => {
    eq(await ms(page, { move: 'dolly-in' }), { x: 0, z: 3, rot: 0 }, 'dolly-in')
    eq(await ms(page, { move: 'dolly-out' }), { x: 0, z: 1, rot: 0 }, 'dolly-out')
    eq(await ms(page, { move: 'truck-right' }), { x: -1, z: 2, rot: 0 }, 'truck-right')
    eq(await ms(page, { move: 'truck-left' }), { x: 1, z: 2, rot: 0 }, 'truck-left')
    eq(await ms(page, { move: 'pan-left' }), { x: 0, z: 2, rot: 30 }, 'pan-left')
    eq(await ms(page, { move: 'pan-right' }), { x: 0, z: 2, rot: 330 }, 'pan-right')
  } },
  { name: 'move:arcs', fn: async (page) => {
    const mara = await id(page, 'Mara')
    eq(await ms(page, { x: -1, aimAt: mara, move: 'arc-left', moveDeg: 90 }), { x: 1, z: 0, rot: 270 }, 'arc-left')
    eq(await ms(page, { move: 'arc-right' }), { x: -3, z: 0, rot: 90 }, 'arc-right')
  } },
  { name: 'move:drawing', fn: async (page) => {
    const c = await page.evaluate(() => window.__fp.cams()[0].id)
    await ms(page, { move: 'dolly-in' }); eq(await page.locator(`[data-cam="${c}"] [data-move="rail"]`).count(), 1, 'rail')
    await ms(page, { move: 'pan-left' }); eq(await page.locator(`[data-cam="${c}"] [data-move="arc"]`).count(), 1, 'arc')
    await ms(page, { move: 'crane-up' }); eq(await page.locator(`[data-cam="${c}"] [data-move="tag"]`).textContent(), 'Crane up', 'tag')
    await ms(page, { move: 'arc-left' }); eq(await page.locator(`[data-cam="${c}"] [data-move="tag"]`).count(), 1, 'arc without target → tag')
  } },
  { name: 'words:auto-and-edited', fn: async (page) => {
    const [mara, oskar] = [await id(page, 'Mara'), await id(page, 'Oskar')]
    const w = (p) => page.evaluate((p) => { const c = window.__fp.cams()[0]; for (const k in p) window.__fp.setProp(c.id, k, p[k]); return window.__fp.cams()[0].words }, p)
    eq(await w({ lens: 35, shot: 'MS', aimAt: mara, over: oskar }), "Medium shot on Mara over Oskar's shoulder, 35 mm, eye level. The camera is locked off on a tripod and does not move.", 'MS OTS static')
    eq(await w({ shot: 'WS', aimAt: '', over: '', lens: 24, height: 2.6, move: 'dolly-in' }), 'Wide shot of the set, 24 mm, high angle. The camera slowly dollies forward toward the subject on a smooth track; the subject and the background stay in place.', 'WS dolly high')
    eq(await w({ shot: '', aimAt: mara, lens: 35, height: 0.6, move: 'static' }), 'Shot on Mara, 35 mm, low angle. The camera is locked off on a tripod and does not move.', 'no size, low')
    eq(await w({ words: 'My own words' }), 'My own words', 'edited'); eq(await w({ lens: 85 }), 'My own words', 'edit sticks')
    eq(await page.evaluate(() => { window.__fp.rewrite(window.__fp.cams()[0].id); const c = window.__fp.cams()[0]; return c.words === window.__fp.words(c) && c.wordsAuto }), true, 'rewrite')
  } },
  { name: 'panel:rows-and-hide', fn: async (page) => {
    const c = await page.evaluate(() => window.__fp.cams()[0].id)
    eq(await cnt(page, '#cams [data-row]'), 1, 'one row')
    await page.click(`#cams [data-row="${c}"] [data-act="hide"]`)
    eq(await cnt(page, '#sceneL [data-cam]'), 0, 'hidden not drawn'); eq(await page.locator(`#cams [data-row="${c}"]`).getAttribute('class'), 'row off', 'row off')
    await page.evaluate(() => window.__fp.act('undo')); eq(await cnt(page, '#sceneL [data-cam]'), 1, 'undo shows')
  } },
  { name: 'panel:solo', fn: async (page) => {
    const b = await page.evaluate(() => window.__fp.place('camera', 3, 1).id); const a = await page.evaluate(() => window.__fp.cams()[0].id)
    await page.evaluate((a) => window.__fp.act('solo', a), a)
    eq(await cnt(page, `[data-cam="${a}"] [data-cone]`), 1, 'solo cone'); eq(await cnt(page, `[data-cam="${b}"] [data-cone]`), 0, 'others no cone')
    await page.evaluate((a) => window.__fp.act('solo', a), a); eq(await page.evaluate(() => window.__fp.view.solo), null, 'solo off')
  } },
  { name: 'panel:lock', fn: async (page) => {
    const c = await page.evaluate(() => { const c = window.__fp.cams()[0]; window.__fp.act('lock', c.id); window.__fp.select(c.id); return c.id })
    await page.keyboard.press('Delete'); eq(await cnt(page, `#cams [data-row="${c}"]`), 1, 'Del blocked')
    eq(await page.locator('#toast').textContent(), 'Unlock it first', 'toast')
    const p = await toScreen(page, 0, 2); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 60, p.y); await page.mouse.up()
    near(await page.evaluate(() => window.__fp.cams()[0].x), 0, 1e-6, 'drag blocked')
  } },
  { name: 'panel:remove-all-locked', fn: async (page) => {
    await page.evaluate(() => { window.__fp.place('camera', 2, 1); window.__fp.place('camera', 3, 1); window.__fp.act('lock', window.__fp.cams()[0].id) })
    await page.click('#cams [data-act="removeAll"]')
    eq(await page.evaluate(() => window.__fp.cams().length), 1, 'locked kept')
    eq(await page.locator('#toast').textContent(), 'Removed 2 cameras — Ctrl+Z brings them back · 1 locked kept', 'toast')
    await page.keyboard.press('Control+z'); eq(await page.evaluate(() => window.__fp.cams().length), 3, 'one undo')
  } },
  { name: 'panel:hide-all-and-place', fn: async (page) => {
    await page.click('#cams [data-act="hideAll"]'); eq(await cnt(page, '#sceneL [data-cam]'), 0, 'all off')
    await page.reload(); await page.waitForFunction(() => window.__fp); eq(await page.evaluate(() => window.__fp.view.camsOff), true, 'view kept')
    await page.keyboard.press('c'); const p = await toScreen(page, 2, 1); await page.mouse.click(p.x, p.y)
    eq(await page.evaluate(() => window.__fp.view.camsOff), false, 'placing shows cameras')
  } },
  { name: 'props:camera-panel', fn: async (page) => {
    const [c, mara, oskar] = [await page.evaluate(() => window.__fp.cams()[0].id), await id(page, 'Mara'), await id(page, 'Oskar')]
    await page.evaluate((c) => window.__fp.select(c), c)
    await page.click('#props [data-set="shot:MS"]'); await page.click('#props [data-set="lens:50"]')
    await page.selectOption('#props select[data-k="aimAt"]', mara); await page.selectOption('#props select[data-k="over"]', oskar)
    await page.selectOption('#props select[data-k="move"]', 'dolly-in'); eq(await cnt(page, '#props input[data-k="moveDist"]'), 1, 'dist field')
    const k = await page.evaluate(() => window.__fp.cams()[0])
    eq([k.shot, k.lens, k.aimAt, k.over, k.move], ['MS', 50, mara, oskar, 'dolly-in'], 'fields set')
    await page.fill('#props textarea[data-k="words"]', 'Hand-written'); eq(await page.evaluate(() => window.__fp.cams()[0].wordsAuto), false, 'edited')
    await page.click('#props [data-act="rewrite"]'); eq(await page.evaluate(() => window.__fp.cams()[0].wordsAuto), true, 'rewrite')
  } },
  { name: 'props:type-then-click', fn: async (page) => {
    await page.evaluate(() => window.__fp.select(window.__fp.cams()[0].id))
    await page.fill('#props input[data-k="height"]', '2'); await page.click('#props [data-set="lens:85"]')
    eq(await page.evaluate(() => [window.__fp.cams()[0].height, window.__fp.cams()[0].lens]), [2, 85], 'typed value and chip both applied')
  } },
  { name: 'export:camera-fields', fn: async (page) => {
    const mara = await id(page, 'Mara')
    const j = await page.evaluate((m) => { const c = window.__fp.cams()[0]; window.__fp.setProp(c.id, 'aimAt', m); window.__fp.setProp(c.id, 'shot', 'MS'); return JSON.parse(window.__fp.exportText()) }, mara)
    const c = j.items.find((i) => 'camera' === i.type)
    eq([c.aimAt, c.aimPoint, c.shot, c.sensor, c.height, c.move], ['Mara', [-1, 0], 'MS', 'super35', 1.6, 'static'], 'fields')
    eq(j.convention.includes(' Cameras: x,z,rot is where the shot ends'), true, 'convention')
  } },
  { name: 'export:duplicate-labels', fn: async (page) => {
    const mara = await id(page, 'Mara')
    const r = await page.evaluate((m) => { const fp = window.__fp; fp.setProp(fp.cams()[0].id, 'aimAt', m); fp.place('person', 3, 0); fp.setProp(fp.S.items.at(-1).id, 'label', 'Mara')
      fp.loadJson(fp.exportText()); const c = fp.cams()[0]; const t = fp.S.items.find((i) => i.id === c.aimAt); return [t.x, t.z] }, mara)
    eq(r, [-1, 0], 'nearest aimPoint')
  } },
  { name: 'export:old-json-loads', fn: async (page) => {
    await page.evaluate(() => window.__fp.loadJson(JSON.stringify({ walls: [], items: [{ type: 'camera', label: 'Camera', x: 0, z: 0, rot: 0, lens: 24 }] })))
    eq(await page.evaluate(() => window.__fp.cams()[0].sensor), 'super35', 'defaults')
  } },
  { name: 'export:png-without-cameras', fn: async (page) => {
    await page.evaluate(() => window.__fp.place('camera', 2, 1))
    await page.evaluate(() => window.__fp.act('hide', window.__fp.cams()[0].id)); eq((await page.evaluate(() => window.__fp.pngSvg())).split('data-cam=').length - 1, 1, 'one hidden')
    await page.evaluate(() => window.__fp.act('hideAll')); eq((await page.evaluate(() => window.__fp.pngSvg())).includes('data-cam='), false, 'clean plan')
  } },
  { name: 'export:png-ghost-clean', fn: async (page) => {
    await page.check('#ghost'); await page.evaluate(() => window.__fp.act('hideAll'))
    eq((await page.evaluate(() => window.__fp.pngSvg())).includes('data-cone'), false, 'no ghost cameras in a clean plan')
  } },
  { name: 'props:fields-sync', fn: async (page) => {
    await page.evaluate(() => window.__fp.select(window.__fp.cams()[0].id))
    await page.fill('#props input[data-k="lens"]', '85'); await page.press('#props input[data-k="lens"]', 'Enter')
    eq(await page.locator('#props textarea[data-k="words"]').inputValue(), 'Shot of the set, 85 mm, eye level. The camera is locked off on a tripod and does not move.', 'words follow lens')
    eq(await page.locator('#props [data-set="lens:85"]').getAttribute('class'), 'on', 'chip follows lens')
    eq(await page.locator('#props [data-fov]').textContent(), 'Lens · 16.7° wide', 'fov header')
  } },
  { name: 'panel:type-then-row-click', fn: async (page) => {
    const c = await page.evaluate(() => { const c = window.__fp.cams()[0]; window.__fp.select(c.id); return c.id })
    await page.fill('#props input[data-k="height"]', '2'); await page.click(`#cams [data-row="${c}"] [data-act="lock"]`)
    eq(await page.evaluate(() => [window.__fp.cams()[0].height, !!window.__fp.cams()[0].locked]), [2, true], 'typed value and lock both applied')
  } },
  { name: 'move:whip-pan-left', fn: async (page) => {
    eq(await ms(page, { move: 'whip-pan' }), { x: 0, z: 2, rot: 30 }, 'whip-pan turns left, as Blockout\'s preset does')
  } },
]
