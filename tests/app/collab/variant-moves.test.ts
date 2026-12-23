import { expect, test } from 'bun:test'

import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { settleGraphSync, withSyncedStores } from '#tests/helpers/collab/synced-stores'

function addLatch(graph: SceneGraph) {
  const page = graph.getPages()[0].id
  const { id: set } = graph.createNode('COMPONENT_SET', page, {
    componentPropertyDefinitions: [
      { id: 'latch:dot', name: 'Show dot', type: 'BOOLEAN', defaultValue: 'true' },
      { id: 'latch:state', name: 'State', type: 'VARIANT', defaultValue: 'Open' }
    ]
  })
  const [, variant] = ['Open', 'Shut'].map((State) => {
    const { id } = graph.createNode('COMPONENT', set, { componentPropertyValues: { State } })
    graph.createNode('RECTANGLE', id, {
      componentPropertyReferences: [{ propertyId: 'latch:dot', field: 'VISIBLE' }]
    })
    return id
  })
  const { id: instance } = expectDefined(graph.createInstance(variant, page), 'instance')
  instanceIn(graph, instance).setProperties({ 'Show dot#latch:dot': false })
  return { page, set, variant, instance }
}

const instanceIn = (graph: SceneGraph, id: string) =>
  new FigmaAPI(graph).wrapNode(id) as FigmaInstanceNode

test('collaborators see a moved variant with the properties of the set it left', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync }) => {
      const { page, set, variant, instance } = addLatch(hostStore.graph)
      hostSync.syncAllNodesToYjs()
      await settleGraphSync()
      const seenIn = (graph: SceneGraph) => ({
        parent: graph.getNode(variant)?.parentId,
        definitions: [set, variant].map((id) =>
          graph.getNode(id)?.componentPropertyDefinitions.map(({ name }) => name)
        ),
        dot: instanceIn(graph, instance).componentProperties['Show dot#latch:dot'].value
      })
      const inSet = { parent: set, definitions: [['Show dot', 'State'], []], dot: false }
      const moved = {
        parent: page,
        definitions: [['Show dot', 'State'], ['Show dot']],
        dot: false
      }
      const expectBoth = async (expected: typeof inSet) => {
        await settleGraphSync()
        expect(seenIn(hostStore.graph)).toEqual(expected)
        expect(seenIn(peerStore.graph)).toEqual(expected)
      }
      await expectBoth(inSet)
      hostStore.reorderChildWithUndo(variant, page, 0)
      await expectBoth(moved)
      hostStore.undo.undo()
      await expectBoth(inSet)
      hostStore.undo.redo()
      await expectBoth(moved)
      peerStore.reorderChildWithUndo(variant, set, 1)
      await expectBoth(inSet)
    },
    { bindGraphEvents: true }
  )
})
