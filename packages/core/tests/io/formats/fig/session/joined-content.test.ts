import { afterEach, beforeAll, expect, test } from 'bun:test'

import { addBadge, addIcons, FANCY, PLAIN } from '#core-tests/helpers/badge-components'
import { definitionsOf, guidOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import { savedFigRecords } from '#core-tests/helpers/fig/saved-records'
import { assignedGuids, recordNamed } from '#core-tests/helpers/fig/variant-properties'
import { intersection } from 'es-toolkit/array'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  opened.forEach(releaseReaderRecovery)
  opened.clear()
})

async function open(bytes: Uint8Array) {
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'all' })
  opened.add(graph)
  return graph
}

function badges(): SceneGraph {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  addIcons(graph)
  addBadge(graph, 'Kind=Plain', PLAIN)
  const fancy = addBadge(graph, 'Kind=Fancy', FANCY)
  const [shape] = graph.getChildren(layerNamed(graph, 'Kind=Fancy icon').id)
  openTestEditor({ graph }).updateNodeWithUndo(shape.id, { opacity: 0.5 })
  graph.createInstance(fancy.id, page, { name: 'Fancy use', y: 300 })
  return graph
}

function combine(graph: SceneGraph) {
  const editor = openTestEditor({ graph })
  editor.select(['Kind=Plain', 'Kind=Fancy'].map((name) => layerNamed(graph, name).id))
  editor.createComponentSetFromComponents()
  editor.flushComponentSync()
  return editor
}

for (const save of ['new', 'patched', 'whole'] as const) {
  test(`combined components are written with their own content and copies of the set’s properties, as in Figma (${save})`, async () => {
    const graph = save === 'new' ? badges() : await open(await exportFigFile(badges()))
    combine(graph)
    if (save === 'whole') {
      releaseFigArchive(graph)
    }
    const records = await savedFigRecords(graph)
    const icon = recordNamed(records, 'Kind=Fancy icon')
    expect({
      text: recordNamed(records, 'Kind=Fancy label').textData?.characters,
      visible: recordNamed(records, 'Kind=Fancy dot').visible ?? true,
      icon: guidOf(icon.symbolData?.symbolID),
      edits: symbolOverridesOf(icon).flatMap(({ opacity }) => opacity ?? [])
    }).toEqual({
      text: 'Fancy',
      visible: true,
      icon: guidOf(recordNamed(records, 'Sun').guid),
      edits: [0.5]
    })
    const copies = definitionsOf(recordNamed(records, 'Kind=Fancy'))
    expect(copies.map((copy) => Object.keys(copy).toSorted())).toEqual([
      ['id', 'parentPropDefId'],
      ['id', 'parentPropDefId'],
      ['id', 'parentPropDefId']
    ])
    expect(assignedGuids(recordNamed(records, 'Fancy use'))).toEqual([])
    expect(brokenPropertyLinks(records)).toEqual([])
  })
}

test('combining gives the set ids of its own, and every component keeps those it had, as in Figma', async () => {
  const NAMES = ['Kind=Plain', 'Kind=Fancy']
  const graph = await open(await exportFigFile(badges()))
  const idsOf = (records: NodeChange[], names: string[]) =>
    names.map((name) => definitionsOf(recordNamed(records, name)).map(({ id }) => guidOf(id)))
  const before = idsOf(await savedFigRecords(graph), NAMES)
  const { undo } = combine(graph)
  const set = expectDefined(graph.getNode(layerNamed(graph, 'Kind=Plain').parentId ?? ''), 'set')
  graph.updateNode(set.id, { name: 'Badge' })
  const after = await savedFigRecords(graph)
  expect(idsOf(after, NAMES).map((ids) => ids.toSorted())).toEqual(before)
  expect(intersection(idsOf(after, ['Badge']).flat(), before.flat())).toEqual([])
  undo.undo()
  expect(idsOf(await savedFigRecords(graph), NAMES)).toEqual(before)
})

test('a component that joined a set and left it opens again with the set’s defaults, as it was saved', async () => {
  const graph = await open(await exportFigFile(badges()))
  const editor = combine(graph)
  editor.reorderChildWithUndo(layerNamed(graph, 'Kind=Fancy').id, graph.getPages()[0].id, 0)
  editor.flushComponentSync()
  const looks = (seen: SceneGraph) =>
    ['Kind=Fancy', 'Fancy use'].map((name) => {
      const [label, dot, icon] = seen.getChildren(layerNamed(seen, name).id)
      const [shape] = seen.getChildren(icon.id)
      return [name, label.text, dot.visible, shape.name, shape.opacity]
    })
  const defaults = ['Plain', false, 'Moon shape', 1]
  const expected = [
    ['Kind=Fancy', ...defaults],
    ['Fancy use', ...defaults]
  ]
  expect(looks(graph)).toEqual(expected)
  expect(looks(await open(await exportFigFile(graph)))).toEqual(expected)
})
