import { compact } from 'es-toolkit/array'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { parseOverridePathKey, recordVariantWithoutSet } from '@open-pencil/scene-graph/instances'
import {
  remapInstanceOverrideState,
  type InstanceOverrideReferenceMapper,
  type InstanceOverrideState
} from '@open-pencil/scene-graph/instances/overrides'

type PastedIds = Pick<InstanceOverrideReferenceMapper, 'node' | 'swapProperty'>

export function pastedReferences(
  source: SceneNode,
  copiedIds: ReadonlyMap<string, string>,
  pasted: PastedIds
): Partial<SceneNode> {
  return {
    componentId: source.componentId && pasted.node(source.componentId),
    instanceOverrides: remapInstanceOverrideState(
      withoutStaleCollisions(source.instanceOverrides, copiedIds),
      { ...pasted, variable: (id) => id }
    ),
    ...pastedSavedComponent(source, copiedIds)
  }
}

function withoutStaleCollisions(
  overrides: InstanceOverrideState,
  copiedIds: ReadonlyMap<string, string>
): InstanceOverrideState {
  if (overrides.layers.size === 0) {
    return overrides
  }
  const fresh = new Set(copiedIds.values())
  const layers = [...overrides.layers].filter(([key]) =>
    parseOverridePathKey(key).every((id) => copiedIds.has(id) || !fresh.has(id))
  )
  return { self: overrides.self, layers: new Map(layers) }
}

function pastedSavedComponent(
  source: SceneNode,
  copiedIds: ReadonlyMap<string, string>
): Partial<SceneNode> {
  const saved = source.source.fig.savedComponentId
  if (!saved) {
    return {}
  }
  const mainCopied = source.componentId !== null && copiedIds.has(source.componentId)
  const pasted = copiedIds.get(saved) ?? (mainCopied ? null : saved)
  return { source: { ...source.source, fig: { ...source.source.fig, savedComponentId: pasted } } }
}

export function recordPastedVariants(
  graph: SceneGraph,
  pasted: Iterable<readonly [source: unknown, id: string]>
): void {
  const nodes = compact([...pasted].map(([, id]) => graph.getNode(id)))
  for (const node of nodes) {
    if (graph.getNode(node.id) === node) {
      recordVariantWithoutSet(graph, node)
    }
  }
}
