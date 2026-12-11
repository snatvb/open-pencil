import { describe, expect, test } from 'bun:test'

import {
  symbolDataOf,
  symbolOverridesOf,
  type DerivedSymbolOverride,
  type SymbolData,
  type SymbolOverride
} from '#fig/instance-overrides/types'
import { encodeVectorNetworkBlob } from '#fig/node-change/vector/network'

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
  derivedSymbolData: DerivedSymbolOverride[] = []
) {
  const records = withPanelOverride(panel, override, derivedSymbolData)
  const { graph, sources } = materializeDocument(records, [], {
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

const LARGE_COUNT = guid(64)
const SMALL_ARROW_BLOB = 0
const LARGE_ARROW_BLOB = 1

function arrowBlob(height: number): Uint8Array {
  return encodeVectorNetworkBlob({
    vertices: [
      { x: 0, y: height },
      { x: 5, y: 0 },
      { x: 10, y: height }
    ],
    segments: [
      { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 1, end: 2, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
      { start: 2, end: 0, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
    ],
    regions: []
  })
}

function variantLayers(
  variant: GUID,
  firstId: number,
  countWidth: number,
  arrowHeight: number,
  arrowBlob: number
): NodeChange[] {
  const holder = guid(firstId + 1)
  return [
    {
      guid: guid(firstId),
      type: 'FRAME',
      name: 'Count',
      parentIndex: { guid: variant, position: '"' },
      size: { x: countWidth, y: 12 },
      stackMode: 'HORIZONTAL',
      fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }]
    },
    {
      guid: holder,
      type: 'FRAME',
      name: 'Holder',
      parentIndex: { guid: variant, position: '#' },
      size: { x: 10, y: arrowHeight },
      stackMode: 'VERTICAL',
      stackPrimarySizing: 'FIXED',
      stackCounterSizing: 'FIXED'
    },
    {
      guid: guid(firstId + 2),
      type: 'VECTOR',
      name: 'Arrow',
      parentIndex: { guid: holder, position: '!' },
      size: { x: 10, y: arrowHeight },
      stackChildPrimaryGrow: 1,
      vectorData: { vectorNetworkBlob: arrowBlob, normalizedSize: { x: 10, y: arrowHeight } }
    }
  ] as NodeChange[]
}

function importedWithSavedCount(countWidth: number) {
  const records = boundBadgeRecords().map((record) =>
    record.guid && guidToString(record.guid) === guidToString(ROOMY_PANEL)
      ? {
          ...record,
          derivedSymbolData: [
            { guidPath: { guids: [PANEL_BADGE, LARGE_COUNT] }, size: { x: countWidth, y: 12 } }
          ]
        }
      : record
  )
  const { graph, sources } = materializeDocument(
    [
      ...records,
      ...variantLayers(SMALL_DOT, 60, 14, 5, SMALL_ARROW_BLOB),
      ...variantLayers(LARGE_DOT, 64, 20, 9, LARGE_ARROW_BLOB)
    ],
    [arrowBlob(5), arrowBlob(9)]
  )
  const layer = (id: GUID): SceneNode =>
    expectDefined(graph.getNode(expectDefined(sources.get(guidToString(id)))))
  const badge = expectDefined(graph.getNode(expectDefined(layer(ROOMY_PANEL).childIds[0])))
  return { graph, layer, badge }
}

function childNamed(graph: SceneGraph, parent: SceneNode, name: string): SceneNode {
  return expectDefined(graph.getChildren(parent.id).find((child) => child.name === name))
}

describe('layers of the variant a binding picks at load', () => {
  test('lay out at the size the file saved for them, not at the size the variant saved', () => {
    const { graph, layer, badge } = importedWithSavedCount(30)
    const count = childNamed(graph, badge, 'Count')

    expect(badge.componentId).toBe(layer(LARGE_DOT).id)
    expect([count.width, count.derivedLayout?.width]).toEqual([30, 30])
  })

  test('draw the path of that variant at the size layout gives them', () => {
    const { graph, badge } = importedWithSavedCount(30)
    const arrow = childNamed(graph, childNamed(graph, badge, 'Holder'), 'Arrow')
    const lowest = (arrow.vectorNetwork?.vertices ?? []).reduce(
      (deepest, vertex) => Math.max(deepest, vertex.y),
      0
    )

    expect([arrow.width, arrow.height, lowest]).toEqual([10, 9, 9])
  })
})
