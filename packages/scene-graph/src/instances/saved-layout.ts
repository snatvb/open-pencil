import { isEqual } from 'es-toolkit/predicate'

import { copyDerivedGlyphs, markCopySource } from '../copy'
import { TEXT_SHAPING_FIELDS } from '../fields/text'
import type { SceneGraph } from '../graph'
import { resizedChildRect } from '../resize'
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
      : { derivedLayout: layer.derivedLayout ? { ...layer.derivedLayout } : null }
  const changes = wanted ? changedFields(copy, wanted) : {}
  if (Object.keys(changes).length > 0) {
    graph.updateNode(copy.id, changes)
  }
}
