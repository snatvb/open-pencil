import { writeChanged } from '../changed-fields'
import type { NodeCloneMode } from '../copy'
import type { SceneGraph } from '../graph'
import { fitPlacedBooleans } from '../group-bounds'
import {
  collectResizeDescendants,
  computeConstrainedResizeChanges,
  sharedResizeSnapshot
} from '../resize'
import type { SceneNode } from '../types'
import { applyBoundPaintColorsIn } from '../variables/paints'
import { instanceLayerLineage } from './addressing'
import { copyScopeOf, createCopies, syncsFromComponent } from './build'
import { keepOwnContentSize } from './content-size'
import { sourceInTargetCoordinates } from './coordinates'
import { groupCopyRemovals, type CopyRemovals } from './copies'
import { canCreateInstance } from './cycles'
import { INSTANCE_ROOT_SYNC_PROPS } from './fields'
import { parseInstanceLayerId } from './layer-ids'
import { ownSyncedProps } from './own-props'
import { syncCopyFromSource, syncInstanceChildren } from './sync'
import {
  copyProp,
  resolveSyncedBindings,
  updateSyncedProps,
  withSyncedStyleBindings
} from './synced-fields'

export { canCreateInstance, createsComponentCycle, cycleSafeParent } from './cycles'
export {
  canHoldMainComponents,
  canMoveLayerInto,
  isComponentOrSet,
  layerSafeParent,
  mainComponentsInInstances,
  mainSafeParent,
  outermostMainComponents,
  putsMainInInstance
} from './main-placement'
export {
  createInstanceLike,
  shownMainComponent,
  takenCopyOverrides,
  turnComponentsIntoFrames,
  turnCopiesIntoInstances
} from './component-copies'
export {
  deleteKeepingUsedMainComponents,
  keepUsedMainComponents,
  unusedKeptComponents,
  usedMainComponents
} from './deleted'
export { hasInstanceOverride } from './enclosing-overrides'
export { findInstanceAncestor, instanceMainComponent } from './main-component'
export { copySources, findCopy, resolveCopyPath } from './lookup'
export {
  copyLayerId,
  deleteLayerOverride,
  getLayerOverride,
  hasLayerOverride,
  instanceLayerLineage,
  instanceLayerSource,
  isSwappedAt,
  isSwappedCopy,
  lineageOverrides,
  overrideTarget,
  overriddenFields,
  recordedComponent,
  setLayerOverride,
  shownLayerAddress,
  sourceLayerId,
  type OverrideTarget
} from './addressing'
export { adoptCopies, adoptedSource, ownOverrides } from './adopt'
export { detachInstance } from './detach'
export { refreshInteractions } from './interactions'
export { propertyDrivenFields } from './assignments'
export { copyLayerTrees } from './copy-trees'
export { renameKeptOverrides } from './kept-overrides'
export { followRenames, trackRenames, type CurrentId } from './renames'
export { renameRemovedCopies } from './copies'
export { completeGeneratedCopy } from './generated-copies'
export { clonedLayerIds, clonedLayerOverrides } from './clone-tree'
export {
  instanceLayerId,
  instanceScope,
  isInstanceLayerId,
  layerSegments,
  overridePathKey,
  ownLayerId,
  parseInstanceLayerId,
  parseOverridePathKey,
  pathStartsWith,
  type InstanceLayerAddress,
  type InstanceScope
} from './layer-ids'
export {
  MISSING_COMPONENT_FIELDS,
  savedMissingComponentId,
  showNoComponent,
  shownMissingComponentId
} from './missing-component'
export { isLegacyInstanceLayer, migrateInstanceLayers } from './migrate'
export {
  bindingOverrideFields,
  forgetInstanceOverride,
  instanceOverrideFields,
  pickedVariableModeFields,
  recordInstanceOverride,
  refreshInstanceOverrideValues
} from './record'
export { applySyncedStrokeLines } from './synced-fields'
export {
  appliedOverrideValue,
  layerOverrideValue,
  overrideValueChanges,
  takeOverrideValuesFromLayers
} from './overrides/values'
export {
  recordVariant,
  recordVariantWithoutSet,
  swapInstanceComponent,
  type SwapInstanceOptions
} from './component-swap'
export {
  recordedLayerSource,
  setAsideLayer,
  setAsidePath,
  type LayerCandidates,
  type SetAsideLayer
} from './set-aside'
export { copiedReferences, recordOwnContent, referencesWithoutOwnContent } from './own-content'
export { publishedReferences, rememberPublishedContent } from './own-content'
export { walkInstanceSources } from './source-walk'
export {
  appliesRecordedValue,
  INSTANCE_FIELDS,
  INSTANCE_FOLLOWED_FIELDS,
  INSTANCE_OVERRIDE_FIELDS,
  INSTANCE_SYNC_FIELDS,
  INSTANCE_SYNC_PROPS,
  instanceFieldOwner,
  instanceFieldSpec,
  isOverridableField,
  overrideClaim,
  type InstanceField,
  type InstanceFieldSpec,
  type OverridableField,
  type OverrideClaim
} from './fields'

