import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { overriddenFields } from './addressing'
import { swappedTemplateScopes } from './adopt'
import { INSTANCE_ROOT_SYNC_PROPS } from './fields'
import { ownInteractions } from './interactions'
import { bindingProtection, isProtectedSyncField, syncBindingFields } from './protection'
import { keepOwnShareSizes } from './shares'
import { copyProp } from './synced-fields'

/** What an instance takes from its component, and which fields it keeps as its own. */
export function ownSyncedProps(
  graph: SceneGraph,
  instance: SceneNode,
  component: SceneNode,
  source: SceneNode,
  swapped?: boolean
): { updates: Partial<SceneNode>; kept: (field: string) => boolean } {
  const protectedField = bindingProtection([
    overriddenFields(graph, instance),
    ...swappedTemplateScopes(graph, instance, swapped)
  ])
  const updates: Partial<SceneNode> = {}
  syncBindingFields(instance, source, updates, protectedField)
  const kept = (key: string) => isProtectedSyncField(instance, key, protectedField)
  for (const key of INSTANCE_ROOT_SYNC_PROPS) {
    if (key !== 'boundVariables' && !kept(key)) {
      copyProp(updates, source, key)
    }
  }
  updates.interactions = ownInteractions(graph, instance, component)
  keepOwnShareSizes(graph, updates, instance)
  return { updates, kept }
}
