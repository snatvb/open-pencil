import { describe, expect, test } from 'bun:test'

import { tool } from '#core-tests/helpers/atomic-tool'
import { boundChip, hugRow } from '#core-tests/helpers/bound-variants'

import { executeAtomicTool } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import type { ConstraintType, SceneNode } from '@open-pencil/scene-graph'
import type { Size } from '@open-pencil/scene-graph/primitives'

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

type ChipSet = ReturnType<typeof boundChip>

function nestInGroupedRows(chipSet: ChipSet, parentId: string, levels: number) {
  const { graph, editor, chip } = chipSet
  const rows: SceneNode[] = []
  const groups: SceneNode[] = []
  let holderId = parentId
  for (let level = 0; level < levels; level++) {
    const group = graph.createNode('GROUP', holderId, { width: 40, height: 20 })
    const row = graph.createNode('FRAME', group.id, { width: 40, height: 20 })
    hugRow(chipSet, row.id)
    groups.unshift(group)
    rows.unshift(row)
    holderId = row.id
  }
  const innermost = graph.createNode('GROUP', holderId, { width: 40, height: 20 })
  graph.reparentNode(chip.id, innermost.id)
  graph.updateNode(chip.id, { x: 0, y: 0 })
  for (const [index, row] of rows.entries()) {
    editor.runLayoutForNode(row.id)
    graph.updateNode(groups[index].id, { width: row.width, height: row.height })
  }
  return { rows, groups }
}

describe('groups and auto layouts further up from an instance a mode swaps', () => {
  test('fit a group around a hugging auto layout the swap grows, undone in one step', () => {
    const chipSet = boundChip()
    const { editor, frame, roomy, setMode } = chipSet
    const { rows, groups } = nestInGroupedRows(chipSet, frame.id, 1)
    const start = [boxOf(groups[0]), boxOf(rows[0])]

    setMode(roomy)

    expect([boxOf(groups[0]), boxOf(rows[0])]).toEqual([
      [0, 0, 80, 20],
      [0, 0, 80, 20]
    ])
    editor.undo.undo()
    expect([boxOf(groups[0]), boxOf(rows[0])]).toEqual(start)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('lay out the auto layout around that group, two levels up', () => {
    const chipSet = boundChip()
    const { editor, graph, frame, roomy, setMode } = chipSet
    hugRow(chipSet, frame.id)
    const { rows, groups } = nestInGroupedRows(chipSet, frame.id, 2)
    const beside = graph.createNode('RECTANGLE', frame.id, { width: 10, height: 20 })
    editor.runLayoutForNode(frame.id)
    const start = [...groups, ...rows, beside].map(boxOf)

    setMode(roomy)

    expect([...groups, ...rows].map((node) => node.width)).toEqual([80, 80, 80, 80])
    expect([boxOf(beside), frame.width]).toEqual([[90, 0, 10, 20], 100])
    editor.undo.undo()
    expect([...groups, ...rows, beside].map(boxOf)).toEqual(start)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('settle a deep chain of grouped auto layouts in one step', () => {
    const chipSet = boundChip()
    const { editor, frame, roomy, setMode } = chipSet
    const { rows, groups } = nestInGroupedRows(chipSet, frame.id, 6)

    setMode(roomy)

    expect([...groups, ...rows].map((node) => node.width)).toEqual(
      Array.from({ length: 12 }, () => 80)
    )
    editor.undo.undo()
    expect(editor.undo.canUndo).toBe(false)
  })
})

describe('a group around a frame whose bound width a mode changes', () => {
  function boundWidth(chipSet: ChipSet) {
    const { graph, collection, compact, roomy } = chipSet
    const width = graph.createVariable('Box width', 'FLOAT', collection.id, 40)
    width.valuesByMode[compact] = 40
    width.valuesByMode[roomy] = 90
    return width
  }

  test('fits the frame', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = boundWidth(chipSet)
    const group = graph.createNode('GROUP', frame.id, { width: 40, height: 20 })
    const box = graph.createNode('FRAME', group.id, {
      width: 40,
      height: 20,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect([boxOf(group), boxOf(box)]).toEqual([
      [0, 0, 90, 20],
      [0, 0, 90, 20]
    ])
  })

  test('fits the auto layout that hugs the frame', () => {
    const chipSet = boundChip()
    const { editor, graph, frame, roomy, setMode } = chipSet
    const width = boundWidth(chipSet)
    const group = graph.createNode('GROUP', frame.id, { width: 40, height: 20 })
    const row = graph.createNode('FRAME', group.id, { width: 40, height: 20 })
    hugRow(chipSet, row.id)
    graph.createNode('FRAME', row.id, {
      width: 40,
      height: 20,
      boundVariables: { width: width.id }
    })
    editor.runLayoutForNode(row.id)

    setMode(roomy)

    expect([boxOf(group), boxOf(row)]).toEqual([
      [0, 0, 90, 20],
      [0, 0, 90, 20]
    ])
  })

  const booleanCases: [SceneNode['booleanOperation'], Size, Size, number[]][] = [
    ['SUBTRACT', { width: 40, height: 40 }, { width: 40, height: 10 }, [0, 0, 40, 40]],
    ['INTERSECT', { width: 10, height: 40 }, { width: 10, height: 10 }, [0, 0, 10, 10]]
  ]
  for (const [operation, base, operand, booleanBox] of booleanCases) {
    test(`keeps the ${operation} boolean whose operand it widens inside a group in an auto layout`, () => {
      const chipSet = boundChip()
      const { editor, graph, frame, roomy, setMode } = chipSet
      hugRow(chipSet, frame.id)
      const width = boundWidth(chipSet)
      const group = graph.createNode('GROUP', frame.id)
      const boolean = graph.createNode('BOOLEAN_OPERATION', group.id, {
        booleanOperation: operation,
        width: booleanBox[2],
        height: booleanBox[3]
      })
      graph.createNode('RECTANGLE', boolean.id, { ...base })
      graph.createNode('RECTANGLE', boolean.id, {
        ...operand,
        boundVariables: { width: width.id }
      })
      graph.updateNode(group.id, { width: booleanBox[2], height: booleanBox[3] })
      editor.runLayoutForNode(frame.id)

      setMode(roomy)

      expect([boxOf(boolean), [group.width, group.height]]).toEqual([
        booleanBox,
        booleanBox.slice(2)
      ])
    })
  }
})
