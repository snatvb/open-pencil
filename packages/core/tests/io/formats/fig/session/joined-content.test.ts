import { afterEach, beforeAll, expect, test } from 'bun:test'

import { addBadge, addIcons, FANCY, PLAIN } from '#core-tests/helpers/badge-components'
import { definitionsOf, guidOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import {
  asInstance,
  assignedGuids,
  named,
  recordNamed,
  recordsOf
} from '#core-tests/helpers/fig/variant-properties'
import { disposeEditors, openEditor } from '#core-tests/helpers/open-editor'
import { intersection } from 'es-toolkit/array'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  disposeEditors()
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
  const [shape] = graph.getChildren(named(graph, 'Kind=Fancy icon').id)
  openEditor({ graph }).updateNodeWithUndo(shape.id, { opacity: 0.5 })
  graph.createInstance(fancy.id, page, { name: 'Fancy use', y: 300 })
  return graph
}

function combine(graph: SceneGraph) {
  const editor = openEditor({ graph })
  editor.select(['Kind=Plain', 'Kind=Fancy'].map((name) => named(graph, name).id))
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
    const records = recordsOf(await exportFigFile(graph))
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
  const before = idsOf(recordsOf(await exportFigFile(graph)), NAMES)
  const { undo } = combine(graph)
  const set = expectDefined(graph.getNode(named(graph, 'Kind=Plain').parentId ?? ''), 'set')
  graph.updateNode(set.id, { name: 'Badge' })
  const after = recordsOf(await exportFigFile(graph))
  expect(idsOf(after, NAMES).map((ids) => ids.toSorted())).toEqual(before)
  expect(intersection(idsOf(after, ['Badge']).flat(), before.flat())).toEqual([])
  undo.undo()
  expect(idsOf(recordsOf(await exportFigFile(graph)), NAMES)).toEqual(before)
})

function look(graph: SceneGraph, name: string) {
  const [label, dot, icon] = graph.getChildren(named(graph, name).id)
  return [label.text, dot.visible, graph.getNode(icon.componentId ?? '')?.name]
}

test.each(['patched', 'whole'])(
  'deleting a used variant of an opened file leaves its instances as they were (%s)',
  async (save) => {
    const source = badges()
    const fancy = named(source, 'Kind=Fancy').id
    const own = source.createInstance(fancy, source.getPages()[0].id, { name: 'Fancy own' })
    asInstance(source, own?.id ?? '').setProperties({ 'Label#Kind=Fancy:label': 'Mine' })
    combine(source)
    const graph = await open(await exportFigFile(source))
    const looks = (seen: SceneGraph) => ['Fancy use', 'Fancy own'].map((name) => look(seen, name))
    const before = looks(graph)
    expect(before).toEqual([
      ['Plain', false, 'Sun'],
      ['Mine', false, 'Sun']
    ])
    const main = named(graph, 'Kind=Fancy')
    const defaults = () => main.componentPropertyDefinitions.map(({ defaultValue }) => defaultValue)
    const editor = openEditor({ graph })
    editor.select([main.id])
    editor.deleteSelected()
    for (const [replay, expected] of [
      [() => undefined, ['Plain', 'false', named(graph, 'Sun').id]],
      [() => editor.undo.undo(), []],
      [() => editor.undo.redo(), ['Plain', 'false', named(graph, 'Sun').id]]
    ] as const) {
      replay()
      editor.flushComponentSync()
      expect(defaults()).toEqual([...expected])
      expect(looks(graph)).toEqual(before)
    }
    if (save === 'whole') {
      releaseFigArchive(graph)
    }
    expect(looks(await open(await exportFigFile(graph)))).toEqual(before)
  }
)

test('a component that joined a set and left it opens again with its own content', async () => {
  const graph = await open(await exportFigFile(badges()))
  const editor = combine(graph)
  editor.reorderChildWithUndo(named(graph, 'Kind=Fancy').id, graph.getPages()[0].id, 0)
  const reopened = await open(await exportFigFile(graph))
  for (const name of ['Kind=Fancy', 'Fancy use']) {
    const [label, dot, icon] = reopened.getChildren(named(reopened, name).id)
    const main = reopened.getNode(icon.componentId ?? '')
    expect([name, label.text, dot.visible, main?.name]).toEqual([name, 'Fancy', true, 'Sun'])
    expect(reopened.getChildren(icon.id)[0].opacity).toBe(0.5)
  }
})
