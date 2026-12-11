import type { SceneGraph } from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor/create'
import { reconcileVariableLayouts } from '#core/layout/variables'

import { emptyDocumentChange } from './document-change'
import { collectKeptCopiesMoved, withKeptCopiesMoved } from './kept-copies'
import { documentStep, type UndoChange } from './step'

export type VariantSwapEditor = Pick<Editor, 'graph' | 'recordEdit'>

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
  label: string,
  pageId: string
): UndoChange[] {
  const keptCopies = collectKeptCopiesMoved(editor.graph)
  let change = emptyDocumentChange(pageId)
  try {
    editor.recordEdit(
      {
        label,
        pageId,
        push: false,
        selection: 'keep',
        onRecorded: (recorded) => {
          change = recorded
        }
      },
      () =>
        reconcileVariableLayouts(editor.graph, {
          subtrees: outermostInstances(editor.graph, instanceIds)
        })
    )
  } finally {
    keptCopies.stop()
  }
  return withKeptCopiesMoved(documentStep(label, change, 'keep'), keptCopies.moved()).changes
}
