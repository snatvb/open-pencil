import { describe, expect, test } from 'bun:test'

import { layerNamed, showMode, withOwnLayers } from '#core-tests/helpers/bound-variants'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { keptNode, keptNodeCount } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

function variantSet(
  editor: ReturnType<typeof createEditor>,
  name: string,
  propertyId: string,
  x: number
) {
  return editor.graph.createNode('COMPONENT_SET', editor.state.currentPageId, {
    name,
    x,
    componentPropertyDefinitions: [{ id: propertyId, name, type: 'VARIANT', defaultValue: 'a' }]
  })
}

function variant(
  editor: ReturnType<typeof createEditor>,
  setId: string,
  name: string,
  value: string,
  layers: string[]
) {
  const component = editor.graph.createNode('COMPONENT', setId, {
    name: `${name}=${value}`,
    y: value === 'a' ? 0 : 100,
    componentPropertyValues: { [name]: value }
  })
  for (const layer of layers) {
    editor.graph.createNode('RECTANGLE', component.id, { name: layer, width: 4, height: 4 })
  }
  return component
}

function cardWithNestedBadge() {
  const editor = createEditor()
  const { graph } = editor
  const inner = graph.createCollection('Inner')
  const innerAway = expectDefined(graph.createMode(inner.id, 'Away'))
  const size = graph.createVariable('Size', 'STRING', inner.id, 'a')
  size.valuesByMode[innerAway] = 'b'
  const outer = graph.createCollection('Outer')
  const outerAway = expectDefined(graph.createMode(outer.id, 'Away'))
  const kind = graph.createVariable('Kind', 'STRING', outer.id, 'a')
  kind.valuesByMode[outerAway] = 'b'

  const badges = variantSet(editor, 'Size', 'prop:size', 0)
  const withRing = variant(editor, badges.id, 'Size', 'a', ['Dot', 'Ring'])
  variant(editor, badges.id, 'Size', 'b', ['Dot'])
  const cards = variantSet(editor, 'Kind', 'prop:kind', 300)
  const withBadge = variant(editor, cards.id, 'Kind', 'a', ['Background'])
  expectDefined(
    graph.createInstance(withRing.id, withBadge.id, {
      name: 'Badge',
      variantBindings: { 'prop:size': size.id }
    })
  )
  variant(editor, cards.id, 'Kind', 'b', ['Background'])

  const frame = graph.createNode('FRAME', editor.state.currentPageId, { x: 900 })
  const card = expectDefined(
    graph.createInstance(withBadge.id, frame.id, { variantBindings: { 'prop:kind': kind.id } })
  )
  const badge = layerNamed(graph, card.id, 'Badge')
  const ring = layerNamed(graph, badge.id, 'Ring')
  editor.updateNodeWithUndo(ring.id, { opacity: 0.3 })
  const setModes = (innerMode: string, outerMode: string) =>
    editor.updateNode(frame.id, {
      variableModes: { [inner.id]: innerMode, [outer.id]: outerMode }
    })
  return {
    editor,
    graph,
    card,
    badge,
    ring,
    setModes,
    showBoth: () => setModes(inner.defaultModeId, outer.defaultModeId),
    hideRing: () => setModes(innerAway, outer.defaultModeId),
    hideBoth: () => setModes(innerAway, outerAway)
  }
}

describe('layers one step sets aside inside each other', () => {
  test('come back with their ids and overrides after undo and redo', () => {
    const scene = cardWithNestedBadge()
    scene.editor.recordEdit({ label: 'Script' }, () => {
      scene.hideRing()
      scene.hideBoth()
    })
    const keptAfter = keptNodeCount(scene.graph)

    scene.editor.undo.undo()
    expect(scene.graph.getNode(scene.ring.id)?.opacity).toBe(0.3)
    scene.editor.undo.redo()
    expect(keptNodeCount(scene.graph)).toBe(keptAfter)
    expect(keptNode(scene.graph, scene.ring.id)?.opacity).toBe(0.3)

    scene.editor.recordEdit({ label: 'Back' }, () => scene.showBoth())
    const ring = layerNamed(scene.graph, layerNamed(scene.graph, scene.card.id, 'Badge').id, 'Ring')
    expect(ring.id).toBe(scene.ring.id)
    expect(ring.opacity).toBe(0.3)
  })
})

function withFadedBadge() {
  const scene = withOwnLayers()
  const badgeId = layerNamed(scene.graph, scene.chip.id, 'Badge').id
  scene.editor.updateNodeWithUndo(badgeId, { opacity: 0.3 })
  showMode(scene.editor, scene.collection.id, scene.roomy)
  scene.editor.undo.clear()
  return { ...scene, badgeId }
}

describe('a set-aside layer moved while an agent edit waits outside', () => {
  test('is never kept and shown at once, and redo sets it aside again', async () => {
    const scene = withFadedBadge()
    await scene.editor.recordEditAsync({ label: 'Agent' }, async () => {
      showMode(scene.editor, scene.collection.id, scene.compact)
      await scene.graph.waitOutsideEdit(Promise.resolve().then(() => scene.setMode(scene.roomy)))
      scene.graph.updateNode(scene.frame.id, { opacity: 0.5 })
    })
    const keptAfter = keptNodeCount(scene.graph)

    scene.editor.undo.undo()
    scene.editor.undo.undo()
    const shown = scene.graph.getNode(scene.badgeId)
    expect(shown?.opacity ?? keptNode(scene.graph, scene.badgeId)?.opacity).toBe(0.3)
    expect(!!shown && !!keptNode(scene.graph, scene.badgeId)).toBe(false)

    scene.editor.undo.redo()
    scene.editor.undo.redo()
    expect(keptNodeCount(scene.graph)).toBe(keptAfter)
    expect(scene.graph.getNode(scene.badgeId)).toBeUndefined()
    expect(keptNode(scene.graph, scene.badgeId)?.opacity).toBe(0.3)
  })
})

describe('a set-aside layer a failed inner edit dropped and the outer edit brought back', () => {
  test('keeps its instance override through undo and redo', () => {
    const scene = withFadedBadge()
    const overridesOf = () => [
      ...expectDefined(scene.graph.getNode(scene.chip.id)).instanceOverrides.descendants.keys()
    ]
    scene.editor.recordEdit({ label: 'Script' }, () => {
      expect(() =>
        scene.editor.recordEdit({ label: 'Inner' }, () => {
          expectDefined(new FigmaAPI(scene.graph).getNodeById(scene.chip.id)).detachInstance()
          throw new Error('inner failed')
        })
      ).toThrow('inner failed')
      showMode(scene.editor, scene.collection.id, scene.compact)
    })
    const overridesAfter = overridesOf()

    scene.editor.undo.undo()
    scene.editor.undo.redo()

    expect(overridesOf()).toEqual(overridesAfter)
    expect(overridesAfter).toContain(scene.badgeId)
    expect(layerNamed(scene.graph, scene.chip.id, 'Badge').opacity).toBe(0.3)
  })
})
