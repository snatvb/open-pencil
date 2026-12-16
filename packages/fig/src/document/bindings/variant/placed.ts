import type { InstanceOccurrence } from '#fig/instance-overrides/occurrence/types'
import {
  derivedSymbolDataOf,
  symbolOverridesOf,
  type DerivedSymbolOverride,
  type SymbolOverride
} from '#fig/instance-overrides/types'

import type { SceneNode } from '@open-pencil/scene-graph'

/** What each placed instance's record saved: its derived layers and its overrides. */
export interface PlacedRecords {
  readonly geometry: Map<string, readonly DerivedSymbolOverride[]>
  readonly overrides: Map<string, readonly SymbolOverride[]>
  remember(occurrence: InstanceOccurrence, node: SceneNode): void
}

export function createPlacedRecords(): PlacedRecords {
  const geometry = new Map<string, readonly DerivedSymbolOverride[]>()
  const overrides = new Map<string, readonly SymbolOverride[]>()
  const remember = (occurrence: InstanceOccurrence, node: SceneNode): void => {
    if (node.type !== 'INSTANCE') {
      return
    }
    const derived = derivedSymbolDataOf(occurrence.properties)
    if (derived.length > 0) {
      geometry.set(node.id, derived)
    }
    const own = symbolOverridesOf(occurrence.properties)
    if (own.length > 0) {
      overrides.set(node.id, own)
    }
  }
  return { geometry, overrides, remember }
}
