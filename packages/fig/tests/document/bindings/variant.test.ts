import { describe, expect, test } from 'bun:test'

import {
  symbolDataOf,
  symbolOverridesOf,
  type DerivedSymbolOverride,
  type SymbolData,
  type SymbolOverride
} from '#fig/instance-overrides/types'

import { materializeDocument } from '@open-pencil/fig'
import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { reconcileVariableBindings } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'
import {
  boundBadgeRecords,
  COMPACT,
  COMPACT_PANEL,
  DENSITY,
  LARGE_DOT,
  LARGE_DOT_DIGIT,
  PANEL,
  PANEL_BADGE,
  ROOMY,
  ROOMY_PANEL,
  SMALL_DOT
} from '@open-pencil/test-support/fig/bound-variants'
import { guid } from '@open-pencil/test-support/fig/guid'

function imported() {
  const { graph, sources } = materializeDocument(boundBadgeRecords())
  const layer = (id: GUID): SceneNode =>
    expectDefined(graph.getNode(expectDefined(sources.get(guidToString(id)))))
  return { graph, layer }
}

function badgeOf(graph: SceneGraph, panel: SceneNode): SceneNode {
  return expectDefined(graph.getNode(expectDefined(panel.childIds[0])))
}

function digitOf(graph: SceneGraph, badge: SceneNode): SceneNode {
  return expectDefined(graph.getNode(expectDefined(badge.childIds[0])))
}

test('an imported instance shows the variant its string variable picks in its mode', () => {
  const { graph, layer } = imported()
  const roomy = badgeOf(graph, layer(ROOMY_PANEL))
  const compact = badgeOf(graph, layer(COMPACT_PANEL))

  expect(roomy.componentId).toBe(layer(LARGE_DOT).id)
  expect(digitOf(graph, roomy).fontSize).toBe(20)
  expect(compact.componentId).toBe(layer(SMALL_DOT).id)
  expect(digitOf(graph, compact).fontSize).toBe(12)
})

test('a component definition keeps the variant it saved', () => {
  const { graph, layer } = imported()

  expect(badgeOf(graph, layer(PANEL)).componentId).toBe(layer(SMALL_DOT).id)
})

function importedWithSavedDigit() {
  const records = boundBadgeRecords().map((record) =>
    record.guid && guidToString(record.guid) === guidToString(ROOMY_PANEL)
      ? {
          ...record,
          derivedSymbolData: [
            {
              guidPath: { guids: [PANEL_BADGE, LARGE_DOT_DIGIT] },
              size: { x: 17, y: 21 },
              transform: { m00: 1, m01: 0, m02: 2, m10: 0, m11: 1, m12: 3 }
            }
          ]
        }
      : record
  )
  const { graph, sources } = materializeDocument(records)
  const layer = (id: GUID): SceneNode =>
    expectDefined(graph.getNode(expectDefined(sources.get(guidToString(id)))))
  const digit = () => digitOf(graph, badgeOf(graph, layer(ROOMY_PANEL)))
  return { graph, layer, digit }
}

test('layers of the variant a binding picks take the geometry the file saved for them', () => {
  const { digit } = importedWithSavedDigit()

  expect([digit().width, digit().height, digit().x, digit().y]).toEqual([17, 21, 2, 3])
})

test('a variant chosen after opening shows its own geometry, not the saved one', () => {
  const { graph, layer, digit } = importedWithSavedDigit()
  const badge = badgeOf(graph, layer(ROOMY_PANEL))
  graph.swapInstanceComponent(badge.id, layer(SMALL_DOT).id)
  graph.swapInstanceComponent(badge.id, layer(LARGE_DOT).id)

  expect([digit().width, digit().height]).toEqual([10, 20])
})

const SMALL_DOT_DIGIT = guid(31)

function withPanelOverride(
  panel: GUID,
  override: SymbolOverride,
  derivedSymbolData: DerivedSymbolOverride[]
): NodeChange[] {
  return boundBadgeRecords().map((record) => {
    if (!record.guid || guidToString(record.guid) !== guidToString(panel)) {
      return record
    }
    const symbolData: SymbolData = {
      ...expectDefined(symbolDataOf(record)),
      symbolOverrides: [...symbolOverridesOf(record), override]
    }
    return { ...record, symbolData, derivedSymbolData } as NodeChange
  })
}

