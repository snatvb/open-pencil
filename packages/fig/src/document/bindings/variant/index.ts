import { isEmptyObject } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { showBoundVariants } from '@open-pencil/scene-graph/variables'

import { applySavedGeometryOfSwitched, type SavedGeometry } from './geometry'
import { pickedVariantOverrideApplier } from './overrides'
import type { PlacedRecords } from './placed'

export { createPlacedRecords } from './placed'
export { recordSetAsideOverrides } from './set-aside'

/** What a page load knows of its instances' saved records, for the variants bindings pick. */
export interface VariantBindingRecords {
  saved: Pick<SavedGeometry, 'sizes' | 'placements'>
  placed: PlacedRecords
  blobs: Uint8Array[]
  componentOf: (sourceId: string) => string | undefined
}

function isDefinitionLayer(node: SceneNode): boolean {
  return node.type === 'COMPONENT' || node.type === 'COMPONENT_SET'
}

function placedBoundInstances(graph: SceneGraph, materialized: readonly SceneNode[]): SceneNode[] {
  return materialized.filter(
    (node) =>
      node.type === 'INSTANCE' &&
      !isEmptyObject(node.variantBindings) &&
      graph.closest(node.id, isDefinitionLayer) === undefined
  )
}

export function showDocumentVariantBindings(
  graph: SceneGraph,
  materialized: readonly SceneNode[],
  isNew: (node: SceneNode) => boolean,
  { saved, placed, blobs, componentOf }: VariantBindingRecords
): readonly SceneNode[] {
  const placedOverrides = {
    byOwner: placed.overrides,
    derived: placed.geometry,
    blobs,
    componentOf
  }
  const switched = showBoundVariants(graph, placedBoundInstances(graph, materialized), {
    onVariantSwap: pickedVariantOverrideApplier(graph, placedOverrides)
  })
  if (switched.length === 0) {
    return materialized
  }
  applySavedGeometryOfSwitched(graph, switched, { ...saved, placed: placed.geometry }, blobs)
  return [...graph.nodes.values()].filter(isNew)
}
