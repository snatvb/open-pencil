import type { FigPropertyRename, FigRecordPatch } from '@open-pencil/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { overrideResets } from './resets'
import { recordsWithSwaps } from './swapped'

export type ArchiveRecordEdits = Pick<FigRecordPatch, 'propertyRenames' | 'swapped' | 'resets'>

export function archiveRecordEdits(
  graph: SceneGraph,
  guidByLayer: ReadonlyMap<string, string>,
  propertyRenames: FigPropertyRename[]
): ArchiveRecordEdits {
  return {
    propertyRenames,
    swapped: recordsWithSwaps(graph, guidByLayer),
    resets: overrideResets(graph, guidByLayer)
  }
}
