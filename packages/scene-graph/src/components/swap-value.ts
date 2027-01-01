import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'

export function resolveComponentPropertyValue(graph: SceneGraph, value: string): SceneNode | null {
  const direct = graph.getNode(value)
  if (direct?.type === 'COMPONENT') return direct
  if (direct?.type === 'COMPONENT_SET') {
    const componentId = direct.childIds.find((id) => graph.getNode(id)?.type === 'COMPONENT')
    return componentId ? (graph.getNode(componentId) ?? null) : null
  }
  for (const node of graph.getAllNodes()) {
    if (
      node.type === 'COMPONENT' &&
      (node.componentKey === value || node.sourceLibraryKey === value || node.source.id === value)
    ) {
      return node
    }
  }
  return null
}
