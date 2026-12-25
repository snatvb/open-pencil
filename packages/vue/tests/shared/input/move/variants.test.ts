import { afterEach, expect, test } from 'bun:test'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { duplicateAndDrag, handleMoveMove, handleMoveUp } from '#vue/shared/input/move/drag'

import { createMoveHarness, type MoveHarness } from './harness'

let opened: MoveHarness | undefined

afterEach(() => {
  opened?.editor.dispose()
  opened = undefined
})

const DOT = 'latch:dot'

function openLatch() {
  const harness = createMoveHarness()
  opened = harness
  const { node, page, editor } = harness
  editor.state.snappingPreferences = { geometry: false, objects: false, pixelGrid: false }
  const makeSet = (name: string, x: number, id: string) => {
    const set = node('COMPONENT_SET', page, {
      name,
      x,
      width: 240,
      height: 100,
      componentPropertyDefinitions: [
        { id, name: 'Show dot', type: 'BOOLEAN', defaultValue: 'true' },
        { id: `${name}:state`, name: 'State', type: 'VARIANT', defaultValue: 'Open' }
      ]
    })
    const variants = ['Open', 'Shut'].map((State, index) => {
      const props = { x: 10 + index * 120, y: 10, width: 80, componentPropertyValues: { State } }
      const variant = node('COMPONENT', set.id, props)
      node('RECTANGLE', variant.id, {
        componentPropertyReferences: [{ propertyId: id, field: 'VISIBLE' }]
      })
      return variant.id
    })
    return { set: set.id, variants }
  }
  const latch = makeSet('Latch', 0, DOT)
  const other = makeSet('Other', 600, 'other:dot')
  const definedBy = (id: string) =>
    expectDefined(editor.graph.getNode(id), id).componentPropertyDefinitions.map((each) => each.id)
  return { ...harness, latch, other, definedBy }
}

/** Every layer, without the marks undoing any drag leaves on the position it puts back. */
function layers(graph: SceneGraph) {
  const copies = structuredClone([...graph.getAllNodes()])
  for (const { source } of copies) {
    source.editedFields = source.editedFields.filter((field) => field !== 'x' && field !== 'y')
  }
  return new Map(copies.map((node) => [node.id, node]))
}

test('dragging variants out of their set gives each its property, and undo takes it back', () => {
  const { editor, page, drag, latch, parentOf, definedBy } = openLatch()
  const before = layers(editor.graph)
  drag(latch.variants, [170, 30], [170, 700])
  expect(latch.variants.map(parentOf)).toEqual([page, page])
  expect(latch.variants.map(definedBy)).toEqual([[DOT], [DOT]])
  const after = layers(editor.graph)
  editor.undoAction()
  expect(layers(editor.graph)).toEqual(before)
  expect(editor.undo.canUndo).toBe(false)
  editor.redoAction()
  expect(layers(editor.graph)).toEqual(after)
})

test('dragging a variant out shows the set’s default in it and its instance, and undo its own content', () => {
  const { editor, page, drag, latch } = openLatch()
  const { graph } = editor
  const [, shut] = latch.variants
  const [dot] = graph.getChildren(shut)
  graph.updateNode(dot.id, { visible: false })
  const instance = expectDefined(graph.createInstance(shut, page, { y: 400 }), 'instance')
  const shown = () => {
    editor.flushComponentSync()
    return [dot, ...graph.getChildren(instance.id)].map(({ visible }) => visible)
  }
  expect(shown()).toEqual([false, false])
  drag([shut], [170, 30], [170, 700])
  expect(shown()).toEqual([true, true])
  editor.undoAction()
  expect(shown()).toEqual([false, false])
  editor.redoAction()
  expect(shown()).toEqual([true, true])
})

test('dragging variants of two sets into one of them links them to that set’s property', () => {
  const { editor, drag, latch, other, parentOf, definedBy } = openLatch()
  const before = layers(editor.graph)
  const [, shut] = latch.variants
  drag([shut, other.variants[0]], [170, 30], [720, 30])
  expect(parentOf(shut)).toBe(other.set)
  expect(definedBy(shut)).toEqual([])
  expect(definedBy(other.set)).toEqual(['other:dot', 'Other:state'])
  expect(editor.graph.getChildren(shut)[0].componentPropertyReferences).toEqual([
    { propertyId: 'other:dot', field: 'VISIBLE' }
  ])
  const after = layers(editor.graph)
  editor.undoAction()
  expect(layers(editor.graph)).toEqual(before)
  editor.redoAction()
  expect(layers(editor.graph)).toEqual(after)
})

test('a copy of a variant dragged out of the set takes the property, and undo removes it', () => {
  const { editor, page, latch, definedBy } = openLatch()
  const before = layers(editor.graph)
  const [, shut] = latch.variants
  editor.select([shut])
  const { drag } = duplicateAndDrag(170, 30, 170, 30, editor)
  handleMoveMove(drag, 170, 700, 170, 700, editor)
  handleMoveUp(drag, editor)
  const [copy] = [...editor.state.selectedIds]
  expect(editor.graph.getNode(copy)).toMatchObject({ type: 'COMPONENT', parentId: page })
  expect([copy, shut].map(definedBy)).toEqual([[DOT], []])
  const after = layers(editor.graph)
  editor.undoAction()
  expect(layers(editor.graph)).toEqual(before)
  editor.redoAction()
  expect(layers(editor.graph)).toEqual(after)
})
