import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { layerNamed } from '@open-pencil/test-support/traversal'

interface Look {
  label: string
  dot: boolean
  icon: 'Moon' | 'Sun'
}

export const PLAIN: Look = { label: 'Plain', dot: false, icon: 'Moon' }
export const FANCY: Look = { label: 'Fancy', dot: true, icon: 'Sun' }

export function addIcons(graph: SceneGraph) {
  for (const name of ['Moon', 'Sun']) {
    const icon = graph.createNode('COMPONENT', graph.getPages()[0].id, { name, y: 600 })
    graph.createNode('RECTANGLE', icon.id, { name: `${name} shape` })
  }
}

export function addBadge(
  graph: SceneGraph,
  name: string,
  look: Look,
  names = { label: 'Label', dot: 'Dot', icon: 'Icon' }
): SceneNode {
  const page = graph.getPages()[0].id
  const icon = layerNamed(graph, look.icon)
  const id = (property: string) => `${name}:${property}`
  const badge = graph.createNode('COMPONENT', page, {
    name,
    x: graph.getChildren(page).length * 200,
    width: 160,
    height: 40,
    componentPropertyDefinitions: [
      { id: id('label'), name: names.label, type: 'TEXT', defaultValue: look.label },
      { id: id('dot'), name: names.dot, type: 'BOOLEAN', defaultValue: String(look.dot) },
      { id: id('icon'), name: names.icon, type: 'INSTANCE_SWAP', defaultValue: icon.id }
    ]
  })
  graph.createNode('TEXT', badge.id, {
    name: `${name} label`,
    text: look.label,
    componentPropertyReferences: [{ propertyId: id('label'), field: 'TEXT' }]
  })
  graph.createNode('RECTANGLE', badge.id, {
    name: `${name} dot`,
    visible: look.dot,
    width: 10,
    height: 10,
    componentPropertyReferences: [{ propertyId: id('dot'), field: 'VISIBLE' }]
  })
  const nested = expectDefined(graph.createInstance(icon.id, badge.id), 'icon')
  graph.updateNode(nested.id, {
    name: `${name} icon`,
    componentPropertyReferences: [{ propertyId: id('icon'), field: 'INSTANCE_SWAP' }]
  })
  return badge
}
