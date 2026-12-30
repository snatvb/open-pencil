import { expect, test } from 'bun:test'

import { boundRectangle, documentRecords } from '#fig-tests/helpers/bindings/locked-ratio'
import {
  INSTANCE_SCALE,
  scaledCards,
  withShaderEffectFirst
} from '#fig-tests/helpers/bindings/scaled-shadow'
import { figArchiveOf } from '#fig-tests/helpers/fig-fixtures'
import {
  layerDifferences,
  readerLayers,
  readLayersWithCrate
} from '#fig-tests/helpers/scene-graph-crate/layers'

import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/scene-graph/plugin-data'
import { guid } from '@open-pencil/test-support/fig/guid'
import { readFixtureBytes } from '@open-pencil/test-support/paths'

async function expectCrateConvertsAsReader(file: Uint8Array) {
  const { compared, differences } = layerDifferences(
    readerLayers(file),
    await readLayersWithCrate(file)
  )
  expect(differences.slice(0, 20)).toEqual([])
  expect(compared).toBeGreaterThan(0)
}

const FIXTURES = [
  'circle-text.fig',
  'gold-preview.fig',
  'slots.fig',
  'variable-override-precedence.fig'
]

test.each(FIXTURES)(
  'the scene graph crate makes the same layers of the records in %s as the reader',
  async (fixture) => {
    await expectCrateConvertsAsReader(readFixtureBytes(fixture))
  }
)

test('the scene graph crate names the effect a variable binds as the reader does, after a shader effect', async () => {
  const records = scaledCards({ factor: INSTANCE_SCALE, instanceWritesEffects: true })
  await expectCrateConvertsAsReader(
    new Uint8Array(await figArchiveOf(withShaderEffectFirst(records)))
  )
})

test('the scene graph crate centers a stroke whose alignment the scene graph has no name for', async () => {
  const rectangle = boundRectangle({ x: 40, y: 20 }, undefined, {})
  const file = await figArchiveOf([
    ...documentRecords({}),
    { ...rectangle, strokeAlign: 'OFFSET', strokePaints: [{ type: 'SOLID' }] }
  ])
  await expectCrateConvertsAsReader(new Uint8Array(file))
})

test('the scene graph crate shows the export settings of a record as the reader does', async () => {
  const png = { scale: 2, format: 'png' }
  const spelledOut = {
    suffix: '',
    contentsOnly: true,
    useAbsoluteBounds: false,
    colorProfile: 'DOCUMENT',
    svgOutlineText: true,
    svgIdAttribute: false,
    svgSimplifyStroke: true
  }
  const values: Record<string, unknown> = {
    exportSettings: [png, { scale: 9999, format: 'webp' }],
    exportsFigmaLacks: { on: 'COMPONENT', rows: [{ scale: 9999, format: 'webp' }] }
  }
  const apart = { ...values, exportsFigmaLacks: { on: 'INSTANCE', rows: [png] } }
  const rows = [
    { ...png, ...spelledOut },
    { scale: 1, format: 'svg', ...spelledOut },
    { ...png, svgOutlineText: false, size: { type: 'WIDTH', value: 40 } }
  ]
  const exporting = (id: number, keys: string[], saved = values, fields: object = {}) => ({
    ...boundRectangle({ x: 40, y: 20 }, undefined, {}),
    guid: guid(id),
    exportSettings: [
      { imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value: 2 } },
      { imageType: 'PNG', constraint: { type: 'CONTENT_WIDTH', value: 40 } },
      { imageType: 'SVG', constraint: { type: 'CONTENT_SCALE', value: 1 } }
    ],
    pluginData: keys.map((key) => ({
      pluginID: OPEN_PENCIL_PLUGIN_ID,
      key,
      value: key in saved ? JSON.stringify(saved[key]) : 'LTR'
    })),
    ...fields
  })
  const file = await figArchiveOf([
    ...documentRecords({}),
    exporting(90, ['exportSettings', 'layoutDirection']),
    exporting(91, ['layoutDirection', 'exportSettings']),
    exporting(92, ['exportSettings'], { exportSettings: rows }),
    exporting(93, ['exportSettings'], { exportSettings: [] }),
    exporting(94, ['layoutDirection', 'exportSettings'], { exportSettings: [] }),
    exporting(95, ['exportsFigmaLacks', 'layoutDirection']),
    exporting(96, ['exportsFigmaLacks', 'exportSettings']),
    exporting(97, ['exportsFigmaLacks'], values, { type: 'INSTANCE' }),
    exporting(98, ['exportsFigmaLacks'], apart, { type: 'INSTANCE', exportSettings: [] })
  ])
  await expectCrateConvertsAsReader(new Uint8Array(file))
})

test('the scene graph crate keeps the unit of an underline, on a text and on a range of it', async () => {
  const text = boundRectangle({ x: 40, y: 20 }, undefined, {})
  const lengths = (units: string) => ({
    textDecoration: 'UNDERLINE',
    textDecorationThickness: { value: 6.25, units },
    textUnderlineOffset: { value: 25, units }
  })
  for (const [own, range] of [
    ['PIXELS', 'PERCENT'],
    ['PERCENT', 'RAW'],
    ['RAW', 'PIXELS']
  ]) {
    const textData = {
      characters: 'ab',
      characterStyleIDs: [0, 1],
      styleOverrideTable: [{ styleID: 1, ...lengths(range) }]
    }
    const record = { ...text, type: 'TEXT', ...lengths(own), textData } as typeof text
    await expectCrateConvertsAsReader(
      new Uint8Array(await figArchiveOf([...documentRecords({}), record]))
    )
  }
})

test.each([
  ['code point', [0, 1, 2]],
  ['UTF-16 unit, as older OpenPencil did', [0, 1, 1, 2]]
])(
  'the scene graph crate counts the styles of a text with emoji saved for each %s as the reader',
  async (_, characterStyleIDs) => {
    const text = boundRectangle({ x: 40, y: 20 }, undefined, {})
    const textData = {
      characters: 'a\u{1F3C6}b',
      characterStyleIDs,
      styleOverrideTable: [
        { styleID: 1, fontSize: 20 },
        { styleID: 2, fontSize: 30 }
      ]
    }
    for (const link of [{}, { hyperlink: { url: 'https://example.com' } }]) {
      const record = { ...text, type: 'TEXT', textData, ...link } as typeof text
      const file = new Uint8Array(await figArchiveOf([...documentRecords({}), record]))
      await expectCrateConvertsAsReader(file)
    }
  }
)
