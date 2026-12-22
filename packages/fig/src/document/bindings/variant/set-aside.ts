import { withSetPropertyIds } from '#fig/document/component/links'
import { recordMissingComponentSwap } from '#fig/document/component/missing'
import { recordOverrideClaim } from '#fig/instance-overrides/materialize-instance'
import type { SymbolOverride } from '#fig/instance-overrides/types'
import { nodeChangeToProps } from '#fig/node-change/convert'
import { sortBy } from 'es-toolkit/array'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  instanceScope,
  isInstanceLayerId,
  setAsideLayer,
  setAsidePath,
  setLayerOverride,
  type LayerCandidates
} from '@open-pencil/scene-graph/instances'
import { assignmentOverrideField } from '@open-pencil/scene-graph/instances/overrides'
import { hasVariantBindings } from '@open-pencil/scene-graph/variables'

import { claimedValues, recordTypeOf, type PlacedOverrides } from './overrides'

type SetAsideRecords = Pick<PlacedOverrides, 'byOwner' | 'blobs' | 'componentOf'> & {
  readonly propertyTypes: ReadonlyMap<string, string>
}

type LayerIdsOf = (segment: GUID) => LayerCandidates

function layerIdsByOverrideKey(graph: SceneGraph): ReadonlyMap<string, readonly string[]> {
  const byKey = new Map<string, string[]>()
  for (const node of graph.getAllNodes()) {
    if (!node.overrideKey || isInstanceLayerId(node.id)) {
      continue
    }
    const ids = byKey.get(node.overrideKey)
    if (ids) {
      ids.push(node.id)
    } else {
      byKey.set(node.overrideKey, [node.id])
    }
  }
  return byKey
}

function layerIdLookup(graph: SceneGraph, componentOf: PlacedOverrides['componentOf']): LayerIdsOf {
  let byKey: ReadonlyMap<string, readonly string[]> | undefined
  return (segment) => {
    const guid = guidToString(segment)
    byKey ??= layerIdsByOverrideKey(graph)
    return [componentOf(guid) ?? guid, ...(byKey.get(guid) ?? [])]
  }
}

function ownersOfBoundInstances(graph: SceneGraph, layers: readonly SceneNode[]): Set<SceneNode> {
  const owners = new Set<SceneNode>()
  for (const layer of layers) {
    const owner = hasVariantBindings(layer) ? graph.getNode(instanceScope(layer).owner) : undefined
    if (owner) {
      owners.add(owner)
    }
  }
  return owners
}

function withoutRoot(graph: SceneGraph, address: readonly LayerCandidates[]) {
  const addressesRoot = address[0]?.some((id) => graph.getNode(id)?.type === 'COMPONENT')
  return addressesRoot ? address.slice(1) : address
}

function recordAssignments(
  graph: SceneGraph,
  layer: SceneNode,
  assigned: Record<string, string>,
  { propertyTypes, componentOf }: SetAsideRecords
): void {
  for (const [propertyId, value] of Object.entries(withSetPropertyIds(graph, layer, assigned))) {
    const type = propertyTypes.get(propertyId)
    if (type === undefined || type === 'SLOT') {
      continue
    }
    const linked = type === 'INSTANCE_SWAP' ? (componentOf(value) ?? value) : value
    setLayerOverride(graph, layer, assignmentOverrideField(propertyId), linked)
  }
}

function recordSwap(
  graph: SceneGraph,
  layer: SceneNode,
  swap: GUID | undefined,
  { componentOf }: SetAsideRecords
): void {
  if (layer.type !== 'INSTANCE' || !swap) {
    return
  }
  const componentId = componentOf(guidToString(swap))
  if (componentId) {
    setLayerOverride(graph, layer, 'componentId', componentId)
  } else {
    recordMissingComponentSwap(graph, layer, swap)
  }
}

function recordClaim(
  graph: SceneGraph,
  owner: SceneNode,
  path: readonly string[],
  override: SymbolOverride,
  records: SetAsideRecords
): void {
  const swapped = setAsideLayer(graph, owner, path)?.layer
  if (!swapped) {
    return
  }
  recordSwap(graph, swapped, override.overriddenSymbolID, records)
  const layer = setAsideLayer(graph, owner, path)?.layer ?? swapped
  const record: NodeChange = { ...(override as NodeChange), type: recordTypeOf(layer) }
  const { componentPropertyAssignments = {} } = nodeChangeToProps(
    record,
    records.blobs,
    'occurrence'
  )
  recordAssignments(graph, layer, componentPropertyAssignments, records)
  const claimed = {
    ...layer,
    ...claimedValues(layer, record, records),
    componentScale: layer.componentScale / owner.componentScale
  }
  recordOverrideClaim(graph, claimed, record, { declaresBindings: true })
}

function byDepth(overrides: readonly SymbolOverride[]): SymbolOverride[] {
  return sortBy([...overrides], [(override) => override.guidPath?.guids?.length ?? 0])
}

export function recordSetAsideOverrides(
  graph: SceneGraph,
  loaded: readonly SceneNode[],
  records: SetAsideRecords
): void {
  const idsOf = layerIdLookup(graph, records.componentOf)
  for (const owner of ownersOfBoundInstances(graph, loaded)) {
    for (const override of byDepth(records.byOwner.get(owner.id) ?? [])) {
      const address = withoutRoot(graph, (override.guidPath?.guids ?? []).map(idsOf))
      const path = setAsidePath(graph, owner, address)
      if (path) {
        recordClaim(graph, owner, path, override, records)
      }
    }
  }
}
