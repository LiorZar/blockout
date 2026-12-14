// Fork addition (2026): shared helpers for the floor-plan editor checks; see MODIFICATIONS.md.

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

export const r3 = (v) => Math.round(v * 1000) / 1000
const round = (key, v) => ('number' === typeof v ? Math.round(v * 1000) / 1000 : v)
export function eq(actual, expected, what) {
  const a = JSON.stringify(actual, round)
  const e = JSON.stringify(expected, round)
  if (a !== e) throw new Error(`${what}: got ${a}, want ${e}`)
}
export function near(actual, expected, tol, what) {
  if ('number' !== typeof actual || !(Math.abs(actual - expected) <= tol)) throw new Error(`${what}: got ${actual}, want ${expected} ± ${tol}`)
}
export const toScreen = (page, x, z) => page.evaluate(([x, z]) => {
  const svg = document.getElementById('svg')
  const pt = svg.createSVGPoint()
  pt.x = x
  pt.y = z
  const p = pt.matrixTransform(svg.getScreenCTM())
  return { x: p.x, y: p.y }
}, [x, z])
export const id = (page, label) => page.evaluate((l) => window.__fp.S.items.find((i) => l === i.label).id, label)
export const cnt = (page, sel) => page.locator(sel).count()
export const ms = (page, props) => page.evaluate((p) => { const c = window.__fp.cams()[0]; for (const k in p) window.__fp.setProp(c.id, k, p[k]); return window.__fp.moveStart(window.__fp.cams()[0]) }, props)

// Playwright's pinned headless shell may not be downloaded; fall back to the newest one installed.
const GL_ARGS = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']

export async function launch() {
  try {
    return await chromium.launch({ args: GL_ARGS })
  } catch (err) {
    const root = process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.LOCALAPPDATA || join(homedir(), '.cache'), 'ms-playwright')
    const shells = existsSync(root) ? readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort((a, b) => parseInt(b.split('-')[1]) - parseInt(a.split('-')[1])) : []
    for (const dir of shells) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
        const exe = join(root, dir, sub)
        if (existsSync(exe)) return chromium.launch({ executablePath: exe, args: GL_ARGS })
      }
    }
    throw err
  }
}
