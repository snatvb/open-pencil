import { uniqBy } from 'es-toolkit/array'

import type { SceneGraph } from '../graph'
import { contentOf } from '../instances/own-content'
import type { ComponentPropertyDefinition, ComponentPropertyReference, SceneNode } from '../types'
import { isVariantProperty } from './definitions'

/**
 * The component that defines a main component's properties: its set when it is a variant,
 * since variants own no properties of their own (desktop 126), else the component itself.
 */
export function propertyOwner(graph: SceneGraph, component: SceneNode): SceneNode {
  const parent = component.parentId ? graph.getNode(component.parentId) : undefined
  return component.type === 'COMPONENT' && parent?.type === 'COMPONENT_SET' ? parent : component
}

export function ownLayers(graph: SceneGraph, parentId: string): SceneNode[] {
  return graph
    .getChildren(parentId)
    .flatMap((layer) =>
      layer.type === 'INSTANCE' || layer.type === 'COMPONENT'
        ? [layer]
        : [layer, ...ownLayers(graph, layer.id)]
    )
}

function shownValue(layer: SceneNode, reference: ComponentPropertyReference): string | null {
  return reference.field === 'INSTANCE_SWAP'
    ? layer.componentId
    : (contentOf(layer, reference) ?? null)
}

function defaultingToShown(
  layers: readonly SceneNode[],
  definition: ComponentPropertyDefinition
): ComponentPropertyDefinition {
  for (const layer of layers) {
    const reference = layer.componentPropertyReferences.find(
      ({ propertyId }) => propertyId === definition.id
    )
    if (reference) {
      return {
        ...definition,
        defaultValue: shownValue(layer, reference) ?? definition.defaultValue
      }
    }
  }
  return definition
}

function sharedDefinitions(graph: SceneGraph, component: SceneNode): ComponentPropertyDefinition[] {
  const owner = propertyOwner(graph, component)
  return owner === component
    ? []
    : owner.componentPropertyDefinitions.filter((definition) => !isVariantProperty(definition))
}

function definingToo(
  component: SceneNode,
  shared: readonly ComponentPropertyDefinition[]
): Partial<SceneNode> {
  return shared.length === 0
    ? {}
    : {
        componentPropertyDefinitions: uniqBy(
          [...shared, ...component.componentPropertyDefinitions],
          ({ id }) => id
        )
      }
}

function changesOutsideSet(
  graph: SceneGraph,
  component: SceneNode,
  takesShown: (definition: ComponentPropertyDefinition) => boolean
): Partial<SceneNode> {
  const shared = sharedDefinitions(graph, component)
  const layers = shared.length > 0 ? ownLayers(graph, component.id) : []
  return definingToo(
    component,
    shared.map((definition) =>
      takesShown(definition) ? defaultingToShown(layers, definition) : definition
    )
  )
}

/** Figma gives it the set's defaults instead, which would drop the variant's own content. */
export function leavingSetChanges(graph: SceneGraph, component: SceneNode): Partial<SceneNode> {
  return changesOutsideSet(graph, component, () => true)
}

/** Instances in an opened file show the set's text and visibility, but their main's icon. */
export function deletedVariantChanges(graph: SceneGraph, component: SceneNode): Partial<SceneNode> {
  return changesOutsideSet(graph, component, ({ type }) => type === 'INSTANCE_SWAP')
}
