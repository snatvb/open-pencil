import { beforeAll, describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { effectiveFigmaRawNodeFields, parseFigBuffer, materializeDocument } from '@open-pencil/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type ExportSetting } from '@open-pencil/scene-graph'
import { MAX_EXPORT_SCALE } from '@open-pencil/scene-graph/export-scale'

function decodeExport(bytes: Uint8Array) {
  return parseFigBuffer(new Uint8Array(bytes).buffer)
}

function doc(): NodeChange {
  return {
    guid: { sessionID: 0, localID: 0 },
    type: 'DOCUMENT',
    name: 'Document',
    visible: true,
    opacity: 1,
    phase: 'CREATED',
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
  } as NodeChange
}

function canvas(): NodeChange {
  return {
    guid: { sessionID: 0, localID: 1 },
    parentIndex: { guid: { sessionID: 0, localID: 0 }, position: '!' },
    type: 'CANVAS',
    name: 'Page 1',
    visible: true,
    opacity: 1,
    phase: 'CREATED',
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
  } as NodeChange
}

function frame(overrides: Partial<NodeChange> = {}): NodeChange {
  return {
    guid: { sessionID: 1, localID: 10 },
    parentIndex: { guid: { sessionID: 0, localID: 1 }, position: '"' },
    type: 'FRAME',
    name: 'Export settings frame',
    visible: true,
    opacity: 1,
    phase: 'CREATED',
    size: { x: 100, y: 100 },
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    ...overrides
  } as NodeChange
}

describe('fig roundtrip export settings', () => {
  beforeAll(async () => {
    await initCodec()
  })

  test('persists per-node export settings losslessly through plugin data', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, {
      name: 'Exportable rect',
      exportSettings: [
        { scale: 2, format: 'png' },
        { scale: 3, format: 'webp' },
        { scale: 1, format: 'pptx' }
      ]
    })

    const reimported = await parseFigFile((await exportFigFile(graph)).buffer as ArrayBuffer)
    const reimportedRect = [...reimported.getAllNodes()].find((node) => node.name === rect.name)

    expect(reimportedRect?.exportSettings).toEqual(rect.exportSettings)
  })

  test.each<[string, ExportSetting[], object[], boolean]>([
    [
      'in full',
      [
        { scale: 2, format: 'png', suffix: '@2x' },
        {
          scale: 1,
          format: 'svg',
          size: { type: 'WIDTH', value: 48 },
          svgIdAttribute: true,
          svgOutlineText: false,
          svgSimplifyStroke: false
        }
      ],
      [
        { imageType: 'PNG', suffix: '@2x', constraint: { type: 'CONTENT_SCALE', value: 2 } },
        {
          imageType: 'SVG',
          constraint: { type: 'CONTENT_WIDTH', value: 48 },
          svgIDMode: 'ALWAYS',
          svgOutlineText: false,
          svgForceStrokeMasks: true
        }
      ],
      false
    ],
    [
      'beside its own when Figma has no such format',
      [
        { scale: 1, format: 'jpg' },
        { scale: 1, format: 'webp' }
      ],
      [{ imageType: 'JPEG', constraint: { type: 'CONTENT_SCALE', value: 1 } }],
      true
    ]
  ])('writes the exports Figma lists %s', async (_, exportSettings, native, hasOwn) => {
    const graph = new SceneGraph()
    graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Export', exportSettings })
    const bytes = await exportFigFile(graph)

    const record = decodeExport(bytes).nodeChanges.find(({ name }) => name === 'Export')
    expect(record?.exportSettings).toMatchObject(native)
    const keepsApart = ({ pluginData = [] }: NodeChange) =>
      pluginData.some(({ key }) => key === 'exportsFigmaLacks')
    expect(record && keepsApart(record)).toBe(hasOwn)
    const reopened = await parseFigFile(bytes.slice().buffer)
    const layer = [...reopened.getAllNodes()].find(({ name }) => name === 'Export')
    expect(layer?.exportSettings).toEqual(exportSettings)

    if (layer) {
      reopened.updateNode(layer.id, { exportSettings: [] })
    }
    const cleared = decodeExport(await exportFigFile(reopened)).nodeChanges
    const after = cleared.find(({ name }) => name === 'Export')
    expect(after?.exportSettings ?? []).toEqual([])
    expect(after && keepsApart(after)).toBe(false)
  })

  test('an instance lists its own exports, not those of its component', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const exportSettings: ExportSetting[] = [{ scale: 2, format: 'png' }]
    const main = graph.createNode('COMPONENT', page, { name: 'Main', exportSettings })
    graph.createInstance(main.id, page, { name: 'Same' })
    const own = graph.createInstance(main.id, page, { name: 'Own' })
    createEditor({ graph }).updateNodeWithUndo(own?.id ?? '', {
      exportSettings: [{ scale: 3, format: 'jpg' }]
    })
    const bytes = await exportFigFile(graph)

    const records = new Map(decodeExport(bytes).nodeChanges.map((record) => [record.name, record]))
    expect(records.get('Main')?.exportSettings).toMatchObject([{ imageType: 'PNG' }])
    expect(records.get('Same')?.exportSettings).toBeUndefined()
    expect(records.get('Own')?.exportSettings).toMatchObject([{ imageType: 'JPEG' }])
    const inOwnOverride = (name: string) => {
      const record = records.get(name)
      return (record ? symbolOverridesOf(record) : []).flatMap((entry) =>
        entry.exportSettings ? [entry.exportSettings] : []
      )
    }
    expect(inOwnOverride('Same')).toEqual([])
    expect(inOwnOverride('Own')).toMatchObject([[{ imageType: 'JPEG' }]])
    const reopened = [...(await parseFigFile(bytes.slice().buffer)).getAllNodes()]
    const settingsOf = (name: string) => reopened.find((node) => node.name === name)?.exportSettings
    expect(settingsOf('Same')).toEqual([])
    expect(settingsOf('Own')).toEqual([{ scale: 3, format: 'jpg' }])
  })

  test('maps native Figma PNG content-scale settings when plugin data is absent', () => {
    const graph = materializeDocument([
      doc(),
      canvas(),
      frame({
        exportSettings: [
          {
            imageType: 'PNG',
            constraint: { type: 'CONTENT_SCALE', value: 2 }
          },
          {
            imageType: 'GIF',
            constraint: { type: 'CONTENT_SCALE', value: 4 }
          }
        ]
      })
    ]).graph
    const importedFrame = [...graph.getAllNodes()].find(
      (node) => node.name === 'Export settings frame'
    )

    expect(importedFrame?.exportSettings).toEqual([{ scale: 2, format: 'png' }])
  })

  test('does not serialize export settings plugin data for a default node', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, { name: 'Default export settings rect' })

    const decoded = decodeExport(await exportFigFile(graph))
    const exportedRect = decoded.nodeChanges.find((nodeChange) => nodeChange.name === rect.name)

    expect(
      exportedRect?.pluginData?.some(
        (entry) => entry.pluginID === 'open-pencil' && entry.key.startsWith('export')
      ) ?? false
    ).toBe(false)
  })

  test('does not resurrect native export settings after the user clears all rows', async () => {
    // Imported node carries NATIVE export settings (no plugin override).
    const graph = materializeDocument([
      doc(),
      canvas(),
      frame({
        exportSettings: [{ imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value: 2 } }]
      })
    ]).graph
    const node = [...graph.getAllNodes()].find((n) => n.name === 'Export settings frame')
    if (!node) throw new Error('imported frame not found')
    expect(node.exportSettings).toEqual([{ scale: 2, format: 'png' }])

    // User removes every export row; the raw native settings become stale so they
    // cannot come back through the import fallback on reopen.
    graph.updateNode(node.id, { exportSettings: [] })
    expect(effectiveFigmaRawNodeFields(node).exportSettings).toBeUndefined()
    expect(node.source.fig.rawNodeFields.exportSettings).toBeDefined()

    const reimported = await parseFigFile((await exportFigFile(graph)).buffer as ArrayBuffer)
    const reNode = [...reimported.getAllNodes()].find((n) => n.name === 'Export settings frame')
    expect(reNode?.exportSettings).toEqual([])
  })

  test('clamps an out-of-range native export scale at the import boundary', () => {
    const graph = materializeDocument([
      doc(),
      canvas(),
      frame({
        exportSettings: [{ imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value: 999999 } }]
      })
    ]).graph
    const node = [...graph.getAllNodes()].find((n) => n.name === 'Export settings frame')
    expect(node?.exportSettings).toEqual([{ scale: MAX_EXPORT_SCALE, format: 'png' }])
  })
})
