import { afterEach, describe, expect, test } from 'bun:test'

import { addBadge, addIcons, FANCY, PLAIN } from '#core-tests/helpers/badge-components'
import { asInstance, named } from '#core-tests/helpers/fig/variant-properties'
import { disposeEditors, openEditor } from '#core-tests/helpers/open-editor'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

afterEach(disposeEditors)

const EDITED = 'Sun shape edited'

function badgeDocument(fancyNames?: { label: string; dot: string; icon: string }) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  addIcons(graph)
  const editor = openEditor({ graph })
  const [plain, fancy] = [
    addBadge(graph, 'Plain', PLAIN),
    addBadge(graph, 'Fancy', FANCY, fancyNames)
  ]
  const [shape] = graph.getChildren(named(graph, 'Fancy icon').id)
  editor.updateNodeWithUndo(shape.id, { opacity: 0.5, name: EDITED })
  for (const { id, name, componentPropertyDefinitions } of [plain, fancy]) {
    const label = componentPropertyDefinitions.at(0)
    graph.createInstance(id, page, { name: `${name} default`, y: 200 })
    const own = expectDefined(
      graph.createInstance(id, page, { name: `${name} own`, y: 300 }),
      'own'
    )
    asInstance(graph, own.id).setProperties({ [`${label?.name}#${label?.id}`]: 'Mine' })
  }
  const look = (name: string) => {
    const [label, dot, icon] = graph.getChildren(named(graph, name).id)
    const [glyph] = graph.getChildren(icon.id)
    return [label.text, dot.visible, glyph.name, glyph.opacity]
  }
  const looks = () =>
    Object.fromEntries(
      ['Plain', 'Fancy'].flatMap((name) =>
        [name, `${name} default`, `${name} own`].map((layer) => [layer, look(layer)])
      )
    )
  const setOf = () => expectDefined(graph.getNode(fancy.parentId ?? ''), 'set')
  const shared = () =>
    setOf()
      .componentPropertyDefinitions.filter(({ type }) => type !== 'VARIANT')
      .map(({ name, defaultValue }) => [name, graph.getNode(defaultValue)?.name ?? defaultValue])
  const combine = (...order: string[]) => {
    editor.select(order.map((name) => named(graph, name).id))
    editor.createComponentSetFromComponents()
    editor.flushComponentSync()
  }
  return { graph, page, editor, plain, fancy, look, looks, shared, setOf, combine }
}

const PLAIN_LOOK = ['Plain', false, 'Moon shape', 1]
const FANCY_LOOK = ['Fancy', true, EDITED, 0.5]
const LOOKS = {
  Plain: PLAIN_LOOK,
  'Plain default': PLAIN_LOOK,
  'Plain own': ['Mine', false, 'Moon shape', 1],
  Fancy: FANCY_LOOK,
  'Fancy default': FANCY_LOOK,
  'Fancy own': ['Mine', true, EDITED, 0.5]
}
const PLAIN_DEFAULTS = [
  ['Label', 'Plain'],
  ['Dot', 'false'],
  ['Icon', 'Moon']
]
const FANCY_DEFAULTS = [
  ['Label', 'Fancy'],
  ['Dot', 'true'],
  ['Icon', 'Sun']
]

