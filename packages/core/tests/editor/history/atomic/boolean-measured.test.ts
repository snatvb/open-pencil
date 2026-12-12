import { afterAll, describe, expect, test } from 'bun:test'

import { boundChip } from '#core-tests/helpers/bound-variants'

import { executeAtomicTool } from '@open-pencil/core'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import { OpenPencilAPI } from '@open-pencil/core/openpencil-api'
import { ALL_TOOLS } from '@open-pencil/core/tools'
import type { SceneNode, Variable, VectorNetwork } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(1, 1)))
afterAll(() => renderer.destroy())

type ChipSet = ReturnType<typeof boundChip>
type Box = [number, number, number, number]

function modeVariable(
  chipSet: ChipSet,
  type: Variable['type'],
  compactValue: number | boolean,
  roomyValue: number | boolean
) {
  const { graph, collection, compact, roomy } = chipSet
  const variable = graph.createVariable(
    `Value ${String(roomyValue)}`,
    type,
    collection.id,
    compactValue
  )
  variable.valuesByMode[compact] = compactValue
  variable.valuesByMode[roomy] = roomyValue
  return variable
}

function subtract(chipSet: ChipSet, parentId: string, box: Partial<SceneNode>) {
  return chipSet.graph.createNode('BOOLEAN_OPERATION', parentId, {
    booleanOperation: 'SUBTRACT',
    ...box
  })
}

/** A cutter in the base's kept half that a mode widens, so the boolean refits. */
function widenedNotch(chipSet: ChipSet, booleanId: string) {
  const width = modeVariable(chipSet, 'FLOAT', 5, 10)
  chipSet.graph.createNode('RECTANGLE', booleanId, {
    y: 30,
    width: 5,
    height: 5,
    boundVariables: { width: width.id }
  })
}

function halfCutBase(chipSet: ChipSet, cutter: Partial<SceneNode> = {}) {
  const shape = subtract(chipSet, chipSet.frame.id, { width: 20, height: 40 })
  chipSet.graph.createNode('RECTANGLE', shape.id, { width: 40, height: 40 })
  chipSet.graph.createNode('RECTANGLE', shape.id, { x: 20, width: 40, height: 40, ...cutter })
  widenedNotch(chipSet, shape.id)
  return shape
}

function frameAModeWidens(chipSet: ChipSet) {
  const frameWidth = modeVariable(chipSet, 'FLOAT', 100, 150)
  return chipSet.graph.createNode('FRAME', chipSet.frame.id, {
    width: 100,
    height: 40,
    boundVariables: { width: frameWidth.id }
  })
}

function square(size: number): VectorNetwork {
  const corners = [0, 1, 2, 3]
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: size, y: 0 },
      { x: size, y: size },
      { x: 0, y: size }
    ],
    segments: corners.map((start) => ({
      start,
      end: (start + 1) % corners.length,
      tangentStart: { x: 0, y: 0 },
      tangentEnd: { x: 0, y: 0 }
    })),
    regions: [{ windingRule: 'NONZERO', loops: [corners] }]
  }
}

interface MeasuredCase {
  name: string
  build: (chipSet: ChipSet) => SceneNode
  box: Box
  /** Off by under half a pixel, as a curve's tight bounds are. */
  approximate?: true
}

