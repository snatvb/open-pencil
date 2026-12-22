import { compact } from 'es-toolkit/array'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { parseOverridePathKey, recordVariantWithoutSet } from '@open-pencil/scene-graph/instances'
import {
  remapInstanceOverrideState,
  type InstanceOverrideState
} from '@open-pencil/scene-graph/instances/overrides'

interface PastedIds {
  idOf(copiedId: string): string | undefined
  issued: ReadonlySet<string>
  swapProperty(propertyId: string): boolean
}

export function pastedReferences(source: SceneNode, pasted: PastedIds): Partial<SceneNode> {
  const node = (id: string) => pasted.idOf(id) ?? id
  return {
    componentId: source.componentId && node(source.componentId),
    instanceOverrides: remapInstanceOverrideState(
      withoutStaleCollisions(source.instanceOverrides, pasted),
      { node, swapProperty: pasted.swapProperty, variable: (id) => id }
    ),
    ...pastedSavedComponent(source, pasted)
  }
}

function withoutStaleCollisions(
  overrides: InstanceOverrideState,
  { idOf, issued }: PastedIds
): InstanceOverrideState {
  if (overrides.layers.size === 0) {
    return overrides
  }
  const layers = [...overrides.layers].filter(([key]) =>
    parseOverridePathKey(key).every((id) => idOf(id) !== undefined || !issued.has(id))
  )
  return { self: overrides.self, layers: new Map(layers) }
}

function pastedSavedComponent(source: SceneNode, { idOf }: PastedIds): Partial<SceneNode> {
  const saved = source.source.fig.savedComponentId
  if (!saved) {
    return {}
  }
  const mainCopied = source.componentId !== null && idOf(source.componentId) !== undefined
  const pasted = idOf(saved) ?? (mainCopied ? null : saved)
  return { source: { ...source.source, fig: { ...source.source.fig, savedComponentId: pasted } } }
}

export function recordPastedVariants(graph: SceneGraph, pastedIds: readonly string[]): void {
  const nodes = compact(pastedIds.map((id) => graph.getNode(id)))
  for (const node of nodes) {
    if (graph.getNode(node.id) === node) {
      recordVariantWithoutSet(graph, node)
    }
  }
}
