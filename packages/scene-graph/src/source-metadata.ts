import { overridePathKey, parseOverridePathKey } from './instances/layer-ids'
import type { OverridePath } from './instances/overrides'
import type { SceneNode } from './types'

const OVERRIDES_RESET_PREFIX = 'overridesReset/'

export function markSourceFieldsEdited(node: SceneNode, changeKeys: string[]): void {
  if (changeKeys.length === 0) return
  const editedFields = new Set(node.source.editedFields)
  for (const key of changeKeys) editedFields.add(key)
  node.source.editedFields = [...editedFields]
}

export function markOverridesReset(owner: SceneNode, paths: readonly OverridePath[]): void {
  markSourceFieldsEdited(
    owner,
    paths.map((path) => `${OVERRIDES_RESET_PREFIX}${overridePathKey(path)}`)
  )
}

export function resetOverridePaths(owner: SceneNode): OverridePath[] {
  return owner.source.editedFields.flatMap((field) => {
    if (!field.startsWith(OVERRIDES_RESET_PREFIX)) {
      return []
    }
    const key = field.slice(OVERRIDES_RESET_PREFIX.length)
    return [key ? parseOverridePathKey(key) : []]
  })
}
