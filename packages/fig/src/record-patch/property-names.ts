import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, VariableConsumptionEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

import type { ComponentPropAssignment, ComponentPropRef } from '../instance-overrides/types'

type GuidByReplacedId = ReadonlyMap<string, GUID>

export interface FigPropertyRename {
  guid: GUID
  references?: GuidByReplacedId
  assignments?: GuidByReplacedId
}

type Renamed = (id: GUID | undefined) => GUID | undefined

function withRenamedIds<T extends { defID?: GUID }>(items: T[], renamed: Renamed): T[] | null {
  return items.some(({ defID }) => renamed(defID))
    ? items.map((item) => ({ ...item, defID: renamed(item.defID) ?? item.defID }))
    : null
}

function renamedReferences(record: NodeChange, renamed: Renamed): Partial<NodeChange> {
  const references = (record.componentPropRefs ?? []) as ComponentPropRef[]
  const componentPropRefs = withRenamedIds(references, renamed)
  return componentPropRefs ? { componentPropRefs } : {}
}

function renamedAssignments(record: NodeChange, renamed: Renamed): Partial<NodeChange> {
  const assignments = (record.componentPropAssignments ?? []) as ComponentPropAssignment[]
  const componentPropAssignments = withRenamedIds(assignments, renamed)
  return componentPropAssignments ? { componentPropAssignments } : {}
}

const namedProperty = (entry: VariableConsumptionEntry) =>
  entry.variableData?.value?.propRefValue?.defId

function renamedParameter(entry: VariableConsumptionEntry, renamed: Renamed) {
  const defId = renamed(namedProperty(entry))
  if (!defId) {
    return entry
  }
  const { variableData } = entry
  return {
    ...entry,
    variableData: { ...variableData, value: { ...variableData?.value, propRefValue: { defId } } }
  }
}

function renamedParameters(record: NodeChange, renamed: Renamed): Partial<NodeChange> {
  const entries = record.parameterConsumptionMap?.entries ?? []
  if (!entries.some((entry) => renamed(namedProperty(entry)))) {
    return {}
  }
  return {
    parameterConsumptionMap: {
      ...record.parameterConsumptionMap,
      entries: entries.map((entry) => renamedParameter(entry, renamed))
    }
  }
}

const renameBy =
  (guids: GuidByReplacedId | undefined): Renamed =>
  (id) =>
    id && guids?.get(guidToString(id))

export function renamedPropertyFields(
  record: NodeChange,
  { references, assignments }: Omit<FigPropertyRename, 'guid'>
): Partial<NodeChange> {
  return {
    ...renamedReferences(record, renameBy(references)),
    ...renamedParameters(record, renameBy(references)),
    ...renamedAssignments(record, renameBy(assignments))
  }
}

export function withRenamedProperties(
  record: NodeChange,
  rename: Omit<FigPropertyRename, 'guid'>
): NodeChange {
  const fields = renamedPropertyFields(record, rename)
  return Object.keys(fields).length > 0 ? { ...record, ...fields } : record
}
