import { describe, expect, test } from 'bun:test'

import { extractExportSettings, instanceExportSettings } from '#fig/node-change/export/settings'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { ExportSetting } from '@open-pencil/scene-graph'
import { clampExportScale } from '@open-pencil/scene-graph/export-scale'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID
} from '@open-pencil/scene-graph/plugin-data'

function withPluginValue(key: string, value: string, extra: NodeChange = {}): NodeChange {
  return { ...extra, pluginData: [{ pluginID: OPEN_PENCIL_PLUGIN_ID, key, value }] }
}

describe('export settings of a record', () => {
  test('export settings clamp scales and fall back to native settings when any entry is invalid', () => {
    const native: NodeChange = {
      exportSettings: [{ imageType: 'SVG', constraint: { type: 'CONTENT_SCALE', value: 1 } }]
    }
    expect(
      extractExportSettings(
        withPluginValue(
          OPEN_PENCIL_PLUGIN_DATA.exportSettings.key,
          JSON.stringify([{ scale: 1000, format: 'png' }])
        )
      )
    ).toEqual([{ scale: clampExportScale(1000), format: 'png' }])
    for (const value of [
      '{not json',
      JSON.stringify({ scale: 1, format: 'png' }),
      JSON.stringify([
        { scale: 2, format: 'png' },
        { scale: 1, format: 'gif' }
      ])
    ]) {
      expect(
        extractExportSettings(
          withPluginValue(OPEN_PENCIL_PLUGIN_DATA.exportSettings.key, value, native)
        )
      ).toEqual([{ scale: 1, format: 'svg' }])
    }
  })

  test('native export settings keep Figma’s options, by name or by index', () => {
    expect(
      extractExportSettings({
        exportSettings: [
          {
            imageType: 'PNG',
            suffix: '@2x',
            constraint: { type: 'CONTENT_WIDTH', value: 120 },
            contentsOnly: false,
            useAbsoluteBounds: true,
            colorProfile: 'SRGB'
          },
          {
            imageType: 2,
            constraint: { type: 0, value: 3 },
            svgOutlineText: false,
            svgIDMode: 1,
            svgForceStrokeMasks: true,
            colorProfile: 0
          },
          { imageType: 'MP4' }
        ]
      })
    ).toEqual([
      {
        scale: 1,
        format: 'png',
        suffix: '@2x',
        size: { type: 'WIDTH', value: 120 },
        contentsOnly: false,
        useAbsoluteBounds: true,
        colorProfile: 'SRGB'
      },
      {
        scale: 3,
        format: 'svg',
        svgOutlineText: false,
        svgIdAttribute: true,
        svgSimplifyStroke: false
      }
    ])
  })

  test('a native Lottie or dotLottie export setting, by name or by index, exports as such', () => {
    expect(
      extractExportSettings({
        exportSettings: [
          { imageType: 'LOTTIE' },
          { imageType: 7 },
          { imageType: 'DOTLOTTIE' },
          { imageType: 8 }
        ]
      })
    ).toEqual([
      { scale: 1, format: 'lottie' },
      { scale: 1, format: 'lottie' },
      { scale: 1, format: 'dotlottie' },
      { scale: 1, format: 'dotlottie' }
    ])
  })

  test('export settings in plugin data keep Figma’s options', () => {
    const settings: ExportSetting[] = [
      {
        scale: 1,
        format: 'jpg',
        suffix: '-small',
        size: { type: 'HEIGHT', value: 40 },
        colorProfile: 'DISPLAY_P3_V4'
      }
    ]
    expect(
      extractExportSettings(
        withPluginValue(OPEN_PENCIL_PLUGIN_DATA.exportSettings.key, JSON.stringify(settings))
      )
    ).toEqual(settings)
  })

  describe('that holds a list of Figma and one of OpenPencil', () => {
    const { exportSettings, exportsFigmaLacks, layoutDirection, textDirection } =
      OPEN_PENCIL_PLUGIN_DATA
    const png = (scale: number): ExportSetting => ({ scale, format: 'png' })
    const webp: ExportSetting = { scale: 1, format: 'webp' }
    const entry = (key: string, value: string, pluginID = OPEN_PENCIL_PLUGIN_ID) => ({
      pluginID,
      key,
      value
    })
    const listed = (scale: number) => [
      { imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value: scale } }
    ]
    const kept = (settings: ExportSetting[]) => entry(exportSettings.key, JSON.stringify(settings))
    const apart = (on: string, rows: ExportSetting[]) =>
      entry(exportsFigmaLacks.key, JSON.stringify({ on, rows }))
    const direction = entry(layoutDirection.key, 'LTR')
    const text = entry(textDirection.key, 'LTR')

    test.each<[string, ReturnType<typeof entry>[], ExportSetting[]]>([
      ['the one OpenPencil wrote last', [direction, kept([png(2)])], [png(2)]],
      [
        'the one OpenPencil wrote last, before other plugin data',
        [direction, kept([png(2)]), text],
        [png(2)]
      ],
      [
        'both once Figma saved the record, which sorts its plugin data',
        [kept([png(2)]), direction],
        [png(2), png(1)]
      ],
      ['both with nothing to sort', [kept([png(2)])], [png(2), png(1)]],
      [
        'both once Figma saved the record, whatever order other plugins have',
        [entry('b', '', 'other'), kept([png(2)]), direction, entry('a', '', 'other')],
        [png(2), png(1)]
      ],
      [
        'both with the formats Figma lacks',
        [kept([webp, png(2)]), direction],
        [webp, png(2), png(1)]
      ],
      [
        'the whole one of OpenPencil when Figma left its own as it was',
        [kept([webp, png(1)]), direction],
        [webp, png(1)]
      ]
    ])('shows %s', (_, pluginData, expected) => {
      expect(extractExportSettings({ exportSettings: listed(1), pluginData })).toEqual(expected)
    })

    test.each<[string, NodeChange, NodeChange | undefined, ExportSetting[]]>([
      ['none it copied from its component', {}, { pluginData: [kept([webp, png(2)])] }, []],
      [
        'none it copied before a save moved them to the list of its component',
        {},
        {
          exportSettings: listed(2),
          pluginData: [apart('COMPONENT', [webp])]
        },
        []
      ],
      [
        'none it copied before Figma changed the list of its component',
        {},
        { exportSettings: listed(1), pluginData: [kept([webp, png(2)]), direction] },
        []
      ],
      ['its own when they differ', {}, { exportSettings: listed(1) }, [webp, png(2)]],
      ['its own when the file lacks the component', {}, undefined, [webp, png(2)]],
      [
        'the ones set in Figma beside a copy',
        { exportSettings: listed(1) },
        { pluginData: [kept([webp, png(2)])] },
        [png(1)]
      ],
      [
        'none once they are removed in Figma beside a copy',
        { exportSettings: [] },
        { pluginData: [kept([webp, png(2)])] },
        []
      ]
    ])('gives an instance %s', (_, record, component, expected) => {
      const instance = { ...record, pluginData: [kept([webp, png(2)]), direction] }
      expect(instanceExportSettings(instance, component)).toEqual(expected)
    })

    test('gives an instance the ones an older version wrote again beside rows set on it', () => {
      const component = { pluginData: [kept([png(2)]), apart('COMPONENT', [webp]), direction] }
      const instance = { pluginData: [kept([png(2)]), apart('INSTANCE', [webp]), direction] }
      const copy = { type: 'INSTANCE', pluginData: component.pluginData }
      expect(instanceExportSettings(instance, component)).toEqual([png(2), webp])
      expect(instanceExportSettings(copy, component)).toEqual([])
    })
  })
})
