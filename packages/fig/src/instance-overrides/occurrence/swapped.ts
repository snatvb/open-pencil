import {
  referencesVariable,
  VARIABLE_BINDING_FIELDS,
  VARIABLE_CONSUMPTION_MAPS,
  variableConsumptionEntries
} from '#fig/node-change/variable/bindings'
import { mergeVariableModeMaps, variableModeEntries } from '#fig/node-change/variable/maps'
import { omit, omitBy } from 'es-toolkit/object'
import { isEmptyObject, isEqual } from 'es-toolkit/predicate'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { NodeChange, VariableConsumptionEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'

import type { BoundPropertyClaim } from '../bindings/properties'
import type { PropertyLayer } from '../layers'
import { sameGuid, type InterpreterIndex } from '../source-index'
import { uniformScaleOf } from '../types'
import type { InstanceOccurrence } from './types'

type Sources = InterpreterIndex['sources']

const REPLACED_PAINT_FIELDS = ['fillPaints', 'styleIdForFill'] as const

function modesNotCopiedFrom(holder: NodeChange, replaced: NodeChange | undefined) {
  const copied = replaced ? variableModeEntries(replaced) : []
  return variableModeEntries(holder).filter((entry) => !copied.some((copy) => isEqual(copy, entry)))
}

function modesKeptBySwap(
  source: NodeChange,
  replaced: NodeChange | undefined,
  replacement: NodeChange | undefined
): NodeChange {
  const own = modesNotCopiedFrom(source, replaced)
  if (own.length === 0) {
    return {}
  }
  const merged = mergeVariableModeMaps(replacement ?? {}, {
    variableModeBySetMap: { entries: own }
  })
  return { variableModeBySetMap: merged.variableModeBySetMap }
}

function swapsComponent(record: NodeChange, component: GUID | undefined): component is GUID {
  return (
    record.type === 'INSTANCE' && !!component && !sameGuid(record.symbolData?.symbolID, component)
  )
}

function recordIn(sources: Sources, id: GUID | undefined): NodeChange | undefined {
  return id ? sources.get(guidToString(id)) : undefined
}

export function modesWhereExpanded(
  sources: Sources,
  record: NodeChange,
  component: GUID | undefined
): NodeChange {
  if (!swapsComponent(record, component)) {
    return record
  }
  const replaced = recordIn(sources, record.symbolData?.symbolID)
  return modesKeptBySwap(record, replaced, recordIn(sources, component))
}

function withoutCopiedModes(claim: PropertyLayer, replaced: NodeChange | undefined) {
  const own = modesNotCopiedFrom(claim.props, replaced)
  const props = own.length
    ? { ...claim.props, variableModeBySetMap: { entries: own } }
    : omit(claim.props, ['variableModeBySetMap'])
  return isEmptyObject(props) ? [] : [{ ...claim, props }]
}

export function rootClaimsWhereExpanded(
  sources: Sources,
  record: NodeChange,
  component: GUID | undefined,
  claims: readonly PropertyLayer[],
  addressesRoot: (segment: GUID) => boolean
): readonly PropertyLayer[] {
  if (!swapsComponent(record, component)) {
    return claims
  }
  const replaced = recordIn(sources, record.symbolData?.symbolID)
  return claims.flatMap((claim) =>
    claim.path.length === 1 && addressesRoot(claim.path[0]) && claim.props.variableModeBySetMap
      ? withoutCopiedModes(claim, replaced)
      : [claim]
  )
}

function ownVariableEntries(source: NodeChange, replaced: NodeChange) {
  const inherited = variableConsumptionEntries(replaced)
  return variableConsumptionEntries(source).filter(
    (entry) => !inherited.some((copy) => isEqual(copy, entry))
  )
}

function boundSizeFields(
  replacement: NodeChange,
  placedEntries: readonly VariableConsumptionEntry[]
): Set<string | undefined> {
  const placedFields = new Set(placedEntries.map(({ variableField }) => variableField))
  return new Set(
    variableConsumptionEntries(replacement)
      .filter(({ variableData }) => referencesVariable(variableData?.dataType))
      .map(({ variableField }) => variableField)
      .filter((field) => !placedFields.has(field))
  )
}

function sizedByReplacement(
  source: NodeChange,
  replacement: NodeChange,
  placedEntries: readonly VariableConsumptionEntry[]
): NodeChange {
  const savedSize = source.size
  const replacementSize = replacement.size
  if (!savedSize || !replacementSize) {
    return source
  }
  const axesReplacementBinds = boundSizeFields(replacement, placedEntries)
  const scale = uniformScaleOf(source)
  return {
    ...source,
    size: {
      x: axesReplacementBinds.has(VARIABLE_BINDING_FIELDS.width)
        ? replacementSize.x * scale
        : savedSize.x,
      y: axesReplacementBinds.has(VARIABLE_BINDING_FIELDS.height)
        ? replacementSize.y * scale
        : savedSize.y
    }
  }
}

function swappedRootRecord(
  source: NodeChange,
  raw: NodeChange,
  replaced: NodeChange | undefined,
  replacement: NodeChange,
  bound: ReadonlySet<string>
): NodeChange {
  const entries = replaced
    ? ownVariableEntries(source, replaced)
    : [...variableConsumptionEntries(source)]
  const edited = withoutUneditedFields(source, raw, replaced, bound)
  const repainted = omit(edited, [...REPLACED_PAINT_FIELDS, 'variableModeBySetMap'])
  const withSwapModes = { ...repainted, ...modesKeptBySwap(source, replaced, replacement) }
  const placed = sizedByReplacement(withSwapModes, replacement, entries)
  if (!replaced) {
    return placed
  }
  const fields = omit(placed, VARIABLE_CONSUMPTION_MAPS)
  return entries.length ? { ...fields, parameterConsumptionMap: { entries } } : fields
}

/** Fields that place a layer in its parent, which an instance keeps whatever it shows. */
const PLACEMENT_FIELDS = new Set<string>([
  'guid',
  'parentIndex',
  'type',
  'phase',
  'name',
  'overrideKey',
  'symbolData',
  'transform',
  'size',
  'horizontalConstraint',
  'verticalConstraint',
  'stackPositioning'
])

function placesLayer(field: string): boolean {
  return PLACEMENT_FIELDS.has(field) || field.startsWith('stackChild')
}

/**
 * A field the record holds as the component its swap replaced has it is no edit, so the
 * replacement shows its own value there, as in Figma; a value a property binding gives stays.
 */
function withoutUneditedFields(
  source: NodeChange,
  raw: NodeChange,
  replaced: NodeChange | undefined,
  bound: ReadonlySet<string>
): NodeChange {
  if (!replaced) {
    return source
  }
  const unedited = (value: unknown, field: string) =>
    !placesLayer(field) &&
    !bound.has(field) &&
    isEqual(value, Reflect.get(raw, field)) &&
    isEqual(Reflect.get(raw, field), Reflect.get(replaced, field))
  return omitBy(source, unedited)
}

interface ExpandedComponent {
  component: GUID
  properties: NodeChange
}

export function expandedComponentOf(
  base: InstanceOccurrence | null,
  effective: GUID | undefined
): ExpandedComponent | undefined {
  return base && effective ? { component: effective, properties: base.properties } : undefined
}

export function laidOutAround(
  record: NodeChange,
  expanded: ExpandedComponent | undefined
): boolean {
  return !expanded || sameGuid(record.symbolData?.symbolID, expanded.component)
}

export function placedRootRecord(
  sources: Sources,
  raw: NodeChange,
  source: NodeChange,
  expanded: ExpandedComponent | undefined,
  bindingClaims: readonly BoundPropertyClaim[]
): NodeChange {
  if (!expanded || source.type !== 'INSTANCE' || laidOutAround(raw, expanded)) {
    return source
  }
  const original = raw.symbolData?.symbolID
  return swappedRootRecord(
    source,
    raw,
    original && sources.get(guidToString(original)),
    expanded.properties,
    new Set(bindingClaims.map((claim) => claim.field))
  )
}
