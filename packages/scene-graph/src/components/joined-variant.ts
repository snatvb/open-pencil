import { compact } from 'es-toolkit/array'
import { isEmptyObject, isEqual } from 'es-toolkit/predicate'

import { firstFreeName } from '@open-pencil/std/strings'

import type { SceneGraph } from '../graph'
import type { ComponentPropertyDefinition, SceneNode } from '../types'
import { buildVariantName, parseVariantName } from '../variant-name'
import { isVariantProperty, withAddedProperties } from './definitions'
import { propertyOwner } from './owner'
import { createComponentPropertyId } from './properties'

type VariantValues = Record<string, string>

export interface JoiningComponent {
  id: string
  named: VariantValues
  saved: VariantValues
  path: string[]
}

function variantAxes(set: SceneNode): ComponentPropertyDefinition[] {
  return set.componentPropertyDefinitions.filter(isVariantProperty)
}

function pathTo(owner: SceneNode, component: SceneNode, named: VariantValues): string[] {
  const { name, componentPropertyValues: saved } = component
  if (owner !== component) {
    return [owner.name, ...variantAxes(owner).map((axis) => saved[axis.name] || '')]
  }
  if (name.includes('/')) {
    return name.split('/')
  }
  const values = isEmptyObject(saved) ? named : saved
  return isEmptyObject(values) ? [name] : Object.values(values)
}

/** What names a component in the set it is about to join, read before it leaves its place. */
export function joiningComponent(graph: SceneGraph, component: SceneNode): JoiningComponent {
  const named = parseVariantName(component.name)
  const path = pathTo(propertyOwner(graph, component), component, named)
  return {
    id: component.id,
    named,
    saved: component.componentPropertyValues,
    path: compact(path.map((part) => part.trim()))
  }
}

function valuesOnAxes(
  axes: readonly ComponentPropertyDefinition[],
  values: VariantValues
): VariantValues | undefined {
  const onAxes = axes.flatMap(({ id, name }) => {
    const key = [name, id].find((each) => Object.hasOwn(values, each))
    return key ? [[name, values[key]]] : []
  })
  const isEveryValueOnAnAxis = onAxes.length > 0 && onAxes.length === Object.keys(values).length
  return isEveryValueOnAnAxis ? Object.fromEntries(onAxes) : undefined
}

function missingAxes(set: SceneNode, path: readonly string[]): ComponentPropertyDefinition[] {
  const { length } = variantAxes(set)
  const taken = new Set(set.componentPropertyDefinitions.map(({ name }) => name))
  return path.slice(length).map((defaultValue) => {
    const name = firstFreeName(taken, (number) => `Property ${number}`, length + 1)
    taken.add(name)
    return {
      id: createComponentPropertyId(),
      name,
      type: 'VARIANT',
      defaultValue,
      variantOptions: [defaultValue]
    }
  })
}

function withOption(
  definition: ComponentPropertyDefinition,
  value: string | undefined
): ComponentPropertyDefinition {
  const { variantOptions } = definition
  return value === undefined || !variantOptions || variantOptions.includes(value)
    ? definition
    : { ...definition, variantOptions: [...variantOptions, value] }
}

function nameJoinedVariant(
  graph: SceneGraph,
  set: SceneNode,
  { id, named, saved, path }: JoiningComponent
): void {
  const pathInSet = path.slice(path.slice(0, -1).lastIndexOf(set.name) + 1)
  const axes = variantAxes(set)
  const known = valuesOnAxes(axes, named) ?? valuesOnAxes(axes, saved)
  const added = known ? [] : missingAxes(set, pathInSet)
  const names = [...axes, ...added].map(({ name }) => name)
  const values = known ?? Object.fromEntries(pathInSet.map((value, index) => [names[index], value]))
  const definitions = withAddedProperties(
    set.componentPropertyDefinitions.map((definition) =>
      withOption(definition, values[definition.name])
    ),
    added
  )
  graph.updateNode(id, { name: buildVariantName(values), componentPropertyValues: values })
  if (!isEqual(definitions, set.componentPropertyDefinitions)) {
    graph.updateNode(set.id, { componentPropertyDefinitions: definitions })
  }
}

export function nameJoinedVariants(
  graph: SceneGraph,
  setId: string,
  joining: readonly JoiningComponent[]
): void {
  for (const component of joining) {
    const set = graph.getNode(setId)
    if (set && variantAxes(set).length > 0) {
      nameJoinedVariant(graph, set, component)
    }
  }
}
