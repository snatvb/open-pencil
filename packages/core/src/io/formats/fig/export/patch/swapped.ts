import { uniq } from 'es-toolkit/array'

import { stringToGuid } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { GUID } from '@open-pencil/scene-graph/primitives'

import { archiveBaseline } from '#core/kiwi/fig/session/archive/changes'

import { recordOwner } from './owner'

export function recordsWithSwaps(
  graph: SceneGraph,
  guidByLayer: ReadonlyMap<string, string>
): GUID[] {
  const owners = [...(archiveBaseline(graph)?.before ?? [])].flatMap(([id, before]) => {
    const node = graph.getNode(id)
    const isSwapped = node?.type === 'INSTANCE' && node.componentId !== before.componentId
    return (isSwapped && recordOwner(graph, id)) || []
  })
  return uniq(owners).flatMap((owner) => {
    const guid = guidByLayer.get(owner)
    return guid ? [stringToGuid(guid)] : []
  })
}
