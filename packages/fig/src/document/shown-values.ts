import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { isInstanceLayerId, takeOverrideValuesFromLayers } from '@open-pencil/scene-graph/instances'

import { applyDocumentBindings } from './bindings/resolved'
import {
  recordSetAsideOverrides,
  showDocumentVariantBindings,
  type VariantBindingRecords
} from './bindings/variant'
import { resolveVariantPropertyValues } from './component/values'
import { restoreBakedShaderEffects } from './shaders/effects'

/**
 * The layers a pass creates, recorded as it creates them: telling them apart by the layers the
 * graph held before would copy every layer id of the document for each page it loads.
 */
export interface PassLayers {
  /** Whether the graph held the layer before this pass, as `mergeSavedOrder` reads it. */
  has(id: string): boolean
  /** The layers this pass created, in the order it created them. */
  created(): SceneNode[]
}

interface ShownValueRecords extends VariantBindingRecords {
  propertyTypes: ReadonlyMap<string, string>
  layoutScales: ReadonlyMap<string, number>
}

export function settleShownValues(
  graph: SceneGraph,
  layers: PassLayers,
  { propertyTypes, layoutScales, ...records }: ShownValueRecords
): void {
  const { saved, placed, blobs, componentOf } = records
  const materialized = layers.created()
  graph.preserveSourceMetadataDuring(() => {
    resolveVariantPropertyValues(graph, materialized)
    const isNew = (node: SceneNode): boolean => !layers.has(node.id)
    const shown = showDocumentVariantBindings(graph, materialized, isNew, records)
    applyDocumentBindings(graph, saved, shown, layoutScales)
    restoreBakedShaderEffects(graph, materialized)
  })
  // Overrides are recorded while the copies are built; the values they hold are what the layers
  // show once the passes above resolve their styles and bindings.
  for (const node of materialized) {
    if (node.type === 'INSTANCE' && !isInstanceLayerId(node.id)) {
      takeOverrideValuesFromLayers(graph, node)
    }
  }
  const byOwner = placed.overrides
  recordSetAsideOverrides(graph, layers.created(), { byOwner, blobs, componentOf, propertyTypes })
}
