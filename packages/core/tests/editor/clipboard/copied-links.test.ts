import { afterEach, describe, expect, test } from 'bun:test'

import {
  cardEditor,
  disposeCardEditors,
  fillMainSlot,
  firstPage,
  layerNamed,
  openEditor,
  reopen,
  slotOf
} from '#core-tests/helpers/slot-card'

import type { Editor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  boundEndpoint,
  connectorEndIds,
  createConnector
} from '@open-pencil/scene-graph/connectors'
import {
  interactionTargetIds,
  resolvedInteractions,
  type Interaction
} from '@open-pencil/scene-graph/interactions'
import { expectDefined } from '@open-pencil/test-support/assert'

afterEach(disposeCardEditors)

const SIZE = { width: 20, height: 20 }

const linkTo = (targetId: string): Interaction[] => [
  {
    id: '7:1',
    trigger: { type: 'ON_CLICK' },
    actions: [{ type: 'LINK', navigation: 'SCROLL_TO', targetId, transition: null }]
  }
]

function targetOf(graph: SceneGraph, layer: SceneNode): string {
  const [id] = interactionTargetIds(resolvedInteractions(graph, layer))
  return id
}

const COPIES: Array<[string, (editor: Editor) => void | Promise<void>]> = [
  ['a duplicate', (editor) => editor.duplicateSelected()],
  [
    'an Alt copy',
    (editor) => {
      const sources = [...editor.state.selectedIds].flatMap((id) => editor.graph.getNode(id) ?? [])
      const previous = new Set(editor.state.selectedIds)
      const copies = editor.duplicateForDrag(sources).map(({ id }) => id)
      editor.commitDuplicateMove(copies, previous)
      editor.select(copies)
    }
  ],
  [
    'a paste',
    async (editor) => {
      const { snapshot } = await editor.prepareCopy()
      await editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    }
  ]
]

/** `parentId` gets `Box`, holding `Inner`, `Go`, which goes to `Inner`, and `Join` from one to the other. */
function addLinkedLayers(graph: SceneGraph, parentId: string): void {
  const box = graph.createNode('FRAME', parentId, { name: 'Box', ...SIZE })
  const inner = graph.createNode('RECTANGLE', box.id, { name: 'Inner', width: 5, height: 5 })
  const go = graph.createNode('RECTANGLE', parentId, {
    name: 'Go',
    x: 40,
    ...SIZE,
    interactions: linkTo(inner.id)
  })
  const join = createConnector(graph, parentId, {
    start: boundEndpoint(go.id),
    end: boundEndpoint(inner.id)
  })
  graph.updateNode(join.id, { name: 'Join' })
}

/** The layer of `reopened`, `graph` saved and opened again, in the place of `id`. */
function sameLayer(graph: SceneGraph, id: string, reopened: SceneGraph): SceneNode {
  const place = graph.flattenTree(firstPage(graph)).findIndex(({ node }) => node.id === id)
  return reopened.flattenTree(firstPage(reopened))[place].node
}

function selectedNamed({ graph, state }: Editor, name: string): SceneNode {
  const found = [...state.selectedIds].flatMap((id) => graph.getNode(id) ?? [])
  return expectDefined(
    found.find((node) => node.name === name),
    name
  )
}

describe.each(COPIES)('the prototype links of %s', (_kind, copy) => {
  test.each(['free', 'in the locked part of an instance'])(
    'go to the layers copied together, %s',
    async (place) => {
      const editor = openEditor()
      const { graph } = editor
      const page = firstPage(graph)
      if (place === 'free') {
        addLinkedLayers(graph, graph.createNode('FRAME', page, { name: 'Use' }).id)
      } else {
        const card = graph.createNode('COMPONENT', page, { name: 'Card', y: 500 })
        addLinkedLayers(graph, card.id)
        graph.createInstance(card.id, page, { name: 'Use' })
      }
      const inUse = (name: string) => layerNamed(graph, name, layerNamed(graph, 'Use').id)

      editor.select([inUse('Go').id])
      await copy(editor)
      expect(targetOf(graph, selectedNamed(editor, 'Go'))).toBe(inUse('Inner').id)

      editor.select(['Go', 'Box', 'Join'].map((name) => inUse(name).id))
      await copy(editor)
      const [copiedInner] = graph.getChildren(selectedNamed(editor, 'Box').id)
      expect(copiedInner.id).not.toBe(inUse('Inner').id)
      const go = selectedNamed(editor, 'Go')
      expect(targetOf(graph, go)).toBe(copiedInner.id)
      expect(connectorEndIds(graph, selectedNamed(editor, 'Join'))).toEqual([go.id, copiedInner.id])
    }
  )

  test('go to the copy of a component a slot shows', async () => {
    const editor = await cardEditor()
    const { graph } = editor
    const item = layerNamed(graph, 'Item')
    const note = graph.createNode('RECTANGLE', item.id, { name: 'Note', width: 5, height: 5 })
    graph.createNode('RECTANGLE', item.id, { name: 'Go', ...SIZE, interactions: linkTo(note.id) })
    fillMainSlot(editor)
    const wrap = layerNamed(graph, 'Wrap', slotOf(graph, 'Card').id)
    graph.createNode('RECTANGLE', wrap.id, { name: 'Jump', ...SIZE, interactions: linkTo(note.id) })
    editor.flushComponentSync()

    editor.select([layerNamed(graph, 'Wrap', slotOf(graph).id).id])
    await copy(editor)
    const copied = selectedNamed(editor, 'Wrap').id
    const expectLinks = (shown: SceneGraph, rootId: string, names: string[]) => {
      const target = layerNamed(shown, 'Note', rootId).id
      expect(names.map((name) => targetOf(shown, layerNamed(shown, name, rootId)))).toEqual(
        names.map(() => target)
      )
    }
    expectLinks(graph, copied, ['Go', 'Jump'])
    graph.syncInstances(item.id)
    expectLinks(graph, copied, ['Go', 'Jump'])
    const opened = await reopen(graph)
    expectLinks(opened, sameLayer(graph, copied, opened).id, ['Go'])
  })
})
