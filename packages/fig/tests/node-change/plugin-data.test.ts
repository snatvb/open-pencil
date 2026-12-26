import { describe, expect, test } from 'bun:test'

import {
  extractBoundVariables,
  extractLibrarySource,
  extractTextPathBox
} from '#fig/node-change/plugin-data'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID
} from '@open-pencil/scene-graph/plugin-data'

function withPluginValue(key: string, value: string, extra: NodeChange = {}): NodeChange {
  return { ...extra, pluginData: [{ pluginID: OPEN_PENCIL_PLUGIN_ID, key, value }] }
}

describe('OpenPencil plugin data readers', () => {
  test('textPathBox requires finite numbers and a positive size', () => {
    const box = { x: 1, y: 2, width: 30, height: 40 }
    expect(
      extractTextPathBox(
        withPluginValue(OPEN_PENCIL_PLUGIN_DATA.textPathBox.key, JSON.stringify(box))
      )
    ).toEqual(box)
    for (const value of [
      '{not json',
      'null',
      JSON.stringify({ ...box, width: 0 }),
      JSON.stringify({ ...box, x: '1' })
    ]) {
      expect(
        extractTextPathBox(withPluginValue(OPEN_PENCIL_PLUGIN_DATA.textPathBox.key, value))
      ).toBeNull()
    }
  })

  test('bound variables keep string entries and drop the rest', () => {
    const value = JSON.stringify({ opacity: 'VariableID:1:2', width: 3 })
    expect(
      extractBoundVariables(withPluginValue(OPEN_PENCIL_PLUGIN_DATA.boundVariables.key, value))
    ).toEqual({
      opacity: 'VariableID:1:2'
    })
    for (const malformed of ['{not json', '["VariableID:1:2"]', '"VariableID:1:2"']) {
      expect(
        extractBoundVariables(
          withPluginValue(OPEN_PENCIL_PLUGIN_DATA.boundVariables.key, malformed)
        )
      ).toEqual({})
    }
  })

  // A text style's face and paragraph fields use FONT_STYLE and PARAGRAPH_*, which a value that
  // is not a variable clears, as it clears a layer's own fields.
  test("a text style's face and paragraph bindings clear when its record holds plain values", () => {
    const value = JSON.stringify({
      fontWeight: 'VariableID:1:2',
      paragraphSpacing: 'VariableID:1:3',
      paragraphIndent: 'VariableID:1:3'
    })
    const plain = (variableField: string, variableData: object) => ({ variableField, variableData })
    expect(
      extractBoundVariables(
        withPluginValue(OPEN_PENCIL_PLUGIN_DATA.boundVariables.key, value, {
          styleType: 'TEXT',
          parameterConsumptionMap: {
            entries: [
              plain('FONT_STYLE', { dataType: 'STRING', value: { textValue: 'Bold' } }),
              plain('PARAGRAPH_SPACING', { dataType: 'FLOAT', value: { floatValue: 4 } }),
              plain('PARAGRAPH_INDENT', { dataType: 'FLOAT', value: { floatValue: 0 } })
            ]
          }
        } as NodeChange)
      )
    ).toEqual({})
  })

  test("a text style's saved face binds by what its record names, style or weight", () => {
    const record = (savedField: string, resolvedDataType: string) =>
      withPluginValue(
        OPEN_PENCIL_PLUGIN_DATA.boundVariables.key,
        JSON.stringify({ [savedField]: 'VariableID:1:2' }),
        {
          styleType: 'TEXT',
          parameterConsumptionMap: {
            entries: [
              {
                variableField: 'FONT_STYLE',
                variableData: {
                  dataType: 'ALIAS',
                  resolvedDataType,
                  value: { alias: { guid: { sessionID: 1, localID: 3 } } }
                }
              }
            ]
          }
        } as NodeChange
      )

    expect(extractBoundVariables(record('fontWeight', 'STRING'))).toEqual({ fontStyle: '1:3' })
    expect(extractBoundVariables(record('fontStyle', 'FLOAT'))).toEqual({ fontWeight: '1:3' })
  })

  test('effect aliases bind only the properties each effect has', () => {
    const alias = (localID: number, resolvedDataType: 'COLOR' | 'FLOAT') => ({
      dataType: 'ALIAS' as const,
      resolvedDataType,
      value: { alias: { guid: { sessionID: 1, localID } } }
    })
    expect(
      extractBoundVariables({
        effects: [
          { type: 'DROP_SHADOW', colorVar: alias(2, 'COLOR'), yVar: alias(3, 'FLOAT') },
          { type: 'FOREGROUND_BLUR', colorVar: alias(2, 'COLOR'), radiusVar: alias(3, 'FLOAT') }
        ]
      })
    ).toEqual({
      'effects/0/color': '1:2',
      'effects/0/offsetY': '1:3',
      'effects/1/radius': '1:3'
    })
  })

  test('effect aliases count only the effects the scene graph models', () => {
    const radius = {
      dataType: 'ALIAS' as const,
      resolvedDataType: 'FLOAT' as const,
      value: { alias: { guid: { sessionID: 1, localID: 4 } } }
    }
    expect(
      extractBoundVariables({
        effects: [
          { type: 'REPEAT', radiusVar: radius },
          { type: 'GRAIN', radiusVar: radius }
        ]
      })
    ).toEqual({ 'effects/0/radius': '1:4' })
  })

  test('library source defaults its optional fields and rejects a malformed identity', () => {
    const identity = { libraryId: 'lib', assetKey: 'button', revisionId: 'r1' }
    expect(
      extractLibrarySource(
        withPluginValue(
          OPEN_PENCIL_PLUGIN_DATA.librarySource.key,
          JSON.stringify({ identity, readOnly: 'yes' })
        )
      )
    ).toEqual({ identity, sourceNodeId: null, readOnly: false })
    expect(
      extractLibrarySource(
        withPluginValue(
          OPEN_PENCIL_PLUGIN_DATA.librarySource.key,
          JSON.stringify({ identity, sourceNodeId: '1:2', readOnly: true })
        )
      )
    ).toEqual({ identity, sourceNodeId: '1:2', readOnly: true })
    for (const value of [
      '{not json',
      JSON.stringify({ identity: { ...identity, revisionId: 1 } })
    ]) {
      expect(
        extractLibrarySource(withPluginValue(OPEN_PENCIL_PLUGIN_DATA.librarySource.key, value))
      ).toBeNull()
    }
  })
})
