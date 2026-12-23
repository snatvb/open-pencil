import { afterEach, beforeAll, expect, test } from 'bun:test'

import { encodeArchive } from '#core-tests/helpers/fig/archive'
import { boundGuid, definitionsOf, guidOf } from '#core-tests/helpers/fig/component-sets'
import { brokenPropertyLinks } from '#core-tests/helpers/fig/property-links'
import { savedFigRecords } from '#core-tests/helpers/fig/saved-records'
import {
  asInstance,
  assignedGuids,
  copiesOf,
  recordNamed,
  recordsOf
} from '#core-tests/helpers/fig/variant-properties'
import { dotSwitchedOn, latchDocument } from '#core-tests/helpers/latch-set'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { symbolDataOf } from '@open-pencil/fig/instance-overrides'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'

const LAMP_GLOW = 'lamp:glow'

type Pages = 'all' | 'first-page'
type Step = (graph: SceneGraph) => void

const opened = new Set<SceneGraph>()

beforeAll(initCodec)

afterEach(() => {
  opened.forEach(releaseReaderRecovery)
  opened.clear()
})

async function open(bytes: Uint8Array, populate: Pages) {
  const graph = await parseFigFile(bytes.slice().buffer, { populate })
  opened.add(graph)
  return graph
}

function lampDocument(): SceneGraph {
  const graph = latchDocument()
  const [first, screens] = graph.getPages()
  const lamp = graph.createNode('COMPONENT', first.id, {
    name: 'Lamp',
    x: 600,
    componentPropertyDefinitions: [
      { id: LAMP_GLOW, name: 'Glow', type: 'BOOLEAN', defaultValue: 'true' }
    ]
  })
  graph.createNode('RECTANGLE', lamp.id, {
    name: 'Bulb',
    componentPropertyReferences: [{ propertyId: LAMP_GLOW, field: 'VISIBLE' }]
  })
  graph.createNode('COMPONENT', first.id, { name: 'Shade', x: 900 })
  for (const [page, name] of [
    [first.id, 'Lamp here'],
    [screens.id, 'Lamp use']
  ]) {
    graph.createInstance(lamp.id, page, {
      name,
      componentPropertyAssignments: { [LAMP_GLOW]: 'false' }
    })
  }
  return graph
}

function move(name: string, parent: (graph: SceneGraph) => string): Step {
  return (graph) => {
    openTestEditor({ graph }).reorderChildWithUndo(layerNamed(graph, name).id, parent(graph), 0)
  }
}

const intoSet = (name: string) => move(name, (graph) => layerNamed(graph, 'Latch').id)
const ontoPage = (name: string) => move(name, (graph) => graph.getPages()[0].id)

const combine: Step = (graph) => {
  const editor = openTestEditor({ graph })
  editor.select(['Lamp', 'Shade'].map((name) => layerNamed(graph, name).id))
  editor.createComponentSetFromComponents()
}

const fade =
  (name: string): Step =>
  (graph) => {
    graph.updateNode(layerNamed(graph, name).id, { opacity: 0.5 })
  }

const inOneSession =
  (...steps: Step[]): Step =>
  (graph) => {
    steps.forEach((step) => step(graph))
  }

const CHANGES: [string, Step[]][] = [
  ['a component that joins a set', [intoSet('Lamp'), fade('Lamp'), fade('Bulb')]],
  ['a component combined into a set', [combine, fade('Lamp'), fade('Bulb')]],
  [
    'a component that joins a set and leaves it',
    [inOneSession(intoSet('Lamp'), ontoPage('Lamp')), fade('Lamp'), fade('Bulb')]
  ],
  [
    'a component that leaves the set it joined before',
    [intoSet('Lamp'), ontoPage('Lamp'), fade('Bulb')]
  ],
  [
    'a variant that returns to its set',
    [ontoPage('State=Shut'), intoSet('State=Shut'), fade('Shut dot')]
  ]
]

for (const save of ['patched', 'whole'] as const) {
  for (const opens of ['new', 'all', 'first-page'] as const) {
    test.each(CHANGES)(
      `%s names only properties it defines, through three saves (${opens}, ${save})`,
      async (_name, steps) => {
        const pages = opens === 'first-page' ? opens : 'all'
        let graph = lampDocument()
        if (opens !== 'new') {
          graph = await open(await exportFigFile(graph), pages)
        }
        for (const step of steps) {
          step(graph)
          if (save === 'whole') {
            releaseFigArchive(graph)
          }
          const bytes = await exportFigFile(graph)
          expect(brokenPropertyLinks(recordsOf(bytes))).toEqual([])
          graph = await open(bytes, pages)
        }
        const reopened = await open(await exportFigFile(graph), 'all')
        for (const name of ['Here', 'Use', 'Lamp here', 'Lamp use']) {
          expect(dotSwitchedOn(reopened, layerNamed(reopened, name).id)).toMatchObject({
            before: false,
            after: true
          })
        }
      }
    )
  }
}

