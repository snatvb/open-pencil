import { afterEach, beforeAll, expect, test } from 'bun:test'

import {
  boundGuid,
  definitionsOf,
  guidOf,
  variantRecords
} from '#core-tests/helpers/fig/component-sets'
import {
  assignedGuids,
  copiesOf,
  named,
  recordNamed,
  recordsOf
} from '#core-tests/helpers/fig/variant-properties'
import { dotSwitchedOn, LATCH_DOT, latchDocument, WORKING_DOT } from '#core-tests/helpers/latch-set'
import { disposeEditors, openEditor } from '#core-tests/helpers/open-editor'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { deserializeSceneGraph, serializeSceneGraph } from '#core/kiwi/fig/parse/transfer'
import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import {
  recoverReaderPage,
  registerReaderRecovery,
  releaseReaderRecovery
} from '#core/kiwi/fig/session/document-state'
import { openReaderSession } from '#core/kiwi/fig/session/reader'

type Opened = 'new' | 'all' | 'first-page'
const OPENED: Opened[] = ['new', 'all', 'first-page']

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  disposeEditors()
  opened.forEach(releaseReaderRecovery)
  opened.clear()
})

async function open(bytes: Uint8Array, populate: 'all' | 'first-page' = 'all') {
  const graph = await parseFigFile(bytes.slice().buffer, { populate })
  opened.add(graph)
  return graph
}

async function latchOpened(as: Opened): Promise<SceneGraph> {
  const source = latchDocument()
  return as === 'new' ? source : open(await exportFigFile(source), as)
}

function deleteLayers(graph: SceneGraph, ...names: string[]) {
  const editor = openEditor({ graph })
  editor.select(names.map((name) => named(graph, name).id))
  editor.deleteSelected()
  return editor
}

function dotGuids(records: NodeChange[], state = 'Shut') {
  return {
    defined: definitionsOf(recordNamed(records, `State=${state}`)).map(({ id }) => guidOf(id)),
    bound: boundGuid(recordNamed(records, `${state} dot`), 'VISIBLE'),
    assigned: ['Here', 'Use'].flatMap((name) => assignedGuids(recordNamed(records, name)))
  }
}

test.each(OPENED)(
  'a deleted variant’s property still switches its instances after two saves (%s)',
  async (as) => {
    const graph = await latchOpened(as)
    deleteLayers(graph, 'State=Shut')
    const first = await exportFigFile(graph)
    const edited = await open(first)
    const editor = openEditor({ graph: edited })
    editor.updateNodeWithUndo(named(edited, 'State=Shut').id, { opacity: 0.5 })
    const second = await exportFigFile(edited)
    for (const bytes of [first, second]) {
      const reopened = await open(bytes)
      expect(dotSwitchedOn(reopened, named(reopened, 'Here').id)).toEqual(WORKING_DOT)
      expect(dotSwitchedOn(reopened, named(reopened, 'Use').id)).toEqual(WORKING_DOT)
    }
    expect(dotGuids(recordsOf(second))).toEqual(dotGuids(recordsOf(first)))
  }
)

test.each(OPENED)(
  'a deleted variant’s file names its property by one GUID the set does not have (%s)',
  async (as) => {
    const graph = await latchOpened(as)
    deleteLayers(graph, 'State=Shut')
    const records = recordsOf(await exportFigFile(graph))
    const { defined, bound, assigned } = dotGuids(records)
    expect(defined).toEqual([expectDefined(bound, 'bound property')])
    expect(assigned).toEqual([bound, bound])
    expect(copiesOf(recordNamed(records, 'State=Shut'))[0].parentPropDefId).toBeUndefined()
    const ofSet = definitionsOf(recordNamed(records, 'Latch')).map(({ id }) => guidOf(id))
    expect(ofSet).not.toContain(bound)
  }
)

test('a deleted variant keeps the GUID its file gave its copy of the property', async () => {
  const bytes = await exportFigFile(latchDocument())
  const [copy] = copiesOf(recordNamed(recordsOf(bytes), 'State=Shut'))
  const graph = await open(bytes)
  deleteLayers(graph, 'State=Shut')
  expect(dotGuids(recordsOf(await exportFigFile(graph))).defined).toEqual([guidOf(copy.id)])
})

