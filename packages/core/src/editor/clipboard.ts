import { compact, isEmptyObject, isEqual, omit, omitBy, uniq } from 'es-toolkit'

import { parseFigmaClipboard } from '@open-pencil/fig/clipboard'
import { CommittedGraphEventError, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  followFormerPropertyIds,
  formerPropertyIds,
  leavingSetChanges,
  moveVariantPropertiesToSet
} from '@open-pencil/scene-graph/components'
import { attachedConnectors } from '@open-pencil/scene-graph/connectors'
import { getNodeLocalMatrix } from '@open-pencil/scene-graph/coordinate'
import {
  createInstanceLike,
  instanceLayerId,
  isInstanceLayerId,
  deleteKeepingUsedMainComponents,
  mainSafeParent,
  outermostMainComponents,
  parseInstanceLayerId,
  refreshInteractions,
  usedMainComponents
} from '@open-pencil/scene-graph/instances'
import {
  instanceSwapLookup,
  type InstanceOverrideState
} from '@open-pencil/scene-graph/instances/overrides'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { keepPastedBoundPaints, type AppliedBoundPaints } from '@open-pencil/scene-graph/variables'

import { prepareClipboardImport } from '#core/clipboard/fig-import'
import type { FigReaderDiagnostic } from '#core/kiwi/fig/session/options'
import { computeAllLayouts } from '#core/layout'

import { createClipboardAssetActions } from './clipboard/assets'
import { createClipboardCopyActions } from './clipboard/copy'
import type { ClipboardSnapshot } from './clipboard/copy'
import { importClipboardDependenciesWithUndo } from './clipboard/dependencies'
import { copiesAsInstance, createDuplicateActions } from './clipboard/duplicate'
import { createClipboardExportActions } from './clipboard/export'
import { createClipboardFontActions } from './clipboard/fonts'
import { createClipboardImageActions } from './clipboard/images'
import {
  keepingCanvasPlace,
  placesBesideInstance,
  settleBesideInstance
} from './clipboard/paste/beside-instance'
import { outermostLayers, separateDependencies } from './clipboard/paste/dependencies'
import {
  copiedInstance,
  createPastedReferences,
  pastedTree,
  treeKeepingIds,
  type PastedTree,
  type PasteScope
} from './clipboard/paste/references'
import { replaceTargetsWithCreated, selectedReplacementTargets } from './clipboard/paste/replace'
import {
  cycleSafePasteTarget,
  livePastedComponents,
  type LiveComponents,
  mainSafePasteTarget,
  requestedPasteTarget,
  resolvePasteTarget,
  stackAboveRequested
} from './clipboard/paste/target'
import { recordPastedVariants } from './clipboard/paste/variants'
import { createClipboardPlacementActions, type ClipboardPlacement } from './clipboard/placement'
import { createClipboardSketchActions } from './clipboard/sketch'
import { clipboardLayers, type ClipboardNodeTree } from './clipboard/snapshot'
import { createClipboardWebActions } from './clipboard/web'
import { acceptsChildren, prepareSlotEdits } from './components/slots'
import { recordEdit } from './history/edit'
import { collectSubtrees } from './history/subtree'
import { fitEnclosingGroupsWithUndo } from './structure/group/bounds'
import type { EditorContext } from './types'
import { pushCreatedSubtreesUndo } from './undo'

type PasteOptions = {
  replaceSelection?: boolean
}

/** Fills the instances in `instance` that were created before the components they show. */
function fillNestedInstances(graph: SceneGraph, instance: SceneNode): void {
  const empty = graph
    .flattenTree(instance.id)
    .filter(({ node }) => node.type === 'INSTANCE' && node.childIds.length === 0)
  for (const componentId of uniq(compact(empty.map(({ node }) => node.componentId)))) {
    if (graph.getChildren(componentId).length > 0) {
      graph.syncInstances(componentId)
    }
  }
}

function bringSetProperties(graph: SceneGraph, pastedTrees: readonly PastedTree[]): void {
  for (const { root, pastedIds } of pastedTrees) {
    const setProperties = leavingSetChanges(graph, root)
    const pastedId = pastedIds.get(root.id)
    if (pastedId && !isEmptyObject(setProperties)) {
      graph.updateNode(pastedId, setProperties)
    }
  }
}

function followRenamesSinceCopy(graph: SceneGraph, copied: readonly ClipboardNodeTree[]): void {
  for (const component of copied.flatMap(clipboardLayers)) {
    const live = component.type === 'COMPONENT' ? graph.getNode(component.id) : undefined
    if (live) {
      followFormerPropertyIds(graph, live, formerPropertyIds(component))
    }
  }
}

