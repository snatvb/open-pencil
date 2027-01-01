import {
  parseGuidOrNull,
  savedGridTrackIds,
  savedPropertyCopyIds
} from '@open-pencil/fig/node-change'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { forEachInstanceOverride } from '@open-pencil/scene-graph/instances/overrides'
import {
  interactionClaimTargetIds,
  interactionTargetIds,
  recordedInteractionClaims
} from '@open-pencil/scene-graph/interactions'
import type { GUID } from '@open-pencil/scene-graph/primitives'
import { appendAll } from '@open-pencil/std/arrays'

import { variableResourceIds } from './variables'

/**
 * The GUID a layer without a `source.id` is saved under: its graph ID, which has Figma's
 * `sessionID:localID` shape and never changes, so later saves keep it. A layer opened from a
 * file has its record's GUID as its ID, so it keeps that record even when something, such as a
 * room's copy of it, cleared its `source.id`. Another layer that keeps the GUID as its
 * `source.id`, and GUIDs already written, win over it.
 */
export function ownGuid(
  id: string,
  sourceOwners: ReadonlyMap<string, string>,
  assignedGuidValues: ReadonlySet<string>
): GUID | null {
  const guid = parseGuidOrNull(id)
  if (!guid) return null
  const key = `${guid.sessionID}:${guid.localID}`
  const owner = sourceOwners.get(key)
  return (owner !== undefined && owner !== id) || assignedGuidValues.has(key) ? null : guid
}

/**
 * Whether a layer was opened from a file. A style keeps an ID of its own in `source.id`, which
 * only names a saved record when it spells a GUID; one made by token import or paste does not.
 */
function savedFromFile(node: SceneNode): boolean {
  if (!node.source.id) return false
  return node.sharedStyleType === null || parseGuidOrNull(node.source.id) !== null
}

export function assignOwnLayerGuids(
  graph: SceneGraph,
  sourceOwners: ReadonlyMap<string, string>,
  nodeIdToGuid: Map<string, GUID>,
  assignedGuidValues: Set<string>
): void {
  for (const node of graph.nodes.values()) {
    if (savedFromFile(node) || node.id === graph.rootId || nodeIdToGuid.has(node.id)) continue
    const guid = ownGuid(node.id, sourceOwners, assignedGuidValues)
    if (!guid) continue
    nodeIdToGuid.set(node.id, guid)
    assignedGuidValues.add(`${guid.sessionID}:${guid.localID}`)
  }
}

/**
 * The first local ID the counter can mint in sessions 0 and 1: past every reserved ID and every
 * ID that layers, their interactions, grid tracks, collections, modes, variables (deleted ones too), component
 * properties, and variants' copies of their sets' properties are saved under, or that a link to a
 * layer the document lacks still names. Only IDs within 31 bits count: the counter mints layers'
 * GUIDs too, which Figma drops past 31 bits, so a component property's GUID beyond them is
 * claimed instead and the counter steps over it (`claimNewGuid`).
 */
export function firstUnclaimedLocalId(graph: SceneGraph, reservedIds: Iterable<string>): number {
  const ids = [...reservedIds, ...savedPropertyCopyIds(graph), ...variableResourceIds(graph)]
  const addMissing = (targets: readonly string[]) => {
    for (const id of targets) if (!graph.nodes.has(id)) ids.push(id)
  }
  for (const node of graph.nodes.values()) {
    ids.push(node.source.id || node.id)
    if (node.source.fig.layout?.stackMode === 'GRID') appendAll(ids, savedGridTrackIds(node))
    for (const interaction of node.interactions) ids.push(interaction.id)
    addMissing(interactionTargetIds(node.interactions))
    forEachInstanceOverride(node.instanceOverrides, (_, field, value) => {
      for (const [id, claim] of recordedInteractionClaims(new Map([[field, value]]))) {
        ids.push(id)
        addMissing(interactionClaimTargetIds(claim))
      }
    })
  }
  let last = 0
  for (const id of ids) {
    const guid = parseGuidOrNull(id)
    if (guid && guid.sessionID <= 1) last = Math.max(last, guid.localID)
  }
  return last + 1
}

/** The layer that keeps each GUID as its `source.id`, by GUID. */
export function layerSourceOwners(graph: SceneGraph): Map<string, string> {
  const owners = new Map<string, string>()
  for (const node of graph.nodes.values()) if (node.source.id) owners.set(node.source.id, node.id)
  return owners
}

/** The GUIDs layers keep from the file they were read from, which variables must not take. */
export function layerSourceGuids(graph: SceneGraph): Set<string> {
  const guids = new Set<string>()
  for (const node of graph.nodes.values()) {
    if (node.source.id) guids.add(node.source.id)
  }
  return guids
}
