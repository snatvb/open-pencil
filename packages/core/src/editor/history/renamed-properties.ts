import { pickBy } from 'es-toolkit/object'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { followFormerPropertyIds, formerPropertyIds } from '@open-pencil/scene-graph/components'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'

import type { LayerUpdate } from './document-change'
import type { Side } from './records'

type Assignments = SceneNode['componentPropertyAssignments']
type PropertyRenames = ReadonlyMap<string, string>

function valuesSetSinceStep(graph: SceneGraph, updates: readonly LayerUpdate[], side: Side) {
  return updates.flatMap(({ id, fields }) => {
    const recorded = fields?.[side === 'before' ? 'after' : 'before'].componentPropertyAssignments
    const instance = recorded ? graph.getNode(id) : undefined
    if (!recorded || !instance) {
      return []
    }
    const values = pickBy(
      instance.componentPropertyAssignments,
      (value, propertyId) => Object.hasOwn(recorded, propertyId) && recorded[propertyId] !== value
    )
    return [{ instance, values }]
  })
}

function putBack(
  graph: SceneGraph,
  instance: SceneNode,
  values: Partial<Assignments>,
  renames: PropertyRenames
): void {
  const renamed = Object.entries(values).flatMap(([id, value]) => {
    const current = renames.get(id)
    return current && value !== undefined ? [[current, value] as const] : []
  })
  if (renamed.length > 0) {
    graph.updateNode(instance.id, {
      componentPropertyAssignments: {
        ...instance.componentPropertyAssignments,
        ...Object.fromEntries(renamed)
      }
    })
  }
}

export function restoreWithPropertyRenames(
  graph: SceneGraph,
  updates: readonly LayerUpdate[],
  side: Side,
  restore: () => void
): void {
  const components = updates.flatMap(({ id, fig }) => {
    const component = fig ? graph.getNode(id) : undefined
    return component?.type === 'COMPONENT'
      ? [{ component, previousIds: formerPropertyIds(component) }]
      : []
  })
  const setSince = components.length > 0 ? valuesSetSinceStep(graph, updates, side) : []
  restore()
  const renamesOf = new Map(
    components.map(({ component, previousIds }) => [
      component.id,
      followFormerPropertyIds(graph, component, previousIds)
    ])
  )
  for (const { instance, values } of setSince) {
    const renames = renamesOf.get(instanceMainComponent(graph, instance)?.id ?? '')
    if (renames) {
      putBack(graph, instance, values, renames)
    }
  }
}
