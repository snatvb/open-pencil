import { partition } from 'es-toolkit/array'
import { omitBy } from 'es-toolkit/object'
import { isUndefined } from 'es-toolkit/predicate'

import { appendAll } from '@open-pencil/std/arrays'
import { randomHex } from '@open-pencil/std/random'

import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { DEFAULT_HISTORY_LIMIT } from '../undo'
import { cloneInstanceOverrideState, type InstanceOverrideState } from './overrides'

export interface KeptCopy {
  token: string
  parentId: string
  layerId: string
  nodes: SceneNode[]
  ownerIds: string[]
}

interface KeptCopies {
  byParent: Map<string, Map<string, KeptCopy>>
  nodes: Map<string, SceneNode>
  copyOfNode: Map<string, KeptCopy>
  deletions: string[][]
  deleting: string[]
}

export interface KeptCopyMove {
  kind: 'dropped' | 'listed' | 'unlisted'
  copy: KeptCopy
}

type KeptCopiesObserver = (move: KeptCopyMove) => void

const keptCopiesByGraph = new WeakMap<SceneGraph, KeptCopies>()
const observersByGraph = new WeakMap<SceneGraph, Set<KeptCopiesObserver>>()

function reportMoves(
  graph: SceneGraph,
  kind: KeptCopyMove['kind'],
  copies: readonly KeptCopy[]
): void {
  for (const copy of copies) {
    for (const observer of observersByGraph.get(graph) ?? []) {
      observer({ kind, copy })
    }
  }
}

function storeOf(graph: SceneGraph): KeptCopies {
  const known = keptCopiesByGraph.get(graph)
  if (known) {
    return known
  }
  const store: KeptCopies = {
    byParent: new Map(),
    nodes: new Map(),
    copyOfNode: new Map(),
    deletions: [],
    deleting: []
  }
  keptCopiesByGraph.set(graph, store)
  return store
}

export function keptNode(graph: SceneGraph, id: string): SceneNode | undefined {
  return keptCopiesByGraph.get(graph)?.nodes.get(id)
}

export function keptNodeCount(graph: SceneGraph): number {
  return keptCopiesByGraph.get(graph)?.nodes.size ?? 0
}

function listedAt(graph: SceneGraph, parentId: string, layerId: string): KeptCopy | undefined {
  return keptCopiesByGraph.get(graph)?.byParent.get(parentId)?.get(layerId)
}

function replaceKeptNode(store: KeptCopies, node: SceneNode, updated: SceneNode): void {
  const copy = store.copyOfNode.get(node.id)
  store.nodes.set(node.id, updated)
  if (!copy) {
    return
  }
  const replaced = { ...copy, nodes: copy.nodes.map((each) => (each === node ? updated : each)) }
  store.byParent.get(copy.parentId)?.set(copy.layerId, replaced)
  for (const each of replaced.nodes) {
    if (store.copyOfNode.get(each.id) === copy) {
      store.copyOfNode.set(each.id, replaced)
    }
  }
}

export function updateNodeOrKept(graph: SceneGraph, id: string, changes: Partial<SceneNode>): void {
  const store = graph.nodes.has(id) ? undefined : keptCopiesByGraph.get(graph)
  const kept = store?.nodes.get(id)
  if (!store || !kept) {
    graph.updateNode(id, changes)
    return
  }
  replaceKeptNode(store, kept, { ...kept, ...omitBy(changes, isUndefined) })
}

function list(graph: SceneGraph, kept: KeptCopy): void {
  const store = storeOf(graph)
  const byLayer = store.byParent.get(kept.parentId) ?? new Map<string, KeptCopy>()
  store.byParent.set(kept.parentId, byLayer)
  byLayer.set(kept.layerId, kept)
  for (const node of kept.nodes) {
    store.nodes.set(node.id, node)
    store.copyOfNode.set(node.id, kept)
  }
}

function unlist(graph: SceneGraph, kept: KeptCopy): SceneNode[] {
  const store = storeOf(graph)
  const byLayer = store.byParent.get(kept.parentId)
  byLayer?.delete(kept.layerId)
  if (byLayer?.size === 0) {
    store.byParent.delete(kept.parentId)
  }
  const unlisted = kept.nodes.filter((node) => store.nodes.get(node.id) === node)
  for (const node of unlisted) {
    store.nodes.delete(node.id)
    store.copyOfNode.delete(node.id)
  }
  return unlisted
}

