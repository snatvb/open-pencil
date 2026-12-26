import { omitBy } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, VariableConsumptionEntry } from '@open-pencil/kiwi/fig/codec'

import { PROPERTY_BOUND_FIELDS } from '../document/property-records'
import { symbolDataOf, withSymbolOverrides, type SymbolOverride } from '../instance-overrides/types'
import { exportsListedByFigma } from '../node-change/export/settings'
import { ADDRESS_BY_VARIABLE_FIELD } from '../node-change/motion/fields'
import {
  TEXT_RUN_BINDING_FIELDS,
  VARIABLE_BINDING_FIELDS,
  VARIABLE_CONSUMPTION_MAPS
} from '../node-change/variable/bindings'
import { resolvesVariant, VARIANT_PROPERTIES_FIELD } from '../node-change/variable/variants'
import { bindingsOf, forEachGuid, guidKey, isGuidLike } from './entry'
import { entryPathKey } from './fields'
import { READ_FIELDS } from './read-fields'
import { appliedInOrder, foldedInto, overridesByPath } from './repeated-paths'

type Fields = Record<string, unknown>

type OverridesByPath = ReadonlyMap<string, readonly SymbolOverride[]>

export type IsGone = (id: GUID) => boolean

export interface SaveContext {
  isGone: IsGone
  hasSwap: boolean
}

export const READ_BINDINGS: ReadonlySet<string> = new Set([
  ...Object.values(VARIABLE_BINDING_FIELDS),
  ...Object.values(TEXT_RUN_BINDING_FIELDS),
  ...PROPERTY_BOUND_FIELDS,
  ...ADDRESS_BY_VARIABLE_FIELD.keys()
])

export const isUnreadBinding = (entry: VariableConsumptionEntry): boolean =>
  entry.variableField !== undefined &&
  !READ_BINDINGS.has(entry.variableField) &&
  !resolvesVariant(entry)

export const isUnreadField = (field: string, recordType?: string): boolean =>
  !READ_FIELDS.has(field) && !(field === 'prototypeInteractions' && recordType === 'SLIDE')

function namesGone(value: unknown, isGone: IsGone): boolean {
  let found = false
  forEachGuid(value, (id) => {
    found ||= isGone(id)
  })
  return found
}

const isVariableValue = (value: object): boolean => 'dataType' in value

export function withoutGone(value: unknown, isGone: IsGone): unknown {
  if (!namesGone(value, isGone)) {
    return value
  }
  if (Array.isArray(value)) {
    const isPath = value.some((item) => !!item && typeof item === 'object' && isGuidLike(item))
    if (isPath) {
      return undefined
    }
    const kept = value.map((item) => withoutGone(item, isGone)).filter((item) => item !== undefined)
    return kept.length > 0 ? kept : undefined
  }
  const fields = value as Fields
  if (isGuidLike(fields) || isVariableValue(fields)) {
    return undefined
  }
  const kept = Object.entries(fields).map(([key, item]) => [key, withoutGone(item, isGone)])
  return kept.some(([, item]) => item === undefined) ? undefined : Object.fromEntries(kept)
}

const LOCK_READ_ELSEWHERE: Readonly<Record<string, (fields: Fields) => boolean>> = {
  lockMode: ({ locked }) => !!locked,
  proportionsConstrained: ({ targetAspectRatio }) =>
    !!(targetAspectRatio as NodeChange['targetAspectRatio'])?.value
}

function isOfChangedLock(field: string, saved: Fields, written: Fields): boolean {
  if (!Object.hasOwn(LOCK_READ_ELSEWHERE, field)) {
    return false
  }
  const isLocked = LOCK_READ_ELSEWHERE[field]
  return isLocked(saved) !== isLocked(written)
}

interface LayerContext {
  isGone: IsGone
  isSameVariant: boolean
  recordType?: string
  afterAllEntries: { saved: Fields; written: Fields }
}

function isKeptOnLayer(field: string, { afterAllEntries, isGone }: LayerContext): boolean {
  const { saved, written } = afterAllEntries
  return withoutGone(saved[field], isGone) !== undefined && !isOfChangedLock(field, saved, written)
}

function unreadFields(saved: Fields, written: Fields, context: LayerContext): Fields {
  const result: Fields = {}
  for (const [field, value] of Object.entries(saved)) {
    const isWritten = written[field] !== undefined
    if (isWritten || !isUnreadField(field, context.recordType) || !isKeptOnLayer(field, context)) {
      continue
    }
    const kept = withoutGone(value, context.isGone)
    if (kept !== undefined) {
      result[field] = kept
    }
  }
  return result
}

function goneBindings({ afterAllEntries, isGone }: LayerContext): Set<string | undefined> {
  const bindings = VARIABLE_CONSUMPTION_MAPS.flatMap((map) =>
    bindingsOf(afterAllEntries.saved, map)
  )
  return new Set(
    bindings.flatMap((entry) => (namesGone(entry, isGone) ? [entry.variableField] : []))
  )
}

/**
 * In Figma the variant binding would undo a variant picked here, so one nobody reads goes with the
 * variant.
 */
function withUnreadBindings(saved: Fields, written: Fields, context: LayerContext): Fields {
  const { isGone, isSameVariant } = context
  const isKept = (entry: VariableConsumptionEntry) =>
    isSameVariant || entry.variableField !== VARIANT_PROPERTIES_FIELD || resolvesVariant(entry)
  const gone = goneBindings(context)
  const changed: Fields = {}
  for (const map of VARIABLE_CONSUMPTION_MAPS) {
    const own = bindingsOf(written, map)
    const bound = new Set(own.map(({ variableField }) => variableField))
    const added = bindingsOf(saved, map).filter(
      (entry) =>
        isUnreadBinding(entry) &&
        !bound.has(entry.variableField) &&
        !gone.has(entry.variableField) &&
        !namesGone(entry, isGone)
    )
    const entries = [...own, ...added].filter(isKept)
    const isSame = isEqual(entries, own)
    if (!isSame) {
      changed[map] =
        entries.length > 0 ? { ...(written[map] as object | undefined), entries } : undefined
    }
  }
  return Object.keys(changed).length > 0
    ? omitBy({ ...written, ...changed }, (value) => value === undefined)
    : written
}

