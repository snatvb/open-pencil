import { beforeAll, describe, expect, test } from 'bun:test'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

import type { SyncedStores } from '#tests/helpers/collab/synced-stores'
import { settleAll, withRoom, type Room } from '#tests/helpers/collab/undo-room'

type Store = SyncedStores['hostStore']

beforeAll(async () => {
  await initCodec()
})

function button(graph: SceneGraph, parentId: string, name = 'Button'): string {
  const main = graph.createNode('COMPONENT', parentId, {
    name,
    x: 40,
    y: 60,
    width: 80,
    height: 40
  })
  graph.createNode('RECTANGLE', main.id, { name: 'Plate', width: 80, height: 40 })
  return main.id
}

function selectedLayer(store: Store): string {
  return expectDefined([...store.state.selectedIds][0], 'selected layer')
}

function drawn({ ann, graph, pageId }: Room): string {
  return ann.recordEdit({ label: 'Create' }, () => button(graph, pageId))
}

async function pasted({ ann, graph, pageId, share }: Room): Promise<string> {
  const source = button(graph, pageId)
  await share()
  ann.select([source])
  const { html } = await ann.prepareCopy()
  graph.deleteNode(source)
  await ann.pasteFromHTML(html)
  return selectedLayer(ann)
}

async function duplicatedInFrame({ ann, graph, pageId, share }: Room): Promise<string> {
  const panel = graph.createNode('FRAME', pageId, { name: 'Panel', x: 20, width: 200, height: 200 })
  button(graph, panel.id)
  await share()
  ann.select([panel.id])
  ann.duplicateSelected()
  return expectDefined(graph.getChildren(selectedLayer(ann))[0], 'copied component').id
}

async function duplicatedSet({ ann, graph, pageId, share }: Room): Promise<string> {
  const set = graph.createNode('COMPONENT_SET', pageId, { name: 'Chip', width: 200, height: 200 })
  button(graph, set.id, 'Size=Small')
  button(graph, set.id, 'Size=Large')
  await share()
  ann.select([set.id])
  ann.duplicateSelected()
  return expectDefined(graph.getChildren(selectedLayer(ann))[1], 'copied variant').id
}

const PANEL = 'Panel(Button(Plate))'
const CHIP = 'Chip(Size=Small(Plate) Size=Large(Plate))'

const MAKERS: {
  name: string
  make: (room: Room) => string | Promise<string>
  made: string
  undone: string
}[] = [
  { name: 'a drawn component', make: drawn, made: 'Page 1(Button(Plate))', undone: 'Page 1' },
  { name: 'a pasted component', make: pasted, made: 'Page 1(Button(Plate))', undone: 'Page 1' },
  {
    name: 'a component in a duplicated frame',
    make: duplicatedInFrame,
    made: `Page 1(${PANEL} ${PANEL})`,
    undone: `Page 1(${PANEL})`
  },
  {
    name: 'a duplicated variant set',
    make: duplicatedSet,
    made: `Page 1(${CHIP} ${CHIP})`,
    undone: `Page 1(${CHIP})`
  }
]

const DETACHED = 'Screens(Use(Plate))'

