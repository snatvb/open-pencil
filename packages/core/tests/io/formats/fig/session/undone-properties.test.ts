import { afterEach, beforeAll, expect, test } from 'bun:test'

import { addBadge, addIcons, FANCY, PLAIN } from '#core-tests/helpers/badge-components'
import { encodeArchive } from '#core-tests/helpers/fig/archive'
import { definitionsOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import { savedFigRecords } from '#core-tests/helpers/fig/saved-records'
import {
  asInstance,
  copiesOf,
  lampDocument,
  recordNamed,
  recordsOf,
  referencedGuids
} from '#core-tests/helpers/fig/variant-properties'

import type { Editor } from '@open-pencil/core'
import { FigmaAPI, type FigmaComponentNode } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { claimSlotContent, instanceSlotFrames, slotScope } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { populateAllFigPages, releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  opened.forEach(releaseReaderRecovery)
  opened.clear()
})

async function open(bytes: Uint8Array, populate: 'all' | 'first-page' = 'all') {
  const graph = await parseFigFile(bytes.slice().buffer, { populate })
  opened.add(graph)
  return graph
}

function componentCalled(graph: SceneGraph, name: string) {
  return expectDefined(
    [...graph.getAllNodes()].find(
      (node) => node.type === 'COMPONENT' && (node.name === name || node.name.endsWith(`=${name}`))
    ),
    name
  )
}

const setOf = (graph: SceneGraph) => componentCalled(graph, 'Plain').parentId ?? ''

type Edit = (graph: SceneGraph, editor: Editor) => void

const combine: Edit = (graph, editor) => {
  editor.select(['Plain', 'Fancy'].map((name) => componentCalled(graph, name).id))
  editor.createComponentSetFromComponents()
}
const moveIn =
  (name: string): Edit =>
  (graph, editor) => {
    editor.reorderChildWithUndo(componentCalled(graph, name).id, setOf(graph), 0)
  }
const moveOut =
  (name: string): Edit =>
  (graph, editor) => {
    editor.reorderChildWithUndo(componentCalled(graph, name).id, graph.getPages()[0].id, 0)
  }

const USES = ['Plain', 'Fancy', 'Extra', 'Nested']

function setOwnValues(graph: SceneGraph, instanceId: string) {
  const instance = asInstance(graph, instanceId)
  const keyOf = (name: string) =>
    expectDefined(
      Object.keys(instance.componentProperties).find((key) => key.startsWith(`${name}#`)),
      name
    )
  instance.setProperties({ [keyOf('Label')]: 'Mine', [keyOf('Dot')]: false })
}

function badgesUsedOnAnotherPage() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  addIcons(graph)
  const badges = [
    addBadge(graph, 'Plain', PLAIN),
    addBadge(graph, 'Fancy', FANCY),
    addBadge(graph, 'Extra', FANCY)
  ]
  const card = graph.createNode('COMPONENT', page, { name: 'Card', y: 900 })
  graph.createInstance(badges[1].id, card.id)
  const uses = graph.addPage('Uses').id
  for (const { id, name } of badges) {
    const use = expectDefined(graph.createInstance(id, uses, { name: `${name} use` }), name)
    setOwnValues(graph, use.id)
  }
  const nested = expectDefined(graph.createInstance(card.id, uses, { name: 'Nested use' }), 'card')
  setOwnValues(graph, nested.childIds[0])
  return graph
}

function useShown(graph: SceneGraph, name: string) {
  const use = layerNamed(graph, `${name} use`)
  const instance = name === 'Nested' ? graph.getChildren(use.id)[0] : use
  const [label, dot] = graph.getChildren(instance.id)
  const values = Object.entries(asInstance(graph, instance.id).componentProperties)
  const inPanel = (property: string) =>
    values.find(([key]) => key.startsWith(`${property}#`))?.[1].value
  return {
    canvas: [label.text, dot.visible],
    panel: [inPanel('Label'), inPanel('Dot')]
  }
}

const OWN_VALUES = { canvas: ['Mine', false], panel: ['Mine', false] }

type Step = 'save' | 'undo' | 'redo' | 'load the page'

const EDITS: [string, Edit[], Edit[]][] = [
  ['combined', [], [combine]],
  ['moved in', [combine], [moveIn('Extra')]],
  ['moved out and back', [combine], [moveOut('Fancy'), moveIn('Fancy')]],
  ['moved back after a save', [combine, moveOut('Fancy')], [moveIn('Fancy')]],
  ['combined and one more moved in', [], [combine, moveIn('Extra')]],
  ['moved in and out', [combine], [moveIn('Extra'), moveOut('Extra')]]
]

const HISTORIES: Step[][] = [
  ['save', 'undo', 'save'],
  ['save', 'undo', 'redo', 'save'],
  ['load the page', 'undo', 'save'],
  ['undo', 'load the page', 'redo', 'save']
]

