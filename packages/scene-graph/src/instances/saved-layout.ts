import { isEqual } from 'es-toolkit/predicate'

import { resizedChildRect } from '../constraints'
import { copyDerivedGlyphs, markCopySource } from '../copy'
import { TEXT_SHAPING_FIELDS } from '../fields/text'
import type { SceneGraph } from '../graph'
import { layoutSizing } from '../layout/sizing'
import { resizedGeometryChanges } from '../resize'
import type { SceneNode } from '../types'

const SAVED_TEXT_BOX_FIELDS = ['width', 'height', 'textAutoResize', 'maxLines', 'textTruncation']

function changedFields(copy: SceneNode, wanted: Partial<SceneNode>): Partial<SceneNode> {
  return Object.fromEntries(
    Object.entries(wanted).filter(([key, value]) => !isEqual(copy[key as keyof SceneNode], value))
  )
}

function savedTextBox(
  copy: SceneNode,
  layer: SceneNode,
  protectedField: (field: string) => boolean
): Partial<SceneNode> | undefined {
  const shapedAlike =
    copy.type === 'TEXT' &&
    layer.type === 'TEXT' &&
    copy.textAutoResize === layer.textAutoResize &&
    TEXT_SHAPING_FIELDS.every((field) => isEqual(copy[field], layer[field]))
  if (!shapedAlike || SAVED_TEXT_BOX_FIELDS.some(protectedField)) {
    return undefined
  }
  const glyphs = layer.derivedTextGlyphs
  return {
    ...resizedChildRect(copy, layer, copy.horizontalConstraint, copy.verticalConstraint),
    derivedLayout: layer.derivedLayout ? { ...layer.derivedLayout } : null,
    derivedTextGlyphs: glyphs ? markCopySource(glyphs, copyDerivedGlyphs(glyphs) ?? []) : null
  }
}

function filledVectorBox(
  graph: SceneGraph,
  copy: SceneNode,
  layer: SceneNode,
  protectedField: (field: string) => boolean
): Partial<SceneNode> {
  if (copy.type !== 'VECTOR') {
    return {}
  }
  const takesLayerSide = (axis: 'HORIZONTAL' | 'VERTICAL', side: 'width' | 'height') =>
    !protectedField(side) && layoutSizing(graph, copy, axis) === 'FILL'
  const width = takesLayerSide('HORIZONTAL', 'width') ? layer.width : copy.width
  const height = takesLayerSide('VERTICAL', 'height') ? layer.height : copy.height
  if (width === copy.width && height === copy.height) {
    return {}
  }
  return { width, height, ...resizedGeometryChanges(copy, copy, width, height) }
}

export function followSavedLayout(
  graph: SceneGraph,
  copy: SceneNode,
  layer: SceneNode,
  protectedField: (field: string) => boolean
): void {
  if (copy.componentScale !== layer.componentScale) {
    return
  }
  const wanted =
    copy.type === 'TEXT'
      ? savedTextBox(copy, layer, protectedField)
      : {
          derivedLayout: layer.derivedLayout ? { ...layer.derivedLayout } : null,
          ...filledVectorBox(graph, copy, layer, protectedField)
        }
  const changes = wanted ? changedFields(copy, wanted) : {}
  if (Object.keys(changes).length > 0) {
    graph.updateNode(copy.id, changes)
  }
}