test('a deleted variant brought back by undo links its copies to the set again', async () => {
  const bytes = await exportFigFile(latchDocument())
  const graph = await open(bytes)
  deleteLayers(graph, 'State=Shut').undo.undo()
  const [before, after] = [recordsOf(bytes), recordsOf(await exportFigFile(graph))].map((records) =>
    variantRecords(records, recordNamed(records, 'Latch')).map(copiesOf)
  )
  expect(after).toEqual(before)
})

test('variants deleted from a set that goes too define their properties apart', async () => {
  const graph = latchDocument()
  const page = graph.getPages()[0].id
  graph.createInstance(named(graph, 'State=Open').id, page, { name: 'Other' })
  deleteLayers(graph, 'State=Shut')
  deleteLayers(graph, 'State=Open')
  deleteLayers(graph, 'Latch')
  const records = recordsOf(await exportFigFile(graph))
  const [open, shut] = [dotGuids(records, 'Open'), dotGuids(records, 'Shut')]
  expect(open.defined).toEqual([expectDefined(open.bound, 'open property')])
  expect(shut.defined).toEqual([expectDefined(shut.bound, 'shut property')])
  expect(open.bound).not.toBe(shut.bound)
})

function moveToFirstPage(graph: SceneGraph) {
  const editor = openEditor({ graph })
  editor.reorderChildWithUndo(named(graph, 'State=Shut').id, graph.getPages()[0].id, 0)
  return editor
}

test.each(OPENED)(
  'a variant moved out of its set keeps the set’s property through two saves (%s)',
  async (as) => {
    const graph = await latchOpened(as)
    moveToFirstPage(graph)
    const first = await exportFigFile(graph)
    const edited = await open(first)
    const editor = openEditor({ graph: edited })
    editor.updateNodeWithUndo(named(edited, 'State=Shut').id, { opacity: 0.5 })
    const second = await exportFigFile(edited)
    for (const bytes of [first, second]) {
      const reopened = await open(bytes)
      const moved = named(reopened, 'State=Shut')
      expect(moved.parentId).toBe(reopened.getPages()[0].id)
      expect(moved.componentPropertyDefinitions.map(({ name }) => name)).toEqual(['Show dot'])
      for (const { id, componentId } of [named(reopened, 'Here'), named(reopened, 'Use')]) {
        expect(componentId).toBe(moved.id)
        expect(dotSwitchedOn(reopened, id)).toEqual(WORKING_DOT)
      }
    }
    expect(dotGuids(recordsOf(second))).toEqual(dotGuids(recordsOf(first)))
  }
)

test('a variant moved out of its set keeps its own GUIDs on its layers in a whole save', async () => {
  const bytes = await exportFigFile(latchDocument())
  const graph = await open(bytes)
  openEditor({ graph }).reparentNodes([named(graph, 'State=Shut').id], graph.getPages()[0].id)
  releaseFigArchive(graph)
  const { bound, assigned } = dotGuids(recordsOf(await exportFigFile(graph)))
  const saved = dotGuids(recordsOf(bytes))
  expect({ bound, assigned }).toEqual({ bound: saved.bound, assigned: saved.assigned })
})

test('a duplicate of a variant defines the property apart from it once both are deleted', async () => {
  const graph = await latchOpened('all')
  const shut = named(graph, 'State=Shut')
  const slam = expectDefined(
    graph.cloneTree(shut.id, named(graph, 'Latch').id, {
      name: 'State=Slam',
      componentPropertyValues: { State: 'Slam' }
    }),
    'duplicate'
  )
  graph.createInstance(slam.id, graph.getPages()[0].id, { name: 'Slam use' })
  deleteLayers(graph, 'State=Shut', 'State=Slam')
  const records = recordsOf(await exportFigFile(graph))
  const [original, copy] = ['State=Shut', 'State=Slam'].map((name) =>
    definitionsOf(recordNamed(records, name)).map(({ id }) => guidOf(id))
  )
  expect(copy).toHaveLength(1)
  expect(copy).not.toEqual(original)
})