describe('undoing a component someone else already uses leaves them a frame', () => {
  test.each(MAKERS)('$name', async ({ make, made, undone }) => {
    await withRoom(async (opened) => {
      const { ann, graph, screensId, seen, place } = opened
      const mainId = await make(opened)
      const { parentId, x, y } = getNodeOrThrow(graph, mainId)
      const placedAt = { parentId, x, y }
      await place(mainId, screensId)
      for (let round = 0; round < 2; round++) {
        ann.undoAction()
        expect(await seen()).toEqual({ pages: [undone, DETACHED], hidden: [] })
        ann.redoAction()
        expect(await seen()).toEqual({ pages: [made, DETACHED], hidden: [] })
        expect(getNodeOrThrow(graph, mainId)).toMatchObject(placedAt)
      }
    })
  })

  test('with what they changed in their instance', async () => {
    await withRoom(async (opened) => {
      const { ann, ben, graph, screensId, seen, place } = opened
      const useId = await place(drawn(opened), screensId)
      const plate = expectDefined(ben.graph.getChildren(useId)[0], 'plate')
      ben.updateNodeWithUndo(plate.id, { opacity: 0.5 })
      await settleAll()
      ann.undoAction()
      expect((await seen()).pages).toEqual(['Page 1', DETACHED])
      expect(graph.getChildren(useId)).toMatchObject([{ name: 'Plate', opacity: 0.5 }])
    })
  })

  test('inside another main component', async () => {
    await withRoom(async (opened) => {
      const { ann, graph, pageId, share, seen, place } = opened
      const card = graph.createNode('COMPONENT', pageId, { name: 'Card', width: 300, height: 300 })
      await share()
      await place(drawn(opened), card.id)
      ann.undoAction()
      expect((await seen()).pages).toEqual(['Page 1(Card(Use(Plate)))', 'Screens'])
      ann.redoAction()
      expect((await seen()).pages[0]).toBe('Page 1(Card(Use(Plate)) Button(Plate))')
    })
  })

  test('where the frame holding both went away', async () => {
    await withRoom(async (opened) => {
      const { ann, graph, seen, place } = opened
      const mainId = await duplicatedInFrame(opened)
      await place(mainId, expectDefined(graph.getNode(mainId)?.parentId, 'copied frame'))
      ann.undoAction()
      expect((await seen()).pages).toEqual([`Page 1(${PANEL} Use(Plate))`, 'Screens'])
    })
  })

  test('though only its variant is used', async () => {
    await withRoom(async (opened) => {
      const { ann, graph, pageId, screensId, share, seen, place } = opened
      const set = graph.createNode('COMPONENT_SET', pageId, { name: 'Chip', width: 200 }).id
      button(graph, set, 'Size=Small')
      await share()
      const large = ann.recordEdit({ label: 'Add variant' }, () => button(graph, set, 'Size=Large'))
      await place(large, screensId)
      ann.undoAction()
      expect((await seen()).pages).toEqual(['Page 1(Chip(Size=Small(Plate)))', DETACHED])
      ann.redoAction()
      expect((await seen()).pages).toEqual([`Page 1(${CHIP})`, DETACHED])
    })
  })

  test('though they made the component of the frame themselves', async () => {
    await withRoom(async ({ ann, ben, graph, pageId, screensId, seen, place }) => {
      const frame = ann.recordEdit({ label: 'Create' }, () =>
        graph.createNode('FRAME', pageId, { name: 'Tile', width: 50, height: 50 })
      )
      await settleAll()
      ben.select([frame.id])
      ben.createComponentFromSelection()
      await place(frame.id, screensId)
      ann.undoAction()
      expect((await seen()).pages).toEqual(['Page 1', 'Screens(Use)'])
    })
  })
})

test('redoing a delete of a component used since leaves a frame', async () => {
  await withRoom(async ({ ann, graph, pageId, screensId, share, seen, place }) => {
    const mainId = button(graph, pageId)
    await share()
    ann.select([mainId])
    ann.deleteSelected()
    ann.undoAction()
    await place(mainId, screensId)
    for (let round = 0; round < 2; round++) {
      ann.redoAction()
      expect(await seen()).toEqual({ pages: ['Page 1', DETACHED], hidden: [] })
      ann.undoAction()
      expect(await seen()).toEqual({ pages: ['Page 1(Button(Plate))', DETACHED], hidden: [] })
    }
  })
})

