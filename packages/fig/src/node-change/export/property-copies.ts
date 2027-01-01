import {
  bindingVariant,
  instanceVariant,
  keptPropertyCopies,
  savedPropertyCopies,
  variantSet
} from '#fig/document/component/links'
import { partition, uniqBy } from 'es-toolkit/array'
import { isEmptyObject } from 'es-toolkit/predicate'

import type { GUID } from '@open-pencil/kiwi/fig'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { ComponentPropertyDefinition, SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { formerPropertyIds } from '@open-pencil/scene-graph/components'

import {
  claimNewGuid,
  getOrCreatePropertyGuid,
  parseGuidOrNull,
  type PropertyCopyGuids,
  type SceneNodeToKiwiContext
} from './context'

/**
 * Figma reads a set's boolean, text, instance swap, and slot properties through each variant's
 * own copy of them, linked by `parentPropDefId`: the variant's layers bind to the copy, and an
 * instance of the variant assigns it. A set without the copies opens with instances that lack
 * those properties (desktop 126). OpenPencil keeps the set's properties alone, and writes the
 * copies from them, under the GUIDs the file gave them or new ones. A variant that left its set
 * defines the properties itself, under those same GUIDs.
 */

/** The properties each save has worked out for a set, by the map it keeps copy GUIDs in. */
const setPropertiesByExport = new WeakMap<
  PropertyCopyGuids,
  Map<string, ComponentPropertyDefinition[]>
>()

/**
 * The properties a set is written with: its own, then any its variants define themselves, as
 * an older OpenPencil saved them. Figma keeps every variant's properties on its set (desktop 126),
 * so the set writes them all and each variant writes a copy of each but the variant properties.
 */
export function writtenSetProperties(
  context: SceneNodeToKiwiContext,
  set: SceneNode
): ComponentPropertyDefinition[] {
  let bySet = setPropertiesByExport.get(context.propertyCopyGuids)
  if (!bySet) {
    bySet = new Map()
    setPropertiesByExport.set(context.propertyCopyGuids, bySet)
  }
  let properties = bySet.get(set.id)
  if (!properties) {
    const variants = context.graph
      .getChildren(set.id)
      .flatMap((variant) =>
        variant.type === 'COMPONENT'
          ? variant.componentPropertyDefinitions.filter((item) => item.type !== 'VARIANT')
          : []
      )
    properties = uniqBy([...set.componentPropertyDefinitions, ...variants], (item) => item.id)
    bySet.set(set.id, properties)
  }
  return properties
}

/** Whether a property is one each of the set's variants copies: any but a variant property. */
function copiedProperty(
  context: SceneNodeToKiwiContext,
  set: SceneNode,
  propertyId: string
): boolean {
  return writtenSetProperties(context, set).some(
    (definition) => definition.id === propertyId && definition.type !== 'VARIANT'
  )
}

function isInArchive(context: SceneNodeToKiwiContext, component: SceneNode): boolean {
  const guid = context.nodeIdToGuid?.get(component.id)
  return !!guid && context.recordOwners?.get(guidToString(guid)) === component.id
}

const formerIdHoldersByExport = new WeakMap<PropertyCopyGuids, Map<string, string>>()

function formerIdHolders(context: SceneNodeToKiwiContext): Map<string, string> {
  const known = formerIdHoldersByExport.get(context.propertyCopyGuids)
  if (known) {
    return known
  }
  const components = [...context.graph.getAllNodes()].filter(({ type }) => type === 'COMPONENT')
  const [archived, added] = partition(components, (component) => isInArchive(context, component))
  const holders = new Map<string, string>()
  for (const component of [...archived, ...added]) {
    for (const id of formerPropertyIds(component).keys()) {
      if (!holders.has(id)) {
        holders.set(id, component.id)
      }
    }
  }
  formerIdHoldersByExport.set(context.propertyCopyGuids, holders)
  return holders
}

function reusableCopyGuid(
  context: SceneNodeToKiwiContext,
  component: SceneNode,
  propertyId: string
): GUID | undefined {
  const former = formerPropertyIds(component)
  for (const [id, property] of keptPropertyCopies(component)) {
    const guid = parseGuidOrNull(id, { wholeParts: true })
    const isTaken =
      former.has(id) &&
      (context.componentPropertyDefinitionsById.has(id) ||
        formerIdHolders(context).get(id) !== component.id)
    if (guid && property === propertyId && !isTaken) {
      return guid
    }
  }
  return undefined
}

/** The GUID a variant's copy of a set property is written with. */
function copyGuid(
  context: SceneNodeToKiwiContext,
  variant: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  const guids = context.propertyCopyGuids.get(variant.id) ?? new Map<string, GUID>()
  const known = guids.get(propertyId)
  if (known) return known
  const guid =
    reusableCopyGuid(context, variant, propertyId) ??
    claimNewGuid(1, localIdCounter, context.assignedGuidValues)
  context.propertyCopyGuids.set(variant.id, guids.set(propertyId, guid))
  return guid
}

export function writtenCopyNames(
  component: SceneNode,
  copyGuids: ReadonlyMap<string, GUID>
): Map<string, GUID> {
  const former = [...keptPropertyCopies(component)].flatMap(([id, property]) => {
    const guid = copyGuids.get(property)
    return guid ? [[id, guid] as const] : []
  })
  return new Map([...copyGuids, ...former])
}

const propertyHoldersByExport = new WeakMap<PropertyCopyGuids, Map<string, string>>()

function propertyHolders(context: SceneNodeToKiwiContext): Map<string, string> {
  const known = propertyHoldersByExport.get(context.propertyCopyGuids)
  if (known) {
    return known
  }
  const inSets = new Map<string, string>()
  const outside = new Map<string, string>()
  for (const node of context.graph.getAllNodes()) {
    const isSet = node.type === 'COMPONENT_SET'
    const isOrWasVariant =
      node.type === 'COMPONENT' &&
      (!isEmptyObject(node.componentPropertyValues) || node.deletedFrom.length > 0)
    if (!isSet && !isOrWasVariant) {
      continue
    }
    const holders = isSet ? inSets : outside
    const definitions = isSet
      ? writtenSetProperties(context, node)
      : node.componentPropertyDefinitions
    for (const { id } of definitions) {
      if (!holders.has(id)) {
        holders.set(id, node.id)
      }
    }
  }
  const holders = new Map([...outside, ...inSets])
  propertyHoldersByExport.set(context.propertyCopyGuids, holders)
  return holders
}

function keepsCopyOf(variant: SceneNode, propertyId: string): boolean {
  return [...keptPropertyCopies(variant).values()].includes(propertyId)
}

function keepsArchivedNames(
  context: SceneNodeToKiwiContext,
  component: SceneNode,
  propertyId: string
): boolean {
  const writesLoneRecords = context.writeChildren === false
  const hasFileId = parseGuidOrNull(propertyId, { wholeParts: true }) !== null
  const isRenamed = context.isPropertyRenamed?.(component.id, propertyId) ?? false
  return writesLoneRecords && isInArchive(context, component) && hasFileId && !isRenamed
}

function definesInFile(set: SceneNode, propertyId: string): boolean {
  const saved = set.source.fig.rawNodeFields.componentPropDefs
  return (
    Array.isArray(saved) &&
    saved.some(({ id }: { id?: GUID }) => !!id && guidToString(id) === propertyId)
  )
}

/**
 * Whether a variant's archive has no copy of the property and names it by the set's GUID. A save
 * into that archive does too, as the records it leaves alone still name it so.
 */
function namedAsSetInArchive(
  context: SceneNodeToKiwiContext,
  component: SceneNode,
  propertyId: string
): boolean {
  const set = variantSet(context.graph, component)
  return (
    keepsArchivedNames(context, component, propertyId) &&
    !keepsCopyOf(component, propertyId) &&
    (!set || definesInFile(set, propertyId))
  )
}

function definedByVariantInArchive(
  context: SceneNodeToKiwiContext,
  variant: SceneNode,
  propertyId: string
): boolean {
  return (
    keepsArchivedNames(context, variant, propertyId) &&
    variant.componentPropertyDefinitions.some(({ id }) => id === propertyId)
  )
}

/** Figma never gives a variant that left its set a definition under the GUID the set's has. */
function hasOwnGuid(
  context: SceneNodeToKiwiContext,
  component: SceneNode,
  propertyId: string
): boolean {
  if (keepsCopyOf(component, propertyId)) {
    return true
  }
  const holder = propertyHolders(context).get(propertyId)
  return !!holder && holder !== component.id && !namedAsSetInArchive(context, component, propertyId)
}

/**
 * The GUIDs variants keep for the copies their file saved, in their set or out of it, which a
 * save writes again, so the counter that mints new GUIDs must start past them.
 */
export function savedPropertyCopyIds(graph: SceneGraph): string[] {
  return [...graph.getAllNodes()].flatMap((node) =>
    node.type === 'COMPONENT'
      ? [
          ...savedPropertyCopies(node).flatMap(({ id }) => (id ? [guidToString(id)] : [])),
          ...formerPropertyIds(node).keys()
        ]
      : []
  )
}

/** A variant's copies of its set's properties, as its `componentPropDefs`; none elsewhere. */
export function variantPropertyCopies(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  localIdCounter: { value: number }
): { id: GUID; parentPropDefId: GUID }[] | null {
  const set = variantSet(context.graph, node)
  if (!set) return null
  return writtenSetProperties(context, set).flatMap((definition) =>
    definition.type === 'VARIANT' || namedAsSetInArchive(context, node, definition.id)
      ? []
      : [
          {
            id: copyGuid(context, node, definition.id, localIdCounter),
            parentPropDefId: getOrCreatePropertyGuid(context, definition.id, localIdCounter)
          }
        ]
  )
}

/** The GUID a property is named by in `variant`'s file context: its copy, if it has one. */
export function propertyGuidIn(
  context: SceneNodeToKiwiContext,
  variant: SceneNode | undefined,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  if (!variant) {
    return getOrCreatePropertyGuid(context, propertyId, localIdCounter)
  }
  const set = variantSet(context.graph, variant)
  const isCopied = set
    ? copiedProperty(context, set, propertyId) &&
      !namedAsSetInArchive(context, variant, propertyId) &&
      !definedByVariantInArchive(context, variant, propertyId)
    : hasOwnGuid(context, variant, propertyId)
  return isCopied
    ? copyGuid(context, variant, propertyId, localIdCounter)
    : getOrCreatePropertyGuid(context, propertyId, localIdCounter)
}

/** The GUID a layer's reference names a property with: its variant's copy, if it has one. */
export function boundPropertyGuid(
  context: SceneNodeToKiwiContext,
  node: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  return propertyGuidIn(context, bindingVariant(context.graph, node), propertyId, localIdCounter)
}

/** The GUID an instance assigns a property by: its component's copy, if it has one. */
export function assignedPropertyGuid(
  context: SceneNodeToKiwiContext,
  instance: SceneNode,
  propertyId: string,
  localIdCounter: { value: number }
): GUID {
  return propertyGuidIn(
    context,
    instanceVariant(context.graph, instance),
    propertyId,
    localIdCounter
  )
}
