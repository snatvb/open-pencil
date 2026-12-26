import { partition } from 'es-toolkit/array'

import { firstFreeName } from '@open-pencil/std/strings'

import type { SceneGraph } from '../graph'
import type { ComponentPropertyDefinition } from '../types'
import { isVariantProperty, withAddedProperties } from './definitions'
import { createComponentPropertyId } from './properties'
import { renameComponentProperties } from './rename'

export type SetPropertyIds = 'new' | 'kept'

const isNumbered = (numbered: string, name: string) =>
  numbered.startsWith(name) && /^\d+$/.test(numbered.slice(name.length))

function takeMatch(
  free: Set<ComponentPropertyDefinition>,
  { name, type }: ComponentPropertyDefinition,
  ownNames: ReadonlySet<string>
): ComponentPropertyDefinition | undefined {
  const sameType = [...free].filter((definition) => definition.type === type)
  const match =
    sameType.find((definition) => definition.name === name) ??
    sameType.find(
      (definition) => isNumbered(definition.name, name) && !ownNames.has(definition.name)
    )
  if (match) {
    free.delete(match)
  }
  return match
}

export function moveVariantPropertiesToSet(
  graph: SceneGraph,
  setId: string,
  propertyIds: SetPropertyIds = 'new'
): void {
  const set = graph.getNode(setId)
  if (set?.type !== 'COMPONENT_SET') {
    return
  }
  const shared = set.componentPropertyDefinitions.filter(
    (definition) => !isVariantProperty(definition)
  )
  const added: ComponentPropertyDefinition[] = []
  const namesInSet = new Set(set.componentPropertyDefinitions.map(({ name }) => name))
  for (const variant of graph.getChildren(setId)) {
    const [ownAxes, own] = partition(variant.componentPropertyDefinitions, isVariantProperty)
    if (variant.type !== 'COMPONENT' || own.length === 0) {
      continue
    }
    const ownIds = new Set(own.map(({ id }) => id))
    const ownNames = new Set(own.map(({ name }) => name))
    const known = new Set(shared.map(({ id }) => id))
    const free = new Set(shared.filter(({ id }) => !ownIds.has(id)))
    const renames = new Map<string, string>()
    for (const definition of own.filter(({ id }) => !known.has(id))) {
      const isNameTaken = namesInSet.has(definition.name)
      const match = isNameTaken ? takeMatch(free, definition, ownNames) : undefined
      if (match) {
        renames.set(definition.id, match.id)
        continue
      }
      const name = isNameTaken
        ? firstFreeName(
            new Set([...namesInSet, ...ownNames]),
            (index) => `${definition.name}${index}`
          )
        : definition.name
      const id = propertyIds === 'new' ? createComponentPropertyId() : definition.id
      namesInSet.add(name)
      const taken = { ...definition, id, name }
      shared.push(taken)
      added.push(taken)
      if (id !== definition.id) {
        renames.set(definition.id, id)
      }
    }
    graph.updateNode(variant.id, { componentPropertyDefinitions: ownAxes })
    if (renames.size > 0) {
      renameComponentProperties(graph, variant, renames)
    }
  }
  if (added.length > 0) {
    graph.updateNode(setId, {
      componentPropertyDefinitions: withAddedProperties(set.componentPropertyDefinitions, added)
    })
  }
}
