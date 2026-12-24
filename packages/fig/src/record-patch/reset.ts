import { compact } from 'es-toolkit/array'
import { omit } from 'es-toolkit/object'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'

import {
  symbolDataOf,
  symbolOverridesOf,
  withSymbolOverrides,
  type SymbolOverride
} from '../instance-overrides/types'
import { VARIABLE_CONSUMPTION_MAPS } from '../node-change/variable/bindings'
import { bindingsOf } from './entry'
import { entryPathKey } from './fields'
import { isUnreadBinding, isUnreadField, withoutGone, type IsGone } from './unread'

export interface FigOverrideReset {
  guid: GUID
  /** Each reset layer, the ones inside it included; an empty path is the whole instance. */
  paths: GUID[][]
}

export const isWholeReset = ({ paths }: Pick<FigOverrideReset, 'paths'>): boolean =>
  paths.some(({ length }) => length === 0)

const instancePath = (record: NodeChange): string =>
  entryPathKey(compact([symbolDataOf(record)?.symbolID]))

const holdsFields = (entry: SymbolOverride): boolean =>
  Object.keys(entry).some((field) => field !== 'guidPath')

function withoutUnread(entry: SymbolOverride): SymbolOverride {
  const fields = Object.keys(entry).filter((field) => isUnreadField(field))
  const maps = VARIABLE_CONSUMPTION_MAPS.filter((map) =>
    bindingsOf(entry, map).some(isUnreadBinding)
  )
  if (fields.length === 0 && maps.length === 0) {
    return entry
  }
  const result: SymbolOverride = omit(entry, [...fields, ...maps])
  for (const map of maps) {
    const entries = bindingsOf(entry, map).filter((binding) => !isUnreadBinding(binding))
    if (entries.length > 0) {
      result[map] = { entries }
    }
  }
  return result
}

function withoutInteractionsAt(record: NodeChange, path: string): NodeChange {
  const overrides = symbolOverridesOf(record)
  const holdsInteractions = (entry: SymbolOverride) =>
    entryPathKey(entry.guidPath?.guids) === path && 'prototypeInteractions' in entry
  if (!overrides.some(holdsInteractions)) {
    return record
  }
  const kept = overrides.map((entry) =>
    holdsInteractions(entry) ? omit(entry, ['prototypeInteractions']) : entry
  )
  return withSymbolOverrides(record, kept.filter(holdsFields))
}

/** Figma writes a copy of the component's interactions on an instance's record. */
export function withInteractionsOf(
  component: NodeChange,
  instance: NodeChange,
  isGone: IsGone
): NodeChange {
  const kept = withoutGone(component.prototypeInteractions, isGone)
  return {
    ...withoutInteractionsAt(instance, instancePath(instance)),
    prototypeInteractions: Array.isArray(kept) ? kept : []
  }
}

function isResetAt(path: readonly GUID[], resets: ReadonlySet<string>): boolean {
  return (
    resets.has(entryPathKey([])) ||
    path.some((_, index) => resets.has(entryPathKey(path.slice(0, index + 1))))
  )
}

export function withoutResetOverrides(
  record: NodeChange,
  paths: readonly (readonly GUID[])[]
): NodeChange {
  const overrides = symbolOverridesOf(record)
  const resets = new Set(paths.map(entryPathKey))
  const isWhole = resets.has(entryPathKey([]))
  const ownPath = instancePath(record)
  const kept = overrides.map((entry) => {
    const path = entry.guidPath?.guids ?? []
    const isOwn = isWhole && entryPathKey(path) === ownPath
    return !isOwn && isResetAt(path, resets) ? withoutUnread(entry) : entry
  })
  const isStripped = kept.some((entry, index) => entry !== overrides[index])
  return isStripped ? withSymbolOverrides(record, kept.filter(holdsFields)) : record
}
