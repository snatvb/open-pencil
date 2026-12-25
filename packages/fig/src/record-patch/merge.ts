import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { orderKeyBetween } from '@open-pencil/scene-graph/order-keys'

import { symbolDataOf } from '../instance-overrides/types'
import { entryOf, guidKey, isVariable, type RecordEntry } from './entry'
import { patchedRecord, type FigRecordFieldPatch } from './fields'
import { goneIds, type ReplacedRecord } from './gone'
import { withRenamedProperties, type FigPropertyRename } from './property-names'
import {
  isWholeReset,
  withInteractionsOf,
  withoutResetOverrides,
  type FigOverrideReset
} from './reset'
import { withUnreadFields } from './unread'

/**
 * What an edited document changes in the archive it was opened from: the records to write, by
 * GUID, and the records to drop. Records nobody touched stay as the archive saved them.
 */
export interface FigRecordPatch {
  /** Written in place of the archive's record with the same GUID, or added after the rest. */
  records: NodeChange[]
  /** Changed fields of records the archive holds, merged into them. */
  fields?: FigRecordFieldPatch[]
  propertyRenames?: FigPropertyRename[]
  swapped?: GUID[]
  resets?: FigOverrideReset[]
  /** Blobs the records add; their indices continue after the archive's. */
  blobs: Uint8Array[]
  /** Dropped together with every record below them. */
  removed: GUID[]
  /** The records hold every variable and collection, so the archive's are dropped. */
  replaceVariables: boolean
}

/** The removed records and those below them, except records the patch writes elsewhere. */
function removedRecords(
  records: ReadonlyArray<RecordEntry<unknown>>,
  roots: readonly GUID[],
  written: ReadonlySet<string>
): Set<string> {
  const children = new Map<string, string[]>()
  for (const record of records) {
    if (!record.id || !record.parent) continue
    const siblings = children.get(record.parent) ?? []
    siblings.push(record.id)
    children.set(record.parent, siblings)
  }
  const removed = new Set<string>()
  const pending = roots.map(guidToString)
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (removed.has(id) || written.has(id)) continue
    removed.add(id)
    for (const child of children.get(id) ?? []) pending.push(child)
  }
  return removed
}

/** Writes records in order, holding back one whose new parent has not been written yet. */
function createRecordWriter<Value>(
  written: ReadonlyMap<string, unknown>,
  archiveIds: ReadonlySet<string>
) {
  const result: Array<RecordEntry<Value>> = []
  const emitted = new Set<string>()
  const waiting = new Map<string, Array<RecordEntry<Value>>>()
  const isPending = (parent: string | undefined): parent is string =>
    !!parent && !emitted.has(parent) && written.has(parent) && !archiveIds.has(parent)
  const emit = (entry: RecordEntry<Value>): void => {
    if (isPending(entry.parent)) {
      waiting.set(entry.parent, [...(waiting.get(entry.parent) ?? []), entry])
      return
    }
    result.push(entry)
    if (!entry.id) return
    emitted.add(entry.id)
    const children = waiting.get(entry.id) ?? []
    waiting.delete(entry.id)
    for (const child of children) emit(child)
  }
  return {
    emit,
    emitted: (id: string) => emitted.has(id),
    finish(): Array<RecordEntry<Value>> {
      for (const children of waiting.values()) for (const child of children) result.push(child)
      return result
    }
  }
}

/** The last position under each parent among records that keep the position they have. */
function lastPositions(
  entries: ReadonlyArray<RecordEntry<unknown>>,
  archivePositions: ReadonlyMap<string, NodeChange['parentIndex']>
): Map<string, string> {
  const last = new Map<string, string>()
  for (const entry of entries) {
    const position = entry.parentIndex?.position
    const moves = isVariable(entry) && !(entry.id && archivePositions.has(entry.id))
    if (!entry.parent || !position || moves) continue
    if (position > (last.get(entry.parent) ?? '')) last.set(entry.parent, position)
  }
  return last
}

/**
 * Variables return to the places they had; new ones go after their canvas's last child, so no
 * position is shared with the styles and variables the archive keeps there.
 */
function placeVariableRecords(
  entries: ReadonlyArray<RecordEntry<unknown>>,
  archivePositions: ReadonlyMap<string, NodeChange['parentIndex']>
): void {
  const last = lastPositions(entries, archivePositions)
  for (const entry of entries) {
    if (!isVariable(entry) || entry.value instanceof Uint8Array) continue
    const record = entry.value as NodeChange
    const kept = entry.id ? archivePositions.get(entry.id) : undefined
    if (kept) record.parentIndex = structuredClone(kept)
    else if (entry.parent && record.parentIndex) {
      const position = orderKeyBetween(last.get(entry.parent) ?? null, null)
      record.parentIndex = { ...record.parentIndex, position }
      last.set(entry.parent, position)
    }
  }
}

/**
 * The archive's records that the patch writes, each beside what takes its place: the patch's own
 * record, or the archive's with the fields or property names the patch changes.
 */
