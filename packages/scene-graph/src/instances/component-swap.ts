import type { SceneGraph } from '../graph'
import {
  detachOwnedSlotContent,
  restoreOwnedSlotContent,
  type ParkedSlotContent
} from '../slots/frames'
import type { SceneNode } from '../types'
import { keepCopyBoundPaints, refreshBoundPaints } from '../variables/paints'
import {
  componentLayerAt,
  instanceLayerSource,
  lineageOverrides,
  overrideTarget,
  recordedComponent,
  recordedVariant,
  setLayerOverride
} from './addressing'
import { isAdoptedField } from './adopt'
import { sourceInTargetCoordinates } from './coordinates'
import { canCreateInstance } from './cycles'
import { parseInstanceLayerId } from './layer-ids'
import { instanceMainComponent, isVariantBeside } from './main-component'
import {
  cloneInstanceOverrideState,
  hasInstanceOverride as hasOverrideAt,
  setInstanceOverride,
  type InstanceOverrideState
} from './overrides'
import { ownSyncedProps } from './own-props'
import { followComponentLayers, layerSources, type FollowOptions } from './swap'
import { followModes, withBindingModesOf } from './swapped-modes'
import { applySyncedModes, applySyncedStrokeLines } from './synced-fields'
import { hasVariantBindings } from './variant-paths'

/** A copy of a nested instance is swapped by its owner, which records the component it shows. */
function recordNestedSwap(graph: SceneGraph, instance: SceneNode, componentId: string): void {
  const target = overrideTarget(graph, instance)
  if (!target || target.path.length === 0) return
  // A new state rather than an edit of the old one, so a preview that captured the old state
  // puts it back on cancel.
  const overrides = cloneInstanceOverrideState(target.owner.instanceOverrides)
  setInstanceOverride(overrides, target.path, 'componentId', componentId)
  graph.updateNode(target.owner.id, { instanceOverrides: overrides })
}

/**
 * A copy nested in an outer instance shows what the component it sits in set on its layers, such
 * as a tab's label, through the layers it copies: overrides the component's nested instance
 * holds, or an instance inside it, such as a caption's. Records those fields, bindings included,
 * as overrides its owner holds for its layers before a swap relinks it to another component. The
 * swap keeps what the owner records, even a value equal to the layer it copies, so they stay, as
 * Figma keeps a template's overrides across a nested swap. What layers inside `replaced` record is
 * left to the variant a bound variable shows instead.
 */
function adoptTemplateOverrides(
  graph: SceneGraph,
  copy: SceneNode,
  replaced: SceneNode | undefined
): void {
  const target = overrideTarget(graph, copy)
  if (!target || target.path.length === 0) return
  const { owner } = target
  let overrides: InstanceOverrideState | undefined
  // The copy itself too: what its template overrides on itself stays through the swap.
  const inside = graph.flattenTree(copy.id).map((entry) => entry.node)
  for (const node of replaced ? inside : [copy, ...inside]) {
    const address = parseInstanceLayerId(node.id)
    if (address?.owner !== owner.id) continue
    for (const [field, value] of lineageOverrides(graph, node, { except: replaced })) {
      const current = overrides ?? owner.instanceOverrides
      if (!isAdoptedField(field) || hasOverrideAt(current, address.path, field)) continue
      // A new state rather than an edit of the old one, so a preview that captured the old
      // state puts it back on cancel.
      overrides ??= cloneInstanceOverrideState(owner.instanceOverrides)
      setInstanceOverride(overrides, address.path, field, value)
    }
  }
  if (overrides) graph.updateNode(owner.id, { instanceOverrides: overrides })
}

export interface SwapInstanceOptions {
  /**
   * Keep the instance's name even when it is its old component's. A swap otherwise renames such
   * an instance after the new component, as Figma does; a view that only shows another variant,
   * such as preview, keeps names so layer paths stay the same.
   */
  keepName?: boolean
  authored?: boolean
  keepsBoundVariant?: FollowOptions['keepsBoundVariant']
  followsSavedLayout?: boolean
  keepsInheritedOverrides?: boolean
}

function savedComponentAfterSwap(instance: SceneNode, authored: boolean): string | null {
  const saved = instance.source.fig.savedComponentId ?? null
  return authored ? null : (saved ?? instance.componentId)
}

function withSavedComponent(instance: SceneNode, saved: string | null): Partial<SceneNode> {
  if ((instance.source.fig.savedComponentId ?? null) === saved) {
    return {}
  }
  return {
    source: { ...instance.source, fig: { ...instance.source.fig, savedComponentId: saved } }
  }
}

function namedAfter(
  graph: SceneGraph,
  instance: SceneNode,
  component: SceneNode
): SceneNode | undefined {
  const main = instanceMainComponent(graph, instance)
  const set = main?.parentId ? graph.nodes.get(main.parentId) : undefined
  if (set?.type === 'COMPONENT_SET' && component.parentId === set.id) {
    return main
  }
  // A copy is named after the layer it copies too, as that layer is after its component.
  const named = [
    instanceLayerSource(graph, instance),
    instance.componentId ? graph.nodes.get(instance.componentId) : undefined
  ]
  return named.find((node) => node?.name === instance.name) ?? named[1]
}

