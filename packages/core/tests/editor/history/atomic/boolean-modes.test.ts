import { describe, expect, test } from 'bun:test'

import { boundChip, hugRow } from '#core-tests/helpers/bound-variants'

import type { SceneNode } from '@open-pencil/scene-graph'

type ChipSet = ReturnType<typeof boundChip>

const boxOf = (node: SceneNode) => [node.x, node.y, node.width, node.height]

describe('a boolean above the layers a mode resizes keeps its box', () => {
  function subtract(chipSet: ChipSet, parentId: string, height: number) {
    const { graph } = chipSet
    const boolean = graph.createNode('BOOLEAN_OPERATION', parentId, {
      booleanOperation: 'SUBTRACT',
      width: 40,
      height
    })
    graph.createNode('RECTANGLE', boolean.id, { width: 40, height })
    return boolean
  }

  function boundFrame(chipSet: ChipSet, parentId: string) {
    const { graph, collection, compact, roomy } = chipSet
    const width = graph.createVariable('Cutter width', 'FLOAT', collection.id, 40)
    width.valuesByMode[compact] = 40
    width.valuesByMode[roomy] = 90
    graph.createNode('FRAME', parentId, {
      width: 40,
      height: 10,
      boundVariables: { width: width.id }
    })
  }

  function boundFrameInGroup(chipSet: ChipSet, parentId: string) {
    const group = chipSet.graph.createNode('GROUP', parentId, { width: 40, height: 10 })
    boundFrame(chipSet, group.id)
  }

  test('when its cutter is a group holding a bound frame', () => {
    const chipSet = boundChip()
    const boolean = subtract(chipSet, chipSet.frame.id, 40)
    boundFrameInGroup(chipSet, boolean.id)

    chipSet.setMode(chipSet.roomy)

    expect(boxOf(boolean)).toEqual([0, 0, 40, 40])
  })

  test('and so does the group around it', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const outer = graph.createNode('GROUP', frame.id, { width: 60, height: 40 })
    const boolean = subtract(chipSet, outer.id, 40)
    boundFrameInGroup(chipSet, boolean.id)
    graph.createNode('RECTANGLE', outer.id, { x: 50, width: 10, height: 40 })

    setMode(roomy)

    expect([boxOf(outer), boxOf(boolean)]).toEqual([
      [0, 0, 60, 40],
      [0, 0, 40, 40]
    ])
  })

  test('when its cutter holds an auto layout the mode grows', () => {
    const chipSet = boundChip()
    const { editor, graph, frame, roomy, setMode } = chipSet
    const boolean = subtract(chipSet, frame.id, 40)
    const group = graph.createNode('GROUP', boolean.id, { width: 40, height: 10 })
    const row = graph.createNode('FRAME', group.id, { width: 40, height: 10 })
    hugRow(chipSet, row.id)
    boundFrame(chipSet, row.id)
    editor.runLayoutForNode(row.id)

    setMode(roomy)

    expect(boxOf(boolean)).toEqual([0, 0, 40, 40])
  })

  for (const [where, inGroup] of [
    ['directly', false],
    ['in a group', true]
  ] as const) {
    test(`when it holds a swapped instance ${where}`, () => {
      const chipSet = boundChip()
      const { graph, frame, chip, roomy, setMode } = chipSet
      const boolean = subtract(chipSet, frame.id, 20)
      const holderId = inGroup
        ? graph.createNode('GROUP', boolean.id, { width: 40, height: 20 }).id
        : boolean.id
      graph.reparentNode(chip.id, holderId)
      graph.updateNode(chip.id, { x: 0, y: 0 })

      setMode(roomy)

      expect(boxOf(boolean)).toEqual([0, 0, 40, 20])
    })
  }
})