export function copyInstanceComponentProps(component: SceneNode): Partial<SceneNode> {
  const props: Partial<SceneNode> = {}
  for (const key of INSTANCE_ROOT_SYNC_PROPS) copyProp(props, component, key)
  return props
}

export function createInstance(
  graph: SceneGraph,
  componentId: string,
  parentId: string,
  overrides: Partial<SceneNode> = {}
): SceneNode | null {
  const component = graph.nodes.get(componentId)
  if (component?.type !== 'COMPONENT' || !canCreateInstance(graph, componentId, parentId))
    return null

  const props: Partial<SceneNode> = {
    ...copyInstanceComponentProps(component),
    name: component.name
  }

  // The component checked above is the one the instance shows, whatever `overrides` holds.
  const instance = graph.createNode('INSTANCE', parentId, { ...props, ...overrides, componentId })

  const scope = copyScopeOf(graph, instance)
  if (scope) createCopies(graph, scope, component, instance)
  // The copies arrive at the component's size; an instance created at another one places them by
  // their constraints, as resizing it afterwards does.
  placeCopiedChildrenForSize(graph, component, instance)
  // A copy shows its bound paints in its own context, not as its component's paints hold them.
  applyBoundPaintColorsIn(graph, instance.id)

  return instance
}

/**
 * Places a new instance's copies as its own size asks, from the size the component gave them.
 * Cloning writes them at the component's size, in the instance's coordinates, so an instance
 * created straight at another size would otherwise keep every layer at the component's size and
 * place, while resizing it to the same size scales them; Figma scales a copy's `scale` layers
 * however it reaches that size.
 */
function placeCopiedChildrenForSize(
  graph: SceneGraph,
  component: SceneNode,
  instance: SceneNode
): void {
  if (instance.childIds.length === 0) return
  // The component's size in the copies' coordinates, which a scaled instance holds apart.
  const from = sourceInTargetCoordinates(component, instance.componentScale)
  if (from.width === instance.width && from.height === instance.height) return
  // The copies are new and every pass writes new geometry, so the snapshots need no copies of it.
  const originals = collectResizeDescendants(graph, instance.id, sharedResizeSnapshot)
  if (!originals) return
  // An auto layout frame places its own constrained layers for the size it has, which a pass
  // only gives it as it writes; each pass starts from the snapshots, so the placement repeats
  // until no such frame changes size, one level deeper each time.
  for (let pass = 0; pass <= originals.size; pass++) {
    const changes = computeConstrainedResizeChanges(graph, instance.id, from, instance, originals)
    const resizesLayout = [...changes].some(([id, change]) => resizesLayoutFrame(graph, id, change))
    for (const [id, change] of changes) writeChanged(graph, id, change)
    if (!resizesLayout) break
  }
  // The booleans placed take their results' boxes, as a resize of the instance gives them.
  fitPlacedBooleans(graph, originals)
}

function resizesLayoutFrame(graph: SceneGraph, id: string, change: Partial<SceneNode>): boolean {
  const node = graph.nodes.get(id)
  if (!node || node.layoutMode === 'NONE') return false
  const { width = node.width, height = node.height } = change
  return width !== node.width || height !== node.height
}

