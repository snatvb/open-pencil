import { compact } from 'es-toolkit/array'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { recordVariantWithoutSet } from '@open-pencil/scene-graph/instances'

export function recordPastedVariants(graph: SceneGraph, pastedIds: readonly string[]): void {
  const nodes = compact(pastedIds.map((id) => graph.getNode(id)))
  for (const node of nodes) {
    if (graph.getNode(node.id) === node) {
      recordVariantWithoutSet(graph, node)
    }
  }
}
