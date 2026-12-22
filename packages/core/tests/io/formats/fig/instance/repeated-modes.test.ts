import { beforeAll, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { overriddenFields, setLayerOverride } from '@open-pencil/scene-graph/instances'
import { variableModeOverrideField } from '@open-pencil/scene-graph/instances/overrides'
import { expectDefined } from '@open-pencil/test-support/assert'

beforeAll(() => initCodec())

const oneModeClaim = { entries: [expect.anything()] }

type ModeName = 'Small' | 'Large'

function named(graph: SceneGraph, name: string) {
  return expectDefined([...graph.getAllNodes()].find((node) => node.name === name))
}

function scene(graph: SceneGraph) {
  const sizes = expectDefined([...graph.variableCollections.values()][0])
  const mode = (name: ModeName) =>
    expectDefined(sizes.modes.find((candidate) => candidate.name === name)).modeId
  const chip = () => expectDefined(graph.getChildren(named(graph, 'Placed card').id)[0])
  return {
    graph,
    chip,
    shownMode: () =>
      sizes.modes.find(({ modeId }) => modeId === chip().variableModes[sizes.id])?.name,
    picked: () => overriddenFields(graph, chip()).has(variableModeOverrideField(sizes.id)),
    claim: (name: ModeName) => {
      graph.updateNode(chip().id, { variableModes: { [sizes.id]: mode(name) } })
      setLayerOverride(graph, chip(), 'variableModes')
      setLayerOverride(graph, chip(), variableModeOverrideField(sizes.id))
    },
    swapTo: (component: string) =>
      graph.swapInstanceComponent(chip().id, named(graph, component).id)
  }
}

function cardWithSmallChip() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const sizes = graph.createCollection('Sizes')
  graph.renameMode(sizes.id, sizes.defaultModeId, 'Small')
  const large = expectDefined(graph.createMode(sizes.id, 'Large'))
  graph.createVariable('Gap', 'FLOAT', sizes.id, 4)
  const chip = (name: string, y: number, modeId: string) =>
    graph.createNode('COMPONENT', page, { name, y, variableModes: { [sizes.id]: modeId } })
  const small = chip('Small chip', 0, sizes.defaultModeId)
  chip('Large chip', 200, large)
  const card = graph.createNode('COMPONENT', page, { name: 'Card', x: 300 })
  expectDefined(graph.createInstance(small.id, card.id, { name: 'Chip' }))
  expectDefined(graph.createInstance(card.id, page, { name: 'Placed card', x: 600 }))
  return scene(graph)
}

async function savedAndOpened(graph: SceneGraph) {
  const bytes = await exportFigFile(graph)
  const placed = parseFigBuffer(bytes.slice().buffer).nodeChanges.find(
    ({ name }) => name === 'Placed card'
  )
  const claims = symbolOverridesOf(expectDefined(placed)).flatMap(
    (override) => override.variableModeBySetMap ?? []
  )
  return { ...scene(await parseFigFile(bytes.slice().buffer)), claims }
}

describe('a mode a saved instance claims on a nested instance', () => {
  test('that repeats the nested instance’s own is saved again, and a swap lets it go', async () => {
    const made = cardWithSmallChip()
    made.claim('Small')

    const opened = await savedAndOpened(made.graph)
    expect(opened.claims).toEqual([oneModeClaim])
    expect([opened.shownMode(), opened.picked()]).toEqual(['Small', false])
    const again = await savedAndOpened(opened.graph)
    expect(again.claims).toEqual(opened.claims)

    again.swapTo('Large chip')
    expect(again.shownMode()).toBe('Large')
  })

  test('that differs from the nested instance’s own stays through swaps', async () => {
    const made = cardWithSmallChip()
    made.claim('Large')

    const opened = await savedAndOpened(made.graph)
    expect(opened.claims).toEqual([oneModeClaim])
    opened.swapTo('Large chip')
    opened.swapTo('Small chip')

    expect([opened.shownMode(), opened.picked()]).toEqual(['Large', true])
  })
})
