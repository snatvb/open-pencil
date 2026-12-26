import { describe, expect, test } from 'bun:test'

import {
  type FigEntryListPatch,
  type FigRecordPatch,
  completeWholeRecords,
  patchFigRecords
} from '#fig/record-patch/index'
import { unreadPart } from '#fig/record-patch/whole'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { guid } from '@open-pencil/test-support/fig/guid'

type Fields = Record<string, unknown>

const [DOCUMENT, PAGE, INSTANCE, TARGET, OTHER] = [0, 1, 2, 3, 4].map((id) => guid(id))
const [LAMP, TORCH] = [guid(20), guid(21)]
const [NESTED, INNER] = [guid(30), guid(31)]

const record = (id: typeof PAGE, type: string, fields: Fields = {}): NodeChange => ({
  guid: id,
  type,
  parentIndex: { guid: id === PAGE ? DOCUMENT : PAGE, position: String(id.localID) },
  ...fields
})

const instance = (fields: Fields = {}, overrides?: Fields[], symbolID = LAMP): NodeChange =>
  record(INSTANCE, 'INSTANCE', {
    symbolData: { symbolID, ...(overrides ? { symbolOverrides: overrides } : {}) },
    ...fields
  })

const at = (path: (typeof PAGE)[], fields: Fields): Fields => ({
  guidPath: { guids: path },
  ...fields
})

const leadsTo = (...targets: (typeof PAGE)[]) => ({
  event: { interactionType: 'ON_CLICK' },
  actions: targets.map((transitionNodeID) => ({ transitionNodeID }))
})

const variantResolvedFrom = (argument: Fields) => ({
  variableField: 'VARIANT_PROPERTIES',
  variableData: {
    dataType: 'EXPRESSION',
    value: {
      expressionValue: {
        expressionFunction: 'RESOLVE_VARIANT',
        expressionArguments: [argument]
      }
    }
  }
})
const alias = (variable: typeof PAGE) => ({
  dataType: 'ALIAS',
  value: { alias: { guid: variable } }
})
const variantBy = (variable: typeof PAGE) => variantResolvedFrom(alias(variable))
const variantByPropertyMap = (variable: typeof PAGE) =>
  variantResolvedFrom({
    dataType: 'MAP',
    value: { mapValue: { values: [{ key: 'Size', value: alias(variable) }] } }
  })
const opacityBy = (variable: typeof PAGE) => ({
  variableField: 'OPACITY',
  variableData: { dataType: 'ALIAS', value: { alias: { guid: variable } } }
})
const bindings = (...entries: Fields[]) => ({ parameterConsumptionMap: { entries } })

function saved(archived: NodeChange, patch: Partial<FigRecordPatch>, others: NodeChange[] = []) {
  const archive = [
    { guid: DOCUMENT, type: 'DOCUMENT' },
    record(PAGE, 'CANVAS'),
    archived,
    record(TARGET, 'FRAME'),
    record(OTHER, 'FRAME'),
    ...others
  ]
  const whole = { records: [], removed: [], replaceVariables: false, ...patch }
  const result = patchFigRecords(archive, whole).find(({ guid }) => guid === INSTANCE)
  if (!patch.fields && whole.records.some(({ guid }) => guid === INSTANCE)) {
    const inWholeFile = wholeFile(archive, whole).find(({ guid }) => guid === INSTANCE)
    expect(inWholeFile).toEqual(result)
  }
  return result
}

function wholeFile(
  archive: NodeChange[],
  { records, removed, replaceVariables, ...edits }: Omit<FigRecordPatch, 'blobs'>
): NodeChange[] {
  const kept = archive.filter(
    ({ guid, type }) =>
      !!guid && !removed.includes(guid) && !(replaceVariables && type === 'VARIABLE')
  )
  const added = records.filter((change) => !archive.some(({ guid }) => guid === change.guid))
  const replaced = kept.map((change) => records.find(({ guid }) => guid === change.guid) ?? change)
  const written = [...added, ...replaced]
  const saved = {
    unread: archive.map(unreadPart),
    archiveIds: archive.flatMap(({ guid }) => (guid ? [guidToString(guid)] : [])),
    renumbered: { records: new Map(), properties: new Map(), modes: new Map() }
  }
  return completeWholeRecords(written, saved, edits)
}

