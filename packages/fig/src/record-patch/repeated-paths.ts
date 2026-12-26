import { groupBy } from 'es-toolkit/array'

import type { SymbolOverride } from '../instance-overrides/types'
import { entryPathKey } from './fields'

export function overridesByPath(
  overrides: readonly SymbolOverride[]
): Map<string, SymbolOverride[]> {
  return new Map(
    Object.entries(groupBy(overrides, ({ guidPath }) => entryPathKey(guidPath?.guids)))
  )
}

export function appliedInOrder(entries: readonly SymbolOverride[]): SymbolOverride {
  return entries.length === 1 ? entries[0] : Object.assign({}, ...entries)
}

export function foldedInto(count: number, entries: readonly SymbolOverride[]): SymbolOverride[] {
  if (count === 0 || entries.length <= count) {
    return [...entries]
  }
  const last = count - 1
  return [...entries.slice(0, last), appliedInOrder(entries.slice(last))]
}
