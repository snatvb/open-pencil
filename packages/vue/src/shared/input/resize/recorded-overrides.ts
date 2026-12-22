import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { overrideTarget, recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  cloneInstanceOverrideState,
  type InstanceOverrideState
} from '@open-pencil/scene-graph/instances/overrides'

/**
 * Runs a resize that moves layers by their constraints while recording only the box fields the
 * resize changed on the resized layer as an instance override: in Figma a layer inside an instance that its constraints
 * place keeps following the component, so a later component edit still reaches it.
 */
export function keepingOnlyOwnOverrides(
  editor: Editor,
  nodeId: string,
  ownFields: readonly string[],
  placedIds: readonly string[],
  commit: () => void
) {
  const owners = new Map<string, InstanceOverrideState>()
  for (const id of [nodeId, ...placedIds]) {
    // Overrides are recorded on the outermost instance a layer sits in.
    const node = editor.graph.getNode(id)
    const owner = node && overrideTarget(editor.graph, node)?.owner
    if (owner && !owners.has(owner.id))
      owners.set(owner.id, cloneInstanceOverrideState(owner.instanceOverrides))
  }
  commit()
  for (const [id, state] of owners) editor.graph.updateNode(id, { instanceOverrides: state })
  if (owners.size > 0) recordInstanceOverride(editor.graph, nodeId, ownFields)
}

/** The overrides of the instance `node` is a copy in, which undo puts back with the size. */
export function outerOverridesBefore(
  editor: Editor,
  node: SceneNode
): Parameters<Editor['commitResize']>[2] {
  const owner = overrideTarget(editor.graph, node)?.owner
  if (!owner || owner.id === node.id) {
    return undefined
  }
  const before = { instanceOverrides: cloneInstanceOverrideState(owner.instanceOverrides) }
  return { id: owner.id, before }
}