export function createClipboardActions(ctx: EditorContext) {
  /** Records layers already created as a paste of its own, selecting them. */
  function pushCreatedNodesUndo(created: string[], prevSelection: Set<string>, label = 'Paste') {
    pushCreatedSubtreesUndo(ctx, label, created, prevSelection)
  }

  async function pasteSnapshot(
    snapshot: ClipboardSnapshot,
    cursorPos?: Vector,
    options: PasteOptions = {}
  ) {
    // Copy properties writes layers for Paste properties only, as in Figma.
    if (snapshot.properties) return
    let created: string[] = []
    ctx.undo.runBatch('Paste', () => {
      const sameDocument = snapshot.sourceRootId === ctx.graph.rootId
      const dependencies = importClipboardDependenciesWithUndo(ctx, snapshot)
      created = pasteOpenPencilNodes(
        dependencies.nodes,
        snapshot.placement,
        snapshot.images,
        // Records from another document name its variables and modes, not the pasted ones.
        sameDocument ? snapshot.appliedBoundPaints : new Map(),
        dependencies.componentDependencies,
        cursorPos,
        options,
        sameDocument ? snapshot.shownCopies : null
      )
      if (sameDocument) {
        recordEdit(ctx, { label: 'Paste', selection: 'keep' }, () =>
          followRenamesSinceCopy(ctx.graph, [...snapshot.componentDependencies, ...snapshot.nodes])
        )
      }
    })
    await fontActions.loadFontsForNodes(created)
  }

  /**
   * Paste a Figma clipboard payload. Returns the records it skipped, as opening the file would
   * have reported them (`readerDiagnostics`), so a partial paste can be told from a whole one.
   */
  async function pasteFromHTML(
    html: string,
    cursorPos?: Vector,
    options: PasteOptions = {}
  ): Promise<readonly FigReaderDiagnostic[]> {
    let diagnostics: readonly FigReaderDiagnostic[] = []
    const figma = await parseFigmaClipboard(html)
    if (figma?.assetType === 'STYLE_PROPERTIES') return diagnostics
    if (figma) {
      // One undo step for the paste and any slot it claims.
      const pasted = ctx.undo.runBatch('Paste', () => {
        const replacementTargets = options.replaceSelection ? selectedReplacementTargets(ctx) : []
        const requestedBefore = replacementTargets[0]?.parentId ?? resolvePasteTarget(ctx)
        const operation = prepareClipboardImport(
          figma.nodes,
          ctx.graph,
          (source, rootIds) =>
            rootIds.some((id) => outermostMainComponents(source, id).length > 0)
              ? mainSafeParent(ctx.graph, requestedBefore)
              : requestedBefore,
          figma.blobs
        )
        const pasteTarget = operation.parentId
        const edited =
          replacementTargets.length > 0 ? [pasteTarget, requestedBefore] : [pasteTarget]
        const currentId = prepareSlotEdits(ctx, edited)
        if (!currentId) {
          return null
        }
        const requestedTarget = currentId(requestedBefore)
        diagnostics = operation.diagnostics
        const label = replacementTargets.length > 0 ? 'Paste to replace' : 'Paste'
        return recordEdit(ctx, { label, selection: 'restore' }, () => {
          let deliveryError: CommittedGraphEventError | undefined
          try {
            operation.commit()
          } catch (error) {
            if (!(error instanceof CommittedGraphEventError)) throw error
            deliveryError = error
          }
          const created = operation.plan.rootIds
          if (created.length === 0) return null
          moveVariantPropertiesToSet(ctx.graph, pasteTarget)
          if (pasteTarget !== requestedTarget) {
            stackAboveRequested(ctx.graph, created, requestedTarget)
          }

          if (replacementTargets.length > 0) {
            // The clipboard holds each layer as drawn on its canvas, and the import keeps that as
            // the layer's transform in the target's frame: turn it back, as the in-app paste does.
            const copied = created.flatMap((id) => {
              const node = ctx.graph.getNode(id)
              return node ? [getNodeLocalMatrix(node)] : []
            })
            placementActions.keepCanvasTransforms(created, copied)
            replaceTargetsWithCreated(ctx, created, replacementTargets)
          } else {
            placementActions.placeForeignPaste(created, pasteTarget, cursorPos, requestedTarget)
            computeAllLayouts(ctx.graph, ctx.state.currentPageId)
            ctx.setSelectedIds(new Set(created))
          }
          return { created, deliveryError }
        })
      })
      if (!pasted) return diagnostics
      const { created, deliveryError } = pasted

      if (deliveryError) throw deliveryError
      await Promise.all([
        imageActions.hydrateFigmaClipboardImages(figma.meta.fileKey, created),
        fontActions.loadFontsForNodes(created)
      ])
      ctx.requestRender()
    }
    return diagnostics
  }

  function pasteOpenPencilNodes(
    nodes: Array<ClipboardNodeTree>,
    placement: ClipboardPlacement,
    images: Map<string, Uint8Array>,
    applied: AppliedBoundPaints,
    dependencies: Array<ClipboardNodeTree> = [],
    cursorPos?: Vector,
    options: PasteOptions = {},
    ownShownCopies: ClipboardSnapshot['shownCopies'] | null = null
  ) {
    const replacementTargets = options.replaceSelection ? selectedReplacementTargets(ctx) : []
    for (const [hash, bytes] of images) ctx.graph.images.set(hash, bytes)

    const created: string[] = []
    const issued = new Set<string>()
    const asInstances = new Map<string, string>()
    // A pasted instance swap value names a pasted component or one the document holds.
    const swapProperty = instanceSwapLookup(() => [
      ...[...dependencies, ...nodes].flatMap(clipboardLayers),
      ...ctx.graph.getAllNodes()
    ])
    const { requestedTarget: requestedBefore, returningTo } = requestedPasteTarget(
      ctx,
      placement.sources.map((source) => source?.id ?? null),
      replacementTargets[0]?.parentId ?? null,
      !!cursorPos
    )
    // A main component of this document pastes as an instance of it, as it duplicates, so it
    // counts as a reference when the target is checked for cycles.
    const liveComponents: LiveComponents = ownShownCopies
      ? livePastedComponents(ctx.graph, nodes, requestedBefore)
      : new Map()
    const mainSafeTarget = mainSafePasteTarget(ctx.graph, requestedBefore, nodes, liveComponents)
    const targetBefore = cycleSafePasteTarget(
      ctx.graph,
      mainSafeTarget,
      [...nodes, ...dependencies],
      liveComponents
    )
    const edited = replacementTargets.length > 0 ? [targetBefore, requestedBefore] : [targetBefore]
    const currentId = prepareSlotEdits(ctx, edited)
    if (!currentId) {
      return created
    }
    const pasteTarget = currentId(targetBefore)
    const requestedTarget = currentId(requestedBefore)
    const sourceIds = nodes.map(({ id }) => currentId(id))
    const returnsToSource = ownShownCopies && !cursorPos && replacementTargets.length === 0
    const besideInstance = returnsToSource ? placesBesideInstance(ctx, sourceIds, pasteTarget) : []
    for (const [pastedId, componentId] of liveComponents) {
      if (copiesAsInstance(ctx.graph, componentId, pasteTarget)) {
        asInstances.set(pastedId, componentId)
      }
    }
    const isLive = ({ id }: ClipboardNodeTree) => asInstances.has(id)
    const createdTrees = nodes.filter((node) => !isLive(node))
    const liveTrees = nodes
      .flatMap((node) => outermostLayers(node, isLive))
      .map((node) => treeKeepingIds(node, (id) => ctx.graph.nodes.has(id)))
    const selectedTrees = createdTrees.map((node) => pastedTree(node, isLive))
    const dependencyTrees = separateDependencies(dependencies, createdTrees).map((node) =>
      pastedTree(node)
    )
    const { pastedCopyPath, pastedReferences, pastedShownOverrides, recordPastedInstance } =
      createPastedReferences(ctx.graph, [...liveTrees, ...selectedTrees, ...dependencyTrees], {
        issued,
        swapProperty,
        currentId
      })
    // Layers of their own get new ids up front, so instances pasted before the components they
    // show still name the new component layers.
    for (const { layers, pastedIds } of [...dependencyTrees, ...selectedTrees]) {
      for (const id of layers.keys()) {
        if (!isInstanceLayerId(id)) pastedIds.set(id, ctx.graph.nextNodeId(issued))
      }
    }
    const pastedShown: Array<{ instance: SceneNode; overrides: () => InstanceOverrideState }> = []
    const createLiveInstance = (
      componentId: string,
      source: ClipboardNodeTree,
      parentId: string,
      tree?: PastedTree
    ) => {
      const shown = ownShownCopies?.get(source.id)
      const overrides = shown && (() => pastedShownOverrides(source, shown, componentId, tree))
      const instance = createInstanceLike(
        ctx.graph,
        componentId,
        parentId,
        omit(source, ['children']),
        overrides?.()
      )
      if (instance) {
        recordPastedInstance(source, instance)
      }
      if (instance && overrides) {
        pastedShown.push({ instance, overrides })
      }
      return instance
    }
    const pastedLayers: Array<[ClipboardNodeTree, string, PastedTree, PasteScope | null]> = []
    const createNodeTree = (
      source: ClipboardNodeTree,
      parentId: string,
      tree: PastedTree,
      scope: PasteScope | null = null
    ) => {
      const componentId = asInstances.get(source.id)
      const instance = componentId && createLiveInstance(componentId, source, parentId, tree)
      if (instance) {
        return instance.id
      }
      const { id: _id, childIds: _childIds, children = [], parentId: _parentId, ...rest } = source
      const address = parseInstanceLayerId(source.id)
      let id = tree.pastedIds.get(source.id) ?? ctx.graph.nextNodeId(issued)
      let next = scope
      if (address && scope && scope.copied.owner === address.owner) {
        // A copy is renamed under the pasted instance, after the pasted component layers.
        id = instanceLayerId(scope.pastedOwner, pastedCopyPath(scope, tree, address.path))
      } else if (source.type === 'INSTANCE') {
        // A copy pasted without its instance is a layer of its own, and owns what it shows.
        next = { ...copiedInstance(source), pastedOwner: id }
      }
      tree.pastedIds.set(source.id, id)
      pastedLayers.push([source, id, tree, scope])
      ctx.graph.createNodeWithId(id, source.type, parentId, {
        ...structuredClone(rest),
        ...pastedReferences(source, tree, scope),
        childIds: []
      })
      for (const child of children) createNodeTree(child, id, tree, next)
      return id
    }
    const pasteLiveComponent = (node: ClipboardNodeTree) => {
      const componentId = asInstances.get(node.id)
      if (!componentId) {
        return null
      }
      if (ownShownCopies?.has(node.id)) {
        return createLiveInstance(componentId, node, pasteTarget)
      }
      // Figma shows the component as it is now, not as it was copied.
      const instance = ctx.graph.createInstance(componentId, pasteTarget)
      if (instance) {
        recordPastedInstance(node, instance)
      }
      return instance
    }
    const label = replacementTargets.length > 0 ? 'Paste to replace' : 'Paste'
    return recordEdit(ctx, { label, selection: 'restore' }, () => {
      for (const tree of dependencyTrees) {
        createNodeTree(tree.root, ctx.state.currentPageId, tree)
      }
      const selectedTreeByRoot = new Map(selectedTrees.map((tree) => [tree.root, tree]))
      for (const node of nodes) {
        const tree = selectedTreeByRoot.get(node)
        const pastedId = tree
          ? createNodeTree(node, pasteTarget, tree)
          : pasteLiveComponent(node)?.id
        if (pastedId) {
          created.push(pastedId)
        }
      }
      if (ownShownCopies) {
        bringSetProperties(ctx.graph, selectedTrees)
      }
      // A copy's id is known once its instance is pasted, so a layer pasted before it that names
      // it, such as an instance of a component copied inside another instance, names it now.
      for (const [source, id, tree, scope] of pastedLayers) {
        const node = ctx.graph.getNode(id)
        const resolved = pastedReferences(source, tree, scope)
        const changed = node && omitBy(resolved, (value, key) => isEqual(node[key], value))
        if (changed && !isEmptyObject(changed)) ctx.graph.updateNode(id, changed)
      }
      recordPastedVariants(
        ctx.graph,
        pastedLayers.map(([, id]) => id)
      )
      for (const { instance, overrides } of pastedShown) {
        const instanceOverrides = overrides()
        if (!isEqual(instanceOverrides, instance.instanceOverrides)) {
          ctx.graph.updateNode(instance.id, { instanceOverrides })
        }
        fillNestedInstances(ctx.graph, instance)
      }
      refreshInteractions(ctx.graph, [
        ...pastedLayers.flatMap(([, id]) => ctx.graph.getNode(id) ?? []),
        ...pastedShown.flatMap(({ instance }) => [
          instance,
          ...ctx.graph.flattenTree(instance.id).map(({ node }) => node)
        ])
      ])
      for (const { pastedIds } of [...dependencyTrees, ...selectedTrees]) {
        keepPastedBoundPaints(ctx.graph, pastedIds, applied)
      }
      if (created.length === 0) return created
      moveVariantPropertiesToSet(ctx.graph, pasteTarget)
      if (mainSafeTarget !== requestedBefore) {
        stackAboveRequested(ctx.graph, created, requestedTarget)
      }
      settleBesideInstance(ctx.graph, created, sourceIds, besideInstance)
      placementActions.keepCanvasTransforms(created, placement.transforms)

      if (replacementTargets.length > 0) {
        replaceTargetsWithCreated(ctx, created, replacementTargets)
        return created
      }

      if (cursorPos) placementActions.centerNodesAtCanvasPoint(created, cursorPos)
      else if (returningTo === targetBefore) placementActions.placeReturned(created)
      else {
        const placedFrom = keepingCanvasPlace(placement, besideInstance)
        placementActions.placePasted(created, placedFrom, pasteTarget, requestedTarget)
      }
      computeAllLayouts(ctx.graph, ctx.state.currentPageId)
      ctx.setSelectedIds(new Set(created))
      return created
    })
  }

  /**
   * Deletes layers with their children as one undo step, skipping locked ones and, as in Figma,
   * layers of an instance outside its slots. Deleted layers leave the selection, and undo
   * restores the selection from before.
   */
  function deleteNodes(nodeIds: Iterable<string>, nextSelection?: ReadonlySet<string>) {
    // One undo step for the delete and any slot it claims.
    ctx.undo.runBatch('Delete', () => deleteLayers(nodeIds, nextSelection))
  }

  /** Whether a delete removes this layer: one that is unlocked and may leave its parent. */
  function deletable(id: string): boolean {
    const node = ctx.graph.getNode(id)
    if (!node || node.locked) return false
    return acceptsChildren(ctx, node.parentId ?? ctx.state.currentPageId)
  }

  function deleteLayers(nodeIds: Iterable<string>, nextSelection?: ReadonlySet<string>) {
    const requested = [...nodeIds].filter(deletable)
    // Connectors go with a layer they attach to, as in FigJam; one that stays keeps them, as does
    // a main component the delete keeps for its instances.
    const used = new Set(usedMainComponents(ctx.graph, requested).map((node) => node.id))
    const attached = attachedConnectors(ctx.graph, requested, used).map((node) => node.id)
    const entries: Array<{ id: string; parentId: string }> = []
    for (const id of uniq([...requested, ...attached])) {
      const node = ctx.graph.getNode(id)
      if (!node || !deletable(id)) continue
      entries.push({ id, parentId: node.parentId ?? ctx.state.currentPageId })
    }
    if (entries.length === 0) return
    const currentId = prepareSlotEdits(
      ctx,
      entries.map((entry) => entry.parentId)
    )
    if (!currentId) return
    const parentIds = entries.map((entry) => currentId(entry.parentId))

    const prevSelection = [...ctx.state.selectedIds]
    // What stays selected leaves out the deleted layers, those kept for instances among them.
    const deletedIds = new Set(entries.map((entry) => currentId(entry.id)))
    const survivors = prevSelection.filter(
      (id) => !ctx.graph.closest(id, (node) => deletedIds.has(node.id))
    )
    const selectionAfter = recordEdit(ctx, { label: 'Delete', selection: 'restore' }, () => {
      // A main component that instances elsewhere still use moves to the internal page instead.
      deleteKeepingUsedMainComponents(ctx.graph, [...deletedIds])
      ctx.runLayoutForParents(parentIds)
      const after = new Set(
        nextSelection
          ? [...nextSelection].map(currentId)
          : survivors.filter((id) => ctx.graph.getNode(id))
      )
      ctx.setSelectedIds(after)
      return after
    })
    // Groups shrink to the layers left in them, and one left empty goes, in the same undo step,
    // which `deleteNodes` batches.
    fitEnclosingGroupsWithUndo(ctx, parentIds)
    ctx.setSelectedIds(new Set(selectionAfter))
  }

  function deleteSelected() {
    deleteNodes(ctx.state.selectedIds, new Set())
  }

  const copyActions = createClipboardCopyActions(ctx)
  const exportActions = createClipboardExportActions(ctx)
  const fontActions = createClipboardFontActions(ctx)
  const imageActions = createClipboardImageActions(ctx)
  const assetActions = createClipboardAssetActions(ctx, pushCreatedNodesUndo)
  const placementActions = createClipboardPlacementActions(ctx)
  const duplicateActions = createDuplicateActions(ctx, placementActions)
  const webActions = createClipboardWebActions(ctx, {
    pushCreatedNodesUndo,
    loadFontsForNodes: fontActions.loadFontsForNodes
  })

  return {
    collectSubtrees,
    ...placementActions,
    ...fontActions,
    ...duplicateActions,
    ...copyActions,
    pasteSnapshot,
    pasteFromHTML,
    warnMissingImages: imageActions.warnMissingImages,
    deleteNodes,
    deleteSelected,
    ...assetActions,
    ...webActions,
    ...createClipboardSketchActions(),
    ...exportActions
  }
}
