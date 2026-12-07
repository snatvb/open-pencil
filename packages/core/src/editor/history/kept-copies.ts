import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  keepCopiesAgain,
  observeKeptCopies,
  stopKeepingCopies,
  type KeptCopy,
  type KeptCopyMove
} from '@open-pencil/scene-graph/instances'

import type { EditorUndoEntry, UndoChange } from '#core/editor/history/step'

export interface KeptCopiesMoved {
  dropped: KeptCopy[]
  taken: KeptCopy[]
  kept: KeptCopy[]
}

interface LayerMoves {
  first: KeptCopyMove
  last: KeptCopyMove
}

function layerKey(copy: KeptCopy): string {
  return `${copy.parentId}/${copy.layerId}`
}

function leftAsItWas({ first, last }: LayerMoves): boolean {
  return first.kind !== 'listed' && last.kind === 'listed' && first.copy === last.copy
}

function netMoves(movesByLayer: Map<string, LayerMoves>): KeptCopiesMoved {
  const moved: KeptCopiesMoved = { dropped: [], taken: [], kept: [] }
  for (const layer of movesByLayer.values()) {
    if (leftAsItWas(layer)) {
      continue
    }
    const { first, last } = layer
    if (first.kind !== 'listed') {
      const removedOnRedo = last.kind === 'dropped' ? moved.dropped : moved.taken
      removedOnRedo.push(first.copy)
    }
    if (last.kind === 'listed') {
      moved.kept.push(last.copy)
    }
  }
  return moved
}

export function collectKeptCopiesMoved(graph: SceneGraph) {
  const movesByLayer = new Map<string, LayerMoves>()
  let waitingOutside = false
  const stopWaits = graph.observeNodeChanges({
    before: () => undefined,
    created: () => undefined,
    pause: () => {
      waitingOutside = true
    },
    resume: () => {
      waitingOutside = false
    }
  })
  const stopMoves = observeKeptCopies(graph, (move) => {
    if (waitingOutside) {
      return
    }
    const key = layerKey(move.copy)
    const first = movesByLayer.get(key)?.first ?? move
    movesByLayer.set(key, { first, last: move })
  })
  return {
    moved: () => netMoves(movesByLayer),
    stop: () => {
      stopMoves()
      stopWaits()
    }
  }
}

export function withKeptCopiesMoved(
  entry: EditorUndoEntry,
  moved: KeptCopiesMoved
): EditorUndoEntry {
  const changes: UndoChange[] = [...entry.changes]
  if (moved.taken.length > 0) {
    changes.unshift({ kind: 'kept-copies', copies: moved.taken, keptOn: 'before' })
  }
  if (moved.dropped.length > 0) {
    changes.unshift({ kind: 'dropped-kept-copies', copies: moved.dropped })
  }
  if (moved.kept.length > 0) {
    changes.push({ kind: 'kept-copies', copies: moved.kept, keptOn: 'after' })
  }
  return { ...entry, changes }
}

export function putKeptCopiesBack(graph: SceneGraph, moved: KeptCopiesMoved): void {
  stopKeepingCopies(graph, moved.kept)
  keepCopiesAgain(graph, moved.taken)
  keepCopiesAgain(graph, moved.dropped)
}
