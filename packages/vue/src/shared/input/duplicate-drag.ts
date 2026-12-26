import type { Editor, MovePlace } from '@open-pencil/core'

import type { DragMove } from '#vue/shared/input/types'

function subtreeIds(id: string, editor: Editor): string[] {
  return [id, ...editor.graph.flattenTree(id).map(({ node }) => node.id)]
}

export function duplicateAndDrag(
  cx: number,
  cy: number,
  sx: number,
  sy: number,
  editor: Editor
): { originals: Map<string, MovePlace>; drag: DragMove } {
  const previousSelection = new Set(editor.state.selectedIds)
  const sources = [...previousSelection].flatMap((id) => editor.graph.getNode(id) ?? [])
  const newOriginals = new Map<string, MovePlace>(
    editor
      .duplicateForDrag(sources)
      .map(({ id, x, y, parentId }) => [
        id,
        { x, y, parentId: parentId ?? editor.state.currentPageId }
      ])
  )
  editor.select([...newOriginals.keys()])
  editor.requestRender()
  return {
    originals: newOriginals,
    drag: {
      type: 'move',
      startX: cx,
      startY: cy,
      currentX: cx,
      currentY: cy,
      appliedDx: 0,
      appliedDy: 0,
      startScreenX: sx,
      startScreenY: sy,
      dragStarted: true,
      originals: newOriginals,
      duplicated: true,
      duplicatedPreviousSelection: previousSelection,
      duplicatedIds: new Set([...newOriginals.keys()].flatMap((id) => subtreeIds(id, editor)))
    }
  }
}