const UNREAD = {
  prototypeInteractions: [leadsTo(TARGET)],
  styleDescription: 'Glows at night',
  annotations: [{ label: 'note' }],
  ...bindings(variantBy(OTHER))
}

describe('a record written whole over one the archive holds', () => {
  test('keeps the fields and bindings nobody reads, on the record and on its overrides', () => {
    const before = instance({ ...UNREAD, opacity: 0.5 }, [
      at([NESTED], { ...UNREAD, opacity: 0.5 })
    ])
    const whole = instance({ name: 'New' }, [at([INNER], { visible: false })])

    expect(saved(before, { records: [whole] })).toEqual(
      instance({ name: 'New', ...UNREAD }, [at([NESTED], UNREAD), at([INNER], { visible: false })])
    )
  })

  test.each<[string, Fields]>([
    ['a field', { opacity: 0.5 }],
    ['a list', { exportSettings: [{ imageType: 'PNG' }] }],
    ['a binding', bindings(opacityBy(OTHER))],
    ['a variant binding by a map of properties', bindings(variantByPropertyMap(OTHER))],
    [
      'an aspect ratio',
      { targetAspectRatio: { value: { x: 1, y: 2 } }, proportionsConstrained: true }
    ],
    ['the lock', { locked: true, lockMode: 'ALL' }]
  ])('does not bring back %s the document read and the record left out', (_, fields) => {
    const before = instance(fields, [at([NESTED], fields)])
    expect(saved(before, { records: [instance({}, [])] })).toEqual(instance({}, []))
  })

  test('keeps an unread field that repeats a value the record still has', () => {
    const locked = { locked: true, lockMode: 'ALL' }
    expect(saved(instance(locked), { records: [instance({ locked: true })] })).toEqual(
      instance(locked)
    )
  })

  test.each([
    ['the options nobody reads of unchanged exports', { scale: 2 }, true],
    ['no options of an export the user changed', { scale: 3 }, false]
  ])('keeps %s', (_, { scale }, isKept) => {
    const png = (value: number, options: Fields = {}) => ({
      exportSettings: [
        { imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value }, ...options },
        ...(value === 2 ? [{ imageType: 'MP4', frameRate: 60 }] : [])
      ]
    })
    const before = instance(png(2, { useBicubicSampler: true }))
    const written = instance({ exportSettings: png(scale).exportSettings.slice(0, 1) })
    expect(saved(before, { records: [written] })).toEqual(isKept ? before : written)
  })

  test('keeps exports of formats nobody reads where the record shows none', () => {
    const video = { exportSettings: [{ imageType: 'MP4' }] }
    const frame = (fields: Fields) => record(INSTANCE, 'FRAME', fields)
    expect(saved(frame(video), { records: [frame({})] })).toEqual(frame(video))
  })

  describe('the export settings in the overrides of an instance', () => {
    const png = { exportSettings: [{ imageType: 'PNG', useBicubicSampler: true }] }
    const video = { exportSettings: [{ imageType: 'MP4' }] }
    const read = { exportSettings: [{ imageType: 'PNG' }] }
    const before = instance(png, [at([LAMP], png), at([NESTED], png), at([OTHER], video)])

    test('come back in full where the save writes the same', () => {
      const none = { exportSettings: [] }
      const written = instance(read, [at([LAMP], read), at([NESTED], read), at([OTHER], none)])
      expect(saved(before, { records: [written] })).toEqual(before)
    })

    test('go where the save writes none, apart from those of formats nobody reads', () => {
      const kept = instance({}, [at([OTHER], video)])
      expect(saved(before, { records: [instance({}, [])] })).toEqual(kept)
    })
  })

  test("keeps a slide's transition as the document has it", () => {
    const slide = (fields: Fields = {}) => record(INSTANCE, 'SLIDE', fields)
    const before = slide({ prototypeInteractions: [leadsTo(TARGET)] })
    expect(saved(before, { records: [slide()] })).toEqual(slide())
  })
})

