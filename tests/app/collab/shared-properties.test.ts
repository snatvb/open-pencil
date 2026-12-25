import { expect, test } from 'bun:test'

import { pick } from 'es-toolkit/object'

import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  settleGraphSync,
  withSyncedStores,
  type SyncedStores
} from '#tests/helpers/collab/synced-stores'

type Store = SyncedStores['hostStore']

function addTag(graph: SceneGraph, parentId: string, name: string) {
  const label = `${name}:label`
  const dot = `${name}:dot`
  const { id } = graph.createNode('COMPONENT', parentId, {
    name,
    componentPropertyDefinitions: [
      { id: label, name: 'Label', type: 'TEXT', defaultValue: name },
      { id: dot, name: 'Dot', type: 'BOOLEAN', defaultValue: 'true' }
    ]
  })
  graph.createNode('TEXT', id, {
    text: name,
    componentPropertyReferences: [{ propertyId: label, field: 'TEXT' }]
  })
  graph.createNode('RECTANGLE', id, {
    componentPropertyReferences: [{ propertyId: dot, field: 'VISIBLE' }]
  })
  return id
}

function addTags(store: Store) {
  const { graph } = store
  const page = graph.getPages()[0].id
  const [plain, fancy, first] = ['Plain', 'Fancy', 'First'].map((name) => addTag(graph, page, name))
  const set = graph.createNode('COMPONENT_SET', page, { name: 'Tags' }).id
  store.reorderChildWithUndo(first, set, 0)
  const use = expectDefined(graph.createInstance(fancy, page), 'use').id
  return { page, plain, fancy, set, use }
}

type Tags = ReturnType<typeof addTags>

const layersOn = (graph: SceneGraph, page: string) =>
  Object.fromEntries(
    [...graph.getAllNodes()]
      .filter(({ id }) => graph.isWithin(id, page))
      .map((node) => [
        node.id,
        structuredClone(
          pick(node, [
            'name',
            'parentId',
            'childIds',
            'componentId',
            'componentPropertyDefinitions',
            'componentPropertyReferences',
            'componentPropertyAssignments',
            'text',
            'visible'
          ])
        )
      ])
  )

const WAYS: [string, (store: Store, tags: Tags) => unknown][] = [
  [
    'combine two components',
    (store, { plain, fancy }) => {
      store.select([plain, fancy])
      store.createComponentSetFromComponents()
    }
  ],
  ['move one into a set', (store, { fancy, set }) => store.reorderChildWithUndo(fancy, set, 1)],
  [
    'paste one into a set',
    async (store, { fancy, set }) => {
      store.select([fancy])
      const { snapshot } = await store.prepareCopy()
      store.select([set])
      await store.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    }
  ]
]

test.each(
  WAYS.flatMap(([way, act]) => (['host', 'peer'] as const).map((side) => [way, side, act] as const))
)(
  'collaborators %s on the %s’s side, both see it, its undo and its redo',
  async (_way, side, act) => {
    await withSyncedStores(
      async ({ hostStore, peerStore, hostSync }) => {
        const [actor, other] = side === 'host' ? [hostStore, peerStore] : [peerStore, hostStore]
        const tags = addTags(hostStore)
        hostSync.syncAllNodesToYjs()
        const settled = async () => {
          for (const store of [actor, other]) {
            await settleGraphSync()
            store.flushComponentSync()
          }
          await settleGraphSync()
          const layers = layersOn(actor.graph, tags.page)
          expect(layersOn(other.graph, tags.page)).toEqual(layers)
          return layers
        }
        const before = await settled()
        await act(actor, tags)
        const joined = await settled()
        expect(joined).not.toEqual(before)
        actor.undo.undo()
        expect(await settled()).toEqual(before)
        actor.undo.redo()
        expect(await settled()).toEqual(joined)
        const instance = new FigmaAPI(other.graph).wrapNode(tags.use) as FigmaInstanceNode
        const label = Object.keys(instance.componentProperties).find((key) =>
          key.startsWith('Label#')
        )
        instance.setProperties({ [expectDefined(label, 'label')]: 'New' })
        const switched = await settled()
        const [text] = switched[tags.use].childIds
        expect(switched[text].text).toBe('New')
      },
      { bindGraphEvents: true }
    )
  }
)
