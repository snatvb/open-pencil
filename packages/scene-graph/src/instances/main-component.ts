import { pick } from 'es-toolkit/object'
import { isEmptyObject } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { paintBindingTarget } from '../variables/fields'
import { INSTANCE_ROOT_FOLLOWED_FIELDS } from './fields'
import { keptNode } from './kept-copies'
import { overriddenBindingField } from './overrides'

/**
 * The main component an instance shows. An instance nested in another instance points at the
 * instance it was cloned from, so follow those links to the component.
 */
export function instanceMainComponent(
  graph: SceneGraph,
  instance: SceneNode
): SceneNode | undefined {
  const seen = new Set<string>()
  let current = instance.componentId ? graph.getNode(instance.componentId) : undefined
  while (current?.type === 'INSTANCE' && current.componentId && !seen.has(current.id)) {
    seen.add(current.id)
    current = graph.getNode(current.componentId)
  }
  return current?.type === 'COMPONENT' ? current : undefined
}

export function showsBoundVariant(
  graph: SceneGraph,
  source: SceneNode,
  target: SceneNode
): boolean {
  return (
    target.type === 'INSTANCE' &&
    !isEmptyObject(target.variantBindings) &&
    instanceMainComponent(graph, target)?.id !== instanceMainComponent(graph, source)?.id
  )
}

export function followSourceVariant(
  graph: SceneGraph,
  compChild: SceneNode,
  instChild: SceneNode,
  swapped: boolean
): void {
  if (instChild.type !== 'INSTANCE' || swapped || showsBoundVariant(graph, compChild, instChild)) {
    return
  }
  const shown = instanceMainComponent(graph, instChild)
  const source = instanceMainComponent(graph, compChild)
  if (shown && source && shown.id !== source.id) {
    graph.updateNode(instChild.id, { componentId: source.id })
  }
}

/** Root paint claims also protect a nested copy when its enclosing component syncs it. */
export function ownsSelfFillField(target: SceneNode, field: string): boolean {
  const own = target.instanceOverrides.self
  if (field === 'fills' || field === 'fillStyleId') return own.has(field) || own.has('fills')
  // A paint the layer set itself owns its bindings too, bound or not.
  const binding = overriddenBindingField(field)
  return (
    binding !== null &&
    paintBindingTarget(binding)?.list === 'fills' &&
    (own.has(field) || own.has('boundVariables') || own.has('fills'))
  )
}

/**
 * A swapped nested root takes its fill and the fields an instance root follows from what it
 * shows, not its template's old component.
 */
export function sourceWithEffectiveComponent(
  graph: SceneGraph,
  source: SceneNode,
  target: SceneNode
): SceneNode {
  if (source.type !== 'INSTANCE' || target.type !== 'INSTANCE') return source
  const original = instanceMainComponent(graph, source)
  const effective = instanceMainComponent(graph, target)
  if (!original || !effective || original.id === effective.id) return source
  const fillBindings = <T>(from: Record<string, T>, to: Record<string, T>): Record<string, T> =>
    Object.fromEntries([
      ...Object.entries(from).filter(([key]) => !key.startsWith('fills/')),
      ...Object.entries(to).filter(([key]) => key.startsWith('fills/'))
    ])
  return {
    ...source,
    ...pick(effective, INSTANCE_ROOT_FOLLOWED_FIELDS),
    fills: effective.fills,
    fillStyleId: effective.fillStyleId,
    boundVariables: fillBindings(source.boundVariables, effective.boundVariables),
    variableBindingScales: fillBindings(
      source.variableBindingScales,
      effective.variableBindingScales
    )
  }
}

/** Nearest INSTANCE at or above `nodeId` — self, parent, grandparent, etc. */
export function findInstanceAncestor(
  graph: SceneGraph,
  nodeId: string,
  includeKept = false
): SceneNode | undefined {
  const lookup = (id: string) =>
    graph.nodes.get(id) ?? (includeKept ? keptNode(graph, id) : undefined)
  let current = lookup(nodeId)
  while (current) {
    if (current.type === 'INSTANCE') {
      return current
    }
    current = current.parentId ? lookup(current.parentId) : undefined
  }
  return undefined
}
