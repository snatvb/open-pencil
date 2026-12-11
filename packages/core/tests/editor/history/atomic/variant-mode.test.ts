import { describe, expect, test } from 'bun:test'

import { tool } from '#core-tests/helpers/atomic-tool'
import { badgedCard, layerNamed, withOwnLayers } from '#core-tests/helpers/bound-variants'

import { executeAtomicTool, type DocumentChange, type Editor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'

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
    const failingSwap: Editor = {
      ...chip.editor,
      recordEdit: (options, run) =>
        chip.editor.recordEdit(options, () => {
          run()
          throw new Error('Swap failed')
        })
    }

    expect(() => showRoomy(chip, failingSwap)).toThrow('Swap failed')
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
})
