import { afterEach, describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { ownsSlotContent, slotPropertyId } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'

import { duplicateAndDrag, handleMoveMove, handleMoveUp } from '#vue/shared/input/move/drag'

import { createMoveHarness } from '../harness'

let editor: Editor

afterEach(() => editor.dispose())

/** An instance at 300, 0 whose slot shows its component's `Lamp` at 20, 20 and `Tray` below it. */
function setup(layoutMode: 'NONE' | 'VERTICAL') {
  const h = createMoveHarness()
  editor = h.editor
  const { graph } = editor
  const panel = h.node('COMPONENT', h.page, {
    y: 1000,
    width: 200,
    height: 200,
    componentPropertyDefinitions: [
      { id: 'panel:body', name: 'Body', type: 'SLOT', defaultValue: '' }
    ]
  })
  const body = h.node('FRAME', panel.id, {
    width: 200,
    height: 200,
    layoutMode,
    componentPropertyReferences: [{ propertyId: 'panel:body', field: 'SLOT_CONTENT' }]
  })
  h.node('RECTANGLE', body.id, { name: 'Lamp', x: 20, y: 20 })
  h.node('RECTANGLE', body.id, { name: 'Tray', x: 20, y: 120 })
  const use = expectDefined(graph.createInstance(panel.id, h.page, { x: 300, y: 0 }))
  const slot = () =>
    expectDefined(
      graph.getChildren(use.id).find((node) => slotPropertyId(node) !== undefined),
      'slot'
    )
  const names = () => graph.getChildren(slot().id).map(({ name }) => name)
  return { h, body, slot, names }
}

function altDrag({ id }: SceneNode, to: [number, number]) {
  editor.select([id])
  const { drag } = duplicateAndDrag(330, 30, 330, 30, editor)
  handleMoveMove(drag, to[0], to[1], to[0], to[1], editor)
  handleMoveUp(drag, editor)
}

describe('Alt dragging a layer of a slot its instance has not edited', () => {
  test.each([
    ['a plain slot', 'NONE'],
    ['an auto layout slot', 'VERTICAL']
  ] as const)('a copy left in %s makes the content the instance’s, as one step', (_name, mode) => {
    const { slot, names } = setup(mode)
    const lamp = expectDefined(editor.graph.getChildren(slot().id)[0], 'lamp')

    altDrag(lamp, [360, 150])
    expect(names().toSorted()).toEqual(['Lamp', 'Lamp', 'Tray'])
    expect(ownsSlotContent(editor.graph, slot())).toBe(true)
    const [copyId] = editor.state.selectedIds

    editor.undoAction()
    expect(names()).toEqual(['Lamp', 'Tray'])
    expect(ownsSlotContent(editor.graph, slot())).toBe(false)
    expect([...editor.state.selectedIds]).toEqual([lamp.id])
    expect(editor.undo.canUndo).toBe(false)

    editor.redoAction()
    expect(names().toSorted()).toEqual(['Lamp', 'Lamp', 'Tray'])
    expect(ownsSlotContent(editor.graph, slot())).toBe(true)
    expect([...editor.state.selectedIds]).toEqual([copyId])
  })

  test('a component the slot shows in a frame is an instance of it in the copy', () => {
    const { h, body, slot } = setup('NONE')
    const { graph } = editor
    const frame = h.node('FRAME', body.id, { name: 'Shelf', x: 120, y: 20 })
    const main = h.node('COMPONENT', frame.id, { name: 'Cup' })
    h.node('RECTANGLE', frame.id, { name: 'Edge' })
    graph.syncInstances(expectDefined(body.parentId))
    const shelves = () => graph.getChildren(slot().id).filter(({ name }) => name === 'Shelf')

    altDrag(expectDefined(shelves()[0], 'shelf'), [360, 150])

    const contents = shelves().map(({ id }) =>
      graph.getChildren(id).map(({ name, type, componentId }) => [name, type, componentId])
    )
    const shown = [
      ['Cup', 'INSTANCE', main.id],
      ['Edge', 'RECTANGLE', null]
    ]
    expect(contents).toEqual([shown, shown])
  })

  test('a copy from a component the slot shows stays in the slot beside it, as one step', () => {
    const { h, body, slot, names } = setup('NONE')
    const { graph } = editor
    const main = h.node('COMPONENT', body.id, { name: 'Cup', x: 120, y: 20 })
    h.node('RECTANGLE', main.id, { name: 'Rim', width: 10, height: 10 })
    graph.syncInstances(expectDefined(body.parentId))
    const cup = expectDefined(graph.getChildren(slot().id).at(-1), 'cup')

    altDrag(expectDefined(graph.getChildren(cup.id)[0], 'rim'), [330, 90])
    expect(names()).toEqual(['Lamp', 'Tray', 'Cup', 'Rim'])
    expect(ownsSlotContent(graph, slot())).toBe(true)

    editor.undoAction()
    expect(names()).toEqual(['Lamp', 'Tray', 'Cup'])
    expect(ownsSlotContent(graph, slot())).toBe(false)
  })

  test('a drag that ends where it began leaves the slot to its component', () => {
    const { slot, names } = setup('NONE')
    altDrag(expectDefined(editor.graph.getChildren(slot().id)[0]), [330, 30])
    expect(names()).toEqual(['Lamp', 'Tray'])
    expect(ownsSlotContent(editor.graph, slot())).toBe(false)
  })
})
