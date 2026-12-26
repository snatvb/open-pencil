import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { overriddenFields } from './addressing'
import { swappedTemplateFields } from './adopt'
import { INSTANCE_ROOT_SYNC_PROPS } from './fields'
import { bindingProtection, isProtectedSyncField, syncBindingFields } from './protection'
import { keepOwnShareSizes } from './shares'
import { copyProp } from './synced-fields'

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
