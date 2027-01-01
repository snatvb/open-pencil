import { partition } from 'es-toolkit/array'

import type { SceneGraph } from '../graph'
import type { ComponentPropertyDefinition } from '../types'
import { isVariantProperty, withAddedProperties } from './definitions'
import { createComponentPropertyId } from './properties'
import { renameComponentProperties } from './rename'

export type SetPropertyIds = 'new' | 'kept'

interface JoinedProperty {
  definition: ComponentPropertyDefinition
  nameBefore: string
}

function baseAndNumber(name: string): { base: string; number: number } {
  const digits = /\d{1,9}$/.exec(name)?.[0] ?? ''
  return { base: name.slice(0, name.length - digits.length), number: Number(digits || 1) }
}

function nextNumberedName(
  name: string,
  namesInSet: ReadonlySet<string>,
  ownNames: ReadonlySet<string>
): string {
  const { base } = baseAndNumber(name)
  let number = 1
  for (const taken of namesInSet) {
    const other = baseAndNumber(taken)
    if (other.base === base) {
      number = Math.max(number, other.number)
    }
  }
  do {
    number++
  } while (ownNames.has(`${base}${number}`))
  return `${base}${number}`
}

function takeMatch(
  free: Set<ComponentPropertyDefinition>,
  { name, type }: ComponentPropertyDefinition,
  joined: readonly JoinedProperty[]
): ComponentPropertyDefinition | undefined {
  const match =
    [...free].find((definition) => definition.type === type && definition.name === name) ??
    joined.find(
      ({ definition, nameBefore }) =>
        nameBefore === name && definition.type === type && free.has(definition)
    )?.definition
  if (match) {
    free.delete(match)
  }
  return match
}

function propertyIdsOutside(graph: SceneGraph, setId: string): Set<string> {
  return new Set(
    [...graph.nodes.values()]
      .filter((node) => node.id !== setId && node.parentId !== setId)
      .flatMap((node) => node.componentPropertyDefinitions.map(({ id }) => id))
  )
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
  const joined: JoinedProperty[] = []
  const namesInSet = new Set(shared.map(({ name }) => name))
  const usedOutside = propertyIds === 'kept' ? propertyIdsOutside(graph, setId) : undefined
  const idInSet = (id: string) =>
    usedOutside && !usedOutside.has(id) ? id : createComponentPropertyId()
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
      const match = takeMatch(free, definition, joined)
      if (match) {
        renames.set(definition.id, match.id)
        continue
      }
      const name = namesInSet.has(definition.name)
        ? nextNumberedName(definition.name, namesInSet, ownNames)
        : definition.name
      const id = idInSet(definition.id)
      namesInSet.add(name)
      const taken = { ...definition, id, name }
      shared.push(taken)
      joined.push({ definition: taken, nameBefore: definition.name })
      if (id !== definition.id) {
        renames.set(definition.id, id)
      }
    }
    graph.updateNode(variant.id, { componentPropertyDefinitions: ownAxes })
    if (renames.size > 0) {
      renameComponentProperties(graph, variant, renames)
    }
  }
  if (joined.length > 0) {
    graph.updateNode(setId, {
      componentPropertyDefinitions: withAddedProperties(
        set.componentPropertyDefinitions,
        joined.map(({ definition }) => definition)
      )
    })
  }
}
