#!/usr/bin/env node
// Fork addition (2026): checks the floor-plan skill's editor page in headless Chromium; see MODIFICATIONS.md.
/**
 * node .claude/skills/floor-plan/check-editor.mjs [filter]
 *
 * Bakes test-config.json into a temp copy of editor.html, opens it in
 * headless Chromium and runs every check whose name contains `filter`.
 * Each check gets a new browser context; `seed` is written to localStorage
 * before the page loads. Prints PASS or FAIL per check and exits 1 if any
 * check fails. Run it after any change to editor.html or src/. The checks
 * live in checks/<group>.mjs, one file per feature, run in GROUPS order.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch } from './checks/lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const filter = process.argv[2] || ''

const GROUPS = ['cameras', 'library', 'look', 'walls', 'select', 'clip', 'layers', 'measure', 'cast', 'axis', 'json', 'sheet', 'view3d']
const CHECKS = []
for (const g of GROUPS) {
  const file = join(here, 'checks', g + '.mjs')
  if (existsSync(file)) CHECKS.push(...(await import(pathToFileURL(file).href)).default)
}

const tmp = mkdtempSync(join(tmpdir(), 'fp-check-'))
let browser = null
let ran = 0
let failed = 0
try {
  const out = join(tmp, 'editor.html')
  execFileSync(process.execPath, [join(here, 'make-editor.mjs'), join(here, 'test-config.json'), out], { stdio: 'pipe' })
  const url = pathToFileURL(out).href
  browser = await launch()
  for (const check of CHECKS) {
    if (!check.name.includes(filter)) continue
    ++ran
    const ctx = await browser.newContext()
    try {
      if (check.seed) await ctx.addInitScript((seed) => { for (const k in seed) localStorage.setItem(k, seed[k]) }, check.seed)
      const page = await ctx.newPage()
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      await page.goto(url)
      await page.waitForFunction(() => window.__fp)
      await check.fn(page)
      if (errors.length) throw new Error(`page error: ${errors[0]}`)
      console.log(`PASS ${check.name}`)
    } catch (err) {
      ++failed
      console.log(`FAIL ${check.name}: ${String(err.message).split('\n')[0]}`)
    } finally {
      await ctx.close()
    }
  }
} finally {
  if (browser) await browser.close()
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`${ran - failed}/${ran} passed${filter ? ` (filter "${filter}")` : ''}`)
process.exit(failed || !ran ? 1 : 0)