describe('what the archive holds for something the save removes', () => {
  test('loses only the actions that led to a removed layer', () => {
    const before = instance({
      prototypeInteractions: [leadsTo(TARGET), leadsTo(TARGET, OTHER)],
      prototypeStartNodeID: TARGET
    })
    expect(saved(before, { records: [instance()], removed: [TARGET] })).toEqual(
      instance({ prototypeInteractions: [leadsTo(OTHER)] })
    )
  })

  test('loses the overrides of a removed layer', () => {
    const before = instance({}, [at([TARGET], UNREAD)])
    expect(saved(before, { records: [instance({}, [])], removed: [TARGET] })).toEqual(
      instance({}, [])
    )
  })

  const VARIABLE = guid(40)
  const PROPERTY = guid(41)
  const [COLLECTION, MODE] = [guid(42), guid(43)]
  const component = (...ids: (typeof PAGE)[]) =>
    record(LAMP, 'SYMBOL', { componentPropDefs: ids.map((id) => ({ id })) })
  const collection = (...ids: (typeof PAGE)[]) =>
    record(COLLECTION, 'VARIABLE_SET', { variableSetModes: ids.map((id) => ({ id })) })
  test.each<[string, typeof PAGE, NodeChange, Partial<FigRecordPatch>]>([
    ['variable', VARIABLE, record(VARIABLE, 'VARIABLE'), { replaceVariables: true }],
    [
      'component property',
      PROPERTY,
      component(PROPERTY),
      { fields: [{ guid: LAMP, set: { componentPropDefs: [] }, unset: [] }] }
    ],
    [
      'variable mode',
      MODE,
      collection(MODE),
      { fields: [{ guid: COLLECTION, set: { variableSetModes: [] }, unset: [] }] }
    ]
  ])('loses a binding to a removed %s', (_, id, holder, patch) => {
    const before = instance(bindings(variantBy(id)))
    expect(saved(before, { records: [instance()] }, [holder])).toEqual(before)
    expect(saved(before, { records: [instance()], ...patch }, [holder])).toEqual(instance())
  })

  test.each<[string, typeof PAGE, NodeChange]>([
    ['component property', PROPERTY, component(PROPERTY)],
    ['variable mode', MODE, collection(MODE)]
  ])('keeps a binding to a %s whose record only changed', (_, id, holder) => {
    const before = instance(bindings(variantBy(id)))
    const records = [instance(), { ...holder, name: 'Renamed' }]
    expect(saved(before, { records }, [holder])).toEqual(before)
  })

  test('loses a whole path to a removed layer, not a part of it', () => {
    const measured = (...guids: (typeof PAGE)[]) =>
      instance({ measurements: [{ fromNode: OTHER, toNodeStablePath: { guids } }] })
    const patch = { records: [instance()], removed: [TARGET] }
    expect(saved(measured(NESTED, INNER), patch)).toEqual(measured(NESTED, INNER))
    expect(saved(measured(NESTED, TARGET), patch)).toEqual(instance())
  })
})

describe('an instance that shows another component than the archive has', () => {
  const interactions = { prototypeInteractions: [leadsTo(TARGET)] }
  const before = instance({ ...interactions, ...bindings(variantBy(OTHER), opacityBy(OTHER)) }, [
    at([NESTED], interactions)
  ])

  test('no longer has its variant picked by a binding when written whole', () => {
    const swapped = instance(bindings(opacityBy(OTHER)), [], TORCH)
    expect(saved(before, { records: [swapped] })).toEqual({ ...swapped, ...interactions })
  })

  test('no longer has its variant picked by a binding when patched', () => {
    const symbolData = { symbolID: TORCH }
    expect(saved(before, { fields: [{ guid: INSTANCE, set: { symbolData }, unset: [] }] })).toEqual(
      { ...before, ...bindings(opacityBy(OTHER)), symbolData }
    )
  })

  const nested = (overriddenSymbolID: typeof PAGE | undefined, fields: Fields = {}) =>
    at([NESTED], { ...(overriddenSymbolID ? { overriddenSymbolID } : {}), ...fields })
  const inside = at([NESTED, INNER], interactions)
  const { parameterConsumptionMap: _, ...unbound } = UNREAD

  test.each<[string, typeof PAGE | undefined, typeof PAGE | undefined, boolean, Fields[]]>([
    ['another component', LAMP, TORCH, false, [nested(TORCH, unbound)]],
    ['a component named only here, by a swap', undefined, TORCH, true, [nested(TORCH, unbound)]],
    ['its own component again, by a swap', LAMP, undefined, true, [nested(undefined, unbound)]],
    ['a component named only here', undefined, TORCH, false, [nested(TORCH, UNREAD), inside]],
    ['the same component', LAMP, LAMP, true, [nested(LAMP, UNREAD), inside]]
  ])('keeps for a nested instance showing %s what still holds', (_name, from, to, swap, kept) => {
    const archived = instance({}, [nested(from, UNREAD), inside])
    const patch = { records: [instance({}, [nested(to)])], swapped: swap ? [INSTANCE] : [] }
    expect(saved(archived, patch)).toEqual(instance({}, kept))
  })
})

