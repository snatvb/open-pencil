import type { SceneGraph } from '../graph'
import { createDefaultSourceMetadata } from '../node-defaults'
import type { SceneNode } from '../types'
import {
  componentLayerAt,
  copyLayerId,
  instanceLayerSource,
  overrideTarget,
  recordedComponent,
  recordsSwapAt,
  shownLayerAddress
} from './addressing'
import { copyPath } from './build'
import { sourceInTargetCoordinates } from './coordinates'
import { instanceLayerId } from './layer-ids'
import { instanceMainComponent, isVariantBeside } from './main-component'
import {
  getInstanceOverride,
  instanceOverridesAt,
  overriddenAssignmentId,
  type InstanceOverrideField,
  type OverridePath
} from './overrides'
import {
  appliedOverrideValue,
  overrideValueChanges,
  recordedBindingChanges,
  recordedModeChanges
} from './overrides/values'
import { applySyncedStrokeLines } from './synced-fields'
import { hasVariantBindings, matchingVariantPath } from './variant-paths'

type Fields = ReadonlyMap<InstanceOverrideField, unknown>

interface SetAsideSource {
  readonly source: SceneNode
  readonly componentScale: number
}

export interface SetAsideLayer {
  readonly layer: SceneNode
  readonly holder: SceneNode
  readonly holderAddress: readonly string[]
  readonly addressInside: readonly string[]
}

function enclosingComponent(graph: SceneGraph, layerId: string): SceneNode | undefined {
  return graph.closest(layerId, (node) => node.type === 'COMPONENT')
}

function variantNotShown(
  graph: SceneGraph,
  instance: SceneNode,
  layerId: string
): SceneNode | undefined {
  if (!hasVariantBindings(instance)) {
    return undefined
  }
  const variant = enclosingComponent(graph, layerId)
  const shown = instanceMainComponent(graph, instance)
  const isHidden = variant && shown && variant.id !== shown.id
  return isHidden && isVariantBeside(graph, variant, shown) ? variant : undefined
}

function shownPrefixLength(graph: SceneGraph, owner: SceneNode, path: OverridePath): number {
  for (let length = path.length - 1; length > 0; length--) {
    if (graph.getNode(instanceLayerId(owner.id, path.slice(0, length)))) {
      return length
    }
  }
  return 0
}

function instanceShownAt(
  graph: SceneGraph,
  owner: SceneNode,
  path: OverridePath
): SceneNode | undefined {
  return path.length === 0 ? owner : graph.getNode(instanceLayerId(owner.id, path))
}

function setAsideSource(
  graph: SceneGraph,
  owner: SceneNode,
  path: OverridePath,
  shownLength: number,
  holder: SceneNode
): SetAsideSource | undefined {
  const variant = variantNotShown(graph, holder, path[shownLength])
  if (!variant) {
    return undefined
  }
  let start = shownLength
  let contentsScale = holder.componentScale / variant.componentScale
  let current: SetAsideSource | undefined
  for (let length = shownLength + 1; length <= path.length; length++) {
    const id = path[length - 1]
    if (current && recordsSwapAt(owner, path.slice(0, length - 1))) {
      const swapped = getInstanceOverride(
        owner.instanceOverrides,
        path.slice(0, length - 1),
        'componentId'
      )
      const component = typeof swapped === 'string' ? graph.getNode(swapped) : undefined
      if (!component || enclosingComponent(graph, id)?.id !== component.id) {
        return undefined
      }
      start = length - 1
      contentsScale = current.componentScale / component.componentScale
    } else if (current) {
      const hidden = variantNotShown(graph, current.source, id)
      if (hidden) {
        start = length - 1
        contentsScale = current.componentScale / hidden.componentScale
      }
    }
    const source = componentLayerAt(graph, path.slice(start, length))
    if (!source) {
      return undefined
    }
    current = { source, componentScale: source.componentScale * contentsScale }
  }
  return current
}

function recordedSizes(fields: Fields, componentScale: number): Partial<SceneNode> {
  const sizes: Partial<SceneNode> = {}
  for (const side of ['width', 'height'] as const) {
    const recorded = fields.get(side)
    if (typeof recorded === 'number') {
      sizes[side] = appliedOverrideValue(side, recorded, componentScale)
    }
  }
  return sizes
}

function recordedAssignments(fields: Fields): Record<string, string> {
  return Object.fromEntries(
    [...fields].flatMap(([field, value]) => {
      const propertyId = overriddenAssignmentId(field)
      return propertyId !== undefined && typeof value === 'string' ? [[propertyId, value]] : []
    })
  )
}

