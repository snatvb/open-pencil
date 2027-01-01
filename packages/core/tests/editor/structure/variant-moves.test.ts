import { describe, expect, test } from 'bun:test'

import {
  addLatchSet,
  dotSwitchedOn,
  latchDocument,
  LATCH_DOT,
  placeWithoutDot,
  WORKING_DOT
} from '#core-tests/helpers/latch-set'
import { runTool } from '#core-tests/helpers/tools'

import type { Editor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { openTestEditor } from '@open-pencil/test-support/editor'
import { captureClipboardSnapshot } from '#core/editor/clipboard/snapshot'

function openLatch() {
  const graph = latchDocument()
  const page = graph.getPages()[0].id
  const set = layerNamed(graph, 'Latch').id
  const shut = layerNamed(graph, 'State=Shut').id
  const card = graph.createNode('COMPONENT', page, { name: 'Card', y: 500 }).id
  placeWithoutDot(graph, shut, card, 'Nested')
  const cardUse = expectDefined(graph.createInstance(card, page, { y: 600 }), 'card instance')
  const flow = graph.createNode('FRAME', page, {
    name: 'Flow',
    y: 700,
    layoutMode: 'HORIZONTAL'
  }).id
  const api = new FigmaAPI(graph)
  const editor = openTestEditor({ graph })
  const uses = [layerNamed(graph, 'Here').id, layerNamed(graph, 'Use').id, cardUse.childIds[0]]
  return { graph, editor, api, page, set, shut, flow, uses }
}

type Latch = ReturnType<typeof openLatch>
const proxied = ({ api }: Latch, id: string) => expectDefined(api.getNodeById(id), id)

const WAYS_OUT: Record<string, (latch: Latch) => unknown> = {
  'the layers panel': ({ editor, shut, page }) => editor.reorderChildWithUndo(shut, page, 0),
  'an auto layout drop': ({ editor, shut, flow }) => editor.reorderInAutoLayout(shut, flow, 0),
  'move to page': ({ editor, graph, shut }) => {
    editor.select([shut])
    editor.moveToPage(graph.getPages()[1].id)
  },
  appendChild: (latch) => proxied(latch, latch.page).appendChild(proxied(latch, latch.shut)),
  insertChild: (latch) => proxied(latch, latch.flow).insertChild(0, proxied(latch, latch.shut)),
  'figma.group': (latch) =>
    latch.api.group([proxied(latch, latch.shut)], proxied(latch, latch.page)),
  'figma.ungroup of the set': (latch) => latch.api.ungroup(proxied(latch, latch.set)),
  'the reparent_node tool': ({ api, shut, page }) =>
    runTool(api, 'reparent_node', { id: shut, parent_id: page }),
  'the group_nodes tool': ({ api, graph, set }) =>
    runTool(api, 'group_nodes', { ids: expectDefined(graph.getNode(set), 'set').childIds }),
  'the ungroup_nodes tool': ({ api, set }) => runTool(api, 'ungroup_nodes', { ids: [set] })
}

const layers = (graph: SceneGraph) =>
  structuredClone(new Map([...graph.getAllNodes()].map((node) => [node.id, node])))

const recorded = (editor: Editor, run: () => unknown) =>
  editor.recordEditAsync({ label: 'Move' }, async () => run())

describe.each(Object.entries(WAYS_OUT))('a variant moved out of its set by %s', (_, move) => {
  test('keeps the set’s properties, and its instances their values', async () => {
    const latch = openLatch()
    await recorded(latch.editor, () => move(latch))
    const { graph, set, shut, uses } = latch
    expect(graph.getNode(shut)?.parentId).not.toBe(set)
    expect(graph.getNode(shut)?.componentPropertyDefinitions.map(({ id }) => id)).toEqual([
      LATCH_DOT
    ])
    expect(uses.map((id) => dotSwitchedOn(graph, id))).toEqual(uses.map(() => WORKING_DOT))
  })

  test('is as it was after undo, and as moved after redo', async () => {
    const latch = openLatch()
    const { graph, editor } = latch
    const before = layers(graph)
    await recorded(editor, () => move(latch))
    const after = layers(graph)
    editor.undo.undo()
    expect(layers(graph)).toEqual(before)
    editor.undo.redo()
    expect(layers(graph)).toEqual(after)
    editor.undo.undo()
    expect(layers(graph)).toEqual(before)
  })
})

const WAYS_IN: Record<string, (latch: Latch, setId: string) => unknown> = {
  'the layers panel': ({ editor, shut }, setId) => editor.reorderChildWithUndo(shut, setId, 0),
  appendChild: (latch, setId) => proxied(latch, setId).appendChild(proxied(latch, latch.shut)),
  insertChild: (latch, setId) => proxied(latch, setId).insertChild(0, proxied(latch, latch.shut))
}

test.each(Object.entries(WAYS_IN))(
  'a variant moved into another set by %s brings its property, and undo takes it back',
  async (_way, moveIn) => {
    const latch = openLatch()
    const { graph, editor, shut, uses } = latch
    const other = addLatchSet(graph)
    graph.updateNode(other.id, {
      componentPropertyDefinitions: [
        { id: 'other:state', name: 'State', type: 'VARIANT', defaultValue: 'Open' }
      ]
    })
    const before = layers(graph)
    await recorded(editor, () => moveIn(latch, other.id))
    const after = layers(graph)
    expect(other.componentPropertyDefinitions.map(({ name }) => name)).toEqual([
      'Show dot',
      'State'
    ])
    expect(other.componentPropertyDefinitions[0].id).not.toBe(LATCH_DOT)
    expect(graph.getNode(shut)?.componentPropertyDefinitions).toEqual([])
    editor.undo.undo()
    expect(layers(graph)).toEqual(before)
    editor.undo.redo()
    expect(layers(graph)).toEqual(after)
    expect(uses.map((id) => dotSwitchedOn(graph, id))).toEqual(uses.map(() => WORKING_DOT))
  }
)

test('a variant moved into a set with another property is renamed for it, undone, and redone', () => {
  const { graph, editor, shut } = openLatch()
  const kind = { id: 'sign:kind', name: 'Kind', type: 'VARIANT' as const, defaultValue: 'Plain' }
  const sign = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, {
    name: 'Sign',
    componentPropertyDefinitions: [kind]
  })
  const before = layers(graph)
  editor.reorderChildWithUndo(shut, sign.id, 0)
  const after = layers(graph)
  expect(graph.getNode(shut)).toMatchObject({
    name: 'Kind=Latch, Property 2=Shut',
    componentPropertyValues: { Kind: 'Latch', 'Property 2': 'Shut' }
  })
  expect(sign.componentPropertyDefinitions.map(({ name }) => name)).toEqual([
    'Show dot',
    'Kind',
    'Property 2'
  ])
  editor.undo.undo()
  expect(layers(graph)).toEqual(before)
  editor.undo.redo()
  expect(layers(graph)).toEqual(after)
})

