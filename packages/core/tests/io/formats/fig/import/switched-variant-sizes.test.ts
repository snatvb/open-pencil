import { describe, expect, test } from 'bun:test'

import { computeAllLayouts } from '@open-pencil/core/layout'
import { materializeDocument } from '@open-pencil/fig'
import type { DerivedSymbolOverride } from '@open-pencil/fig/instance-overrides'
import { encodeVectorNetworkBlob } from '@open-pencil/fig/node-change'
import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import {
  boundBadgeRecords,
  LARGE_DOT,
  LARGE_DOT_DIGIT,
  PANEL_BADGE,
  ROOMY_PANEL,
  SMALL_DOT
} from '@open-pencil/test-support/fig/bound-variants'
import { guid } from '@open-pencil/test-support/fig/guid'

const LARGE_COUNT = guid(64)
const LARGE_HOLDER = guid(65)
const LARGE_ARROW = guid(66)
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

function laidOutWithSaved(derivedSymbolData: DerivedSymbolOverride[]) {
  const records = boundBadgeRecords().map((record) =>
    record.guid && guidToString(record.guid) === guidToString(ROOMY_PANEL)
      ? { ...record, derivedSymbolData }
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
  graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph))
  const layer = (id: GUID): SceneNode =>
    expectDefined(graph.getNode(expectDefined(sources.get(guidToString(id)))))
  const badge = expectDefined(graph.getNode(expectDefined(layer(ROOMY_PANEL).childIds[0])))
  return { graph, layer, badge }
}

function childNamed(graph: SceneGraph, parent: SceneNode, name: string): SceneNode {
  return expectDefined(graph.getChildren(parent.id).find((child) => child.name === name))
}

function arrowOf(graph: SceneGraph, badge: SceneNode): SceneNode {
  return childNamed(graph, childNamed(graph, badge, 'Holder'), 'Arrow')
}

function pathBottom(node: SceneNode): number {
  return (node.vectorNetwork?.vertices ?? []).reduce(
    (bottom, vertex) => Math.max(bottom, vertex.y),
    0
  )
}

const saved = (path: GUID[], width: number, height: number): DerivedSymbolOverride => ({
  guidPath: { guids: path },
  size: { x: width, y: height }
})

describe('layers of the variant a binding picks as a file opens', () => {
  test('lay out at the size the file saved for them, not at the size the variant saved', () => {
    const { graph, layer, badge } = laidOutWithSaved([saved([PANEL_BADGE, LARGE_COUNT], 30, 12)])

    expect(badge.componentId).toBe(layer(LARGE_DOT).id)
    expect(childNamed(graph, badge, 'Count').width).toBe(30)
  })

  test('draw the path of that variant at the size layout gives a layer that fills', () => {
    const { graph, badge } = laidOutWithSaved([])
    const arrow = arrowOf(graph, badge)

    expect([arrow.width, arrow.height, pathBottom(arrow)]).toEqual([10, 9, 9])
  })

  test('draw a path at the size the file saved for it', () => {
    const { graph, badge } = laidOutWithSaved([
      saved([PANEL_BADGE, LARGE_HOLDER], 10, 15),
      saved([PANEL_BADGE, LARGE_ARROW], 10, 15)
    ])
    const arrow = arrowOf(graph, badge)

    expect([arrow.width, arrow.height, pathBottom(arrow)]).toEqual([10, 15, 15])
  })

  test('keep the size the file saved for the lines of a text, not its box', () => {
    const { graph, badge } = laidOutWithSaved([
      {
        ...saved([PANEL_BADGE, LARGE_DOT_DIGIT], 40, 20),
        derivedTextData: { layoutSize: { x: 33, y: 24 } }
      }
    ])
    const digit = childNamed(graph, badge, 'Digit')

    expect([digit.width, digit.height, digit.derivedLayout]).toEqual([
      40,
      20,
      { width: 33, height: 24 }
    ])
  })
})
