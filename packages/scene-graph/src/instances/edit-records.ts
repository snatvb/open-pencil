import { uniq } from 'es-toolkit/array'

import type { SceneGraph } from '../graph'
import { changesMoreThanStrokeLines } from '../strokes'
import type { SceneNode } from '../types'
import { INSTANCE_OVERRIDE_FIELDS } from './fields'
import { findInstanceAncestor } from './main-component'
import {
  bindingOverrideField,
  cloneInstanceOverrideState,
  deleteInstanceOverride,
  editedOverrideValue,
  getInstanceOverride,
  hasInstanceOverride as hasNodeInstanceOverride,
  overriddenBindingField,
  picksNoLongerHeld,
  setInstanceOverride,
  variableModeOverrideCollection,
  variableModeOverrideField
} from './overrides'

/**
 * The fields `changes` overrides on an instance layer. New strokes that change only what the
 * layer's line fields say override those fields, not the paints (`changesMoreThanStrokeLines`).
 */
export function instanceOverrideFields(node: SceneNode, changes: Partial<SceneNode>): string[] {
  const keys = Object.keys(changes)
  const fields =
    !changes.strokes || changesMoreThanStrokeLines(node, changes)
      ? keys
      : keys.filter((field) => field !== 'strokes')
  return [
    ...fields,
    ...pickedVariableModeFields(node, changes),
    ...bindingOverrideFields(node, changes)
  ]
}

/**
 * The override field of each binding `changes` sets or removes on the layer, which an edit claims
 * beside `boundVariables`, as `unbindVariable` does, so the layer's other bindings keep following
 * the component.
 */
export function bindingOverrideFields(node: SceneNode, changes: Partial<SceneNode>): string[] {
  const bindings = changes.boundVariables
  if (!bindings) return []
  return uniq([...Object.keys(node.boundVariables), ...Object.keys(bindings)])
    .filter((field) => node.boundVariables[field] !== bindings[field])
    .map(bindingOverrideField)
}

/**
 * Drops `field` from every instance that claims it for the layer, as a binding authored on the
 * layer takes over from a literal value its instance kept.
 */
export function forgetInstanceOverride(graph: SceneGraph, nodeId: string, field: string): void {
  graph.closest(nodeId, (owner) => {
    if (
      owner.type === 'INSTANCE' &&
      hasNodeInstanceOverride(owner.instanceOverrides, owner.id, nodeId, field)
    ) {
      const overrides = cloneInstanceOverrideState(owner.instanceOverrides)
      deleteInstanceOverride(overrides, owner.id, nodeId, field)
      graph.updateNode(owner.id, { instanceOverrides: overrides })
    }
    return false
  })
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
    variableModeOverrideCollection(field) !== undefined ||
    overriddenBindingField(field) !== null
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
