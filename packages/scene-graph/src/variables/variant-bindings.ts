import { partition } from 'es-toolkit/array'

import {
  findComponentPropertyTargets,
  reapplyComponentPropertyAssignments
} from '../components/properties'
import { resolveComponentPropertyValue } from '../components/swap-value'
import {
  instanceVariant,
  variantPropertyDefinition,
  type VariantLookup
} from '../components/variants'
import type { SceneGraph } from '../graph'
import {
  instanceLayerSource,
  overrideTarget,
  recordVariant,
  setLayerOverride,
  type SwapInstanceOptions
} from '../instances'
import { isInstanceLayerId } from '../instances/layer-ids'
import { instanceMainComponent, isVariantBeside } from '../instances/main-component'
import { getInstanceOverride } from '../instances/overrides'
import { hasVariantBindings } from '../instances/variant-paths'
import type { ComponentPropertyDefinition, SceneNode } from '../types'
import type { NodeVariableResolver } from './resolution'

export { hasVariantBindings } from '../instances/variant-paths'

export function boundVariantTarget(
  graph: SceneGraph,
  node: SceneNode,
  resolve: NodeVariableResolver,
  lookup: VariantLookup
): SceneNode | undefined {
  if (!hasVariantBindings(node)) {
    return undefined
  }
  const variant = instanceVariant(graph, node)
  if (!variant) {
    return undefined
  }
  const shown = variant.component.componentPropertyValues
  let values: Record<string, string> | undefined
  for (const [key, variableId] of Object.entries(node.variantBindings)) {
    const definition = variantPropertyDefinition(variant.set, key)
    const value = resolve(node.id, variableId)
    if (definition && typeof value === 'string' && shown[definition.name] !== value) {
      values ??= { ...shown }
      values[definition.name] = value
    }
  }
  if (!values) {
    return undefined
  }
  const target = lookup(variant.set, values)
  return target && target.id !== variant.component.id ? target : undefined
}

function pinShownVariant(graph: SceneGraph, instance: SceneNode): void {
  const target = overrideTarget(graph, instance)
  const source = instanceLayerSource(graph, instance)
  const shown = instanceMainComponent(graph, instance)?.id
  const claimed =
    target && getInstanceOverride(target.owner.instanceOverrides, target.path, 'componentId')
  const placed = claimed ?? (source && instanceMainComponent(graph, source)?.id) ?? shown
  if (shown && placed !== shown) {
    setLayerOverride(graph, instance, 'componentId', shown)
  }
}

export function savedVariantUnderBinding(
  graph: SceneGraph,
  node: SceneNode,
  savedId: unknown
): SceneNode | undefined {
  const saved = typeof savedId === 'string' ? graph.getNode(savedId) : undefined
  if (saved?.type !== 'COMPONENT' || !hasVariantBindings(node)) {
    return undefined
  }
  const shown = instanceMainComponent(graph, node)
  if (!shown || saved.id === shown.id || !isVariantBeside(graph, saved, shown)) {
    return undefined
  }
  return saved
}

export function savedVariantIds(node: SceneNode): string[] {
  const ids = node.source.fig.savedComponentId ? [node.source.fig.savedComponentId] : []
  for (const fields of node.instanceOverrides.layers.values()) {
    const claimed = fields.get('componentId')
    if (typeof claimed === 'string') {
      ids.push(claimed)
    }
  }
  return ids
}

function withoutSavedComponent(instance: SceneNode): Partial<SceneNode> {
  if (!instance.source.fig.savedComponentId) {
    return {}
  }
  return { source: { ...instance.source, fig: { ...instance.source.fig, savedComponentId: null } } }
}

function unbindVariantProperties(
  graph: SceneGraph,
  instance: SceneNode,
  unbinds: (key: string) => boolean
): boolean {
  const kept = Object.fromEntries(
    Object.entries(instance.variantBindings).filter(([key]) => !unbinds(key))
  )
  if (Object.keys(kept).length === Object.keys(instance.variantBindings).length) {
    return false
  }
  const nested = isInstanceLayerId(instance.id)
  recordVariant(graph, instance, () => {
    graph.updateNode(instance.id, {
      variantBindings: kept,
      ...(nested ? {} : withoutSavedComponent(instance))
    })
    const owner = nested ? setLayerOverride(graph, instance, 'variantBindings') : undefined
    if (owner) {
      pinShownVariant(graph, instance)
      graph.updateNode(owner.id, { instanceOverrides: owner.instanceOverrides })
    }
  })
  return true
}

export function unbindVariantProperty(
  graph: SceneGraph,
  instanceId: string,
  propertyName: string
): boolean {
  const instance = graph.getNode(instanceId)
  const variant = instance ? instanceVariant(graph, instance) : undefined
  if (!instance || !variant) {
    return false
  }
  return unbindVariantProperties(
    graph,
    instance,
    (key) => variantPropertyDefinition(variant.set, key)?.name === propertyName
  )
}

export function unbindVariantsForSwap(graph: SceneGraph, instanceId: string): boolean {
  const instance = graph.getNode(instanceId)
  return !!instance && unbindVariantProperties(graph, instance, () => true)
}

export function unbindRemovedVariables(graph: SceneGraph, variableIds: ReadonlySet<string>): void {
  const removed = (variableId: string | undefined) => !!variableId && variableIds.has(variableId)
  const bound = [...graph.nodes.values()].filter((node) =>
    Object.values(node.variantBindings).some(removed)
  )
  const [nested, declared] = partition(bound, (node) => isInstanceLayerId(node.id))
  for (const node of [...declared, ...nested]) {
    unbindVariantProperties(graph, node, (key) => removed(node.variantBindings[key]))
  }
}

export function unbindSwapPropertyTargets(
  graph: SceneGraph,
  instanceId: string,
  definition: ComponentPropertyDefinition,
  value: string
): void {
  const instance = graph.getNode(instanceId)
  const component = resolveComponentPropertyValue(graph, value)
  if (!instance || !component || definition.type !== 'INSTANCE_SWAP') {
    return
  }
  for (const target of findComponentPropertyTargets(graph, instance, definition.id)) {
    if (target.field === 'INSTANCE_SWAP') {
      unbindVariantsForSwap(graph, target.node.id)
    }
  }
}

export function showVariant(
  graph: SceneGraph,
  node: SceneNode,
  variant: SceneNode,
  onVariantSwap?: (instanceId: string, reapplied: ComponentPropertyDefinition[]) => void,
  follow: Pick<SwapInstanceOptions, 'keepsBoundVariant' | 'followsSavedLayout'> = {}
): void {
  graph.swapInstanceComponent(node.id, variant.id, {
    ...follow,
    authored: false,
    keepName: true,
    keepsInheritedOverrides: false
  })
  const reapplied = reapplyComponentPropertyAssignments(graph, node.id)
  onVariantSwap?.(node.id, reapplied)
}
