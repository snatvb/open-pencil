import type { ClipboardNodeTree } from '#core/editor/clipboard/snapshot'

export interface PastedTree {
  readonly root: ClipboardNodeTree
  readonly layers: ReadonlyMap<string, ClipboardNodeTree>
  readonly pastedIds: Map<string, string>
  readonly staysInDocument: boolean
}

export function pastedTree(
  root: ClipboardNodeTree,
  pastedAsInstances: ReadonlyMap<string, string> = new Map()
): PastedTree {
  const createdLayers = (layer: ClipboardNodeTree): ClipboardNodeTree[] =>
    pastedAsInstances.has(layer.id) ? [] : [layer, ...(layer.children ?? []).flatMap(createdLayers)]
  const layers = new Map(createdLayers(root).map((layer) => [layer.id, layer]))
  return { root, layers, pastedIds: new Map(), staysInDocument: false }
}

export function treeKeepingIds(
  root: ClipboardNodeTree,
  stillExists: (id: string) => boolean
): PastedTree {
  const layers = [...pastedTree(root).layers].filter(([id]) => stillExists(id))
  return {
    root,
    layers: new Map(layers),
    pastedIds: new Map(layers.map(([id]) => [id, id])),
    staysInDocument: true
  }
}
