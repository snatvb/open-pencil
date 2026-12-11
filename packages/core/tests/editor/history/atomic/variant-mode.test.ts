import { describe, expect, test } from 'bun:test'

import { tool } from '#core-tests/helpers/atomic-tool'
import { badgedCard, layerNamed, showMode, withOwnLayers } from '#core-tests/helpers/bound-variants'

import { executeAtomicTool, type DocumentChange, type Editor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import type { ToolDef } from '@open-pencil/core/tools'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { keptNodeCount } from '@open-pencil/scene-graph/instances'
import { expectDefined } from '@open-pencil/test-support/assert'

function names(chip: ReturnType<typeof withOwnLayers>) {
  return chip.graph.getChildren(chip.chip.id).map((node) => node.name)
}

function showRoomy(chip: ReturnType<typeof withOwnLayers>, editor: Editor = chip.editor) {
  return executeAtomicTool(editor, new FigmaAPI(chip.graph), tool('set_variable_mode'), {
    ids: [chip.frame.id],
    collection: chip.collection.id,
    mode: chip.roomy
  })
}

function failSwapsAfterTheyRun(graph: SceneGraph, afterSwap: () => void = () => undefined) {
  const swap = graph.swapInstanceComponent.bind(graph)
  graph.swapInstanceComponent = (...args) => {
    swap(...args)
    afterSwap()
    throw new Error('Swap failed')
  }
  return () => {
    graph.swapInstanceComponent = swap
  }
}

function withBadgeSetAside() {
  const chip = withOwnLayers()
  const badgeId = layerNamed(chip.graph, chip.chip.id, 'Badge').id
  chip.editor.updateNodeWithUndo(badgeId, { opacity: 0.3 })
  showMode(chip.editor, chip.collection.id, chip.roomy)
  const setAside = keptNodeCount(chip.graph)
  const showCompact = (editor: Editor = chip.editor) =>
    executeAtomicTool(editor, new FigmaAPI(chip.graph), tool('set_variable_mode'), {
      ids: [chip.editor.state.currentPageId],
      collection: chip.collection.id,
      mode: chip.compact
    })
  const expectBadgeKept = () => {
    expect(keptNodeCount(chip.graph)).toBe(setAside)
    showMode(chip.editor, chip.collection.id, chip.compact)
    expect(layerNamed(chip.graph, chip.chip.id, 'Badge').id).toBe(badgeId)
    expect(layerNamed(chip.graph, chip.chip.id, 'Badge').opacity).toBe(0.3)
  }
  return { ...chip, setAside, showCompact, expectBadgeKept }
}

function withShapeAroundChip() {
  const chip = withOwnLayers()
  const { graph, editor, collection, roomy, tight, scale } = chip
  const page = editor.state.currentPageId
  const shape = graph.createVariable('Shape', 'STRING', collection.id, 'round')
  shape.valuesByMode[roomy] = 'square'
  const shapes = graph.createNode('COMPONENT_SET', page, {
    name: 'Shape',
    componentPropertyDefinitions: [
      { id: 'prop:shape', name: 'Shape', type: 'VARIANT', defaultValue: 'round' }
    ]
  })
  const variant = (value: string, innerName: string) => {
    const component = graph.createNode('COMPONENT', shapes.id, {
      name: `Shape=${value}`,
      componentPropertyValues: { Shape: value }
    })
    graph.createInstance(tight.id, component.id, {
      name: innerName,
      variantBindings: { 'prop:scale': scale.id }
    })
    return component
  }
  const round = variant('round', 'Inner')
  const square = variant('square', 'Outer chip')
  const outer = expectDefined(
    graph.createInstance(round.id, chip.frame.id, {
      variantBindings: { 'prop:shape': shape.id }
    })
  )
  const inner = () => expectDefined(graph.getChildren(outer.id)[0])
  return { ...chip, outer, inner, square }
}

function swappedOf(result: unknown): string[] {
  return result &&
    typeof result === 'object' &&
    'swapped' in result &&
    Array.isArray(result.swapped)
    ? result.swapped
    : []
}

function setsModeTwice(chip: ReturnType<typeof withOwnLayers>): ToolDef {
  return {
    ...tool('update_node'),
    execute: (figma) => {
      const frame = expectDefined(figma.getNodeById(chip.frame.id))
      frame.setExplicitVariableModeForCollection(chip.collection.id, chip.roomy)
      frame.clearExplicitVariableModeForCollection(chip.collection.id)
      return {}
    }
  }
}

function withLabelledLoose() {
  const chip = withOwnLayers()
  chip.graph.createNode('TEXT', chip.loose.id, {
    name: 'Label',
    text: 'A label wider than its box',
    fontFamily: 'Not Loaded Sans',
    textAutoResize: 'WIDTH_AND_HEIGHT',
    width: 1,
    height: 1
  })
  return chip
}

describe('atomic tools on a variant bound to a variable', () => {
  test('set_variable_mode swaps the variant the mode picks, undone and redone as one step', () => {
    const chip = withOwnLayers()
    const { editor, graph, frame, loose, tight } = chip
    expect(names(chip)).toEqual(['Background', 'Badge'])

    expect(showRoomy(chip)).toMatchObject({ swapped: [chip.chip.id] })
    expect(graph.getNode(chip.chip.id)?.componentId).toBe(loose.id)
    expect(names(chip)).toEqual(['Background', 'Icon'])
    const iconId = layerNamed(graph, chip.chip.id, 'Icon').id

    editor.undo.undo()
    expect(editor.undo.canUndo).toBe(false)
    expect(graph.getNode(frame.id)?.variableModes).toEqual({})
    expect(graph.getNode(chip.chip.id)?.componentId).toBe(tight.id)
    expect(names(chip)).toEqual(['Background', 'Badge'])

    editor.undo.redo()
    expect(graph.getNode(chip.chip.id)?.componentId).toBe(loose.id)
    expect(layerNamed(graph, chip.chip.id, 'Icon').id).toBe(iconId)
  })

  test('the recorded change lists the layers the swap added and removed', () => {
    const chip = withOwnLayers()
    const badgeId = layerNamed(chip.graph, chip.chip.id, 'Badge').id
    const recorded: DocumentChange[] = []
    executeAtomicTool(
      chip.editor,
      new FigmaAPI(chip.graph),
      tool('set_variable_mode'),
      { ids: [chip.frame.id], collection: chip.collection.id, mode: chip.roomy },
      { onRecorded: (change) => recorded.push(change) }
    )
    const iconId = layerNamed(chip.graph, chip.chip.id, 'Icon').id

    expect(recorded).toHaveLength(1)
    expect(recorded[0].created.map((layer) => layer.id)).toContain(iconId)
    expect(recorded[0].deleted.map((layer) => layer.id)).toContain(badgeId)
    expect(recorded[0].updated.map((update) => update.id)).toContain(chip.frame.id)
  })

  test('a swap that fails rolls the mode back with it and leaves no step', () => {
    const chip = withOwnLayers()
    failSwapsAfterTheyRun(chip.graph)

    expect(() => showRoomy(chip)).toThrow('Swap failed')
    expect(chip.graph.getNode(chip.frame.id)?.variableModes).toEqual({})
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.tight.id)
    expect(names(chip)).toEqual(['Background', 'Badge'])
    expect(chip.editor.undo.canUndo).toBe(false)
  })

  test('set_variable on the value a variant is bound to swaps it, as one step', () => {
    const chip = withOwnLayers()
    const result = executeAtomicTool(chip.editor, new FigmaAPI(chip.graph), tool('set_variable'), {
      id: chip.scale.id,
      mode: chip.compact,
      value: 'loose'
    })

    expect(result).toMatchObject({ swapped: [chip.chip.id] })
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.loose.id)
    expect(names(chip)).toEqual(['Background', 'Icon'])

    chip.editor.undo.undo()
    expect(chip.editor.undo.canUndo).toBe(false)
    expect(chip.scale.valuesByMode[chip.compact]).toBe('tight')
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.tight.id)
    expect(names(chip)).toEqual(['Background', 'Badge'])
  })

  test('an instance of the component holding the bound instance follows the swap', () => {
    const card = badgedCard()
    executeAtomicTool(card.editor, new FigmaAPI(card.graph), tool('set_variable_mode'), {
      ids: [card.editor.state.currentPageId],
      collection: card.density.id,
      mode: card.roomy
    })
    expect(card.dotWidth()).toBe(8)

    card.editor.undo.undo()
    expect(card.dotWidth()).toBe(4)
  })

  test('the tool run without an editor swaps at once and names the instance', () => {
    const chip = withOwnLayers()
    const result = tool('set_variable_mode').execute(new FigmaAPI(chip.graph), {
      ids: [chip.frame.id],
      collection: chip.collection.id,
      mode: chip.roomy
    })

    expect(result).toMatchObject({ swapped: [chip.chip.id] })
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.loose.id)
    expect(names(chip)).toEqual(['Background', 'Icon'])
  })

  test('a mode change that picks no other variant reports no swap', () => {
    const chip = withOwnLayers()
    const result = executeAtomicTool(
      chip.editor,
      new FigmaAPI(chip.graph),
      tool('set_variable_mode'),
      { ids: [chip.frame.id], collection: chip.collection.id, mode: chip.compact }
    )

    expect(result).not.toHaveProperty('swapped')
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.tight.id)
  })

  test('swapped lists the live instances, also an inner one the outer swap replaced', () => {
    const withEditor = withShapeAroundChip()
    const result = showRoomy(withEditor)
    const headless = withShapeAroundChip()
    const direct = tool('set_variable_mode').execute(new FigmaAPI(headless.graph), {
      ids: [headless.frame.id],
      collection: headless.collection.id,
      mode: headless.roomy
    })

    for (const [shape, swapped] of [
      [withEditor, swappedOf(result)],
      [headless, swappedOf(direct)]
    ] as const) {
      expect(shape.graph.getNode(shape.outer.id)?.componentId).toBe(shape.square.id)
      expect(shape.inner().name).toBe('Outer chip')
      expect(shape.inner().componentId).toBe(shape.loose.id)
      expect(swapped.every((id) => shape.graph.getNode(id))).toBe(true)
      expect(swapped).toContain(shape.outer.id)
      expect(swapped).toContain(shape.inner().id)
    }
  })

  test('held-back swaps that end up changing nothing leave no step', () => {
    const chip = withOwnLayers()
    executeAtomicTool(chip.editor, new FigmaAPI(chip.graph), setsModeTwice(chip), {})

    expect(names(chip)).toEqual(['Background', 'Badge'])
    expect(chip.editor.undo.canUndo).toBe(false)
  })

  test('the layers a swap adds and removes count toward the per-call layer limit', () => {
    const chip = withOwnLayers()
    for (let index = 0; index < 10_000; index++) {
      chip.graph.createNode('RECTANGLE', chip.loose.id, { name: 'Dot', width: 1, height: 1 })
    }

    expect(() => showRoomy(chip)).toThrow('one atomic agent edit may change at most')
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.tight.id)
    expect(names(chip)).toEqual(['Background', 'Badge'])
    expect(chip.editor.undo.canUndo).toBe(false)
  })

  test('a swap on a page other than the current one is recorded and undone there', () => {
    const chip = withOwnLayers()
    const other = chip.graph.addPage('Other')
    chip.graph.reparentNode(chip.frame.id, other.id)
    const recorded: DocumentChange[] = []
    executeAtomicTool(
      chip.editor,
      new FigmaAPI(chip.graph),
      tool('set_variable'),
      { id: chip.scale.id, mode: chip.compact, value: 'loose' },
      { onRecorded: (change) => recorded.push(change) }
    )

    expect(chip.editor.state.currentPageId).not.toBe(other.id)
    expect(names(chip)).toEqual(['Background', 'Icon'])
    expect(recorded[0].pageIds).toContain(other.id)
    chip.editor.undo.undo()
    expect(names(chip)).toEqual(['Background', 'Badge'])
    chip.editor.undo.redo()
    expect(names(chip)).toEqual(['Background', 'Icon'])
  })

  test('a held-back swap that fails keeps the layer a mode switch set aside', () => {
    const chip = withOwnLayers()
    const { editor, graph, collection, compact, roomy } = chip
    for (let index = 0; index < 10_000; index++) {
      graph.createNode('RECTANGLE', chip.tight.id, { name: 'Dot', width: 1, height: 1 })
    }
    graph.syncInstance(chip.chip.id)
    const badgeId = layerNamed(graph, chip.chip.id, 'Badge').id
    editor.updateNodeWithUndo(badgeId, { opacity: 0.3 })
    showMode(editor, collection.id, roomy)
    const setAside = keptNodeCount(graph)

    expect(() =>
      executeAtomicTool(editor, new FigmaAPI(graph), tool('set_variable_mode'), {
        ids: [editor.state.currentPageId],
        collection: collection.id,
        mode: compact
      })
    ).toThrow('one atomic agent edit may change at most')
    expect(keptNodeCount(graph)).toBe(setAside)

    showMode(editor, collection.id, compact)
    expect(layerNamed(graph, chip.chip.id, 'Badge').id).toBe(badgeId)
    expect(layerNamed(graph, chip.chip.id, 'Badge').opacity).toBe(0.3)
  })

  test('bind_variable on an instance showing a variant its binding no longer picks swaps it', () => {
    const chip = withOwnLayers()
    const { editor, graph, collection, loose, tight } = chip
    graph.swapInstanceComponent(chip.chip.id, loose.id)
    const opacity = graph.createVariable('Opacity', 'FLOAT', collection.id, 0.5)

    const result = executeAtomicTool(editor, new FigmaAPI(graph), tool('bind_variable'), {
      node_id: chip.chip.id,
      field: 'opacity',
      variable_id: opacity.id
    })

    expect(result).toMatchObject({ swapped: [chip.chip.id] })
    expect(graph.getNode(chip.chip.id)?.componentId).toBe(tight.id)
    editor.undo.undo()
    expect(graph.getNode(chip.chip.id)?.componentId).toBe(loose.id)
    expect(graph.getNode(chip.chip.id)?.boundVariables.opacity).toBeUndefined()
  })

  test('text a swap brings in with a font not loaded is measured as the editor measures it', () => {
    const atomic = withLabelledLoose()
    showRoomy(atomic)
    const ui = withLabelledLoose()
    showMode(ui.editor, ui.collection.id, ui.roomy)

    const label = (chip: ReturnType<typeof withLabelledLoose>) => {
      const node = layerNamed(chip.graph, chip.chip.id, 'Label')
      return { width: node.width, height: node.height, characters: node.text }
    }
    expect(label(atomic)).toEqual(label(ui))
    expect(label(atomic).width).toBeGreaterThan(0)
  })

  test('a held-back swap that throws keeps the layer an earlier mode switch set aside', () => {
    const chip = withBadgeSetAside()
    expect(chip.setAside).toBeGreaterThan(0)
    const swapAgain = failSwapsAfterTheyRun(chip.graph)

    expect(() => chip.showCompact()).toThrow('Swap failed')
    swapAgain()
    chip.expectBadgeKept()
  })

  test('a failure after the swap succeeded keeps the layer an earlier mode switch set aside', () => {
    const chip = withBadgeSetAside()
    const failingPush: Editor = {
      ...chip.editor,
      pushUndoStep: () => {
        throw new Error('Push failed')
      }
    }

    expect(() => chip.showCompact(failingPush)).toThrow('Push failed')
    expect(chip.graph.getNode(chip.chip.id)?.componentId).toBe(chip.loose.id)
    chip.expectBadgeKept()
  })

  test('a rollback that throws keeps the swap error, with the rollback error as its cause', () => {
    const chip = withOwnLayers()
    failSwapsAfterTheyRun(chip.graph, () => {
      chip.graph.clearAbsPosCache = () => {
        throw new Error('Restore failed')
      }
    })

    const thrown = (() => {
      try {
        showRoomy(chip)
      } catch (error) {
        return error
      }
      return undefined
    })()
    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({ message: 'Swap failed', cause: { message: 'Restore failed' } })
  })
})
