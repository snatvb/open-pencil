import type { SceneGraph } from '@open-pencil/scene-graph'
import { collectVariantSwaps } from '@open-pencil/scene-graph/variables'

import type { Editor } from '#core/editor/create'
import { reconcileVariableLayouts } from '#core/layout/variables'

import { emptyDocumentChange, isEmptyDocumentChange } from './document-change'
import { collectKeptCopiesMoved, putKeptCopiesBack, withKeptCopiesMoved } from './kept-copies'
import { documentStep, type UndoChange } from './step'

export type VariantSwapEditor = Pick<Editor, 'graph' | 'recordEdit'>

export interface HeldBackSwap {
  label: string
  pageId: string
  checkAfterSwap: () => void
  rollBack: () => void
}

export interface HeldBackSwapResult {
  changes: UndoChange[]
  swapped: string[]
}

type Attempt<T> = { failed: false; value: T } | { failed: true; error: unknown }

function attempt<T>(run: () => T): Attempt<T> {
  try {
    return { failed: false, value: run() }
  } catch (error) {
    return { failed: true, error }
  }
}

function outermostInstances(graph: SceneGraph, instanceIds: readonly string[]): string[] {
  const held = new Set(instanceIds)
  return instanceIds.filter((id) => {
    const parentId = graph.getNode(id)?.parentId
    return !parentId || !graph.closest(parentId, (ancestor) => held.has(ancestor.id))
  })
}

export function swapHeldBackVariants(
  editor: VariantSwapEditor,
  instanceIds: readonly string[],
  { label, pageId, checkAfterSwap, rollBack }: HeldBackSwap
): HeldBackSwapResult {
  const graph = editor.graph
  const keptCopies = collectKeptCopiesMoved(graph)
  let change = emptyDocumentChange(pageId)
  try {
    const outcome = editor.recordEdit(
      {
        label,
        pageId,
        push: false,
        selection: 'keep',
        onRecorded: (recorded) => {
          change = recorded
        }
      },
      // A failure is caught here and rolled back with the property part: recordEdit's own
      // rollback would report a discard while that part is still applied.
      () =>
        attempt(() => {
          const { swapped } = collectVariantSwaps(graph, () =>
            reconcileVariableLayouts(graph, { subtrees: outermostInstances(graph, instanceIds) })
          )
          checkAfterSwap()
          return swapped
        })
    )
    if (outcome.failed) {
      rollBack()
      putKeptCopiesBack(graph, keptCopies.moved())
      throw outcome.error
    }
    const changes = isEmptyDocumentChange(change)
      ? []
      : withKeptCopiesMoved(documentStep(label, change, 'keep'), keptCopies.moved()).changes
    return { changes, swapped: outcome.value }
  } finally {
    keptCopies.stop()
  }
}
