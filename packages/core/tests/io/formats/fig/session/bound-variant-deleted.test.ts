import { afterEach, beforeAll, expect, test } from 'bun:test'

import { boundChip, layerNamed } from '#core-tests/helpers/bound-variants'

import { createEditor, type Editor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(initCodec)

const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.dispose()
  }
})

const labelTexts = (graph: SceneGraph): string[] =>
  [...graph.getAllNodes()]
    .filter(({ name, id }) => name === 'Label' && !id.startsWith('I'))
    .map(({ text }) => text)

/** Uses, a page not loaded, shows the loose variant only because its density picks it. */
async function deleteEditedVariant(): Promise<Editor> {
  const { editor: source, graph, collection, roomy, loose, chip } = boundChip()
  editors.push(source)
  graph.createNode('TEXT', loose.id, { name: 'Label', text: 'loose' })
  const uses = graph.addPage('Uses')
  graph.updateNode(uses.id, { variableModes: { [collection.id]: roomy } })
  graph.reparentNode(chip.id, uses.id)

  const opened = await parseFigFile(await exportFigFile(graph), { populate: 'first-page' })
  const editor = createEditor({ graph: opened, skipInitialGraphSetup: true })
  editor.subscribeToGraph()
  editors.push(editor)
  const variant = expectDefined([...opened.getAllNodes()].find(({ name }) => name === loose.name))
  const label = layerNamed(opened, variant.id, 'Label')
  editor.updateNodeWithUndo(label.id, { text: 'loose, edited' }, 'Edit text')
  editor.flushComponentSync()
  editor.select([variant.id])
  editor.deleteSelected()
  return editor
}

test('a deleted variant only a variable picks keeps its edit when the page using it loads', async () => {
  const editor = await deleteEditedVariant()
  const uses = expectDefined(editor.graph.getPages().find(({ name }) => name === 'Uses'))
  await editor.switchPage(uses.id)
  expect(labelTexts(editor.graph)).toEqual(['loose, edited'])
  editor.undo.undo()
  expect(labelTexts(editor.graph)).toEqual(['loose, edited'])
})