function replacedRecords<Value>(
  archive: ReadonlyArray<RecordEntry<Value>>,
  patch: Pick<FigRecordPatch, 'fields' | 'propertyRenames' | 'swapped' | 'resets'>,
  removed: ReadonlySet<string>,
  written: ReadonlyMap<string, RecordEntry<NodeChange>>,
  decode: (value: Value) => NodeChange
): Map<string, ReplacedRecord> {
  const fields = new Map((patch.fields ?? []).map((entry) => [guidToString(entry.guid), entry]))
  const renames = new Map(
    (patch.propertyRenames ?? []).map((entry) => [guidToString(entry.guid), entry.guidByReplacedId])
  )
  const swapped = new Set((patch.swapped ?? []).map(guidToString))
  const resets = new Map((patch.resets ?? []).map((entry) => [guidToString(entry.guid), entry]))
  const replaced = new Map<string, ReplacedRecord>()
  for (const entry of archive) {
    if (!entry.id || removed.has(entry.id)) continue
    const whole = written.get(entry.id)
    const changed = fields.get(entry.id)
    const renamed = renames.get(entry.id)
    const reset = resets.get(entry.id)
    if (!whole && !changed && !renamed && !reset) continue
    const record = decode(entry.value)
    const kept = reset ? withoutResetOverrides(record, reset.paths) : record
    const saved = renamed ? withRenamedProperties(kept, renamed) : kept
    if (whole) {
      replaced.set(entry.id, { saved, written: whole.value, hasSwap: swapped.has(entry.id) })
    } else if (changed) {
      const patched = patchedRecord(kept, changed)
      const result = renamed ? withRenamedProperties(patched, renamed) : patched
      replaced.set(entry.id, { saved, written: result, hasSwap: true })
    } else if (saved !== record || (reset && isWholeReset(reset))) {
      replaced.set(entry.id, { saved, written: saved, hasSwap: false })
    }
  }
  return replaced
}

function shownComponent<Value>(
  archive: ReadonlyArray<RecordEntry<Value>>,
  written: ReadonlyMap<string, RecordEntry<NodeChange>>,
  instance: NodeChange,
  decode: (value: Value) => NodeChange
): NodeChange | undefined {
  const componentId = guidKey(symbolDataOf(instance)?.symbolID)
  const component = archive.find(({ id }) => id !== undefined && id === componentId)
  return component ? decode(component.value) : written.get(componentId ?? '')?.value
}

export function completeWrittenRecords<Value>(
  archive: ReadonlyArray<RecordEntry<Value>>,
  patch: Omit<FigRecordPatch, 'blobs' | 'records' | 'removed'>,
  removed: ReadonlySet<string>,
  written: Map<string, RecordEntry<NodeChange>>,
  decode: (value: Value) => NodeChange
): void {
  const replaced = replacedRecords(archive, patch, removed, written, decode)
  const isGone = goneIds(archive, removed, replaced, patch.replaceVariables)
  const resetInstances = new Set(
    (patch.resets ?? []).filter(isWholeReset).map(({ guid }) => guidToString(guid))
  )
  for (const [id, { saved, written: record, hasSwap }] of replaced) {
    const completed = withUnreadFields(saved, record, { isGone, hasSwap })
    const component = resetInstances.has(id)
      ? shownComponent(archive, written, completed, decode)
      : undefined
    const result = component ? withInteractionsOf(component, completed, isGone) : completed
    written.set(id, entryOf(result))
  }
}

export function entriesById(records: readonly NodeChange[]): Map<string, RecordEntry<NodeChange>> {
  return new Map(
    records.map(entryOf).flatMap((entry) => (entry.id ? [[entry.id, entry] as const] : []))
  )
}

/**
 * Merge a patch into the archive's records. Untouched records keep their place; a written
 * record takes its archive record's, and one whose parent is new follows that parent. What the
 * archive's record holds that OpenPencil does not read stays in the one written for it.
 */
export function mergeRecords<Value>(
  archive: ReadonlyArray<RecordEntry<Value>>,
  patch: Omit<FigRecordPatch, 'blobs'>,
  decode: (value: Value) => NodeChange
): Array<RecordEntry<Value | NodeChange>> {
  const written = entriesById(patch.records)
  // A record an edit moved has left a removed parent; one it left in place goes with it.
  const moved = (patch.fields ?? []).flatMap(({ guid, set }) =>
    'parentIndex' in set ? [guidToString(guid)] : []
  )
  const removed = removedRecords(archive, patch.removed, new Set([...written.keys(), ...moved]))
  completeWrittenRecords(archive, patch, removed, written, decode)
  const archiveIds = new Set(archive.flatMap((entry) => entry.id ?? []))
  const archivePositions = new Map<string, NodeChange['parentIndex']>()
  const writer = createRecordWriter<Value | NodeChange>(written, archiveIds)

  for (const entry of archive) {
    if (entry.id && removed.has(entry.id)) continue
    const replacement = entry.id ? written.get(entry.id) : undefined
    if (patch.replaceVariables && isVariable(entry)) {
      // A variable the records still hold takes its old place; one they dropped is gone.
      if (entry.id) archivePositions.set(entry.id, entry.parentIndex)
      if (replacement) writer.emit(replacement)
      continue
    }
    writer.emit(replacement ?? entry)
  }
  for (const entry of written.values())
    if (entry.id && !writer.emitted(entry.id) && !archiveIds.has(entry.id)) writer.emit(entry)
  const result = writer.finish()
  if (patch.replaceVariables) placeVariableRecords(result, archivePositions)
  return result
}

/** Merge a patch into decoded archive records. */
export function patchFigRecords(
  archive: readonly NodeChange[],
  patch: Omit<FigRecordPatch, 'blobs'>
): NodeChange[] {
  return mergeRecords(archive.map(entryOf), patch, (record) => record).map((entry) => entry.value)
}