test('a variant moved out and back leaves the document as it was', () => {
  const { graph, editor, shut, page, set } = openLatch()
  const definitions = () =>
    [set, shut].map((id) => structuredClone(graph.getNode(id)?.componentPropertyDefinitions))
  const before = definitions()
  editor.reorderChildWithUndo(shut, page, 0)
  editor.reorderChildWithUndo(shut, set, 1)
  expect(definitions()).toEqual(before)
  expect(graph.getNode(set)?.childIds.indexOf(shut)).toBe(1)
})

test('a set that lists its variant property first keeps its order, through undo and redo', () => {
  const { graph, editor, shut, page, set } = openLatch()
  const lamp = graph.createNode('COMPONENT', page, {
    name: 'Lamp',
    componentPropertyDefinitions: [
      { id: 'lamp:glow', name: 'Glow', type: 'BOOLEAN', defaultValue: 'true' }
    ]
  })
  graph.updateNode(set, {
    componentPropertyDefinitions: graph.getNode(set)?.componentPropertyDefinitions.toReversed()
  })
  const names = () => graph.getNode(set)?.componentPropertyDefinitions.map(({ name }) => name)
  const before = layers(graph)
  editor.reorderChildWithUndo(shut, page, 0)
  editor.reorderChildWithUndo(shut, set, 1)
  expect(names()).toEqual(['State', 'Show dot'])
  editor.reorderChildWithUndo(lamp.id, set, 2)
  expect(names()).toEqual(['State', 'Show dot', 'Glow'])
  const after = layers(graph)
  for (let step = 0; step < 3; step++) {
    editor.undo.undo()
  }
  expect(layers(graph)).toEqual(before)
  for (let step = 0; step < 3; step++) {
    editor.undo.redo()
  }
  expect(layers(graph)).toEqual(after)
})

test.each(['canvas', 'script'])(
  'variants combined into a new set by the %s give it their property, and undo gives it back',
  async (by) => {
    const latch = openLatch()
    const { graph, editor, api, page, set, uses } = latch
    const variants = [...expectDefined(graph.getNode(set), 'set').childIds]
    for (const id of variants) {
      editor.reorderChildWithUndo(id, page, 0)
    }
    const before = layers(graph)
    if (by === 'canvas') {
      editor.select(variants)
      editor.createComponentSetFromComponents()
    } else {
      const components = variants.map((id) => proxied(latch, id)) as never
      await recorded(editor, () => api.combineAsVariants(components, proxied(latch, page)))
    }
    const after = layers(graph)
    const combined = graph.getNode(graph.getNode(variants[0])?.parentId ?? '')
    expect(combined?.componentPropertyDefinitions.map(({ name }) => name)).toEqual([
      'Show dot',
      'State'
    ])
    editor.undo.undo()
    expect(layers(graph)).toEqual(before)
    editor.undo.redo()
    expect(layers(graph)).toEqual(after)
    expect(uses.map((id) => dotSwitchedOn(graph, id))).toEqual(uses.map(() => WORKING_DOT))
  }
)

test('a variant pasted back out of view lands on the page with the set’s property', async () => {
  const { graph, editor, set, shut } = openLatch()
  editor.setViewportSize(400, 300)
  editor.select([shut])
  const copied = captureClipboardSnapshot(graph, [expectDefined(graph.getNode(shut), 'shut')])
  editor.deleteSelected()
  editor.state.panX = -50_000
  editor.select([])
  await editor.pasteSnapshot(copied)
  const [pasted] = [...editor.state.selectedIds].map((id) => graph.getNode(id))
  expect(pasted).toMatchObject({ type: 'COMPONENT' })
  expect(pasted?.parentId).not.toBe(set)
  expect(pasted?.componentPropertyDefinitions.map(({ id }) => id)).toEqual([LATCH_DOT])
})
