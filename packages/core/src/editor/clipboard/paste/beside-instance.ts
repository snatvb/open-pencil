import type { SceneGraph } from '@open-pencil/scene-graph'

import type { ClipboardPlacement } from '#core/editor/clipboard/placement'
import {
  copyPlace,
  stackAboveInstances,
  unbindFromExitedInstances,
  type CopyBesideInstance,
  type CopyPlace
} from '#core/editor/components/slots/copy-place'
import type { EditorContext } from '#core/editor/types'

/**
 * The place beside its instance of each pasted layer that goes back there: one copied from the
 * instance's locked part, pasted with nothing selected but that instance or layers in it. Null for
 * the others, which paste as any layer does.
 */
export function placesBesideInstance(
  ctx: Pick<EditorContext, 'graph' | 'state'>,
  sourceIds: readonly string[],
  pasteTarget: string
): Array<CopyPlace | null> {
  return sourceIds.map((id) => {
    const source = ctx.graph.getNode(id)
    const place = source && copyPlace(ctx.graph, source)
    if (!place || place.above === source || place.parentId !== pasteTarget) {
      return null
    }
    const { above } = place
    const staysAtInstance = [...ctx.state.selectedIds].every((selectedId) =>
      ctx.graph.closest(selectedId, (node) => node === above)
    )
    return staysAtInstance ? place : null
  })
}

export function keepingCanvasPlace(
  placement: ClipboardPlacement,
  places: readonly (CopyPlace | null)[]
): ClipboardPlacement {
  return {
    ...placement,
    sources: placement.sources.map((source, index) => (places[index] ? null : source))
  }
}

/** Frees pasted copies from the instances they were copied from and stacks them right above. */
export function settleBesideInstance(
  graph: SceneGraph,
  createdIds: readonly string[],
  sourceIds: readonly string[],
  places: readonly (CopyPlace | null)[]
): void {
  const copies = createdIds.flatMap((copyId, index): CopyBesideInstance[] => {
    const source = graph.getNode(sourceIds[index])
    const above = places[index]?.above
    return source && above ? [{ copyId, source, above }] : []
  })
  for (const { copyId, source, above } of copies) {
    if (above.parentId) {
      unbindFromExitedInstances(graph, copyId, source, above.parentId)
    }
  }
  stackAboveInstances(graph, copies)
}
