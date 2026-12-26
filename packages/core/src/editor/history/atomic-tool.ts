import { omit } from 'es-toolkit/object'
import { isPlainObject } from 'es-toolkit/predicate'

import {
  captureTouchedCheckpoint,
  type TouchedCheckpoint
} from '@open-pencil/scene-graph/checkpoint'
import type { GroupFitOptions } from '@open-pencil/scene-graph/group-bounds'
import { trackRenames } from '@open-pencil/scene-graph/instances'
import { deferVariantSwaps } from '@open-pencil/scene-graph/variables'

import { layoutGroupFitOptions } from '#core/canvas/boolean'
import type { Editor } from '#core/editor/create'
import { layerEditRefusal } from '#core/editor/read-only'
import { resolveEditorProfile, type EditorProfileInputs } from '#core/editor/views'
import type { FigmaAPI } from '#core/figma-api'
import { runPropertyEdit } from '#core/figma-api/claims'
import { graphOf } from '#core/figma-api/graph'
import { isAtomicTool, type ToolDef } from '#core/tools/schema'

import { layoutAtomicChange, replayAtomicChange } from './atomic-layout'
import {
  countChangedLayers,
  documentChangeFromCheckpoint,
  emptyDocumentChange,
  recordChanges,
  type DocumentChange
} from './document-change'
import {
  swapHeldBackVariants,
  type HeldBackSwapResult,
  type VariantSwapEditor
} from './variant-swaps'

/**
 * The most layers one atomic edit may change. Layout that follows it is not counted, and neither
 * is a write of the value a layer already had.
 */
const MAX_ATOMIC_CHANGED_LAYERS = 10_000

function assertAtomicSize(changed: number): void {
  if (changed > MAX_ATOMIC_CHANGED_LAYERS) {
    throw new Error(
      `This edit changes ${changed} layers; one atomic agent edit may change at most ${MAX_ATOMIC_CHANGED_LAYERS}. Change fewer layers per call.`
    )
  }
}

/**
 * Runs an atomic tool that `executeAtomicTool` left with a `SlotClaimError`, inside the caller's
 * edit, which rolls it back when it fails. It may change as many layers as any atomic tool.
 */
export function executeSlotClaimingTool(
  figma: FigmaAPI,
  def: ToolDef,
  args: Record<string, unknown>
): unknown {
  const graph = graphOf(figma)
  const checkpoint = captureTouchedCheckpoint(graph)
  try {
    const edited: { result?: unknown } = {}
    const { renames } = trackRenames(graph, () => {
      edited.result = def.execute(figma, args)
    })
    const reportedUnderBothIds = renames.size
    assertAtomicSize(countChangedLayers(graph, checkpoint) - reportedUnderBothIds)
    return edited.result
  } finally {
    checkpoint.stop()
  }
}

type MutationEditor = Pick<Editor, 'runLayoutForNode' | 'requestRender' | 'pushUndoStep'> &
  VariantSwapEditor & {
    state: EditorProfileInputs
  }

export interface AtomicToolOptions {
  signal?: AbortSignal
  isLive?: () => boolean
  label?: string
  /**
   * Called once after preflight: the committed step's change, or an empty change for no-op,
   * source-only or rolled-back calls.
   */
  onRecorded?: (change: DocumentChange) => void
}

interface AtomicCommit {
  pageId: string
  label: string
  checkpoint: TouchedCheckpoint
  records: ReturnType<typeof recordChanges>
  deferred: readonly string[]
  measuring: GroupFitOptions
}

interface AtomicCommitted {
  recorded: DocumentChange | null
  swapped: string[] | null
}

function swapDeferredVariants(
  editor: MutationEditor,
  { pageId, label, checkpoint, deferred, measuring }: AtomicCommit
): HeldBackSwapResult | null {
  if (deferred.length === 0) {
    return null
  }
  return swapHeldBackVariants(editor, deferred, {
    label,
    pageId,
    checkAfterSwap: () => assertAtomicSize(countChangedLayers(editor.graph, checkpoint)),
    measuring
  })
}

