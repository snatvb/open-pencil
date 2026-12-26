import { afterEach, describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import { computeAllLayouts } from '@open-pencil/core/layout'
import { expectDefined } from '@open-pencil/test-support/assert'

import { duplicateAndDrag, handleMoveMove, handleMoveUp } from '#vue/shared/input/move/drag'

import { createMoveHarness, type MoveHarness } from './harness'

let editor: Editor

afterEach(() => editor.dispose())

function component(h: MoveHarness, name: string, size: number, y: number) {
  const { id } = h.node('COMPONENT', h.page, {
    name,
    width: size,
    height: size,
    y,
    componentPropertyDefinitions: [{ id: name, name: 'Slot', type: 'SLOT', defaultValue: '' }]
  })
  const slot = h.node('FRAME', id, {
    name: `${name} slot`,
    width: size,
    height: size,
    componentPropertyReferences: [{ propertyId: name, field: 'SLOT_CONTENT' }]
  })
  return { id, slotId: slot.id }
}

/**
 * An instance at 300, 0 whose slot holds `Plain` at 200, 200 and shows a component with an
 * instance in it, whose own slot of 100 by 100 holds `Deep` at 20, 20.
 */
function setup(layoutMode: 'NONE' | 'VERTICAL' = 'NONE') {
  const h = createMoveHarness()
  editor = h.editor
  const { graph } = editor
  const inner = component(h, 'Inner', 100, 1000)
  h.node('RECTANGLE', inner.slotId, { name: 'Deep', x: 20, y: 20 })
  const outer = component(h, 'Outer', 300, 2000)
  graph.updateNode(outer.slotId, { layoutMode })
  h.node('RECTANGLE', outer.slotId, { name: 'Plain', x: 200, y: 200 })
  const shown = h.node('COMPONENT', outer.slotId, { name: 'Shown', width: 100, height: 100 })
  graph.createInstance(inner.id, shown.id, { name: 'Inner use' })
  const use = expectDefined(graph.createInstance(outer.id, h.page, { name: 'Use', x: 300, y: 0 }))
  const layer = (name: string) =>
    expectDefined(graph.flattenTree(use.id).find(({ node }) => node.name === name)?.node, name)
  const places = () =>
    graph.flattenTree(h.page).map(({ node }) => [node.name, node.x, node.y, node.parentId])
  return { h, layer, places, inner, outer }
}

function altDrag(ids: string[], from: [number, number], to: [number, number]) {
  editor.select(ids)
  const { drag } = duplicateAndDrag(from[0], from[1], from[0], from[1], editor)
  handleMoveMove(drag, to[0], to[1], to[0], to[1], editor)
  handleMoveUp(drag, editor)
}

function expectUndoAndRedo(places: () => unknown, edit: () => void) {
  const before = places()
  edit()
  const after = places()
  editor.undoAction()
  expect(places()).toEqual(before)
  editor.redoAction()
  expect(places()).toEqual(after)
}

// Editing the outer slot gives the layers inside the component it shows new ids.
describe('dragging between a slot and the slot of an instance inside a component it shows', () => {
  test('a layer goes out, selected, and undo puts it back', () => {
    const { h, layer, places } = setup()
    expectUndoAndRedo(places, () => h.drag([layer('Deep').id], [330, 30], [450, 150]))
    expect(layer('Deep')).toMatchObject({ parentId: layer('Outer slot').id, x: 140, y: 140 })
    expect([...editor.state.selectedIds]).toEqual([layer('Deep').id])
  })

  test('a layer goes in, and undo puts it back', () => {
    const { h, layer, places } = setup()
    expectUndoAndRedo(places, () => h.drag([layer('Plain').id], [510, 210], [380, 80]))
    expect(layer('Plain')).toMatchObject({ parentId: layer('Inner slot').id, x: 70, y: 70 })
  })

  test('layers of both go to the page', () => {
    const { h, layer, places } = setup()
    const ids = [layer('Deep').id, layer('Plain').id]
    expectUndoAndRedo(places, () => h.drag(ids, [330, 30], [330, 830]))
    const onPage = editor.graph.getChildren(h.page).map(({ name, x, y }) => `${name} ${x} ${y}`)
    expect(new Set(onPage.slice(-2))).toEqual(new Set(['Deep 320 820', 'Plain 500 1000']))
  })

  test('both land in the flow of an auto layout slot', () => {
    const { h, layer } = setup('VERTICAL')
    const box = h.node('RECTANGLE', h.page, { name: 'Box', x: 900, y: 0 })
    const parents = () =>
      [box.id, layer('Deep').id].map((id) => editor.graph.getNode(h.parentOf(id) ?? '')?.name)
    h.drag([box.id, layer('Deep').id], [910, 10], [450, 280])
    expect(parents()).toEqual(['Outer slot', 'Outer slot'])
    editor.undoAction()
    expect(parents()).toEqual(['Page 1', 'Inner slot'])
    editor.redoAction()
    expect(parents()).toEqual(['Outer slot', 'Outer slot'])
  })

  test('layers of both reorder, each along its own flow', () => {
    const { h, layer, places, inner, outer } = setup('VERTICAL')
    const { graph } = editor
    graph.updateNode(inner.slotId, { layoutMode: 'VERTICAL' })
    h.node('RECTANGLE', inner.slotId, { name: 'Deeper' })
    graph.syncInstances(inner.id)
    graph.syncInstances(outer.id)
    computeAllLayouts(graph, h.page)
    const order = () =>
      ['Outer slot', 'Inner slot'].map((slot) =>
        graph.getChildren(layer(slot).id).map(({ name }) => name)
      )
    expect(order()).toEqual([
      ['Plain', 'Shown'],
      ['Deep', 'Deeper']
    ])
    const ids = [layer('Plain').id, layer('Deep').id]
    expectUndoAndRedo(places, () => h.drag(ids, [310, 10], [310, 70]))
    expect(order()).toEqual([
      ['Shown', 'Plain'],
      ['Deeper', 'Deep']
    ])
    expect([...editor.state.selectedIds]).toEqual([layer('Plain').id, layer('Deep').id])
  })
})

describe.each(['NONE', 'VERTICAL'] as const)(
  'an Alt drag that makes the first edit of a %s slot',
  (mode) => {
    test.each([
      ['from the page', 'Box', [450, 280], 'Outer slot'],
      ['from the slot of a component it shows', 'Deep', [450, 280], 'Outer slot'],
      ['into the slot of a component it shows', 'Box', [380, 80], 'Inner slot']
    ] as const)('undoes and redoes: %s', (_from, source, to, target) => {
      const { h, layer, places } = setup(mode)
      if (mode === 'VERTICAL') {
        computeAllLayouts(editor.graph, h.page)
      }
      const box = h.node('RECTANGLE', h.page, { name: 'Box', x: 900, y: 0 })
      const id = source === 'Box' ? box.id : layer('Deep').id
      const grab = editor.graph.getAbsolutePosition(id)
      const slot = editor.graph.getAbsolutePosition(layer(target).id)
      const drop: [number, number] =
        target === 'Inner slot' ? [slot.x + 80, slot.y + 80] : [to[0], to[1]]
      const before = places()
      altDrag([id], [grab.x + 10, grab.y + 10], drop)
      const after = places()
      const [copy] = editor.state.selectedIds
      expect(editor.graph.getNode(h.parentOf(copy) ?? '')?.name).toBe(target)
      expect(after).toHaveLength(before.length + 1)
      for (let round = 0; round < 2; round++) {
        editor.undoAction()
        expect(places()).toEqual(before)
        expect(editor.undo.canUndo).toBe(false)
        editor.redoAction()
        expect(places()).toEqual(after)
      }
    })
  }
)
