import { expect, test } from 'bun:test'

import * as Y from 'yjs'

import { bindVariableSync } from '@open-pencil/collab'
import { createEditor, executeAtomicTool } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { ALL_TOOLS } from '@open-pencil/core/tools'
import { expectDefined } from '@open-pencil/test-support/assert'

function sharedChip() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const density = graph.createCollection('Density')
  const scale = graph.createVariable('Scale', 'STRING', density.id, 'tight')
  const chips = graph.createNode('COMPONENT_SET', page, {
    name: 'Chip',
    componentPropertyDefinitions: [
      { id: 'prop:scale', name: 'Scale', type: 'VARIANT', defaultValue: 'tight' }
    ]
  })
  const variant = (value: string, layer: string) => {
    const component = graph.createNode('COMPONENT', chips.id, {
      name: `Scale=${value}`,
      componentPropertyValues: { Scale: value }
    })
    graph.createNode('RECTANGLE', component.id, { name: layer })
    return component
  }
  const tight = variant('tight', 'Badge')
  variant('loose', 'Icon')
  const chip = expectDefined(
    graph.createInstance(tight.id, page, { variantBindings: { 'prop:scale': scale.id } })
  )
  const ydoc = new Y.Doc()
  const yvariables = ydoc.getMap<Y.Map<unknown>>('variables')
  const sync = bindVariableSync({
    editor: {
      graph,
      isReadOnly: () => false,
      onEditorEvent: editor.onEditorEvent,
      requestRender: () => undefined,
      refreshVariables: () => undefined,
      refreshDocumentSettings: () => undefined
    },
    ydoc,
    yvariables,
    ycollections: ydoc.getMap<Y.Map<unknown>>('collections')
  })
  sync.share()
  const roomValues: unknown[] = []
  yvariables.observeDeep(() => {
    roomValues.push(yvariables.get(scale.id)?.toJSON().valuesByMode)
  })
  return { editor, graph, density, scale, chip, tight, roomValues }
}

test('a variable change whose variant swap fails never reaches the room', () => {
  const { editor, graph, density, scale, chip, tight, roomValues } = sharedChip()
  const swap = graph.swapInstanceComponent.bind(graph)
  graph.swapInstanceComponent = (...args) => {
    swap(...args)
    throw new Error('Swap failed')
  }
  const setVariable = expectDefined(ALL_TOOLS.find((tool) => tool.name === 'set_variable'))

  expect(() =>
    executeAtomicTool(editor, new FigmaAPI(graph), setVariable, {
      id: scale.id,
      mode: density.defaultModeId,
      value: 'loose'
    })
  ).toThrow('Swap failed')

  expect(scale.valuesByMode[density.defaultModeId]).toBe('tight')
  expect(graph.getNode(chip.id)?.componentId).toBe(tight.id)
  expect(roomValues).toEqual([])
})