describe('both people undo', () => {
  test('the frame left of the instance stays', async () => {
    await withRoom(async (opened) => {
      const { ann, ben, screensId, seen, place } = opened
      await place(drawn(opened), screensId)
      ann.undoAction()
      await settleAll()
      for (const act of [ben.undoAction, ben.redoAction]) {
        act()
        expect((await seen()).pages).toEqual(['Page 1', DETACHED])
      }
      ann.redoAction()
      expect((await seen()).pages).toEqual(['Page 1(Button(Plate))', DETACHED])
    })
  })

  test('an instance placed again without its main component becomes a frame', async () => {
    await withRoom(async (opened) => {
      const { ann, ben, screensId, seen, place } = opened
      await place(drawn(opened), screensId)
      ben.undoAction()
      await settleAll()
      ann.undoAction()
      await settleAll()
      const placed = { pages: ['Page 1', 'Screens(Use(Plate))'], hidden: [] }
      for (let round = 0; round < 2; round++) {
        ben.redoAction()
        expect(await seen()).toEqual(placed)
        ben.undoAction()
        expect(await seen()).toEqual(placed)
      }
      ann.redoAction()
      await settleAll()
      ben.redoAction()
      expect((await seen()).pages).toEqual(['Page 1(Button(Plate))', 'Screens(Use(Plate))'])
    })
  })

  test('undoing a detach whose component is deleted since leaves the frame', async () => {
    await withRoom(async ({ ann, ben, graph, pageId, screensId, share, seen }) => {
      const mainId = button(graph, pageId)
      const use = expectDefined(graph.createInstance(mainId, screensId, { name: 'Use' }), 'use')
      await share()
      ann.select([use.id])
      ann.detachInstance()
      await settleAll()
      ben.select([mainId])
      ben.deleteSelected()
      await settleAll()
      for (let round = 0; round < 2; round++) {
        ann.undoAction()
        expect((await seen()).pages).toEqual(['Page 1', 'Screens(Use(Plate))'])
        ann.redoAction()
        expect((await seen()).pages).toEqual(['Page 1', 'Screens(Use(Plate))'])
      }
    })
  })
})

describe('without anyone else using it, the component goes as before', () => {
  test('when its own instance is undone first', async () => {
    await withRoom(async (opened) => {
      const { ann, graph, screensId, seen } = opened
      const mainId = drawn(opened)
      ann.recordEdit({ label: 'Place' }, () => graph.createInstance(mainId, screensId))
      ann.undoAction()
      ann.undoAction()
      expect(await seen()).toEqual({ pages: ['Page 1', 'Screens'], hidden: [] })
      expect(graph.getNode(mainId)).toBeUndefined()
      expect(graph.getPages(true)).toHaveLength(2)
    })
  })

  test('when two undos run at once and copies of its instance are still there', async () => {
    await withRoom(async (opened) => {
      const { ann, graph, screensId, share, seen } = opened
      const panel = graph.createNode('COMPONENT', screensId, { name: 'Panel', width: 200 }).id
      graph.createInstance(panel, screensId, { name: 'Outer' })
      await share()
      const mainId = drawn(opened)
      ann.recordEdit({ label: 'Place' }, () => graph.createInstance(mainId, panel))
      await settleAll()
      ann.undoAction()
      ann.undoAction()
      expect((await seen()).pages).toEqual(['Page 1', 'Screens(Panel Outer=Panel)'])
      expect(graph.getNode(mainId)).toBeUndefined()
      expect(graph.getPages(true)).toHaveLength(2)
    })
  })

  test('when the edit linked an older instance to it', async () => {
    await withRoom(async ({ ann, graph, pageId, screensId, seen }) => {
      const old = button(graph, pageId, 'Old')
      const use = expectDefined(graph.createInstance(old, screensId, { name: 'Use' }), 'instance')
      ann.recordEdit({ label: 'Swap' }, () => {
        graph.swapInstanceComponent(use.id, button(graph, pageId, 'New'))
      })
      ann.undoAction()
      expect(await seen()).toEqual({
        pages: ['Page 1(Old(Plate))', 'Screens(Use=Old(Plate))'],
        hidden: []
      })
      expect(graph.getPages(true)).toHaveLength(2)
    })
  })
})
