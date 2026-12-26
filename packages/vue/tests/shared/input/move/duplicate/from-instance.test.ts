import { afterEach, describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { slotPropertyId } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  cancelMove,
  duplicateAndDrag,
  handleMoveMove,
  handleMoveUp
} from '#vue/shared/input/move/drag'

import { createMoveHarness } from '../harness'

let editor: Editor

afterEach(() => editor.dispose())

/**
 * An instance `Use` at 300, 0 between `Below` and `Over`, showing `Box` at 20, 20, `Words`, and an
 * instance `Chip in`; nested, it shows them inside another instance, 10 further in.
 */
function setup({ nested = false, row = false } = {}) {
  const h = createMoveHarness()
  editor = h.editor
  const { graph } = editor
  const chip = h.node('COMPONENT', h.page, { name: 'Chip', y: 2000 })
  const card = h.node('COMPONENT', h.page, {
    name: 'Card',
    y: 1000,
    width: 200,
    height: 200,
    componentPropertyDefinitions: [
      { id: 'card:body', name: 'Body', type: 'SLOT', defaultValue: '' }
    ]
  })
  h.node('FRAME', card.id, { name: 'Box', x: 20, y: 20 })
  h.node('TEXT', card.id, { name: 'Words', text: 'Hi', x: 80, y: 20 })
  expectDefined(graph.createInstance(chip.id, card.id, { name: 'Chip in', x: 140, y: 20 }))
  h.node('FRAME', card.id, {
    name: 'Body',
    y: 120,
    width: 200,
    height: 80,
    componentPropertyReferences: [{ propertyId: 'card:body', field: 'SLOT_CONTENT' }]
  })
  let component = card
  if (nested) {
    component = h.node('COMPONENT', h.page, { name: 'Shell', y: 1400, width: 220, height: 220 })
    graph.createInstance(card.id, component.id, { name: 'Card in', x: 10, y: 10 })
  }
  const parentId = row
    ? h.node('FRAME', h.page, {
        name: 'Row',
        x: 300,
        width: 600,
        height: 220,
        layoutMode: 'HORIZONTAL'
      }).id
    : h.page
  h.node('RECTANGLE', parentId, { name: 'Below', x: 0, y: 600 })
  const use = expectDefined(
    graph.createInstance(component.id, parentId, { name: 'Use', x: 300, y: 0 })
  )
  h.node('RECTANGLE', parentId, { name: 'Over', x: 60, y: 600 })
  const inUse = (name: string) =>
    expectDefined(
      graph.flattenTree(use.id).find(({ node }) => node.name === name),
      name
    ).node
  const names = () => {
    const all = graph.getChildren(parentId).map(({ name }) => name)
    return all.slice(all.indexOf('Below'))
  }
  return { h, parentId, use, inUse, names }
}

function altDrag(layers: readonly SceneNode[], dx: number, dy: number) {
  const from = editor.graph.getAbsolutePosition(layers[0].id)
  const [x, y] = [from.x + 5, from.y + 5]
  editor.select(layers.map(({ id }) => id))
  const { drag } = duplicateAndDrag(x, y, x, y, editor)
  handleMoveMove(drag, x + dx, y + dy, x + dx, y + dy, editor)
  return { drag, drop: () => handleMoveUp(drag, editor) }
}

describe('Alt dragging a layer of the locked part of an instance', () => {
  test.each([
    ['a frame over the instance', 'Box', false, 30, 60],
    ['a text over the instance', 'Words', false, 0, 60],
    ['a nested instance outside it', 'Chip in', false, 400, 0],
    ['a frame of a nested instance', 'Box', true, 30, 60],
    ['an instance of a nested instance', 'Chip in', true, 400, 0]
  ] as const)(
    '%s leaves the copy right above the outermost instance, at the drop point',
    (_case, name, nested, dx, dy) => {
      const { h, use, inUse, names } = setup({ nested })
      const { graph } = editor
      const source = inUse(name)
      const start = graph.getAbsolutePosition(source.id)
      const before = graph.flattenTree(use.id).map(({ node }) => node.id)

      altDrag([source], dx, dy).drop()

      expect(names()).toEqual(['Below', 'Use', name, 'Over'])
      expect(graph.flattenTree(use.id).map(({ node }) => node.id)).toEqual(before)
      const [copyId, ...others] = editor.state.selectedIds
      expect(others).toEqual([])
      expect(graph.getNode(copyId)).toMatchObject({
        name,
        type: source.type,
        parentId: h.page,
        x: start.x + dx,
        y: start.y + dy
      })

      editor.undoAction()
      expect(names()).toEqual(['Below', 'Use', 'Over'])
      expect([...editor.state.selectedIds]).toEqual([source.id])
      expect(editor.undo.canUndo).toBe(false)
      editor.redoAction()
      expect(names()).toEqual(['Below', 'Use', name, 'Over'])
      expect([...editor.state.selectedIds]).toEqual([copyId])
    }
  )

  test('several layers and a free one go along, each beside its own', () => {
    const { h, inUse, names } = setup()
    const free = h.node('RECTANGLE', h.page, { name: 'Free', x: 900, y: 600 })
    altDrag([inUse('Chip in'), free, inUse('Box')], 0, 400).drop()
    expect(names()).toEqual(['Below', 'Use', 'Box', 'Chip in', 'Over', 'Free', 'Free'])
  })

  test('a copy dropped on another frame goes into it', () => {
    const { h, inUse, names } = setup()
    const frame = h.node('FRAME', h.page, { name: 'Frame', x: 700, width: 200, height: 200 })
    altDrag([inUse('Box')], 420, 20).drop()
    expect(names()).toEqual(['Below', 'Use', 'Over', 'Frame'])
    expect(editor.graph.getChildren(frame.id)).toMatchObject([{ name: 'Box', x: 40, y: 40 }])
  })

  test('a copy dropped on a slot of the instance goes into the slot, as any layer does', () => {
    const { use, inUse, names } = setup()
    altDrag([inUse('Box')], 0, 110).drop()
    expect(names()).toEqual(['Below', 'Use', 'Over'])
    const slot = expectDefined(
      editor.graph.getChildren(use.id).find((node) => slotPropertyId(node)),
      'slot'
    )
    expect(editor.graph.getChildren(slot.id).map(({ name }) => name)).toEqual(['Box'])
    editor.undoAction()
    expect(names()).toEqual(['Below', 'Use', 'Over'])
    expect(editor.undo.canUndo).toBe(false)
  })

  test('a copy dropped in the auto layout of its instance takes a place in the flow', () => {
    const { inUse, names } = setup({ row: true })
    altDrag([inUse('Box')], 30, 60).drop()
    expect(names().toSorted()).toEqual(['Below', 'Box', 'Over', 'Use'])
    editor.undoAction()
    expect(names()).toEqual(['Below', 'Use', 'Over'])
    editor.redoAction()
    expect(names().toSorted()).toEqual(['Below', 'Box', 'Over', 'Use'])
  })

  test.each([
    ['cancelled', (drag: ReturnType<typeof altDrag>) => cancelMove(drag.drag, editor), 30],
    ['that ends where it began', (drag: ReturnType<typeof altDrag>) => drag.drop(), 0]
  ] as const)('a drag %s leaves nothing', (_case, end, dx) => {
    const { inUse, names } = setup()
    const source = inUse('Box')
    end(altDrag([source], dx, 0))
    expect(names()).toEqual(['Below', 'Use', 'Over'])
    expect([...editor.state.selectedIds]).toEqual([source.id])
    expect(editor.undo.canUndo).toBe(false)
  })
})
