import { expect, test } from 'bun:test'

import { type ExportSetting, SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const [png, svg, pdf]: ExportSetting[][] = (['png', 'svg', 'pdf'] as const).map((format) => [
  { scale: 1, format }
])

function lampWithBulb() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const lamp = graph.createNode('COMPONENT', page, { name: 'Lamp', exportSettings: png })
  const bulb = graph.createNode('ELLIPSE', lamp.id, { name: 'Bulb', exportSettings: png })
  const place = (parent = page) => expectDefined(graph.createInstance(lamp.id, parent))
  const shown = (instance: SceneNode) =>
    [instance, ...graph.getChildren(instance.id)].map(({ exportSettings }) => exportSettings)
  const exportOwn = (instance: SceneNode) => {
    for (const { id } of [instance, ...graph.getChildren(instance.id)]) {
      graph.updateNode(id, { exportSettings: svg })
    }
  }
  return { graph, page, lamp, bulb, place, shown, exportOwn }
}

test('an instance and its layers export nothing until they are set up there, as in Figma', () => {
  const { graph, lamp, bulb, place, shown, exportOwn } = lampWithBulb()
  const [plain, own] = [place(), place()]
  exportOwn(own)

  for (const { id } of [lamp, bulb]) {
    graph.updateNode(id, { exportSettings: pdf })
  }
  graph.syncInstances(lamp.id)

  expect(shown(plain)).toEqual([[], []])
  expect(shown(own)).toEqual([svg, svg])
})

test('the exports of an instance inside a component stay there', () => {
  const { graph, page, place, shown, exportOwn } = lampWithBulb()
  const desk = graph.createNode('COMPONENT', page, { name: 'Desk' })
  const nested = place(desk.id)
  exportOwn(nested)

  const placed = expectDefined(graph.createInstance(desk.id, page))
  expect(shown(expectDefined(graph.getChildren(placed.id)[0]))).toEqual([[], []])
  expect(shown(nested)).toEqual([svg, svg])
})
