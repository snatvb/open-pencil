import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { instanceLayerId } from './layer-ids'

export function hasVariantBindings(node: SceneNode): boolean {
  if (node.type !== 'INSTANCE') {
    return false
  }
  for (const key in node.variantBindings) {
    if (Object.hasOwn(node.variantBindings, key)) {
      return true
    }
  }
  return false
}

type LayersByName = Map<string, SceneNode[]>

const layerNamesByGraph = new WeakMap<SceneGraph, Map<string, LayersByName>>()

/** Runs work that changes no component layer, so their names are read once for all its copies. */
export function withIndexedLayerNames(graph: SceneGraph, run: () => void): void {
  if (layerNamesByGraph.has(graph)) {
    run()
    return
  }
  layerNamesByGraph.set(graph, new Map())
  try {
    run()
  } finally {
    layerNamesByGraph.delete(graph)
  }
}

function childrenByName(graph: SceneGraph, parent: SceneNode): LayersByName {
  const byName: LayersByName = new Map()
  for (const layer of graph.getChildren(parent.id)) {
    const named = byName.get(layer.name)
    if (named) {
      named.push(layer)
    } else {
      byName.set(layer.name, [layer])
    }
  }
  return byName
}

function namesakes(graph: SceneGraph, parent: SceneNode, name: string): readonly SceneNode[] {
  const index = layerNamesByGraph.get(graph)
  if (!index) {
    return graph.getChildren(parent.id).filter((layer) => layer.name === name)
  }
  let byName = index.get(parent.id)
  if (!byName) {
    byName = childrenByName(graph, parent)
    index.set(parent.id, byName)
  }
  return byName.get(name) ?? []
}

/** The layer of `to` drawn where `from` draws `layer`, paired as a variant switch pairs copies. */
function matchingLayer(
  graph: SceneGraph,
  layer: SceneNode,
  from: SceneNode,
  to: SceneNode
): SceneNode | undefined {
  if (layer.id === from.id) {
    return to
  }
  const parent = layer.parentId ? graph.getNode(layer.parentId) : undefined
  const matchingParent = parent && matchingLayer(graph, parent, from, to)
  if (!parent || !matchingParent) {
    return undefined
  }
  const ordinal = namesakes(graph, parent, layer.name).indexOf(layer)
  const match = namesakes(graph, matchingParent, layer.name).at(ordinal)
  return ordinal !== -1 && match?.type === layer.type ? match : undefined
}

interface VariantPair {
  from: SceneNode
  to: SceneNode
  componentOf: (graph: SceneGraph, instance: SceneNode) => SceneNode | undefined
}

function layerWithin(graph: SceneGraph, within: readonly string[], id: string) {
  const [owner, ...path] = [...within, id]
  return graph.getNode(path.length === 0 ? owner : instanceLayerId(owner, path))
}

/** A layer path in one variant as the other spells it; a layer only one draws keeps its own. */
export function matchingVariantPath(
  graph: SceneGraph,
  path: readonly string[],
  { from, to, componentOf }: VariantPair
): readonly string[] {
  const spelled: string[] = []
  const read: string[] = []
  let pair: { from?: SceneNode; to?: SceneNode } = { from, to }
  for (const id of path) {
    const layer = graph.getNode(id)
    const match =
      layer && pair.from && pair.to && pair.from.id !== pair.to.id
        ? matchingLayer(graph, layer, pair.from, pair.to)
        : undefined
    if (!match) {
      return [...spelled, ...path.slice(read.length)]
    }
    const nested = layerWithin(graph, read, id)
    const matchingNested = layerWithin(graph, spelled, match.id)
    pair = {
      from: nested && componentOf(graph, nested),
      to: matchingNested && componentOf(graph, matchingNested)
    }
    read.push(id)
    spelled.push(match.id)
  }
  return spelled
}
