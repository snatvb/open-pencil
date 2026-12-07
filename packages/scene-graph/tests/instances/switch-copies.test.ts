import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import { setInstanceOverride } from '@open-pencil/scene-graph/instances/overrides'
import { expectDefined } from '@open-pencil/test-support/assert'

function labelledSwitch(label: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const set = graph.createNode('COMPONENT_SET', pageId, { name: 'Switch' })
  const variant = (name: string, width: number) => {
    const component = graph.createNode('COMPONENT', set.id, { name, width: 300, height: 50 })
    graph.createNode('TEXT', component.id, {
      name: 'Label',
      text: 'Hi',
      textAutoResize: 'NONE',
      width,
      height: 20,
      derivedLayout: { width, height: 20 },
      derivedTextGlyphs: [{ commandsBlob: new Uint8Array([1]), x: 0, y: 9, fontSize: 12 }],
      ...label
    })
    return component
  }
  const off = variant('State=Off', 100)
  const on = variant('State=On', 80)
  const instance = expectDefined(graph.createInstance(off.id, pageId))
  const copy = () => graph.getChildren(instance.id)[0]
  return { graph, instance, on, copy }
}

describe('a switch that relinks text copies', () => {
  test('keeps a width the user set on the copy', () => {
    const { graph, instance, on, copy } = labelledSwitch()
    graph.updateNode(copy().id, { width: 200 })
    recordInstanceOverride(graph, copy().id, ['width'])
    graph.swapInstanceComponent(instance.id, on.id)

    expect(copy().width).toBe(200)
  })

  test('keeps the truncation the user set and takes no glyphs drawn without it', () => {
    const { graph, instance, on, copy } = labelledSwitch({ derivedTextGlyphs: null })
    graph.updateNode(copy().id, { maxLines: 1, textTruncation: 'ENDING', height: 10 })
    recordInstanceOverride(graph, copy().id, ['maxLines', 'textTruncation', 'height'])
    graph.swapInstanceComponent(instance.id, on.id)

    expect([copy().height, copy().derivedTextGlyphs]).toEqual([10, null])
  })

  test('marks only the component as edited', () => {
    const { graph, instance, on, copy } = labelledSwitch({
      width: 100,
      derivedLayout: { width: 100, height: 20 }
    })
    graph.updateNode(copy().id, { source: { ...copy().source, editedFields: [] } })
    graph.swapInstanceComponent(instance.id, on.id)

    expect(copy().source.editedFields).toEqual(['componentId'])
  })
})

describe('layers a switch adds', () => {
  test('take the text the instance assigns their property', () => {
    const graph = new SceneGraph()
    const pageId = graph.getPages()[0].id
    const set = graph.createNode('COMPONENT_SET', pageId, {
      name: 'Chip',
      componentPropertyDefinitions: [
        { id: 'prop:label', name: 'Label', type: 'TEXT', defaultValue: 'Default' }
      ]
    })
    const bare = graph.createNode('COMPONENT', set.id, { name: 'Kind=Bare' })
    const labelled = graph.createNode('COMPONENT', set.id, { name: 'Kind=Labelled' })
    graph.createNode('TEXT', labelled.id, {
      name: 'Caption',
      text: 'Default',
      componentPropertyReferences: [{ field: 'TEXT', propertyId: 'prop:label' }]
    })
    const chip = expectDefined(graph.createInstance(bare.id, pageId))
    graph.updateNode(chip.id, { componentPropertyAssignments: { 'prop:label': 'Hi' } })

    graph.swapInstanceComponent(chip.id, labelled.id)

    expect(expectDefined(graph.getChildren(chip.id)[0]).text).toBe('Hi')
  })

  test('come back with the unit scale of a binding their overrides kept', () => {
    const graph = new SceneGraph()
    const pageId = graph.getPages()[0].id
    const collection = graph.createCollection('Size')
    const gap = graph.createVariable('Gap', 'FLOAT', collection.id, 4)
    const set = graph.createNode('COMPONENT_SET', pageId, { name: 'Chip' })
    const small = graph.createNode('COMPONENT', set.id, { name: 'Size=Small' })
    graph.createNode('FRAME', small.id, { name: 'Row', width: 10, height: 10 })
    const large = graph.createNode('COMPONENT', set.id, { name: 'Size=Large' })
    const chip = expectDefined(graph.createInstance(small.id, pageId))
    const row = expectDefined(graph.getChildren(chip.id)[0])
    // The instance binds the row's spacing, at twice the variable's value.
    setInstanceOverride(chip.instanceOverrides, chip.id, row.id, 'boundVariables/itemSpacing')
    graph.updateNode(row.id, {
      boundVariables: { itemSpacing: gap.id },
      variableBindingScales: { itemSpacing: 2 },
      itemSpacing: 8
    })

    graph.swapInstanceComponent(chip.id, large.id)
    graph.swapInstanceComponent(chip.id, small.id)

    const restored = expectDefined(graph.getChildren(chip.id)[0])
    expect(restored.boundVariables.itemSpacing).toBe(gap.id)
    expect(restored.variableBindingScales.itemSpacing).toBe(2)
  })
})
