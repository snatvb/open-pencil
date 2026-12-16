import { expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { computeAllLayouts } from '#core/layout'

function rowWithBarAndDot(graph: SceneGraph, grouped: boolean) {
  const page = graph.getPages()[0]
  const fig = (id: string) => ({ source: { ...page.source, format: 'fig' as const, id } })
  const row = graph.createNode('FRAME', page.id, {
    width: 64,
    height: 20,
    layoutMode: 'HORIZONTAL'
  })
  const frame = graph.createNode('FRAME', row.id, {
    width: 64,
    height: 20,
    layoutGrow: 1,
    layoutAlignSelf: 'STRETCH'
  })
  const holder = grouped
    ? graph.createNode('GROUP', frame.id, { width: 64, height: 20 }).id
    : frame.id
  const bar: SceneNode = graph.createNode('FRAME', holder, {
    width: 64,
    height: 20,
    layoutMode: 'HORIZONTAL',
    primaryAxisAlign: 'MAX',
    horizontalConstraint: 'STRETCH',
    ...fig('1:1')
  })
  const dot = graph.createNode('RECTANGLE', bar.id, {
    x: 54,
    width: 10,
    height: 10,
    derivedLayout: { x: 54, y: 0, width: 10, height: 10 },
    ...fig('1:2')
  })
  return { row, bar, dot }
}

for (const grouped of [false, true]) {
  test(`a saved auto layout frame ${grouped ? 'in a group ' : ''}lays its flow out again as layout stretches it`, () => {
    const graph = new SceneGraph()
    const { row, bar, dot } = rowWithBarAndDot(graph, grouped)
    computeAllLayouts(graph)

    graph.updateNode(row.id, { width: 100 })
    computeAllLayouts(graph)

    expect([bar.width, dot.x]).toEqual([100, 90])
  })
}
