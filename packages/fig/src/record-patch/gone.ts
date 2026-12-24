import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

import { isVariable, type RecordEntry } from './entry'

export interface ReplacedRecord {
  saved: NodeChange
  written: NodeChange
  hasSwap: boolean
}

function definedIds(record: NodeChange): string[] {
  const properties = (record.componentPropDefs ?? []) as { id?: GUID }[]
  const modes = record.variableSetModes ?? []
  return [...properties, ...modes].flatMap(({ id }) => (id ? [guidToString(id)] : []))
}

export function goneIds(
  archive: ReadonlyArray<RecordEntry<unknown>>,
  removed: ReadonlySet<string>,
  replaced: ReadonlyMap<string, ReplacedRecord>,
  replaceVariables: boolean
): (id: GUID) => boolean {
  const gone = new Set(removed)
  if (replaceVariables) {
    for (const entry of archive) {
      if (entry.id && isVariable(entry) && !replaced.has(entry.id)) {
        gone.add(entry.id)
      }
    }
  }
  const pairs = [...replaced.values()]
  for (const id of pairs.flatMap(({ saved }) => definedIds(saved))) {
    gone.add(id)
  }
  for (const id of pairs.flatMap(({ written }) => definedIds(written))) {
    gone.delete(id)
  }
  return (id) => gone.has(guidToString(id))
}
