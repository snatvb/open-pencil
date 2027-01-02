import { isEqual } from 'es-toolkit/predicate'

import type { SceneNode } from '@open-pencil/scene-graph'

/**
 * Fields a layer keeps its own: its children, and state written in place, such as its source
 * metadata and its override maps.
 */
const OWN_FIELDS = new Set(['childIds', 'source', 'instanceOverrides'])

/** Maps and sets are written in place, so values holding them are never shared. */
function holdsCollections(value: unknown): boolean {
  if (value instanceof Map || value instanceof Set) return true
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return false
  return Object.values(value).some(holdsCollections)
}

/**
 * Component layer values already found free of maps and sets. Every copy of a layer is compared
 * with the same component layer, so its values are walked once rather than once per copy.
 */
const shareable = new WeakSet<object>()

/** Whether a value equal to `original` may be replaced by it. */
function isShareable(original: object): boolean {
  if (shareable.has(original)) return true
  if (holdsCollections(original)) return false
  shareable.add(original)
  return true
}

/**
 * A layer inside an instance holds what its component's layer holds unless an override changed
 * it. Each equal value is the component layer's own object rather than a copy, so a design kit's
 * many instances do not each repeat their components' paints, glyphs, and defaults. Values are
 * replaced, never written into, once loaded; loading writes only into fields a layer keeps.
 */
export function shareUnchanged(node: SceneNode, source: SceneNode): void {
  for (const field of Object.keys(node)) {
    if (OWN_FIELDS.has(field)) continue
    const value: unknown = Reflect.get(node, field)
    if (value === null || typeof value !== 'object') continue
    const original: unknown = Reflect.get(source, field)
    if (value === original || original === null || typeof original !== 'object') continue
    // Most of a layer's lists are empty, and two empty lists need no deep comparison.
    const bothEmpty =
      Array.isArray(value) && Array.isArray(original) && value.length + original.length === 0
    // An equal value holds a map or set exactly where the component layer's does.
    if (!bothEmpty && (!isEqual(value, original) || !isShareable(original))) continue
    Reflect.set(node, field, original)
  }
  // The layer's source metadata is its own, but the layout Figma saved for it is replaced whole,
  // never written into, and nearly always the component layer's.
  const layout = node.source.fig.layout
  const originalLayout = source.source.fig.layout
  if (layout && layout !== originalLayout && isEqual(layout, originalLayout))
    node.source.fig.layout = originalLayout
}