function forgetDormantOverrides(graph: SceneGraph, kept: KeptCopy, gone: SceneNode[]): void {
  for (const ownerId of kept.ownerIds) {
    const owner = graph.nodes.get(ownerId)
    const dormant = gone.filter(
      (node) => !graph.nodes.has(node.id) && owner?.instanceOverrides.descendants.has(node.id)
    )
    if (owner && dormant.length > 0) {
      const instanceOverrides = cloneInstanceOverrideState(owner.instanceOverrides)
      for (const node of dormant) {
        instanceOverrides.descendants.delete(node.id)
      }
      graph.updateNode(owner.id, { instanceOverrides })
    }
  }
}

function releaseReported(graph: SceneGraph, kept: KeptCopy): void {
  const ids = kept.nodes.map((node) => node.id)
  reportCopiesWithin(graph, 'unlisted', [kept], ids)
  release(graph, kept)
}

function release(graph: SceneGraph, kept: KeptCopy): void {
  const gone = unlist(graph, kept)
  for (const node of gone) {
    forgetKeptCopiesIn(graph, node.id)
  }
  forgetDormantOverrides(graph, kept, gone)
}

export function keepCopy(
  graph: SceneGraph,
  layerId: string,
  nodes: SceneNode[],
  ownerIds: string[]
): void {
  const parentId = nodes[0]?.parentId
  if (!parentId) {
    return
  }
  const replaced = listedAt(graph, parentId, layerId)
  if (replaced) {
    releaseReported(graph, replaced)
  }
  const kept = { token: randomHex(8), parentId, layerId, nodes, ownerIds }
  list(graph, kept)
  reportMoves(graph, 'listed', [kept])
}

export function takeKeptCopy(
  graph: SceneGraph,
  parentId: string,
  layerId: string
): SceneNode[] | undefined {
  const kept = listedAt(graph, parentId, layerId)
  if (!kept) {
    return undefined
  }
  if (kept.nodes.some((node) => graph.nodes.has(node.id))) {
    releaseReported(graph, kept)
    return undefined
  }
  unlist(graph, kept)
  reportMoves(graph, 'unlisted', [kept])
  return kept.nodes
}

export function forgetKeptCopiesIn(graph: SceneGraph, parentId: string): void {
  const byLayer = keptCopiesByGraph.get(graph)?.byParent.get(parentId)
  for (const kept of byLayer ? [...byLayer.values()] : []) {
    release(graph, kept)
  }
}

function isAttached(graph: SceneGraph, node: SceneNode): boolean {
  for (let current = node; current.parentId;) {
    const parent = graph.nodes.get(current.parentId)
    if (!parent?.childIds.includes(current.id)) {
      return false
    }
    current = parent
  }
  return true
}

function isOutermostDeletion(graph: SceneGraph, id: string): boolean {
  const parentId = graph.nodes.get(id)?.parentId
  const parent = parentId ? graph.nodes.get(parentId) : undefined
  return !parent || isAttached(graph, parent)
}

function forgetDeletion(graph: SceneGraph, parentIds: readonly string[]): void {
  for (const parentId of parentIds) {
    if (!graph.nodes.has(parentId)) {
      forgetKeptCopiesIn(graph, parentId)
    }
  }
}

export function noteDeletedNode(graph: SceneGraph, id: string): void {
  const store = keptCopiesByGraph.get(graph)
  if (!store || store.nodes.has(id)) {
    return
  }
  if (store.byParent.has(id)) {
    store.deleting.push(id)
  }
  if (store.deleting.length === 0 || !isOutermostDeletion(graph, id)) {
    return
  }
  store.deletions.push(store.deleting)
  store.deleting = []
  while (store.deletions.length > DEFAULT_HISTORY_LIMIT) {
    forgetDeletion(graph, store.deletions.shift() ?? [])
  }
}

