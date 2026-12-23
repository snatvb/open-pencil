import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { leavingSetChanges } from './owner'
import { moveVariantPropertiesToSet } from './properties'

export interface MoveLayersOptions {
  place?: (nodeId: string) => void
  writeProperties?: (write: () => void) => void
}

export function moveLayers(
  graph: SceneGraph,
  nodeIds: readonly string[],
  newParentId: string,
  {
    place = (id) => graph.reparentNode(id, newParentId),
    writeProperties = (write) => write()
  }: MoveLayersOptions = {}
): void {
  const taken = new Map<string, Partial<SceneNode>>()
  let bringsProperties = false
  for (const id of nodeIds) {
    const node = graph.getNode(id)
    const previousParentId = node?.parentId
    const changes = node ? leavingSetChanges(graph, node) : {}
    place(id)
    if (!node || node.parentId === previousParentId) {
      continue
    }
    if (changes.componentPropertyDefinitions?.length) {
      taken.set(id, changes)
    }
    bringsProperties ||=
      node.type === 'COMPONENT' && (taken.has(id) || node.componentPropertyDefinitions.length > 0)
  }
  const joinsSet = bringsProperties && graph.getNode(newParentId)?.type === 'COMPONENT_SET'
  if (taken.size === 0 && !joinsSet) {
    return
  }
  writeProperties(() => {
    for (const [id, changes] of taken) {
      graph.updateNode(id, changes)
    }
    moveVariantPropertiesToSet(graph, newParentId)
  })
}
