import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import { composedOverride } from '../interactions/claims'
import type { SceneNode } from '../types'
import {
  instanceLayerId,
  layerSegments,
  overridePathKey,
  parseInstanceLayerId,
  parseOverridePathKey,
  type InstanceScope
} from './layer-ids'
import { instanceMainComponent, isVariantBeside, showsBoundVariant } from './main-component'
import {
  deleteInstanceOverride,
  getInstanceOverride,
  hasInstanceOverride,
  instanceOverridesAt,
  setInstanceOverride,
  swappedInMissingComponent,
  type InstanceOverrideField,
  type OverridePath
} from './overrides'
import { layerOverrideValue } from './overrides/values'
import { hasVariantBindings, matchingVariantPath } from './variant-paths'

/** The instance that records a layer's overrides, and the layer's path in it. */
export interface OverrideTarget {
  owner: SceneNode
  path: OverridePath
}

/**
 * Where overrides of `node` are recorded: on the outermost instance its id names, at its path,
 * or on the node itself when it is an instance of its own. Layers that are not copies, such as
 * slot content an instance holds, have no override target.
 */
export function overrideTarget(graph: SceneGraph, node: SceneNode): OverrideTarget | undefined {
  const address = parseInstanceLayerId(node.id)
  if (address) {
    const owner = graph.getNode(address.owner)
    return owner ? { owner, path: address.path } : undefined
  }
  return node.type === 'INSTANCE' ? { owner: node, path: [] } : undefined
}

/**
 * Records a field of `node` as overridden on the instance that holds its overrides, with `value`
 * or else what the layer shows now (`layerOverrideValue`). Returns that instance, which the
 * caller updates; layers that are not copies or instances have none.
 */
export function setLayerOverride(
  graph: SceneGraph,
  node: SceneNode,
  field: InstanceOverrideField,
  value: unknown = layerOverrideValue(node, field)
): SceneNode | undefined {
  const target = overrideTarget(graph, node)
  if (!target) return undefined
  // Reported first, so an edit that records the instance keeps it as it was before this write.
  graph.willChangeNode(target.owner)
  setInstanceOverride(target.owner.instanceOverrides, target.path, field, value)
  return target.owner
}

/** The value of `field` overridden on `node`, as the instance holding its overrides records it. */
export function getLayerOverride(
  graph: SceneGraph,
  node: SceneNode,
  field: InstanceOverrideField
): unknown {
  const target = overrideTarget(graph, node)
  return target
    ? getInstanceOverride(target.owner.instanceOverrides, target.path, field)
    : undefined
}

/** Whether `field` of `node` is overridden, so instance sync leaves it alone. */
export function hasLayerOverride(
  graph: SceneGraph,
  node: SceneNode,
  field: InstanceOverrideField
): boolean {
  const target = overrideTarget(graph, node)
  return !!target && hasInstanceOverride(target.owner.instanceOverrides, target.path, field)
}

/**
 * Stops recording `field` of `node` as overridden. Returns the instance that held it, which the
 * caller updates, or undefined when nothing was recorded.
 */
export function deleteLayerOverride(
  graph: SceneGraph,
  node: SceneNode,
  field: InstanceOverrideField
): SceneNode | undefined {
  const target = overrideTarget(graph, node)
  if (!target || !hasInstanceOverride(target.owner.instanceOverrides, target.path, field))
    return undefined
  graph.willChangeNode(target.owner)
  deleteInstanceOverride(target.owner.instanceOverrides, target.path, field)
  return target.owner
}

/** The fields overridden on `node`, empty when it is not a copy or nothing is overridden. */
export function overriddenFields(
  graph: SceneGraph,
  node: SceneNode
): ReadonlySet<InstanceOverrideField> {
  const target = overrideTarget(graph, node)
  return new Set(
    target ? instanceOverridesAt(target.owner.instanceOverrides, target.path).keys() : []
  )
}

/**
 * The keys of what `owner` overrides on `nodes`, copies about to go, and below the instances among
 * them, whose copies may be gone already. Only an instance has layers at longer paths than its
 * own, so other copies are looked up directly, and the owner's overrides are read at most once.
 */
export function overrideKeysOf(owner: SceneNode, nodes: readonly SceneNode[]): Set<string> {
  const { layers } = owner.instanceOverrides
  const keys = new Set<string>()
  const instances = new Set<string>()
  if (layers.size === 0) return keys
  for (const node of nodes) {
    const address = parseInstanceLayerId(node.id)
    if (address?.owner !== owner.id) continue
    const key = overridePathKey(address.path)
    if (layers.has(key)) keys.add(key)
    if (node.type === 'INSTANCE') instances.add(key)
  }
  if (instances.size === 0) return keys
  for (const key of layers.keys()) {
    const path = parseOverridePathKey(key)
    if (path.some((_, index) => instances.has(overridePathKey(path.slice(0, index))))) keys.add(key)
  }
  return keys
}

