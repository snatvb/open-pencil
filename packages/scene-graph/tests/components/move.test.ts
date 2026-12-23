import { expect, test } from 'bun:test'

import { SceneGraph, type ComponentPropertyDefinition } from '@open-pencil/scene-graph'
import { moveLayers } from '@open-pencil/scene-graph/components'

const boolean = (id: string, name: string): ComponentPropertyDefinition => ({
  id,
  name,
  type: 'BOOLEAN',
  defaultValue: 'true'
})
const state: ComponentPropertyDefinition = {
  id: 'state',
  name: 'State',
  type: 'VARIANT',
  defaultValue: 'Open'
}

function document() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const setWith = (...definitions: ComponentPropertyDefinition[]) => {
    const set = graph.createNode('COMPONENT_SET', page, {
      componentPropertyDefinitions: definitions
    })
    const variants = ['Open', 'Shut'].map(
      (State) => graph.createNode('COMPONENT', set.id, { componentPropertyValues: { State } }).id
    )
    return { set: set.id, variants }
  }
  const definedBy = (id: string) =>
    graph.getNode(id)?.componentPropertyDefinitions.map((definition) => definition.id)
  return { graph, page, setWith, definedBy }
}

test('a variant leaving its set takes the properties that are not variant ones', () => {
  const { graph, page, setWith, definedBy } = document()
  const { set, variants } = setWith(boolean('dot', 'Dot'), state)
  moveLayers(graph, variants, page)
  expect(variants.map(definedBy)).toEqual([['dot'], ['dot']])
  expect(definedBy(set)).toEqual(['dot', 'state'])
})

test('a variant moved out and back leaves both as they were', () => {
  const { graph, page, setWith, definedBy } = document()
  const { set, variants } = setWith(boolean('dot', 'Dot'), state)
  moveLayers(graph, [variants[0]], page)
  moveLayers(graph, [variants[0]], set)
  expect(definedBy(variants[0])).toEqual([])
  expect(definedBy(set)).toEqual(['dot', 'state'])
})

test('a set takes the properties of the variants and components that join it', () => {
  const { graph, page, setWith, definedBy } = document()
  const { variants } = setWith(boolean('dot', 'Dot'), state)
  const other = setWith(boolean('icon', 'Icon'), state)
  const loose = graph.createNode('COMPONENT', page, {
    componentPropertyDefinitions: [boolean('own', 'Own')]
  })
  moveLayers(graph, [variants[0], loose.id], other.set)
  expect([variants[0], loose.id].map(definedBy)).toEqual([[], []])
  expect(definedBy(other.set)?.toSorted()).toEqual(['dot', 'icon', 'own', 'state'])
})

test('a move that is refused, or stays in the set, or takes other layers writes no properties', () => {
  const { graph, page, setWith } = document()
  const { set, variants } = setWith(boolean('dot', 'Dot'), state)
  const frame = graph.createNode('FRAME', page)
  const box = graph.createNode('RECTANGLE', page)
  const plain = graph.createNode('COMPONENT', page)
  const written: string[] = []
  const writeProperties = (write: () => void) => {
    written.push('properties')
    write()
  }
  moveLayers(graph, [box.id], frame.id, { writeProperties })
  moveLayers(graph, [plain.id], set, { writeProperties })
  moveLayers(graph, [variants[0]], set, { writeProperties })
  moveLayers(graph, [variants[0]], variants[0], { writeProperties })
  expect(written).toEqual([])
  expect([box, plain].map(({ id }) => graph.getNode(id)?.parentId)).toEqual([frame.id, set])
})