describe('a boolean a mode changes the operands of takes the box its operation draws', () => {
  function boolean(
    chipSet: ChipSet,
    parentId: string,
    booleanOperation: SceneNode['booleanOperation'],
    box: Partial<SceneNode>
  ) {
    return chipSet.graph.createNode('BOOLEAN_OPERATION', parentId, { booleanOperation, ...box })
  }

  function widthVariable(chipSet: ChipSet, compactWidth: number, roomyWidth: number) {
    const { graph, collection, compact, roomy } = chipSet
    const width = graph.createVariable(`Width ${roomyWidth}`, 'FLOAT', collection.id, compactWidth)
    width.valuesByMode[compact] = compactWidth
    width.valuesByMode[roomy] = roomyWidth
    return width
  }

  function chipIn(chipSet: ChipSet, parentId: string) {
    chipSet.graph.reparentNode(chipSet.chip.id, parentId)
    chipSet.graph.updateNode(chipSet.chip.id, { x: 0, y: 0 })
  }

  test('a union grows with a swapped instance in it', () => {
    const chipSet = boundChip()
    const union = boolean(chipSet, chipSet.frame.id, 'UNION', { width: 40, height: 20 })
    chipSet.graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
    chipIn(chipSet, union.id)

    chipSet.setMode(chipSet.roomy)

    expect(boxOf(union)).toEqual([0, 0, 80, 20])
  })

  test('a union grows with a bound operand in it', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const union = boolean(chipSet, frame.id, 'UNION', { width: 40, height: 20 })
    graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
    graph.createNode('RECTANGLE', union.id, {
      width: 40,
      height: 10,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect(boxOf(union)).toEqual([0, 0, 90, 20])
  })

  test('the auto layout around a group holding that union makes room', () => {
    const chipSet = boundChip()
    const { editor, graph, frame, roomy, setMode } = chipSet
    hugRow(chipSet, frame.id)
    const group = graph.createNode('GROUP', frame.id, { width: 40, height: 20 })
    const union = boolean(chipSet, group.id, 'UNION', { width: 40, height: 20 })
    graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
    chipIn(chipSet, union.id)
    const next = graph.createNode('RECTANGLE', frame.id, { width: 10, height: 20 })
    editor.runLayoutForNode(frame.id)

    setMode(roomy)

    expect([frame.width, group.width, union.width, next.x]).toEqual([100, 80, 80, 90])
  })

  test('a union grows with a group in it a bound frame widens', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const union = boolean(chipSet, frame.id, 'UNION', { width: 40, height: 20 })
    graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
    const group = graph.createNode('GROUP', union.id, { width: 40, height: 20 })
    graph.createNode('FRAME', group.id, {
      width: 40,
      height: 20,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect([boxOf(union), boxOf(group)]).toEqual([
      [0, 0, 90, 20],
      [0, 0, 90, 20]
    ])
  })

  test('a union inside a subtract grows while the subtract keeps its base', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const subtract = boolean(chipSet, frame.id, 'SUBTRACT', { width: 40, height: 40 })
    graph.createNode('RECTANGLE', subtract.id, { width: 40, height: 40 })
    const union = boolean(chipSet, subtract.id, 'UNION', { width: 40, height: 20 })
    graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
    chipIn(chipSet, union.id)

    setMode(roomy)

    expect([boxOf(subtract), boxOf(union)]).toEqual([
      [0, 0, 40, 40],
      [0, 0, 80, 20]
    ])
  })

  test('a subtract stored with no box takes its base, and the group around it fits that', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const outer = graph.createNode('GROUP', frame.id, { width: 60, height: 40 })
    const subtract = boolean(chipSet, outer.id, 'SUBTRACT', { width: 0, height: 0 })
    graph.createNode('RECTANGLE', subtract.id, { width: 40, height: 40 })
    const cutter = graph.createNode('GROUP', subtract.id, { width: 40, height: 10 })
    graph.createNode('FRAME', cutter.id, {
      width: 40,
      height: 10,
      boundVariables: { width: width.id }
    })
    graph.createNode('RECTANGLE', outer.id, { x: 50, width: 10, height: 10 })

    setMode(roomy)

    expect([boxOf(outer), boxOf(subtract)]).toEqual([
      [0, 0, 60, 40],
      [0, 0, 40, 40]
    ])
  })

  type Operand = Partial<SceneNode> & { boundWidth?: true }
  const placedCases: [string, SceneNode['booleanOperation'], Operand[], number[]][] = [
    [
      'a subtract keeps its base when its cutter widens',
      'SUBTRACT',
      [
        { width: 40, height: 40 },
        { width: 40, height: 10, name: 'bound' }
      ],
      [0, 0, 40, 40]
    ],
    [
      'a subtract keeps its base when its cutter is pinned right',
      'SUBTRACT',
      [
        { width: 40, height: 40 },
        { x: 30, width: 20, height: 10, horizontalConstraint: 'MAX' }
      ],
      [0, 0, 40, 40]
    ],
    [
      'a union moves with operands all pinned right',
      'UNION',
      [
        { width: 40, height: 40, horizontalConstraint: 'MAX' },
        { width: 20, height: 10, horizontalConstraint: 'MAX' }
      ],
      [60, 0, 40, 40]
    ]
  ]
  for (const [name, operation, operands, booleanBox] of placedCases) {
    test(`in a frame a bound width widens, ${name}`, () => {
      const chipSet = boundChip()
      const { graph, frame, roomy, setMode } = chipSet
      const frameWidth = widthVariable(chipSet, 100, 150)
      const cutterWidth = widthVariable(chipSet, 40, 90)
      const holder = graph.createNode('FRAME', frame.id, {
        width: 100,
        height: 40,
        boundVariables: { width: frameWidth.id }
      })
      const x = operation === 'UNION' ? 10 : 0
      const shape = boolean(chipSet, holder.id, operation, { x, width: 40, height: 40 })
      for (const { boundWidth, ...operand } of operands) {
        const bound = boundWidth ? { boundVariables: { width: cutterWidth.id } } : {}
        graph.createNode('RECTANGLE', shape.id, { ...operand, ...bound })
      }

      setMode(roomy)

      expect([holder.width, boxOf(shape)]).toEqual([150, booleanBox])
    })
  }

  function trimmedSubtract(chipSet: ChipSet, parentId: string) {
    const { graph } = chipSet
    const notchWidth = widthVariable(chipSet, 5, 10)
    const subtract = boolean(chipSet, parentId, 'SUBTRACT', { width: 20, height: 40 })
    graph.createNode('RECTANGLE', subtract.id, { width: 40, height: 40 })
    graph.createNode('RECTANGLE', subtract.id, { x: 20, width: 40, height: 40 })
    graph.createNode('RECTANGLE', subtract.id, {
      y: 30,
      width: 5,
      height: 5,
      boundVariables: { width: notchWidth.id }
    })
    return subtract
  }

  test('a subtract whose cutter trims its base keeps the trim when another cutter widens', () => {
    const chipSet = boundChip()
    const subtract = trimmedSubtract(chipSet, chipSet.frame.id)

    chipSet.setMode(chipSet.roomy)

    expect(boxOf(subtract)).toEqual([0, 0, 20, 40])
  })

  test('the auto layout around that subtract leaves no gap', () => {
    const chipSet = boundChip()
    const { editor, graph, frame, roomy, setMode } = chipSet
    hugRow(chipSet, frame.id)
    const subtract = trimmedSubtract(chipSet, frame.id)
    const next = graph.createNode('RECTANGLE', frame.id, { width: 10, height: 20 })
    editor.runLayoutForNode(frame.id)

    setMode(roomy)

    expect([subtract.x, subtract.width, next.x, frame.width]).toEqual([90, 20, 120, 130])
  })

  test('a subtract a mode-resized frame scales keeps its trim scaled', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const frameWidth = widthVariable(chipSet, 100, 150)
    const holder = graph.createNode('FRAME', frame.id, {
      width: 100,
      height: 40,
      boundVariables: { width: frameWidth.id }
    })
    const subtract = boolean(chipSet, holder.id, 'SUBTRACT', {
      x: 10,
      width: 20,
      height: 40,
      horizontalConstraint: 'SCALE'
    })
    graph.createNode('ELLIPSE', subtract.id, {
      width: 40,
      height: 40,
      horizontalConstraint: 'SCALE'
    })
    graph.createNode('RECTANGLE', subtract.id, {
      x: 20,
      width: 40,
      height: 40,
      horizontalConstraint: 'SCALE'
    })

    setMode(roomy)

    expect([subtract.x, subtract.width]).toEqual([15, 30])
  })

  test('a subtract does not take an empty boolean as its base', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const subtract = boolean(chipSet, frame.id, 'SUBTRACT', { width: 40, height: 20 })
    boolean(chipSet, subtract.id, 'UNION', { width: 0, height: 0 })
    graph.createNode('RECTANGLE', subtract.id, {
      width: 40,
      height: 20,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect(boxOf(subtract)).toEqual([0, 0, 90, 20])
  })

  test('a subtract with every operand hidden keeps its box', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const subtract = boolean(chipSet, frame.id, 'SUBTRACT', { x: 5, y: 5, width: 40, height: 20 })
    graph.createNode('RECTANGLE', subtract.id, { width: 40, height: 20, visible: false })
    graph.createNode('RECTANGLE', subtract.id, {
      width: 40,
      height: 20,
      visible: false,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect(boxOf(subtract)).toEqual([5, 5, 40, 20])
  })

  test('a subtract whose stored box no cutter explains takes its whole base', () => {
    const chipSet = boundChip()
    const { graph, frame, roomy, setMode } = chipSet
    const width = widthVariable(chipSet, 40, 90)
    const subtract = boolean(chipSet, frame.id, 'SUBTRACT', {
      x: 100,
      y: 100,
      width: 40,
      height: 40
    })
    graph.createNode('RECTANGLE', subtract.id, { x: 10, y: 10, width: 40, height: 40 })
    graph.createNode('RECTANGLE', subtract.id, {
      width: 40,
      height: 10,
      boundVariables: { width: width.id }
    })

    setMode(roomy)

    expect(boxOf(subtract)).toEqual([110, 110, 40, 40])
  })
})
