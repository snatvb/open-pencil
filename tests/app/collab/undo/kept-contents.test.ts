import { beforeAll, describe, expect, test } from 'bun:test'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

import { settleAll, withRoom, type Room } from '#tests/helpers/collab/undo-room'

beforeAll(async () => {
  await initCodec()
})

const BOX = { width: 40, height: 20 }

/** A component of two layers and a frame holding a component of its own. */
function card(graph: SceneGraph, parentId: string, name = 'Card'): string {
  const main = graph.createNode('COMPONENT', parentId, { name, x: 40, width: 200, height: 100 }).id
  graph.createNode('RECTANGLE', main, { name: 'Label', ...BOX })
  graph.createNode('RECTANGLE', main, { name: 'Dot', ...BOX, x: 60 })
  const row = graph.createNode('FRAME', main, { name: 'Row', ...BOX, y: 40 }).id
  const inner = graph.createNode('COMPONENT', row, { name: 'Inner', ...BOX }).id
  graph.createNode('RECTANGLE', inner, { name: 'Glyph', ...BOX })
  return main
}

const MADE = 'Label Dot Row(Inner(Glyph))'

function inside(graph: SceneGraph, rootId: string, name: string): string {
  const found = graph.flattenTree(rootId).find(({ node }) => node.name === name)
  return expectDefined(found, name).node.id
}

type Hide = (room: Room) => Promise<{ mainId: string; bringBack: () => void }>

const HIDDEN_BY: [string, Hide][] = [
  [
    'undoing its creation',
    async ({ ann, graph, pageId, screensId, place }) => {
      const mainId = ann.recordEdit({ label: 'Create' }, () => card(graph, pageId))
      await place(mainId, screensId)
      ann.undoAction()
      return { mainId, bringBack: () => ann.redoAction() }
    }
  ],
  [
    'redoing its deletion',
    async ({ ann, graph, pageId, screensId, share, place }) => {
      const mainId = card(graph, pageId)
      await share()
      ann.select([mainId])
      ann.deleteSelected()
      ann.undoAction()
      await place(mainId, screensId)
      ann.redoAction()
      return { mainId, bringBack: () => ann.undoAction() }
    }
  ]
]

const EDITS: [string, (room: Room, mainId: string) => void, string][] = [
  [
    'a layer deleted',
    ({ ben: { graph } }, main) => graph.deleteNode(inside(graph, main, 'Label')),
    'Card(Dot Row(Inner(Glyph)))'
  ],
  [
    'a layer added',
    ({ ben: { graph } }, main) => {
      const added = graph.createNode('RECTANGLE', main, { name: 'New', ...BOX }).id
      graph.insertChildAt(added, main, 0)
    },
    `Card(New ${MADE})`
  ],
  [
    'layers reordered',
    ({ ben: { graph } }, main) => graph.insertChildAt(inside(graph, main, 'Row'), main, 0),
    'Card(Row(Inner(Glyph)) Label Dot)'
  ],
  [
    'a layer moved into a frame inside',
    ({ ben: { graph } }, main) =>
      graph.reparentNode(inside(graph, main, 'Dot'), inside(graph, main, 'Row')),
    'Card(Label Row(Inner(Glyph) Dot))'
  ],
  [
    'a component inside deleted',
    ({ ben: { graph } }, main) => graph.deleteNode(inside(graph, main, 'Inner')),
    'Card(Label Dot Row)'
  ],
  [
    'a frame inside deleted',
    ({ ben: { graph } }, main) => graph.deleteNode(inside(graph, main, 'Row')),
    'Card(Label Dot)'
  ]
]

describe.each(HIDDEN_BY)('a component hidden by %s comes back as it is now', (_by, hide) => {
  test.each(EDITS)('%s', async (_name, edit, contents) => {
    await withRoom(async (room) => {
      const { graph } = room
      const { mainId, bringBack } = await hide(room)
      await settleAll()
      const { x, y } = getNodeOrThrow(graph, mainId)
      edit(room, mainId)
      await settleAll()
      bringBack()
      expect(await room.seen()).toEqual({
        pages: [`Page 1(${contents})`, `Screens(${contents.replace('Card', 'Use=Card')})`],
        hidden: []
      })
      expect(getNodeOrThrow(graph, mainId)).toMatchObject({ x, y, deletedFrom: [] })
    })
  })

  test('a layer moved out onto the page', async () => {
    await withRoom(async (room) => {
      const { ben, screensId } = room
      const { mainId, bringBack } = await hide(room)
      await settleAll()
      ben.graph.reparentNode(inside(ben.graph, mainId, 'Dot'), screensId)
      await settleAll()
      bringBack()
      expect((await room.seen()).pages).toEqual([
        'Page 1(Card(Label Row(Inner(Glyph))))',
        'Screens(Use=Card(Label Row(Inner(Glyph))) Dot)'
      ])
    })
  })
})

test('a component set comes back with the variants it has now', async () => {
  await withRoom(async (room) => {
    const { ann, ben, graph, pageId, screensId, place } = room
    const setId = ann.recordEdit({ label: 'Create' }, () => {
      const set = graph.createNode('COMPONENT_SET', pageId, { name: 'Set', width: 400 }).id
      for (const name of ['Size=S', 'Size=M', 'Size=L']) {
        const variant = graph.createNode('COMPONENT', set, { name, ...BOX }).id
        graph.createNode('RECTANGLE', variant, { name: 'Plate', ...BOX })
      }
      return set
    })
    await place(inside(graph, setId, 'Size=M'), screensId)
    ann.undoAction()
    await settleAll()
    const variants = () => ben.graph.getChildren(setId)
    ben.graph.deleteNode(variants()[0].id)
    ben.graph.deleteNode(expectDefined(variants()[1].childIds[0], 'plate'))
    const added = ben.graph.createNode('COMPONENT', setId, { name: 'Size=XL', ...BOX }).id
    ben.graph.insertChildAt(added, setId, 0)
    await settleAll()
    for (let round = 0; round < 2; round++) {
      ann.redoAction()
      expect(await room.seen()).toEqual({
        pages: ['Page 1(Set(Size=XL Size=M(Plate) Size=L))', 'Screens(Use=Size=M(Plate))'],
        hidden: []
      })
      ann.undoAction()
      await settleAll()
    }
  })
})

test('a component brought back and moved by the other person stays there on redo', async () => {
  await withRoom(async (room) => {
    const { ann, ben, graph, pageId, screensId, place } = room
    const mainId = ann.recordEdit({ label: 'Create' }, () => card(graph, pageId))
    const useId = await place(mainId, screensId)
    ben.select([mainId])
    ben.deleteSelected()
    await settleAll()
    ann.undoAction()
    await settleAll()
    ben.undoAction()
    ben.graph.reparentNode(mainId, screensId)
    ben.graph.deleteNode(inside(ben.graph, mainId, 'Label'))
    ben.graph.deleteNode(useId)
    await settleAll()
    ann.redoAction()
    expect(await room.seen()).toEqual({
      pages: ['Page 1', 'Screens(Card(Dot Row(Inner(Glyph))))'],
      hidden: []
    })
  })
})
