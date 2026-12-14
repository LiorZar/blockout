// Fork addition (2026): the control server's per-tool timeouts; see MODIFICATIONS.md.
import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, ipcMain: {} }))
const { timeoutForAction } = await import('../../src/main/control')

it('apply_floor_plan waits for the bots as long as the other tools that cast them', () => {
  expect(timeoutForAction('apply_floor_plan')).toBe(timeoutForAction('stage_drama'))
  expect(timeoutForAction('apply_floor_plan')).toBeGreaterThan(120_000)
})
