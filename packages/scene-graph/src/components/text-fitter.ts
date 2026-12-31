import type { SceneGraph } from '../graph'
import { remeasureChangedText } from '../instances/content-size'
import type { SceneNode } from '../types'

/** What showing `text` changes on a text layer, its size and lettering on a path included. */
export type TextFitter = (graph: SceneGraph, layer: SceneNode, text: string) => Partial<SceneNode>

const installedFitters: TextFitter[] = []

/**
 * Sizes the text a graph edit gives a layer with `fitter` until the returned function uninstalls
 * it, as `installBooleanMeasurer` does for booleans: measuring needs fonts, so a renderer's host
 * supplies it.
 */
export function installTextFitter(fitter: TextFitter): () => void {
  installedFitters.push(fitter)
  return () => {
    const index = installedFitters.lastIndexOf(fitter)
    if (index !== -1) {
      installedFitters.splice(index, 1)
    }
  }
}

export function fittedText(graph: SceneGraph, layer: SceneNode, text: string): Partial<SceneNode> {
  const changes: Partial<SceneNode> = installedFitters.at(-1)?.(graph, layer, text) ?? { text }
  remeasureChangedText(changes, layer)
  return changes
}
