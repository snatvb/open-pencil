import type { SceneGraph } from '../graph'
import { changesMoreThanStrokeLines } from '../strokes'
import type { SceneNode } from '../types'
import { INSTANCE_OVERRIDE_FIELDS } from './fields'
import { findInstanceAncestor } from './main-component'
import {
  cloneInstanceOverrideState,
  deleteInstanceOverride,
  editedOverrideValue,
  getInstanceOverride,
  hasInstanceOverride as hasNodeInstanceOverride,
  picksNoLongerHeld,
  setInstanceOverride,
  variableModeOverrideCollection,
  variableModeOverrideField
} from './overrides'

/**
 * True when a node field is protected from instance synchronization: recorded by the nearest
 * instance above it, or by an outer one, as a swap keeps a template's override on the copy.
 */
export function hasInstanceOverride(graph: SceneGraph, nodeId: string, field: string): boolean {
  return (
    graph.closest(
      nodeId,
      (owner) =>
        owner.type === 'INSTANCE' &&
        hasNodeInstanceOverride(owner.instanceOverrides, owner.id, nodeId, field)
    ) !== undefined
  )
}

/**
 * The fields `changes` overrides on an instance layer. New strokes that change only what the
 * layer's line fields say override those fields, not the paints (`changesMoreThanStrokeLines`).
 */
export function instanceOverrideFields(node: SceneNode, changes: Partial<SceneNode>): string[] {
  const fields = [...Object.keys(changes), ...pickedVariableModeFields(node, changes)]
  if (!changes.strokes || changesMoreThanStrokeLines(node, changes)) return fields
  return fields.filter((field) => field !== 'strokes')
}

export function pickedVariableModeFields(node: SceneNode, changes: Partial<SceneNode>): string[] {
  const picked = changes.variableModes
  if (!picked) {
    return []
  }
  return Object.keys(picked)
    .filter((collection) => picked[collection] !== node.variableModes[collection])
    .map(variableModeOverrideField)
}

function unpickedVariableModes(
  graph: SceneGraph,
  instance: SceneNode,
  nodeId: string,
  edited: readonly string[]
): string[] {
  const node = graph.getNode(nodeId)
  if (!node || !edited.includes('variableModes')) {
    return []
  }
  return picksNoLongerHeld(instance.instanceOverrides, instance.id, nodeId, node.variableModes)
}

function overridable(field: string): boolean {
  return (
    (INSTANCE_OVERRIDE_FIELDS as readonly string[]).includes(field) ||
    variableModeOverrideCollection(field) !== undefined
  )
}

export function recordInstanceOverride(
  graph: SceneGraph,
  nodeId: string,
  fields: Iterable<string>,
  includeKept = false
): void {
  const instance = findInstanceAncestor(graph, nodeId, includeKept)
  if (!instance) return

  const recorded = (field: string) =>
    variableModeOverrideCollection(field) === undefined
      ? hasNodeInstanceOverride(instance.instanceOverrides, instance.id, nodeId, field)
      : getInstanceOverride(instance.instanceOverrides, instance.id, nodeId, field) ===
        editedOverrideValue(field)
  const edited = [...fields]
  const added = edited.filter((field) => overridable(field) && !recorded(field))
  const unpicked = unpickedVariableModes(graph, instance, nodeId, edited)
  if (added.length === 0 && unpicked.length === 0) return

  // A new state rather than an edit of the old one, so a preview that captured the old state
  // puts it back on cancel.
  const overrides = cloneInstanceOverrideState(instance.instanceOverrides)
  for (const field of unpicked) {
    deleteInstanceOverride(overrides, instance.id, nodeId, field)
  }
  for (const field of added) {
    setInstanceOverride(overrides, instance.id, nodeId, field, editedOverrideValue(field))
  }
  graph.updateNode(instance.id, { instanceOverrides: overrides })
}
