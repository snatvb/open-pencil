import { recordMissingComponentSwap } from '#fig/document/component/missing'
import { OVERRIDE_FIELDS } from '#fig/instance-overrides/fields'
import {
  claimedOverrideFields,
  recordOverrideClaim
} from '#fig/instance-overrides/materialize-instance'
import type { DerivedSymbolOverride, SymbolOverride } from '#fig/instance-overrides/types'
import { nodeChangeToProps } from '#fig/node-change/convert'
import { instanceExportAddress } from '#fig/node-change/instance/geometry'
import {
  VARIABLE_BINDING_FIELDS_INVERSE,
  variableConsumptionEntries
} from '#fig/node-change/variable/bindings'
import { setsVariantBindings, variantBindingsOf } from '#fig/node-change/variable/variants'
import { omit, pick, pickBy } from 'es-toolkit/object'
import { isEmptyObject } from 'es-toolkit/predicate'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { showNoComponent } from '@open-pencil/scene-graph/instances'

import { derivedTextOf } from '../saved-text'
import { derivedByPath, layerGuidResolver, pathKey, type DerivedByPath } from './geometry'

export interface PlacedOverrides {
  readonly byOwner: ReadonlyMap<string, readonly SymbolOverride[]>
  readonly derived: ReadonlyMap<string, readonly DerivedSymbolOverride[]>
  readonly blobs: Uint8Array[]
  readonly componentOf: (sourceId: string) => string | undefined
}

type OverridesByPath = ReadonlyMap<string, SymbolOverride>

interface AddressingOwner {
  readonly owner: SceneNode
  readonly overrides: OverridesByPath
  readonly derived: DerivedByPath
}

const SAVED_AS_DERIVED_DATA = ['size'] as const

function overridesByPath(overrides: readonly SymbolOverride[]): OverridesByPath {
  const entries = new Map<string, SymbolOverride>()
  for (const override of overrides) {
    const path = override.guidPath?.guids
    if (path?.length) {
      const key = pathKey(path)
      entries.set(key, { ...entries.get(key), ...override })
    }
  }
  return entries
}

function instancesFromInnermost(graph: SceneGraph, node: SceneNode): SceneNode[] {
  const instances: SceneNode[] = []
  for (let current: SceneNode | undefined = node; current;) {
    if (current.type === 'INSTANCE') {
      instances.push(current)
    }
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  }
  return instances
}

export function recordTypeOf(node: SceneNode): NodeChange['type'] {
  return node.type === 'TEXT' || node.type === 'INSTANCE' ? node.type : 'FRAME'
}

function overrideRecord(
  node: SceneNode,
  override: SymbolOverride,
  derived: DerivedSymbolOverride | undefined
): NodeChange {
  return {
    ...(omit(override, SAVED_AS_DERIVED_DATA) as NodeChange),
    type: recordTypeOf(node),
    ...(derived?.derivedTextData ? { derivedTextData: derived.derivedTextData } : {})
  }
}

function swapClaimed(
  graph: SceneGraph,
  node: SceneNode,
  override: SymbolOverride,
  placed: PlacedOverrides
): void {
  const swap = override.overriddenSymbolID
  if (node.type !== 'INSTANCE' || !swap) {
    return
  }
  const componentId = placed.componentOf(guidToString(swap))
  if (!componentId) {
    showNoComponent(graph, node)
    recordMissingComponentSwap(graph, node, swap)
  } else if (node.componentId !== componentId) {
    graph.swapInstanceComponent(node.id, componentId)
  }
}

function boundFieldsClaimed(record: NodeChange): string[] {
  return variableConsumptionEntries(record).flatMap(({ variableField }) =>
    variableField ? (VARIABLE_BINDING_FIELDS_INVERSE[variableField] ?? []) : []
  )
}

const BOUND_LISTS = { fillPaints: 'fills', strokePaints: 'strokes', effects: 'effects' } as const

function bindingsOfReplacedLists(bound: SceneNode['boundVariables'], record: NodeChange): string[] {
  const replaced = Object.values(pickBy(BOUND_LISTS, (_list, raw) => !!record[raw]))
  return Object.keys(bound).filter((field) => replaced.some((list) => field.startsWith(`${list}/`)))
}

export function claimedValues(
  node: SceneNode,
  record: NodeChange,
  { blobs }: Pick<PlacedOverrides, 'blobs'>
): Partial<SceneNode> {
  const converted = nodeChangeToProps(record, blobs, 'occurrence')
  const values: Partial<SceneNode> = {}
  for (const raw of claimedOverrideFields(record, { textStyleId: converted.textStyleId ?? null })) {
    const field = OVERRIDE_FIELDS[raw]
    if (field.kind === 'variable-modes') {
      values.variableModes = { ...node.variableModes, ...converted.variableModes }
    } else {
      Object.assign(values, pick(converted, [...field.scene]))
    }
    if (field.kind === 'text') {
      Object.assign(values, derivedTextOf(converted))
    }
  }
  const claimedBindings = [
    ...boundFieldsClaimed(record),
    ...bindingsOfReplacedLists(node.boundVariables, record)
  ]
  if (claimedBindings.length > 0 || !isEmptyObject(converted.boundVariables ?? {})) {
    values.boundVariables = {
      ...omit(node.boundVariables, claimedBindings),
      ...converted.boundVariables
    }
  }
  if (node.type === 'INSTANCE' && setsVariantBindings(record)) {
    values.variantBindings = variantBindingsOf(record)
  }
  return values
}

function applyClaim(
  graph: SceneGraph,
  { owner, overrides, derived }: AddressingOwner,
  node: SceneNode,
  resolveGuid: ReturnType<typeof layerGuidResolver>,
  placed: PlacedOverrides
): void {
  const path = instanceExportAddress(graph, owner, node, resolveGuid)
  const key = path ? pathKey(path) : undefined
  const override = key ? overrides.get(key) : undefined
  if (!key || !override) {
    return
  }
  swapClaimed(graph, node, override, placed)
  const current = graph.getNode(node.id) ?? node
  const record = overrideRecord(current, override, derived.get(key))
  graph.updateNode(current.id, claimedValues(current, record, placed))
  recordOverrideClaim(graph, current, record, { declaresBindings: true })
}

export function pickedVariantOverrideApplier(
  graph: SceneGraph,
  placed: PlacedOverrides
): (instanceId: string) => void {
  const resolveGuid = layerGuidResolver(graph)
  const addressing = new Map<string, AddressingOwner | undefined>()
  const addressingOwner = (owner: SceneNode): AddressingOwner | undefined => {
    if (!addressing.has(owner.id)) {
      const overrides = placed.byOwner.get(owner.id)
      addressing.set(
        owner.id,
        overrides && {
          owner,
          overrides: overridesByPath(overrides),
          derived: derivedByPath(placed.derived.get(owner.id) ?? [])
        }
      )
    }
    return addressing.get(owner.id)
  }
  return (instanceId) => {
    const instance = graph.getNode(instanceId)
    const owners = instance
      ? instancesFromInnermost(graph, instance).flatMap((owner) => addressingOwner(owner) ?? [])
      : []
    if (!instance || owners.length === 0) {
      return
    }
    const visit = (node: SceneNode): void => {
      for (const owner of owners) {
        applyClaim(graph, owner, node, resolveGuid, placed)
      }
      for (const child of graph.getChildren(node.id)) {
        visit(child)
      }
    }
    for (const child of graph.getChildren(instance.id)) {
      visit(child)
    }
  }
}