function asRecorded(source: SceneNode, componentScale: number, fields: Fields): SceneNode {
  const scaled = sourceInTargetCoordinates(source, componentScale)
  const bindings = recordedBindingChanges(fields, scaled, componentScale)
  const bound = { ...scaled, ...bindings }
  const values = overrideValueChanges(fields, componentScale, bound.boundVariables)
  applySyncedStrokeLines(bound, values, (field) => Object.hasOwn(values, field))
  const swapped = fields.get('componentId')
  const variableModes = recordedModeChanges(fields, values.variableModes ?? bound.variableModes)
  const recorded: SceneNode = {
    ...bound,
    ...values,
    ...recordedSizes(fields, componentScale),
    componentPropertyAssignments: {
      ...bound.componentPropertyAssignments,
      ...recordedAssignments(fields)
    },
    componentScale,
    source: createDefaultSourceMetadata()
  }
  if (variableModes) {
    recorded.variableModes = variableModes
  }
  if (swapped !== undefined) {
    recorded.componentId = typeof swapped === 'string' ? swapped : null
  }
  return recorded
}

export function setAsideLayer(
  graph: SceneGraph,
  owner: SceneNode,
  path: OverridePath
): SetAsideLayer | undefined {
  if (path.length === 0 || graph.getNode(instanceLayerId(owner.id, path))) {
    return undefined
  }
  const shownLength = shownPrefixLength(graph, owner, path)
  const shownPath = path.slice(0, shownLength)
  const holder = instanceShownAt(graph, owner, shownPath)
  const found = holder && setAsideSource(graph, owner, path, shownLength, holder)
  if (!found) {
    return undefined
  }
  const recorded = asRecorded(
    found.source,
    found.componentScale,
    instanceOverridesAt(owner.instanceOverrides, path)
  )
  return {
    layer: { ...recorded, id: instanceLayerId(owner.id, path), parentId: holder.id },
    holder,
    holderAddress: shownLength === 0 ? [] : shownLayerAddress(graph, owner, shownPath),
    addressInside: path.slice(shownLength)
  }
}

export function recordedLayerSource(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  if (graph.getNode(node.id)) {
    return instanceLayerSource(graph, node)
  }
  const target = overrideTarget(graph, node)
  if (!target || target.path.length === 0) {
    return undefined
  }
  const { owner, path } = target
  const shownLength = shownPrefixLength(graph, owner, path)
  const holder = instanceShownAt(graph, owner, path.slice(0, shownLength))
  return holder && setAsideSource(graph, owner, path, shownLength, holder)?.source
}

export type LayerCandidates = readonly string[]

export function setAsidePath(
  graph: SceneGraph,
  owner: SceneNode,
  address: readonly LayerCandidates[]
): OverridePath | undefined {
  let holder = owner
  for (const [index, candidates] of address.entries()) {
    const shown = shownLayer(graph, holder, candidates)
    if (!shown) {
      const hidden = layerOnlyHiddenDraws(graph, holder, candidates)
      return hidden === undefined
        ? undefined
        : pathInHiddenVariant(graph, owner, [...copyPath(holder), hidden], address.slice(index + 1))
    }
    const scope = { owner: owner.id, prefix: copyPath(holder) }
    const copy = graph.getNode(copyLayerId(graph, scope, shown))
    if (copy?.type !== 'INSTANCE') {
      return undefined
    }
    holder = copy
  }
  return undefined
}

function layerOnlyHiddenDraws(
  graph: SceneGraph,
  holder: SceneNode,
  candidates: LayerCandidates
): string | undefined {
  const hidden = candidates.filter((id) => variantNotShown(graph, holder, id))
  return hidden.some((id) => isDrawnByRecordedVariant(graph, holder, id)) ? undefined : hidden.at(0)
}

function shownLayer(
  graph: SceneGraph,
  holder: SceneNode,
  candidates: LayerCandidates
): SceneNode | undefined {
  const shown = instanceMainComponent(graph, holder)
  const id = candidates.find((candidate) => enclosingComponent(graph, candidate)?.id === shown?.id)
  return id === undefined ? undefined : graph.getNode(id)
}

function isDrawnByRecordedVariant(graph: SceneGraph, holder: SceneNode, layerId: string): boolean {
  const from = enclosingComponent(graph, layerId)
  const to = recordedComponent(graph, holder)
  if (!from || !to || from.id === to.id) {
    return true
  }
  const pair = { from, to, componentOf: recordedComponent }
  return matchingVariantPath(graph, [layerId], pair)[0] !== layerId
}

function pathInHiddenVariant(
  graph: SceneGraph,
  owner: SceneNode,
  hidden: OverridePath,
  inside: readonly LayerCandidates[]
): OverridePath | undefined {
  let path = hidden
  for (const candidates of inside) {
    const prefix = path
    const next = candidates.find((id) => setAsideLayer(graph, owner, [...prefix, id]))
    if (next === undefined) {
      return undefined
    }
    path = [...prefix, next]
  }
  return path
}
