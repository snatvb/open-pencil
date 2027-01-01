import { beforeAll, describe, expect, test } from 'bun:test'

import { addBadge, addIcons, FANCY, PLAIN } from '#core-tests/helpers/badge-components'
import { asInstance } from '#core-tests/helpers/fig/variant-properties'

import type { Editor } from '@open-pencil/core'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { expectDefined } from '@open-pencil/test-support/assert'
import { openTestEditor } from '@open-pencil/test-support/editor'
import { layerNamed } from '@open-pencil/test-support/traversal'

beforeAll(initCodec)

type Copied = Awaited<ReturnType<Editor['prepareCopy']>>

const layersOf = (graph: SceneGraph) => structuredClone(new Map(graph.nodes))

const EDITED = 'Sun shape edited'

function badgeDocument(fancyNames?: { label: string; dot: string; icon: string }) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  addIcons(graph)
  const editor = openTestEditor({ graph })
  const [plain, fancy] = [
    addBadge(graph, 'Plain', PLAIN),
    addBadge(graph, 'Fancy', FANCY, fancyNames)
  ]
  const [shape] = graph.getChildren(layerNamed(graph, 'Fancy icon').id)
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
    const [label, dot, icon] = graph.getChildren(layerNamed(graph, name).id)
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
    editor.select(order.map((name) => layerNamed(graph, name).id))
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
    const before = layersOf(graph)
    combine('Plain', 'Fancy')
    const combined = layersOf(graph)
    editor.undoAction()
    expect(layersOf(graph)).toEqual(before)
    editor.redoAction()
    expect(layersOf(graph)).toEqual(combined)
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
      const instance = asInstance(graph, layerNamed(graph, name).id)
      for (const [on, moon] of [
        [true, 'Moon'],
        [false, 'Sun']
      ] as const) {
        instance.setProperties({
          [`Label#${label}`]: 'New',
          [`Dot#${dot}`]: on,
          [`Icon#${icon}`]: layerNamed(graph, moon).id
        })
        expect(look(name).slice(0, 3)).toEqual(['New', on, `${moon} shape`])
      }
    }
  })

  test('one that leaves the set takes its defaults, and keeps an edit made outside when it returns, as in Figma', () => {
    const { graph, page, editor, fancy, combine, look, looks, shared } = badgeDocument()
    combine('Plain', 'Fancy')
    const set = fancy.parentId ?? ''
    const left = { ...LOOKS, Fancy: PLAIN_LOOK, 'Fancy default': PLAIN_LOOK }
    const move = (parentId: string, index: number) => {
      editor.reorderChildWithUndo(fancy.id, parentId, index)
      editor.flushComponentSync()
    }
    move(page, 0)
    expect(looks()).toEqual({ ...left, 'Fancy own': ['Mine', ...PLAIN_LOOK.slice(1)] })
    const [label] = graph.getChildren(fancy.id)
    editor.updateNodeWithUndo(label.id, { text: 'Edited' })
    move(set, 1)
    expect(shared()).toEqual(PLAIN_DEFAULTS)
    expect(['Fancy', 'Fancy default', 'Fancy own'].map((name) => look(name)[0])).toEqual([
      'Edited',
      'Edited',
      'Mine'
    ])
    move(page, 0)
    expect(look('Fancy default')).toEqual(PLAIN_LOOK)
  })

  test.each([
    [
      'from this app',
      (editor: Editor, { snapshot }: Copied) =>
        editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    ],
    ['as Figma copies it', (editor: Editor, { html }: Copied) => editor.pasteFromHTML(html)]
  ])(
    'a component pasted into the set %s shares its properties and keeps its content',
    async (_from, paste) => {
      const { graph, page, editor, combine, look, shared, setOf } = badgeDocument()
      const extra = addBadge(graph, 'Extra', FANCY)
      editor.select([extra.id])
      const copied = await editor.prepareCopy()
      combine('Plain', 'Fancy')
      editor.select([setOf().id])
      const before = layersOf(graph)
      await paste(editor, copied)
      const after = layersOf(graph)
      const [pasted] = [...editor.state.selectedIds]
      expect(graph.getNode(pasted)).toMatchObject({
        type: 'COMPONENT',
        parentId: setOf().id,
        componentPropertyDefinitions: []
      })
      expect(shared()).toEqual(PLAIN_DEFAULTS)
      editor.undoAction()
      expect(layersOf(graph)).toEqual(before)
      editor.redoAction()
      expect(layersOf(graph)).toEqual(after)
      graph.createInstance(pasted, page, { name: 'Pasted use' })
      expect(look('Pasted use')).toEqual(['Fancy', true, 'Sun shape', 1])
      const label = setOf().componentPropertyDefinitions[0].id
      asInstance(graph, layerNamed(graph, 'Pasted use').id).setProperties({
        [`Label#${label}`]: 'New'
      })
      expect(look('Pasted use')[0]).toBe('New')
    }
  )

  test.each(['copied', 'cut'])(
    'a variant %s from one set and pasted into another brings the properties it lacks',
    async (taken) => {
      const { graph, page, editor, fancy, combine, look } = badgeDocument()
      combine('Plain', 'Fancy')
      const other = graph.createNode('COMPONENT_SET', page, {
        name: 'Others',
        componentPropertyDefinitions: [
          { id: 'other:label', name: 'Label', type: 'TEXT', defaultValue: 'Other' }
        ]
      })
      editor.select([fancy.id])
      const { snapshot } = await editor.prepareCopy()
      if (taken === 'cut') {
        editor.deleteSelected()
      }
      editor.flushComponentSync()
      editor.select([other.id])
      const before = layersOf(graph)
      await editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
      const [pasted] = [...editor.state.selectedIds]
      expect(graph.getNode(pasted)).toMatchObject({
        parentId: other.id,
        componentPropertyDefinitions: []
      })
      const definitions = other.componentPropertyDefinitions
      expect(definitions.map(({ name, defaultValue }) => [name, defaultValue])).toEqual([
        ['Label', 'Other'],
        ['Dot', 'false'],
        ['Icon', layerNamed(graph, 'Moon').id]
      ])
      graph.createInstance(pasted, page, { name: 'Pasted use' })
      expect(look('Pasted use')).toEqual(FANCY_LOOK)
      const [label, dot, icon] = definitions.map(({ id, name }) => `${name}#${id}`)
      const instance = asInstance(graph, layerNamed(graph, 'Pasted use').id)
      instance.setProperties({ [label]: 'New', [dot]: false, [icon]: layerNamed(graph, 'Moon').id })
      expect(look('Pasted use').slice(0, 3)).toEqual(['New', false, 'Moon shape'])
      graph.deleteNode(instance.id)
      editor.undoAction()
      expect(layersOf(graph)).toEqual(before)
    }
  )
})

