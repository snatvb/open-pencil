import { beforeAll, describe, expect, test } from 'bun:test'

import { archiveOfRecords, open } from '#core-tests/helpers/fig/archive'
import { sortBy } from 'es-toolkit/array'

import { createEditor, type Editor } from '@open-pencil/core'
import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import { exportFigFile, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { ExportSetting, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID
} from '@open-pencil/scene-graph/plugin-data'
import { easingPreset } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'

beforeAll(initCodec)

const [DOCUMENT, FIRST, SECOND] = [guid(0, 0), guid(1), guid(2)]
const [LAMP, BULB, TORCH, PLAIN] = [3, 4, 5, 6].map((id) => guid(id))
const [SAME, OWN, FAR, INNER] = [7, 8, 9, 10].map((id) => guid(id))

const place = (parent: typeof FIRST, position: string) => ({
  parentIndex: { guid: parent, position }
})

const listed = (imageType: string, value: number, options: object = {}) => ({
  imageType,
  constraint: { type: 'CONTENT_SCALE', value },
  ...options
})
const PNG = [listed('PNG', 2, { useBicubicSampler: true })]
const JPEG = [listed('JPEG', 1, { useBicubicSampler: true }), listed('MP4', 1)]
const SVG = [listed('SVG', 1)]

const png: ExportSetting[] = [{ scale: 2, format: 'png' }]
const jpg: ExportSetting[] = [{ scale: 1, format: 'jpg' }]
const svg: ExportSetting[] = [{ scale: 1, format: 'svg' }]
const webp: ExportSetting = { scale: 1, format: 'webp' }

const instance = (
  id: typeof FIRST,
  name: string,
  parent: ReturnType<typeof place>,
  exportSettings?: object[],
  overrides: object[] = []
) => ({
  guid: id,
  type: 'INSTANCE',
  name,
  ...parent,
  ...(exportSettings ? { exportSettings } : {}),
  symbolData: { symbolID: LAMP, symbolOverrides: overrides }
})
const at = (layer: typeof FIRST, exportSettings: object[]) => ({
  guidPath: { guids: [layer] },
  exportSettings
})

const RECORDS = [
  { guid: DOCUMENT, type: 'DOCUMENT' },
  { guid: FIRST, type: 'CANVAS', name: 'First', ...place(DOCUMENT, '!') },
  { guid: SECOND, type: 'CANVAS', name: 'Second', ...place(DOCUMENT, '"') },
  { guid: LAMP, type: 'SYMBOL', name: 'Lamp', ...place(FIRST, '!'), exportSettings: PNG },
  { guid: BULB, type: 'RECTANGLE', name: 'Bulb', ...place(LAMP, '!'), exportSettings: PNG },
  { guid: TORCH, type: 'SYMBOL', name: 'Torch', ...place(FIRST, '"'), exportSettings: SVG },
  { guid: PLAIN, type: 'FRAME', name: 'Plain', ...place(FIRST, '#'), exportSettings: PNG },
  instance(SAME, 'Same', place(FIRST, '$')),
  instance(OWN, 'Own', place(FIRST, '%'), JPEG, [at(LAMP, JPEG)]),
  instance(INNER, 'Inner', place(FIRST, '&'), undefined, [at(BULB, JPEG)]),
  instance(FAR, 'Far', place(SECOND, '!'))
] as NodeChange[]

type Edit = (editor: Editor) => void

const animated: Partial<SceneNode> = {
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
const SAVES: [string, Partial<SceneNode>][] = [
  ['patched', {}],
  ['written whole', animated]
]

const layerNamed = (graph: SceneGraph, name: string): SceneNode =>
  expectDefined([...graph.nodes.values()].find((node) => node.name === name))

const bulbOf = (graph: SceneGraph, name: string): SceneNode =>
  expectDefined(graph.getChildren(layerNamed(graph, name).id)[0])

const exporting =
  (name: string, exportSettings: ExportSetting[]): Edit =>
  (editor) =>
    editor.updateNodeWithUndo(layerNamed(editor.graph, name).id, { exportSettings })

const exportingBulbOf =
  (name: string, exportSettings: ExportSetting[]): Edit =>
  (editor) =>
    editor.updateNodeWithUndo(bulbOf(editor.graph, name).id, { exportSettings })

const dimmed =
  (name: string): Edit =>
  (editor) =>
    editor.updateNodeWithUndo(layerNamed(editor.graph, name).id, { opacity: 0.5 })

const undo: Edit = (editor) => editor.undoAction()

function withRecords(...replaced: NodeChange[]): NodeChange[] {
  return RECORDS.map((record) => replaced.find(({ guid: id }) => id === record.guid) ?? record)
}

function inFigma(
  bytes: Uint8Array,
  change: (records: NodeChange[]) => NodeChange[] = (records) => records
): Uint8Array {
  const { nodeChanges, blobs } = parseFigBuffer(bytes.slice().buffer)
  const sorted = change(nodeChanges).map((record) => ({
    ...record,
    pluginData: sortBy(record.pluginData ?? [], ['pluginID', 'key'])
  }))
  return new Uint8Array(archiveOfRecords(sorted, blobs))
}

async function openWithPages(bytes: Uint8Array): Promise<SceneGraph> {
  const graph = await open(bytes)
  populateFigPage(graph, layerNamed(graph, 'Second').id)
  return graph
}

describe.each(SAVES)('export settings of a file %s', (_kind, added) => {
  async function saveAfter(edits: Edit[], file: NodeChange[] | Uint8Array = RECORDS) {
    const graph = await open(Array.isArray(file) ? new Uint8Array(archiveOfRecords(file)) : file)
    const editor = createEditor({ graph })
    for (const edit of edits) {
      edit(editor)
    }
    graph.createNode('RECTANGLE', layerNamed(graph, 'First').id, { name: 'Added', ...added })
    const bytes = await exportFigFile(graph)
    const saved = parseFigBuffer(bytes.slice().buffer).nodeChanges
    const named = (name: string) => expectDefined(saved.find((record) => record.name === name))
    const reopened = await openWithPages(bytes)
    return {
      bytes,
      listed: (name: string) => named(name).exportSettings,
      overridden: (name: string, layer: typeof FIRST) =>
        symbolOverridesOf(named(name)).find(
          ({ guidPath }) =>
            guidToString(expectDefined(guidPath?.guids?.[0])) === guidToString(layer)
        )?.exportSettings,
      kept: (name: string) => named(name).pluginData?.find(({ key }) => key === 'exportSettings'),
      apart: (name: string) =>
        OPEN_PENCIL_PLUGIN_DATA.exportsFigmaLacks.decode(
          named(name).pluginData?.find(({ key }) => key === 'exportsFigmaLacks')?.value
        ),
      shown: (name: string) => layerNamed(reopened, name).exportSettings,
      shownOnBulb: (name: string) => bulbOf(reopened, name).exportSettings
    }
  }

  test('of a component stay off its instances, on closed pages too', async () => {
    const saved = await saveAfter([exporting('Lamp', svg), exporting('Bulb', svg)])

    expect(saved.listed('Lamp')).toMatchObject(SVG)
    expect(saved.listed('Bulb')).toMatchObject(SVG)
    for (const name of ['Same', 'Far']) {
      expect(saved.listed(name)).toBeUndefined()
      expect(saved.overridden(name, LAMP)).toBeUndefined()
      expect(saved.overridden(name, BULB)).toBeUndefined()
      expect(saved.shown(name)).toEqual([])
      expect(saved.shownOnBulb(name)).toEqual([])
    }
    expect(saved.listed('Own')).toEqual(JPEG)
    expect(saved.overridden('Own', LAMP)).toEqual(JPEG)
    expect(saved.shown('Own')).toEqual(jpg)
    expect(saved.overridden('Inner', BULB)).toEqual(JPEG)
    expect(saved.shownOnBulb('Inner')).toEqual(jpg)
  })

  test('stay on an instance that lists them on its record alone', async () => {
    const records = withRecords(instance(OWN, 'Own', place(FIRST, '%'), JPEG) as NodeChange)
    const saved = await saveAfter([exporting('Lamp', svg)], records)

    expect(saved.listed('Own')).toEqual(JPEG)
    expect(saved.shown('Own')).toEqual(jpg)
  })

  test('are listed for an instance and a layer in it where Figma lists them, save after save', async () => {
    const first = await saveAfter([
      exporting('Same', svg),
      exportingBulbOf('Same', svg),
      exporting('Own', svg),
      exportingBulbOf('Inner', svg)
    ])
    const next = await saveAfter([dimmed('Same')], first.bytes)

    for (const saved of [first, next]) {
      for (const name of ['Same', 'Own']) {
        expect(saved.listed(name)).toMatchObject(SVG)
        expect(saved.overridden(name, LAMP)).toMatchObject(SVG)
        expect(saved.shown(name)).toEqual(svg)
      }
      for (const name of ['Same', 'Inner']) {
        expect(saved.overridden(name, BULB)).toMatchObject(SVG)
        expect(saved.shownOnBulb(name)).toEqual(svg)
      }
      expect(saved.shownOnBulb('Own')).toEqual([])
    }
  })

  test('go where the user cleared them on an instance or a layer in it', async () => {
    const saved = await saveAfter([exporting('Own', []), exportingBulbOf('Inner', [])])

    expect(saved.listed('Own')).toBeUndefined()
    expect(saved.overridden('Own', LAMP)).toBeUndefined()
    expect(saved.shown('Own')).toEqual([])
    expect(saved.overridden('Inner', BULB)).toBeUndefined()
    expect(saved.shownOnBulb('Inner')).toEqual([])
  })

  test.each<[string, Edit]>([
    ['the component', exporting('Lamp', svg)],
    ['an instance', exporting('Same', svg)],
    ['a layer in an instance', exportingBulbOf('Same', svg)]
  ])('are as they were once a change on %s is undone', async (_, edit) => {
    const saved = await saveAfter([edit, undo])

    expect(saved.listed('Lamp')).toEqual(PNG)
    expect(saved.listed('Same')).toBeUndefined()
    expect(saved.overridden('Same', LAMP)).toBeUndefined()
    expect(saved.overridden('Same', BULB)).toBeUndefined()
    expect(saved.shown('Same')).toEqual([])
    expect(saved.shownOnBulb('Same')).toEqual([])
  })

  test('go from an instance and the layers in it with a reset, which one undo takes back', async () => {
    const reset: Edit = ({ graph }) => {
      for (const name of ['Same', 'Own', 'Inner']) {
        const { id } = layerNamed(graph, name)
        const layer = new FigmaAPI(graph).wrapNode(id) as FigmaInstanceNode
        layer.resetOverrides()
      }
    }
    const { bytes } = await saveAfter([exporting('Same', [...svg, webp])])
    const saved = await saveAfter([reset], bytes)
    for (const name of ['Same', 'Own', 'Inner']) {
      expect(saved.listed(name) ?? []).toEqual([])
      expect(saved.overridden(name, LAMP) ?? []).toEqual([])
      expect(saved.overridden(name, BULB) ?? []).toEqual([])
      expect(saved.apart(name)).toBeUndefined()
      expect(saved.shown(name)).toEqual([])
      expect(saved.shownOnBulb(name)).toEqual([])
    }
    expect(saved.shown('Lamp')).toEqual(png)

    const editor = createEditor({ graph: await open(bytes) })
    editor.recordEdit({ label: 'Reset', selection: 'keep' }, () => reset(editor))
    expect(layerNamed(editor.graph, 'Same').exportSettings).toEqual([])
    editor.undoAction()
    expect(layerNamed(editor.graph, 'Same').exportSettings).toEqual([...svg, webp])
    expect(layerNamed(editor.graph, 'Own').exportSettings).toEqual(jpg)
    expect(bulbOf(editor.graph, 'Inner').exportSettings).toEqual(jpg)
  })

  test('stay the instance’s own through a swap', async () => {
    const saved = await saveAfter([
      ({ graph }) => {
        for (const name of ['Same', 'Own']) {
          graph.swapInstanceComponent(layerNamed(graph, name).id, guidToString(TORCH))
        }
      }
    ])

    expect(saved.listed('Same')).toBeUndefined()
    expect(saved.shown('Same')).toEqual([])
    expect(saved.shown('Own')).toEqual(jpg)
  })

  describe('that an older OpenPencil kept in plugin data', () => {
    const entry = (key: string, value: string) => ({ pluginID: OPEN_PENCIL_PLUGIN_ID, key, value })
    const direction = entry(OPEN_PENCIL_PLUGIN_DATA.layoutDirection.key, 'LTR')
    const kept = (settings: ExportSetting[]) =>
      entry(OPEN_PENCIL_PLUGIN_DATA.exportSettings.key, JSON.stringify(settings))
    const byOpenPencil = (settings: ExportSetting[]) => ({
      pluginData: [direction, kept(settings)]
    })
    const byFigma = (settings: ExportSetting[]) => ({ pluginData: [kept(settings), direction] })
    const alone = (settings: ExportSetting[]) => ({ pluginData: [kept(settings)] })
    const holding = (id: typeof FIRST, fields: object): NodeChange => ({
      ...expectDefined(RECORDS.find(({ guid: other }) => other === id)),
      ...fields
    })
    test.each<[string, typeof FIRST, string, object, ExportSetting[]]>([
      ['OpenPencil changed last, on a component', LAMP, 'Lamp', byOpenPencil(svg), svg],
      ['of both once Figma saved it, on a component', LAMP, 'Lamp', byFigma(svg), [...svg, ...png]],
      ['of both once Figma saved it, on a layer', PLAIN, 'Plain', byFigma(svg), [...svg, ...png]],
      ['of both with nothing to sort', PLAIN, 'Plain', alone(svg), [...svg, ...png]],
      ['of both once Figma saved it, on an instance', OWN, 'Own', byFigma(svg), [...svg, ...jpg]],
      ['OpenPencil changed last, on an instance', OWN, 'Own', byOpenPencil(svg), svg]
    ])('are the ones %s', async (_, id, name, fields, expected) => {
      const records = withRecords(holding(id, fields))
      const graph = await openWithPages(new Uint8Array(archiveOfRecords(records)))
      expect(layerNamed(graph, name).exportSettings).toEqual(expected)

      const saved = await saveAfter([dimmed(name)], records)
      expect(saved.shown(name)).toEqual(expected)
      expect(saved.kept(name)).toBeUndefined()

      const changed: ExportSetting[] = [{ scale: 4, format: 'pdf' }]
      const edited = await saveAfter([exporting(name, changed)], records)
      expect(edited.shown(name)).toEqual(changed)
      expect(edited.listed(name)).toMatchObject([listed('PDF', 4)])
      expect(edited.kept(name)).toBeUndefined()

      const cleared = await saveAfter([exporting(name, [])], records)
      expect(cleared.shown(name)).toEqual([])
    })

    const unlisted = { exportSettings: undefined }

    test('are not those of an instance that has them from its component', async () => {
      const copied = (id: typeof FIRST) => holding(id, { ...byFigma([webp, ...png]), ...unlisted })
      const records = withRecords(copied(LAMP), copied(SAME), copied(FAR))
      const saved = await saveAfter([dimmed('Lamp'), dimmed('Same')], records)

      expect(saved.listed('Lamp')).toMatchObject([listed('PNG', 2)])
      expect(saved.listed('Same')).toBeUndefined()
      expect(saved.kept('Same')).toBeUndefined()
      for (const name of ['Same', 'Far']) {
        expect(saved.shown(name)).toEqual([])
      }
    })

    test.each<[string, typeof FIRST, string, object, ExportSetting[]]>([
      ['OpenPencil wrote them last', SAME, 'Same', { ...byOpenPencil(png), ...unlisted }, png],
      ['nothing shows that Figma saved them', SAME, 'Same', { ...alone(png), ...unlisted }, png]
    ])('stay on an instance set up as its component is where %s', async (...row) => {
      const [, id, name, fields, expected] = row
      const component = holding(LAMP, { ...byFigma(png), ...unlisted })
      const records = withRecords(component, holding(id, fields))
      const graph = await openWithPages(new Uint8Array(archiveOfRecords(records)))
      expect(layerNamed(graph, name).exportSettings).toEqual(expected)

      const saved = await saveAfter([dimmed(name)], records)
      expect(saved.listed(name)).toHaveLength(expected.length)
      expect(saved.shown(name)).toEqual(expected)
    })

    test.each<[string, object[], ExportSetting[]]>([
      ['set', JPEG, jpg],
      ['removed', [], []]
    ])(
      'give way to the ones %s in Figma on an instance and a layer in it',
      async (_, own, shown) => {
        const component = holding(LAMP, { ...byFigma(png), exportSettings: PNG })
        const overrides = [at(LAMP, own), at(BULB, own)]
        const placed = {
          ...instance(OWN, 'Own', place(FIRST, '%'), own, overrides),
          ...byFigma(png)
        } as NodeChange
        const records = withRecords(component, placed)
        const graph = await openWithPages(new Uint8Array(archiveOfRecords(records)))
        expect(layerNamed(graph, 'Own').exportSettings).toEqual(shown)
        expect(bulbOf(graph, 'Own').exportSettings).toEqual(shown)

        const saved = await saveAfter([dimmed('Own')], records)
        expect(saved.listed('Own')).toEqual(own)
        expect(saved.overridden('Own', LAMP)).toEqual(own)
        expect(saved.overridden('Own', BULB)).toEqual(own)
        expect(saved.shown('Own')).toEqual(shown)
        expect(saved.shownOnBulb('Own')).toEqual(shown)
      }
    )

    test('come before the ones a newer OpenPencil kept apart', async () => {
      const { key, encode } = OPEN_PENCIL_PLUGIN_DATA.exportsFigmaLacks
      const newer = entry(key, encode({ on: 'FRAME', rows: [webp] }))
      const pluginData = [newer, kept([...svg, ...png])]
      const saved = await saveAfter([dimmed('Plain')], withRecords(holding(PLAIN, { pluginData })))
      expect(saved.shown('Plain')).toEqual([...svg, ...png, webp])
      expect(saved.kept('Plain')).toBeUndefined()
    })

    test('list the formats Figma has once the others go', async () => {
      const records = withRecords(
        holding(LAMP, { ...byOpenPencil([webp, ...png]), exportSettings: undefined })
      )
      const saved = await saveAfter([exporting('Lamp', png)], records)
      expect(saved.listed('Lamp')).toMatchObject([listed('PNG', 2)])
      expect(saved.kept('Lamp')).toBeUndefined()
    })
  })

  describe('of a format Figma lacks', () => {
    const own = { on: 'INSTANCE', rows: [webp] }
    const component = { on: 'COMPONENT', rows: [webp] }

    test('stand apart from its list, save after save', async () => {
      const first = await saveAfter([
        exporting('Lamp', [webp, ...svg]),
        exporting('Same', [webp]),
        exporting('Own', [webp, ...png])
      ])
      const next = await saveAfter([dimmed('Lamp'), dimmed('Same'), dimmed('Own')], first.bytes)

      for (const saved of [first, next]) {
        expect(saved.listed('Lamp')).toMatchObject(SVG)
        expect(saved.apart('Lamp')).toEqual(component)
        expect(saved.shown('Lamp')).toEqual([...svg, webp])
        expect(saved.listed('Same')).toEqual([])
        expect(saved.overridden('Same', LAMP)).toEqual([])
        expect(saved.apart('Same')).toEqual(own)
        expect(saved.shown('Same')).toEqual([webp])
        expect(saved.listed('Own')).toMatchObject([listed('PNG', 2)])
        expect(saved.shown('Own')).toEqual([...png, webp])
      }
    })

    test.each<[string, ExportSetting[]]>([
      ['alone', [webp]],
      ['beside others', [...png, webp]],
      ['without them', png]
    ])('stay on an instance set up as its component is, %s', async (_, settings) => {
      const first = await saveAfter([exporting('Lamp', settings), exporting('Same', settings)])
      const next = await saveAfter([dimmed('Same')], first.bytes)
      const figma = await saveAfter([dimmed('Same')], inFigma(next.bytes))

      for (const saved of [first, next, figma]) {
        expect(saved.shown('Same')).toEqual(settings)
      }
    })

    test('stay in the file when only a later version can read them', async () => {
      const { key } = OPEN_PENCIL_PLUGIN_DATA.exportsFigmaLacks
      const value = '{"on":"FRAME","rows":[{"scale":1,"format":"avif"}]}'
      const plain = {
        ...expectDefined(RECORDS.find(({ name }) => name === 'Plain')),
        pluginData: [{ pluginID: OPEN_PENCIL_PLUGIN_ID, key, value }]
      }
      const { bytes } = await saveAfter([dimmed('Plain')], withRecords(plain))
      const saved = parseFigBuffer(bytes.slice().buffer).nodeChanges
      expect(saved.find(({ name }) => name === 'Plain')?.pluginData).toEqual(plain.pluginData)
    })

    test('are added and removed beside a list that stays', async () => {
      const added = await saveAfter([exporting('Own', [...jpg, webp])])
      expect(added.listed('Own')).toEqual(JPEG)
      expect(added.shown('Own')).toEqual([...jpg, webp])

      const removed = await saveAfter([exporting('Own', jpg)], added.bytes)
      expect(removed.listed('Own')).toEqual(JPEG)
      expect(removed.apart('Own')).toBeUndefined()
      expect(removed.shown('Own')).toEqual(jpg)
    })

    test('stay while the others follow each change made in Figma', async () => {
      let { bytes } = await saveAfter([exporting('Lamp', [webp, ...png])])
      for (const scale of [3, 4, undefined]) {
        const exportSettings = scale ? [listed('PNG', scale)] : []
        const shown = scale ? [{ scale, format: 'png' as const }, webp] : [webp]
        const changed = inFigma(bytes, (records) =>
          records.map((record) => (record.name === 'Lamp' ? { ...record, exportSettings } : record))
        )
        expect(layerNamed(await open(changed), 'Lamp').exportSettings).toEqual(shown)
        const saved = await saveAfter([dimmed('Lamp')], changed)
        expect(saved.listed('Lamp')).toMatchObject(exportSettings)
        expect(saved.listed('Lamp')).toHaveLength(exportSettings.length)
        expect(saved.shown('Lamp')).toEqual(shown)
        bytes = saved.bytes
      }
    })

    test('are none of an instance that Figma gave the plugin data of its component', async () => {
      const { bytes } = await saveAfter([
        exporting('Lamp', [webp, ...png]),
        exporting('Plain', [webp])
      ])
      const placed = inFigma(bytes, (records) => {
        const dataOf = (name: string) => records.find((record) => record.name === name)?.pluginData
        const copy = (id: number, name: string, symbolID: typeof FIRST, pluginData: unknown) =>
          ({
            ...instance(guid(id), name, place(FIRST, `${name}~`)),
            symbolData: { symbolID },
            pluginData
          }) as NodeChange
        return [
          ...records.map((record) =>
            record.name === 'Plain' ? { ...record, type: 'SYMBOL' } : record
          ),
          copy(60, 'Placed', LAMP, dataOf('Lamp')),
          copy(61, 'Switched', TORCH, dataOf('Lamp')),
          copy(62, 'From a library', guid(99), dataOf('Lamp')),
          copy(63, 'Of a former frame', PLAIN, dataOf('Plain'))
        ]
      })
      const names = ['Placed', 'Switched', 'From a library', 'Of a former frame']
      const graph = await open(placed)
      const saved = await saveAfter(names.map(dimmed), placed)

      for (const name of names) {
        expect(layerNamed(graph, name).exportSettings).toEqual([])
        expect(saved.shown(name)).toEqual([])
      }
      expect(saved.shown('Lamp')).toEqual([...png, webp])
      expect(saved.shown('Plain')).toEqual([webp])
    })

    test('stay on an instance that Figma puts into a new component', async () => {
      const { bytes } = await saveAfter([exporting('Lamp', [webp]), exporting('Same', [webp])])
      const around = { guid: guid(61), type: 'SYMBOL', name: 'Around', ...place(FIRST, '~') }
      const wrapped = inFigma(bytes, (records) => [
        around as NodeChange,
        ...records.map((record) =>
          record.name === 'Same' ? { ...record, ...place(around.guid, '!') } : record
        )
      ])
      expect(layerNamed(await open(wrapped), 'Same').exportSettings).toEqual([webp])
      const saved = await saveAfter([dimmed('Same')], wrapped)
      expect(saved.shown('Same')).toEqual([webp])
    })
  })
})
