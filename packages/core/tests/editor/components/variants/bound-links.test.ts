import { afterEach, describe, expect, test } from 'bun:test'

import {
  disposeCardEditors,
  firstPage,
  layerNamed,
  openEditor,
  reopen
} from '#core-tests/helpers/slot-card'

import type { Editor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  interactionTargetIds,
  resolvedInteractions,
  type Interaction
} from '@open-pencil/scene-graph/interactions'
import { expectDefined } from '@open-pencil/test-support/assert'

afterEach(disposeCardEditors)

const linkTo = (id: string, targetId: string): Interaction[] => [
  {
    id,
    trigger: { type: 'ON_CLICK' },
    actions: [{ type: 'LINK', navigation: 'SCROLL_TO', targetId, transition: null }]
  }
]

/**
 * `Badge use`, on the page or in an instance of `Panel`, shows the variant `size` picks. Each
 * variant holds `Go`, which goes to `Note` beside it, and itself goes to its own screen.
 */
function boundBadge(place: string) {
  const editor = openEditor()
  const { graph } = editor
  const page = firstPage(graph)
  const sizes = graph.createCollection('Sizes')
  const roomy = expectDefined(graph.createMode(sizes.id, 'Roomy'), 'Roomy mode')
  const size = graph.createVariable('Size', 'STRING', sizes.id, 'small')
  size.valuesByMode[roomy] = 'large'
  const set = graph.createNode('COMPONENT_SET', page, {
    name: 'Badge',
    componentPropertyDefinitions: [
      { id: '8:1', name: 'Size', type: 'VARIANT', defaultValue: 'small' }
    ]
  })
  const [small] = ['small', 'large'].map((value, index) => {
    const screen = graph.createNode('FRAME', page, { name: `Screen ${value}`, x: 500 })
    const variant = graph.createNode('COMPONENT', set.id, {
      name: `Size=${value}`,
      componentPropertyValues: { Size: value },
      interactions: linkTo(`7:${index}`, screen.id)
    })
    const note = graph.createNode('RECTANGLE', variant.id, { name: 'Note' })
    graph.createNode('RECTANGLE', variant.id, {
      name: 'Go',
      interactions: linkTo(`7:${index + 5}`, note.id)
    })
    return variant
  })
  const host = graph.createNode('FRAME', page, { name: 'Host', x: 900 })
  graph.createNode('RECTANGLE', host.id, { name: 'Far' })
  const bound = { name: 'Badge use', variantBindings: { '8:1': size.id } }
  if (place === 'nested') {
    const panel = graph.createNode('COMPONENT', page, { name: 'Panel', y: 900 })
    graph.createInstance(small.id, panel.id, bound)
    graph.createInstance(panel.id, host.id)
  } else {
    graph.createInstance(small.id, host.id, bound)
  }
  const show = async (mode: 'small' | 'large') => {
    editor.updateNodeWithUndo(host.id, {
      variableModes: mode === 'large' ? { [sizes.id]: roomy } : {}
    })
    await Promise.resolve()
  }
  return { editor, graph, show }
}

const placedBadge = (graph: SceneGraph): SceneNode =>
  layerNamed(graph, 'Badge use', layerNamed(graph, 'Host').id)

const targetOf = (graph: SceneGraph, layer: SceneNode): string =>
  interactionTargetIds(resolvedInteractions(graph, layer))[0]

function expectLinks(graph: SceneGraph, variant: 'small' | 'large'): void {
  const use = placedBadge(graph)
  expect(graph.getNode(use.componentId ?? '')?.name).toBe(`Size=${variant}`)
  expect(targetOf(graph, use)).toBe(layerNamed(graph, `Screen ${variant}`).id)
  expect(targetOf(graph, layerNamed(graph, 'Go', use.id))).toBe(
    layerNamed(graph, 'Note', use.id).id
  )
}

async function pastedHost(editor: Editor): Promise<SceneGraph> {
  editor.select([layerNamed(editor.graph, 'Host').id])
  const { snapshot } = await editor.prepareCopy()
  const target = openEditor()
  await target.pasteSnapshot(expectDefined(snapshot, 'snapshot'))
  await Promise.resolve()
  return target.graph
}

describe.each(['placed', 'nested'])('a %s instance whose variant a variable picks', (place) => {
  test('links as the variant it shows, after undo and in a saved file too', async () => {
    const { editor, graph, show } = boundBadge(place)
    expectLinks(graph, 'small')
    await show('large')
    expectLinks(graph, 'large')
    editor.undoAction()
    expectLinks(graph, 'small')
    editor.redoAction()
    expectLinks(graph, 'large')
    const opened = await reopen(graph)
    expect(opened.getNode(placedBadge(opened).componentId ?? '')?.name).toBe('Size=large')
    expectLinks(opened, 'large')
  })

  test('keeps links inside it when it is pasted without the set, or detached', async () => {
    const { editor, graph, show } = boundBadge(place)
    await show('large')
    const pasted = await pastedHost(editor)
    const use = placedBadge(pasted)
    expect(targetOf(pasted, layerNamed(pasted, 'Go', use.id))).toBe(
      layerNamed(pasted, 'Note', use.id).id
    )
    editor.select([placedBadge(graph).id])
    editor.detachInstance()
    const detached = placedBadge(graph)
    expect(detached.type).toBe('FRAME')
    expect(targetOf(graph, layerNamed(graph, 'Go', detached.id))).toBe(
      layerNamed(graph, 'Note', detached.id).id
    )
  })

  test('keeps a link the instance changed through a switch there and back', async () => {
    const { editor, graph, show } = boundBadge(place)
    const go = layerNamed(graph, 'Go', placedBadge(graph).id)
    const far = layerNamed(graph, 'Far').id
    editor.recordEdit({ label: 'Link' }, () => {
      graph.updateNode(go.id, { interactions: linkTo('7:5', far) })
      recordInstanceOverride(graph, go.id, ['interactions'])
    })
    await show('large')
    await show('small')
    const targets = (shown: SceneGraph) =>
      targetOf(shown, layerNamed(shown, 'Go', placedBadge(shown).id))
    expect(targets(graph)).toBe(far)
    const opened = await reopen(graph)
    expect(targets(opened)).toBe(layerNamed(opened, 'Far').id)
  })
})
