import { compact } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import {
  createInstanceLike,
  shownCopyOverrides,
  shownMainComponent
} from '@open-pencil/scene-graph/instances'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { prepareSlotEdits } from '#core/editor/components/slots'
import { recordEdit } from '#core/editor/history/edit'
import type { EditorContext } from '#core/editor/types'

import type { createClipboardPlacementActions } from './placement'

/** Whether a copy of the component under `parentId` is an instance of it: anywhere but a set. */
export function copiesAsInstance(
  graph: SceneGraph,
  componentId: string,
  parentId: string
): boolean {
  return (
    graph.getNode(componentId)?.type === 'COMPONENT' &&
    graph.getNode(parentId)?.type !== 'COMPONENT_SET'
  )
}

/**
 * Puts instances in `clone`, a clone of `source`, in place of the copies of components an instance
 * shows in `source`, as copying them on their own gives.
 */
function showComponentsInCopy(graph: SceneGraph, source: SceneNode, clone: SceneNode): void {
  if (source.type === 'INSTANCE') {
    return
  }
  const clonedChildren = graph.getChildren(clone.id)
  for (const [index, child] of graph.getChildren(source.id).entries()) {
    const main = shownMainComponent(graph, child)
    if (!main) {
      showComponentsInCopy(graph, child, clonedChildren[index])
      continue
    }
    const overrides = shownCopyOverrides(graph, child, main)
    const instance = createInstanceLike(graph, main.id, clone.id, child, overrides)
    if (instance) {
      graph.deleteNode(clonedChildren[index].id)
      graph.insertChildAt(instance.id, clone.id, index)
    }
  }
}

/**
 * A copy of the layer under the same parent, keeping its name as Figma does. A main component
 * outside a component set duplicates as an instance of itself, and the copy of one an instance
 * shows as an instance of the main component with what is overridden on it.
 */
function duplicateNode(
  ctx: Pick<EditorContext, 'graph'>,
  node: SceneNode,
  parentId: string,
  position: Vector
): SceneNode | null {
  const main = shownMainComponent(ctx.graph, node)
  if (main) {
    const overrides = shownCopyOverrides(ctx.graph, node, main)
    return createInstanceLike(ctx.graph, main.id, parentId, { ...node, ...position }, overrides)
  }
  if (copiesAsInstance(ctx.graph, node.id, parentId)) {
    return ctx.graph.createInstance(node.id, parentId, { name: node.name, ...position })
  }
  const clone = ctx.graph.cloneTree(node.id, parentId, { name: node.name, ...position })
  if (clone) {
    showComponentsInCopy(ctx.graph, node, clone)
  }
  return clone
}

export function createDuplicateActions(
  ctx: EditorContext,
  placement: Pick<ReturnType<typeof createClipboardPlacementActions>, 'duplicatePosition'>
) {
  function duplicateSelected(selectedNodes: SceneNode[]) {
    // One undo step for the copies and any slot they claim.
    ctx.undo.runBatch('Duplicate', () => duplicateLayers(selectedNodes))
  }

  function duplicateLayers(selectedNodes: SceneNode[]) {
    const selectedSet = new Set(selectedNodes.map((n) => n.id))
    const stackIndex = (node: SceneNode) =>
      ctx.graph.getNode(node.parentId ?? ctx.state.currentPageId)?.childIds.indexOf(node.id) ?? -1
    // Copy in stacking order, not selection order, so the copies stack as their originals do.
    const topLevel = selectedNodes
      .filter((n) => !n.parentId || !selectedSet.has(n.parentId))
      .sort((a, b) => stackIndex(a) - stackIndex(b))
    const parents = topLevel.map((node) => node.parentId ?? ctx.state.currentPageId)
    const currentId = prepareSlotEdits(ctx, parents)
    if (!currentId) return
    recordEdit(ctx, { label: 'Duplicate', selection: 'restore' }, () =>
      duplicateInto(
        compact(topLevel.map((node) => ctx.graph.getNode(currentId(node.id)))),
        parents.map(currentId)
      )
    )
  }

  function duplicateInto(topLevel: readonly SceneNode[], parents: readonly string[]) {
    const newRootIds: string[] = []
    // The topmost layer each parent's copies came from.
    const topSource = new Map<string, number>()

    const placed: Rect[] = []
    for (const node of topLevel) {
      const parentId = node.parentId ?? ctx.state.currentPageId
      const position =
        topLevel.length === 1 ? placement.duplicatePosition(node, placed) : { x: node.x, y: node.y }
      const sourceIndex = ctx.graph.getNode(parentId)?.childIds.indexOf(node.id) ?? -1
      const clone = duplicateNode(ctx, node, parentId, position)
      if (!clone) continue
      topSource.set(parentId, Math.max(topSource.get(parentId) ?? -1, sourceIndex))
      placed.push(getAxisAlignedBoundsInParent([clone], parentId, ctx.graph))
      newRootIds.push(clone.id)
    }

    // Figma stacks the copies directly above the topmost layer they copy, in their own order,
    // not on top of everything in the parent.
    const stacked = new Map<string, number>()
    const stacking = newRootIds.flatMap((id) => {
      const parentId = ctx.graph.getNode(id)?.parentId
      const top = parentId ? topSource.get(parentId) : undefined
      if (!parentId || top === undefined || top < 0) return []
      const offset = stacked.get(parentId) ?? 0
      stacked.set(parentId, offset + 1)
      return [{ id, parentId, index: top + 1 + offset }]
    })
    for (const { id, parentId, index } of stacking) ctx.graph.insertChildAt(id, parentId, index)
    if (newRootIds.length === 0) return
    // A copy joins its parent's flow and a hugging parent resizes.
    ctx.runLayoutForParents(parents)
    ctx.setSelectedIds(new Set(newRootIds))
  }

  return {
    duplicateSelected,
    duplicateNode: (node: SceneNode, parentId: string, position: Vector) =>
      duplicateNode(ctx, node, parentId, position)
  }
}