/**
 * Whether the nested instance at `path` shows another component than its component layer: its
 * owner records the component it shows there, as `shownComponentId` reads it, or one the document
 * lacks, or a variable bound to its variant shows another one, which no owner records.
 */
export function isSwappedAt(graph: SceneGraph, owner: SceneNode, path: OverridePath): boolean {
  if (recordsSwapAt(owner, path)) {
    return true
  }
  const copy = path.length > 0 ? graph.getNode(instanceLayerId(owner.id, path)) : undefined
  const source = copy && hasVariantBindings(copy) ? instanceLayerSource(graph, copy) : undefined
  return !!copy && !!source && showsBoundVariant(graph, source, copy)
}

export function recordsSwapAt(owner: SceneNode, path: OverridePath): boolean {
  const recorded = getInstanceOverride(owner.instanceOverrides, path, 'componentId')
  return typeof recorded === 'string' || swappedInMissingComponent(recorded) !== undefined
}

/** Whether a copy of an instance is swapped, so its contents come from its own component. */
export function isSwappedCopy(graph: SceneGraph, instance: SceneNode): boolean {
  const target = overrideTarget(graph, instance)
  return (
    target !== undefined && target.path.length > 0 && isSwappedAt(graph, target.owner, target.path)
  )
}

/** Where the layers of the component `path` reaches start: after its last swapped instance. */
function sourcePathStart(graph: SceneGraph, owner: SceneNode, path: OverridePath): number {
  for (let length = path.length - 1; length >= 1; length--)
    if (isSwappedAt(graph, owner, path.slice(0, length))) return length
  return 0
}

function instanceAt(graph: SceneGraph, { owner, prefix }: InstanceScope): SceneNode | undefined {
  return graph.getNode(prefix.length === 0 ? owner : instanceLayerId(owner, prefix))
}

/** The variant the document records for `instance`, whether or not its set still holds both. */
export function recordedVariant(graph: SceneGraph, instance: SceneNode): SceneNode | undefined {
  const target = overrideTarget(graph, instance)
  if (!target || target.path.length === 0) {
    return graph.getNode(instance.source.fig.savedComponentId ?? '')
  }
  const recorded = getInstanceOverride(target.owner.instanceOverrides, target.path, 'componentId')
  if (typeof recorded === 'string') {
    return graph.getNode(recorded)
  }
  const source = instanceLayerSource(graph, instance)
  return source?.type === 'INSTANCE' ? recordedComponent(graph, source) : undefined
}

/**
 * The component whose layers name the copies in `instance`: the variant the document records for
 * it, also while a bound variable shows another one, so switching modes renames no copy.
 */
export function recordedComponent(graph: SceneGraph, instance: SceneNode): SceneNode | undefined {
  const shown = instanceMainComponent(graph, instance)
  const recorded = shown && recordedVariant(graph, instance)
  return recorded && isVariantBeside(graph, recorded, shown) ? recorded : shown
}

/** The path `recorded` names inside `instance` as the component it shows spells it. */
export function shownLayerPath(
  graph: SceneGraph,
  instance: SceneNode,
  recorded: readonly string[]
): readonly string[] {
  const from = recordedComponent(graph, instance)
  const to = instanceMainComponent(graph, instance)
  return from && to
    ? matchingVariantPath(graph, recorded, { from, to, componentOf: recordedComponent })
    : recorded
}

/** The id of the copy of component layer `source` that an instance with `scope` shows. */
export function copyLayerId(
  graph: SceneGraph,
  scope: InstanceScope,
  source: Pick<SceneNode, 'id'>
): string {
  const path = layerSegments(graph, source)
  const instance = instanceAt(graph, scope)
  const from = instance && instanceMainComponent(graph, instance)
  const to = instance && recordedComponent(graph, instance)
  const recorded =
    from && to
      ? matchingVariantPath(graph, path, { from, to, componentOf: recordedComponent })
      : path
  return instanceLayerId(scope.owner, [...scope.prefix, ...recorded])
}

