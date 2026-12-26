import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import {
  cardEditor,
  disposeCardEditors,
  expectOneStep,
  fillMainSlot,
  layerNamed,
  putPanelInItem
} from '#core-tests/helpers/slot-card'

import { FigmaAPI, type FigmaNodeProxy } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { ownsSlotContent } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(() => initCodec())
afterEach(disposeCardEditors)

function layerIn(graph: SceneGraph, root: SceneNode, name: string): SceneNode {
  const layers = graph.flattenTree(root.id).map(({ node }) => node)
  return expectDefined(
    layers.find((node) => node.name === name),
    name
  )
}

/**
 * `Placed`, an instance whose slot still shows its component's `Lamp`, `Tray` and `Bundle`, a
 * group holding `Leaf`, beside a locked `Title`.
 */
function unclaimedSlot() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const size = { width: 20, height: 20 }
  const panel = graph.createNode('COMPONENT', pageId, {
    name: 'Panel',
    width: 200,
    height: 200,
    componentPropertyDefinitions: [
      { id: 'panel:body', name: 'Body', type: 'SLOT', defaultValue: '' }
    ]
  })
  graph.createNode('RECTANGLE', panel.id, { name: 'Title', ...size })
  const body = graph.createNode('FRAME', panel.id, {
    name: 'Body',
    width: 180,
    height: 180,
    componentPropertyReferences: [{ propertyId: 'panel:body', field: 'SLOT_CONTENT' }]
  })
  graph.createNode('RECTANGLE', body.id, { name: 'Lamp', ...size })
  graph.createNode('RECTANGLE', body.id, { name: 'Tray', x: 10, ...size })
  const bundle = graph.createNode('GROUP', body.id, { name: 'Bundle', ...size })
  graph.createNode('RECTANGLE', bundle.id, { name: 'Leaf', ...size })
  const placed = expectDefined(graph.createInstance(panel.id, pageId, { name: 'Placed' }))
  const api = new FigmaAPI(graph)
  const layer = (name: string) =>
    expectDefined(api.getNodeById(layerIn(graph, placed, name).id), name)
  return { api, graph, placed, layer }
}

type Layer = (name: string) => FigmaNodeProxy

const EDITS: [string, (api: FigmaAPI, layer: Layer) => unknown, string[]][] = [
  [
    'group',
    (api, layer) => api.group([layer('Lamp')], layer('Body')),
    ['Tray', 'Bundle > Leaf', 'Group > Lamp']
  ],
  ['ungroup', (api, layer) => api.ungroup(layer('Bundle')), ['Lamp', 'Tray', 'Leaf']],
  [
    'union',
    (api, layer) => api.union([layer('Lamp'), layer('Tray')], layer('Body')),
    ['Bundle > Leaf', 'Union > Lamp, Tray']
  ],
  [
    'flatten',
    (api, layer) => api.flatten([layer('Lamp')], layer('Body')),
    ['Tray', 'Bundle > Leaf', 'Lamp']
  ],
  [
    'group on the page',
    (api, layer) => api.group([layer('Lamp')], api.currentPage),
    ['Tray', 'Bundle > Leaf']
  ]
]

function slotContent(graph: SceneGraph, instance: SceneNode): string[] {
  return graph.getChildren(layerIn(graph, instance, 'Body').id).map((node) => {
    const inside = graph.getChildren(node.id).map(({ name }) => name)
    return inside.length > 0 ? `${node.name} > ${inside.join(', ')}` : node.name
  })
}

describe('restructuring a slot its instance has not edited', () => {
  test.each(EDITS)('%s survives a save', async (_name, edit, content) => {
    const { api, graph, placed, layer } = unclaimedSlot()

    edit(api, layer)

    expect(slotContent(graph, placed)).toEqual(content)
    const saved = await parseFigFile((await exportFigFile(graph)).slice().buffer)
    const reopened = expectDefined([...saved.getAllNodes()].find(({ name }) => name === 'Placed'))
    expect(slotContent(saved, reopened)).toEqual(content)
  })

  // Claiming the outer slot gives the layers inside the component it shows new ids.
  test.each<[string, (api: FigmaAPI, layers: FigmaNodeProxy[], parent: FigmaNodeProxy) => string]>([
    ['group', (api, layers, parent) => api.group(layers, parent).id],
    ['subtract', (api, layers, parent) => api.subtract(layers, parent).id],
    ['flatten', (api, layers, parent) => api.flatten(layers, parent).id]
  ])('%s takes layers of a slot and of one inside a component it shows', async (_name, edit) => {
    const editor = await cardEditor()
    putPanelInItem(editor)
    fillMainSlot(editor)
    const { graph } = editor
    const api = new FigmaAPI(graph)
    const useId = layerNamed(graph, 'Use').id
    const layer = (name: string) =>
      expectDefined(api.getNodeById(layerNamed(graph, name, useId).id), name)

    await expectOneStep(editor, () => {
      editor.recordEdit({ label: 'Script' }, () => {
        const [body, panelSlot] = [layer('Body'), layer('Panel slot')]
        const madeId = edit(api, [layer('Default'), layer('Base')], body)
        const [wrap] = body.children
        expect(body.children.map(({ id }) => id)).toEqual([wrap.id, madeId])
        expect(wrap.name).toBe('Wrap')
        expect(panelSlot.children).toEqual([])
        const slots = [body, panelSlot].map(({ id }) => expectDefined(graph.getNode(id)))
        expect(slots.map((slot) => ownsSlotContent(graph, slot))).toEqual([true, true])
      })
    })
  })

  test('the locked part of an instance refuses it and nothing changes', () => {
    const { api, graph, placed, layer } = unclaimedSlot()
    const before = graph.flattenTree(placed.id).map(({ node }) => node.id)
    const locked = expectDefined(api.getNodeById(placed.id))
    const refused = 'Cannot move node. New parent is an instance or is inside of an instance'

    expect(() => api.group([layer('Lamp')], locked)).toThrow(`in group: ${refused}`)
    expect(() => api.flatten([layer('Title')], locked)).toThrow(`in flatten: ${refused}`)
    expect(() => api.union([layer('Lamp'), layer('Tray')], locked)).toThrow(`in union: ${refused}`)
    expect(() => api.ungroup(layer('Body'))).toThrow(`in ungroup: ${refused}`)

    expect(graph.flattenTree(placed.id).map(({ node }) => node.id)).toEqual(before)
    expect(ownsSlotContent(graph, layerIn(graph, placed, 'Body'))).toBe(false)
  })

  test('group refuses an empty list and leaves the slot as it was', () => {
    const { api, graph, placed, layer } = unclaimedSlot()
    const before = slotContent(graph, placed)

    expect(() => api.group([], layer('Body'))).toThrow('Need at least 1 node to group')

    expect(slotContent(graph, placed)).toEqual(before)
    expect(ownsSlotContent(graph, layerIn(graph, placed, 'Body'))).toBe(false)
  })
})
