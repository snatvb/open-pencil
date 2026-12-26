import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { paintBindingTarget } from '../variables/fields'
import { claimsEveryBinding, overriddenBindingField } from './overrides'
import { hasVariantBindings } from './variant-paths'

/**
 * The main component an instance shows. An instance nested in another instance points at the
 * instance it was cloned from, so follow those links to the component.
 */
export function instanceMainComponent(
  graph: SceneGraph,
  instance: Pick<SceneNode, 'componentId'>
): SceneNode | undefined {
  const seen = new Set<string>()
  let current = instance.componentId ? graph.getNode(instance.componentId) : undefined
  while (current?.type === 'INSTANCE' && current.componentId && !seen.has(current.id)) {
    seen.add(current.id)
    current = graph.getNode(current.componentId)
  }
  return current?.type === 'COMPONENT' ? current : undefined
}

export function isVariantBeside(graph: SceneGraph, variant: SceneNode, shown: SceneNode): boolean {
  const set = variant.parentId ? graph.getNode(variant.parentId) : undefined
  return variant.type === 'COMPONENT' && set?.type === 'COMPONENT_SET' && shown.parentId === set.id
}

export function showsBoundVariant(
  graph: SceneGraph,
  source: SceneNode,
  target: SceneNode
): boolean {
  if (!hasVariantBindings(target) || source.type !== 'INSTANCE') {
    return false
  }
  const shown = instanceMainComponent(graph, target)
  const placed = instanceMainComponent(graph, source)
  return !!shown && !!placed && shown.id !== placed.id && isVariantBeside(graph, placed, shown)
}

/**
 * Whether overriding `own` keeps `field` too: a paint list overridden keeps its style link, and
 * the bindings of its paints, bound or not.
 */
export function ownsFillField(own: ReadonlySet<string>, field: string): boolean {
  if (field === 'fills' || field === 'fillStyleId') return own.has(field) || own.has('fills')
  // A paint the layer set itself owns its bindings too, bound or not.
  const binding = overriddenBindingField(field)
  return (
    binding !== null &&
    paintBindingTarget(binding)?.list === 'fills' &&
    (own.has(field) || own.has('fills') || claimsEveryBinding(own))
  )
}

/** Nearest INSTANCE at or above `nodeId` — self, parent, grandparent, etc. */
export function findInstanceAncestor(graph: SceneGraph, nodeId: string): SceneNode | undefined {
  return graph.closest(nodeId, (node) => node.type === 'INSTANCE')
}
