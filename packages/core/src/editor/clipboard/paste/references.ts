import type { SceneNode } from '@open-pencil/scene-graph'
import {
  instanceLayerId,
  instanceScope,
  overridePathKey,
  parseInstanceLayerId,
  parseOverridePathKey,
  type InstanceScope
} from '@open-pencil/scene-graph/instances'
import { remapInstanceOverrideState } from '@open-pencil/scene-graph/instances/overrides'

import type { ClipboardNodeTree } from '#core/editor/clipboard/snapshot'

export interface PastedTree {
  readonly root: ClipboardNodeTree
  readonly layers: ReadonlyMap<string, ClipboardNodeTree>
  readonly pastedIds: Map<string, string>
}

interface CopiedInstance {
  readonly instance: ClipboardNodeTree
  readonly copied: InstanceScope
}

export interface PasteScope extends CopiedInstance {
  readonly pastedOwner: string
}

interface PasteIdentity {
  readonly issued: ReadonlySet<string>
  readonly swapProperty: (propertyId: string) => boolean
}

export function pastedTree(
  root: ClipboardNodeTree,
  pastedAsInstances: ReadonlyMap<string, string> = new Map()
): PastedTree {
  const createdLayers = (layer: ClipboardNodeTree): ClipboardNodeTree[] =>
    pastedAsInstances.has(layer.id) ? [] : [layer, ...(layer.children ?? []).flatMap(createdLayers)]
  const layers = new Map(createdLayers(root).map((layer) => [layer.id, layer]))
  return { root, layers, pastedIds: new Map() }
}

export function treeKeepingIds(
  root: ClipboardNodeTree,
  stillExists: (id: string) => boolean
): PastedTree {
  const layers = [...pastedTree(root).layers].filter(([id]) => stillExists(id))
  return { root, layers: new Map(layers), pastedIds: new Map(layers.map(([id]) => [id, id])) }
}

export function copiedInstance(instance: ClipboardNodeTree): CopiedInstance {
  return { instance, copied: instanceScope(instance) }
}

/** Resolves a reference in its own tree, then in the first of `treesByPriority` that holds it. */
export function createPastedReferences(
  treesByPriority: readonly PastedTree[],
  { issued, swapProperty }: PasteIdentity
) {
  const treeByLayer = new Map<string, PastedTree>()
  for (const tree of treesByPriority) {
    for (const id of tree.layers.keys()) {
      if (!treeByLayer.has(id)) {
        treeByLayer.set(id, tree)
      }
    }
  }
  const treeHolding = (id: string, home: PastedTree) =>
    home.layers.has(id) ? home : treeByLayer.get(id)
  const copiedTo = (id: string, home: PastedTree) => treeHolding(id, home)?.pastedIds.get(id)
  const pastedId = (id: string, home: PastedTree) => copiedTo(id, home) ?? id
  const collidesWithIssued = (id: string) => issued.has(id) && !treeByLayer.has(id)

  function followCopyPath(
    { instance, copied }: CopiedInstance,
    home: PastedTree,
    path: readonly string[]
  ) {
    let holder = home
    let componentId = instance.componentId
    let componentHome = home
    const pastedPath = path.map((segment, index) => {
      const shown = componentId ? treeHolding(componentId, componentHome) : undefined
      const tree = [shown, holder].find((candidate) => candidate?.layers.has(segment))
      const layer = (tree ?? treeByLayer.get(segment))?.layers.get(segment)
      const copyId = instanceLayerId(copied.owner, [...copied.prefix, ...path.slice(0, index + 1)])
      holder = tree ?? home
      componentId = home.layers.get(copyId)?.componentId ?? layer?.componentId ?? null
      componentHome = layer?.componentId === componentId ? holder : home
      return pastedId(segment, holder)
    })
    return { path: pastedPath, componentHome }
  }

  function pastedCopyPath(scope: PasteScope, home: PastedTree, path: readonly string[]): string[] {
    return followCopyPath(scope, home, path.slice(scope.copied.prefix.length)).path
  }

  function pastedOverrides(
    source: ClipboardNodeTree,
    home: PastedTree
  ): SceneNode['instanceOverrides'] {
    const scope = copiedInstance(source)
    const pastedFields = (fields: ReadonlyMap<string, unknown>) =>
      remapInstanceOverrideState(
        { self: new Map(fields), layers: new Map() },
        {
          node: (id) => pastedId(id, home),
          swapProperty,
          variable: (variableId) => variableId
        }
      ).self
    const layers = [...source.instanceOverrides.layers].flatMap(([key, fields]) => {
      const copiedPath = parseOverridePathKey(key)
      if (copiedPath.some(collidesWithIssued)) {
        return []
      }
      const { path } = followCopyPath(scope, home, copiedPath)
      return [[overridePathKey(path), pastedFields(fields)] as const]
    })
    return { self: pastedFields(source.instanceOverrides.self), layers: new Map(layers) }
  }

  function pastedSavedComponent(
    source: ClipboardNodeTree,
    componentHome: PastedTree
  ): Partial<SceneNode> {
    const saved = source.source.fig.savedComponentId
    if (!saved) {
      return {}
    }
    const mainCopied =
      source.componentId !== null && copiedTo(source.componentId, componentHome) !== undefined
    const savedComponentId = copiedTo(saved, componentHome) ?? (mainCopied ? null : saved)
    return { source: { ...source.source, fig: { ...source.source.fig, savedComponentId } } }
  }

  function pastedReferences(
    source: ClipboardNodeTree,
    home: PastedTree,
    scope: PasteScope | null
  ): Partial<SceneNode> {
    const address = parseInstanceLayerId(source.id)
    const componentHome =
      source.componentId && address && scope?.copied.owner === address.owner
        ? followCopyPath(scope, home, address.path.slice(scope.copied.prefix.length)).componentHome
        : home
    return {
      componentId: source.componentId && pastedId(source.componentId, componentHome),
      instanceOverrides: pastedOverrides(source, home),
      ...pastedSavedComponent(source, componentHome)
    }
  }

  return { pastedCopyPath, pastedReferences }
}