/** The path of the component layer `path` copies inside `owner`, from the component holding it. */
function sourceLayerPath(
  graph: SceneGraph,
  owner: SceneNode,
  path: OverridePath
): readonly string[] {
  const start = sourcePathStart(graph, owner, path)
  const instance = instanceAt(graph, { owner: owner.id, prefix: path.slice(0, start) })
  return instance ? shownLayerPath(graph, instance, path.slice(start)) : path.slice(start)
}

/** The path of a copy inside `owner` through the layers each instance on it shows now. */
export function shownLayerAddress(
  graph: SceneGraph,
  owner: SceneNode,
  path: OverridePath
): readonly string[] {
  const start = sourcePathStart(graph, owner, path)
  const outer = start > 0 ? shownLayerAddress(graph, owner, path.slice(0, start)) : []
  const [head, ...inside] = sourceLayerPath(graph, owner, path)
  const layer = graph.getNode(head)
  return [
    ...outer,
    head,
    ...(layer && inside.length > 0 ? shownLayerAddress(graph, layer, inside) : inside)
  ]
}

/**
 * The id of the component layer `path` copies inside `owner`. Without swaps that is the layer
 * of the owner's component at `path`: its own layer, or the copy inside one of its nested
 * instances. Below a swapped nested instance it is a layer of the component swapped in.
 */
export function sourceLayerId(graph: SceneGraph, owner: SceneNode, path: OverridePath): string {
  const [first, ...rest] = sourceLayerPath(graph, owner, path)
  return rest.length === 0 ? first : instanceLayerId(first, rest)
}

/** The component layer a copy shows before its overrides, when it still exists. */
export function instanceLayerSource(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  const target = overrideTarget(graph, node)
  if (!target || target.path.length === 0) return undefined
  return componentLayerAt(graph, sourceLayerPath(graph, target.owner, target.path))
}

/**
 * The layer of a component that `path`, counted from an instance of it, addresses: the
 * component's own layer, or the copy inside one of its nested instances.
 */
export function componentLayerAt(
  graph: SceneGraph,
  path: readonly string[]
): SceneNode | undefined {
  if (path.length === 0) return undefined
  const [head, ...tail] = path
  const source = graph.getNode(tail.length === 0 ? head : instanceLayerId(head, tail))
  if (source) return source
  // A layer of an instance's own inside the component, such as slot content its component gave
  // it, is not a copy: its path crosses the instances holding it before naming it. A path through
  // a component, whose copy a claimed slot turned into an instance, goes on from that component.
  for (let held = 1; held < path.length; held++) {
    const [first, ...rest] = path.slice(held)
    const candidate = graph.getNode(rest.length === 0 ? first : instanceLayerId(first, rest))
    if (!candidate) continue
    const startsInComponent = graph.getNode(path[held - 1])?.type === 'COMPONENT'
    if (startsInComponent || isEqual(layerSegments(graph, candidate), path)) return candidate
  }
  return undefined
}

/**
 * The component layers a copy derives from, nearest first: the layer it copies, that layer's own
 * source when it is a copy inside a nested instance, and so on to a component's own layer.
 */
export function instanceLayerLineage(graph: SceneGraph, node: SceneNode): SceneNode[] {
  const lineage: SceneNode[] = []
  for (let source = instanceLayerSource(graph, node); source;) {
    if (lineage.includes(source)) break
    lineage.push(source)
    source = instanceLayerSource(graph, source)
  }
  return lineage
}

interface LineageLimits {
  readonly except?: SceneNode
  readonly ends?: (source: SceneNode) => boolean
}

/**
 * What the layers a copy derives from override, nearest first: a tab's label its Tabs instance
 * sets inside a Dialog component, say. A copy shows those values through the layers it copies.
 * What layers inside `except` record is left out, and so is a value that only repeats it, and
 * layers from the first one `ends` accepts on.
 */
export function lineageOverrides(
  graph: SceneGraph,
  copy: SceneNode,
  { except, ends = () => false }: LineageLimits = {}
): Map<InstanceOverrideField, unknown> {
  const fields = new Map<InstanceOverrideField, unknown>()
  const inherited = new Map<InstanceOverrideField, unknown>()
  for (const source of instanceLayerLineage(graph, copy)) {
    if (ends(source)) break
    const target = overrideTarget(graph, source)
    if (!target) continue
    const collected = except && graph.isDescendant(source.id, except.id) ? inherited : fields
    for (const [field, value] of instanceOverridesAt(target.owner.instanceOverrides, target.path))
      collected.set(
        field,
        collected.has(field) ? composedOverride(field, value, collected.get(field)) : value
      )
  }
  for (const [field, value] of inherited) {
    if (isEqual(fields.get(field), value)) {
      fields.delete(field)
    }
  }
  return fields
}
