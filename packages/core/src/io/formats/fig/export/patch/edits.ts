import type { FigRecordPatch } from '@open-pencil/fig'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { propertyRenamesOfDepartedVariants } from './departed'
import { overrideResets } from './resets'
import { recordsWithSwaps } from './swapped'

export type ArchiveRecordEdits = Pick<FigRecordPatch, 'propertyRenames' | 'swapped' | 'resets'>

export function archiveRecordEdits(
  graph: SceneGraph,
  guidByLayer: ReadonlyMap<string, string>
): ArchiveRecordEdits {
  return {
    propertyRenames: propertyRenamesOfDepartedVariants(graph, guidByLayer),
    swapped: recordsWithSwaps(graph, guidByLayer),
    resets: overrideResets(graph, guidByLayer)
  }
}
