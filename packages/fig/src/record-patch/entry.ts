import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, VariableConsumptionEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

const VARIABLE_TYPES = new Set(['VARIABLE', 'VARIABLE_SET'])

/** A GUID as `session:local`, or undefined when there is none. */
export function guidKey(guid: GUID | undefined): string | undefined {
  return guid ? guidToString(guid) : undefined
}

export const bindingsOf = (fields: Record<string, unknown>, map: string) =>
  (fields[map] as { entries?: VariableConsumptionEntry[] } | undefined)?.entries ?? []

export function isGuidLike(value: object): value is GUID {
  return (
    'sessionID' in value &&
    'localID' in value &&
    typeof value.sessionID === 'number' &&
    typeof value.localID === 'number'
  )
}

export function forEachGuid(value: unknown, visit: (id: GUID) => void): void {
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) {
    return
  }
  if (isGuidLike(value)) {
    visit(value)
    return
  }
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    forEachGuid(item, visit)
  }
}

/** Figma gives a property the GUID of a variable's mode, so each kind has a map of its own. */
export interface FigRenumberedIds {
  records: ReadonlyMap<string, GUID>
  properties: ReadonlyMap<string, GUID>
  modes: ReadonlyMap<string, GUID>
}

type IdKind = keyof FigRenumberedIds

const ID_KIND_BY_FIELD: ReadonlyMap<string, IdKind> = new Map([
  ['componentPropDefs', 'properties'],
  ['parentPropDefId', 'properties'],
  ['defId', 'properties'],
  ['defID', 'properties'],
  ['propDefId', 'properties'],
  ['guidKey', 'properties'],
  ['variableSetModes', 'modes'],
  ['parentModeId', 'modes'],
  ['modeID', 'modes'],
  ['variableModeID', 'modes'],
  ['targetVariableModeID', 'modes']
])

const idKindOf = (field: string, holder: IdKind): IdKind =>
  field === 'id' ? holder : (ID_KIND_BY_FIELD.get(field) ?? 'records')

export function withRenumberedIds<T>(value: T, ids: FigRenumberedIds): T {
  if (Object.values(ids).every(({ size }) => size === 0)) {
    return value
  }
  const renumbered = (item: unknown, kind: IdKind): unknown => {
    if (!item || typeof item !== 'object' || ArrayBuffer.isView(item)) {
      return item
    }
    if (isGuidLike(item)) {
      return ids[kind].get(guidToString(item)) ?? item
    }
    return Array.isArray(item)
      ? item.map((entry) => renumbered(entry, kind))
      : Object.fromEntries(
          Object.entries(item).map(([key, field]) => [key, renumbered(field, idKindOf(key, kind))])
        )
  }
  return renumbered(value, 'records') as T
}

/**
 * A record as merging sees it: its identity, place and type, with its contents either the bytes
 * the archive holds or a record to encode.
 */
export interface RecordEntry<Value> {
  id: string | undefined
  parent: string | undefined
  type: string | undefined
  /** Whether the record is marked deleted, which readers skip. */
  deleted?: boolean
  parentIndex: NodeChange['parentIndex']
  value: Value
}

export function entryOf(record: NodeChange): RecordEntry<NodeChange> {
  return {
    id: guidKey(record.guid),
    parent: guidKey(record.parentIndex?.guid),
    type: record.type,
    deleted: record.phase === 'REMOVED',
    parentIndex: record.parentIndex,
    value: record
  }
}

export const isVariable = (entry: { type: string | undefined }) =>
  !!entry.type && VARIABLE_TYPES.has(entry.type)

/**
 * The entries without those a reader passes over for another with the same GUID: it takes the
 * last live one (`currentRecords`), and a deleted one stays only when none is live.
 */
export function withoutRepeats<Entry extends RecordEntry<unknown>>(
  entries: readonly Entry[]
): readonly Entry[] {
  const kept = new Map<string, Entry>()
  for (const entry of entries) {
    if (!entry.id) continue
    const earlier = kept.get(entry.id)
    if (!earlier || earlier.deleted || !entry.deleted) kept.set(entry.id, entry)
  }
  return entries.filter((entry) => !entry.id || kept.get(entry.id) === entry)
}
