import { expect, test } from 'bun:test'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { reopenFig } from '@open-pencil/test-support/fig/fixtures'

import { populateFigPage } from '#core/io/formats/fig'

function named(graph: SceneGraph, name: string) {
  return expectDefined(
    [...graph.getAllNodes()].find((node) => node.name === name),
    name
  )
}

/** An opened file whose page of instances is not loaded, with the component on `Library`. */
async function openedFile() {
  await initCodec()
  const source = new SceneGraph()
  const libraryId = source.addPage('Library').id
  const main = source.createNode('COMPONENT', libraryId, { name: 'Button', width: 80, height: 40 })
  source.createNode('TEXT', main.id, { name: 'Label', text: 'Go' })
  source.createInstance(main.id, source.addPage('Screens').id, { name: 'Use' })
  const graph = await reopenFig(source, { populate: 'first-page' })
  const [, library, screens] = graph.getPages()
  populateFigPage(graph, library.id)
  const editor = openTestEditor({ graph })
  await editor.switchPage(library.id)
  return { editor, graph, library, screens }
}

test.each(['component', 'page'])(
  'undoing the delete of a %s works though a page using it was loaded since',
  async (deleted) => {
    const { editor, graph, library, screens } = await openedFile()
    const mainId = named(graph, 'Button').id
    editor.updateNodeWithUndo(mainId, { opacity: 0.5 })
    if (deleted === 'page') {
      await editor.deletePage(library.id)
    } else {
      editor.select([mainId])
      editor.deleteSelected()
    }
    populateFigPage(graph, screens.id)
    expect(getNodeOrThrow(graph, mainId).deletedFrom).not.toEqual([])

    editor.undoAction()

    expect(getNodeOrThrow(graph, mainId)).toMatchObject({
      parentId: library.id,
      opacity: 0.5,
      deletedFrom: []
    })
    const use = named(graph, 'Use')
    expect(use).toMatchObject({ type: 'INSTANCE', componentId: mainId })
    const reopened = await reopenFig(graph, { populate: 'all' })
    expect(reopened.getChildren(named(reopened, 'Use').id)).toMatchObject([{ text: 'Go' }])
    expect(reopened.getNode(named(reopened, 'Button').parentId ?? '')?.name).toBe('Library')

    editor.redoAction()

    expect(named(graph, 'Use').type).toBe('FRAME')
    const saved = await reopenFig(graph, { populate: 'all' })
    expect(saved.getChildren(named(saved, 'Use').id)).toMatchObject([{ text: 'Go' }])
  }
)
