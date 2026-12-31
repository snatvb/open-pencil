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
      visible: State === 'Open',
      componentPropertyReferences: [{ propertyId: 'latch:dot', field: 'VISIBLE' }]
    })
    return id
  })
  const { id: instance } = expectDefined(graph.createInstance(variant, page), 'instance')
  instanceIn(graph, instance).setProperties({ 'Show dot#latch:dot': false })
  return { page, set, variant, instance }
}

const graphSetName = (graph: SceneGraph, variant: string) =>
  expectDefined(graph.getNode(graph.getNode(variant)?.parentId ?? ''), 'set').name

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
        shown: graph.getChildren(variant)[0].visible,
        dot: instanceIn(graph, instance).componentProperties['Show dot#latch:dot'].value
      })
      const inSet = {
        parent: set,
        definitions: [['Show dot', 'State'], []],
        shown: false,
        dot: false
      }
      const moved = {
        parent: page,
        definitions: [['Show dot', 'State'], ['Show dot']],
        shown: true,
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
      await expectBoth({ ...inSet, shown: true })
    },
    { bindGraphEvents: true }
  )
})

test('collaborators see a variant renamed for the set it moves into, and its name back on undo', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync }) => {
      const { page, variant } = addLatch(hostStore.graph)
      const kind = {
        id: 'sign:kind',
        name: 'Kind',
        type: 'VARIANT' as const,
        defaultValue: 'Plain'
      }
      const sign = hostStore.graph.createNode('COMPONENT_SET', page, {
        name: 'Sign',
        componentPropertyDefinitions: [kind]
      }).id
      hostStore.graph.updateNode(variant, { name: 'State=Shut' })
      hostSync.syncAllNodesToYjs()
      const expectBoth = async (name: string, values: Record<string, string>, axes: string[]) => {
        await settleGraphSync()
        for (const { graph } of [hostStore, peerStore]) {
          expect(graph.getNode(variant)).toMatchObject({ name, componentPropertyValues: values })
          expect(
            graph
              .getNode(sign)
              ?.componentPropertyDefinitions.flatMap((definition) =>
                definition.type === 'VARIANT' ? [definition.name] : []
              )
          ).toEqual(axes)
        }
      }
      const left = graphSetName(hostStore.graph, variant)
      hostStore.reorderChildWithUndo(variant, sign, 0)
      const values = { Kind: left, 'Property 2': 'Shut' }
      await expectBoth(`Kind=${left}, Property 2=Shut`, values, ['Kind', 'Property 2'])
      hostStore.undo.undo()
      await expectBoth('State=Shut', { State: 'Shut' }, ['Kind'])
      hostStore.undo.redo()
      await expectBoth(`Kind=${left}, Property 2=Shut`, values, ['Kind', 'Property 2'])
    },
    { bindGraphEvents: true }
  )
})
