import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { encodeArchive } from '#core-tests/helpers/fig/archive'
import { definitionsOf, guidOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import { savedFigRecords } from '#core-tests/helpers/fig/saved-records'
import {
  asInstance,
  assignedGuids,
  copiesOf,
  lampDocument,
  lampSwitched,
  recordNamed,
  recordsOf,
  referencedGuids,
  workingLamp
} from '#core-tests/helpers/fig/variant-properties'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

type Step = (graph: SceneGraph) => void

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

function streetDocument(): SceneGraph {
  const graph = lampDocument()
  const page = graph.getPages()[0].id
  const post = graph.createNode('COMPONENT_SET', page, {
    name: 'Post',
    y: 900,
    componentPropertyDefinitions: [
      { id: 'post:caption', name: 'Caption', type: 'TEXT', defaultValue: 'Post' },
      { id: 'post:glow', name: 'Glow', type: 'BOOLEAN', defaultValue: 'false' },
      { id: 'post:kind', name: 'Kind', type: 'VARIANT', defaultValue: 'Plain' }
    ]
  })
  graph.createNode('COMPONENT', post.id, {
    name: 'Kind=Plain',
    componentPropertyValues: { Kind: 'Plain' }
  })
  const card = graph.createNode('COMPONENT', page, { name: 'Card', y: 1200 })
  graph.createInstance(layerNamed(graph, 'Mode=Dim').id, card.id, { name: 'Lamp in card' })
  const street = graph.createInstance(card.id, graph.getPages()[1].id, { name: 'Street' })
  const nested = asInstance(graph, street?.childIds[0] ?? '')
  nested.setProperties({ 'Glow#lamp:glow': false, 'Caption#lamp:caption': 'Street' })
  return graph
}

function layerCalled(graph: SceneGraph, name: string) {
  const { parentId } = layerNamed(graph, 'Dim glow')
  return name === 'Dim'
    ? expectDefined(graph.getNode(parentId ?? ''), name)
    : layerNamed(graph, name)
}

const moveTo =
  (name: string, parent: string): Step =>
  (graph) => {
    openTestEditor({ graph }).reorderChildWithUndo(
      layerCalled(graph, name).id,
      layerNamed(graph, parent).id,
      0
    )
  }

const appendTo =
  (name: string, parent: string): Step =>
  (graph) => {
    const api = new FigmaAPI(graph)
    api
      .wrapNode(layerNamed(graph, parent).id)
      .appendChild(api.wrapNode(layerCalled(graph, name).id))
  }

const ontoPage =
  (name: string): Step =>
  (graph) => {
    openTestEditor({ graph }).reorderChildWithUndo(
      layerCalled(graph, name).id,
      graph.getPages()[0].id,
      0
    )
  }

const combine: Step = (graph) => {
  const editor = openTestEditor({ graph })
  editor.select(['Mode=Bright', 'Mode=Dim'].map((name) => layerNamed(graph, name).id))
  editor.createComponentSetFromComponents()
}

const inOneSession =
  (...steps: Step[]): Step =>
  (graph) => {
    steps.forEach((step) => step(graph))
  }

const LAMP_PROPERTIES = ['Bulb', 'Caption', 'Glow', 'Mode', 'Shade']
const POST_PROPERTIES = ['Bulb', 'Caption', 'Glow', 'Kind', 'Shade']

const CHANGES: [string, string[], Step[]][] = [
  ['a variant returns to its set', LAMP_PROPERTIES, [ontoPage('Dim'), moveTo('Dim', 'Lamp')]],
  [
    'both variants are combined again',
    LAMP_PROPERTIES,
    [inOneSession(ontoPage('Dim'), ontoPage('Mode=Bright')), combine]
  ],
  [
    'a variant joins another set',
    [...POST_PROPERTIES, 'Property 2'].toSorted(),
    [moveTo('Dim', 'Post')]
  ],
  [
    'a script appends a variant to another set',
    [...POST_PROPERTIES, 'Property 2'].toSorted(),
    [appendTo('Dim', 'Post')]
  ],
  [
    'a variant joins another set after a save',
    POST_PROPERTIES,
    [ontoPage('Dim'), moveTo('Dim', 'Post')]
  ],
  [
    'a variant returns from another set',
    LAMP_PROPERTIES,
    [moveTo('Dim', 'Post'), moveTo('Dim', 'Lamp')]
  ],
  [
    'a variant goes through another set and back at once',
    LAMP_PROPERTIES,
    [inOneSession(moveTo('Dim', 'Post'), moveTo('Dim', 'Lamp'))]
  ]
]

const brokenLinks = (bytes: Uint8Array) => brokenPropertyLinks(recordsOf(bytes))

const setOf = (graph: SceneGraph) => graph.getNode(layerCalled(graph, 'Dim').parentId ?? '')

const propertyNames = (graph: SceneGraph) =>
  setOf(graph)
    ?.componentPropertyDefinitions.map(({ name }) => name)
    .toSorted()

function nestedLamp(graph: SceneGraph) {
  const [id] = layerNamed(graph, 'Street').childIds
  const [glow, caption] = graph.getChildren(id)
  const shown = () => [glow.visible, caption.text]
  const before = shown()
  const instance = asInstance(graph, id)
  const keyOf = (name: string) =>
    Object.keys(instance.componentProperties).find((key) => key.startsWith(`${name}#`)) ?? name
  instance.setProperties({ [keyOf('Glow')]: true, [keyOf('Caption')]: 'Other' })
  return { before, after: shown() }
}

function expectWorking(graph: SceneGraph) {
  expect(lampSwitched(graph, 'Desk')).toEqual(workingLamp('Desk'))
  expect(lampSwitched(graph, 'Hall')).toEqual(workingLamp('Hall'))
  expect(nestedLamp(graph)).toEqual({ before: [false, 'Street'], after: [true, 'Other'] })
}

for (const save of ['patched', 'whole'] as const) {
  for (const opens of ['new', 'all', 'first-page'] as const) {
    test.each(CHANGES)(
      `%s and the set has each property once, which switches its instances (${opens}, ${save})`,
      async (_name, names, steps) => {
        const pages = opens === 'first-page' ? opens : 'all'
        let graph = streetDocument()
        if (opens !== 'new') {
          graph = await open(await exportFigFile(graph), pages)
        }
        for (const step of steps) {
          step(graph)
          if (save === 'whole') {
            releaseFigArchive(graph)
          }
          const bytes = await exportFigFile(graph)
          expect(brokenLinks(bytes)).toEqual([])
          graph = await open(bytes, pages)
        }
        expect(propertyNames(graph)).toEqual(names)
        openTestEditor({ graph }).updateNodeWithUndo(layerNamed(graph, 'Dim glow').id, {
          opacity: 0.5
        })
        const saved = await exportFigFile(graph)
        expect(brokenLinks(saved)).toEqual([])
        expectWorking(await open(saved))
      }
    )
  }
}

describe('a variant that was saved outside its set and returns', () => {
  const NAMING = ['Dim glow', 'Dim caption', 'Dim bulb', 'Dim shade', 'Desk', 'Hall']
  const names = (records: NodeChange[]) =>
    NAMING.map((name) => {
      const record = recordNamed(records, name)
      return [referencedGuids(record), assignedGuids(record)]
    })

  async function returned() {
    const outside = lampDocument()
    ontoPage('Dim')(outside)
    const before = await exportFigFile(outside)
    const graph = await open(before, 'first-page')
    const editor = openTestEditor({ graph })
    const move = () =>
      editor.reorderChildWithUndo(layerNamed(graph, 'Mode=Dim').id, layerNamed(graph, 'Lamp').id, 0)
    return { graph, editor, before: recordsOf(before), move }
  }

  test('keeps the ids its layers and instances name, now linked to the set’s, as in Figma', async () => {
    const { graph, before, move } = await returned()
    move()
    const after = await savedFigRecords(graph)
    const idsOf = (records: NodeChange[]) =>
      copiesOf(recordNamed(records, 'Mode=Dim'))
        .map(({ id }) => guidOf(id))
        .toSorted()
    expect(idsOf(after)).toEqual(idsOf(before))
    expect(names(after)).toEqual(names(before))
    const ofSet = (records: NodeChange[]) =>
      definitionsOf(recordNamed(records, 'Lamp')).map(({ id, name }) => [name, guidOf(id)])
    expect(ofSet(after)).toEqual(ofSet(before))
  })

  test('is outside again after undo, and works after redo', async () => {
    const { graph, editor, move } = await returned()
    const layers = () => structuredClone(new Map(graph.nodes))
    const outside = layers()
    move()
    const inSet = layers()
    editor.undo.undo()
    expect(layers()).toEqual(outside)
    editor.undo.redo()
    expect(layers()).toEqual(inSet)
    expect(lampSwitched(graph, 'Desk')).toEqual(workingLamp('Desk'))
  })
})

async function lampSavedOutside() {
  const source = streetDocument()
  ontoPage('Dim')(source)
  return exportFigFile(source)
}

const twin: Step = (graph) => {
  const dim = layerNamed(graph, 'Mode=Dim')
  graph.cloneTree(dim.id, dim.parentId ?? '', { name: 'Mode=Twin' })
}

const giveLampStars: Step = (graph) => {
  const { id, componentPropertyDefinitions } = layerNamed(graph, 'Lamp')
  graph.updateNode(id, {
    componentPropertyDefinitions: [
      ...componentPropertyDefinitions,
      { id: 'prop:stars', name: 'Stars', type: 'BOOLEAN', defaultValue: 'true' }
    ]
  })
}

const returnDim = moveTo('Dim', 'Lamp')

for (const save of ['patched', 'whole'] as const) {
  test.each<[string, Step[]]>([
    ['its duplicate stays outside', [twin, returnDim]],
    ['it is duplicated in the set', [returnDim, twin]],
    ['the set gets a new property', [returnDim, giveLampStars]]
  ])(`a variant returns and %s, and no two properties share an id (${save})`, async (_, steps) => {
    const graph = await open(await lampSavedOutside())
    steps.forEach((step) => step(graph))
    if (save === 'whole') {
      releaseFigArchive(graph)
    }
    const saved = await exportFigFile(graph)
    expect(brokenLinks(saved)).toEqual([])
    expectWorking(await open(saved))
  })
}

test('a property added after a variant returns takes none of the ids it had outside', async () => {
  const source = lampDocument()
  openTestEditor({ graph: source }).reparentNodes(
    [layerNamed(source, 'Mode=Dim').id],
    source.getPages()[0].id
  )
  const graph = await open(await exportFigFile(source))
  returnDim(graph)
  giveLampStars(graph)
  releaseFigArchive(graph)
  expect(brokenPropertyLinks(await savedFigRecords(graph))).toEqual([])
})

test('an instance keeps a value nothing reads when its component returns under new ids', async () => {
  const parsed = parseFigBuffer((await lampSavedOutside()).slice().buffer)
  const desk = recordNamed(parsed.nodeChanges, 'Desk')
  desk.componentPropAssignments = [
    ...((desk.componentPropAssignments ?? []) as object[]),
    { defID: { sessionID: 77, localID: 7 }, value: { boolValue: true } }
  ]
  const graph = await open(encodeArchive(parsed))
  twin(graph)
  returnDim(graph)
  const records = await savedFigRecords(graph)
  expect(assignedGuids(recordNamed(records, 'Desk'))).toContain('77:7')
})
