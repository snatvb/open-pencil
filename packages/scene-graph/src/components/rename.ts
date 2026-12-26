import * as v from 'valibot'

import { readBehaviour, renameBehaviourProperties, withBehaviour } from '../behaviours/model'
import type { SceneGraph } from '../graph'
import { overrideTarget } from '../instances/addressing'
import {
  assignmentOverrideField,
  deleteInstanceOverride,
  getInstanceOverride,
  hasInstanceOverride,
  setInstanceOverride
} from '../instances/overrides'
import type { SceneNode } from '../types'
import { ownLayers } from './owner'

type PropertyIdRenames = ReadonlyMap<string, string>

const formerPropertyIdsSchema = v.object({
  currentByFormer: v.record(v.string(), v.string()),
  keptBy: v.string()
})

export function formerPropertyIds(component: SceneNode): Map<string, string> {
  const former = v.safeParse(
    formerPropertyIdsSchema,
    component.source.fig.rawNodeFields.formerPropertyIds
  )
  const isKept = former.success && former.output.keptBy === component.id
  return new Map(isKept ? Object.entries(former.output.currentByFormer) : [])
}

function keepFormerIds(graph: SceneGraph, component: SceneNode, renames: PropertyIdRenames): void {
  const former = [...formerPropertyIds(component)].map(
    ([formerId, id]) => [formerId, renames.get(id) ?? id] as const
  )
  const ids = [...new Map([...former, ...renames])].filter(([formerId, id]) => formerId !== id)
  const formerIds: v.InferOutput<typeof formerPropertyIdsSchema> = {
    currentByFormer: Object.fromEntries(ids),
    keptBy: component.id
  }
  const { source } = component
  const rawNodeFields = { ...source.fig.rawNodeFields, formerPropertyIds: formerIds }
  graph.updateNode(component.id, { source: { ...source, fig: { ...source.fig, rawNodeFields } } })
}

function renameReferences(graph: SceneGraph, layer: SceneNode, renames: PropertyIdRenames): void {
  if (layer.componentPropertyReferences.some(({ propertyId }) => renames.has(propertyId))) {
    graph.updateNode(layer.id, {
      componentPropertyReferences: layer.componentPropertyReferences.map((reference) => ({
        ...reference,
        propertyId: renames.get(reference.propertyId) ?? reference.propertyId
      }))
    })
  }
}

function renameAssignments(
  graph: SceneGraph,
  instance: SceneNode,
  renames: PropertyIdRenames
): void {
  const assignments = Object.entries(instance.componentPropertyAssignments)
  const renamed = assignments.filter(([id]) => renames.has(id))
  if (renamed.length > 0) {
    graph.updateNode(instance.id, {
      componentPropertyAssignments: Object.fromEntries([
        ...assignments.filter(([id]) => !renames.has(id)),
        ...renamed.map(([id, value]) => [renames.get(id) ?? id, value])
      ])
    })
  }
}

function renameAssignmentOverrides(
  graph: SceneGraph,
  instance: SceneNode,
  renames: PropertyIdRenames
): void {
  const target = overrideTarget(graph, instance)
  if (!target) {
    return
  }
  const { owner, path } = target
  const overridden = [...renames].filter(([from]) =>
    hasInstanceOverride(owner.instanceOverrides, path, assignmentOverrideField(from))
  )
  if (overridden.length === 0) {
    return
  }
  graph.willChangeNode(owner)
  for (const [from, to] of overridden) {
    const value = getInstanceOverride(owner.instanceOverrides, path, assignmentOverrideField(from))
    deleteInstanceOverride(owner.instanceOverrides, path, assignmentOverrideField(from))
    setInstanceOverride(owner.instanceOverrides, path, assignmentOverrideField(to), value)
  }
  graph.updateNode(owner.id, { instanceOverrides: owner.instanceOverrides })
}

export function renameComponentProperties(
  graph: SceneGraph,
  component: SceneNode,
  renames: PropertyIdRenames
): void {
  for (const layer of [component, ...ownLayers(graph, component.id)]) {
    renameReferences(graph, layer, renames)
  }
  for (const instance of graph.getInstances(component.id)) {
    renameAssignments(graph, instance, renames)
    renameAssignmentOverrides(graph, instance, renames)
    graph.applyComponentDerivedDuring(() => {
      for (const layer of ownLayers(graph, instance.id)) {
        renameReferences(graph, layer, renames)
      }
    })
  }
  const behaviour = readBehaviour(component)
  if (behaviour) {
    const renamed = renameBehaviourProperties(behaviour, (id) => renames.get(id) ?? id)
    graph.updateNode(component.id, { pluginData: withBehaviour(component, renamed) })
  }
  keepFormerIds(graph, component, renames)
}
