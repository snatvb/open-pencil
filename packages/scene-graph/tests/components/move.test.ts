import { expect, test } from 'bun:test'

import {
  SceneGraph,
  type ComponentPropertyDefinition,
  type SceneNode
} from '@open-pencil/scene-graph'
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
  const written: string[] = []
  const writeProperties = (write: () => void) => {
    written.push('properties')
    write()
  }
  moveLayers(graph, [box.id], frame.id, { writeProperties })
  moveLayers(graph, [variants[0]], set, { writeProperties })
  moveLayers(graph, [variants[0]], variants[0], { writeProperties })
  expect(written).toEqual([])
  expect(box.parentId).toBe(frame.id)
})

const axis = (name: string, ...variantOptions: string[]): ComponentPropertyDefinition => ({
  id: `0:${name}`,
  name,
  type: 'VARIANT',
  defaultValue: variantOptions[0],
  variantOptions
})

function joined(component: Partial<SceneNode>, axes: ComponentPropertyDefinition[], from?: string) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const source = from
    ? graph.createNode('COMPONENT_SET', page, {
        name: from,
        componentPropertyDefinitions: Object.keys(component.componentPropertyValues ?? {}).map(
          (name) => axis(name)
        )
      }).id
    : page
  const set = graph.createNode('COMPONENT_SET', page, {
    name: 'Badge',
    componentPropertyDefinitions: axes
  })
  const moved = graph.createNode('COMPONENT', source, component)
  moveLayers(graph, [moved.id], set.id)
  return {
    name: moved.name,
    values: moved.componentPropertyValues,
    options: Object.fromEntries(
      set.componentPropertyDefinitions.map(({ name, variantOptions }) => [name, variantOptions])
    )
  }
}

test('a variant of another set is named by its set and values, on the properties of the set it joins', () => {
  const night = { name: 'Time=Night', componentPropertyValues: { Time: 'Night' } }
  expect(joined(night, [axis('Kind', 'Default')], 'Sign')).toEqual({
    name: 'Kind=Sign, Property 2=Night',
    values: { Kind: 'Sign', 'Property 2': 'Night' },
    options: { Kind: ['Default', 'Sign'], 'Property 2': ['Night'] }
  })
})

test('a property added for a moved variant takes a name the set does not have', () => {
  const night = { name: 'Time=Night', componentPropertyValues: { Time: 'Night' } }
  const { values } = joined(night, [axis('Property 2', 'Default')], 'Sign')
  expect(values).toEqual({ 'Property 2': 'Sign', 'Property 3': 'Night' })
})

const NIGHT_ON_TIME = { name: 'Time=Night', values: { Time: 'Night' } }

test.each<[string, Partial<SceneNode>, ComponentPropertyDefinition[], object]>([
  ['its own name', { name: 'Card' }, [axis('Kind', 'Default')], { name: 'Kind=Card' }],
  [
    'its values under the IDs a file named them by',
    { name: 'Sign/Night', componentPropertyValues: { '0:Time': 'Night' } },
    [axis('Time', 'Day')],
    NIGHT_ON_TIME
  ],
  [
    'its name before values saved earlier',
    { name: 'Time=Night', componentPropertyValues: { '0:Time': 'Day' } },
    [axis('Time', 'Day')],
    NIGHT_ON_TIME
  ],
  [
    'its name without the set it names',
    { name: 'Badge/Night' },
    [axis('Time', 'Day')],
    NIGHT_ON_TIME
  ],
  [
    'its path of names',
    { name: 'Sign/Night' },
    [axis('Kind', 'Default'), axis('Time', 'Day')],
    { values: { Kind: 'Sign', Time: 'Night' } }
  ],
  [
    'only the values it has',
    { name: 'Time=Night', componentPropertyValues: { Time: 'Night' } },
    [axis('Kind', 'Default'), axis('Time', 'Day')],
    NIGHT_ON_TIME
  ]
])('a component joining a set takes from %s', (_from, component, axes, expected) => {
  expect(joined(component, axes)).toMatchObject(expected)
})

test('a variant whose properties the other set has too keeps its values', () => {
  const night = { name: 'Time=Night', componentPropertyValues: { Time: 'Night' } }
  expect(joined(night, [axis('Kind', 'Default'), axis('Time', 'Day')], 'Sign').values).toEqual({
    Time: 'Night'
  })
})

test('a variant taken through another set comes back under the name it had', () => {
  const night = {
    name: 'Kind=Badge, Part=Night',
    componentPropertyValues: { Kind: 'Badge', Part: 'Night' }
  }
  expect(joined(night, [axis('Time', 'Day', 'Night')], 'Sign')).toEqual({
    ...NIGHT_ON_TIME,
    options: { Time: ['Day', 'Night'] }
  })
})

test.each([[[state, boolean('dot', 'Dot')]], [[boolean('dot', 'Dot'), state]]])(
  'a set keeps the order of its properties when a variant moves out and back (%#)',
  (definitions) => {
    const { graph, page, setWith } = document()
    const { set, variants } = setWith(...definitions)
    moveLayers(graph, [variants[0]], page)
    moveLayers(graph, [variants[0]], set)
    expect(graph.getNode(set)?.componentPropertyDefinitions).toEqual(definitions)
  }
)

test('a property a set takes goes after the ones of its kind, and no other moves', () => {
  const { graph, setWith } = document()
  const { set, variants } = setWith(boolean('icon', 'Icon'), state)
  graph.updateNode(set, { name: 'Sign' })
  const other = setWith(axis('Kind', 'Default'), boolean('dot', 'Dot'))
  moveLayers(graph, [variants[0]], other.set)
  const names = graph.getNode(other.set)?.componentPropertyDefinitions.map(({ name }) => name)
  expect(names).toEqual(['Kind', 'Property 2', 'Dot', 'Icon'])
})

test('a component joining a set without variant properties keeps its name', () => {
  expect(joined({ name: 'Card' }, [])).toEqual({ name: 'Card', values: {}, options: {} })
})
