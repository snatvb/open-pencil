import { beforeAll, describe, expect, test } from 'bun:test'

import { archiveOfRecords, open } from '#core-tests/helpers/fig/archive'
import { omit, pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import { exportFigFile, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { easingPreset } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'

import { parseFigFileViaWorker } from '#core/io/formats/fig/read'
import { releaseFigPopulationWorker } from '#core/kiwi/fig/population/client'

beforeAll(initCodec)

const [DOCUMENT, FIRST, SECOND] = [guid(0, 0), guid(1), guid(2)]
const [LAMP, BULB, TORCH, USE, PANEL, PLAIN] = [3, 4, 5, 6, 7, 8].map((id) => guid(id))
const [DESK, DESK_LAMP, DESK_USE, DRAWER, DESK_HERE] = [9, 10, 11, 12, 13].map((id) => guid(id))

const DRAWER_ID = guidToString(DRAWER)

const place = (parent: typeof FIRST, position: string) => ({
  parentIndex: { guid: parent, position }
})

const variantByVariable = (name: string, guidKey: typeof FIRST, variable: typeof FIRST) => {
  const alias = {
    dataType: 'ALIAS',
    resolvedDataType: 'STRING',
    value: { alias: { guid: variable } }
  }
  const map = {
    dataType: 'MAP',
    resolvedDataType: 'MAP',
    value: { mapValue: { values: [{ key: name, value: alias, guidKey }] } }
  }
  return {
    variableField: 'VARIANT_PROPERTIES',
    variableData: {
      dataType: 'EXPRESSION',
      resolvedDataType: 'SYMBOL_ID',
      value: {
        expressionValue: { expressionFunction: 'RESOLVE_VARIANT', expressionArguments: [map] }
      }
    }
  }
}

const variantPickedBy = (expressionArguments: object[]) => ({
  entries: [
    {
      variableField: 'VARIANT_PROPERTIES',
      variableData: {
        dataType: 'EXPRESSION',
        resolvedDataType: 'SYMBOL_ID',
        value: { expressionValue: { expressionFunction: 'RESOLVE_VARIANT', expressionArguments } }
      }
    }
  ]
})

const UNREAD = {
  measurements: [{ fromNode: BULB, toNode: PANEL }],
  styleDescription: 'Glows at night',
  proportionsConstrained: true,
  parameterConsumptionMap: variantPickedBy([])
}
const clickTo = (id: typeof PANEL, layer: typeof PANEL) => ({
  id,
  event: { interactionType: 'ON_CLICK' },
  actions: [{ connectionType: 'INTERNAL_NODE', transitionNodeID: layer }]
})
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

const pickedByNoVariable = variantPickedBy([
  { dataType: 'MAP', resolvedDataType: 'MAP', value: { mapValue: { values: [] } } }
])
const NESTED = { ...UNREAD, parameterConsumptionMap: pickedByNoVariable }
const ALL = { instance: UNREAD, override: UNREAD, nested: NESTED, plain: UNREAD }

type Edit = (graph: SceneGraph) => void

async function saveAfter(bytes: Uint8Array, ...edits: Edit[]) {
  const graph = await open(bytes)
  for (const edit of edits) {
    edit(graph)
  }
  return exportFigFile(graph)
}

const addLayer = (fields: Partial<SceneNode>) => (graph: SceneGraph) => {
  graph.createNode('RECTANGLE', layerNamed(graph, 'First').id, { name: 'Added', ...fields })
}

const ANIMATED: Partial<SceneNode> = {
  keyframeTracks: {
    opacity: {
      operation: 'SET',
      keyframes: [
        { time: 0, value: { type: 'FLOAT', value: 0 }, easing: easingPreset('LINEAR') },
        { time: 1, value: { type: 'FLOAT', value: 1 }, easing: easingPreset('LINEAR') }
      ]
    }
  }
}

const SAVES: [string, Edit][] = [
  ['patched', addLayer({})],
  ['written whole for an animated layer', addLayer(ANIMATED)]
]

const editFirstPage = (graph: SceneGraph) => {
  createEditor({ graph }).updateNodeWithUndo(layerNamed(graph, 'Bulb').id, { opacity: 0.5 })
}

const openSecondPage = (graph: SceneGraph) => {
  populateFigPage(graph, layerNamed(graph, 'Second').id)
}

describe.each(SAVES)('a file %s', (kind, added) => {
  describe('fields nobody reads, on a page opened after an edit or not at all', () => {
    const archive = () => new Uint8Array(archiveOfRecords(RECORDS))

    test('stay when a component of that page is edited, and in the next save too', async () => {
      const saved = await saveAfter(archive(), added, editFirstPage)
      expect(unreadIn(saved)).toEqual(ALL)
      expect(unreadIn(await saveAfter(saved, added, editFirstPage))).toEqual(ALL)
    })

    test('stay on layers edited there', async () => {
      const saved = await saveAfter(archive(), added, (graph) => {
        editFirstPage(graph)
        openSecondPage(graph)
        for (const name of ['In use', 'Plain']) {
          graph.updateNode(layerNamed(graph, name).id, { opacity: 0.25 })
        }
      })
      expect(unreadIn(saved)).toEqual(ALL)
    })

    test('go where they would undo a swap or lead to a deleted layer', async () => {
      const saved = await saveAfter(archive(), added, (graph) => {
        editFirstPage(graph)
        openSecondPage(graph)
        const [nested] = graph.getChildren(layerNamed(graph, 'Desk in use').id)
        for (const { id } of [layerNamed(graph, 'In use'), nested]) {
          graph.swapInstanceComponent(id, layerNamed(graph, 'Torch').id)
        }
        graph.deleteNode(layerNamed(graph, 'Panel').id)
      })
      const { measurements: _, parameterConsumptionMap: __, ...instance } = UNREAD
      expect(unreadIn(saved)).toEqual({
        instance,
        override: {},
        nested: { ...instance, parameterConsumptionMap: pickedByNoVariable },
        plain: kind === 'patched' ? UNREAD : omit(UNREAD, ['measurements'])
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
        createEditor({ graph }).updateNodeWithUndo(graph.getChildren(desk.id)[1].id, {
          opacity: 0.5
        })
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
      const saved = await saveAfter(new Uint8Array(archiveOfRecords(RECORDS)), added, (graph) => {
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
      ['those of its component', [clickTo(guid(60), PANEL)]],
      ['none when its component has none', []]
    ])('a reset instance has the interactions Figma gives it: %s', async (_, interactions) => {
      const own = { prototypeInteractions: [clickTo(guid(61), PLAIN)] }
      const records = RECORDS.map((record) => {
        if (record.guid === DESK) return { ...record, prototypeInteractions: interactions }
        return record.guid === DESK_USE || record.guid === DESK_HERE
          ? { ...record, ...own }
          : record
      })
      const saved = await saveAfter(new Uint8Array(archiveOfRecords(records)), added, (graph) => {
        graph.updateNode(guidToString(DESK), { opacity: 0.5 })
        openSecondPage(graph)
        reset(graph, layerNamed(graph, 'Desk here').id)
        reset(graph, layerNamed(graph, 'Desk in use').id)
      })
      const written = recordsOf(saved).filter(({ name }) => /^Desk (here|in use)$/.test(name ?? ''))
      expect(written.map(({ prototypeInteractions = [] }) => prototypeInteractions)).toMatchObject([
        interactions,
        interactions
      ])
    })
  })

  test('an expression that picks a variant names its property by the id it is written with', async () => {
    const [SET, DAY, NIGHT, LIT, COLLECTION, VARIABLE] = [50, 51, 52, 53, 54, 55].map((id) =>
      guid(id)
    )
    const SHARED = guid(40)
    const picked = {
      parameterConsumptionMap: { entries: [variantByVariable('Time', SHARED, VARIABLE)] }
    }
    const time = {
      id: SHARED,
      name: 'Time',
      type: 'VARIANT',
      initialValue: { textValue: { characters: 'Day' } }
    }
    const records = [
      ...RECORDS,
      {
        guid: SET,
        type: 'FRAME',
        name: 'Sky',
        isStateGroup: true,
        ...place(FIRST, '&'),
        componentPropDefs: [time]
      },
      { guid: DAY, type: 'SYMBOL', name: 'Time=Day', ...place(SET, '!') },
      { guid: NIGHT, type: 'SYMBOL', name: 'Time=Night', ...place(SET, '"') },
      {
        guid: LIT,
        type: 'INSTANCE',
        name: 'By variable',
        ...place(FIRST, "'"),
        ...picked,
        symbolData: { symbolID: DAY, symbolOverrides: [{ guidPath: { guids: [DAY] }, ...picked }] }
      },
      {
        guid: COLLECTION,
        type: 'VARIABLE_SET',
        name: 'Theme',
        ...place(FIRST, '~'),
        variableSetModes: [{ id: SHARED, name: 'Default', sortPosition: '!' }]
      },
      {
        guid: VARIABLE,
        type: 'VARIABLE',
        name: 'time',
        ...place(FIRST, '~~'),
        variableSetID: { guid: COLLECTION },
        variableResolvedType: 'STRING',
        variableDataValues: {
          entries: [
            {
              modeID: SHARED,
              variableData: {
                dataType: 'STRING',
                resolvedDataType: 'STRING',
                value: { textValue: 'Night' }
              }
            }
          ]
        }
      }
    ] as NodeChange[]
    const saved = recordsOf(
      await saveAfter(new Uint8Array(archiveOfRecords(records)), added, (graph) => {
        graph.updateNode(guidToString(LIT), { opacity: 0.5 })
      })
    )
    const named = (name: string) => expectDefined(saved.find((record) => record.name === name))
    const [{ id: property }] = named('Sky').componentPropDefs as { id: typeof SHARED }[]
    const instance = named('By variable')
    const own = expectDefined(
      symbolOverridesOf(instance).find((entry) => entry.parameterConsumptionMap)
    )
    const expected = { entries: [variantByVariable('Time', property, VARIABLE)] }
    expect(instance.parameterConsumptionMap).toEqual(expected)
    expect(own.parameterConsumptionMap).toEqual(expected)
  })

  const plain = expectDefined(RECORDS.find((record) => record.guid === PLAIN))
  test.each<[string, NodeChange[], object]>([
    [
      'a deleted one after it',
      [plain, { ...plain, styleDescription: 'Old', phase: 'REMOVED' }],
      UNREAD
    ],
    [
      'an older one with fields it lacks',
      [plain, omit(plain, ['styleDescription'])],
      omit(UNREAD, ['styleDescription'])
    ],
    ['an older one, all of whose unread fields it lacks', [plain, omit(plain, UNREAD_FIELDS)], {}]
  ])(
    'a layer saved twice keeps the unread fields of its live record, not of %s',
    async (_, twice, kept) => {
      const records = [...RECORDS.filter((record) => record.guid !== PLAIN), ...twice]
      const saved = await saveAfter(new Uint8Array(archiveOfRecords(records)), added, (graph) => {
        openSecondPage(graph)
        graph.updateNode(layerNamed(graph, 'Plain').id, { opacity: 0.5 })
      })
      expect(unreadIn(saved).plain).toEqual(kept)
    }
  )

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
    const saved = await saveAfter(new Uint8Array(archiveOfRecords(records)), added, editFirstPage)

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
})

describe('a file written whole', () => {
  const unreadFile = () => new Uint8Array(archiveOfRecords(RECORDS))

  test('keeps the fields nobody reads of a file its worker holds', async () => {
    const graph = await parseFigFileViaWorker(unreadFile().buffer, { populate: 'first-page' })
    try {
      addLayer(ANIMATED)(graph)
      expect(unreadIn(await exportFigFile(graph))).toEqual(ALL)
    } finally {
      releaseFigPopulationWorker(graph)
    }
  }, 20000)

  test('has no blobs of a deleted layer', async () => {
    const outline = new Uint8Array([1, 2, 3, 4])
    const mask = [{ windingRule: 'NONZERO', commandsBlob: 1 }]
    const records = RECORDS.map((record) =>
      record.guid === PLAIN ? { ...record, offsetFillMaskGeometry: mask } : record
    )
    const archive = new Uint8Array(archiveOfRecords(records, [new Uint8Array([9]), outline]))
    const blobsAfter = async (...edits: Edit[]) => {
      const saved = await saveAfter(archive, addLayer(ANIMATED), openSecondPage, ...edits)
      return parseFigBuffer(saved.slice().buffer).blobs
    }
    expect(await blobsAfter()).toContainEqual(outline)
    const deleted = await blobsAfter((graph) => {
      graph.deleteNode(layerNamed(graph, 'Plain').id)
    })
    expect(deleted).not.toContainEqual(outline)
  })

  test('names a property and a mode that shared a GUID by the ones they are written with', async () => {
    const [SHARED, COLLECTION] = [guid(40), guid(41)]
    const interactions = [
      {
        event: { interactionType: 'ON_CLICK' },
        actions: [{ connectionType: 'SET_VARIABLE_MODE', targetVariableModeID: SHARED }]
      }
    ]
    const variant = {
      variableField: 'VARIANT_PROPERTIES',
      variableData: { dataType: 'PROP_REF', value: { propRefValue: { defId: SHARED } } }
    }
    const records = [
      ...RECORDS.map((record) => {
        if (record.guid === LAMP) {
          const on = { id: SHARED, name: 'On', type: 'BOOL', initialValue: { boolValue: true } }
          return { ...record, componentPropDefs: [on] }
        }
        return record.guid === PLAIN
          ? {
              ...record,
              prototypeInteractions: interactions,
              parameterConsumptionMap: { entries: [variant] }
            }
          : record
      }),
      {
        guid: COLLECTION,
        type: 'VARIABLE_SET',
        name: 'Theme',
        ...place(SECOND, '~'),
        variableSetModes: [{ id: SHARED, name: 'Day', sortPosition: '!' }]
      }
    ] as NodeChange[]

    const saved = recordsOf(
      await saveAfter(new Uint8Array(archiveOfRecords(records)), addLayer(ANIMATED))
    )
    const named = (name: string) => expectDefined(saved.find((record) => record.name === name))
    const [{ id: property }] = named('Lamp').componentPropDefs as { id: typeof SHARED }[]
    const mode = named('Theme').variableSetModes?.[0]?.id
    expect(property).not.toEqual(mode)
    const plain = named('Plain')
    expect(plain.prototypeInteractions).toMatchObject([
      { actions: [{ targetVariableModeID: mode }] }
    ])
    expect(plain.parameterConsumptionMap?.entries?.[0]?.variableData?.value).toEqual({
      propRefValue: { defId: property }
    })
  })

  test.each<[string, typeof PLAIN, typeof PLAIN, typeof PLAIN]>([
    ['a record that keeps its id', PLAIN, PLAIN, PLAIN],
    ['a record written with a new id', DOCUMENT, guid(50), DOCUMENT]
  ])(
    'cites the blobs of a field nobody reads where the file now has them, for %s',
    async (_, holder, saved, written) => {
      const outline = new Uint8Array([1, 2, 3, 4])
      const mask = [{ windingRule: 'NONZERO', commandsBlob: 1 }]
      const records = RECORDS.map((record): NodeChange => {
        const { parentIndex } = record
        const isChild = parentIndex?.guid === holder
        const placed = {
          ...record,
          parentIndex: isChild ? { ...parentIndex, guid: saved } : parentIndex
        }
        return record.guid === holder
          ? { ...placed, guid: saved, offsetFillMaskGeometry: mask }
          : placed
      })
      const archive = archiveOfRecords(records, [new Uint8Array([9]), outline])
      const file = parseFigBuffer(
        (await saveAfter(new Uint8Array(archive), addLayer(ANIMATED))).slice().buffer
      )
      const record = expectDefined(file.nodeChanges.find(({ guid: id }) => isEqual(id, written)))
      const [path] = Reflect.get(record, 'offsetFillMaskGeometry') as { commandsBlob: number }[]
      expect(file.blobs[path.commandsBlob]).toEqual(outline)
    }
  )
})