function commitAtomicChange(editor: MutationEditor, commit: AtomicCommit): AtomicCommitted {
  const { pageId, label, checkpoint, records } = commit
  const graph = editor.graph
  const change = documentChangeFromCheckpoint(graph, pageId, checkpoint, records)
  const swaps = swapDeferredVariants(editor, commit)
  const swapChanges = swaps?.changes ?? []
  const withSwaps =
    swapChanges.length > 0
      ? documentChangeFromCheckpoint(graph, pageId, checkpoint, records)
      : change
  checkpoint.stop()
  const swapped = swaps?.swapped ?? null
  const contentChanged =
    swapChanges.length > 0 ||
    change.variables.length > 0 ||
    change.updated.some((update) => update.fields)
  if (!contentChanged) {
    if (change.updated.length) {
      replayAtomicChange(editor, change, 'before')
    }
    return { recorded: null, swapped }
  }
  editor.pushUndoStep({
    label,
    changes: [{ kind: 'document', change, selection: 'keep', layout: 'changed' }, ...swapChanges]
  })
  editor.requestRender()
  return { recorded: withSwaps, swapped }
}

function attachCause(failure: unknown, cause: unknown): void {
  if (!(failure instanceof Error)) {
    return
  }
  failure.cause =
    failure.cause === undefined
      ? cause
      : new AggregateError([failure.cause, cause], 'The edit and its rollback both failed')
}

function rollBackAtomicEdit(checkpoint: TouchedCheckpoint, failure: unknown): void {
  try {
    checkpoint.restore()
  } catch (restoreFailure) {
    attachCause(failure, restoreFailure)
  }
}

function withSwapsReported(result: unknown, swapped: string[] | null): unknown {
  if (swapped === null || !isPlainObject(result)) {
    return result
  }
  const rest = omit(result, ['swapped'])
  return swapped.length > 0 ? { ...rest, swapped } : rest
}

/**
 * Runs a tool that only changes properties of layers and variables, anywhere in the document, as
 * one undo step, and rolls it back whole when it fails. A variant a changed variable picks is
 * swapped after the property part passes the checks, in the same step, and the result lists the
 * swapped instances under `swapped`. It records the layers the graph reports it changing
 * (`SceneGraph.observeNodeChanges`), so its cost follows what it touches rather than the
 * document's size. Component synchronization remains editor-owned. A call that would turn
 * layers of a slot into others fails with a `SlotClaimError`, for the caller to record as an edit
 * that may change more than properties.
 *
 * No await is permitted between snapshot and commit. Browser events, other agents and
 * cancellation cannot interleave with this bounded transaction. Async tools use their
 * existing execution path and are not exposed through WebMCP.
 */
export function executeAtomicTool(
  editor: MutationEditor,
  figma: FigmaAPI,
  def: ToolDef,
  args: Record<string, unknown>,
  options: AtomicToolOptions = {}
): unknown {
  if (!isAtomicTool(def)) throw new Error(`Not an atomic tool: ${def.name}`)
  const refused = layerEditRefusal(resolveEditorProfile(editor.state))
  if (refused) throw refused
  options.signal?.throwIfAborted()
  if (editor.graph !== graphOf(figma) || options.isLive?.() === false) {
    throw new Error('The target document is no longer open')
  }
  const graph = graphOf(figma)
  const pageId = figma.currentPageId
  const checkpoint = captureTouchedCheckpoint(graph)
  const label = `${options.label ?? 'Agent'}: ${def.name}`
  let recorded = emptyDocumentChange(pageId)

  try {
    const { result, deferred } = deferVariantSwaps(graph, () =>
      runPropertyEdit(graph, () => def.execute(figma, args))
    )
    if (result instanceof Promise) throw new Error('Atomic tools must execute synchronously')
    if (result && typeof result === 'object' && 'error' in result) {
      throw new Error(String(result.error))
    }
    checkpoint.assertPropertiesOnly()
    assertAtomicSize(countChangedLayers(graph, checkpoint))
    const records = recordChanges(graph, checkpoint)
    layoutAtomicChange(graph, editor, records.variables.length > 0, checkpoint.reported)
    // Layout must not restructure the document either.
    checkpoint.assertPropertiesOnly()
    const committed = commitAtomicChange(editor, {
      pageId,
      label,
      checkpoint,
      records,
      deferred,
      measuring: layoutGroupFitOptions(figma.renderer, editor.graph)
    })
    recorded = committed.recorded ?? recorded
    return withSwapsReported(result, committed.swapped)
  } catch (error) {
    rollBackAtomicEdit(checkpoint, error)
    editor.requestRender()
    throw error
  } finally {
    options.onRecorded?.(recorded)
  }
}