function isNamedAfterShown(graph: SceneGraph, instance: SceneNode, component: SceneNode): boolean {
  const shown = namedAfter(graph, instance, component)
  return !shown || instance.name === shown.name
}

function isNestedCopy(graph: SceneGraph, instance: SceneNode): boolean {
  return !!overrideTarget(graph, instance)?.path.length
}

/** The sources of the copies in `instance` when the swap changes which variant their ids follow. */
function sourcesUnderOtherIds(
  graph: SceneGraph,
  instance: SceneNode,
  authored: boolean
): ReturnType<typeof layerSources> | undefined {
  const shown = instanceMainComponent(graph, instance)
  const keepsIds = authored && recordedComponent(graph, instance)?.id === shown?.id
  return keepsIds ? undefined : layerSources(graph, instance)
}

export function swapInstanceComponent(
  graph: SceneGraph,
  instanceId: string,
  componentId: string,
  {
    keepName = false,
    authored = true,
    keepsBoundVariant,
    followsSavedLayout,
    keepsInheritedOverrides = true
  }: SwapInstanceOptions = {}
): void {
  const instance = graph.nodes.get(instanceId)
  const component = graph.nodes.get(componentId)
  if (!instance || component?.type !== 'COMPONENT' || instance.type !== 'INSTANCE') return
  if (instance.parentId && !canCreateInstance(graph, componentId, instance.parentId)) return

  const followsName = !keepName && isNamedAfterShown(graph, instance, component)
  const replaced = instanceMainComponent(graph, instance)
  const previousSources = sourcesUnderOtherIds(graph, instance, authored)
  adoptTemplateOverrides(graph, instance, keepsInheritedOverrides ? undefined : replaced)
  if (authored) {
    recordNestedSwap(graph, instance, componentId)
  }
  const nested = isNestedCopy(graph, instance)
  const scaled = sourceInTargetCoordinates(component, instance.componentScale, instance)
  const source = authored ? scaled : withBindingModesOf(graph, instance, scaled)
  const variableModes = followModes(graph, instance, replaced, source)
  const own = ownSyncedProps(graph, instance, component, source, nested)
  const updates: Partial<SceneNode> = { componentId, ...own.updates }
  if (variableModes) {
    updates.variableModes = variableModes
  }
  if (!nested) {
    Object.assign(
      updates,
      withSavedComponent(instance, savedComponentAfterSwap(instance, authored))
    )
  }
  if (followsName) {
    updates.name = component.name
  }

  applySyncedModes(graph, instance, updates)
  keepCopyBoundPaints(graph, instance, updates)
  applySyncedStrokeLines(instance, updates, own.kept)
  const slotContent = detachOwnedSlotContent(graph, instance)
  graph.updateNode(instanceId, updates)
  refreshBoundPaints(graph, instance)
  followComponentLayers(graph, instance, component, {
    parked: parkedContent(slotContent),
    keepsRemoved: !authored,
    keepsBoundVariant,
    followsSavedLayout,
    previousSources
  })
  restoreOwnedSlotContent(graph, instance, slotContent)
}

/** Runs `record`, which changes the variant recorded for `instance`, and names its copies after it. */
export function recordVariant(graph: SceneGraph, instance: SceneNode, record: () => void): void {
  const before = recordedComponent(graph, instance)
  const previousSources = layerSources(graph, instance)
  record()
  const shown = instanceMainComponent(graph, instance)
  if (shown && recordedComponent(graph, instance)?.id !== before?.id) {
    followComponentLayers(graph, instance, shown, { previousSources })
  }
}

const NOTHING_PARKED: ReadonlySet<string> = new Set()

function parkedContent(parked: ParkedSlotContent): ReadonlySet<string> {
  if (parked.slots.length === 0) {
    return NOTHING_PARKED
  }
  return new Set(parked.slots.flatMap((slot) => slot.content))
}

/** The layers the ids of the copies in `instance` name, in the variant they were named after. */
function namedLayers(graph: SceneGraph, instance: SceneNode): Map<SceneNode, SceneNode> {
  const prefix = parseInstanceLayerId(instance.id)?.path.length ?? 0
  const layers = new Map<SceneNode, SceneNode>()
  for (const { node } of graph.flattenTree(instance.id)) {
    const path = parseInstanceLayerId(node.id)?.path.slice(prefix) ?? []
    const layer = componentLayerAt(graph, path) ?? componentLayerAt(graph, path.slice(-1))
    if (layer) {
      layers.set(node, layer)
    }
  }
  return layers
}

/**
 * Records the variant `instance` shows as its own when the set that held it beside the recorded
 * one is gone, as after a paste into another document: nothing can pick between them any more.
 */
export function recordVariantWithoutSet(graph: SceneGraph, instance: SceneNode): void {
  if (!hasVariantBindings(instance)) {
    return
  }
  const shown = instanceMainComponent(graph, instance)
  const recorded = shown && recordedVariant(graph, instance)
  if (!recorded || recorded.id === shown.id || isVariantBeside(graph, recorded, shown)) {
    return
  }
  const previousSources = namedLayers(graph, instance)
  if (isNestedCopy(graph, instance)) {
    setLayerOverride(graph, instance, 'componentId', shown.id)
  } else {
    graph.updateNode(instance.id, withSavedComponent(instance, null))
  }
  followComponentLayers(graph, instance, shown, { previousSources })
}
