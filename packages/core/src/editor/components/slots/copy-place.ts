import { groupBy } from 'es-toolkit'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  componentPropertyDefinitions,
  moveLayers,
  unbindLayerProperties
} from '@open-pencil/scene-graph/components'

import { acceptingParent } from './index'

export interface CopyPlace {
  readonly parentId: string
  readonly above: SceneNode
}

/**
 * Where a copy of `source` goes, as Figma desktop 126 places one: right above it, or right above
 * the outermost instance around it whose layers come from its component. A slot takes copies, so
 * an instance in one keeps them there.
 */
export function copyPlace(graph: SceneGraph, source: SceneNode): CopyPlace | null {
  if (!source.parentId) {
    return null
  }
  const parentId = acceptingParent({ graph }, source.parentId)
  const above = graph.closest(source.id, (node) => node.parentId === parentId)
  return above ? { parentId, above } : null
}

/** Unbinds a copy taken out of the instances under `parentId` from the properties of their components. */
export function unbindFromExitedInstances(
  graph: SceneGraph,
  copyId: string,
  source: SceneNode,
  parentId: string
): void {
  let layer: SceneNode | undefined = source
  while (layer?.parentId && layer.parentId !== parentId) {
    layer = graph.getNode(layer.parentId)
    if (layer?.type === 'INSTANCE') {
      unbindLayerProperties(graph, copyId, componentPropertyDefinitions(graph, layer))
    }
  }
}

/** Moves a copy made beside `source` to its place, where it stays as it is drawn on the canvas. */
export function moveCopyToPlace(
  graph: SceneGraph,
  copy: SceneNode,
  source: SceneNode,
  { parentId }: CopyPlace
): void {
  if (copy.parentId === parentId) {
    return
  }
  unbindFromExitedInstances(graph, copy.id, source, parentId)
  moveLayers(graph, [copy.id], parentId)
}

export function stackAbove(graph: SceneGraph, ids: readonly string[], above: SceneNode): void {
  const { parentId } = above
  if (!parentId) {
    return
  }
  for (const id of ids.toReversed()) {
    const siblings = graph.getNode(parentId)?.childIds.filter((sibling) => sibling !== id) ?? []
    graph.insertChildAt(id, parentId, siblings.indexOf(above.id) + 1)
  }
}

function treePath(graph: SceneGraph, node: SceneNode): number[] {
  const path: number[] = []
  let layer = node
  for (let depth = graph.depthOf(node.id); depth > 0; depth--) {
    const parent = layer.parentId ? graph.getNode(layer.parentId) : undefined
    if (!parent) {
      break
    }
    path.unshift(parent.childIds.indexOf(layer.id))
    layer = parent
  }
  return path
}

export function inTreeOrder<T>(
  graph: SceneGraph,
  items: readonly T[],
  layerOf: (item: T) => SceneNode
): T[] {
  const paths = new Map(items.map((item) => [item, treePath(graph, layerOf(item))]))
  return items.toSorted((a, b) => {
    const [first, second] = [paths.get(a) ?? [], paths.get(b) ?? []]
    const fork = first.findIndex((index, depth) => index !== second[depth])
    return fork === -1 ? first.length - second.length : first[fork] - (second[fork] ?? -1)
  })
}

export interface CopyBesideInstance {
  readonly copyId: string
  readonly source: SceneNode
  readonly above: SceneNode
}

/** Stacks copies right above the instances they were taken from, in the order of their originals. */
export function stackAboveInstances(
  graph: SceneGraph,
  copies: readonly CopyBesideInstance[]
): void {
  const ordered = inTreeOrder(graph, copies, ({ source }) => source)
  for (const group of Object.values(groupBy(ordered, ({ above }) => above.id))) {
    const ids = group.map(({ copyId }) => copyId)
    stackAbove(graph, ids, group[0].above)
  }
}