const isSameComponent = (saved: GUID | undefined, written: GUID | undefined): boolean =>
  guidKey(saved) === guidKey(written)

function isInside(path: readonly GUID[], paths: ReadonlySet<string>): boolean {
  return path.some((_, end) => end > 0 && paths.has(entryPathKey(path.slice(0, end))))
}

/** Records written whole may add or omit a component name without a swap, so one side naming none needs `hasSwap`. */
function swappedPaths(
  saved: OverridesByPath,
  written: OverridesByPath,
  hasSwap: boolean
): Set<string> {
  return new Set(
    [...saved.keys(), ...written.keys()].filter((key) => {
      const [from, to] = [saved, written].map(
        (overrides) => appliedInOrder(overrides.get(key) ?? []).overriddenSymbolID
      )
      return (hasSwap || (from && to)) && !isSameComponent(from, to)
    })
  )
}

function withUnread(saved: Fields, written: Fields, context: LayerContext): Fields {
  const added = unreadFields(saved, written, context)
  const fields = Object.keys(added).length > 0 ? { ...written, ...added } : written
  return withUnreadBindings(saved, fields, context)
}

const listsSameExports = (saved: Fields, written: Fields): boolean =>
  isEqual(
    exportsListedByFigma((saved as NodeChange).exportSettings),
    exportsListedByFigma((written as NodeChange).exportSettings)
  )

function withUnreadExports<Written extends Fields>(saved: Fields, written: Written): Written {
  const { exportSettings } = saved
  return exportSettings && listsSameExports(saved, written)
    ? { ...written, exportSettings }
    : written
}

function layerOverrides(
  saved: readonly SymbolOverride[],
  written: readonly SymbolOverride[],
  context: Omit<LayerContext, 'afterAllEntries'>
): SymbolOverride[] {
  const afterAllEntries = { saved: appliedInOrder(saved), written: appliedInOrder(written) }
  const kept = foldedInto(written.length, saved).map(({ guidPath, ...fields }, index) => {
    const own = written.at(index) ?? {}
    const merged = withUnread(fields, withUnreadExports(fields, own), {
      ...context,
      afterAllEntries
    })
    return merged === own ? own : { guidPath, ...merged }
  })
  return [...kept, ...written.slice(kept.length)]
}

type EntryMap = ReadonlyMap<SymbolOverride, SymbolOverride>

function insertedAfterNeighbours(
  written: readonly SymbolOverride[],
  saved: readonly SymbolOverride[],
  writtenFor: EntryMap,
  added: EntryMap
): SymbolOverride[] {
  const leading: SymbolOverride[] = []
  const following = new Map<SymbolOverride, SymbolOverride[]>()
  let run = leading
  for (const entry of saved) {
    const neighbour = writtenFor.get(entry)
    const addition = added.get(entry)
    if (neighbour) {
      run = following.get(neighbour) ?? []
      following.set(neighbour, run)
    } else if (addition) {
      run.push(addition)
    }
  }
  return [...leading, ...written.flatMap((entry) => [entry, ...(following.get(entry) ?? [])])]
}

function withUnreadOverrides(
  saved: readonly SymbolOverride[],
  written: readonly SymbolOverride[],
  { isGone, hasSwap }: SaveContext
): SymbolOverride[] {
  const [before, after] = [overridesByPath(saved), overridesByPath(written)]
  const swapped = swappedPaths(before, after, hasSwap)
  const completed = new Map<SymbolOverride, SymbolOverride>()
  const writtenFor = new Map<SymbolOverride, SymbolOverride>()
  const added = new Map<SymbolOverride, SymbolOverride>()
  for (const [key, entries] of before) {
    const path = entries[0].guidPath?.guids ?? []
    if (path.some(isGone) || isInside(path, swapped)) {
      continue
    }
    const own = after.get(key) ?? []
    const result = layerOverrides(entries, own, { isGone, isSameVariant: !swapped.has(key) })
    own.forEach((entry, index) => completed.set(entry, result[index]))
    entries.forEach((entry, index) => {
      if (own.length > 0) {
        writtenFor.set(entry, result[Math.min(index, own.length - 1)])
      } else if (Object.keys(result[index]).length > 0) {
        added.set(entry, result[index])
      }
    })
  }
  const complete = written.map((entry) => completed.get(entry) ?? entry)
  return insertedAfterNeighbours(complete, saved, writtenFor, added)
}

export function withUnreadFields(
  saved: NodeChange,
  written: NodeChange,
  context: SaveContext
): NodeChange {
  const before = symbolDataOf(saved)
  const after = symbolDataOf(written)
  const isSameVariant = isSameComponent(before?.symbolID, after?.symbolID)
  const result: NodeChange = withUnread(saved, withUnreadExports(saved, written), {
    isGone: context.isGone,
    isSameVariant,
    recordType: written.type ?? saved.type,
    afterAllEntries: { saved, written }
  })
  if (!before?.symbolOverrides || !after || !isSameVariant) {
    return result
  }
  return withSymbolOverrides(
    result,
    withUnreadOverrides(before.symbolOverrides, after.symbolOverrides ?? [], context)
  )
}
