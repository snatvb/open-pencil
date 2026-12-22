import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { applyDocumentEffectBindings } from './effects'
import { applyDocumentLayoutBindings } from './layout'
import { applyDocumentPaintBindings } from './paint'
import { applyDocumentTextStyleBindings } from './style'
import { applyDocumentValueBindings } from './values'

export function applyDocumentBindings(
  graph: SceneGraph,
  saved: Parameters<typeof applyDocumentLayoutBindings>[1],
  nodes: readonly SceneNode[],
  layoutScales: ReadonlyMap<string, number>
): void {
  applyDocumentLayoutBindings(graph, saved, nodes, layoutScales)
  applyDocumentTextStyleBindings(graph, nodes)
  applyDocumentPaintBindings(graph, nodes)
  applyDocumentEffectBindings(graph, nodes)
  applyDocumentValueBindings(graph, nodes)
}
