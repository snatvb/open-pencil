import { beforeAll, describe, expect, test } from 'bun:test'

import {
  hiddenLayers,
  opened,
  savedBytes,
  savedWhole,
  sceneOf,
  type HiddenLayers,
  type Scale
} from '#core-tests/helpers/hidden-variants'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { claimSlotContent, slotPropertyId, slotScope } from '@open-pencil/scene-graph/slots'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(() => initCodec())

const SCALES: readonly Scale[] = ['loose', 'wide', 'tight']

function editEveryVariant(scene: HiddenLayers): void {
  scene.show('loose')
  scene.change('Badge', { opacity: 0.5 })
  scene.show('wide')
  scene.change('Caption', { text: 'Typed' })
  scene.swap('Mark', 'Moon')
  scene.show('tight')
  scene.change('Badge', { opacity: 0.25 })
}

const EDITED: ReturnType<typeof shownInEveryMode> = [
  { scale: 'loose', badge: 0.5, caption: 'Default', mark: 'Star' },
  { scale: 'wide', badge: 1, caption: 'Typed', mark: 'Moon' },
  { scale: 'tight', badge: 0.25, caption: 'Default', mark: 'Star' }
]

function shownInEveryMode(scene: HiddenLayers) {
  return SCALES.map((scale) => {
    scene.show(scale)
    return {
      scale: scene.shownScale(),
      badge: scene.layer('Badge').opacity,
      caption: scene.layer('Caption').text,
      mark: scene.graph.getNode(scene.layer('Mark').componentId ?? '')?.name
    }
  })
}

type Save = (scene: HiddenLayers) => Promise<Uint8Array>

const saves: Array<[string, Save]> = [
  ['saves', savedBytes],
  ['full saves', savedWhole]
]
const cases = [0, 1].flatMap((depth) => saves.map(([name, save]) => [depth, name, save] as const))

async function expectThroughSaves(scene: HiddenLayers, save: Save, within: string) {
  expect(shownInEveryMode(scene)).toEqual(EDITED)
  let current = scene
  for (let count = 0; count < 3; count++) {
    current = await opened(await save(current), within)
    expect(shownInEveryMode(current)).toEqual(EDITED)
  }
}

function slotUnder(graph: SceneGraph, root: SceneNode): SceneNode {
  const layers = graph.flattenTree(root.id).map(({ node }) => node)
  return expectDefined(layers.find((node) => slotPropertyId(node) !== undefined))
}

function slotComponent({ graph, editor }: HiddenLayers, name: string): SceneNode {
  const property = `${name}:body`
  const component = graph.createNode('COMPONENT', editor.state.currentPageId, {
    name,
    x: 8000,
    width: 400,
    height: 400,
    componentPropertyDefinitions: [{ id: property, name: 'Body', type: 'SLOT', defaultValue: '' }]
  })
  graph.createNode('FRAME', component.id, {
    name: `${name} body`,
    width: 380,
    height: 380,
    componentPropertyReferences: [{ propertyId: property, field: 'SLOT_CONTENT' }]
  })
  return component
}

function place({ graph, editor }: HiddenLayers, component: SceneNode, name: string): SceneNode {
  return expectDefined(
    graph.createInstance(component.id, editor.state.currentPageId, { name, x: 9000 })
  )
}

function hostInComponent({ graph, editor, named }: HiddenLayers): SceneNode {
  const item = graph.createNode('COMPONENT', editor.state.currentPageId, {
    name: 'Item',
    x: 6000,
    width: 350,
    height: 350
  })
  graph.reparentNode(named('Host').id, item.id)
  return item
}

function componentInMainSlot(depth: number): HiddenLayers {
  const scene = hiddenLayers(depth)
  const panel = slotComponent(scene, 'Panel')
  scene.graph.reparentNode(hostInComponent(scene).id, slotUnder(scene.graph, panel).id)
  place(scene, panel, 'Use')
  return sceneOf(scene.editor, 'Use')
}

function claimSlotOf({ graph, named }: HiddenLayers, name: string): void {
  const scope = slotScope(graph, slotUnder(graph, named(name)).id)
  if (scope.kind !== 'slot') {
    throw new Error('Expected a slot')
  }
  claimSlotContent(graph, scope)
}

const mainNameOf = ({ graph }: HiddenLayers, layer: SceneNode) =>
  graph.getNode(layer.componentId ?? '')?.name

describe.each(cases)(
  'an instance %d deep in a slot, edited in every variant, over three %s',
  (depth, _, save) => {
    test('keeps the edits in the content the slot owns', async () => {
      const scene = hiddenLayers(depth)
      const use = place(scene, slotComponent(scene, 'Panel'), 'Use')
      scene.editor.reparentNodes([scene.named('Host').id], slotUnder(scene.graph, use).id)
      const inSlot = sceneOf(scene.editor, 'Use')
      editEveryVariant(inSlot)
      await expectThroughSaves(inSlot, save, 'Use')
    })

    test('keeps the edits when the shown component around it becomes an instance', async () => {
      const scene = componentInMainSlot(depth)
      editEveryVariant(scene)
      expect(shownInEveryMode(scene)).toEqual(EDITED)
      claimSlotOf(scene, 'Use')
      expect(scene.named('Item').type).toBe('INSTANCE')
      await expectThroughSaves(scene, save, 'Use')
    })

    test('keeps the edits when the instance around it is detached inside another slot', async () => {
      const scene = componentInMainSlot(depth)
      const outer = place(scene, slotComponent(scene, 'Shell'), 'Outer use')
      scene.editor.reparentNodes([scene.named('Use').id], slotUnder(scene.graph, outer).id)
      const inside = sceneOf(scene.editor, 'Outer use')
      editEveryVariant(inside)
      inside.editor.select([inside.named('Use').id])
      inside.editor.detachInstance()
      expect(inside.named('Use').type).toBe('FRAME')
      expect(inside.named('Item').type).toBe('INSTANCE')
      await expectThroughSaves(inside, save, 'Outer use')
    })

    test('keeps the edits when pasted into the slot beside a component of the document', async () => {
      const scene = hiddenLayers(depth)
      const { editor, graph } = scene
      const use = place(scene, slotComponent(scene, 'Panel'), 'Use')
      editEveryVariant(scene)
      const wrap = graph.createNode('FRAME', editor.state.currentPageId, {
        name: 'Wrap',
        y: 6000,
        width: 800,
        height: 800
      })
      const badge = graph.createNode('COMPONENT', wrap.id, { name: 'Medal', width: 9, height: 9 })
      expectDefined(graph.createInstance(badge.id, wrap.id, { name: 'Medal use' }))
      graph.reparentNode(scene.named('Host').id, wrap.id)
      editor.select([wrap.id])
      const { snapshot } = await editor.prepareCopy()
      editor.select([slotUnder(graph, use).id])
      await editor.pasteSnapshot(expectDefined(snapshot))
      const inSlot = sceneOf(editor, 'Use')
      const pastedMedals = [inSlot.named('Medal'), inSlot.named('Medal use')]
      expect(pastedMedals.map((layer) => mainNameOf(inSlot, layer))).toEqual(['Medal', 'Medal'])
      expect(pastedMedals.map(({ componentId }) => componentId)).toEqual([badge.id, badge.id])
      await expectThroughSaves(inSlot, save, 'Use')
    })
  }
)