export function populateInstanceChildren(
  graph: SceneGraph,
  instanceId: string,
  componentId: string,
  mode: NodeCloneMode = 'deep'
): void {
  const instance = graph.nodes.get(instanceId)
  const component = graph.nodes.get(componentId)
  if (!instance || !component || instance.type !== 'INSTANCE') return
  const scope = copyScopeOf(graph, instance)
  if (scope) createCopies(graph, scope, component, instance, mode)
}

const syncingComponentsByGraph = new WeakMap<SceneGraph, Set<string>>()

export function syncInstances(graph: SceneGraph, componentId: string): void {
  syncInstancesOf(graph, componentId, getInstances(graph, componentId))
}

/**
 * Syncs each component's instances, in order, as one edit: the copies they remove stay
 * restorable together for as long as undo keeps that edit.
 */
export function syncInstancesTogether(graph: SceneGraph, componentIds: Iterable<string>): void {
  groupCopyRemovals(graph, () => {
    for (const id of componentIds) syncInstances(graph, id)
  })
}

/**
 * Syncs one instance from its component, as `syncInstances` does for every instance. A copy of a
 * nested instance takes its component's changes through the layers it copies, so the instances
 * of the same component among those sync with it first.
 */
export function syncInstance(graph: SceneGraph, instanceId: string): void {
  const instance = graph.nodes.get(instanceId)
  const componentId = instance?.type === 'INSTANCE' ? instance.componentId : null
  if (!instance || !componentId) return
  const sources = instanceLayerLineage(graph, instance).filter(
    (source) => source.type === 'INSTANCE' && source.componentId === componentId
  )
  syncInstancesOf(graph, componentId, [instance, ...sources])
}

/** Brings an instance that takes its contents from `component` up to date with it. */
function syncFromComponent(
  graph: SceneGraph,
  component: SceneNode,
  instance: SceneNode,
  removals: CopyRemovals
): void {
  const source = sourceInTargetCoordinates(component, instance.componentScale, instance)
  const { updates, kept } = ownSyncedProps(graph, instance, component, source)
  // An instance that hugs its layers sizes to what it shows, not to the component.
  keepOwnContentSize(graph, updates, instance, source)
  updateSyncedProps(graph, instance, resolveSyncedBindings(graph, instance, updates, kept), kept)
  const scope = copyScopeOf(graph, instance)
  if (scope) syncInstanceChildren(graph, scope, component, instance, removals)
}

function syncInstancesOf(
  graph: SceneGraph,
  componentId: string,
  instances: Iterable<SceneNode>
): void {
  const component = graph.nodes.get(componentId)
  if (component?.type !== 'COMPONENT') return
  let syncing = syncingComponentsByGraph.get(graph)
  if (!syncing) {
    syncing = new Set()
    syncingComponentsByGraph.set(graph, syncing)
  }
  if (syncing.has(componentId)) return
  syncing.add(componentId)
  try {
    withSyncedStyleBindings(graph, () => {
      groupCopyRemovals(graph, (removals) => {
        // A copy of a nested instance takes the component's changes through the layer it copies,
        // so it syncs from that layer once the instances that take them directly have, shorter
        // paths first.
        const copies: SceneNode[] = []
        for (const instance of instances) {
          if (syncsFromComponent(graph, instance))
            syncFromComponent(graph, component, instance, removals)
          else copies.push(instance)
        }
        const depth = (node: SceneNode) => parseInstanceLayerId(node.id)?.path.length ?? 0
        for (const copy of copies.toSorted((left, right) => depth(left) - depth(right)))
          if (graph.getNode(copy.id) === copy) syncCopyFromSource(graph, copy, removals)
      })
    })
  } finally {
    syncing.delete(componentId)
  }
}

export function getMainComponent(graph: SceneGraph, instanceId: string): SceneNode | undefined {
  const node = graph.nodes.get(instanceId)
  if (!node?.componentId) return undefined
  return graph.nodes.get(node.componentId)
}

export function getInstances(graph: SceneGraph, componentId: string): SceneNode[] {
  const ids = graph.instanceIndex.get(componentId)
  if (!ids) return []
  const instances: SceneNode[] = []
  for (const id of ids) {
    const node = graph.nodes.get(id)
    if (node) instances.push(node)
  }
  return instances
}
