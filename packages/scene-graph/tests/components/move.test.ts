import { expect, test } from 'bun:test'

import {
  SceneGraph,
  type ComponentPropertyDefinition,
  type SceneNode
} from '@open-pencil/scene-graph'
import { emptyBehaviour, readBehaviour, withBehaviour } from '@open-pencil/scene-graph/behaviours'
import {
  applyComponentPropertyValue,
  formerPropertyIds as formerIdsOf,
  moveLayers,
  recordAssignmentOverride
} from '@open-pencil/scene-graph/components'
import { getLayerOverride } from '@open-pencil/scene-graph/instances'
import { assignmentOverrideField } from '@open-pencil/scene-graph/instances/overrides'
import { expectDefined } from '@open-pencil/test-support/assert'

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
  const names = graph.getNode(other.set)?.componentPropertyDefinitions.map(({ name }) => name)
  expect(names?.toSorted()).toEqual(['Dot', 'Icon', 'Own', 'State'])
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

const definition = (
  id: string,
  name: string,
  type: ComponentPropertyDefinition['type'],
  defaultValue: string
): ComponentPropertyDefinition => ({ id, name, type, defaultValue })

function lightDocument() {
  const { graph, page, setWith, definedBy } = document()
  const light = graph.createNode('COMPONENT', page, {
    componentPropertyDefinitions: [
      definition('light:dot', 'Dot', 'BOOLEAN', 'true'),
      definition('light:label', 'Label', 'TEXT', 'Light')
    ]
  })
  graph.createNode('TEXT', light.id, {
    text: 'Light',
    componentPropertyReferences: [
      { propertyId: 'light:dot', field: 'VISIBLE' },
      { propertyId: 'light:label', field: 'TEXT' }
    ]
  })
  const placed = expectDefined(graph.createInstance(light.id, page), 'instance')
  const card = graph.createNode('COMPONENT', page)
  graph.createInstance(light.id, card.id)
  const nested = expectDefined(graph.createInstance(card.id, page), 'card').childIds[0]
  const label = definition('light:label', 'Label', 'TEXT', 'Light')
  for (const id of [placed.id, nested]) {
    applyComponentPropertyValue(graph, id, label, 'Lit')
    recordAssignmentOverride(graph, id, label.id)
  }
  const shown = (id: string) => {
    const [text] = graph.getChildren(id)
    return {
      assigned: graph.getNode(id)?.componentPropertyAssignments,
      bound: text.componentPropertyReferences.map(({ propertyId }) => propertyId),
      text: text.text
    }
  }
  return { graph, setWith, definedBy, light, placed, nested, shown }
}

test('a joining component’s property becomes the set’s of the same name and type', () => {
  const { graph, setWith, definedBy, light, placed, nested, shown } = lightDocument()
  const own = definition('set:label', 'Label', 'TEXT', 'Set')
  const { set } = setWith(own, state)
  moveLayers(graph, [light.id], set)
  const [, dot] = definedBy(set) ?? []
  expect(definedBy(set)).toEqual(['set:label', dot, 'state'])
  expect(dot).not.toBe('light:dot')
  expect(graph.getNode(set)?.componentPropertyDefinitions[0]).toEqual(own)
  expect(shown(light.id)).toMatchObject({ bound: [dot, 'set:label'], text: 'Light' })
  for (const id of [placed.id, nested]) {
    expect(shown(id)).toEqual({
      assigned: { 'set:label': 'Lit' },
      bound: [dot, 'set:label'],
      text: 'Lit'
    })
  }
  const recorded = (propertyId: string) =>
    getLayerOverride(
      graph,
      expectDefined(graph.getNode(nested), 'nested'),
      assignmentOverrideField(propertyId)
    )
  expect(['light:label', 'set:label'].map(recorded)).toEqual([undefined, 'Lit'])
  graph.syncInstances(light.id)
  expect(shown(placed.id).text).toBe('Lit')
})

