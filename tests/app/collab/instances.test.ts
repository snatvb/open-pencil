import { describe, expect, test } from 'bun:test'

import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

import {
  settleGraphSync,
  type SyncedStores,
  withSyncedStores
} from '#tests/helpers/collab/synced-stores'

/** A component holding one rectangle, and an instance of it, on both peers. */
async function seedComponent({ hostStore, hostSync }: SyncedStores) {
  const graph = hostStore.graph
  const pageId = expectDefined(graph.getPages()[0], 'first page').id
  const component = graph.createNode('COMPONENT', pageId, {
    name: 'Button',
    width: 100,
    height: 40
  })
  const label = graph.createNode('RECTANGLE', component.id, {
    name: 'Label',
    width: 60,
    height: 20
  })
  const instance = graph.createInstance(component.id, pageId, { x: 200 })
  hostSync.syncAllNodesToYjs()
  await settleAll()
  return {
    pageId,
    componentId: component.id,
    labelId: label.id,
    instanceId: expectDefined(instance, 'instance').id
  }
}

/** Lets component syncs, the edits they make, and the room's replies run out. */
async function settleAll() {
  for (let i = 0; i < 10; i++) await settleGraphSync()
}

function instanceChildren(stores: SyncedStores, instanceId: string) {
  return [stores.hostStore.graph, stores.peerStore.graph].map(
    (graph) => getNodeOrThrow(graph, instanceId).childIds
  )
}

describe('collab component instances', () => {
  test('copies of an instance’s layer are beside it for every peer, undone ones for none', async () => {
    await withSyncedStores(
      async (stores) => {
        const { pageId, instanceId } = await seedComponent(stores)
        const { hostStore } = stores
        const names = () =>
          [hostStore.graph, stores.peerStore.graph].map((graph) =>
            graph.getChildren(pageId).map(({ name }) => name)
          )
        const [labelId] = getNodeOrThrow(hostStore.graph, instanceId).childIds
        const label = getNodeOrThrow(hostStore.graph, labelId)
        const copy = {
          duplicate: () => hostStore.duplicateSelected(),
          paste: async () => {
            const { snapshot } = await hostStore.prepareCopy()
            await hostStore.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
          },
          drag: () => {
            const copies = hostStore.duplicateForDrag([label])
            hostStore.commitDuplicateMove(
              copies.map(({ id }) => id),
              new Set([labelId])
            )
          }
        }
        for (const run of [copy.duplicate, copy.paste, copy.drag]) {
          hostStore.select([labelId])
          await run()
          await settleAll()
          const copied = ['Button', 'Button', 'Label']
          expect(names()).toEqual([copied, copied])
          const [host, peer] = instanceChildren(stores, instanceId)
          expect([host, peer]).toEqual([[labelId], [labelId]])
          hostStore.undoAction()
          await settleAll()
          expect(names()).toEqual([copied.slice(0, 2), copied.slice(0, 2)])
        }
      },
      { bindGraphEvents: true }
    )
  })

  test('a peer does not copy a collaborator’s component edit into instances again', async () => {
    await withSyncedStores(
      async (stores) => {
        const { componentId, instanceId } = await seedComponent(stores)
        const [hostBefore, peerBefore] = instanceChildren(stores, instanceId)
        expect(hostBefore).toHaveLength(1)
        expect(peerBefore).toEqual(hostBefore)

        stores.hostStore.graph.createNode('RECTANGLE', componentId, { name: 'Icon', width: 16 })
        await settleAll()

        const [host, peer] = instanceChildren(stores, instanceId)
        expect(host).toHaveLength(2)
        expect(peer).toEqual(host)
      },
      { bindGraphEvents: true }
    )
  })

  test('moving a component’s layer leaves each instance one copy of it', async () => {
    await withSyncedStores(
      async (stores) => {
        const { labelId, instanceId } = await seedComponent(stores)
        stores.hostStore.graph.updateNode(labelId, { x: 4, y: 3 })
        await settleAll()

        const [host, peer] = instanceChildren(stores, instanceId)
        expect(host).toHaveLength(1)
        expect(peer).toEqual(host)
      },
      { bindGraphEvents: true }
    )
  })

  test('a collaborator’s component edit reaches the instances it synced', async () => {
    await withSyncedStores(
      async (stores) => {
        const { labelId, instanceId } = await seedComponent(stores)
        stores.peerStore.graph.updateNode(labelId, { width: 80 })
        await settleAll()

        for (const graph of [stores.hostStore.graph, stores.peerStore.graph]) {
          const [copyId] = getNodeOrThrow(graph, instanceId).childIds
          expect(getNodeOrThrow(graph, expectDefined(copyId, 'copy')).width).toBe(80)
        }
        const [host, peer] = instanceChildren(stores, instanceId)
        expect(host).toHaveLength(1)
        expect(peer).toEqual(host)
      },
      { bindGraphEvents: true }
    )
  })
})
