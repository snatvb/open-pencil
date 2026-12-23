import { uniq } from 'es-toolkit/array'

import type { FigPropertyRename } from '@open-pencil/fig'
import type { IsPropertyRenamed } from '@open-pencil/fig/node-change'
import { stringToGuid } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { FigExportSetup } from '#core/io/formats/fig/export/setup'
import { archiveBaseline, type ArchiveBaseline } from '#core/kiwi/fig/session/archive/changes'

type NodeLookup = (id: string) => SceneNode | undefined

function archivedNodes(graph: SceneGraph, baseline: ArchiveBaseline): NodeLookup {
  return (id) =>
    baseline.created.has(id) ? undefined : (baseline.before.get(id) ?? graph.getNode(id))
}

function isInSet(node: SceneNode, lookup: NodeLookup): boolean {
  return !!node.parentId && lookup(node.parentId)?.type === 'COMPONENT_SET'
}

function setPropertyIds(ids: Iterable<string>, lookup: NodeLookup): Set<string> {
  return new Set(
    [...ids].flatMap((id) => {
      const node = lookup(id)
      return node?.type === 'COMPONENT_SET'
        ? node.componentPropertyDefinitions.map((definition) => definition.id)
        : []
    })
  )
}

const definesProperty = (component: SceneNode, propertyId: string) =>
  component.componentPropertyDefinitions.some(({ id }) => id === propertyId)

export function archivePropertyRenames(graph: SceneGraph): IsPropertyRenamed {
  const baseline = archiveBaseline(graph)
  if (!baseline) {
    return () => false
  }
  const archived = archivedNodes(graph, baseline)
  const setsBefore = setPropertyIds([...graph.nodes.keys(), ...baseline.before.keys()], archived)
  const current: NodeLookup = (id) => graph.getNode(id)
  const setsNow = setPropertyIds(graph.nodes.keys(), current)
  const isGivenToSet = (propertyId: string) =>
    setsNow.has(propertyId) && !setsBefore.has(propertyId)
  return (componentId, propertyId) => {
    const before = baseline.before.get(componentId)
    const component = graph.getNode(componentId)
    if (!before || !component) {
      return false
    }
    const wasInSet = isInSet(before, archived)
    const changedSet =
      before.parentId !== component.parentId && (wasInSet || isInSet(component, current))
    const isNew = !wasInSet && !definesProperty(before, propertyId)
    return changedSet || isNew || isGivenToSet(propertyId)
  }
}

function layersOf(graph: SceneGraph, parentId: string): string[] {
  return graph
    .getChildren(parentId)
    .flatMap((layer) =>
      layer.type === 'INSTANCE' || layer.type === 'COMPONENT'
        ? [layer.id]
        : [layer.id, ...layersOf(graph, layer.id)]
    )
}

/** An older OpenPencil named the set's GUID on instances in a variant, beside the variant's copy. */
export function propertyRenames(
  { graph, propertyCopyGuids }: FigExportSetup,
  guidByLayer: ReadonlyMap<string, string>
): FigPropertyRename[] {
  const referenceNames = new Map<string, FigPropertyRename['references']>()
  const assignmentNames = new Map<string, FigPropertyRename['assignments']>()
  for (const id of archiveBaseline(graph)?.before.keys() ?? []) {
    const copies = propertyCopyGuids.get(id)
    if (!copies) {
      continue
    }
    for (const layerId of [id, ...layersOf(graph, id)]) {
      referenceNames.set(layerId, copies)
    }
    for (const instanceId of graph.instanceIndex.get(id) ?? []) {
      assignmentNames.set(instanceId, copies)
    }
  }
  return uniq([...referenceNames.keys(), ...assignmentNames.keys()]).flatMap((id) => {
    const guid = guidByLayer.get(id)
    return guid
      ? [
          {
            guid: stringToGuid(guid),
            references: referenceNames.get(id),
            assignments: assignmentNames.get(id)
          }
        ]
      : []
  })
}