test('a joining component’s property is numbered beside the set’s of the same name and another type', () => {
  const { graph, setWith, definedBy, light, shown } = lightDocument()
  const { set } = setWith(boolean('set:label', 'Label'), state)
  moveLayers(graph, [light.id], set)
  const names = graph.getNode(set)?.componentPropertyDefinitions.map(({ name }) => name)
  expect(names).toEqual(['Label', 'Dot', 'Label2', 'State'])
  expect(shown(light.id)).toMatchObject({ bound: definedBy(set)?.slice(1, 3), text: 'Light' })
})

test('the second of two properties of one name in a component gets a name of its own', () => {
  const { graph, page, setWith } = document()
  const { set } = setWith(boolean('dot', 'Dot'), state)
  const twice = graph.createNode('COMPONENT', page, {
    componentPropertyDefinitions: [boolean('first', 'Dot'), boolean('second', 'Dot')]
  })
  moveLayers(graph, [twice.id], set)
  const names = graph.getNode(set)?.componentPropertyDefinitions.map(({ name }) => name)
  expect(names).toEqual(['Dot', 'Dot2', 'State'])
})

test('a joining component’s behaviour binds the property the set has', () => {
  const { graph, setWith, light } = lightDocument()
  const { set } = setWith(definition('set:label', 'Label', 'TEXT', 'Set'), state)
  const behaviour = {
    ...emptyBehaviour('button'),
    texts: { label: { propertyId: 'light:label' } }
  }
  graph.updateNode(light.id, { pluginData: withBehaviour(light, behaviour) })
  moveLayers(graph, [light.id], set)
  expect(readBehaviour(expectDefined(graph.getNode(light.id), 'light'))?.texts).toEqual({
    label: { propertyId: 'set:label' }
  })
})

test('a numbered name skips one the joining component has', () => {
  const { graph, page, setWith } = document()
  const { set } = setWith(boolean('dot', 'Dot'), state)
  const joining = graph.createNode('COMPONENT', page, {
    componentPropertyDefinitions: [
      definition('text', 'Dot', 'TEXT', ''),
      definition('second', 'Dot2', 'TEXT', '')
    ]
  })
  moveLayers(graph, [joining.id], set)
  expect(graph.getNode(set)?.componentPropertyDefinitions.map(({ name }) => name)).toEqual([
    'Dot',
    'Dot3',
    'Dot2',
    'State'
  ])
})

test('a component joining later shares the numbered property of its type', () => {
  const { graph, page, setWith, definedBy } = document()
  const { set } = setWith(boolean('dot', 'Dot'), state)
  const texts = ['first', 'second'].map((id) => {
    const joining = graph.createNode('COMPONENT', page, {
      componentPropertyDefinitions: [definition(id, 'Dot', 'TEXT', id)]
    })
    graph.createNode('TEXT', joining.id, {
      text: id,
      componentPropertyReferences: [{ propertyId: id, field: 'TEXT' }]
    })
    moveLayers(graph, [joining.id], set)
    return graph.getChildren(joining.id)[0]
  })
  const names = graph.getNode(set)?.componentPropertyDefinitions.map(({ name }) => name)
  expect(names).toEqual(['Dot', 'Dot2', 'State'])
  const numbered = definedBy(set)?.[1]
  expect(texts.every((text) => text.componentPropertyReferences[0].propertyId === numbered)).toBe(
    true
  )
  expect(texts.map(({ text }) => text)).toEqual(['first', 'second'])
})

test.each([
  ['no list of former ids', { keptBy: 'moved' }],
  ['a list of former ids that is no text', { keptBy: 'moved', currentByFormer: { dot: 7 } }],
  ['text', 'dot']
])('former property ids a peer sent as %s are left unread', (_what, formerPropertyIds) => {
  const { graph, page } = document()
  const moved = graph.createNode('COMPONENT', page)
  const sent =
    typeof formerPropertyIds === 'string'
      ? formerPropertyIds
      : { ...formerPropertyIds, keptBy: moved.id }
  moved.source.fig.rawNodeFields = { formerPropertyIds: sent }
  expect(formerIdsOf(moved)).toEqual(new Map())
})
