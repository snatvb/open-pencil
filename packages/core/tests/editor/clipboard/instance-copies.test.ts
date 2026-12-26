import { afterEach, describe, expect, test } from 'bun:test'

import {
  cardEditor,
  expectOneStep,
  fillMainSlot,
  firstPage,
  labelItem,
  layerNamed,
  layersIn,
  putUseInHost,
  reopen,
  slotOf
} from '#core-tests/helpers/slot-card'

import { createEditor, type Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { getWorldMatrix } from '@open-pencil/scene-graph/coordinate'
import { expectDefined } from '@open-pencil/test-support/assert'

let editor: Editor

afterEach(() => editor.dispose())

const SIZE = { width: 20, height: 20 }

/**
 * `Card` holds `Box` with `Inner`, a text `Words` bound to a property, and an instance `Chip in`.
 * `Shell` holds `Card in`, an instance of it. `use` puts an instance `Use` of one of them under a
 * parent, between `Below` and `Over`.
 */
function setup() {
  editor = createEditor()
  const { graph } = editor
  const page = firstPage(graph)
  const chip = graph.createNode('COMPONENT', page, { name: 'Chip', y: 1000, ...SIZE })
  graph.createNode('RECTANGLE', chip.id, { name: 'Dot', width: 5, height: 5 })
  const card = graph.createNode('COMPONENT', page, {
    name: 'Card',
    y: 1200,
    width: 200,
    height: 100,
    componentPropertyDefinitions: [
      { id: 'card:words', name: 'Words', type: 'TEXT', defaultValue: 'Hi' }
    ]
  })
  const box = graph.createNode('FRAME', card.id, { name: 'Box', x: 10, y: 20, ...SIZE })
  graph.createNode('RECTANGLE', box.id, { name: 'Inner', x: 3, y: 4, width: 5, height: 5 })
  graph.createNode('TEXT', card.id, {
    name: 'Words',
    text: 'Hi',
    x: 60,
    y: 20,
    ...SIZE,
    componentPropertyReferences: [{ propertyId: 'card:words', field: 'TEXT' }]
  })
  graph.createInstance(chip.id, card.id, { name: 'Chip in', x: 120, y: 20 })
  const shell = graph.createNode('COMPONENT', page, {
    name: 'Shell',
    y: 1400,
    width: 240,
    height: 140
  })
  graph.createInstance(card.id, shell.id, { name: 'Card in', x: 15, y: 25 })

  function use(name: 'Card' | 'Shell' = 'Card', parentId = page, props: Partial<SceneNode> = {}) {
    graph.createNode('RECTANGLE', parentId, { name: 'Below', ...SIZE })
    const component = name === 'Card' ? card : shell
    const instance = graph.createInstance(component.id, parentId, {
      name: 'Use',
      x: 300,
      y: 100,
      ...props
    })
    graph.createNode('RECTANGLE', parentId, { name: 'Over', ...SIZE })
    return expectDefined(instance, 'use')
  }

  const inUse = (name: string) => layerNamed(graph, name, layerNamed(graph, 'Use').id)
  return { graph, page, card, use, inUse }
}

const canvasMatrix = (node: SceneNode) =>
  getWorldMatrix(node, editor.graph).map((value) => Math.round(value * 1000) / 1000)

const namesIn = (parentId: string) => editor.graph.getChildren(parentId).map(({ name }) => name)

/** The names from `Below` up, which `use` puts under the instance. */
function namesAroundUse(parentId: string) {
  const names = namesIn(parentId)
  return names.slice(names.indexOf('Below'))
}

const selectedLayers = () =>
  [...editor.state.selectedIds].map((id) => expectDefined(editor.graph.getNode(id), id))

const COMMANDS: Array<[string, () => void | Promise<void>]> = [
  ['duplicate', () => editor.duplicateSelected()],
  [
    'copy and paste',
    async () => {
      const { snapshot } = await editor.prepareCopy()
      await editor.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
    }
  ]
]

describe.each(COMMANDS)('%s of a layer in the locked part of an instance', (_command, copy) => {
  test.each([
    ['a frame', 'Card', 'Box', 'FRAME'],
    ['a text', 'Card', 'Words', 'TEXT'],
    ['a nested instance', 'Card', 'Chip in', 'INSTANCE'],
    ['a frame of a nested instance', 'Shell', 'Box', 'FRAME'],
    ['a text of a nested instance', 'Shell', 'Words', 'TEXT'],
    ['an instance of a nested instance', 'Shell', 'Chip in', 'INSTANCE']
  ] as const)(
    '%s lands right above the outermost instance, where it was drawn',
    async (_case, component, name, type) => {
      const { graph, page, use, inUse } = setup()
      const instance = use(component)
      const before = layersIn(graph, instance.id)
      const source = inUse(name)
      const drawn = canvasMatrix(source)
      editor.select([source.id])

      await copy()

      expect(namesAroundUse(page)).toEqual(['Below', 'Use', name, 'Over'])
      expect(layersIn(graph, instance.id)).toEqual(before)
      const [selected, ...others] = selectedLayers()
      expect(others).toEqual([])
      expect(selected).toMatchObject({ name, type, parentId: page })
      expect(selected.componentPropertyReferences).toEqual([])
      expect(canvasMatrix(selected)).toEqual(drawn)

      const copied = layersIn(graph, selected.id)
      const opened = await reopen(graph)
      const saved = opened.getChildren(firstPage(opened))
      const at = saved.findIndex((node) => node.name === 'Use')
      expect(saved[at + 1]).toMatchObject({ name, type, x: selected.x, y: selected.y })
      expect(layersIn(opened, saved[at + 1].id)).toEqual(copied)
    }
  )

  test('is one step, which undo and redo take with the selection', async () => {
    const { page, use, inUse } = setup()
    use()
    const source = inUse('Words')
    editor.select([source.id])
    const steps = editor.undo.canUndo

    await copy()
    const [made] = editor.state.selectedIds
    editor.undoAction()
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Over'])
    expect([...editor.state.selectedIds]).toEqual([source.id])
    expect(editor.undo.canUndo).toBe(steps)
    editor.redoAction()
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Words', 'Over'])
    expect([...editor.state.selectedIds]).toEqual([made])
  })

  test('several layers stack as in the instance, whatever order they were selected in', async () => {
    const { page, use, inUse } = setup()
    use()
    editor.select(['Chip in', 'Inner', 'Words'].map((name) => inUse(name).id))
    await copy()
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Inner', 'Words', 'Chip in', 'Over'])
  })

  test('an instance in a turned frame keeps the copy in the frame, turned as it was', async () => {
    const { graph, page, use, inUse } = setup()
    const frame = graph.createNode('FRAME', page, {
      name: 'Frame',
      x: 100,
      y: 50,
      width: 400,
      height: 300,
      rotation: 30
    })
    use('Shell', frame.id, { x: 90, y: 40, rotation: 15 })
    const source = inUse('Box')
    const drawn = canvasMatrix(source)
    editor.select([source.id])
    await copy()
    expect(namesIn(frame.id)).toEqual(['Below', 'Use', 'Box', 'Over'])
    expect(canvasMatrix(selectedLayers()[0])).toEqual(drawn)
  })

  test('an instance in auto layout gets the copy next to it in the flow', async () => {
    const { graph, page, use, inUse } = setup()
    const row = graph.createNode('FRAME', page, {
      name: 'Row',
      x: 500,
      layoutMode: 'HORIZONTAL',
      itemSpacing: 10,
      primaryAxisSizing: 'HUG',
      counterAxisSizing: 'HUG'
    })
    use('Card', row.id)
    editor.select([inUse('Box').id])
    await copy()
    expect(graph.getChildren(row.id).map(({ name, x }) => [name, x])).toEqual([
      ['Below', 0],
      ['Use', 30],
      ['Box', 240],
      ['Over', 270]
    ])
  })

  test('an instance in a main component leaves the copy in the main component', async () => {
    const { graph, page, use, inUse } = setup()
    const main = graph.createNode('COMPONENT', page, {
      name: 'Main',
      y: 1600,
      width: 600,
      height: 400
    })
    use('Card', main.id)
    const shown = expectDefined(graph.createInstance(main.id, page, { x: 2000 }), 'shown')
    editor.select([inUse('Chip in').id])
    await copy()
    editor.flushComponentSync()
    expect(namesIn(main.id)).toEqual(['Below', 'Use', 'Chip in', 'Over'])
    expect(namesIn(shown.id)).toEqual(namesIn(main.id))
  })

  test('the copy of an instance keeps what the instance around it changed', async () => {
    const { graph, card, use, inUse } = setup()
    use()
    editor.updateNodeWithUndo(inUse('Dot').id, { opacity: 0.5 })
    editor.select([inUse('Chip in').id])
    await copy()
    const [chip] = selectedLayers()
    expect(graph.getMainComponent(chip.id)?.name).toBe('Chip')
    graph.syncInstances(card.id)
    expect(graph.getChildren(chip.id)[0].opacity).toBe(0.5)
    const opened = await reopen(graph)
    const saved = opened.getChildren(firstPage(opened)).find(({ name }) => name === 'Chip in')
    expect(opened.getChildren(expectDefined(saved, 'chip').id)[0].opacity).toBe(0.5)
  })

  test('a copy from a component a slot shows stays in the slot, which the file keeps', async () => {
    editor = await cardEditor()
    labelItem(editor)
    fillMainSlot(editor)
    const { graph } = editor
    editor.select([layerNamed(graph, 'Label', slotOf(graph).id).id])
    await expectOneStep(editor, copy)
    const shown = ['RECTANGLE Default', 'FRAME Wrap', 'INSTANCE Item', 'TEXT Label', 'TEXT Label']
    expect(layersIn(graph, slotOf(graph).id)).toEqual(shown)
    const opened = await reopen(graph)
    expect(layersIn(opened, slotOf(opened).id)).toEqual(shown)
  })

  test('an instance in the slot of another keeps the copy in that slot', async () => {
    editor = await cardEditor()
    const { graph } = editor
    const card = layerNamed(graph, 'Card')
    graph.createNode('RECTANGLE', card.id, { name: 'Edge', ...SIZE })
    graph.syncInstances(card.id)
    putUseInHost(editor)
    editor.select([layerNamed(graph, 'Edge', slotOf(graph, 'Host use').id).id])
    await copy()
    const names = ({ name }: SceneNode) => name
    expect(graph.getChildren(slotOf(graph, 'Host use').id).map(names)).toEqual(['Use', 'Edge'])
    const opened = await reopen(graph)
    expect(opened.getChildren(slotOf(opened, 'Host use').id).map(names)).toEqual(['Use', 'Edge'])
  })
})

describe('duplicating a selection of locked and free layers', () => {
  test('copies each beside its own', () => {
    const { graph, page, use, inUse } = setup()
    use()
    const frame = graph.createNode('FRAME', page, { name: 'Frame', x: 700, width: 50, height: 50 })
    const free = graph.createNode('RECTANGLE', frame.id, { name: 'Free', ...SIZE })
    graph.createNode('RECTANGLE', frame.id, { name: 'Last', ...SIZE })
    editor.select([free.id, inUse('Box').id])
    editor.duplicateSelected()
    expect(namesIn(frame.id)).toEqual(['Free', 'Free', 'Last'])
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Box', 'Over', 'Frame'])
  })

  test('stacks copies that share a parent above the topmost, in the originals’ order', () => {
    const { graph, page, use, inUse } = setup()
    use()
    editor.select([inUse('Box').id, layerNamed(graph, 'Below').id])
    editor.duplicateSelected()
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Below', 'Box', 'Over'])
  })
})

describe('pasting a layer of the locked part elsewhere', () => {
  async function copiedBox() {
    const card = setup()
    card.use()
    editor.select([card.inUse('Box').id])
    const { snapshot } = await editor.prepareCopy()
    return { ...card, snapshot: expectDefined(snapshot, 'snapshot') }
  }

  test('with nothing selected it still lands right above the instance', async () => {
    const { page, snapshot } = await copiedBox()
    editor.select([])
    await editor.pasteSnapshot(snapshot)
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Box', 'Over'])
  })

  test('with a frame selected it goes into the frame, and at the cursor on top', async () => {
    const { graph, page, snapshot } = await copiedBox()
    const frame = graph.createNode('FRAME', page, { name: 'Frame', x: 700, width: 50, height: 50 })
    editor.select([frame.id])
    await editor.pasteSnapshot(snapshot)
    expect(namesIn(frame.id)).toEqual(['Box'])
    editor.select([])
    await editor.pasteSnapshot(snapshot, { x: 900, y: 900 })
    expect(namesAroundUse(page)).toEqual(['Below', 'Use', 'Over', 'Frame', 'Box'])
  })
})
