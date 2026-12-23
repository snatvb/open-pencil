import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { slotPropertyId } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'
import { releaseFigPopulationWorker } from '#core/kiwi/fig/population/client'

type Editor = ReturnType<typeof createEditor>

beforeAll(initCodec)

const editors: Editor[] = []

function openEditor(...args: Parameters<typeof createEditor>): Editor {
  const editor = createEditor(...args)
  editors.push(editor)
  return editor
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.dispose()
  }
})

const firstPage = (graph: SceneGraph) => expectDefined(graph.getPages().at(0)).id

function find(graph: SceneGraph, name: string, root = firstPage(graph)): SceneNode {
  const match = graph.flattenTree(root).find(({ node }) => node.name === name)
  return expectDefined(match?.node, name)
}

function slotOf(graph: SceneGraph, instance: string): SceneNode {
  const layers = graph.flattenTree(find(graph, instance).id)
  return expectDefined(layers.find(({ node }) => slotPropertyId(node))?.node, 'slot')
}

const shownIn = (graph: SceneGraph, instance: string) =>
  graph.flattenTree(slotOf(graph, instance).id).map(({ node }) => node.name)

function place(graph: SceneGraph, component: SceneNode, parent: string, name: string): void {
  const instance = expectDefined(graph.createInstance(component.id, parent))
  graph.updateNode(instance.id, { name })
}

function plainSlot(graph: SceneGraph, page: string): SceneNode {
  const component = graph.createNode('COMPONENT', page, {
    name: 'Inner',
    componentPropertyDefinitions: [
      { id: 'prop:body', name: 'Body', type: 'SLOT', defaultValue: '' }
    ]
  })
  graph.createNode('FRAME', component.id, {
    name: 'Body',
    componentPropertyReferences: [{ propertyId: 'prop:body', field: 'SLOT_CONTENT' }]
  })
  return component
}

function slotInVariants(graph: SceneGraph, page: string): SceneNode {
  const inner = plainSlot(graph, page)
  const api = new FigmaAPI(graph)
  const variants = ['A', 'B'].map((state) => {
    const variant = api.createComponent()
    variant.name = `State=${state}`
    place(graph, inner, variant.id, 'Held')
    return variant
  })
  api.combineAsVariants(variants, api.currentPage)
  return expectDefined(graph.getNode(variants[0].id))
}

/** A plain slot, beside a Panel on the internal canvas that nests a Mark with no layers. */
function slotBesideInternalPanel(graph: SceneGraph, page: string): SceneNode {
  const internal = graph.addPage('Internal Only Canvas')
  graph.updateNode(internal.id, { internalOnly: true })
  const mark = graph.createNode('COMPONENT', internal.id, { name: 'Mark' })
  const panel = graph.createNode('COMPONENT', internal.id, { name: 'Panel' })
  const frame = graph.createNode('FRAME', panel.id, { name: 'Frame' })
  graph.createNode('RECTANGLE', frame.id, { name: 'Line' })
  place(graph, mark, panel.id, 'Marked')
  place(graph, panel, page, 'Shown')
  return plainSlot(graph, page)
}

/** An opened document whose Use and Other each hold a Box with a Dot in the slot. */
async function openedWithFilledSlots(
  component: (graph: SceneGraph, page: string) => SceneNode
): Promise<Editor> {
  const editor = openEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const main = component(graph, page)
  for (const name of ['Use', 'Other']) {
    place(graph, main, page, name)
    const box = editor.createShape('FRAME', 0, 0, 50, 50, slotOf(graph, name).id, 'Box')
    editor.createShape('RECTANGLE', 0, 0, 5, 5, box, 'Dot')
  }
  const bytes = await exportFigFile(graph)
  return openEditor({ graph: await parseFigFile(bytes.slice().buffer) })
}

function slotContentIn(bytes: Uint8Array): string[][] {
  const { nodeChanges } = parseFigBuffer(bytes.slice().buffer)
  const under = (id: string): string[] =>
    nodeChanges.flatMap(({ guid, name, parentIndex }) =>
      guid && parentIndex && guidToString(parentIndex.guid) === id
        ? [name ?? '', ...under(guidToString(guid))]
        : []
    )
  return nodeChanges.flatMap(({ guid, isSlotContent }) =>
    guid && isSlotContent ? [under(guidToString(guid))] : []
  )
}

const deleteLayer = (editor: Editor, layer: SceneNode) => {
  editor.select([layer.id])
  editor.deleteSelected()
}

const clear = (editor: Editor) => editor.clearSlot(slotOf(editor.graph, 'Use').id)
const deleteBox = (editor: Editor) =>
  deleteLayer(editor, find(editor.graph, 'Box', find(editor.graph, 'Use').id))

const CASES = [
  { edit: 'clearing a slot', component: plainSlot, run: clear, use: [] },
  { edit: 'deleting a frame in a slot', component: plainSlot, run: deleteBox, use: [] },
  { edit: 'clearing a nested slot', component: slotInVariants, run: clear, use: [] },
  { edit: 'deleting a frame in a nested slot', component: slotInVariants, run: deleteBox, use: [] },
  {
    edit: 'detaching the instance around a nested slot',
    component: slotInVariants,
    run: (editor: Editor) => {
      editor.select([find(editor.graph, 'Use').id])
      editor.detachInstance()
    },
    use: ['Box', 'Dot']
  },
  {
    edit: 'switching the variant around a nested slot',
    component: slotInVariants,
    run: (editor: Editor) =>
      editor.switchInstanceVariant(find(editor.graph, 'Use').id, 'State', 'B'),
    use: ['Box', 'Dot']
  }
]

const deleteInternalLayer = ({ graph }: Editor, name: string) => {
  const internal = expectDefined(graph.getPages(true).find((page) => page.internalOnly))
  graph.deleteNode(find(graph, name, internal.id).id)
}

const REFUSED = [
  {
    edit: 'clearing a slot and deleting a frame on the internal canvas',
    run: (editor: Editor) => {
      clear(editor)
      deleteInternalLayer(editor, 'Frame')
    }
  },
  {
    edit: 'deleting a component with no layers on the internal canvas',
    run: (editor: Editor) => deleteInternalLayer(editor, 'Mark')
  }
]

describe('an opened file with filled slots', () => {
  test.each(REFUSED)('refuses to save after $edit', async ({ run }) => {
    const editor = await openedWithFilledSlots(slotBesideInternalPanel)
    run(editor)
    await expect(exportFigFile(editor.graph)).rejects.toThrow('deleted after the file opened')
  })

  test.each(CASES)('saves after $edit', async ({ component, run, use }) => {
    const editor = await openedWithFilledSlots(component)
    run(editor)
    let { graph } = editor
    for (const archive of ['kept', 'released']) {
      if (archive === 'released') releaseFigPopulationWorker(graph)
      const bytes = await exportFigFile(graph)
      expect(slotContentIn(bytes).toSorted((a, b) => a.length - b.length)).toEqual([
        use,
        ['Box', 'Dot']
      ])
      graph = await parseFigFile(bytes.slice().buffer)
      expect(shownIn(graph, 'Use')).toEqual(use)
      expect(shownIn(graph, 'Other')).toEqual(['Box', 'Dot'])
    }
  })
})
