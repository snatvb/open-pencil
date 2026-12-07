import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  createVariantLookup,
  defaultVariant,
  variantDefaultValue,
  variantOptions
} from '@open-pencil/scene-graph/components'

/** A set of sizes laid out with Large first in its children but Small in the top-left corner. */
function sizes(defaultValue: string) {
  const graph = new SceneGraph()
  const definition = {
    id: 'size',
    name: 'Size',
    type: 'VARIANT' as const,
    defaultValue,
    variantOptions: ['Small', 'Large']
  }
  const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, {
    name: 'Button',
    componentPropertyDefinitions: [definition]
  })
  graph.createNode('COMPONENT', set.id, {
    name: 'Size=Large',
    x: 0,
    y: 60,
    componentPropertyValues: { Size: 'Large' }
  })
  graph.createNode('COMPONENT', set.id, {
    name: 'Size=Small',
    x: 0,
    y: 0,
    componentPropertyValues: { Size: 'Small' }
  })
  return { graph, set, definition }
}

describe('default variants', () => {
  test('are the variant in the top-left corner, whatever the order of the children', () => {
    const { graph, set } = sizes('')
    expect(defaultVariant(graph, set)?.name).toBe('Size=Small')
  })

  test('read the set as Figma does: across a row first, then down', () => {
    const at = (x: number, y: number, size = 50) => ({ x, y, width: size, height: size })
    const pick = (...places: Array<ReturnType<typeof at>>) => {
      const graph = new SceneGraph()
      const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, { name: 'Set' })
      for (const [index, place] of places.entries())
        graph.createNode('COMPONENT', set.id, { name: `v=${index}`, ...place })
      return defaultVariant(graph, set)?.name
    }
    // Rows apart: the higher one, however far right it is.
    expect(pick(at(100, 0), at(0, 100))).toBe('v=0')
    expect(pick(at(0, 60), at(30, 0))).toBe('v=1')
    // Rows overlapping, or touching, read left to right.
    expect(pick(at(10, 0), at(0, 10))).toBe('v=1')
    expect(pick(at(0, 40), at(30, 0))).toBe('v=0')
    expect(pick(at(200, 0, 100), at(0, 100, 100), at(100, 0, 100))).toBe('v=1')
    // At the same place, the first in layer order.
    expect(pick(at(0, 0), at(0, 0))).toBe('v=0')
  })

  // Figma (desktop 126) reports the default variant's value whatever default the file records,
  // and follows the variant moved to the top left.
  test('give a property the default variant’s value, whatever the document records', () => {
    const empty = sizes('')
    expect(variantDefaultValue(empty.graph, empty.set, empty.definition)).toBe('Small')
    const recorded = sizes('Large')
    expect(variantDefaultValue(recorded.graph, recorded.set, recorded.definition)).toBe('Small')
    const [large, small] = recorded.graph.getChildren(recorded.set.id)
    recorded.graph.updateNode(large.id, { y: 0 })
    recorded.graph.updateNode(small.id, { y: 60 })
    expect(variantDefaultValue(recorded.graph, recorded.set, recorded.definition)).toBe('Large')
  })

  test('keep the recorded default while the default variant has no value for the property', () => {
    const { graph, set, definition } = sizes('Large')
    const small = graph.getChildren(set.id).find((variant) => variant.name === 'Size=Small')
    graph.updateNode(small?.id ?? '', { componentPropertyValues: { Size: '' } })
    expect(variantDefaultValue(graph, set, definition)).toBe('Large')
  })
})

describe('variant options', () => {
  test('keep the recorded values first and add those the variants use', () => {
    const { graph, set } = sizes('')
    const options = variantOptions(graph, set, { name: 'Size', variantOptions: ['Medium'] })
    expect(options).toEqual(['Medium', 'Large', 'Small'])
  })
})

describe('variant lookup', () => {
  test('finds the first variant in reading order when two have the same values', () => {
    const { graph, set } = sizes('')
    graph.createNode('COMPONENT', set.id, {
      name: 'Size=Small above',
      x: 0,
      y: -30,
      componentPropertyValues: { Size: 'Small' }
    })

    expect(createVariantLookup(graph)(set, { Size: 'Small' })?.name).toBe('Size=Small above')
  })

  test('finds the default variant among those with the same values, reading a row across', () => {
    const graph = new SceneGraph()
    const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, {
      name: 'Button',
      componentPropertyDefinitions: [
        { id: 'size', name: 'Size', type: 'VARIANT', defaultValue: '', variantOptions: ['Small'] }
      ]
    })
    const place = (name: string, x: number, y: number) =>
      graph.createNode('COMPONENT', set.id, {
        name,
        x,
        y,
        width: 50,
        height: 50,
        componentPropertyValues: { Size: 'Small' }
      })
    place('Higher right', 100, 0)
    place('Lower left', 0, 10)

    expect(defaultVariant(graph, set)?.name).toBe('Lower left')
    expect(createVariantLookup(graph)(set, { Size: 'Small' })?.name).toBe('Lower left')
  })

  test('finds the default variant in a diagonal of overlapping rows', () => {
    const graph = new SceneGraph()
    const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id, {
      name: 'Button',
      componentPropertyDefinitions: [
        { id: 'size', name: 'Size', type: 'VARIANT', defaultValue: '', variantOptions: ['A', 'B'] }
      ]
    })
    const place = (name: string, size: string, x: number, y: number) =>
      graph.createNode('COMPONENT', set.id, {
        name,
        x,
        y,
        width: 50,
        height: 50,
        componentPropertyValues: { Size: size }
      })
    place('A1', 'A', 100, 0)
    place('B', 'B', 50, 40)
    place('A2', 'A', 0, 80)

    expect(defaultVariant(graph, set)?.name).toBe('A2')
    expect(createVariantLookup(graph)(set, { Size: 'A' })?.name).toBe('A2')
  })
})
