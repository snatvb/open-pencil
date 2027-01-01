import { expect, test } from 'bun:test'

import { FigmaAPI, type FigmaInstanceNode } from '@open-pencil/core/figma-api'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  layerNamed,
  named,
  pageOf,
  saved,
  withFileTabs,
  type FileTab
} from '#tests/helpers/collab/file-room'

const NAMES = ['Plain', 'Fancy']

const instanceIn = (graph: SceneGraph, id: string) =>
  new FigmaAPI(graph).wrapNode(id) as FigmaInstanceNode

function setLabel(graph: SceneGraph, id: string, value: string) {
  const instance = instanceIn(graph, id)
  const [label] = Object.keys(instance.componentProperties)
  instance.setProperties({ [label]: value })
}

async function badgesFile() {
  await initCodec()
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const uses = graph.addPage('Uses').id
  for (const name of NAMES) {
    const label = `${name}:label`
    const component = graph.createNode('COMPONENT', page, {
      name,
      componentPropertyDefinitions: [{ id: label, name: 'Label', type: 'TEXT', defaultValue: name }]
    })
    graph.createNode('TEXT', component.id, {
      text: name,
      componentPropertyReferences: [{ propertyId: label, field: 'TEXT' }]
    })
    const use = expectDefined(graph.createInstance(component.id, uses, { name: 'Use' }), name)
    setLabel(graph, use.id, 'Mine')
  }
  return exportFigFile(graph)
}

const labelsIn = (graph: SceneGraph) =>
  named(graph, 'Use').map(({ id }) => {
    const [label] = Object.values(instanceIn(graph, id).componentProperties)
    return [graph.getChildren(id)[0].text, label.value]
  })

const everywhere = (value: string) => NAMES.map(() => [value, value])

function combine(tab: FileTab) {
  const { store } = tab
  store.select(NAMES.map((name) => layerNamed(tab, name).id))
  store.createComponentSetFromComponents()
}

const loadUses = (tab: FileTab) => tab.store.loadPageNodes(pageOf(tab, 'Uses'))

type Step = (actor: FileTab, other: FileTab) => unknown

const otherLoads: Step = (_actor, other) => loadUses(other)
const undo: Step = (actor) => actor.store.undo.undo()
const redo: Step = (actor) => actor.store.undo.redo()

test.each<[string, Step[]]>([
  ['the other has loaded, combined', [otherLoads, combine]],
  ['the other has loaded, combined and undone', [otherLoads, combine, undo]],
  ['the other has loaded, combined, undone and redone', [otherLoads, combine, undo, redo]],
  ['the other loads after the combine, undone', [combine, otherLoads, undo]],
  ['both load, one before and one after', [otherLoads, combine, loadUses]]
])('collaborators keep the values of instances on a page %s', async (_when, steps) => {
  await withFileTabs(await badgesFile(), async (open, settle) => {
    const [actor, other] = [await open(), await open()]
    for (const step of steps) {
      await step(actor, other)
      await settle()
    }
    expect(labelsIn(other.store.graph)).toEqual(everywhere('Mine'))
    for (const tab of [actor, other]) {
      expect(labelsIn(await saved(tab))).toEqual(everywhere('Mine'))
    }
  })
})

test('a value a collaborator sets after a combine stays when it is undone', async () => {
  await withFileTabs(await badgesFile(), async (open, settle) => {
    const [actor, other] = [await open(), await open()]
    await loadUses(actor)
    await loadUses(other)
    combine(actor)
    await settle()
    for (const { id } of named(other.store.graph, 'Use')) {
      setLabel(other.store.graph, id, 'Theirs')
    }
    await settle()
    actor.store.undo.undo()
    await settle()
    for (const tab of [actor, other]) {
      expect(labelsIn(tab.store.graph)).toEqual(everywhere('Theirs'))
    }
  })
})