describe('components with the same properties and other content', () => {
  test.each([
    ['Plain first', ['Plain', 'Fancy']],
    ['Fancy first', ['Fancy', 'Plain']]
  ])(
    'combined, selecting %s, have each property once with the lowest one’s default and keep their content',
    (_order, order) => {
      const { combine, looks, shared, plain, fancy } = badgeDocument()
      combine(...order)
      expect(shared()).toEqual(PLAIN_DEFAULTS)
      expect(looks()).toEqual(LOOKS)
      expect([plain, fancy].map((node) => node.componentPropertyDefinitions)).toEqual([[], []])
    }
  )

  test('combined with the other one lowest, take its defaults', () => {
    const { editor, page, fancy, combine, looks, shared } = badgeDocument()
    editor.reorderChildWithUndo(fancy.id, page, 0)
    combine('Plain', 'Fancy')
    expect(shared()).toEqual(FANCY_DEFAULTS)
    expect(looks()).toEqual(LOOKS)
  })

  test('undo and redo of the combine restore every layer', () => {
    const { graph, editor, combine } = badgeDocument()
    const layers = () => structuredClone(new Map(graph.nodes))
    const before = layers()
    combine('Plain', 'Fancy')
    const combined = layers()
    editor.undoAction()
    expect(layers()).toEqual(before)
    editor.redoAction()
    expect(layers()).toEqual(combined)
  })

  test('a component that joins a set keeps its content, and the set its defaults', () => {
    const { graph, page, editor, plain, fancy, looks, shared } = badgeDocument()
    const set = graph.createNode('COMPONENT_SET', page, { name: 'Badges' })
    editor.reorderChildWithUndo(plain.id, set.id, 0)
    editor.reorderChildWithUndo(fancy.id, set.id, 0)
    editor.flushComponentSync()
    expect(shared()).toEqual(PLAIN_DEFAULTS)
    expect(looks()).toEqual(LOOKS)
    editor.undoAction()
    editor.flushComponentSync()
    expect(fancy.componentPropertyDefinitions).toHaveLength(3)
    expect(looks()).toEqual(LOOKS)
  })

  test.each([
    ['Label', 'Fresh', 0, 'Fresh'],
    ['Dot', 'true', 1, true],
    ['Icon', 'Star', 2, 'Star shape']
  ])(
    'a new default of %s reaches the mains and the instances without a value',
    (name, to, index, shown) => {
      const { graph, page, editor, combine, setOf, looks } = badgeDocument()
      const star = graph.createNode('COMPONENT', page, { name: 'Star' })
      graph.createNode('RECTANGLE', star.id, { name: 'Star shape' })
      combine('Plain', 'Fancy')
      const before = looks()
      const property = expectDefined(
        setOf().componentPropertyDefinitions.find((definition) => definition.name === name),
        name
      )
      const value = name === 'Icon' ? star.id : to
      expect(editor.setComponentPropertyDefault(setOf().id, property.id, value)).toBe(true)
      editor.flushComponentSync()
      const after = looks()
      for (const layer of ['Plain', 'Plain default', 'Fancy', 'Fancy default']) {
        expect({ layer, shown: after[layer][index] }).toEqual({ layer, shown })
      }
      const ownLabels = ['Plain own', 'Fancy own'].map((layer) => after[layer][0])
      expect(ownLabels).toEqual(['Mine', 'Mine'])
      editor.undoAction()
      editor.flushComponentSync()
      expect(looks()).toEqual(before)
    }
  )

  test('each property switches an instance of either variant', () => {
    const { graph, combine, look, setOf } = badgeDocument()
    combine('Plain', 'Fancy')
    const [label, dot, icon] = setOf().componentPropertyDefinitions.map(({ id }) => id)
    for (const name of ['Plain default', 'Fancy default', 'Plain own', 'Fancy own']) {
      const instance = asInstance(graph, named(graph, name).id)
      for (const [on, moon] of [
        [true, 'Moon'],
        [false, 'Sun']
      ] as const) {
        instance.setProperties({
          [`Label#${label}`]: 'New',
          [`Dot#${dot}`]: on,
          [`Icon#${icon}`]: named(graph, moon).id
        })
        expect(look(name).slice(0, 3)).toEqual(['New', on, `${moon} shape`])
      }
    }
  })

  test('one that leaves the set keeps its content as its own defaults', () => {
    const { page, editor, fancy, graph, combine, looks, shared } = badgeDocument()
    combine('Plain', 'Fancy')
    const set = fancy.parentId ?? ''
    editor.reorderChildWithUndo(fancy.id, page, 0)
    editor.flushComponentSync()
    expect(looks()).toEqual(LOOKS)
    expect(
      fancy.componentPropertyDefinitions.map(({ name, defaultValue }) => [
        name,
        graph.getNode(defaultValue)?.name ?? defaultValue
      ])
    ).toEqual(FANCY_DEFAULTS)
    editor.reorderChildWithUndo(fancy.id, set, 1)
    editor.flushComponentSync()
    expect(shared()).toEqual(PLAIN_DEFAULTS)
    expect(looks()).toEqual(LOOKS)
  })
})

describe('components with nearly the same properties', () => {
  test('names that differ in case are two properties', () => {
    const { combine, shared, looks } = badgeDocument({ label: 'label', dot: 'Dot', icon: 'Icon' })
    combine('Plain', 'Fancy')
    expect(shared()).toEqual([...PLAIN_DEFAULTS, ['label', 'Fancy']])
    expect(looks()).toEqual(LOOKS)
  })

  test('one name with two types gives the second a number, and each drives its own layer', () => {
    const { graph, combine, shared, looks, look, setOf } = badgeDocument({
      label: 'Dot',
      dot: 'Shown',
      icon: 'Icon'
    })
    combine('Plain', 'Fancy')
    expect(shared()).toEqual([...PLAIN_DEFAULTS, ['Dot2', 'Fancy'], ['Shown', 'true']])
    expect(looks()).toEqual(LOOKS)
    const { id } = setOf().componentPropertyDefinitions[3]
    asInstance(graph, named(graph, 'Fancy default').id).setProperties({ [`Dot2#${id}`]: 'Two' })
    expect(look('Fancy default')).toEqual(['Two', ...FANCY_LOOK.slice(1)])
  })

  test('two components with the same second type share the numbered property', () => {
    const { graph, combine, shared, editor } = badgeDocument({
      label: 'Dot',
      dot: 'Shown',
      icon: 'Icon'
    })
    addBadge(graph, 'Extra', FANCY, { label: 'Dot', dot: 'Shown', icon: 'Icon' })
    combine('Plain', 'Fancy', 'Extra')
    expect(shared()).toEqual([...PLAIN_DEFAULTS, ['Dot2', 'Fancy'], ['Shown', 'true']])
    editor.undoAction()
    expect(named(graph, 'Extra').componentPropertyDefinitions.map(({ name }) => name)).toEqual([
      'Dot',
      'Shown',
      'Icon'
    ])
  })
})
