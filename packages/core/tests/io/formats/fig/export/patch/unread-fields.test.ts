import { beforeAll, describe, expect, test } from 'bun:test'

import { archiveOfRecords, open } from '#core-tests/helpers/fig/archive'
import { pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import { exportFigFile, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'

beforeAll(initCodec)

const [DOCUMENT, FIRST, SECOND] = [guid(0, 0), guid(1), guid(2)]
const [LAMP, BULB, TORCH, USE, PANEL, PLAIN] = [3, 4, 5, 6, 7, 8].map((id) => guid(id))
const [DESK, DESK_LAMP, DESK_USE, DRAWER, DESK_HERE] = [9, 10, 11, 12, 13].map((id) => guid(id))

const DRAWER_ID = guidToString(DRAWER)

const place = (parent: typeof FIRST, position: string) => ({
  parentIndex: { guid: parent, position }
})

const UNREAD = {
  prototypeInteractions: [
    {
      event: { interactionType: 'ON_HOVER' },
      actions: [{ connectionType: 'INTERNAL_NODE', transitionNodeID: PANEL }]
    }
  ],
  styleDescription: 'Glows at night',
  proportionsConstrained: true,
  parameterConsumptionMap: {
    entries: [
      {
        variableField: 'VARIANT_PROPERTIES',
        variableData: {
          dataType: 'EXPRESSION',
          resolvedDataType: 'SYMBOL_ID',
          value: {
            expressionValue: { expressionFunction: 'RESOLVE_VARIANT', expressionArguments: [] }
          }
        }
      }
    ]
  }
}
const UNREAD_FIELDS = Object.keys(UNREAD) as (keyof typeof UNREAD)[]

const deskInUse = (id: typeof DESK, name: string, page: typeof FIRST) => ({
  guid: id,
  type: 'INSTANCE',
  name,
  ...place(page, '%'),
  symbolData: {
    symbolID: DESK,
    symbolOverrides: [DESK_LAMP, DRAWER].map((layer) => ({
      guidPath: { guids: [layer] },
      ...UNREAD
    }))
  }
})

const RECORDS = [
  { guid: DOCUMENT, type: 'DOCUMENT' },
  { guid: FIRST, type: 'CANVAS', name: 'First', ...place(DOCUMENT, '!') },
  { guid: SECOND, type: 'CANVAS', name: 'Second', ...place(DOCUMENT, '"') },
  { guid: LAMP, type: 'SYMBOL', name: 'Lamp', ...place(FIRST, '!') },
  { guid: BULB, type: 'RECTANGLE', name: 'Bulb', ...place(LAMP, '!') },
  { guid: TORCH, type: 'SYMBOL', name: 'Torch', ...place(FIRST, '"') },
  { guid: PANEL, type: 'FRAME', name: 'Panel', ...place(FIRST, '#') },
  {
    guid: USE,
    type: 'INSTANCE',
    name: 'In use',
    ...place(SECOND, '!'),
    ...UNREAD,
    symbolData: {
      symbolID: LAMP,
      symbolOverrides: [{ guidPath: { guids: [BULB] }, visible: false, ...UNREAD }]
    }
  },
  { guid: DESK, type: 'SYMBOL', name: 'Desk', ...place(FIRST, '$') },
  {
    guid: DESK_LAMP,
    type: 'INSTANCE',
    name: 'Desk lamp',
    ...place(DESK, '!'),
    symbolData: { symbolID: LAMP }
  },
  { guid: DRAWER, type: 'RECTANGLE', name: 'Drawer', ...place(DESK, '"') },
  deskInUse(DESK_HERE, 'Desk here', FIRST),
  deskInUse(DESK_USE, 'Desk in use', SECOND),
  { guid: PLAIN, type: 'FRAME', name: 'Plain', ...place(SECOND, '"'), ...UNREAD }
] as NodeChange[]

const layerNamed = (graph: SceneGraph, name: string): SceneNode =>
  expectDefined([...graph.nodes.values()].find((node) => node.name === name))

const recordsOf = (bytes: Uint8Array) => parseFigBuffer(bytes.slice().buffer).nodeChanges

function unreadIn(bytes: Uint8Array): Record<string, object> {
  const records = recordsOf(bytes)
  const named = (name: string) => expectDefined(records.find((record) => record.name === name))
  const override = (instance: string, layer: typeof BULB) => {
    const overrides = symbolOverridesOf(named(instance))
    const entry = overrides.find(({ guidPath }) => isEqual(guidPath?.guids, [layer]))
    return pick(entry ?? {}, UNREAD_FIELDS)
  }
  return {
    instance: pick(named('In use'), UNREAD_FIELDS),
    override: override('In use', BULB),
    nested: override('Desk in use', DESK_LAMP),
    plain: pick(named('Plain'), UNREAD_FIELDS)
  }
}

const ALL = { instance: UNREAD, override: UNREAD, nested: UNREAD, plain: UNREAD }

async function saveAfter(bytes: Uint8Array, edit: (graph: SceneGraph) => void) {
  const graph = await open(bytes)
  edit(graph)
  return exportFigFile(graph)
}

const editFirstPage = (graph: SceneGraph) => {
  createEditor({ graph }).updateNodeWithUndo(layerNamed(graph, 'Bulb').id, { opacity: 0.5 })
}

const openSecondPage = (graph: SceneGraph) => {
  populateFigPage(graph, layerNamed(graph, 'Second').id)
}

describe('fields nobody reads, on a page opened after an edit or not at all', () => {
  const archive = () => new Uint8Array(archiveOfRecords(RECORDS))

  test('stay when a component of that page is edited, and in the next save too', async () => {
    const saved = await saveAfter(archive(), editFirstPage)
    expect(unreadIn(saved)).toEqual(ALL)
    expect(unreadIn(await saveAfter(saved, editFirstPage))).toEqual(ALL)
  })

  test('stay on layers edited there', async () => {
    const saved = await saveAfter(archive(), (graph) => {
      editFirstPage(graph)
      openSecondPage(graph)
      for (const name of ['In use', 'Plain']) {
        graph.updateNode(layerNamed(graph, name).id, { opacity: 0.25 })
      }
    })
    expect(unreadIn(saved)).toEqual(ALL)
  })

  test('go where they would undo a swap or lead to a deleted layer', async () => {
    const saved = await saveAfter(archive(), (graph) => {
      editFirstPage(graph)
      openSecondPage(graph)
      const [nested] = graph.getChildren(layerNamed(graph, 'Desk in use').id)
      for (const { id } of [layerNamed(graph, 'In use'), nested]) {
        graph.swapInstanceComponent(id, layerNamed(graph, 'Torch').id)
      }
      graph.deleteNode(layerNamed(graph, 'Panel').id)
    })
    const { prototypeInteractions: _, parameterConsumptionMap: __, ...instance } = UNREAD
    expect(unreadIn(saved)).toEqual({
      instance,
      override: {},
      nested: instance,
      plain: UNREAD
    })
  })
})

describe('overrides of the layers of an instance', () => {
  const reset = (graph: SceneGraph, id: string) => {
    const instance = new FigmaAPI(graph).wrapNode(id) as FigmaInstanceNode
    instance.resetOverrides()
  }
  const layersWithUnread = (bytes: Uint8Array, instance: string) => {
    const record = expectDefined(recordsOf(bytes).find(({ name }) => name === instance))
    return symbolOverridesOf(record)
      .filter((entry) => UNREAD_FIELDS.some((field) => field in entry))
      .flatMap(({ guidPath }) => guidPath?.guids)
  }
  const undone =
    (edit: (graph: SceneGraph, desk: SceneNode) => unknown) =>
    (graph: SceneGraph, desk: SceneNode) => {
      const editor = createEditor({ graph })
      editor.recordEdit({ label: 'Edit' }, () => edit(graph, desk))
      editor.undoAction()
    }
  const edits = {
    'a reset of the instance': (graph: SceneGraph, desk: SceneNode) => reset(graph, desk.id),
    'a reset of a nested instance': (graph: SceneGraph, desk: SceneNode) =>
      reset(graph, graph.getChildren(desk.id)[0].id),
    'a reset, then an edit': (graph: SceneGraph, desk: SceneNode) => {
      reset(graph, desk.id)
      createEditor({ graph }).updateNodeWithUndo(graph.getChildren(desk.id)[1].id, { opacity: 0.5 })
    },
    'a reset undone': undone((graph, desk) => reset(graph, desk.id)),
    'a swap undone': undone((graph, desk) =>
      graph.swapInstanceComponent(graph.getChildren(desk.id)[0].id, layerNamed(graph, 'Torch').id)
    ),
    'a deleted main layer undone': undone((graph) => graph.deleteNode(DRAWER_ID))
  }

  test.each<[keyof typeof edits, (typeof BULB)[]]>([
    ['a reset of the instance', []],
    ['a reset of a nested instance', [DRAWER]],
    ['a reset, then an edit', []],
    ['a reset undone', [DESK_LAMP, DRAWER]],
    ['a swap undone', [DESK_LAMP, DRAWER]],
    ['a deleted main layer undone', [DESK_LAMP, DRAWER]]
  ])('%s leaves the unread fields of the layers it did not reset', async (edit, kept) => {
    const saved = await saveAfter(new Uint8Array(archiveOfRecords(RECORDS)), (graph) => {
      editFirstPage(graph)
      openSecondPage(graph)
      for (const name of ['Desk here', 'Desk in use']) {
        edits[edit](graph, layerNamed(graph, name))
      }
    })
    expect(layersWithUnread(saved, 'Desk here')).toEqual(kept)
    expect(layersWithUnread(saved, 'Desk in use')).toEqual(kept)
  })

  test.each([
    ['those of its component', UNREAD.prototypeInteractions],
    ['none when its component has none', []]
  ])('a reset instance has the interactions Figma gives it: %s', async (_, interactions) => {
    const own = { prototypeInteractions: [{ event: { interactionType: 'ON_CLICK' }, actions: [] }] }
    const records = RECORDS.map((record) => {
      if (record.guid === DESK) return { ...record, prototypeInteractions: interactions }
      return record.guid === DESK_USE || record.guid === DESK_HERE ? { ...record, ...own } : record
    })
    const saved = await saveAfter(new Uint8Array(archiveOfRecords(records)), (graph) => {
      graph.updateNode(guidToString(DESK), { opacity: 0.5 })
      openSecondPage(graph)
      reset(graph, layerNamed(graph, 'Desk here').id)
      reset(graph, layerNamed(graph, 'Desk in use').id)
    })
    const written = recordsOf(saved).filter(({ name }) => /^Desk (here|in use)$/.test(name ?? ''))
    expect(written.map(({ prototypeInteractions }) => prototypeInteractions)).toEqual([
      interactions,
      interactions
    ])
  })
})

test('a layer with several overrides looks the same and keeps the last of the unread values', async () => {
  const onBulb = (fields: object) => ({ guidPath: { guids: [BULB] }, ...fields })
  const overrides = [
    onBulb({ opacity: 0.25, overrideLevel: 1, ...UNREAD }),
    onBulb({ visible: false, overrideLevel: 2 }),
    onBulb({ opacity: 0.75, styleDescription: 'Dim' })
  ]
  const symbolData = { symbolID: LAMP, symbolOverrides: overrides }
  const records = RECORDS.map((record) =>
    record.guid === USE ? { ...record, symbolData } : record
  )
  const saved = await saveAfter(new Uint8Array(archiveOfRecords(records)), editFirstPage)

  const use = expectDefined(recordsOf(saved).find(({ name }) => name === 'In use'))
  const applied = Object.assign({}, ...symbolOverridesOf(use))
  expect(pick(applied, ['overrideLevel', ...UNREAD_FIELDS])).toEqual({
    ...UNREAD,
    overrideLevel: 2,
    styleDescription: 'Dim'
  })
  const graph = await open(saved)
  openSecondPage(graph)
  const [bulb] = graph.getChildren(layerNamed(graph, 'In use').id)
  expect(pick(bulb, ['opacity', 'visible'])).toEqual({ opacity: 0.75, visible: false })
})
