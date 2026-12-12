import { pick } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import {
  intersectVisualBounds,
  rectToVisualBounds,
  visualBoundsToRect,
  type VisualBounds
} from '@open-pencil/scene-graph/geometry'
import type { GroupFitOptions } from '@open-pencil/scene-graph/group-bounds'
import { isEmptyBoolean } from '@open-pencil/scene-graph/layout'
import type { Rect } from '@open-pencil/scene-graph/primitives'

/**
 * Group fit options for layout, which has no renderer to measure a boolean's result: a box from
 * its operands' boxes that the drawn result never exceeds. A union or exclusion covers every
 * operand, a subtraction its base less the edges its cutters trimmed, an intersection the overlap
 * of all; with no overlap the operands' box stays, as the renderer's measure keeps it for an empty
 * result. `boxesBefore` holds each layer's box before this change, in its parent's space then.
 */
export function operandBooleanBounds(
  graph: SceneGraph,
  boxesBefore: ReadonlyMap<string, Rect>
): GroupFitOptions {
  return {
    booleanBounds: (boolean) => {
      const parentId = boolean.parentId
      if (!parentId) {
        return null
      }
      const operands = graph.getChildren(boolean.id).filter(drawsShape)
      if (operands.length === 0) {
        return boxOf(boolean)
      }
      const operandBoxes = operands.map((operand) =>
        getAxisAlignedBoundsInParent([operand], parentId, graph)
      )
      if (boolean.booleanOperation === 'SUBTRACT') {
        const [base, ...cutters] = operands
        return trimmedBase({ boolean, base, cutters, baseBox: operandBoxes[0], boxesBefore })
      }
      if (boolean.booleanOperation === 'INTERSECT') {
        return overlapOf(operandBoxes)
      }
      return null
    }
  }
}

function drawsShape(operand: SceneNode): boolean {
  return operand.visible && !isEmptyBoolean(operand)
}

function boxOf(node: SceneNode): Rect {
  return pick(node, ['x', 'y', 'width', 'height'])
}

function isTransformed(node: SceneNode): boolean {
  return node.rotation !== 0 || node.flipX || node.flipY
}

function overlapOf(boxes: Rect[]): Rect | null {
  let overlap: VisualBounds | null = null
  for (const [index, box] of boxes.entries()) {
    const bounds = rectToVisualBounds(box)
    overlap = index === 0 ? bounds : overlap && intersectVisualBounds(overlap, bounds)
  }
  return overlap && visualBoundsToRect(overlap)
}

interface Subtraction {
  boolean: SceneNode
  base: SceneNode
  cutters: SceneNode[]
  baseBox: Rect
  boxesBefore: ReadonlyMap<string, Rect>
}

/** Insets of the result inside its base, as fractions of the base's size. */
type Trim = Record<Edge, number>
type Edge = 'left' | 'top' | 'right' | 'bottom'

const EDGES: readonly Edge[] = ['left', 'top', 'right', 'bottom']

interface CutterPlace {
  before: Rect
  changed: boolean
}

/**
 * The base's box less the edges the result's box left out before this change, scaled with the
 * base. An edge stays trimmed only where a cutter that kept its place on the base spans it, so a
 * stale box trims nothing, and no cutter that changed reached it, since that one may uncover it.
 */
function trimmedBase({ boolean, base, cutters, baseBox, boxesBefore }: Subtraction): Rect {
  const before = (node: SceneNode) => boxesBefore.get(node.id) ?? boxOf(node)
  const baseBefore = before(base)
  if (
    isTransformed(base) ||
    cutters.some(isTransformed) ||
    baseBefore.width <= 0 ||
    baseBefore.height <= 0
  ) {
    return baseBox
  }
  const places: CutterPlace[] = cutters.map((cutter) => {
    const placeBefore = onBase(before(cutter), baseBefore)
    return {
      before: placeBefore,
      changed: !samePlace(placeBefore, onBase(boxOf(cutter), boxOf(base)))
    }
  })
  const trim = trimInside(before(boolean), baseBefore)
  for (const edge of EDGES) {
    const strip = stripOf(edge, trim)
    const spanned = places.some((place) => !place.changed && spans(place.before, strip))
    const reached = places.some((place) => place.changed && overlaps(place.before, strip))
    if (!spanned || reached) {
      trim[edge] = 0
    }
  }
  const trimmed = {
    x: baseBox.x + trim.left * baseBox.width,
    y: baseBox.y + trim.top * baseBox.height,
    width: baseBox.width * (1 - trim.left - trim.right),
    height: baseBox.height * (1 - trim.top - trim.bottom)
  }
  return trimmed.width > 0 && trimmed.height > 0 ? trimmed : baseBox
}

/** The boolean's box was in its parent's space and the base's in the boolean's. */
function trimInside(booleanBox: Rect, baseInBoolean: Rect): Trim {
  const share = (inset: number, size: number) => Math.max(0, inset) / size
  const { width, height } = baseInBoolean
  return {
    left: share(-baseInBoolean.x, width),
    top: share(-baseInBoolean.y, height),
    right: share(baseInBoolean.x + width - booleanBox.width, width),
    bottom: share(baseInBoolean.y + height - booleanBox.height, height)
  }
}

/** `box` in units of `base`'s size, from its corner. */
function onBase(box: Rect, base: Rect): Rect {
  return {
    x: (box.x - base.x) / base.width,
    y: (box.y - base.y) / base.height,
    width: box.width / base.width,
    height: box.height / base.height
  }
}

function stripOf(edge: Edge, trim: Trim): Rect {
  const strips: Record<Edge, Rect> = {
    left: { x: 0, y: 0, width: trim.left, height: 1 },
    right: { x: 1 - trim.right, y: 0, width: trim.right, height: 1 },
    top: { x: 0, y: 0, width: 1, height: trim.top },
    bottom: { x: 0, y: 1 - trim.bottom, width: 1, height: trim.bottom }
  }
  return strips[edge]
}

const PLACE_TOLERANCE = 1e-6

function samePlace(a: Rect, b: Rect): boolean {
  return (['x', 'y', 'width', 'height'] as const).every(
    (key) => Math.abs(a[key] - b[key]) <= PLACE_TOLERANCE
  )
}

function spans(box: Rect, strip: Rect): boolean {
  return (
    box.x <= strip.x + PLACE_TOLERANCE &&
    box.y <= strip.y + PLACE_TOLERANCE &&
    box.x + box.width >= strip.x + strip.width - PLACE_TOLERANCE &&
    box.y + box.height >= strip.y + strip.height - PLACE_TOLERANCE
  )
}

function overlaps(box: Rect, strip: Rect): boolean {
  return (
    box.x < strip.x + strip.width &&
    strip.x < box.x + box.width &&
    box.y < strip.y + strip.height &&
    strip.y < box.y + box.height
  )
}