test('a nested instance swapped by a patch keeps only what holds for its new component', () => {
  const interactions = { prototypeInteractions: [leadsTo(TARGET)] }
  const { parameterConsumptionMap: _, ...unbound } = UNREAD
  const archived = instance({}, [at([NESTED], UNREAD), at([NESTED, INNER], interactions)])
  const symbolOverrides = {
    entries: [{ path: [NESTED], set: { overriddenSymbolID: TORCH }, unset: [] }],
    removed: [[NESTED, INNER]]
  }
  const patch = { fields: [{ guid: INSTANCE, set: {}, unset: [], symbolOverrides }] }
  expect(saved(archived, patch)).toEqual(
    instance({}, [at([NESTED], { overriddenSymbolID: TORCH, ...unbound })])
  )
})

describe('overrides the user reset', () => {
  const hidden = { visible: false }
  const nested = at([NESTED], {
    ...hidden,
    ...UNREAD,
    ...bindings(variantBy(OTHER), opacityBy(OTHER))
  })
  const inner = at([NESTED, INNER], UNREAD)
  const other = at([OTHER], UNREAD)
  const before = instance(UNREAD, [nested, inner, other])
  const lamp = record(LAMP, 'SYMBOL')
  const reset = (...paths: (typeof PAGE)[][]) => ({ resets: [{ guid: INSTANCE, paths }] })
  const removal = {
    guid: INSTANCE,
    set: {},
    unset: [],
    symbolOverrides: { entries: [], removed: [[NESTED]] }
  }

  test.each<[string, (typeof PAGE)[], Fields[]]>([
    ['the instance', [], []],
    ['a nested instance', [NESTED], [other]],
    ['a layer of a nested instance', [NESTED, INNER], [nested, other]]
  ])('stay gone for %s, and nothing else goes', (_, path, kept) => {
    const { prototypeInteractions: _own, ...withoutOwn } = UNREAD
    const own = path.length === 0 ? { ...withoutOwn, prototypeInteractions: [] } : UNREAD
    const written = kept.includes(nested) ? [at([NESTED], hidden)] : []
    const wrote = kept.includes(nested)
      ? [at([NESTED], { ...hidden, ...UNREAD }), ...kept.slice(1)]
      : kept
    const records = [instance({}, written)]
    expect(saved(before, { records, ...reset(path) }, [lamp])).toEqual(instance(own, wrote))
    const fields = kept.includes(nested) ? [] : [removal]
    expect(saved(before, { fields, ...reset(path) }, [lamp])).toEqual(instance(own, kept))
  })

  test('take the interactions of a reset instance and leave what picks its variant', () => {
    const { prototypeInteractions: _own, ...withoutOwn } = UNREAD
    const picked = instance(UNREAD, [at([LAMP], UNREAD), inner])
    expect(saved(picked, reset([]), [lamp])).toEqual(
      instance({ ...withoutOwn, prototypeInteractions: [] }, [at([LAMP], withoutOwn)])
    )
  })

  test('leave the interactions of an instance whose component the file lacks', () => {
    const picked = instance(UNREAD, [at([LAMP], UNREAD), inner])
    const kept = instance(UNREAD, [at([LAMP], UNREAD)])
    expect(saved(picked, reset([]))).toEqual(kept)
    expect(saved(picked, { records: [instance({}, [])], ...reset([]) })).toEqual(kept)
  })

  test('take the interactions of a component the save adds', () => {
    const interactions = { prototypeInteractions: [leadsTo(OTHER)] }
    const records = [record(LAMP, 'SYMBOL', interactions), instance()]
    expect(saved(instance(UNREAD), { records, ...reset([]) })).toMatchObject(interactions)
  })

  test('take the interactions the archive has for a component the save writes too', () => {
    const interactions = { prototypeInteractions: [leadsTo(OTHER)] }
    const records = [record(LAMP, 'SYMBOL', { name: 'New' }), instance()]
    const clicked = record(LAMP, 'SYMBOL', interactions)
    expect(saved(instance(UNREAD), { records, ...reset([]) }, [clicked])).toMatchObject(
      interactions
    )
  })

  test.each<[string, Fields[], Fields[], (typeof PAGE)[]]>([
    ['a click', [leadsTo(OTHER)], [leadsTo(OTHER)], []],
    [
      'a click that leads to a removed layer too',
      [leadsTo(TARGET, OTHER)],
      [leadsTo(OTHER)],
      [TARGET]
    ],
    ['only a click to a removed layer', [leadsTo(TARGET)], [], [TARGET]]
  ])('give the instance the interactions of a component with %s', (_, clicks, kept, removed) => {
    const clicked = record(LAMP, 'SYMBOL', { prototypeInteractions: clicks })
    const own = { prototypeInteractions: [leadsTo(INSTANCE)] }
    const before = instance(own, [at([LAMP], own)])
    const expected = expect.objectContaining({ prototypeInteractions: kept })
    const fields = [{ guid: INSTANCE, set: { opacity: 0.5 }, unset: [] }]
    expect(saved(before, { ...reset([]), removed }, [clicked])).toEqual(expected)
    expect(saved(before, { ...reset([]), removed, fields }, [clicked])).toEqual(expected)
    expect(saved(before, { ...reset([]), removed, records: [instance()] }, [clicked])).toEqual(
      expected
    )
  })

  test('give a swapped instance the interactions of the component it shows', () => {
    const torch = record(TORCH, 'SYMBOL', { prototypeInteractions: [leadsTo(OTHER)] })
    const patch = { records: [instance({}, [], TORCH)], swapped: [INSTANCE], ...reset([]) }
    expect(saved(instance(UNREAD), patch, [torch])).toMatchObject({
      prototypeInteractions: [leadsTo(OTHER)]
    })
  })

  test('take what the user overrides there next without the old unread fields', () => {
    expect(saved(before, reset([NESTED]))).toEqual(
      instance(UNREAD, [at([NESTED], { ...hidden, ...bindings(opacityBy(OTHER)) }), other])
    )
  })
})

