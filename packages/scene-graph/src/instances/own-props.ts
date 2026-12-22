import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { isSwappedCopy, overriddenFields } from './addressing'
import { lineageOverrides } from './adopt'
import { INSTANCE_OVERRIDE_FIELDS, INSTANCE_ROOT_SYNC_PROPS } from './fields'
import { overriddenBindingField } from './overrides'
import { bindingProtection, isProtectedSyncField, syncBindingFields } from './protection'
import { keepOwnShareSizes } from './shares'
import { copyProp } from './synced-fields'

/** Whether adoption keeps a field: one an edit records, or a binding's own marker. */
export function isAdoptedField(field: string): boolean {
  return (
    (INSTANCE_OVERRIDE_FIELDS as readonly string[]).includes(field) ||
    overriddenBindingField(field) !== null
  )
}

/**
 * The fields a copy its owner swapped keeps from the layer it replaced, such as the size the
 * component it sits in gave that layer. Figma keeps a template's overrides across a nested swap
 * and does not write them again for the swap, so a swap read from a file records none of them,
 * where a swap made here records them when it happens.
 */
function swappedTemplateFields(
  graph: SceneGraph,
  instance: SceneNode,
  swapped = isSwappedCopy(graph, instance)
): ReadonlySet<string> {
  if (!swapped) return NO_FIELDS
  return new Set([...lineageOverrides(graph, instance).keys()].filter(isAdoptedField))
}

const NO_FIELDS: ReadonlySet<string> = new Set()

/** What an instance takes from its component, and which fields it keeps as its own. */
export function ownSyncedProps(
  graph: SceneGraph,
  instance: SceneNode,
  source: SceneNode,
  swapped?: boolean
): { updates: Partial<SceneNode>; kept: (field: string) => boolean } {
  const protectedField = bindingProtection([
    overriddenFields(graph, instance),
    swappedTemplateFields(graph, instance, swapped)
  ])
  const updates: Partial<SceneNode> = {}
  syncBindingFields(instance, source, updates, protectedField)
  const kept = (key: string) => isProtectedSyncField(instance, key, protectedField)
  for (const key of INSTANCE_ROOT_SYNC_PROPS) {
    if (key !== 'boundVariables' && !kept(key)) {
      copyProp(updates, source, key)
    }
  }
  keepOwnShareSizes(graph, updates, instance)
  return { updates, kept }
}
