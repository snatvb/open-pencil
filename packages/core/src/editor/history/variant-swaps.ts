import type { SceneGraph } from '@open-pencil/scene-graph'
import type { GroupFitOptions } from '@open-pencil/scene-graph/group-bounds'
import { collectVariantSwaps } from '@open-pencil/scene-graph/variables'

import type { Editor } from '#core/editor/create'
import { reconcileVariableLayouts } from '#core/layout/variables'

import { emptyDocumentChange, isEmptyDocumentChange } from './document-change'
import { withKeptCopiesMoved, type collectKeptCopiesMoved } from './kept-copies'
import { documentStep, type UndoChange } from './step'

export type VariantSwapEditor = Pick<Editor, 'graph' | 'recordEdit'>

export interface HeldBackSwap {
  label: string
  pageId: string
  checkAfterSwap: () => void
  keptCopies: ReturnType<typeof collectKeptCopiesMoved>
  /** How the swap's refit measures booleans: by the caller's renderer, if it has one. */
  measuring?: GroupFitOptions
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
  { label, pageId, checkAfterSwap, keptCopies, measuring }: HeldBackSwap
): HeldBackSwapResult {
  const graph = editor.graph
  let change = emptyDocumentChange(pageId)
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
    // A failure is left to the caller, which rolls it back with the property part: recordEdit's
    // own rollback would report a discard while that part is still applied.
    () =>
      attempt(() => {
        const { swapped } = collectVariantSwaps(graph, () =>
          reconcileVariableLayouts(
            graph,
            { subtrees: outermostInstances(graph, instanceIds) },
            measuring
          )
        )
        checkAfterSwap()
        return swapped
      })
  )
  if (outcome.failed) {
    throw outcome.error
  }
  const changes = isEmptyDocumentChange(change)
    ? []
    : withKeptCopiesMoved(documentStep(label, change, 'keep'), keptCopies.moved()).changes
  return { changes, swapped: outcome.value }
}