test('a variant added after another was deleted takes none of its property GUIDs', async () => {
  const graph = await latchOpened('all')
  deleteLayers(graph, 'State=Shut')
  graph.cloneTree(named(graph, 'State=Open').id, named(graph, 'Latch').id, { name: 'State=Ajar' })
  releaseFigArchive(graph)
  const records = recordsOf(await exportFigFile(graph))
  const defined = records.flatMap((record) => copiesOf(record).map(({ id }) => guidOf(id)))
  expect(defined).toHaveLength(new Set(defined).size)
})

test.each(OPENED)(
  'a moved variant’s file names its property by one GUID the set does not have (%s)',
  async (as) => {
    const graph = await latchOpened(as)
    moveToFirstPage(graph)
    const records = recordsOf(await exportFigFile(graph))
    const { defined, bound, assigned } = dotGuids(records)
    expect(defined).toEqual([expectDefined(bound, 'bound property')])
    expect(assigned).toEqual([bound, bound])
    expect(copiesOf(recordNamed(records, 'State=Shut'))[0].parentPropDefId).toBeUndefined()
    const ofSet = definitionsOf(recordNamed(records, 'Latch')).map(({ id }) => guidOf(id))
    expect(ofSet).not.toContain(bound)
    expect(dotGuids(records, 'Open').defined).not.toContain(bound)
  }
)

test('a variant moved out and undone writes the records it had', async () => {
  const bytes = await exportFigFile(latchDocument())
  const graph = await open(bytes)
  const saved = async () =>
    recordsOf(await exportFigFile(graph)).filter(({ name }) => name?.startsWith('State='))
  const before = await saved()
  moveToFirstPage(graph).undo.undo()
  expect(await saved()).toEqual(before)
})

test('a moved variant’s own reference names the GUID it defines', async () => {
  const graph = latchDocument()
  graph.updateNode(named(graph, 'State=Shut').id, {
    componentPropertyReferences: [{ propertyId: LATCH_DOT, field: 'VISIBLE' }]
  })
  moveToFirstPage(graph)
  const records = recordsOf(await exportFigFile(graph))
  expect(dotGuids(records).defined).toEqual([
    boundGuid(recordNamed(records, 'State=Shut'), 'VISIBLE')
  ])
})

test('a variant that left a set whose variants define the property has a GUID of its own', async () => {
  const graph = latchDocument()
  openEditor({ graph }).reorderChildWithUndo(
    named(graph, 'State=Open').id,
    graph.getPages()[0].id,
    0
  )
  const set = named(graph, 'Latch')
  const [dot, state] = set.componentPropertyDefinitions
  graph.updateNode(set.id, { componentPropertyDefinitions: [state] })
  graph.updateNode(named(graph, 'State=Shut').id, { componentPropertyDefinitions: [dot] })
  const records = recordsOf(await exportFigFile(graph))
  const ofSet = definitionsOf(recordNamed(records, 'Latch')).map(({ id }) => guidOf(id))
  const { defined, bound } = dotGuids(records, 'Open')
  expect(defined).toEqual([expectDefined(bound, 'bound property')])
  expect(ofSet).toHaveLength(2)
  expect(ofSet).not.toContain(bound)
})

test('components that were never variants keep a property ID they share, as Figma’s files have', async () => {
  const graph = new SceneGraph()
  const dot = { id: LATCH_DOT, name: 'Show dot', type: 'BOOLEAN', defaultValue: 'true' } as const
  for (const name of ['First', 'Second']) {
    graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name,
      componentPropertyDefinitions: [dot]
    })
  }
  const records = recordsOf(await exportFigFile(graph))
  const [first, second] = ['First', 'Second'].map((name) =>
    definitionsOf(recordNamed(records, name)).map(({ id }) => guidOf(id))
  )
  expect(first).toHaveLength(1)
  expect(second).toEqual(first)
})

test('a page loaded after the move finds the moved variant’s property', async () => {
  const bytes = (await exportFigFile(latchDocument())).slice().buffer
  const session = openReaderSession(bytes, 'first-page')
  const graph = deserializeSceneGraph(serializeSceneGraph(session.graph))
  registerReaderRecovery(graph, bytes, structuredClone(session.checkpoint()))
  opened.add(graph)
  moveToFirstPage(graph)
  expect(recoverReaderPage(graph, graph.getPages()[1].id)).toBe(true)
  expect(dotSwitchedOn(graph, named(graph, 'Use').id)).toEqual(WORKING_DOT)
})
