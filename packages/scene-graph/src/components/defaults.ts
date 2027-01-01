import { isEmptyObject } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import { hasOwnContent, referencesWithoutOwnContent } from '../instances/own-content'
import type { ComponentPropertyReference, SceneNode } from '../types'
import { resolveComponentPropertyValue } from './swap-value'
import { fittedText } from './text-fitter'

/** A component's own layers, without those inside instances and components nested in it. */
export function componentLayers(graph: SceneGraph, componentId: string): SceneNode[] {
  return graph
    .getChildren(componentId)
    .flatMap((layer) =>
      layer.type === 'INSTANCE' || layer.type === 'COMPONENT'
        ? [layer]
        : [layer, ...componentLayers(graph, layer.id)]
    )
}

function defaultContent(
  graph: SceneGraph,
  layer: SceneNode,
  { field }: ComponentPropertyReference,
  value: string
): Partial<SceneNode> {
  if (field === 'TEXT' && layer.type === 'TEXT' && !Object.hasOwn(layer.boundVariables, 'text')) {
    return layer.text === value ? {} : fittedText(graph, layer, value)
  }
  if (field === 'VISIBLE' && !Object.hasOwn(layer.boundVariables, 'visible')) {
    const visible = value === 'true'
    return layer.visible === visible ? {} : { visible }
  }
  return {}
}

function showDefaultComponent(graph: SceneGraph, layer: SceneNode, value: string): void {
  const component = resolveComponentPropertyValue(graph, value)
  if (layer.type === 'INSTANCE' && component && component.id !== layer.componentId) {
    graph.swapInstanceComponent(layer.id, component.id)
  }
}

/**
 * Gives a component's layers the defaults of the properties that drive them, as Figma does once a
 * variant leaves its set and as a saved file opens (desktop 126).
 */
export function showPropertyDefaults(graph: SceneGraph, componentId: string): void {
  const definitions = graph.getNode(componentId)?.componentPropertyDefinitions ?? []
  const defaults = new Map(definitions.map(({ id, defaultValue }) => [id, defaultValue]))
  for (const layer of componentLayers(graph, componentId)) {
    const changes: Partial<SceneNode> = hasOwnContent(layer)
      ? { componentPropertyReferences: referencesWithoutOwnContent(layer) }
      : {}
    for (const reference of layer.componentPropertyReferences) {
      const value = defaults.get(reference.propertyId)
      if (value === undefined) {
        continue
      }
      Object.assign(changes, defaultContent(graph, layer, reference, value))
      if (reference.field === 'INSTANCE_SWAP') {
        showDefaultComponent(graph, layer, value)
      }
    }
    if (!isEmptyObject(changes)) {
      graph.updateNode(layer.id, changes)
    }
  }
}