function importedWith(
  panel: GUID,
  override: SymbolOverride,
  derivedSymbolData: DerivedSymbolOverride[] = [],
  blobs: Uint8Array[] = []
) {
  const records = withPanelOverride(panel, override, derivedSymbolData)
  const { graph, sources } = materializeDocument(records, blobs, {
    onUnresolvedProperty: () => undefined
  })
  const layer = (id: GUID): SceneNode =>
    expectDefined(graph.getNode(expectDefined(sources.get(guidToString(id)))))
  const digit = () => digitOf(graph, badgeOf(graph, layer(panel)))
  return { graph, layer, digit }
}

const textOverride = (path: GUID[], characters: string) => ({
  guidPath: { guids: path },
  textData: { characters }
})

describe('overrides addressed into the variant a binding picks', () => {
  test('apply to the layers of that variant', () => {
    const { digit } = importedWith(ROOMY_PANEL, textOverride([PANEL_BADGE, LARGE_DOT_DIGIT], '42'))

    expect([digit().text, digit().fontSize]).toEqual(['42', 20])
  })

  test('are kept by the instance that declares them', () => {
    const { layer, digit } = importedWith(
      ROOMY_PANEL,
      textOverride([PANEL_BADGE, LARGE_DOT_DIGIT], '42')
    )

    expect(layer(ROOMY_PANEL).instanceOverrides.descendants.get(digit().id)?.get('text')).toBe('42')
  })

  test('come back when a mode switch shows that variant again', () => {
    const { graph, layer, digit } = importedWith(
      ROOMY_PANEL,
      textOverride([PANEL_BADGE, LARGE_DOT_DIGIT], '42')
    )
    const host = expectDefined(graph.getNode(expectDefined(layer(ROOMY_PANEL).parentId)))
    const density = guidToString(DENSITY)
    graph.updateNode(host.id, { variableModes: { [density]: guidToString(COMPACT) } })
    reconcileVariableBindings(graph)
    expect(digit().fontSize).toBe(12)

    graph.updateNode(host.id, { variableModes: { [density]: guidToString(ROOMY) } })
    reconcileVariableBindings(graph)
    expect([digit().text, digit().fontSize]).toEqual(['42', 20])
  })

  test('leave an instance whose binding keeps its saved variant as the file reads it', () => {
    const { digit } = importedWith(COMPACT_PANEL, textOverride([PANEL_BADGE, SMALL_DOT_DIGIT], '7'))

    expect([digit().text, digit().fontSize]).toEqual(['7', 12])
  })

  test('leave the size of a layer to the size the file derived for it', () => {
    const { digit } = importedWith(ROOMY_PANEL, {
      ...textOverride([PANEL_BADGE, LARGE_DOT_DIGIT], '42'),
      size: { x: 50, y: 50 }
    })

    expect([digit().text, digit().width, digit().height]).toEqual(['42', 10, 20])
  })

  test('give a layer the size the file derived for it over a size they claim', () => {
    const path = [PANEL_BADGE, LARGE_DOT_DIGIT]
    const { digit } = importedWith(
      ROOMY_PANEL,
      { ...textOverride(path, '42'), size: { x: 50, y: 50 } },
      [{ guidPath: { guids: path }, size: { x: 17, y: 21 } }]
    )

    expect([digit().text, digit().width, digit().height]).toEqual(['42', 17, 21])
  })

  test('give a text that sizes to its lines the box the file saved for its lines', () => {
    const path = [PANEL_BADGE, LARGE_DOT_DIGIT]
    const { digit } = importedWith(
      ROOMY_PANEL,
      { ...textOverride(path, '42'), textAutoResize: 'WIDTH_AND_HEIGHT' },
      [{ guidPath: { guids: path }, derivedTextData: { layoutSize: { x: 33, y: 24 } } }]
    )

    expect(digit().derivedLayout).toEqual({ width: 33, height: 24 })
  })

  test('size a text that sizes to its lines to the lines the file saved, with no box saved', () => {
    const path = [PANEL_BADGE, LARGE_DOT_DIGIT]
    const lines = { guidPath: { guids: path }, derivedTextData: { layoutSize: { x: 33, y: 24 } } }
    const sizedBy = (textAutoResize: SceneNode['textAutoResize']) => {
      const { digit } = importedWith(ROOMY_PANEL, { guidPath: { guids: path }, textAutoResize }, [
        lines
      ])
      return [digit().width, digit().height]
    }

    expect(sizedBy('WIDTH_AND_HEIGHT')).toEqual([33, 24])
    expect(sizedBy('HEIGHT')).toEqual([10, 24])
    expect(sizedBy('NONE')).toEqual([10, 20])
  })

  const switchedWithGlyph = (fontSize: number, blobs: Uint8Array[]) => {
    const path = [PANEL_BADGE, LARGE_DOT_DIGIT]
    const glyph = { commandsBlob: 0, position: { x: 3, y: 18 }, fontSize, advance: 0.5 }
    const { digit } = importedWith(
      ROOMY_PANEL,
      { guidPath: { guids: path }, textAutoResize: 'WIDTH_AND_HEIGHT' },
      [
        {
          guidPath: { guids: path },
          derivedTextData: {
            layoutSize: { x: 33, y: 24 },
            glyphs: [{ ...glyph, firstCharacter: 0 }]
          }
        }
      ],
      blobs
    )
    return digit()
  }

  test('keep the glyphs the file saved for those lines', () => {
    const digit = switchedWithGlyph(20, [new Uint8Array([1])])
    const glyphs = digit.derivedTextGlyphs ?? []

    expect([digit.width, digit.height]).toEqual([33, 24])
    expect(glyphs.map(({ x, y, fontSize }) => [x, y, fontSize])).toEqual([[3, 18, 20]])
  })

  test('leave out saved glyphs shaped at another size than the text', () => {
    expect(switchedWithGlyph(12, [new Uint8Array([1])]).derivedTextGlyphs).toBeNull()
  })

  test('leave out saved glyphs whose outlines the file lacks', () => {
    expect(switchedWithGlyph(20, []).derivedTextGlyphs).toBeNull()
  })

  test('size a text cut at its last line to the lines it shows', () => {
    const path = [PANEL_BADGE, LARGE_DOT_DIGIT]
    const line = (index: number, lineY?: number) => ({
      firstCharacter: index,
      endCharacter: index + 1,
      position: { x: 0, y: index * 24 + 18 },
      width: 33,
      lineHeight: 30,
      lineAscent: 18,
      ...(lineY === undefined ? {} : { lineY })
    })
    const sizedWith = (lineCount: number, placed: boolean) => {
      const { digit } = importedWith(
        ROOMY_PANEL,
        {
          guidPath: { guids: path },
          textAutoResize: 'WIDTH_AND_HEIGHT',
          maxLines: 1,
          textTruncation: 'ENDING'
        },
        [
          {
            guidPath: { guids: path },
            derivedTextData: {
              layoutSize: { x: 33, y: 24 * lineCount },
              baselines: Array.from({ length: lineCount }, (_, index) =>
                line(index, placed ? index * 24 : undefined)
              )
            }
          }
        ]
      )
      return [digit().width, digit().height]
    }

    expect(sizedWith(2, true)).toEqual([33, 24])
    expect(sizedWith(2, false)).toEqual([10, 20])
    expect(sizedWith(1, false)).toEqual([33, 24])
  })

  test('also hide a layer of that variant', () => {
    const { digit } = importedWith(ROOMY_PANEL, {
      guidPath: { guids: [PANEL_BADGE, LARGE_DOT_DIGIT] },
      visible: false
    })

    expect(digit().visible).toBe(false)
  })
})

test('an override addressed into the saved variant follows its layer into the variant picked', () => {
  const { digit } = importedWith(ROOMY_PANEL, textOverride([PANEL_BADGE, SMALL_DOT_DIGIT], '7'))

  expect([digit().text, digit().fontSize]).toEqual(['7', 20])
})
