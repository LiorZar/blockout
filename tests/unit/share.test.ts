// Fork addition (2026): structural sharing between two versions of a document; see MODIFICATIONS.md.
import { describe, expect, it } from 'vitest'
import { shareUnchanged } from '@engine/share'

const doc = () => ({
  name: 'P',
  scenes: [
    {
      id: 's1',
      name: 'One',
      entities: [
        { id: 'a', params: { height: 1 }, position: { x: 0, y: 0, z: 0 } },
        { id: 'b', params: { height: 1.1 }, position: { x: 1, y: 0, z: 0 } }
      ],
      notes: undefined as string | undefined
    },
    { id: 's2', name: 'Two', entities: [], notes: undefined }
  ]
})

describe('shareUnchanged', () => {
  it('returns the old document when nothing changed', () => {
    const prev = doc()
    expect(shareUnchanged(prev, structuredClone(prev))).toBe(prev)
  })

  it('keeps every untouched part and renews the way down to the change', () => {
    const prev = doc()
    const copy = structuredClone(prev)
    copy.scenes[0]!.entities[1]!.position.x = 5
    const next = shareUnchanged(prev, copy)
    expect(next).not.toBe(prev)
    expect(next.scenes[0]).not.toBe(prev.scenes[0])
    expect(next.scenes[1]).toBe(prev.scenes[1])
    expect(next.scenes[0]!.entities[0]).toBe(prev.scenes[0]!.entities[0])
    expect(next.scenes[0]!.entities[1]).not.toBe(prev.scenes[0]!.entities[1])
    expect(next.scenes[0]!.entities[1]!.params).toBe(prev.scenes[0]!.entities[1]!.params)
    expect(next.scenes[0]!.entities[1]!.position.x).toBe(5)
    expect(prev.scenes[0]!.entities[1]!.position.x).toBe(1)
  })

  it('matches elements by id through an insert and a delete', () => {
    const prev = doc()
    const added = structuredClone(prev)
    added.scenes[0]!.entities.unshift({ id: 'c', params: { height: 1 }, position: { x: 9, y: 0, z: 0 } })
    const next = shareUnchanged(prev, added)
    expect(next.scenes[0]!.entities.map((e) => e.id)).toEqual(['c', 'a', 'b'])
    expect(next.scenes[0]!.entities[1]).toBe(prev.scenes[0]!.entities[0])
    expect(next.scenes[0]!.entities[2]).toBe(prev.scenes[0]!.entities[1])
    const removed = structuredClone(prev)
    removed.scenes[0]!.entities.shift()
    expect(shareUnchanged(prev, removed).scenes[0]!.entities[0]).toBe(prev.scenes[0]!.entities[1])
  })

  it('sees a key removed, a key added as undefined, a reorder, -0 and a type change', () => {
    const prev = { a: 1, b: { c: 0 }, list: [{ id: 'x' }, { id: 'y' }] }
    expect(shareUnchanged(prev, { a: 1, list: prev.list } as typeof prev)).toEqual({ a: 1, list: prev.list })
    expect(Object.keys(shareUnchanged(prev, { ...structuredClone(prev), d: undefined }))).toContain('d')
    expect(shareUnchanged(prev, { ...structuredClone(prev), list: [{ id: 'y' }, { id: 'x' }] }).list.map((v) => v.id)).toEqual(['y', 'x'])
    expect(Object.is(shareUnchanged(prev, { ...structuredClone(prev), b: { c: -0 } }).b.c, -0)).toBe(true)
    expect(shareUnchanged({ v: [1] }, { v: { 0: 1 } } as never)).toEqual({ v: { 0: 1 } })
  })
})
