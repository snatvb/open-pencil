import { omit, pick } from 'es-toolkit/object'
import { isEmptyObject } from 'es-toolkit/predicate'

import type { SceneGraph } from '../graph'
import type { SceneNode } from '../types'
import { collectionsReachedBy } from '../variables/reach'
import { overriddenFields, overrideTarget } from './addressing'
import { instanceMainComponent } from './main-component'
import {
  copyInstanceOverrideState,
  deleteInstanceOverride,
  instanceOverridesAt,
  setInstanceOverride,
  variableModeOverrideCollection,
  variableModeOverrideField
} from './overrides'

type VariableModes = SceneNode['variableModes']

function modesSetApartFrom(
  node: SceneNode,
  replaced: SceneNode | undefined,
  picked: (collection: string) => boolean
): VariableModes {
  return Object.fromEntries(
    Object.entries(node.variableModes).filter(
      ([collection, mode]) => mode !== replaced?.variableModes[collection] || picked(collection)
    )
  )
}

/** The modes `source`, an instance of `original`, sets once it shows `effective` instead. */
export function modesShowing(
  graph: SceneGraph,
  source: SceneNode,
  original: SceneNode,
  effective: SceneNode
): VariableModes {
  const recorded = overriddenFields(graph, source)
  const own = modesSetApartFrom(source, original, (collection) =>
    recorded.has(variableModeOverrideField(collection))
  )
  return { ...effective.variableModes, ...own }
}

export function sourceWithEffectiveModes(
  graph: SceneGraph,
  source: SceneNode,
  target: SceneNode
): SceneNode {
  if (source.type !== 'INSTANCE' || target.type !== 'INSTANCE') {
    return source
  }
  const original = instanceMainComponent(graph, source)
  const effective = instanceMainComponent(graph, target)
  if (!original || !effective || original.id === effective.id) {
    return source
  }
  return { ...source, variableModes: modesShowing(graph, source, original, effective) }
}

/**
 * The modes `node` shows once it follows `followed` instead of `replaced`: every mode recorded
 * for a collection is one set on it, so it stays, and one that only repeats `replaced` goes. The
 * record of the whole map is renewed with them. Undefined when `node` records no modes.
 */
export function followModes(
  graph: SceneGraph,
  node: SceneNode,
  replaced: SceneNode | undefined,
  followed: SceneNode
): VariableModes | undefined {
  const target = overrideTarget(graph, node)
  const recorded = target && instanceOverridesAt(target.owner.instanceOverrides, target.path)
  if (!target || !recorded?.has('variableModes')) {
    return undefined
  }
  const own = modesSetApartFrom(node, replaced, (collection) =>
    recorded.has(variableModeOverrideField(collection))
  )
  const cleared = [...recorded].flatMap(([field, mode]) =>
    mode === null ? (variableModeOverrideCollection(field) ?? []) : []
  )
  const variableModes = omit({ ...followed.variableModes, ...own }, cleared)
  const instanceOverrides = copyInstanceOverrideState(target.owner.instanceOverrides)
  if (isEmptyObject(own) && cleared.length === 0) {
    deleteInstanceOverride(instanceOverrides, target.path, 'variableModes')
  } else {
    setInstanceOverride(instanceOverrides, target.path, 'variableModes', variableModes)
  }
  graph.updateNode(target.owner.id, { instanceOverrides })
  return variableModes
}

/** `variant` with the modes `instance` resolves its variant bindings in, which it cannot pin. */
export function withBindingModesOf(
  graph: SceneGraph,
  instance: SceneNode,
  variant: SceneNode
): SceneNode {
  const reached = [...collectionsReachedBy(graph, Object.values(instance.variantBindings))]
  return {
    ...variant,
    variableModes: {
      ...omit(variant.variableModes, reached),
      ...pick(instance.variableModes, reached)
    }
  }
}
