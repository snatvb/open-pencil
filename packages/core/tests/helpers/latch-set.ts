import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { asInstance } from './fig/variant-properties'

export const LATCH_DOT = 'latch:dot'

export function addLatchSet(graph: SceneGraph) {
  const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, {
    name: 'Latch',
    width: 240,
    height: 100,
    componentPropertyDefinitions: [
      { id: LATCH_DOT, name: 'Show dot', type: 'BOOLEAN', defaultValue: 'true' },
      { id: 'latch:state', name: 'State', type: 'VARIANT', defaultValue: 'Open' }
    ]
  })
  for (const [index, State] of ['Open', 'Shut'].entries()) {
    const variant = graph.createNode('COMPONENT', set.id, {
      name: `State=${State}`,
      x: 10 + index * 120,
      y: 10,
      width: 80,
      height: 40,
      componentPropertyValues: { State }
    })
    graph.createNode('RECTANGLE', variant.id, {
      name: `${State} dot`,
      width: 10,
      height: 10,
      componentPropertyReferences: [{ propertyId: LATCH_DOT, field: 'VISIBLE' }]
    })
  }
  return set
}

export function placeWithoutDot(
  graph: SceneGraph,
  variantId: string,
  parentId: string,
  name: string
) {
  const placed = expectDefined(graph.createInstance(variantId, parentId, { name, y: 400 }), name)
  asInstance(graph, placed.id).setProperties({ [`Show dot#${LATCH_DOT}`]: false })
  return placed
}

export function latchDocument(): SceneGraph {
  const graph = new SceneGraph()
  const shut = addLatchSet(graph).childIds[1]
  placeWithoutDot(graph, shut, graph.getPages()[0].id, 'Here')
  placeWithoutDot(graph, shut, graph.addPage('Screens').id, 'Use')
  return graph
}

export function dotSwitchedOn(graph: SceneGraph, instanceId: string) {
  const dotVisible = () => graph.getChildren(instanceId)[0].visible
  const instance = asInstance(graph, instanceId)
  const before = dotVisible()
  const booleans = Object.entries(instance.componentProperties).filter(
    ([, { type }]) => type === 'BOOLEAN'
  )
  for (const [key] of booleans) {
    instance.setProperties({ [key]: true })
  }
  return { values: booleans.map(([, { value }]) => value), before, after: dotVisible() }
}

export const WORKING_DOT = { values: [false], before: false, after: true }