const cases: MeasuredCase[] = [
  {
    name: 'a subtract grows where a cutter rounds its corners',
    build: (chipSet) => {
      const radius = modeVariable(chipSet, 'FLOAT', 0, 20)
      return halfCutBase(chipSet, { boundVariables: { cornerRadius: radius.id } })
    },
    box: [0, 0, 40, 40],
    approximate: true
  },
  {
    name: 'a subtract grows where a hidden cutter leaves an ellipse to cut',
    build: (chipSet) => {
      const { graph } = chipSet
      const shown = modeVariable(chipSet, 'BOOLEAN', true, false)
      const shape = subtract(chipSet, chipSet.frame.id, { width: 30, height: 40 })
      graph.createNode('RECTANGLE', shape.id, { width: 40, height: 40 })
      graph.createNode('ELLIPSE', shape.id, { x: 20, width: 40, height: 40 })
      graph.createNode('RECTANGLE', shape.id, {
        x: 30,
        width: 30,
        height: 40,
        boundVariables: { visible: shown.id }
      })
      widenedNotch(chipSet, shape.id)
      return shape
    },
    box: [0, 0, 40, 40],
    approximate: true
  },
  {
    name: 'a subtract keeps the trim two cutters make together',
    build: (chipSet) => {
      const shape = halfCutBase(chipSet, { height: 20 })
      chipSet.graph.createNode('RECTANGLE', shape.id, { x: 20, y: 20, width: 40, height: 20 })
      return shape
    },
    box: [0, 0, 20, 40]
  },
  {
    name: 'a subtract keeps the trim a rotated cutter makes',
    build: (chipSet) => halfCutBase(chipSet, { rotation: 90 }),
    box: [0, 0, 20, 40]
  },
  {
    name: 'a subtract whose cutter trims its base keeps the trim',
    build: (chipSet) => halfCutBase(chipSet),
    box: [0, 0, 20, 40]
  },
  {
    name: 'a subtract a mode-resized frame scales keeps its trim scaled',
    build: (chipSet) => {
      const { graph } = chipSet
      const holder = frameAModeWidens(chipSet)
      const scaled = { horizontalConstraint: 'SCALE' } as const
      const shape = subtract(chipSet, holder.id, { x: 10, width: 20, height: 40, ...scaled })
      graph.createNode('ELLIPSE', shape.id, { width: 40, height: 40, ...scaled })
      graph.createNode('RECTANGLE', shape.id, { x: 20, width: 40, height: 40, ...scaled })
      return shape
    },
    box: [15, 0, 30, 40]
  },
  {
    name: 'a subtract of vectors a mode-resized frame scales takes their new paths',
    build: (chipSet) => {
      const { graph } = chipSet
      const holder = frameAModeWidens(chipSet)
      const scaled = { horizontalConstraint: 'SCALE' } as const
      const shape = subtract(chipSet, holder.id, { x: 30, width: 20, height: 40, ...scaled })
      for (const x of [-20, -40]) {
        graph.createNode('VECTOR', shape.id, {
          x,
          width: 40,
          height: 40,
          vectorNetwork: square(40),
          ...scaled
        })
      }
      return shape
    },
    box: [45, 0, 30, 40]
  },
  {
    name: 'a union grows with a swapped instance in it',
    build: (chipSet) => {
      const { graph, frame, chip } = chipSet
      const union = graph.createNode('BOOLEAN_OPERATION', frame.id, {
        booleanOperation: 'UNION',
        width: 40,
        height: 20
      })
      graph.createNode('RECTANGLE', union.id, { width: 40, height: 20 })
      graph.reparentNode(chip.id, union.id)
      graph.updateNode(chip.id, { x: 0, y: 0 })
      return union
    },
    box: [0, 0, 80, 20]
  }
]

function drawOnce(chipSet: ChipSet) {
  const { graph, editor, frame } = chipSet
  renderNodesToImage(ck, renderer, graph, editor.state.currentPageId, [frame.id], {
    scale: 1,
    format: 'PNG'
  })
}

for (const warm of [false, true]) {
  const caches = warm ? 'drawn once before' : 'never drawn'
  describe(`a boolean a mode changes, measured by the renderer, its paths ${caches}`, () => {
    for (const { name, build, box, approximate } of cases) {
      test(name, () => {
        const chipSet = boundChip()
        chipSet.editor.setCanvasKit(ck, renderer)
        const shape = build(chipSet)
        if (warm) {
          drawOnce(chipSet)
        }

        chipSet.setMode(chipSet.roomy)

        const measured = [shape.x, shape.y, shape.width, shape.height]
        if (approximate) {
          measured.forEach((value, index) => expect(value).toBeCloseTo(box[index], 0))
        } else {
          expect(measured).toEqual(box)
        }
      })
    }
  })
}

