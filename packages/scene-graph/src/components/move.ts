import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { showPropertyDefaults } from './defaults'
import { definesPropertiesOnVariants } from './definitions'
import { moveVariantPropertiesToSet, type SetPropertyIds } from './join'
import { joiningComponent, nameJoinedVariants, type JoiningComponent } from './joined-variant'
import { leavingSetChanges } from './owner'

export interface MoveLayersOptions {
  place?: (nodeId: string) => void
  writeProperties?: (write: () => void) => void
  propertyIds?: SetPropertyIds
}

export function moveLayers(
  graph: SceneGraph,
  nodeIds: readonly string[],
  newParentId: string,
  {
    place = (id) => graph.reparentNode(id, newParentId),
    writeProperties = (write) => write(),
    propertyIds
  }: MoveLayersOptions = {}
): void {
  const taken = new Map<string, Partial<SceneNode>>()
  const joining: JoiningComponent[] = []
  const joinsSet = graph.getNode(newParentId)?.type === 'COMPONENT_SET'
  const keepsPropertiesOnVariants = joinsSet && definesPropertiesOnVariants(graph, newParentId)
  for (const id of nodeIds) {
    const node = graph.getNode(id)
    const previousParentId = node?.parentId
    const changes = node ? leavingSetChanges(graph, node) : {}
    const joined = joinsSet && node?.type === 'COMPONENT' ? joiningComponent(graph, node) : null
    place(id)
    if (!node || node.parentId === previousParentId) {
      continue
    }
    if (changes.componentPropertyDefinitions?.length) {
      taken.set(id, changes)
    }
    if (joined) {
      joining.push(joined)
    }
  }
  if (taken.size === 0 && joining.length === 0) {
    return
  }
  writeProperties(() => {
    for (const [id, changes] of taken) {
      graph.updateNode(id, changes)
    }
    if (!joinsSet) {
      for (const id of taken.keys()) {
        showPropertyDefaults(graph, id)
      }
    }
    if (!keepsPropertiesOnVariants) {
      moveVariantPropertiesToSet(graph, newParentId, propertyIds)
    }
    nameJoinedVariants(graph, newParentId, joining)
  })
}
