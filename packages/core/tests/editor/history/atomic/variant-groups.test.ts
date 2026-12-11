import { describe, expect, test } from 'bun:test'

import { tool } from '#core-tests/helpers/atomic-tool'
import { boundChip } from '#core-tests/helpers/bound-variants'

import { executeAtomicTool } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import type { ConstraintType, SceneNode } from '@open-pencil/scene-graph'

type ModePath = 'atomic tool' | 'editor'

function chipInGroup(constraint: ConstraintType, framed: boolean) {
  const chipSet = boundChip()
  const { graph, collection, compact, roomy, chip, frame } = chipSet
  if (framed) {
    const width = graph.createVariable('Width', 'FLOAT', collection.id, 100)
    width.valuesByMode[compact] = 100
    width.valuesByMode[roomy] = 300
    graph.updateNode(frame.id, { width: 100, height: 40, boundVariables: { width: width.id } })
  }
  const group = graph.createNode('GROUP', frame.id, { x: 10, width: 40, height: 20 })
  graph.reparentNode(chip.id, group.id)
  graph.updateNode(chip.id, { x: 0, y: 0, horizontalConstraint: constraint })
  return { ...chipSet, group }
}

function showRoomy(chipSet: ReturnType<typeof chipInGroup>, path: ModePath) {
  const { editor, graph, collection, roomy, frame, setMode } = chipSet
  if (path === 'editor') {
    setMode(roomy)
    return
  }
  executeAtomicTool(editor, new FigmaAPI(graph), tool('set_variable_mode'), {
    ids: [frame.id],
    collection: collection.id,
    mode: roomy
  })
}

const boxOf = (node: SceneNode) => [node.x, node.y, node.width, node.height]

const cases: [string, ConstraintType, boolean, number[]][] = [
  ['pinned right in a frame a variable widens', 'MAX', true, [210, 0, 80, 20]],
  ['scaled in a frame a variable widens', 'SCALE', true, [30, 0, 80, 20]],
  ['stretched in a frame a variable widens', 'STRETCH', true, [10, 0, 80, 20]],
  ['in a frame that keeps its size', 'MIN', false, [10, 0, 80, 20]]
]

describe('a group around an instance a mode swaps', () => {
  for (const path of ['atomic tool', 'editor'] as const) {
    for (const [name, constraint, framed, groupBox] of cases) {
      test(`fits the swapped variant through the ${path} when ${name}, undone in one step`, () => {
        const chipSet = chipInGroup(constraint, framed)
        const { editor, graph, chip, loose, group } = chipSet
        const start = [boxOf(group), boxOf(chip)]

        showRoomy(chipSet, path)

        const swapped = graph.getNode(chip.id) ?? chip
        expect(swapped.componentId).toBe(loose.id)
        expect([boxOf(group), boxOf(swapped)]).toEqual([groupBox, [0, 0, 80, 20]])
        editor.undo.undo()
        expect([boxOf(group), boxOf(graph.getNode(chip.id) ?? chip)]).toEqual(start)
        expect(editor.undo.canUndo).toBe(false)
      })
    }
  }

  for (const path of ['atomic tool', 'editor'] as const) {
    test(`lays out the auto layout around the group the ${path} fits, undone in one step`, () => {
      const chipSet = boundChip()
      const { editor, graph, chip, frame } = chipSet
      graph.updateNode(frame.id, {
        layoutMode: 'HORIZONTAL',
        primaryAxisSizing: 'HUG',
        counterAxisSizing: 'HUG',
        itemSpacing: 10
      })
      const group = graph.createNode('GROUP', frame.id, { width: 40, height: 20 })
      graph.reparentNode(chip.id, group.id)
      graph.updateNode(chip.id, { x: 0, y: 0 })
      const beside = graph.createNode('RECTANGLE', frame.id, { width: 10, height: 20 })
      editor.runLayoutForNode(frame.id)
      const start = [boxOf(group), boxOf(beside), frame.width]

      showRoomy({ ...chipSet, group }, path)

      expect([boxOf(group), boxOf(beside), frame.width]).toEqual([
        [0, 0, 80, 20],
        [90, 0, 10, 20],
        100
      ])
      editor.undo.undo()
      expect([boxOf(group), boxOf(beside), frame.width]).toEqual(start)
      expect(editor.undo.canUndo).toBe(false)
    })
  }
})
