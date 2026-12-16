import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { computeAllLayouts } from '#core/layout'
import { reconcileVariableLayouts } from '#core/layout/variables'

const STRETCHED_TO_76 = { frame: [0, 0, 76, 76], cover: [0, 0, 76, 76], edge: [75, 0, 1, 76] }

type Holder = 'GROUP' | 'BOOLEAN_OPERATION'

function boxOf(node: SceneNode): number[] {
  return [node.x, node.y, node.width, node.height]
}

function filledFrame(graph: SceneGraph, holder: Holder, rowProps: Partial<SceneNode> = {}) {
  const row = graph.createNode('FRAME', graph.getPages()[0].id, {
    width: 64,
    height: 64,
    layoutMode: 'HORIZONTAL',
    ...rowProps
  })
  const frame = graph.createNode('FRAME', row.id, {
    width: 64,
    height: 64,
    layoutGrow: 1,
    layoutAlignSelf: 'STRETCH'
  })
  const group = graph.createNode(holder, frame.id, {
    width: 64,
    height: 64,
    ...(holder === 'BOOLEAN_OPERATION' ? { booleanOperation: 'SUBTRACT' as const } : {})
  })
  const cover = graph.createNode('RECTANGLE', group.id, {
    width: 64,
    height: 64,
    horizontalConstraint: 'STRETCH',
    verticalConstraint: 'STRETCH'
  })
  const edge = graph.createNode('RECTANGLE', group.id, {
    x: 63,
    width: 1,
    height: 64,
    horizontalConstraint: 'MAX',
    verticalConstraint: 'STRETCH'
  })
  computeAllLayouts(graph)
  const read = () => ({ frame: boxOf(frame), cover: boxOf(cover), edge: boxOf(edge) })
  return { row, group, read }
}

describe('layers grouped in a frame that auto layout fills follow their constraints', () => {
  test('an auto layout frame in a group carries its pinned badge as it stretches', () => {
    const graph = new SceneGraph()
    const row = graph.createNode('FRAME', graph.getPages()[0].id, {
      width: 64,
      height: 64,
      layoutMode: 'HORIZONTAL'
    })
    const frame = graph.createNode('FRAME', row.id, {
      width: 64,
      height: 64,
      layoutGrow: 1,
      layoutAlignSelf: 'STRETCH'
    })
    const group = graph.createNode('GROUP', frame.id, { width: 64, height: 20 })
    const bar = graph.createNode('FRAME', group.id, {
      width: 64,
      height: 20,
      layoutMode: 'HORIZONTAL',
      horizontalConstraint: 'STRETCH'
    })
    const badge = graph.createNode('RECTANGLE', bar.id, {
      x: 54,
      width: 10,
      height: 10,
      layoutPositioning: 'ABSOLUTE',
      horizontalConstraint: 'MAX'
    })
    computeAllLayouts(graph)

    graph.updateNode(row.id, { width: 76 })
    computeAllLayouts(graph)

    expect([boxOf(bar), boxOf(badge)]).toEqual([
      [0, 0, 76, 20],
      [66, 0, 10, 10]
    ])
  })

  test('a Hug auto layout frame in a group keeps its badge and its group fits it', () => {
    const graph = new SceneGraph()
    const row = graph.createNode('FRAME', graph.getPages()[0].id, {
      width: 64,
      height: 64,
      layoutMode: 'HORIZONTAL'
    })
    const frame = graph.createNode('FRAME', row.id, {
      width: 64,
      height: 64,
      layoutGrow: 1,
      layoutAlignSelf: 'STRETCH'
    })
    const group = graph.createNode('GROUP', frame.id, { width: 64, height: 20 })
    const bar = graph.createNode('FRAME', group.id, {
      width: 64,
      height: 20,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'HUG',
      horizontalConstraint: 'STRETCH'
    })
    graph.createNode('RECTANGLE', bar.id, { width: 64, height: 20 })
    const badge = graph.createNode('RECTANGLE', bar.id, {
      x: 54,
      width: 10,
      height: 10,
      layoutPositioning: 'ABSOLUTE',
      horizontalConstraint: 'MAX'
    })
    computeAllLayouts(graph)
    const read = () => [boxOf(group), boxOf(bar), boxOf(badge)]
    const start = read()

    for (const width of [76, 64]) {
      graph.updateNode(row.id, { width })
      computeAllLayouts(graph)
      expect(read()).toEqual(start)
    }
  })

  for (const holder of ['GROUP', 'BOOLEAN_OPERATION'] as const) {
    test(`in a ${holder} as the row is resized`, () => {
      const graph = new SceneGraph()
      const { row, group, read } = filledFrame(graph, holder)

      graph.updateNode(row.id, { width: 76, height: 76 })
      computeAllLayouts(graph)

      expect(read()).toEqual(STRETCHED_TO_76)
      expect(boxOf(group)).toEqual([0, 0, 76, 76])
    })

    test(`in a ${holder} as a mode resizes the row, and undo puts them back`, () => {
      const graph = new SceneGraph()
      const sizes = graph.createCollection('Sizes')
      const large = graph.createMode(sizes.id, 'Large') ?? ''
      const side = graph.createVariable('Side', 'FLOAT', sizes.id, 64)
      side.valuesByMode[large] = 76
      const { row, read } = filledFrame(graph, holder, {
        boundVariables: { width: side.id, height: side.id }
      })
      reconcileVariableLayouts(graph, { variables: [side.id] })
      const editor = createEditor({ graph })
      editor.runLayoutForNode(row.id)
      const start = read()

      editor.updateNodeWithUndo(row.id, { variableModes: { [sizes.id]: large } }, 'Set mode')
      expect(read()).toEqual(STRETCHED_TO_76)

      editor.undo.undo()
      expect(read()).toEqual(start)
      editor.dispose()
    })
  }
})
