import type { NodeChange } from '@open-pencil/kiwi/fig/codec'

import { definitionsOf, guidOf } from './component-sets'
import { assignedGuids, copiesOf, referencedGuids } from './variant-properties'

type ParentOf = (record: NodeChange) => NodeChange | undefined

const definedIds = (record: NodeChange | undefined) =>
  record ? definitionsOf(record).map(({ id }) => guidOf(id)) : []

function repeatedDefinitions(records: NodeChange[]): string[] {
  const defined = records.flatMap((record) => definedIds(record).map((id) => `${id}`))
  return defined
    .filter((id, index) => defined.indexOf(id) !== index)
    .map((id) => `${id} is defined twice`)
}

function brokenCopies(variant: NodeChange, set: NodeChange): string[] {
  const copied = copiesOf(variant).flatMap(({ parentPropDefId }) =>
    parentPropDefId ? [guidOf(parentPropDefId)] : []
  )
  const shared = definitionsOf(set).flatMap(({ id, type }) =>
    type === 'VARIANT' ? [] : [guidOf(id)]
  )
  return [
    ...shared.filter((id) => !copied.includes(id)).map((id) => `${variant.name} copies no ${id}`),
    ...copied
      .filter((id) => !shared.includes(id))
      .map((id) => `${variant.name} copies ${id}, not its set’s`)
  ]
}

function componentAround(record: NodeChange, parentOf: ParentOf): NodeChange | undefined {
  const parent = parentOf(record)
  return !parent || parent.type === 'SYMBOL' ? parent : componentAround(parent, parentOf)
}

export function brokenPropertyLinks(records: NodeChange[]): string[] {
  const byGuid = new Map(records.map((record) => [guidOf(record.guid), record]))
  const parentOf: ParentOf = (record) => byGuid.get(guidOf(record.parentIndex?.guid))
  const copies = records.flatMap((record) => {
    const set = parentOf(record)
    const isVariant = record.type === 'SYMBOL' && definedIds(set).length > 0
    return set && isVariant ? brokenCopies(record, set) : []
  })
  const undefinedIn = (component: NodeChange | undefined, ids: (string | null)[], name = '') =>
    ids
      .filter((id) => !definedIds(component).includes(id))
      .map((id) => `${name} names ${id}, which ${component?.name} does not define`)
  const names = records.flatMap((record) => {
    const main = byGuid.get(guidOf(record.symbolData?.symbolID))
    const around = record.type === 'SYMBOL' ? record : componentAround(record, parentOf)
    return [
      ...undefinedIn(around, referencedGuids(record), record.name),
      ...undefinedIn(main, assignedGuids(record), record.name)
    ]
  })
  return [...repeatedDefinitions(records), ...copies, ...names]
}
