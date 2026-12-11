import { compact } from 'es-toolkit/array'

import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  fitEnclosingGroups,
  type GroupFit,
  type GroupFitOptions
} from '@open-pencil/scene-graph/group-bounds'

export function fitGroupsAroundLayers(
  graph: SceneGraph,
  layerIds: Iterable<string>,
  options: GroupFitOptions = {}
): GroupFit | null {
  const parentIds = compact([...layerIds].map((id) => graph.getNode(id)?.parentId))
  return fitEnclosingGroups(graph, parentIds, options)
}