export function keptCopiesWithin(graph: SceneGraph, nodeIds: Iterable<string>): KeptCopy[] {
  const store = keptCopiesByGraph.get(graph)
  const found: KeptCopy[] = []
  const parents = [...nodeIds]
  for (const parentId of store ? parents : []) {
    for (const kept of store?.byParent.get(parentId)?.values() ?? []) {
      found.push(kept)
      appendAll(
        parents,
        kept.nodes.map((node) => node.id)
      )
    }
  }
  return found
}

export function subtreeIds(graph: SceneGraph, node: SceneNode): string[] {
  return [node.id, ...graph.getChildren(node.id).flatMap((child) => subtreeIds(graph, child))]
}

export function observeKeptCopies(graph: SceneGraph, observer: KeptCopiesObserver): () => void {
  const observers = observersByGraph.get(graph) ?? new Set()
  observersByGraph.set(graph, observers)
  observers.add(observer)
  return () => {
    observers.delete(observer)
  }
}

function reportCopiesWithin(
  graph: SceneGraph,
  kind: KeptCopyMove['kind'],
  outer: KeptCopy[],
  nodeIds: string[]
): void {
  if (!observersByGraph.get(graph)?.size) {
    return
  }
  reportMoves(graph, kind, [...outer, ...keptCopiesWithin(graph, nodeIds)])
}

export function forgetKeptCopiesWithin(graph: SceneGraph, nodeIds: Iterable<string>): void {
  const ids = [...nodeIds]
  reportCopiesWithin(graph, 'dropped', [], ids)
  for (const id of ids) {
    forgetKeptCopiesIn(graph, id)
  }
}

function listedCopy(graph: SceneGraph, copy: KeptCopy): KeptCopy | undefined {
  const listed = listedAt(graph, copy.parentId, copy.layerId)
  return listed?.token === copy.token ? listed : undefined
}

function hasParent(graph: SceneGraph, kept: KeptCopy): boolean {
  return graph.nodes.has(kept.parentId) || !!keptNode(graph, kept.parentId)
}

function keepAgain(graph: SceneGraph, kept: KeptCopy): void {
  const free = !listedAt(graph, kept.parentId, kept.layerId)
  if (free && !kept.nodes.some((node) => graph.nodes.has(node.id))) {
    list(graph, kept)
    reportMoves(graph, 'listed', [kept])
  }
}

export function keepCopiesAgain(graph: SceneGraph, copies: readonly KeptCopy[]): void {
  let [ready, waiting] = partition(copies, (kept) => hasParent(graph, kept))
  while (ready.length > 0) {
    for (const kept of ready) {
      keepAgain(graph, kept)
    }
    ;[ready, waiting] = partition(waiting, (kept) => hasParent(graph, kept))
  }
}

export function stopKeepingCopies(graph: SceneGraph, copies: readonly KeptCopy[]): void {
  for (const copy of copies) {
    const listed = listedCopy(graph, copy)
    if (listed) {
      unlist(graph, listed)
      reportMoves(graph, 'unlisted', [listed])
    }
  }
}

export function forgetKeptLayers(graph: SceneGraph, copies: readonly KeptCopy[]): void {
  for (const copy of copies) {
    const listed = listedAt(graph, copy.parentId, copy.layerId)
    if (listed) {
      release(graph, listed)
    }
  }
}

export function dropKeptTargets(
  graph: SceneGraph,
  overrides: InstanceOverrideState | undefined
): void {
  const store = keptCopiesByGraph.get(graph)
  if (!store || !overrides) {
    return
  }
  for (const id of overrides.descendants.keys()) {
    if (store.nodes.has(id)) {
      overrides.descendants.delete(id)
    }
  }
}

function copyStore(store: KeptCopies): KeptCopies {
  return {
    byParent: new Map([...store.byParent].map(([id, byLayer]) => [id, new Map(byLayer)])),
    nodes: new Map(store.nodes),
    copyOfNode: new Map(store.copyOfNode),
    deletions: store.deletions.map((deletion) => [...deletion]),
    deleting: [...store.deleting]
  }
}

export function captureKeptCopies(graph: SceneGraph): () => void {
  const store = keptCopiesByGraph.get(graph)
  const saved = store && copyStore(store)
  return () => {
    if (saved) {
      keptCopiesByGraph.set(graph, copyStore(saved))
    } else {
      keptCopiesByGraph.delete(graph)
    }
  }
}
