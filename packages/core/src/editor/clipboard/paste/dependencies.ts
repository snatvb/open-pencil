import { clipboardLayers, type ClipboardNodeTree } from '#core/editor/clipboard/snapshot'

export function separateDependencies(
  dependencies: readonly ClipboardNodeTree[],
  createdTrees: readonly ClipboardNodeTree[]
): ClipboardNodeTree[] {
  const insideAnotherTree = new Set(
    [...dependencies, ...createdTrees]
      .flatMap(({ children = [] }) => children.flatMap(clipboardLayers))
      .map(({ id }) => id)
  )
  return dependencies.filter(({ id }) => !insideAnotherTree.has(id))
}