test('a joined component links a copy to the set’s property, which its untouched layer names', async () => {
  const before = await exportFigFile(lampDocument())
  const graph = await open(before, 'first-page')
  intoSet('Lamp')(graph)
  const records = await savedFigRecords(graph)
  const glow = expectDefined(
    definitionsOf(recordNamed(records, 'Latch')).find(({ name }) => name === 'Glow'),
    'Glow on the set'
  )
  const copies = copiesOf(recordNamed(records, 'Lamp'))
  const copy = expectDefined(
    copies.find(({ parentPropDefId }) => guidOf(parentPropDefId) === guidOf(glow.id)),
    'the copy of Glow'
  )
  const boundBefore = boundGuid(recordNamed(recordsOf(before), 'Bulb'), 'VISIBLE')
  expect(guidOf(glow.id)).toBe(boundBefore)
  expect(boundGuid(recordNamed(records, 'Bulb'), 'VISIBLE')).toBe(guidOf(copy.id))
  expect(guidOf(copy.id)).not.toBe(guidOf(glow.id))
})

test('a component that joins a set and is undone writes the records it had', async () => {
  const graph = await open(await exportFigFile(lampDocument()), 'all')
  fade('Shade')(graph)
  const before = await savedFigRecords(graph)
  const editor = openTestEditor({ graph })
  editor.reorderChildWithUndo(layerNamed(graph, 'Lamp').id, layerNamed(graph, 'Latch').id, 0)
  editor.undo.undo()
  expect(await savedFigRecords(graph)).toEqual(before)
})

const unreadParameter = {
  variableField: 'VARIANT_PROPERTIES' as const,
  variableData: {
    value: {
      expressionValue: { expressionFunction: 'RESOLVE_VARIANT' as const, expressionArguments: [] }
    },
    dataType: 'EXPRESSION' as const,
    resolvedDataType: 'SYMBOL_ID' as const
  }
}
const unreadAssignment = {
  defID: { sessionID: 77, localID: 7 },
  value: { boolValue: true }
}

test.each(['all', 'first-page'] as const)(
  'a component that joins a set changes only ids in its archived bindings (%s)',
  async (pages) => {
    const parsed = parseFigBuffer((await exportFigFile(lampDocument())).slice().buffer)
    recordNamed(parsed.nodeChanges, 'Bulb').parameterConsumptionMap?.entries?.push(unreadParameter)
    const assigned = recordNamed(parsed.nodeChanges, 'Lamp here')
    assigned.componentPropAssignments = [
      ...((assigned.componentPropAssignments ?? []) as object[]),
      unreadAssignment
    ]
    const graph = await open(encodeArchive(parsed), pages)
    intoSet('Lamp')(graph)
    fade('Bulb')(graph)
    const records = await savedFigRecords(graph)
    const copy = expectDefined(copiesOf(recordNamed(records, 'Lamp')).at(0), 'copy of Glow')
    const bulb = recordNamed(records, 'Bulb')
    expect(boundGuid(bulb, 'VISIBLE')).toBe(guidOf(copy.id))
    expect(bulb.parameterConsumptionMap?.entries).toContainEqual(unreadParameter)
    expect(assignedGuids(recordNamed(records, 'Lamp here'))).toEqual([guidOf(copy.id), '77:7'])
  }
)

test('an override names the copy a joined component has of the property', async () => {
  const source = lampDocument()
  const [first, screens] = source.getPages()
  const card = source.createNode('COMPONENT', first.id, { name: 'Card' })
  source.createInstance(layerNamed(source, 'Lamp').id, card.id, { name: 'Lamp in card' })
  const placed = expectDefined(
    source.createInstance(card.id, screens.id, { name: 'Card use' }),
    'Card use'
  )
  asInstance(source, placed.childIds[0]).setProperties({ [`Glow#${LAMP_GLOW}`]: false })
  const graph = await open(await exportFigFile(source), 'first-page')
  intoSet('Lamp')(graph)
  const saved = await exportFigFile(graph)
  const records = recordsOf(saved)
  const overrides = symbolDataOf(recordNamed(records, 'Card use'))?.symbolOverrides ?? []
  const assignedIds = overrides.flatMap(({ componentPropAssignments }) =>
    (componentPropAssignments ?? []).map(({ defID }) => guidOf(defID))
  )
  expect(assignedIds).toEqual([guidOf(copiesOf(recordNamed(records, 'Lamp'))[0].id)])
  const reopened = await open(saved, 'all')
  expect(dotSwitchedOn(reopened, layerNamed(reopened, 'Card use').childIds[0])).toMatchObject({
    before: false,
    after: true
  })
})
