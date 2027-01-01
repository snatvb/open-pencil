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

test('collaborators see a deleted variant keep the set’s defaults, and its instance its look', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync }) => {
      const { graph } = hostStore
      const { set, variant, instance } = addLatch(graph)
      const [dot] = graph.getChildren(variant)
      graph.updateNode(dot.id, { visible: false })
      graph.syncInstances(variant)
      hostSync.syncAllNodesToYjs()
      const expectBoth = async (isDeleted: boolean) => {
        await settleGraphSync()
        for (const store of [hostStore, peerStore]) {
          store.flushComponentSync()
          const main = expectDefined(store.graph.getNode(variant), 'variant')
          expect(main.parentId !== set).toBe(isDeleted)
          expect(main.componentPropertyDefinitions.map(({ defaultValue }) => defaultValue)).toEqual(
            isDeleted ? ['true'] : []
          )
          expect(store.graph.getChildren(instance)[0].visible).toBe(false)
        }
      }
      await expectBoth(false)
      hostStore.select([variant])
      hostStore.deleteSelected()
      await expectBoth(true)
      hostStore.undo.undo()
      await expectBoth(false)
      hostStore.undo.redo()
      await expectBoth(true)
    },
    { bindGraphEvents: true }
  )
})

test('collaborators see a joined component keep its text under the set’s property', async () => {
  await withSyncedStores(
    async ({ hostStore, peerStore, hostSync }) => {
      const { graph } = hostStore
      const { page, set } = addLatch(graph)
      const label = (id: string, defaultValue: string) => ({
        id,
        name: 'Label',
        type: 'TEXT' as const,
        defaultValue
      })
      const definitions = graph.getNode(set)?.componentPropertyDefinitions ?? []
      graph.updateNode(set, {
        componentPropertyDefinitions: [label('latch:label', 'Set'), ...definitions]
      })
      const joining = graph.createNode('COMPONENT', page, {
        componentPropertyDefinitions: [label('own:label', 'Own')]
      }).id
      graph.createNode('TEXT', joining, {
        text: 'Own',
        componentPropertyReferences: [{ propertyId: 'own:label', field: 'TEXT' }]
      })
      const placed = expectDefined(graph.createInstance(joining, page), 'instance').id
      hostSync.syncAllNodesToYjs()
      const seenIn = (seen: SceneGraph) => ({
        labels: seen
          .getNode(set)
          ?.componentPropertyDefinitions.flatMap(({ type, defaultValue }) =>
            type === 'TEXT' ? [defaultValue] : []
          ),
        bound: seen.getChildren(joining)[0].componentPropertyReferences[0].propertyId,
        texts: [joining, placed].map((id) => seen.getChildren(id)[0].text)
      })
      const expectBoth = async (bound: string, texts: string[], defaultValue = 'Set') => {
        await settleGraphSync()
        for (const store of [hostStore, peerStore]) {
          store.flushComponentSync()
          expect(seenIn(store.graph)).toEqual({ labels: [defaultValue], bound, texts })
        }
      }
      await expectBoth('own:label', ['Own', 'Own'])
      hostStore.reorderChildWithUndo(joining, set, 2)
      await expectBoth('latch:label', ['Own', 'Own'])
      hostStore.undo.undo()
      await expectBoth('own:label', ['Own', 'Own'])
      hostStore.undo.redo()
      await expectBoth('latch:label', ['Own', 'Own'])
      peerStore.setComponentPropertyDefault(set, 'latch:label', 'Fresh')
      await expectBoth('latch:label', ['Fresh', 'Fresh'], 'Fresh')
    },
    { bindGraphEvents: true }
  )
})
