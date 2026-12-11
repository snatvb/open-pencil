import { uniq } from 'es-toolkit/array'

import type { SceneGraph } from '../graph'

interface VariantSwapScope {
  defers: boolean
  instanceIds: string[]
}

const swapScopesByGraph = new WeakMap<SceneGraph, VariantSwapScope[]>()

function runInScope<T>(graph: SceneGraph, scope: VariantSwapScope, run: () => T): T {
  const scopes = swapScopesByGraph.get(graph) ?? []
  swapScopesByGraph.set(graph, [...scopes, scope])
  try {
    return run()
  } finally {
    swapScopesByGraph.set(graph, scopes)
  }
}

export function noteVariantSwap(graph: SceneGraph, instanceId: string): 'deferred' | 'now' {
  const scopes = swapScopesByGraph.get(graph) ?? []
  for (const scope of scopes) {
    scope.instanceIds.push(instanceId)
  }
  return scopes.some((scope) => scope.defers) ? 'deferred' : 'now'
}

export function deferVariantSwaps<T>(
  graph: SceneGraph,
  run: () => T
): { result: T; deferred: string[] } {
  const scope: VariantSwapScope = { defers: true, instanceIds: [] }
  const result = runInScope(graph, scope, run)
  return { result, deferred: uniq(scope.instanceIds) }
}

export function collectVariantSwaps<T>(
  graph: SceneGraph,
  run: () => T
): { result: T; swapped: string[] } {
  const scope: VariantSwapScope = { defers: false, instanceIds: [] }
  const result = runInScope(graph, scope, run)
  const live = uniq(scope.instanceIds).filter((id) => graph.getNode(id))
  return { result, swapped: live }
}