test('a patched list of bindings keeps those nobody reads', () => {
  const before = instance(bindings(variantBy(OTHER)))
  const set = bindings(opacityBy(OTHER))
  expect(saved(before, { fields: [{ guid: INSTANCE, set, unset: [] }] })).toEqual(
    instance(bindings(opacityBy(OTHER), variantBy(OTHER)))
  )
})

describe('a layer with several overrides in the archive', () => {
  const click = { prototypeInteractions: [leadsTo(TARGET)] }
  const level = (overrideLevel: number) => ({ overrideLevel })
  const hidden = { visible: false }
  const note = { styleDescription: 'Glows at night' }
  const nested = (fields: Fields) => at([NESTED], fields)
  const between = at([OTHER], { opacity: 0.5 })

  const two = [
    nested({ ...hidden, ...level(1), ...click }),
    between,
    nested({ ...level(2), ...note })
  ]
  const three = [
    nested({ ...level(1), ...bindings(variantBy(OTHER)) }),
    nested({ ...hidden, ...level(1), ...click }),
    between,
    nested({ opacity: 0.2, ...level(3) })
  ]
  const whole = (...overrides: Fields[]) => ({ records: [instance({}, overrides)] })
  const patched = (symbolOverrides: FigEntryListPatch) => ({
    fields: [{ guid: INSTANCE, set: { name: 'New' }, unset: [], symbolOverrides }]
  })

  test.each([
    ['two', two],
    ['three', three]
  ])('keeps each of %s as it is when a patch leaves the layer alone', (_, overrides) => {
    const patch = patched({ entries: [], removed: [] })
    expect(saved(instance({}, overrides), patch)).toEqual(instance({ name: 'New' }, overrides))
  })

  test('takes a patched value into the last one and leaves the others', () => {
    const patch = patched({
      entries: [{ path: [NESTED], set: { opacity: 0.9 }, unset: [] }],
      removed: []
    })
    expect(saved(instance({}, three), patch)).toEqual(
      instance({ name: 'New' }, [...three.slice(0, 3), nested({ opacity: 0.9, ...level(3) })])
    )
  })

  test('keeps what nobody reads in each when a patch drops the layer', () => {
    expect(saved(instance({}, three), patched({ entries: [], removed: [[NESTED]] }))).toEqual(
      instance({ name: 'New' }, [
        nested({ ...level(1), ...bindings(variantBy(OTHER)) }),
        nested({ ...level(1), ...click }),
        between,
        nested(level(3))
      ])
    )
  })

  test.each<[string, Fields[], Fields[], Fields[]]>([
    [
      'two into one',
      two,
      [nested(hidden), between],
      [nested({ ...hidden, ...level(2), ...click, ...note }), between]
    ],
    [
      'three into one',
      three,
      [between, nested(hidden)],
      [between, nested({ ...hidden, ...level(3), ...click, ...bindings(variantBy(OTHER)) })]
    ],
    [
      'three into two',
      three,
      [nested(hidden), between, nested({ opacity: 0.2 })],
      [
        nested({ ...hidden, ...level(1), ...bindings(variantBy(OTHER)) }),
        between,
        nested({ opacity: 0.2, ...level(3), ...click })
      ]
    ],
    [
      'two whose binding lists differ',
      [nested(bindings(variantBy(OTHER))), nested(bindings(opacityBy(OTHER)))],
      [nested(hidden)],
      [nested(hidden)]
    ],
    [
      'two that bind the same',
      [nested(bindings(variantBy(TARGET))), nested(bindings(variantBy(OTHER)))],
      [nested(hidden)],
      [nested({ ...hidden, ...bindings(variantBy(OTHER)) })]
    ]
  ])('has the last value win where a record is written with fewer: %s', (_, from, to, kept) => {
    expect(saved(instance({}, from), whole(...to))).toEqual(instance({}, kept))
  })

  test('does not fall back to an earlier value when the last one goes with a removed layer', () => {
    const before = instance({}, [
      nested({ prototypeInteractions: [leadsTo(OTHER)], ...bindings(variantBy(OTHER)) }),
      nested({ ...click, ...bindings(variantBy(TARGET)) })
    ])
    const expected = instance({}, [nested(hidden)])
    expect(saved(before, { ...whole(nested(hidden)), removed: [TARGET] })).toEqual(expected)
    expect(saved(before, { ...whole(), removed: [TARGET] })).toEqual(instance({}, []))
  })

  test('reads the lock and the component from whichever one names them', () => {
    const before = instance({}, [
      nested({ locked: true }),
      nested({ overriddenSymbolID: LAMP, lockMode: 'ALL', ...bindings(variantBy(OTHER)) })
    ])
    const written = { locked: true, overriddenSymbolID: LAMP }
    expect(saved(before, { ...whole(nested(written)), swapped: [INSTANCE] })).toEqual(
      instance({}, [nested({ ...written, lockMode: 'ALL', ...bindings(variantBy(OTHER)) })])
    )
  })

  test('loses what nobody reads in all of them when the user resets it', () => {
    const resets = [{ guid: INSTANCE, paths: [[NESTED]] }]
    const before = instance({}, three)
    const read = [nested(hidden), between, nested({ opacity: 0.2 })]
    expect(saved(before, { resets })).toEqual(instance({}, read))
    expect(saved(before, { ...whole(between), resets })).toEqual(instance({}, [between]))
    expect(saved(before, { ...patched({ entries: [], removed: [[NESTED]] }), resets })).toEqual(
      instance({ name: 'New' }, [between])
    )
  })
})

test('a reset with nothing to drop leaves the archive record alone', () => {
  const before = instance(UNREAD, [at([NESTED], { visible: false }), at([OTHER], UNREAD)])
  expect(saved(before, { resets: [{ guid: INSTANCE, paths: [[NESTED]] }] })).toBe(before)
})
