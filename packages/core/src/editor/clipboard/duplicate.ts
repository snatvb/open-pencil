import { compact, zip } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedBoundsInParent } from '@open-pencil/scene-graph/coordinate'
import {
  createInstanceLike,
  shownMainComponent,
  takenCopyOverrides
} from '@open-pencil/scene-graph/instances'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { linkClonedTrees, remapCopiedReferences } from '@open-pencil/scene-graph/transfer'

import { prepareSlotEdits } from '#core/editor/components/slots'
import {
  copyPlace,
  inTreeOrder,
  moveCopyToPlace,
  stackAbove,
  stackAboveInstances,
  type CopyBesideInstance,
  type CopyPlace
} from '#core/editor/components/slots/copy-place'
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

function layerIdsIn(graph: SceneGraph, rootId: string): string[] {
  return [rootId, ...graph.flattenTree(rootId).map(({ node }) => node.id)]
}

/**
 * Puts instances in `clone`, a clone of `source`, in place of the copies of components an instance
 * shows in `source`, as copying them on their own gives. What `clone` links to follows them there.
 */
function showComponentsInCopy(graph: SceneGraph, source: SceneNode, clone: SceneNode): void {
  const aliases = new Map<string, string>()
  replaceShownComponents(graph, source, clone, aliases)
  if (aliases.size > 0) {
    const kept = layerIdsIn(graph, clone.id).map((id) => [id, id] as const)
    remapCopiedReferences(graph, new Map(kept), { aliases })
  }
}

function replaceShownComponents(
  graph: SceneGraph,
  source: SceneNode,
  clone: SceneNode,
  replacements: Map<string, string>
): void {
  if (source.type === 'INSTANCE') {
    return
  }
  const clonedChildren = graph.getChildren(clone.id)
  for (const [index, child] of graph.getChildren(source.id).entries()) {
    const main = shownMainComponent(graph, child)
    if (!main) {
      replaceShownComponents(graph, child, clonedChildren[index], replacements)
      continue
    }
    const overrides = takenCopyOverrides(graph, child, main)
    const instance = createInstanceLike(graph, main.id, clone.id, child, overrides)
    if (instance) {
      const replacedIds = layerIdsIn(graph, clonedChildren[index].id)
      for (const [replaced, id] of zip(replacedIds, layerIdsIn(graph, instance.id))) {
        if (replaced && id) {
          replacements.set(replaced, id)
        }
      }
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
    const overrides = takenCopyOverrides(ctx.graph, node, main)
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

/** Links the copies of layers copied together; an instance of a duplicated main is no copy of it. */
function linkCopies(
  graph: SceneGraph,
  pairs: ReadonlyArray<{ source: SceneNode; copy: SceneNode }>
): void {
  const clones = pairs.filter(({ source, copy }) => source.type === copy.type)
  linkClonedTrees(
    graph,
    clones.map(({ source, copy }) => ({ sourceId: source.id, cloneId: copy.id }))
  )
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
    // Copy in stacking order, not selection order, so the copies stack as their originals do.
    const topLevel = inTreeOrder(
      ctx.graph,
      selectedNodes.filter((n) => !n.parentId || !selectedSet.has(n.parentId)),
      (node) => node
    )
    const parents = topLevel.map(
      (node) => copyPlace(ctx.graph, node)?.parentId ?? ctx.state.currentPageId
    )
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
    const copiesByParent = new Map<string, { ids: string[]; topmost: SceneNode }>()
    const pairs: Array<{ source: SceneNode; copy: SceneNode }> = []
    const placed: Rect[] = []
    for (const node of topLevel) {
      const place = copyPlace(ctx.graph, node)
      if (!place) continue
      const { parentId, above } = place
      const position =
        topLevel.length === 1 && above === node
          ? placement.duplicatePosition(node, placed)
          : { x: node.x, y: node.y }
      const clone = duplicateTo(node, place, position)
      if (!clone) continue
      const { ids } = copiesByParent.get(parentId) ?? { ids: [] }
      copiesByParent.set(parentId, { ids: [...ids, clone.id], topmost: above })
      placed.push(getAxisAlignedBoundsInParent([clone], parentId, ctx.graph))
      newRootIds.push(clone.id)
      pairs.push({ source: node, copy: clone })
    }
    linkCopies(ctx.graph, pairs)

    // Figma stacks the copies directly above the topmost layer they copy, in their own order,
    // not on top of everything in the parent.
    for (const { ids, topmost } of copiesByParent.values()) {
      stackAbove(ctx.graph, ids, topmost)
    }
    if (newRootIds.length === 0) return
    // A copy joins its parent's flow and a hugging parent resizes.
    ctx.runLayoutForParents(parents)
    ctx.setSelectedIds(new Set(newRootIds))
  }

  function duplicateTo(node: SceneNode, place: CopyPlace, position: Vector): SceneNode | null {
    const copy = duplicateNode(ctx, node, node.parentId ?? place.parentId, position)
    if (copy) {
      moveCopyToPlace(ctx.graph, copy, node, place)
    }
    return copy
  }

  /**
   * Copies layers for a drag to carry off, each where its original is drawn. The caller records
   * the edit with `commitDuplicateMove`.
   */
  function duplicateForDrag(nodes: readonly SceneNode[]): SceneNode[] {
    const besideInstance: CopyBesideInstance[] = []
    const pairs = nodes.flatMap((source) => {
      const place = copyPlace(ctx.graph, source)
      const copy = place && duplicateTo(source, place, { x: source.x, y: source.y })
      if (copy && place.above !== source) {
        besideInstance.push({ copyId: copy.id, source, above: place.above })
      }
      return copy ? [{ source, copy }] : []
    })
    linkCopies(ctx.graph, pairs)
    stackAboveInstances(ctx.graph, besideInstance)
    return pairs.map(({ copy }) => copy)
  }

  return {
    duplicateSelected,
    duplicateForDrag,
    duplicateNode: (node: SceneNode, parentId: string, position: Vector) =>
      duplicateNode(ctx, node, parentId, position)
  }
}
