import { beforeAll, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { parseFigmaClipboard } from '@open-pencil/fig/clipboard'
import { symbolDataOf, symbolOverridesOf } from '@open-pencil/fig/instance-overrides'
import type { GUID } from '@open-pencil/kiwi/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { savedVariantIds } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createEditor } from '#core/editor'

beforeAll(initCodec)

function badgeHost(placed: 'nested' | 'top', isBound = true): SceneGraph {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const collection = graph.createCollection('Density')
  const roomy = graph.createMode(collection.id, 'Roomy') ?? ''
  const size = graph.createVariable('Size', 'STRING', collection.id, 'small')
  size.valuesByMode[roomy] = 'large'
  const set = graph.createNode('COMPONENT_SET', page, {
    name: 'Badge',
    componentPropertyDefinitions: [
      { id: '8:1', name: 'Size', type: 'VARIANT', defaultValue: 'small' }
    ]
  })
  const variant = (value: string) => {
    const component = graph.createNode('COMPONENT', set.id, {
      name: `Size=${value}`,
      componentPropertyValues: { Size: value }
    })
    graph.createNode('TEXT', component.id, { name: 'Label', text: value })
    return component
  }
  const small = variant('small')
  const medium = variant('medium')
  variant('large')
  const host = graph.createNode('FRAME', page, {
    name: 'Host',
    variableModes: { [collection.id]: roomy }
  })
  const variantBindings: Record<string, string> = isBound ? { '8:1': size.id } : {}
  if (placed === 'top') {
    graph.createInstance(small.id, host.id, { name: 'Top badge', variantBindings })
    return graph
  }
  const panel = graph.createNode('COMPONENT', page, { name: 'Panel' })
  graph.createInstance(medium.id, panel.id, { name: 'Badge', variantBindings })
  const occurrence = expectDefined(
    graph.createInstance(panel.id, host.id, { name: 'Panel occurrence' })
  )
  graph.swapInstanceComponent(expectDefined(occurrence.childIds[0]), small.id)
  return graph
}

function hostLabel(graph: SceneGraph): SceneNode {
  const host = expectDefined([...graph.getAllNodes()].find(({ name }) => name === 'Host'))
  return expectDefined(graph.flattenTree(host.id).find(({ node }) => node.name === 'Label')).node
}

async function copiedHost(placed: 'nested' | 'top', typed?: string) {
  const graph = await parseFigFile((await exportFigFile(badgeHost(placed))).slice().buffer)
  const editor = createEditor({ graph })
  if (typed !== undefined) {
    editor.updateNodeWithUndo(hostLabel(graph).id, { text: typed })
  }
  const host = expectDefined(
    [...graph.getAllNodes()].find((node: SceneNode) => node.name === 'Host')
  )
  editor.select([host.id])
  return { graph, copy: await editor.prepareCopy() }
}

async function copiedRecords(placed: 'nested' | 'top'): Promise<NodeChange[]> {
  const { copy } = await copiedHost(placed)
  return expectDefined(await parseFigmaClipboard(copy.html)).nodes
}

async function pastedRecords(placed: 'nested' | 'top', collide: boolean): Promise<NodeChange[]> {
  const { graph, copy } = await copiedHost(placed)
  const target = new SceneGraph()
  const page = target.getPages()[0].id
  const savedIds = collide ? [...graph.getAllNodes()].flatMap(savedVariantIds) : []
  for (const id of savedIds) {
    target.createNodeWithId(id, 'COMPONENT', page, { name: 'Unrelated' })
  }
  await createEditor({ graph: target }).pasteSnapshot(expectDefined(copy.snapshot))
  return parseFigBuffer((await exportFigFile(target)).slice().buffer).nodeChanges
}

function recordName(records: readonly NodeChange[], id: GUID | undefined): string | undefined {
  return records.find(
    (record) => id && record.guid && guidToString(record.guid) === guidToString(id)
  )?.name
}

test('copying a nested variant a variable picked writes the saved swap', async () => {
  const records = await copiedRecords('nested')
  const occurrence = expectDefined(records.find((record) => record.name === 'Panel occurrence'))
  const swap = symbolOverridesOf(occurrence).find((override) => override.overriddenSymbolID)

  expect(recordName(records, swap?.overriddenSymbolID)).toBe('Size=small')
})

test('copying a placed variant a variable picked writes the saved component', async () => {
  const records = await copiedRecords('top')
  const top = expectDefined(records.find((record) => record.name === 'Top badge'))

  expect(recordName(records, symbolDataOf(top)?.symbolID)).toBe('Size=small')
})

for (const collide of [false, true]) {
  const ids = collide ? ' whose ids the target already uses' : ''
  test(`a nested swap pasted into another file, where its set is gone, saves as shown${ids}`, async () => {
    const records = await pastedRecords('nested', collide)
    const occurrence = expectDefined(records.find((record) => record.name === 'Panel occurrence'))
    const swap = symbolOverridesOf(occurrence).find((override) => override.overriddenSymbolID)

    expect(recordName(records, swap?.overriddenSymbolID)).toBe('Size=large')
  })

  test(`a placed instance pasted into another file, where its set is gone, saves as shown${ids}`, async () => {
    const records = await pastedRecords('top', collide)
    const top = expectDefined(records.find((record) => record.name === 'Top badge'))

    expect(recordName(records, symbolDataOf(top)?.symbolID)).toBe('Size=large')
  })
}

for (const placed of ['nested', 'top'] as const) {
  test(`text typed on a bound ${placed} instance stays on it in a file without its set`, async () => {
    const { copy } = await copiedHost(placed, 'Typed')
    const target = new SceneGraph()
    await createEditor({ graph: target }).pasteSnapshot(expectDefined(copy.snapshot))
    expect(hostLabel(target).text).toBe('Typed')

    const reopened = await parseFigFile((await exportFigFile(target)).slice().buffer)
    expect(hostLabel(reopened).text).toBe('Typed')
  })
}

for (const placed of ['nested', 'top'] as const) {
  test(`text typed on a bound ${placed} instance stays on it when a layer of the saved variant is copied too`, async () => {
    const { graph } = await copiedHost(placed, 'Typed')
    const named = (name: string, within = graph.rootId) =>
      expectDefined(graph.flattenTree(within).find(({ node }) => node.name === name)).node
    const editor = createEditor({ graph })
    editor.select([named('Label', named('Size=small').id).id, named('Host').id])
    const { snapshot } = await editor.prepareCopy()
    const target = new SceneGraph()
    await createEditor({ graph: target }).pasteSnapshot(expectDefined(snapshot))
    expect(hostLabel(target).text).toBe('Typed')

    const reopened = await parseFigFile((await exportFigFile(target)).slice().buffer)
    expect(hostLabel(reopened).text).toBe('Typed')
  })
}

describe.each([
  ['a variable picks', true, 'large'],
  ['is placed by hand', false, 'small']
] as const)(
  'a set copied beside a frame whose panel nests a variant that %s',
  (_, isBound, shown) => {
    test.each([[['Badge', 'Host']], [['Host', 'Badge']]])(
      'pastes from the Figma form as %j with the variant of the copied set',
      async (names) => {
        const file = await exportFigFile(badgeHost('nested', isBound))
        const graph = await parseFigFile(file.slice().buffer)
        const editor = createEditor({ graph })
        const roots = graph.getChildren(graph.getPages()[0].id)
        editor.select(
          names.map((name) => expectDefined(roots.find((node) => node.name === name)).id)
        )
        const { html } = await editor.prepareCopy()
        const target = createEditor({ graph: new SceneGraph() })

        await target.pasteFromHTML(html)

        const label = hostLabel(target.graph)
        expect(label.text).toBe(shown)
        const badge = expectDefined(target.graph.getNode(label.parentId ?? ''))
        const variant = expectDefined(target.graph.getNode(badge.componentId ?? ''))
        const sets = [...target.graph.getAllNodes()].filter(({ type }) => type === 'COMPONENT_SET')
        expect(sets.map(({ id }) => id)).toEqual([expectDefined(variant.parentId)])
      }
    )
  }
)
