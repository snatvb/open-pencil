import { beforeAll, expect, test } from 'bun:test'

import { named } from '#core-tests/helpers/fig/badge-set'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { createFigDocumentSession } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(initCodec)

/** A card showing a sun, and on a second page an instance of it and one that shows a star. */
function cardDocument(): SceneGraph {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const [sun] = ['Sun', 'Moon', 'Star'].map((name) => {
    const icon = graph.createNode('COMPONENT', page, { name })
    graph.createNode('RECTANGLE', icon.id, { name: `${name} shape` })
    return icon
  })
  const card = graph.createNode('COMPONENT', page, { name: 'Card' })
  expectDefined(graph.createInstance(sun.id, card.id, { name: 'Icon' }), 'icon')
  const uses = graph.addPage('Uses').id
  expectDefined(graph.createInstance(card.id, uses, { name: 'Plain use' }), 'plain use')
  const starred = expectDefined(graph.createInstance(card.id, uses, { name: 'Star use' }), 'star')
  graph.swapInstanceComponent(starred.childIds[0], named(graph, 'Star').id)
  return graph
}

function shownIcons(graph: SceneGraph) {
  return ['Card', 'Plain use', 'Star use'].map((holder) => {
    const [icon] = graph.getChildren(named(graph, holder).id)
    const [shape] = graph.getChildren(icon.id)
    return [graph.getNode(icon.componentId ?? '')?.name, shape.name]
  })
}

function openFirstPage(bytes: Uint8Array) {
  const session = createFigDocumentSession(bytes.slice().buffer)
  session.loadPage(session.pages[0].id)
  return session
}

const icon = (name: string) => [name, `${name} shape`]

test.each([
  ['Moon', ['Moon', 'Moon', 'Star']],
  ['Star', ['Star', 'Star', 'Star']]
])(
  'an instance on a page loaded after its component swapped an icon for %s follows it',
  async (swapped, shown) => {
    const session = openFirstPage(await exportFigFile(cardDocument()))
    const { graph } = session
    const [cardIcon] = named(graph, 'Card').childIds
    graph.swapInstanceComponent(cardIcon, named(graph, swapped).id)
    session.loadPage(session.pages[1].id)
    expect(shownIcons(graph)).toEqual(shown.map(icon))
    graph.swapInstanceComponent(cardIcon, named(graph, 'Sun').id)
    graph.syncInstances(named(graph, 'Card').id)
    expect(shownIcons(graph)).toEqual(['Sun', 'Sun', 'Star'].map(icon))
  }
)