describe('a boolean a plugin changes through its API with a renderer, its paths drawn once before', () => {
  function pluginWithRoundedCutter() {
    const chipSet = boundChip()
    const figma = new FigmaAPI(chipSet.graph)
    figma.setRenderer(renderer)
    const radius = modeVariable(chipSet, 'FLOAT', 0, 20)
    const shape = halfCutBase(chipSet, { boundVariables: { cornerRadius: radius.id } })
    const notch = expectDefined(chipSet.graph.getChildren(shape.id).at(-1))
    drawOnce(chipSet)
    const variable = (id: string | undefined) =>
      expectDefined(figma.variables.getVariableById(expectDefined(id)))
    return {
      chipSet,
      figma,
      shape,
      radius: variable(radius.id),
      notchWidth: variable(notch.boundVariables.width)
    }
  }

  function expectRoundedCutterBox(shape: SceneNode) {
    expect([shape.x, shape.y, shape.height]).toEqual([0, 0, 40])
    expect(shape.width).toBeCloseTo(40, 0)
  }

  test('a mode the plugin picks', () => {
    const { chipSet, figma, shape } = pluginWithRoundedCutter()

    expectDefined(figma.getNodeById(chipSet.frame.id)).setExplicitVariableModeForCollection(
      chipSet.collection.id,
      chipSet.roomy
    )

    expectRoundedCutterBox(shape)
  })

  test('a value the plugin writes for the shown mode', () => {
    const { chipSet, shape, radius, notchWidth } = pluginWithRoundedCutter()
    radius.setValueForMode(chipSet.compact, 20)

    notchWidth.setValueForMode(chipSet.compact, 10)

    expectRoundedCutterBox(shape)
  })
})

describe('a boolean the openpencil API refits with a renderer', () => {
  function roundedCutter() {
    const chipSet = boundChip()
    const figma = new FigmaAPI(chipSet.graph, { renderer: () => renderer })
    chipSet.editor.setCanvasKit(ck, renderer)
    const shape = halfCutBase(chipSet, { cornerRadius: 20 })
    const notch = expectDefined(chipSet.graph.getChildren(shape.id).at(-1))
    return { chipSet, figma, shape, notch }
  }

  test('the bind_variable tool binding a cutter size', () => {
    const { chipSet, figma, shape, notch } = roundedCutter()
    const wide = modeVariable(chipSet, 'FLOAT', 10, 10)

    executeAtomicTool(
      chipSet.editor,
      figma,
      expectDefined(ALL_TOOLS.find((tool) => tool.name === 'bind_variable')),
      { node_id: notch.id, field: 'width', variable_id: wide.id }
    )

    expect([shape.x, shape.y, shape.height]).toEqual([0, 0, 40])
    expect(shape.width).toBeCloseTo(40, 0)
  })

  test('a formula written for a cutter size', () => {
    const { chipSet, figma, shape, notch } = roundedCutter()
    const notchWidth = expectDefined(chipSet.graph.variables.get(notch.boundVariables.width))

    new OpenPencilAPI(figma).setVariableFormula('Density', notchWidth.name, '10')

    expect([shape.x, shape.y, shape.height]).toEqual([0, 0, 40])
    expect(shape.width).toBeCloseTo(40, 0)
  })

  test('a DESIGN.md front matter that sets a cutter size', async () => {
    const { chipSet, figma, shape, notch } = roundedCutter()
    const notchWidth = expectDefined(chipSet.graph.variables.get(notch.boundVariables.width))
    const front = `---\nname: Density\nspacing:\n  "${notchWidth.name}": 10px\n---\n\n# Sizes\n`

    await new OpenPencilAPI(figma).createSpec(front, { designSystem: true })

    expect(notchWidth.valuesByMode[chipSet.compact]).toBe(10)
    expect([shape.x, shape.y, shape.height]).toEqual([0, 0, 40])
    expect(shape.width).toBeCloseTo(40, 0)
  })
})