for (const save of ['patched', 'whole'] as const) {
  for (const history of HISTORIES) {
    test.each(EDITS)(
      `instances on a page not loaded keep their values when components are %s, then ${history.join(', ')} (${save})`,
      async (_name, before, edits) => {
        const source = badgesUsedOnAnotherPage()
        const sourceEditor = openTestEditor({ graph: source })
        before.forEach((edit) => edit(source, sourceEditor))
        const graph = await open(await exportFigFile(source), 'first-page')
        const editor = openTestEditor({ graph })
        edits.forEach((edit) => edit(graph, editor))
        if (save === 'whole') {
          releaseFigArchive(graph)
        }
        let saved = new Uint8Array()
        const steps: Record<Step, () => unknown> = {
          save: async () => {
            saved = new Uint8Array(await exportFigFile(graph))
          },
          undo: () => edits.forEach(() => editor.undoAction()),
          redo: () => edits.forEach(() => editor.redoAction()),
          'load the page': () => populateAllFigPages(graph)
        }
        for (const step of history) {
          await steps[step]()
          editor.flushComponentSync()
        }
        expect(brokenPropertyLinks(recordsOf(saved))).toEqual([])
        populateAllFigPages(graph)
        for (const document of [graph, await open(saved)]) {
          for (const use of USES) {
            expect({ use, ...useShown(document, use) }).toEqual({ use, ...OWN_VALUES })
          }
        }
      }
    )
  }
}

for (const opens of ['new', 'opened'] as const) {
  test.each(['patched', 'whole'])(
    `a script that combines a variant that left its set gives the new set ids of its own (${opens}, %s)`,
    async (save) => {
      const source = badgesUsedOnAnotherPage()
      combine(source, openTestEditor({ graph: source }))
      const graph = opens === 'new' ? source : await open(await exportFigFile(source))
      moveOut('Fancy')(graph, openTestEditor({ graph }))
      const figma = new FigmaAPI(graph)
      const nodes = ['Fancy', 'Extra']
        .map((name) => figma.wrapNode(componentCalled(graph, name).id))
        .filter((node): node is FigmaComponentNode => node.type === 'COMPONENT')
      figma.combineAsVariants(nodes, figma.currentPage)
      if (save === 'whole') {
        releaseFigArchive(graph)
      }
      const saved = await exportFigFile(graph)
      expect(brokenPropertyLinks(recordsOf(saved))).toEqual([])
      const reopened = await open(saved)
      for (const use of USES) {
        expect({ use, ...useShown(reopened, use) }).toEqual({ use, ...OWN_VALUES })
      }
    }
  )
}

function trayWithOwnContent() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const [plain, tray] = ['Plain', 'Tray'].map((name) =>
    graph.createNode('COMPONENT', page, { name })
  )
  graph.updateNode(tray.id, {
    componentPropertyDefinitions: [
      { id: 'tray:cover', name: 'Cover', type: 'SLOT', defaultValue: '' }
    ]
  })
  graph.createNode('FRAME', tray.id, {
    name: 'Cover',
    componentPropertyReferences: [{ propertyId: 'tray:cover', field: 'SLOT_CONTENT' }]
  })
  const use = expectDefined(graph.createInstance(tray.id, page, { name: 'Tray use' }), 'use')
  const scope = slotScope(graph, instanceSlotFrames(graph, use)[0].id)
  if (scope.kind !== 'slot') {
    throw new Error('Expected the instance to have a slot')
  }
  claimSlotContent(graph, scope)
  graph.createNode('RECTANGLE', scope.frame.id, { name: 'Own cover' })
  graph.createInstance(plain.id, page, { name: 'Plain use' })
  return graph
}

test.each(['all', 'first-page'] as const)(
  'a combine undone or redone beside an instance’s own slot content keeps what the document does not read (%s)',
  async (loaded) => {
    const parsed = parseFigBuffer((await exportFigFile(trayWithOwnContent())).slice().buffer)
    const unread = { defID: { sessionID: 77, localID: 7 }, value: { boolValue: true } }
    recordNamed(parsed.nodeChanges, 'Plain use').componentPropAssignments = [unread]
    const graph = await open(encodeArchive(parsed), loaded)
    const editor = openTestEditor({ graph })
    editor.select(['Plain', 'Tray'].map((name) => componentCalled(graph, name).id))
    editor.createComponentSetFromComponents()
    for (const step of [editor.undoAction, editor.redoAction]) {
      step()
      editor.flushComponentSync()
      const records = await savedFigRecords(graph)
      expect(recordNamed(records, 'Plain use').componentPropAssignments).toEqual([unread])
    }
  }
)

test('a variant moved out and back keeps the property ids it shares with another set, as Figma’s files have', async () => {
  const source = lampDocument()
  const stand = source.createNode('COMPONENT_SET', source.getPages()[0].id, {
    name: 'Stand',
    componentPropertyDefinitions: [
      { id: 'stand:tall', name: 'Tall', type: 'BOOLEAN', defaultValue: 'true' }
    ]
  })
  source.createNode('COMPONENT', stand.id, { name: 'Oak' })
  const parsed = parseFigBuffer((await exportFigFile(source)).slice().buffer)
  const dimGlow = copiesOf(recordNamed(parsed.nodeChanges, 'Mode=Dim'))[0]
  definitionsOf(recordNamed(parsed.nodeChanges, 'Stand'))[0].id = dimGlow.id
  copiesOf(recordNamed(parsed.nodeChanges, 'Oak'))[0].parentPropDefId = dimGlow.id
  const bytes = encodeArchive(parsed)
  const graph = await open(bytes)
  const editor = openTestEditor({ graph })
  editor.reorderChildWithUndo(layerNamed(graph, 'Mode=Dim').id, graph.getPages()[0].id, 0)
  editor.undoAction()
  const namesIn = (file: Uint8Array) => {
    const records = recordsOf(file)
    return {
      copies: copiesOf(recordNamed(records, 'Mode=Dim')).map(({ id }) => id),
      glow: referencedGuids(recordNamed(records, 'Dim glow'))
    }
  }
  expect(namesIn(await exportFigFile(graph))).toEqual(namesIn(bytes))
})