test.each([
  ['combined', ['Fancy own']],
  ['combined', ['Fancy', 'Fancy own']],
  ['taken apart again by undo', ['Fancy own']],
  ['taken apart again by undo', ['Fancy', 'Fancy own']]
])(
  'an instance copied before its component is %s pastes with its value (%j)',
  async (what, copied) => {
    const { graph, editor, combine } = badgeDocument()
    if (what !== 'combined') {
      combine('Plain', 'Fancy')
    }
    editor.select(copied.map((name) => layerNamed(graph, name).id))
    const { snapshot } = await editor.prepareCopy()
    if (what === 'combined') {
      combine('Plain', 'Fancy')
    } else {
      editor.undoAction()
    }
    const before = layersOf(graph)
    await editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    const pasted = expectDefined(
      [...editor.state.selectedIds].find((id) => graph.getNode(id)?.name === 'Fancy own'),
      'pasted'
    )
    const [label] = Object.values(asInstance(graph, pasted).componentProperties)
    expect(label.value).toBe('Mine')
    editor.undoAction()
    expect(layersOf(graph)).toEqual(before)
  }
)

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
    asInstance(graph, layerNamed(graph, 'Fancy default').id).setProperties({
      [`Dot2#${id}`]: 'Two'
    })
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
    expect(layerNamed(graph, 'Extra').componentPropertyDefinitions.map(({ name }) => name)).toEqual(
      ['Dot', 'Shown', 'Icon']
    )
  })
})
