import type { DerivedSymbolOverride } from '#fig/instance-overrides/types'
import { parseGuidOrNull } from '#fig/node-change/export/context'
import { instanceExportAddress } from '#fig/node-change/instance/geometry'
import { pick } from 'es-toolkit/object'

import type { GUID } from '@open-pencil/kiwi/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { resizedGeometryChanges } from '@open-pencil/scene-graph/resize'

import { savedLinesOf, type SavedTextData } from '../saved-text'

export type DerivedByPath = Map<string, DerivedSymbolOverride>

export interface SavedGeometry {
  sizes: Set<string>
  placements: Set<string>
  placed: ReadonlyMap<string, readonly DerivedSymbolOverride[]>
}

export const pathKey = (path: readonly GUID[]) =>
  path.map((guid) => `${guid.sessionID}:${guid.localID}`).join('/')

export function layerGuidResolver(graph: SceneGraph): (id: string) => GUID | undefined {
  return (id) => {
    const layer = graph.getNode(id)
    return parseGuidOrNull(layer?.overrideKey ?? '') ?? parseGuidOrNull(id) ?? undefined
  }
}

function placedRoot(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  let root: SceneNode | undefined
  for (let current: SceneNode | undefined = node; current;) {
    if (current.type === 'INSTANCE') {
      root = current
    }
    current = current.parentId ? graph.getNode(current.parentId) : undefined
  }
  return root
}

export function derivedByPath(derived: readonly DerivedSymbolOverride[]): DerivedByPath {
  const entries: DerivedByPath = new Map()
  for (const entry of derived) {
    const path = entry.guidPath?.guids
    if (path?.length) {
      entries.set(pathKey(path), { ...entries.get(pathKey(path)), ...entry })
    }
  }
  return entries
}

function savedRect(node: SceneNode, entry: DerivedSymbolOverride): Partial<Rect> {
  const size = entry.size ? { width: entry.size.x, height: entry.size.y } : {}
  const t = entry.transform
  if (!t || node.rotation !== 0 || t.m00 !== 1 || t.m11 !== 1 || t.m01 !== 0 || t.m10 !== 0) {
    return size
  }
  return { ...size, x: t.m02, y: t.m12 }
}

function shownLinesHeight(node: SceneNode, data: SavedTextData, lines: Vector): number | null {
  const saved = data.baselines
  if (node.textTruncation !== 'ENDING' || node.maxLines === null) {
    return lines.y
  }
  if (!saved) {
    return null
  }
  if (saved.length <= node.maxLines) {
    return lines.y
  }
  const top = saved[0]?.lineY
  const firstHidden = saved[node.maxLines]?.lineY
  return top === undefined || firstHidden === undefined ? null : firstHidden - top
}

function boxAroundLines(node: SceneNode, data: SavedTextData, lines: Vector): Partial<Rect> {
  const height = shownLinesHeight(node, data, lines)
  if (height === null) {
    return {}
  }
  if (node.textAutoResize === 'WIDTH_AND_HEIGHT') {
    return { width: lines.x, height }
  }
  if (node.textAutoResize === 'HEIGHT') {
    return { height }
  }
  return {}
}

function savedTextLayout(
  node: SceneNode,
  entry: DerivedSymbolOverride,
  blobs: Uint8Array[]
): Partial<SceneNode> {
  const data = entry.derivedTextData
  const lines = data?.layoutSize
  if (!data || !lines) {
    return {}
  }
  const box = entry.size ? {} : boxAroundLines(node, data, lines)
  return { ...box, ...savedLinesOf(node, data, blobs) }
}

function savedBoxLayout(node: SceneNode, rect: Partial<Rect>): Partial<SceneNode> {
  if (!node.derivedLayout) {
    return {}
  }
  const keptByLayout = pick(rect, Object.keys(node.derivedLayout) as (keyof Rect)[])
  return { derivedLayout: { ...node.derivedLayout, ...keptByLayout } }
}

function savedPath(node: SceneNode, rect: Partial<Rect>): Partial<SceneNode> {
  if (node.type !== 'VECTOR') {
    return {}
  }
  return resizedGeometryChanges(node, node, rect.width ?? node.width, rect.height ?? node.height)
}

function savedGeometry(
  node: SceneNode,
  entry: DerivedSymbolOverride,
  rect: Partial<Rect>,
  blobs: Uint8Array[]
): Partial<SceneNode> {
  const layout =
    node.type === 'TEXT' ? savedTextLayout(node, entry, blobs) : savedBoxLayout(node, rect)
  return { ...rect, ...layout, ...savedPath(node, rect) }
}

export function applySavedGeometryOfSwitched(
  graph: SceneGraph,
  switchedIds: readonly string[],
  saved: SavedGeometry,
  blobs: Uint8Array[]
): void {
  const byRoot = new Map<string, DerivedByPath>()
  const resolveGuid = layerGuidResolver(graph)
  const visited = new Set<string>()
  const visit = (root: SceneNode, entries: DerivedByPath, node: SceneNode): void => {
    if (visited.has(node.id)) {
      return
    }
    visited.add(node.id)
    const path =
      node.id === root.id ? undefined : instanceExportAddress(graph, root, node, resolveGuid)
    const entry = path && entries.get(pathKey(path))
    if (entry) {
      const rect = savedRect(node, entry)
      graph.updateNode(node.id, savedGeometry(node, entry, rect, blobs))
      if (entry.size) {
        saved.sizes.add(node.id)
      }
      if (rect.y !== undefined) {
        saved.placements.add(node.id)
      }
    }
    for (const child of graph.getChildren(node.id)) {
      visit(root, entries, child)
    }
  }
  for (const id of switchedIds) {
    const switched = graph.getNode(id)
    const root = switched && placedRoot(graph, switched)
    if (!switched || !root) {
      continue
    }
    let entries = byRoot.get(root.id)
    if (!entries) {
      entries = derivedByPath(saved.placed.get(root.id) ?? [])
      byRoot.set(root.id, entries)
    }
    visit(root, entries, switched)
  }
}
