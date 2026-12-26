import { compact } from 'es-toolkit/array'

import type { FigOverrideReset } from '@open-pencil/fig'
import { stringToGuid } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { resetOverridePaths } from '@open-pencil/scene-graph/source-metadata'

import { archiveBaseline } from '#core/kiwi/fig/session/archive/changes'

export function overrideResets(
  graph: SceneGraph,
  guidByLayer: ReadonlyMap<string, string>
): FigOverrideReset[] {
  const pathGuidOf = (id: string) => graph.getNode(id)?.overrideKey ?? guidByLayer.get(id)
  return [...(archiveBaseline(graph)?.before.keys() ?? [])].flatMap((id) => {
    const node = graph.getNode(id)
    const guid = guidByLayer.get(id)
    if (!node || !guid) {
      return []
    }
    const paths = resetOverridePaths(node).flatMap((path) => {
      const guids = compact(path.map(pathGuidOf))
      return guids.length === path.length ? [guids.map(stringToGuid)] : []
    })
    return paths.length > 0 ? [{ guid: stringToGuid(guid), paths }] : []
  })
}
