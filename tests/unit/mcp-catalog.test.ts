/**
 * The MCP tool catalog (mcp/tools.json) is the single source both transports
 * read: the stdio bridge and the in-process HTTP server. It must stay in
 * lockstep with the renderer's control handler.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: string; additionalProperties?: boolean }
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

const root = resolve(__dirname, '../..')
const tools = JSON.parse(readFileSync(resolve(root, 'mcp/tools.json'), 'utf-8')) as ToolDef[]
const handlerSrc = readFileSync(resolve(root, 'src/renderer/control/handler.ts'), 'utf-8')

const READ_ONLY = ['get_state', 'list_assets', 'list_action_presets', 'list_sequence_styles', 'list_choreography_options', 'list_motion_presets', 'list_camera_moves', 'list_presets', 'screenshot', 'list_weapons', 'list_sounds']
const DESTRUCTIVE = ['delete_entity', 'clear_camera_marks', 'remove_scan', 'remove_sound']

describe('MCP tool catalog', () => {
  it('every tool is well-formed', () => {
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(t.title.length).toBeGreaterThan(0)
      expect(t.description.length).toBeGreaterThan(0)
      expect(t.inputSchema.type).toBe('object')
      expect(t.inputSchema.additionalProperties).toBe(false)
    }
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length)
  })

  it('annotations match the read-only and destructive sets', () => {
    const byName = new Map(tools.map((t) => [t.name, t]))
    for (const name of READ_ONLY) expect(byName.get(name)?.annotations?.readOnlyHint, name).toBe(true)
    for (const name of DESTRUCTIVE) expect(byName.get(name)?.annotations?.destructiveHint, name).toBe(true)
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === true, t.name).toBe(false)
      if (t.name.startsWith('list_')) expect(t.annotations?.readOnlyHint, t.name).toBe(true)
    }
  })

  it('has the held-weapon tools', () => {
    const names = tools.map((t) => t.name)
    for (const name of ['hold_weapon', 'drop_weapon', 'list_weapons']) expect(names).toContain(name)
  })

  // Fork (natural-motion): the Drama Director's tools.
  it('has the drama tools', () => {
    const byName = new Map(tools.map((t) => [t.name, t]))
    for (const name of ['stage_drama', 'update_drama', 'get_drama', 'delete_drama', 'list_drama_verbs', 'check_motion']) expect(byName.has(name), name).toBe(true)
    for (const name of ['get_drama', 'list_drama_verbs', 'check_motion']) expect(byName.get(name)?.annotations?.readOnlyHint, name).toBe(true)
    expect(byName.get('delete_drama')?.annotations?.destructiveHint).toBe(true)
  })

  // Fork (sound): sounds on a shot's timeline.
  it('has the sound tools', () => {
    const byName = new Map(tools.map((t) => [t.name, t]))
    for (const name of ['add_sound', 'list_sounds', 'move_sound', 'remove_sound']) expect(byName.has(name), name).toBe(true)
    expect(byName.get('list_sounds')?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('remove_sound')?.annotations?.destructiveHint).toBe(true)
  })

  // Fork (hybrid motion sketch): mocap clip catalog and JSON v1 motion sketch round-trip.
  it('has the hybrid motion sketch tools', () => {
    const byName = new Map(tools.map((t) => [t.name, t]))
    for (const name of ['list_mocap_clips', 'get_motion_sketch', 'apply_motion_sketch']) expect(byName.has(name), name).toBe(true)
    expect(byName.get('list_mocap_clips')?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('get_motion_sketch')?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('apply_motion_sketch')?.annotations?.destructiveHint).toBe(true)
  })

  it('catalog and renderer handler cover each other', () => {
    // top-level action cases only (4-space indent inside execute()); nested switches must not count
    const cases = [...handlerSrc.matchAll(/^ {4}case '([a-z_]+)'/gm)].map((m) => m[1])
    expect(new Set(cases)).toEqual(new Set(tools.map((t) => t.name)))
  })
})
