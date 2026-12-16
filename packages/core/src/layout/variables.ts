import { compact, pick } from 'es-toolkit'

import type { ConstraintType, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { SIZE_FIELDS } from '@open-pencil/scene-graph/fields'
import {
  fitEnclosingGroups,
  type GroupFit,
  type GroupFitOptions
} from '@open-pencil/scene-graph/group-bounds'
import { hasInstanceOverride, writeChanged } from '@open-pencil/scene-graph/instances'
import {
  enforcedAspectRatio,
  layoutSizing,
  type LayoutSizingAxis
} from '@open-pencil/scene-graph/layout'
import { FITTED_CONTAINER_TYPES } from '@open-pencil/scene-graph/node-defaults'
import type { Rect, Size } from '@open-pencil/scene-graph/primitives'
import {
  computeConstrainedResizeChanges,
  resizedGeometryChanges,
  sharedResizeSnapshot,
  type ResizeSnapshot
} from '@open-pencil/scene-graph/resize'
import {
  reconcileVariableBindingUpdates,
  type BindingScope
} from '@open-pencil/scene-graph/variables'

import { computeLayout, computeSubtreeLayouts } from '#core/layout'
import { operandBooleanBounds } from '#core/layout/boolean-bounds'
import { textAutoResizeChanges } from '#core/layout/text/auto-resize'

import { measurePropertyText } from './property-text'

/**
 * Binding evaluation is derived work, not an additional history entry. The scope names what
 * changed, so only the layers that change can reach are resolved and laid out again.
 */
export function reconcileVariableLayouts(
  graph: SceneGraph,
  scope: BindingScope,
  measuring: GroupFitOptions = {}
): void {
  withBoxesBefore(graph, (boxesBefore) => reconcile(graph, scope, measuring, boxesBefore))
}

/**
 * `measuring` comes from a host whose renderer measures a boolean's result; without one a boolean
 * takes a box from its operands' boxes.
 */
function reconcile(
  graph: SceneGraph,
  scope: BindingScope,
  measuring: GroupFitOptions,
  boxesBefore: ReadonlyMap<string, Rect>
): void {
  const { updates, sizesBefore, swapped } = bindingUpdatesWithSizesBefore(graph, scope)
  if (updates.size === 0 && swapped.size === 0) {
    return
  }
  const groupFit = measuring.booleanBounds ? measuring : operandBooleanBounds(graph, boxesBefore)
  graph.withLayoutMutations(() => {
    const resizedByLayout = layersInGroupsResizedBy(graph, () => {
      resizeAutoResizingText(graph, updates)
      placeLayersOfResized(graph, { updates, sizesBefore, swapped, groupFit })
      layOutChangedLayers(graph, new Set(updates.keys()))
    })
    const resizedByBindings = [...updates.keys()].filter(
      (id) => resizedSince(graph, id, sizesBefore.get(id)) && insideFittedContainer(graph, id)
    )
    fitGroupsUpTheTree(graph, [...swapped, ...resizedByBindings, ...resizedByLayout], groupFit)
  })
}

/** Each pass fits groups above the last, so the passes stop within the deepest layer's depth. */
function fitGroupsUpTheTree(
  graph: SceneGraph,
  resizedLayers: readonly string[],
  groupFit: GroupFitOptions
): void {
  const depth = depthOf(graph)
  const passes = resizedLayers.reduce((deepest, id) => Math.max(deepest, depth(id)), 0)
  let resized = resizedLayers
  for (let pass = 0; pass < passes && resized.length > 0; pass++) {
    const parentIds = compact(resized.map((id) => graph.getNode(id)?.parentId))
    const fit = fitEnclosingGroups(graph, parentIds, groupFit)
    if (!fit) {
      return
    }
    resized = layersInGroupsResizedBy(graph, () =>
      layOutChangedLayers(graph, fittedContainers(graph, fit))
    )
  }
}

function fittedContainers(graph: SceneGraph, fit: GroupFit): Set<string> {
  return new Set([...fit.before.keys()].filter((id) => isFittedContainer(graph.getNode(id))))
}

function layersInGroupsResizedBy(graph: SceneGraph, write: () => void): string[] {
  const { boxesBefore } = withBoxesBefore(graph, write)
  return [...boxesBefore]
    .filter(([id, before]) => resizedSince(graph, id, before) && insideFittedContainer(graph, id))
    .map(([id]) => id)
}

function resizedSince(graph: SceneGraph, id: string, before: Size | undefined): boolean {
  const node = graph.getNode(id)
  return !!node && !!before && (node.width !== before.width || node.height !== before.height)
}

function isFittedContainer(node: SceneNode | undefined): boolean {
  return !!node && FITTED_CONTAINER_TYPES.has(node.type)
}

/** The resize plan fits a boolean to its operands' union, which only a union or exclusion draws. */
function booleanResizedByPlan(layer: SceneNode, written: Partial<SceneNode>): boolean {
  return layer.type === 'BOOLEAN_OPERATION' && SIZE_FIELDS.some((side) => side in written)
}

function insideFittedContainer(graph: SceneGraph, id: string): boolean {
  const parentId = graph.getNode(id)?.parentId
  return !!parentId && isFittedContainer(graph.getNode(parentId))
}

/** Runs `write`, keeping the box each layer it changes had before, in its parent's space then. */
function withBoxesBefore<T>(
  graph: SceneGraph,
  write: (boxesBefore: ReadonlyMap<string, Rect>) => T
) {
  const boxesBefore = new Map<string, Rect>()
  const stopObserving = graph.observeNodeChanges({
    before: (node) => {
      if (!boxesBefore.has(node.id)) {
        boxesBefore.set(node.id, pick(node, ['x', 'y', 'width', 'height']))
      }
    },
    created: () => undefined
  })
  try {
    return { result: write(boxesBefore), boxesBefore }
  } finally {
    stopObserving()
  }
}

function bindingUpdatesWithSizesBefore(graph: SceneGraph, scope: BindingScope) {
  const swapped = new Set<string>()
  const { result: updates, boxesBefore: sizesBefore } = withBoxesBefore(graph, () =>
    reconcileVariableBindingUpdates(graph, scope, {
      onVariantSwap: (instanceId, reapplied) => {
        swapped.add(instanceId)
        for (const definition of reapplied) {
          measurePropertyText(graph, instanceId, definition)
        }
      }
    })
  )
  return { updates, sizesBefore, swapped }
}

interface BindingPass {
  updates: ReadonlyMap<string, Partial<SceneNode>>
  sizesBefore: ReadonlyMap<string, Size>
  swapped: ReadonlySet<string>
  groupFit: GroupFitOptions
}

function placeLayersOfResized(graph: SceneGraph, pass: BindingPass): void {
  const depth = depthOf(graph)
  const levels: Map<string, Size>[] = []
  const placeLater = (id: string, before: Size) => {
    while (levels.length <= depth(id)) {
      levels.push(new Map())
    }
    const level = levels[depth(id)]
    if (!level.has(id)) {
      level.set(id, before)
    }
  }
  const placeFrom = (node: SceneNode, before: Size) => placeLater(node.id, before)
  for (const id of pass.updates.keys()) {
    const node = graph.getNode(id)
    const before = pass.sizesBefore.get(id)
    if (node && before && !pass.swapped.has(id)) {
      placeFrom(node, before)
    }
  }
  for (const level of levels) {
    for (const [id, before] of level) {
      const node = graph.getNode(id)
      if (!node) {
        continue
      }
      const placedFrom = sizeBeforeOnOwnAxes(graph, node, before)
      if (resizedWithArea(placedFrom, node)) {
        placeOwnLayers(graph, pass, id, placedFrom, placeFrom)
      }
    }
  }
}

/**
 * The size a layer's layers were placed for, on the axes it sizes itself. On an axis that layout
 * sizes, Hug or Fill, layout sets the size again whatever a binding or a constraint writes, and
 * places the layers itself.
 */
function sizeBeforeOnOwnAxes(graph: SceneGraph, node: SceneNode, before: Size): Size {
  const setByLayout = (axis: LayoutSizingAxis) => layoutSizing(graph, node, axis) !== 'FIXED'
  return {
    width: setByLayout('HORIZONTAL') ? node.width : before.width,
    height: setByLayout('VERTICAL') ? node.height : before.height
  }
}

function placeOwnLayers(
  graph: SceneGraph,
  pass: BindingPass,
  id: string,
  before: Size,
  placeFrom: (node: SceneNode, before: Size) => void
): void {
  const node = graph.getNode(id)
  if (!node || node.childIds.length === 0) {
    return
  }
  const fixedSides = (layer: SceneNode) => sidesBindingsFix(graph, pass, layer)
  const placed = layersAsBeforeBindings(graph, pass, node, fixedSides)
  const plan = computeConstrainedResizeChanges(
    asBindingsFixThem(
      graph,
      fixedSides,
      (layer) => sidesBindingsPin(graph, pass, layer),
      (layer) =>
        bindingsKeepRatio(layer, fixedSides(layer), pass.sizesBefore.get(layer.id) ?? layer)
    ),
    id,
    before,
    node,
    placed
  )
  const groupsToRefit = new Set<string>()
  for (const [layerId, change] of plan) {
    const layer = graph.getNode(layerId)
    if (!layer) {
      continue
    }
    const size = { width: layer.width, height: layer.height }
    const written = writeChanged(
      graph,
      layerId,
      keepingFixedSides(layer, change, fixedSides(layer))
    )
    const remeasured = remeasureWrappedText(graph, layer, written)
    if ((fixedSides(layer).length > 0 || remeasured) && layer.parentId) {
      groupsToRefit.add(layer.parentId)
    }
    if (booleanResizedByPlan(layer, written)) {
      groupsToRefit.add(layer.id)
    }
    if (placesOwnLayers(layer)) {
      placeFrom(layer, size)
    }
  }
  fitEnclosingGroups(graph, groupsToRefit, pass.groupFit)
}

type Side = (typeof SIZE_FIELDS)[number]

/**
 * The sides bindings set: a bound side, the side a locked ratio sizes from it, and the sides of an
 * instance a mode swapped that take its variant's size as in Figma.
 */
function sidesBindingsFix(graph: SceneGraph, pass: BindingPass, layer: SceneNode): Side[] {
  const written = pass.updates.get(layer.id) ?? {}
  return SIZE_FIELDS.filter(
    (side) =>
      takesVariantSize(graph, pass, layer, side) ||
      boundToVariable(graph, layer, side) ||
      side in written
  )
}

function takesVariantSize(
  graph: SceneGraph,
  pass: BindingPass,
  layer: SceneNode,
  side: Side
): boolean {
  return pass.swapped.has(layer.id) && !hasInstanceOverride(graph, layer.id, side)
}

function boundToVariable(graph: SceneGraph, layer: SceneNode, side: Side): boolean {
  return (
    side in layer.boundVariables &&
    !hasInstanceOverride(graph, layer.id, side) &&
    graph.resolveNumberVariableForNode(layer.id, layer.boundVariables[side]) !== undefined
  )
}

/** A side that follows a locked ratio still stretches first, as Figma sizes it after placing. */
function sidesBindingsPin(graph: SceneGraph, pass: BindingPass, layer: SceneNode): Side[] {
  return SIZE_FIELDS.filter(
    (side) => takesVariantSize(graph, pass, layer, side) || boundToVariable(graph, layer, side)
  )
}

/**
 * Figma places a layer by its constraints from the box it had before its bindings resized it, and
 * the bindings then set their sides again; a binding resizes from the top left, so only the size
 * differs from that box.
 */
function layersAsBeforeBindings(
  graph: SceneGraph,
  pass: BindingPass,
  parent: SceneNode,
  fixedSides: (layer: SceneNode) => Side[]
): Map<string, ResizeSnapshot> {
  const placed = new Map<string, ResizeSnapshot>()
  const collect = (container: SceneNode) => {
    for (const childId of container.childIds) {
      const child = graph.getNode(childId)
      if (!child) {
        continue
      }
      const sizeBeforeBindings = fixedSides(child).length > 0 ? pass.sizesBefore.get(childId) : null
      placed.set(childId, { ...sharedResizeSnapshot(child), ...sizeBeforeBindings })
      if (FITTED_CONTAINER_TYPES.has(child.type)) {
        collect(child)
      }
    }
  }
  collect(parent)
  return placed
}

/**
 * The graph as placement sees it: a side a binding sets does not stretch, so a layer stretched on
 * it keeps its place, as Figma keeps it, and never turns over. A locked ratio holds only where the
 * bindings set both sides to it: Figma sizes the side they leave, or the side breaking the ratio,
 * from the ratio, which this document does not, so keeping it would move the layer on every switch.
 */
function asBindingsFixThem(
  graph: SceneGraph,
  fixedSides: (layer: SceneNode) => Side[],
  pinnedSides: (layer: SceneNode) => Side[],
  keepsRatio: (layer: SceneNode) => boolean
) {
  return {
    rootId: graph.rootId,
    getNode: (id: string) => {
      const node = graph.getNode(id)
      const sides = node ? fixedSides(node) : []
      if (!node || sides.length === 0) {
        return node
      }
      const pinned = (side: Side, constraint: ConstraintType) =>
        pinnedSides(node).includes(side) && constraint === 'STRETCH' ? 'MIN' : constraint
      return {
        ...node,
        horizontalConstraint: pinned('width', node.horizontalConstraint),
        verticalConstraint: pinned('height', node.verticalConstraint),
        targetAspectRatio: keepsRatio(node) ? node.targetAspectRatio : null
      }
    }
  }
}

function bindingsKeepRatio(layer: SceneNode, sides: Side[], placedFrom: Size): boolean {
  const ratio = enforcedAspectRatio(layer)
  const holds = (size: Size) =>
    ratio !== null && Math.abs(size.width - size.height * ratio) < RATIO_TOLERANCE
  return sides.length === SIZE_FIELDS.length && holds(layer) && holds(placedFrom)
}

/** Sizes resolved from bindings in 32-bit floats, as Figma stores them, round the ratio slightly. */
const RATIO_TOLERANCE = 1e-3

function remeasureWrappedText(
  graph: SceneGraph,
  layer: SceneNode,
  written: Partial<SceneNode>
): boolean {
  if (layer.textAutoResize !== 'HEIGHT' || written.width === undefined) {
    return false
  }
  const remeasured = writeChanged(graph, layer.id, textAutoResizeChanges(graph, layer, written))
  return Object.keys(remeasured).length > 0
}

function placesOwnLayers(layer: SceneNode): boolean {
  return layer.childIds.length > 0 && !FITTED_CONTAINER_TYPES.has(layer.type)
}

const FLIP_OF_SIDE = { width: 'flipX', height: 'flipY' } as const

function keepingFixedSides(
  layer: SceneNode,
  change: Partial<SceneNode>,
  fixedSides: Side[]
): Partial<SceneNode> {
  if (fixedSides.length === 0) {
    return change
  }
  const sizeOf = (side: Side) =>
    fixedSides.includes(side) ? layer[side] : (change[side] ?? layer[side])
  const width = sizeOf('width')
  const height = sizeOf('height')
  const freeFlips = SIZE_FIELDS.filter((side) => !fixedSides.includes(side)).map(
    (side) => FLIP_OF_SIDE[side]
  )
  return {
    ...pick(change, ['x', 'y', ...freeFlips]),
    width,
    height,
    ...resizedGeometryChanges(layer, layer, width, height)
  }
}

function resizedWithArea(before: Size, after: Size): boolean {
  const hasArea = (size: Size) => size.width > 0 && size.height > 0
  const resized = before.width !== after.width || before.height !== after.height
  return resized && hasArea(before) && hasArea(after)
}

function resizeAutoResizingText(
  graph: SceneGraph,
  updates: ReadonlyMap<string, Partial<SceneNode>>
): void {
  for (const [id, changes] of updates) {
    const resized = textAutoResizeChanges(graph, graph.getNode(id), changes)
    if (Object.keys(resized).length > 0) {
      graph.updateNode(id, resized)
    }
  }
}

function layOutChangedLayers(graph: SceneGraph, changed: ReadonlySet<string>): void {
  const containing = containingLayers(graph, changed)
  const isInsideChanged = insideAnyOf(graph, changed)
  const relaidInstances = new Set([...changed, ...containing])
  for (const id of changed) {
    if (!isInsideChanged(id)) {
      computeSubtreeLayouts(graph, id, relaidInstances)
    }
  }
  const depth = depthOf(graph)
  const surrounding = [...containing]
    .filter((id) => !changed.has(id) && !isInsideChanged(id))
    .sort((a, b) => depth(b) - depth(a))
  for (const id of surrounding) {
    computeLayout(graph, id)
  }
}

function containingLayers(graph: SceneGraph, ids: Iterable<string>): Set<string> {
  const containing = new Set<string>()
  for (const id of ids) {
    let parentId = graph.getNode(id)?.parentId
    while (parentId && !containing.has(parentId)) {
      containing.add(parentId)
      parentId = graph.getNode(parentId)?.parentId
    }
  }
  return containing
}

function insideAnyOf(graph: SceneGraph, ids: ReadonlySet<string>): (id: string) => boolean {
  const known = new Map<string, boolean>()
  function isInside(id: string): boolean {
    const parentId = graph.getNode(id)?.parentId
    if (!parentId) {
      return false
    }
    const cached = known.get(parentId)
    if (cached !== undefined) {
      return cached
    }
    const inside = ids.has(parentId) || isInside(parentId)
    known.set(parentId, inside)
    return inside
  }
  return isInside
}

function depthOf(graph: SceneGraph): (id: string) => number {
  const known = new Map<string, number>()
  function depth(id: string): number {
    const cached = known.get(id)
    if (cached !== undefined) {
      return cached
    }
    const parentId = graph.getNode(id)?.parentId
    const result = parentId ? depth(parentId) + 1 : 0
    known.set(id, result)
    return result
  }
  return depth
}
